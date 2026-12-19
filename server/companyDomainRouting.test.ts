import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companyDomains, profiles, users } from "../drizzle/schema";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { createCompanyDirectory } from "./companyDirectory";
import { drizzleCompanySource } from "./companyDirectorySource";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { getDb } from "./db";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { isOpenReferrer, isVerifiedEmployeeOfCompany, type ReferrerCandidate } from "./referrerAvailability";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
const store = createInMemoryDrizzle();
const NOW = new Date("2026-12-01T00:00:00.000Z");
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const company = (id: number, status = "listed"): Row => full(companies, { id, status });
const domain = (id: number, companyId: number, name: string, isPrimary: boolean): Row => full(companyDomains, { id, companyId, domain: name, isPrimary });
const employee = (workEmailDomain: string): ReferrerCandidate => ({ userId: 101, accountType: "referrer", workEmailDomain, workEmailVerifiedAt: NOW, paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false });
const FAMILY = { primaryDomain: "brand.example", domains: ["brand.example", "alias-a.example", "jobs.brand.example"] };

async function database() {
  const db = await getDb();
  if (!db) throw new Error("The in-memory database was not installed");
  return db;
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  store.reset([
    [companies, [company(1), company(2), company(3, "hidden")]],
    [companyDomains, [
      domain(1, 1, "jobs.brand.example", false),
      domain(2, 1, "alias-a.example", false),
      domain(3, 1, "brand.example", true),
      domain(4, 2, "beta.example", true),
      domain(5, 2, "legacy-beta.example", false),
      domain(6, 3, "hidden.example", true),
      domain(7, 3, "legacy-hidden.example", false),
    ]],
  ]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("listed company domain families", () => {
  it.each(["brand.example", "alias-a.example", "jobs.brand.example"])("resolves %s to all exact registered domains, primary first", async exactDomain => {
    expect(await resolveListedCompanyDomainFamily(await database(), exactDomain)).toEqual(FAMILY);
  });

  it.each(["unknown.example", "hidden.example", "legacy-hidden.example", "staff.brand.example", "brand.example.attacker.example"])("keeps %s a singleton without trusting a suffix or hidden sibling", async exactDomain => {
    const db = await database();
    const reads = vi.spyOn(store.db, "select");
    expect(await resolveListedCompanyDomainFamily(db, exactDomain)).toEqual({ primaryDomain: exactDomain, domains: [exactDomain] });
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("normalizes input and family domains without changing the stored verified domain", async () => {
    const db = await database();
    await db.update(companyDomains).set({ domain: " JOBS.BRAND.EXAMPLE " }).where(eq(companyDomains.id, 1));
    expect(await resolveListedCompanyDomainFamily(db, "  ALIAS-A.EXAMPLE  ")).toEqual(FAMILY);
    expect(await resolveListedCompanyDomainFamily(db, " UNKNOWN.EXAMPLE ")).toEqual({ primaryDomain: "unknown.example", domains: ["unknown.example"] });
    expect(store.rows(companyDomains).find(row => row.id === 1)?.domain).toBe(" JOBS.BRAND.EXAMPLE ");
  });

  it("keeps different listed companies disjoint even when both have multiple domains", async () => {
    const db = await database();
    const first = await resolveListedCompanyDomainFamily(db, "alias-a.example");
    const second = await resolveListedCompanyDomainFamily(db, "legacy-beta.example");
    expect(first).toEqual(FAMILY);
    expect(second).toEqual({ primaryDomain: "beta.example", domains: ["beta.example", "legacy-beta.example"] });
    for (const ownDomain of first.domains) expect(isVerifiedEmployeeOfCompany(employee(ownDomain), second.domains)).toBe(false);
    for (const ownDomain of second.domains) expect(isOpenReferrer(employee(ownDomain), first.domains, 0)).toBe(false);
  });

  it.each([false, true])("uses stable exact-domain order when every primary marker is %s", async isPrimary => {
    const db = await database();
    await db.update(companyDomains).set({ isPrimary }).where(eq(companyDomains.companyId, 1));
    const expected = { primaryDomain: "alias-a.example", domains: ["alias-a.example", "brand.example", "jobs.brand.example"] };
    expect(await resolveListedCompanyDomainFamily(db, "jobs.brand.example")).toEqual(expected);
    store.reset([[companies, store.rows(companies)], [companyDomains, store.rows(companyDomains).reverse()]]);
    expect(await resolveListedCompanyDomainFamily(db, "brand.example")).toEqual(expected);
  });

  it("keeps the exact input if the family disappears between the two reads", async () => {
    const db = await database();
    const select = store.db.select;
    vi.spyOn(store.db, "select").mockImplementationOnce(select).mockImplementationOnce(projection => {
      store.reset([]);
      return select(projection);
    });
    expect(await resolveListedCompanyDomainFamily(db, "alias-a.example")).toEqual({ primaryDomain: "alias-a.example", domains: ["alias-a.example"] });
  });

  it("does not inherit the former employer's domains after a reassignment between reads", async () => {
    const db = await database();
    const select = store.db.select;
    vi.spyOn(store.db, "select").mockImplementationOnce(select).mockImplementationOnce(projection => {
      store.reset([
        [companies, [company(1), company(2)]],
        [companyDomains, [domain(2, 2, "alias-a.example", false), domain(3, 1, "brand.example", true)]],
      ]);
      return select(projection);
    });
    expect(await resolveListedCompanyDomainFamily(db, "alias-a.example")).toEqual({ primaryDomain: "alias-a.example", domains: ["alias-a.example"] });
  });

  it.each([companies, companyDomains])("propagates an unavailable owner read instead of treating it as an unknown domain (%#)", async table => {
    const db = await database();
    store.failReads(table);
    await expect(resolveListedCompanyDomainFamily(db, "alias-a.example")).rejects.toThrow("doesn't exist");
  });

  it("propagates a failed sibling read instead of routing from an incomplete family", async () => {
    const db = await database();
    const failure = new Error("Sibling read failed");
    vi.spyOn(store.db, "select").mockImplementationOnce(store.db.select).mockImplementationOnce(() => { throw failure; });
    await expect(resolveListedCompanyDomainFamily(db, "alias-a.example")).rejects.toBe(failure);
  });

  it("uses the supplied transaction with one owner read and one sibling read", async () => {
    const db = await database();
    const outsideReads = vi.spyOn(store.db, "select");
    mocks.createPool.mockClear();
    mocks.drizzle.mockClear();
    expect(await db.transaction(async tx => {
      const reads = vi.spyOn(tx, "select");
      const family = await resolveListedCompanyDomainFamily(tx, "alias-a.example");
      expect(reads).toHaveBeenCalledTimes(2);
      return family;
    })).toEqual(FAMILY);
    expect(outsideReads).not.toHaveBeenCalled();
    expect(mocks.createPool).not.toHaveBeenCalled();
    expect(mocks.drizzle).not.toHaveBeenCalled();
  });

  it("reads the current ownership on each call instead of caching a formerly listed family", async () => {
    const db = await database();
    expect(await resolveListedCompanyDomainFamily(db, "alias-a.example")).toEqual(FAMILY);
    await db.update(companies).set({ status: "hidden" }).where(eq(companies.id, 1));
    expect(await resolveListedCompanyDomainFamily(db, "alias-a.example")).toEqual({ primaryDomain: "alias-a.example", domains: ["alias-a.example"] });
  });
});

const SEED_CASES = LAUNCH_COMPANY_SEED.flatMap(seed => seed.domains.map(workDomain => ({ seed, workDomain })));

describe("routing and directory agreement across the actual company seed", () => {
  it.each(SEED_CASES)("$seed.slug / $workDomain agrees for every company and request domain", async ({ seed, workDomain }) => {
    const candidate = employee(workDomain);
    store.reset([
      [companies, LAUNCH_COMPANY_SEED.map((entry, index) => full(companies, { id: index + 1, slug: entry.slug, name: entry.name, initials: entry.initials, industry: entry.industry, location: entry.location, functions: JSON.stringify(entry.functions), blurb: entry.blurb, status: "listed", sortOrder: entry.sortOrder, updatedAt: NOW }))],
      [companyDomains, LAUNCH_COMPANY_SEED.flatMap((entry, index) => entry.domains.map((name, position) => ({ companyId: index + 1, domain: name, isPrimary: position === 0 })))],
      [users, [full(users, { id: candidate.userId, suspended: false })]],
      [profiles, [full(profiles, { id: 1, userId: candidate.userId, accountType: candidate.accountType ?? null, workEmailDomain: workDomain, workEmailVerifiedAt: NOW, paused: false, referralCapacity: 3 })]],
    ]);
    const db = await database();
    const directory = createCompanyDirectory(drizzleCompanySource(db));
    for (const companySeed of LAUNCH_COMPANY_SEED) {
      const publicCompany = await directory.get(companySeed.slug);
      const internalCompany = await directory.record(companySeed.slug);
      const sameCompany = companySeed.slug === seed.slug;
      expect(publicCompany?.referrerPresence).toBe(sameCompany ? "present" : "none");
      expect(internalCompany?.openToReferrals).toBe(sameCompany);
      for (const requestDomain of companySeed.domains) {
        const family = await resolveListedCompanyDomainFamily(db, requestDomain);
        expect(family.primaryDomain).toBe(companySeed.domains[0]);
        expect(new Set(family.domains)).toEqual(new Set(companySeed.domains));
        expect(isVerifiedEmployeeOfCompany(candidate, family.domains)).toBe(publicCompany?.referrerPresence === "present");
        expect(isOpenReferrer(candidate, family.domains, 0)).toBe(internalCompany?.openToReferrals);
      }
    }
  });
});
