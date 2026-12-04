import { describe, expect, it, vi } from "vitest";
import { companySeoSnapshots } from "../drizzle/schema";
import { COMPANY_SEO_ENABLED } from "../shared/companySeo";
import { serializeCompanySeoSnapshot, type CompanySeoSnapshotInput } from "./companySeoSnapshot";
import {
  createCompanySeoStore, createMysqlCompanySeoStore, CompanySeoStoreUnavailableError,
  type CompanySeoRowAdapter, type CompanySeoStoreRow,
} from "./companySeoStore";

const NOW = Date.parse("2026-12-03T12:00:00.000Z"), DOMAIN = "cedar-labs.com";
const iso = (ms: number) => new Date(ms).toISOString();
function payload(nowMs = NOW, name = "Cedar Labs"): CompanySeoSnapshotInput {
  return { version: 1, state: "empty", identity: { kind: "worldwide", domain: DOMAIN },
    canonicalPath: `/companies/${DOMAIN}`, name, officialWebsite: `https://${DOMAIN}/careers`,
    jobs: [], sources: [], checkedAt: iso(nowMs), total: 0, truncated: false,
    generatedAt: iso(nowMs), validUntil: iso(nowMs + 60_000) };
}
function reserved(domain = DOMAIN): CompanySeoStoreRow {
  return { domain, schemaVersion: 1, refreshGeneration: "1", generation: null, companyId: null,
    payload: null, digest: null, checkedAt: null, expiresAt: null, generatedAt: null, contentLastmod: null, updatedAt: new Date(NOW) };
}
function successful(domain = DOMAIN): CompanySeoStoreRow {
  const input = payload(), { payload: stored, digest } = serializeCompanySeoSnapshot(input, NOW);
  return { ...reserved(domain), generation: "1", payload: stored, digest, checkedAt: new Date(NOW),
    expiresAt: new Date(NOW + 60_000), generatedAt: new Date(NOW), contentLastmod: new Date(NOW) };
}
/** One durable adapter shared by new store instances. The mutex models the row
 * boundary, NOT proof of MySQL's locks, rollback, precision or isolation. */
function durable() {
  const rows = new Map<string, CompanySeoStoreRow>();
  const writes: object[] = [], scans: { after: string | null; limit: number }[] = [];
  let tail = Promise.resolve();
  const adapter: CompanySeoRowAdapter = {
    async withLockedRow(domain, createAt, action) {
      const previous = tail;
      let release = () => {};
      tail = new Promise<void>(resolve => { release = resolve; });
      await previous;
      let local = rows.get(domain), changed = false;
      const pending: object[] = [];
      if (!local && createAt) { local = { ...reserved(domain), refreshGeneration: "0", updatedAt: createAt }; changed = true; }
      try {
        const result = await action(local, async update => {
          if (!local) throw new Error("missing fixture row");
          local = { ...local, ...update,
            refreshGeneration: "refreshGeneration" in update ? update.refreshGeneration.toString() : local.refreshGeneration,
            generation: "generation" in update ? update.generation.toString() : local.generation };
          pending.push(update); changed = true;
        });
        if (changed && local) rows.set(domain, local);
        writes.push(...pending);
        return result;
      } finally { release(); }
    },
    async read(domain) { return rows.get(domain); },
    async scan(after, limit) {
      scans.push({ after, limit });
      return [...rows.values()].filter(row => after === null || row.domain > after)
        .sort((a, b) => a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0).slice(0, limit);
    },
  };
  return { rows, writes, scans, adapter, store: createCompanySeoStore(adapter) };
}
const args = (generation = "1", nowMs = NOW) => ({ domain: DOMAIN, generation, companyId: null, payload: payload(nowMs), nowMs });

