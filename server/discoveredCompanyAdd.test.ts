import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { companies, companyDomains, operationalActivityLogs, profiles, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { addDiscoveredCompany, listDiscoveredCompanies } from "./discoveredCompanyAdd";
import type { DiscoveryOutcome } from "./companyDiscovery";

const dependencies = vi.hoisted(() => ({ getDb: vi.fn(), discover: vi.fn() }));
vi.mock("./db", () => ({ getDb: dependencies.getDb, notifySeekerAlertsForCompany: vi.fn() }));
vi.mock("./companyDiscovery", () => ({ discoverCompanies: dependencies.discover }));

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const ACTION = "company_referral.company_discovered_added";
const pick = { name: "Client's label", domain: "acme.example" };
const official = { name: "Acme Worldwide", domain: pick.domain, source: "wikidata" as const };
const company = (id: number, domain: string, over: Row = {}): Row => ({ id, slug: `company-${id}`, name: `Directory ${id}`, initials: "D", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 1000, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...over });
const domain = (id: number, companyId: number, value: string): Row => ({ id, companyId, domain: value, isPrimary: true, createdAt: new Date(NOW) });
const audit = (id: number, actorUserId: number, at = NOW, over: Row = {}): Row => ({ id, actorUserId, action: ACTION, outcome: "success", resourceType: "company", resourceId: String(id), companyDomain: `company${id}.example`, metadata: '{"source":"wikidata"}', createdAt: new Date(at), ...over });

function store(records: Row[] = [], domains: Row[] = [], logs: Row[] = []) {
  const fixture = createInMemoryDrizzle([[users, [{ id: 1 }, { id: 2 }]], [companies, records], [companyDomains, domains], [operationalActivityLogs, logs]]);
  dependencies.getDb.mockResolvedValue(fixture.db);
  return fixture;
}
const proof = (companies: DiscoveryOutcome["companies"] = [official], degraded = false) => dependencies.discover.mockResolvedValue({ companies, degraded });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); dependencies.getDb.mockReset(); dependencies.discover.mockReset(); proof(); });
afterEach(() => vi.useRealTimers());

describe("discovered company admission", () => {
  it("verifies the exact official domain and persists only the source identity, honest empty metadata and atomic audit", async () => {
    const fixture = store();
    const result = await addDiscoveredCompany(1, { ...pick, domain: " ACME.EXAMPLE " }, "client-ip");
    expect(dependencies.discover).toHaveBeenCalledWith(pick.name, { clientKey: "client-ip" });
    expect(result).toEqual({ slug: expect.stringMatching(/^[a-z0-9-]{1,48}$/), name: official.name, initials: "AW", industry: "", location: "", functions: [], blurb: "", domains: [pick.domain] });
    expect(fixture.rows(companies)).toEqual([expect.objectContaining({ name: official.name, functions: "[]", industry: "", location: "", blurb: "", status: "listed" })]);
    expect(fixture.rows(companyDomains)).toEqual([expect.objectContaining({ companyId: 1, domain: pick.domain, isPrimary: true })]);
    expect(fixture.rows(operationalActivityLogs)).toEqual([expect.objectContaining({ actorUserId: 1, action: ACTION, outcome: "success", resourceType: "company", resourceId: "1", companyDomain: pick.domain, metadata: '{"source":"wikidata"}', createdAt: new Date(NOW) })]);
    expect(result).not.toHaveProperty("openToReferrals");
    expect(result).not.toHaveProperty("referrerPresence");
  });

  it("admits an official dual-use company domain without treating it as employee verification", async () => {
    const fixture = store();
    proof([{ name: "Zoho Corporation", domain: "zoho.com", source: "wikidata" }]);
    expect(await addDiscoveredCompany(1, { name: "Zoho", domain: "zoho.com" })).toMatchObject({ name: "Zoho Corporation", domains: ["zoho.com"] });
    expect(fixture.rows(companyDomains)).toEqual([expect.objectContaining({ domain: "zoho.com", isPrimary: true })]);
    expect((await listDiscoveredCompanies())[0]).toMatchObject({ name: "Zoho Corporation", primaryDomain: "zoho.com", functions: [] });
  });

  it("rejects forged directory fields at the input boundary without source or persistence writes", async () => {
    const fixture = store();
    const forged = { ...pick, slug: "forged-company", source: "wikidata", industry: "Invented" };
    await expect(addDiscoveredCompany(1, forged)).rejects.toMatchObject({ status: 400, code: "discovered_company_unverified_domain" });
    expect(dependencies.discover).not.toHaveBeenCalled();
    expect(fixture.rows(companies)).toEqual([]); expect(fixture.rows(companyDomains)).toEqual([]); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it.each(["acme.co.uk", "careers.acme.example", "not-acme.example"])("refuses %s as proof of the chosen domain without any writes", async officialDomain => {
    const fixture = store(); proof([{ ...official, domain: officialDomain }]);
    await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ status: 400, code: "discovered_company_unverified_domain" });
    expect(fixture.rows(companies)).toEqual([]); expect(fixture.rows(companyDomains)).toEqual([]); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it.each(["degraded", "throw", "no database"])("refuses unavailable discovery (%s) before writes", async failure => {
    const fixture = store();
    if (failure === "degraded") proof([official], true);
    if (failure === "throw") dependencies.discover.mockRejectedValue(new Error("upstream failed"));
    if (failure === "no database") dependencies.getDb.mockResolvedValue(undefined);
    await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ status: 503, code: "discovered_company_unavailable" });
    expect(fixture.rows(companies)).toEqual([]); expect(fixture.rows(companyDomains)).toEqual([]); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it("reuses a listed primary or alias owner, even after source failure, without renaming or consuming quota", async () => {
    const fixture = store([company(8, pick.domain)], [domain(1, 8, "primary.example"), { ...domain(2, 8, pick.domain), isPrimary: false }], Array.from({ length: 5 }, (_, i) => audit(i + 20, 1)));
    dependencies.discover.mockRejectedValue(new Error("source offline"));
    const result = await addDiscoveredCompany(1, pick);
    expect(result).toMatchObject({ slug: "company-8", name: "Directory 8", domains: ["primary.example", pick.domain], functions: [] });
    expect(dependencies.discover).not.toHaveBeenCalled();
    expect(fixture.rows(companies)).toHaveLength(1); expect(fixture.rows(operationalActivityLogs)).toHaveLength(5);
  });

  it("refuses a hidden owner instead of unhiding, relabeling or duplicating it", async () => {
    const fixture = store([company(8, pick.domain, { status: "hidden" })], [domain(1, 8, pick.domain)]);
    await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ status: 409, code: "discovered_company_hidden" });
    expect(fixture.rows(companies)).toEqual([company(8, pick.domain, { status: "hidden" })]);
    expect(fixture.rows(companyDomains)).toHaveLength(1); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it("enforces five durable additions in a rolling app-clock hour, excluding failures, other users and expired records", async () => {
    const logs = [audit(10, 1, NOW - 3_600_000), audit(11, 2), audit(12, 1, NOW, { outcome: "failure" }), ...Array.from({ length: 4 }, (_, i) => audit(20 + i, 1, NOW - 1_800_000))];
    const fixture = store([], [], logs);
    await addDiscoveredCompany(1, pick);
    proof([{ ...official, domain: "sixth.example" }]);
    await expect(addDiscoveredCompany(1, { name: pick.name, domain: "sixth.example" })).rejects.toMatchObject({ status: 429, code: "discovered_company_rate_limited", retryAfterSeconds: 1800 });
    expect(fixture.rows(companies)).toHaveLength(1); expect(fixture.rows(companyDomains)).toHaveLength(1); expect(fixture.rows(operationalActivityLogs)).toHaveLength(logs.length + 1);
    vi.setSystemTime(NOW + 1_800_000);
    expect(await addDiscoveredCompany(1, { name: pick.name, domain: "sixth.example" })).toMatchObject({ domains: ["sixth.example"] });
    expect(fixture.rows(companies)).toHaveLength(2);
  });

  it("keeps the fifth addition in quota after MySQL rounds TIMESTAMP values to seconds", async () => {
    vi.setSystemTime(NOW + 750);
    const fixture = store([], [], Array.from({ length: 4 }, (_, i) => audit(20 + i, 1, NOW - 1_800_000)));
    await addDiscoveredCompany(1, pick);
    // The fixture preserves milliseconds; MySQL TIMESTAMP(0) rounds them on persistence.
    for (const row of fixture.rows(operationalActivityLogs)) {
      if (!(row.createdAt instanceof Date) || typeof row.id !== "number") throw new Error("Missing audit fixture timestamp");
      await fixture.db.update(operationalActivityLogs)
        .set({ createdAt: new Date(Math.round(row.createdAt.getTime() / 1000) * 1000) })
        .where(eq(operationalActivityLogs.id, row.id));
    }
    proof([{ ...official, domain: "sixth.example" }]);
    await expect(addDiscoveredCompany(1, { ...pick, domain: "sixth.example" })).rejects.toMatchObject({ status: 429, code: "discovered_company_rate_limited" });
    expect(fixture.rows(companies)).toHaveLength(1);
    expect(fixture.rows(companyDomains)).toHaveLength(1);
    expect(fixture.rows(operationalActivityLogs)).toHaveLength(5);
  });

  it("refuses a verified own-employer domain before any admission write", async () => {
    const fixture = store();
    await fixture.db.insert(profiles).values({ userId: 1, workEmailDomain: pick.domain, workEmailVerifiedAt: new Date(NOW) });
    await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ code: "own_employer" });
    expect(fixture.rows(companies)).toEqual([]); expect(fixture.rows(companyDomains)).toEqual([]); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it("adds once across simultaneous same-domain sends and gives both callers the authoritative identity", async () => {
    const fixture = store();
    const transaction = fixture.db.transaction;
    // The fixture has no SQL lock manager: serialize transactions as MySQL does for the same user's locked row.
    let tail: Promise<unknown> = Promise.resolve();
    vi.spyOn(fixture.db, "transaction").mockImplementation(run => {
      const result = tail.then(() => transaction(run));
      tail = result.catch(() => undefined);
      return result;
    });
    const results = await Promise.all([addDiscoveredCompany(1, pick), addDiscoveredCompany(1, pick)]);
    expect(results[0]).toEqual(results[1]);
    expect(fixture.rows(companies)).toHaveLength(1); expect(fixture.rows(companyDomains)).toHaveLength(1); expect(fixture.rows(operationalActivityLogs)).toHaveLength(1);
  });

  it("serializes the durable per-user quota across simultaneous new domains", async () => {
    const fixture = store([], [], Array.from({ length: 4 }, (_, i) => audit(20 + i, 1)));
    proof([official, { ...official, domain: "second.example" }]);
    const transaction = fixture.db.transaction;
    let tail: Promise<unknown> = Promise.resolve();
    vi.spyOn(fixture.db, "transaction").mockImplementation(run => {
      const result = tail.then(() => transaction(run));
      tail = result.catch(() => undefined);
      return result;
    });
    const results = await Promise.allSettled([addDiscoveredCompany(1, pick), addDiscoveredCompany(1, { ...pick, domain: "second.example" })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected").map(result => result.status === "rejected" ? result.reason : null)).toEqual([expect.objectContaining({ status: 429, code: "discovered_company_rate_limited" })]);
    expect(fixture.rows(companies)).toHaveLength(1); expect(fixture.rows(companyDomains)).toHaveLength(1); expect(fixture.rows(operationalActivityLogs)).toHaveLength(5);
  });

  it.each(["listed", "hidden"])("rolls back a losing wrapped unique insert and respects the other user's %s owner", async status => {
    const fixture = store();
    const transaction = fixture.db.transaction;
    let collided = false;
    vi.spyOn(fixture.db, "transaction").mockImplementation(async run => {
      try {
        return await transaction(tx => {
          const racingInsert: typeof tx.insert = table => ({ values: input => {
            const pending = tx.insert(table).values(input);
            if (table !== companies) return pending;
            return { ...pending, then: (resolve, reject) => Promise.resolve(pending).then(async result => {
              // A second user's domain commit becomes visible at the unique index after our ownership read.
              await tx.insert(companyDomains).values(domain(99, 99, pick.domain));
              return result;
            }).then(resolve, reject) };
          } });
          return run({ ...tx, insert: racingInsert });
        });
      } catch (error) {
        collided = true;
        // The fixture rollback also rolls back the injected contender; restore its independently committed rows.
        await fixture.db.insert(companies).values(company(99, pick.domain, { status }));
        await fixture.db.insert(companyDomains).values(domain(99, 99, pick.domain));
        await fixture.db.insert(operationalActivityLogs).values(audit(99, 2));
        throw error;
      }
    });
    if (status === "hidden") await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ status: 409, code: "discovered_company_hidden" });
    else expect(await addDiscoveredCompany(1, pick)).toMatchObject({ slug: "company-99", name: "Directory 99", domains: [pick.domain] });
    expect(collided).toBe(true);
    expect(fixture.rows(companies).map(row => row.id)).toEqual([99]);
    expect(fixture.rows(companyDomains).map(row => row.companyId)).toEqual([99]);
    expect(fixture.rows(operationalActivityLogs).map(row => row.actorUserId)).toEqual([2]);
  });

  it("rolls back the company and domain if the durable audit cannot be written", async () => {
    const fixture = store();
    const transaction = fixture.db.transaction;
    vi.spyOn(fixture.db, "transaction").mockImplementation(run => transaction(tx => run({ ...tx, insert: table => {
      if (table === operationalActivityLogs) throw new Error("audit unavailable");
      return tx.insert(table);
    } })));
    await expect(addDiscoveredCompany(1, pick)).rejects.toMatchObject({ status: 503, code: "discovered_company_unavailable" });
    expect(fixture.rows(companies)).toEqual([]); expect(fixture.rows(companyDomains)).toEqual([]); expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it("gives equal-named companies distinct readable slugs, including non-Latin and long domains", async () => {
    store();
    const first = await addDiscoveredCompany(1, pick);
    proof([{ ...official, domain: "another.example" }]);
    const second = await addDiscoveredCompany(1, { ...pick, domain: "another.example" });
    // EXPLORE-clean-slugs: the address is the company's name, so an equal name is separated by a suffix.
    expect(first.slug).toBe("acme-worldwide");
    expect(second.slug).toBe("acme-worldwide-2");
    // The address belongs to the directory row: a later source label never moves an existing company.
    proof([{ ...official, name: "Changed source label" }]);
    expect((await addDiscoveredCompany(1, pick)).slug).toBe(first.slug);
    const fixture = store(); proof([{ ...official, name: "世界会社", domain: `${"a".repeat(60)}.example` }]);
    const third = await addDiscoveredCompany(1, { name: "世界会社", domain: `${"a".repeat(60)}.example` });
    expect(third.slug).toMatch(/^[a-z0-9-]{1,48}$/);
    expect(third.name).toBe("世界会社");
    expect(fixture.rows(companies)).toHaveLength(1);
  });
});

describe("newest discovered company admin read", () => {
  it("returns the newest 100 successful admission owners in audit order, including hidden rows, never manual companies", async () => {
    const records = Array.from({ length: 102 }, (_, i) => company(i + 1, `company${i + 1}.example`, { status: i === 100 ? "hidden" : "listed" }));
    const domains = records.map((row, i) => domain(i + 1, Number(row.id), `company${i + 1}.example`));
    const logs = records.slice(0, 101).reverse().map((row, i) => audit(Number(row.id), 1, NOW - i * 1000));
    // The in-memory testkit does not interpret ORDER BY; rows are seeded in the requested database order.
    store(records, domains, [audit(102, 1, NOW + 1000, { outcome: "failure" }), audit(103, 1, NOW + 1000, { action: "admin.company_created" }), ...logs]);
    const result = await listDiscoveredCompanies();
    expect(result).toHaveLength(100);
    expect(result.map(row => row.id)).toEqual(Array.from({ length: 100 }, (_, i) => 101 - i));
    expect(result.some(row => row.id === 102)).toBe(false);
    expect(result[0]).toMatchObject({ name: "Directory 101", status: "hidden", primaryDomain: "company101.example", industry: "", functions: [] });
  });
});