describe("durable company SEO storage state machine", () => {
  it("distinguishes missing and a committed content-free reservation across restart", async () => {
    const d = durable();
    expect(await d.store.readByDomain(DOMAIN, NOW)).toEqual({ status: "missing" });
    expect(await d.store.reserveRefresh(DOMAIN, NOW)).toBe("1");
    const restarted = createCompanySeoStore(d.adapter);
    expect(await restarted.readByDomain(DOMAIN, NOW)).toEqual({ status: "reserved", refreshGeneration: "1" });
    expect(await restarted.reserveRefresh(DOMAIN, NOW + 1)).toBe("2");
    expect(d.rows.get(DOMAIN)?.payload).toBeNull();
    expect(d.rows.get(DOMAIN)?.updatedAt).toEqual(new Date(NOW + 1));
    expect(COMPANY_SEO_ENABLED).toBe(false);
  });
  it("serializes concurrent reservations and fences reversed completions across stores", async () => {
    const d = durable(), restarted = createCompanySeoStore(d.adapter);
    expect(await Promise.all([d.store.reserveRefresh(DOMAIN, NOW), restarted.reserveRefresh(DOMAIN, NOW)])).toEqual(["1", "2"]);
    expect(await restarted.upsertSuccessful(args("2"))).toBe("published");
    const before = structuredClone(d.rows.get(DOMAIN));
    expect(await d.store.upsertSuccessful({ ...args("1"), payload: payload(NOW, "Old content") })).toBe("stale");
    expect(d.rows.get(DOMAIN)).toEqual(before);
    expect(await restarted.reserveRefresh(DOMAIN, NOW + 1)).toBe("3");
    expect(d.rows.get(DOMAIN)?.payload).toEqual(before?.payload);
    expect((await restarted.readByDomain(DOMAIN, NOW + 1)).status).toBe("current");
  });
  it("publishes atomically, replays without mutation and conflicts on changed digest", async () => {
    const d = durable(); await d.store.reserveRefresh(DOMAIN, NOW);
    expect(await d.store.upsertSuccessful(args())).toBe("published");
    const before = structuredClone(d.rows.get(DOMAIN)), count = d.writes.length;
    expect(await d.store.upsertSuccessful(args("1", NOW + 1))).toBe("replay");
    expect(await d.store.upsertSuccessful({ ...args(), payload: payload(NOW, "Different") })).toBe("conflict");
    expect(d.rows.get(DOMAIN)).toEqual(before); expect(d.writes).toHaveLength(count);
    const result = await d.store.readByDomain(DOMAIN, NOW);
    expect(result).toMatchObject({ status: "current", snapshot: { domain: DOMAIN, generation: "1", refreshGeneration: "1",
      companyId: null, contentLastmod: iso(NOW), payload: serializeCompanySeoSnapshot(payload(), NOW).payload } });
    expect(JSON.stringify(result)).not.toMatch(/presence|demand|indexable|driver|userId/);
  });
  it("refuses unreserved future and missing generations without creating rows", async () => {
    const d = durable(); expect(await d.store.upsertSuccessful(args())).toBe("stale");
    expect(d.rows.size).toBe(0); await d.store.reserveRefresh(DOMAIN, NOW);
    expect(await d.store.upsertSuccessful(args("2"))).toBe("stale"); expect(d.writes).toHaveLength(1);
  });
  it.each([null, new Date(NOW - 5000)])("preserves verified same-content lastmod %s across generations", async lastmod => {
    const d = durable(); d.rows.set(DOMAIN, { ...successful(), contentLastmod: lastmod });
    await d.store.reserveRefresh(DOMAIN, NOW + 1000);
    expect(await d.store.upsertSuccessful(args("2", NOW + 1000))).toBe("published");
    expect(d.rows.get(DOMAIN)?.contentLastmod).toEqual(lastmod);
    await d.store.reserveRefresh(DOMAIN, NOW + 2000);
    expect(await d.store.upsertSuccessful({ ...args("3", NOW + 2000), payload: payload(NOW + 2000, "Changed") })).toBe("published");
    expect(d.rows.get(DOMAIN)?.contentLastmod).toEqual(new Date(NOW + 2000));
  });
  it("derives lastmod on first publish; retains historical lastmod on expired same-digest refresh", async () => {
    const d = durable(); d.rows.set(DOMAIN, successful());
    expect(await d.store.readByDomain(DOMAIN, NOW + 60_000)).toEqual({ status: "expired" });
    await d.store.reserveRefresh(DOMAIN, NOW + 60_000);
    expect(await d.store.upsertSuccessful(args("2", NOW + 60_000))).toBe("published");
    expect(d.rows.get(DOMAIN)?.contentLastmod).toEqual(new Date(NOW));
  });
  it.each(["9007199254740991", "9007199254740992", "18446744073709551614"])("keeps counter %s exact through reserve and publish", async counter => {
    const d = durable(); d.rows.set(DOMAIN, { ...reserved(), refreshGeneration: counter });
    const token = (BigInt(counter) + BigInt(1)).toString();
    expect(await d.store.reserveRefresh(DOMAIN, NOW)).toBe(token);
    expect(await d.store.upsertSuccessful(args(token))).toBe("published");
    expect(d.rows.get(DOMAIN)?.generation).toBe(token);
  });
  it("refuses unsigned-64 overflow without changing the durable row", async () => {
    const d = durable(), row = { ...reserved(), refreshGeneration: "18446744073709551615" }; d.rows.set(DOMAIN, row);
    await expect(d.store.reserveRefresh(DOMAIN, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
    expect(d.rows.get(DOMAIN)).toEqual(row); expect(d.writes).toEqual([]);
  });
  it("models both SQL counters as bigint rather than number", () => {
    for (const column of [companySeoSnapshots.refreshGeneration, companySeoSnapshots.generation]) {
      expect(column.mapFromDriverValue("9007199254740993")).toBe(BigInt("9007199254740993"));
      expect(column.mapFromDriverValue("18446744073709551615")).toBe(BigInt("18446744073709551615"));
    }
  });
  it.each([
    { schemaVersion: 2 }, { refreshGeneration: "01" }, { refreshGeneration: "18446744073709551616" },
    { generation: "2" }, { generation: "0" }, { generation: null }, { companyId: -1 },
    { digest: "a".repeat(64) }, { payload: null }, { payload: "{broken/private-sentinel" },
    { payload: { userId: "private-sentinel" } }, { checkedAt: null }, { checkedAt: new Date(NOW - 1) },
    { expiresAt: new Date(NOW + 59_999) }, { generatedAt: new Date(NOW - 1) },
    { contentLastmod: new Date(NOW + 1) }, { updatedAt: new Date(NOW - 1) }, { updatedAt: new Date(NOW + 1) },
    { updatedAt: new Date(NaN) }, { domain: "different.com" },
  ])("fails closed on corrupt successful tuple %j without repairing it", async patch => {
    const d = durable(), row = { ...successful(), ...patch }; d.rows.set(DOMAIN, row);
    expect(await d.store.readByDomain(DOMAIN, NOW)).toEqual({ status: "corrupt" });
    await expect(d.store.reserveRefresh(DOMAIN, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
    await expect(d.store.upsertSuccessful(args())).rejects.toThrow(CompanySeoStoreUnavailableError);
    expect(d.rows.get(DOMAIN)).toEqual(row); expect(d.writes).toEqual([]);
  });
  it.each([{ digest: "a".repeat(64) }, { companyId: 1 }, { contentLastmod: new Date(NOW) }, { checkedAt: new Date(NOW) }])(
    "does not reinterpret a partial reservation %j as healthy empty", async patch => {
      const d = durable(); d.rows.set(DOMAIN, { ...reserved(), ...patch });
      expect(await d.store.readByDomain(DOMAIN, NOW)).toEqual({ status: "corrupt" });
    });
  it("validates retained expired evidence before classifying expiration", async () => {
    const d = durable(); d.rows.set(DOMAIN, { ...successful(), digest: "a".repeat(64) });
    expect(await d.store.readByDomain(DOMAIN, NOW + 60_000)).toEqual({ status: "corrupt" });
  });
  it("filters scanned rows and advances the keyset even on an empty result page", async () => {
    const d = durable();
    d.rows.set("a-company.com", reserved("a-company.com"));
    d.rows.set("b-company.com", { ...reserved("b-company.com"), digest: "bad" });
    d.rows.set(DOMAIN, successful());
    const first = await d.store.listCurrent(null, 2, NOW);
    expect(first).toEqual({ snapshots: [], nextCursor: "b-company.com" });
    const second = await d.store.listCurrent(first.nextCursor, 2, NOW);
    expect(second.snapshots).toHaveLength(1); expect(second.nextCursor).toBeNull();
    expect(d.scans).toEqual([{ after: null, limit: 2 }, { after: "b-company.com", limit: 2 }]);
    expect(await d.store.listCurrent(null, 100, NOW + 60_000)).toEqual({ snapshots: [], nextCursor: null });
  });
  it("permits a terminal empty scan after an exact full page", async () => {
    const d = durable(); d.rows.set(DOMAIN, successful());
    expect((await d.store.listCurrent(null, 1, NOW)).nextCursor).toBe(DOMAIN);
    expect(await d.store.listCurrent(DOMAIN, 1, NOW)).toEqual({ snapshots: [], nextCursor: null });
  });
  it.each(["Cedar-labs.com", " cedar-labs.com", "https://cedar-labs.com", "localhost", ""]) (
    "rejects noncanonical domain %s before database access", async domain => {
      const d = durable(), read = vi.spyOn(d.adapter, "read"), lock = vi.spyOn(d.adapter, "withLockedRow");
      await expect(d.store.reserveRefresh(domain, NOW)).rejects.toThrow("Invalid company SEO store arguments");
      await expect(d.store.readByDomain(domain, NOW)).rejects.toThrow("Invalid company SEO store arguments");
      await expect(d.store.upsertSuccessful({ ...args(), domain })).rejects.toThrow("Invalid company SEO store arguments");
      await expect(d.store.listCurrent(domain, 1, NOW)).rejects.toThrow("Invalid company SEO store arguments");
      expect(read).not.toHaveBeenCalled(); expect(lock).not.toHaveBeenCalled(); expect(d.scans).toEqual([]);
    });
  it.each(["0", "01", "-1", "1.0", "1e3", "9007199254740992.1", "18446744073709551616"]) (
    "rejects invalid publication token %s without mutation", async generation => {
      const d = durable(); await expect(d.store.upsertSuccessful(args(generation))).rejects.toThrow("Invalid company SEO store arguments");
      expect(d.rows.size).toBe(0);
    });
  it.each([NaN, Infinity, NOW + 0.5, Date.parse("0999-12-31T23:59:59Z"), Date.parse("+010000-01-01T00:00:00Z")])(
    "rejects invalid app-clock %s before reads or writes", async nowMs => {
      const d = durable(); await expect(d.store.reserveRefresh(DOMAIN, nowMs)).rejects.toThrow("Invalid company SEO store arguments");
      await expect(d.store.readByDomain(DOMAIN, nowMs)).rejects.toThrow("Invalid company SEO store arguments");
      await expect(d.store.listCurrent(null, 1, nowMs)).rejects.toThrow("Invalid company SEO store arguments"); expect(d.rows.size).toBe(0);
    });
  it.each([0, -1, 101, 1.5, NaN, Infinity])("rejects unbounded scan size %s", async limit => {
    const d = durable(); await expect(d.store.listCurrent(null, limit, NOW)).rejects.toThrow("Invalid company SEO store arguments");
    expect(d.scans).toEqual([]);
  });
  it.each([{ companyId: 0 }, { companyId: 1.5 }, { companyId: Number.MAX_SAFE_INTEGER + 1 },
    { payload: Object.assign(payload(), { userId: "private-sentinel" }) },
    { payload: { ...payload(), identity: { kind: "worldwide" as const, domain: "other.com" }, canonicalPath: "/companies/other.com", officialWebsite: "https://other.com" } },
    { nowMs: NOW - 1 }])("rejects invalid publication arguments %j before mutation", async patch => {
      const d = durable(); await expect(d.store.upsertSuccessful({ ...args(), ...patch })).rejects.toThrow("Invalid company SEO store arguments");
      expect(d.rows.size).toBe(0);
    });
  it("rejects publication generated before its reservation", async () => {
    const d = durable(); await d.store.reserveRefresh(DOMAIN, NOW + 1);
    await expect(d.store.upsertSuccessful({ ...args(), nowMs: NOW + 1 })).rejects.toThrow("Invalid company SEO store arguments");
    expect(d.rows.get(DOMAIN)?.payload).toBeNull();
  });
  it("sanitizes every adapter and database factory failure without logging raw errors", async () => {
    const d = durable(), log = vi.spyOn(console, "error"), warn = vi.spyOn(console, "warn");
    const failure = new Error("driver private-sentinel password=user@example.com");
    vi.spyOn(d.adapter, "read").mockRejectedValue(failure); vi.spyOn(d.adapter, "scan").mockRejectedValue(failure);
    vi.spyOn(d.adapter, "withLockedRow").mockRejectedValue(failure);
    for (const call of [() => d.store.readByDomain(DOMAIN, NOW), () => d.store.reserveRefresh(DOMAIN, NOW),
      () => d.store.upsertSuccessful(args()), () => d.store.listCurrent(null, 1, NOW),
      () => createMysqlCompanySeoStore(async () => { throw failure; }).readByDomain(DOMAIN, NOW),
      () => createMysqlCompanySeoStore(async () => null).reserveRefresh(DOMAIN, NOW)]) {
      await expect(call()).rejects.toThrow("Company SEO storage unavailable");
      await expect(call()).rejects.not.toThrow("private-sentinel");
    }
    expect(log).not.toHaveBeenCalled(); expect(warn).not.toHaveBeenCalled(); log.mockRestore(); warn.mockRestore();
  });
});
