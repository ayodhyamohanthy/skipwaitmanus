import { describe, expect, it, vi } from "vitest";
import { companySeoSnapshots } from "../drizzle/schema";
import { COMPANY_SEO_ENABLED } from "../shared/companySeo";
import { serializeCompanySeoSnapshot, type CompanySeoSnapshotInput } from "./companySeoSnapshot";
import {
  COMPANY_SEO_REFRESH_DUE_MAX, COMPANY_SEO_REFRESH_EXPIRED_MAX, COMPANY_SEO_REFRESH_EXPIRING_MAX, createCompanySeoStore, createMysqlCompanySeoStore, CompanySeoStoreUnavailableError,
  type CompanySeoRowAdapter, type CompanySeoStoreRow,
} from "./companySeoStore";
import { COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_CANDIDATES } from "./companySeoRefresh";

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
function successful(domain = DOMAIN, nowMs = NOW, validForMs = 60_000): CompanySeoStoreRow {
  const input = { ...payload(nowMs), identity: { kind: "worldwide" as const, domain }, canonicalPath: `/companies/${domain}`,
    officialWebsite: `https://${domain}/careers`, validUntil: iso(nowMs + validForMs) };
  const { payload: stored, digest } = serializeCompanySeoSnapshot(input, nowMs);
  return { ...reserved(domain), generation: "1", payload: stored, digest, checkedAt: new Date(nowMs),
    expiresAt: new Date(nowMs + validForMs), generatedAt: new Date(nowMs), contentLastmod: new Date(nowMs), updatedAt: new Date(nowMs) };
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
    expect(COMPANY_SEO_ENABLED).toBe(true);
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
    const expired = await d.store.readByDomain(DOMAIN, NOW + 60_000);
    expect(expired.status).toBe("expired");
    // COMPANY-seo-stale-copy: an expired row hands its snapshot back, so a caller can serve the copy it already has
    // (marked) instead of answering as if the company had never been described.
    expect(expired.status === "expired" && expired.snapshot.payload.identity.domain).toBe(DOMAIN);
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
  it("lists only bounded intact refresh candidates without exposing evidence", async () => {
    const d = durable(), cutoff = NOW - 50 * 60_000;
    const candidates = [
      successful("expired-seo.com", NOW - 60 * 60_000), successful("current-seo.com", cutoff, 60 * 60_000),
      { ...reserved("reserved-seo.com"), updatedAt: new Date(cutoff) },
      { ...reserved("duplicate-seo.com"), updatedAt: new Date(cutoff) },
      { ...reserved("duplicate-seo.com"), updatedAt: new Date(cutoff) },
      { ...successful("corrupt-seo.com", NOW - 60 * 60_000), digest: "0".repeat(64) },
      { ...reserved("partial-seo.com"), updatedAt: new Date(cutoff), checkedAt: new Date(cutoff) },
      { ...reserved("Uppercase-seo.com"), updatedAt: new Date(cutoff) },
      { ...reserved("invalid-time-seo.com"), updatedAt: new Date(NaN) },
      { ...reserved("just-recent-seo.com"), updatedAt: new Date(cutoff + 1) },
      successful("recent-seo.com"), { ...reserved("future-seo.com"), updatedAt: new Date(NOW + 1) },
    ];
    const calls: { before: Date; limit: number }[] = [];
    const adapter = { ...d.adapter, async scanRefreshDue(before: Date, limit: number) {
      calls.push({ before, limit }); return candidates;
    } };
    const result = await createCompanySeoStore(adapter).listRefreshDue(25, NOW);
    expect(result).toEqual(["expired-seo.com", "current-seo.com", "reserved-seo.com", "duplicate-seo.com"]);
    expect(calls).toEqual([{ before: new Date(cutoff), limit: 25 }]);
    expect(JSON.stringify(result)).not.toMatch(/payload|digest|provider|private/);
  });
  it("accepts the full refresh batch as a due bound and filters the rows it returns", async () => {
    const d = durable(), cutoff = NOW - 50 * 60_000;
    const rows = [
      ...Array.from({ length: COMPANY_SEO_REFRESH_BATCH - 2 }, (_, index) => successful(`firm${index}.com`, NOW - 60 * 60_000)),
      { ...reserved("reserved-seo.com"), updatedAt: new Date(cutoff) },
      successful("recent-seo.com"),
    ];
    const calls: { before: Date; limit: number }[] = [];
    const store = createCompanySeoStore({ ...d.adapter, async scanRefreshDue(before: Date, limit: number) {
      calls.push({ before, limit }); return rows;
    } });
    const result = await store.listRefreshDue(COMPANY_SEO_REFRESH_BATCH, NOW);
    expect(result).toHaveLength(COMPANY_SEO_REFRESH_BATCH - 1);
    expect(result).not.toContain("recent-seo.com");
    expect(calls).toEqual([{ before: new Date(cutoff), limit: COMPANY_SEO_REFRESH_BATCH }]);
  });
  it("answers the wider candidate read through the due scan when the adapter has no candidate scan", async () => {
    const d = durable(), cutoff = NOW - 50 * 60_000;
    const rows = [
      successful("expired-seo.com", NOW - 60 * 60_000),
      { ...reserved("reserved-seo.com"), updatedAt: new Date(cutoff) },
      { ...reserved("corrupt-seo.com"), updatedAt: new Date(cutoff), digest: "0".repeat(64) },
      successful("recent-seo.com"),
    ];
    const calls: { before: Date; limit: number }[] = [];
    const store = createCompanySeoStore({ ...d.adapter, async scanRefreshDue(before: Date, limit: number) {
      calls.push({ before, limit }); return rows;
    } });
    expect(await store.listRefreshCandidates?.(COMPANY_SEO_REFRESH_CANDIDATES, NOW)).toEqual(["expired-seo.com", "reserved-seo.com"]);
    expect(calls).toEqual([{ before: new Date(cutoff), limit: COMPANY_SEO_REFRESH_CANDIDATES }]);
  });
  it("still prefers the candidate scan when the adapter provides one", async () => {
    const d = durable();
    const candidate = vi.fn(async () => [successful("candidate-seo.com", NOW - 60 * 60_000)]);
    const due = vi.fn(async () => [successful("due-seo.com", NOW - 60 * 60_000)]);
    const store = createCompanySeoStore({ ...d.adapter, scanRefreshCandidates: candidate, scanRefreshDue: due });
    expect(await store.listRefreshCandidates?.(2, NOW)).toEqual(["candidate-seo.com"]);
    expect(candidate).toHaveBeenCalledWith(new Date(NOW - 50 * 60_000), 2);
    expect(due).not.toHaveBeenCalled();
  });
  it("rejects a candidate read when the adapter has neither scan", async () => {
    const d = durable();
    await expect(d.store.listRefreshCandidates?.(COMPANY_SEO_REFRESH_CANDIDATES, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
  });
  it("bounds inventory across restart and rotates a reserved attempt before source I/O", async () => {
    const d = durable(); d.rows.set(DOMAIN, successful(DOMAIN, NOW - 60 * 60_000));
    const adapter = { ...d.adapter, async scanRefreshDue(before: Date, limit: number) {
      return [...d.rows.values()].filter(row => row.updatedAt <= before).slice(0, limit);
    } };
    const store = createCompanySeoStore(adapter);
    expect(await store.listRefreshDue(1, NOW)).toEqual([DOMAIN]);
    await store.reserveRefresh(DOMAIN, NOW);
    expect(await createCompanySeoStore(adapter).listRefreshDue(1, NOW)).toEqual([]);
    expect(await store.listRefreshDue(1, NOW + 50 * 60_000)).toEqual([DOMAIN]);
    const oversized = createCompanySeoStore({ ...d.adapter, scanRefreshDue: async () => [reserved(), reserved()] });
    await expect(oversized.listRefreshDue(1, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
    expect(d.rows.get(DOMAIN)?.payload).toEqual(successful(DOMAIN, NOW - 60 * 60_000).payload);
  });
  it("rejects invalid due bounds before adapter access", async () => {
    const d = durable(), scan = vi.fn(async () => []);
    const store = createCompanySeoStore({ ...d.adapter, scanRefreshDue: scan });
    for (const limit of [0, COMPANY_SEO_REFRESH_DUE_MAX + 1, 1.5, NaN, Infinity])
      await expect(store.listRefreshDue(limit, NOW)).rejects.toThrow("Invalid company SEO store arguments");
    for (const nowMs of [NaN, NOW + 0.5])
      await expect(store.listRefreshDue(1, nowMs)).rejects.toThrow("Invalid company SEO store arguments");
    expect(scan).not.toHaveBeenCalled();
  });
  it("keeps the due-read bound at or above the refresh batch", () => {
    expect(COMPANY_SEO_REFRESH_BATCH).toBeLessThanOrEqual(COMPANY_SEO_REFRESH_DUE_MAX);
  });
  it("sanitizes missing and failing due scans", async () => {
    const d = durable();
    await expect(d.store.listRefreshDue(1, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
    const failure = new Error("private-sentinel provider password=secret");
    const store = createCompanySeoStore({ ...d.adapter, scanRefreshDue: async () => { throw failure; } });
    await expect(store.listRefreshDue(1, NOW)).rejects.toThrow("Company SEO storage unavailable");
    await expect(store.listRefreshDue(1, NOW)).rejects.not.toThrow("private-sentinel");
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
  // COMPANY-seo-expired-named (#7913): an expired publication is read back by expiresAt order, bounded and skipping
  // corrupt rows, so the refresher can retry it ahead of due work and name it.
  it("lists only expired intact refresh rows, bounded and skipping corrupt rows", async () => {
    const d = durable();
    const scanRows = [
      successful("lapsed-a.com", NOW - 120_000, 60_000),
      successful("lapsed-b.com", NOW - 90_000, 30_000),
      successful("current.com", NOW, 60_000),
      { ...reserved("reserved-lapsed.com"), expiresAt: new Date(NOW - 60_000) },
      { ...successful("corrupt-lapsed.com", NOW - 120_000, 60_000), digest: "0".repeat(64) },
      successful("lapsed-a.com", NOW - 120_000, 60_000),
    ];
    const calls: { now: Date; limit: number }[] = [];
    const adapter = { ...d.adapter, async scanRefreshExpired(now: Date, limit: number) {
      calls.push({ now, limit });
      return scanRows.slice(0, limit);
    } };
    const result = await createCompanySeoStore(adapter).listRefreshExpired(COMPANY_SEO_REFRESH_EXPIRED_MAX, NOW);
    expect(result).toEqual(["lapsed-a.com", "lapsed-b.com"]);
    expect(calls).toEqual([{ now: new Date(NOW), limit: COMPANY_SEO_REFRESH_EXPIRED_MAX }]);
    expect(JSON.stringify(result)).not.toMatch(/payload|digest|provider|private/);
  });
  it("rejects out-of-range expired read bounds and sanitizes missing or failing scans", async () => {
    const d = durable(), scan = vi.fn(async () => []);
    const store = createCompanySeoStore({ ...d.adapter, scanRefreshExpired: scan });
    for (const limit of [0, COMPANY_SEO_REFRESH_EXPIRED_MAX + 1, 1.5, NaN, Infinity])
      await expect(store.listRefreshExpired(limit, NOW)).rejects.toThrow("Invalid company SEO store arguments");
    for (const nowMs of [NaN, NOW + 0.5])
      await expect(store.listRefreshExpired(1, nowMs)).rejects.toThrow("Invalid company SEO store arguments");
    expect(scan).not.toHaveBeenCalled();
    await expect(d.store.listRefreshExpired(1, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
    const failure = new Error("private-sentinel provider password=secret");
    const failing = createCompanySeoStore({ ...d.adapter, scanRefreshExpired: async () => { throw failure; } });
    await expect(failing.listRefreshExpired(1, NOW)).rejects.toThrow("Company SEO storage unavailable");
    await expect(failing.listRefreshExpired(1, NOW)).rejects.not.toThrow("private-sentinel");
    const oversized = createCompanySeoStore({ ...d.adapter, scanRefreshExpired: async () => [
      successful("a.com", NOW - 120_000, 60_000), successful("b.com", NOW - 120_000, 60_000),
    ] });
    await expect(oversized.listRefreshExpired(1, NOW)).rejects.toThrow(CompanySeoStoreUnavailableError);
  });
  // COMPANY-seo-expiring-soon: the same read with a horizon instead of the clock, soonest expiry
  // first and with the expiry attached, so the refresher can renew a copy before it lapses rather than after.
  it("lists the rows inside the expiry horizon soonest-first with their expiry, bounded", async () => {
    const d = durable();
    const scanRows = [
      successful("soon.com", NOW - 60_000, 60_000),
      successful("sooner.com", NOW - 30_000, 60_000),
      successful("later.com", NOW, 60 * 60_000),
      successful("outside.com", NOW, 6 * 60 * 60_000),
      { ...reserved("reserved-expiring.com"), expiresAt: new Date(NOW + 60_000) },
      { ...successful("corrupt.com", NOW - 60_000, 60_000), digest: "0".repeat(64) },
      successful("sooner.com", NOW - 30_000, 60_000),
    ];
    const calls: { before: Date; limit: number }[] = [];
    const adapter = { ...d.adapter, async scanRefreshExpiring(before: Date, limit: number) {
      calls.push({ before, limit }); return scanRows.slice(0, limit);
    } };
    const result = await createCompanySeoStore(adapter).listRefreshExpiring!(COMPANY_SEO_REFRESH_EXPIRING_MAX, NOW, 70 * 60_000);
    expect(result).toEqual([
      { domain: "soon.com", expiresAtMs: NOW },
      { domain: "sooner.com", expiresAtMs: NOW + 30_000 },
      { domain: "later.com", expiresAtMs: NOW + 60 * 60_000 },
    ]);
    expect(calls).toEqual([{ before: new Date(NOW + 70 * 60_000), limit: COMPANY_SEO_REFRESH_EXPIRING_MAX }]);
    expect(JSON.stringify(result)).not.toMatch(/payload|digest|provider|private/);
  });
  it("rejects an out-of-range expiry horizon or bound and sanitizes a missing or failing scan", async () => {
    const d = durable(), scan = vi.fn(async () => []);
    const store = createCompanySeoStore({ ...d.adapter, scanRefreshExpiring: scan });
    for (const horizon of [-1, NaN, NOW + 0.5])
      await expect(store.listRefreshExpiring!(1, NOW, horizon)).rejects.toThrow("Invalid company SEO store arguments");
    for (const limit of [0, COMPANY_SEO_REFRESH_EXPIRING_MAX + 1, 1.5])
      await expect(store.listRefreshExpiring!(limit, NOW, 60_000)).rejects.toThrow("Invalid company SEO store arguments");
    expect(scan).not.toHaveBeenCalled();
    await expect(d.store.listRefreshExpiring!(1, NOW, 60_000)).rejects.toThrow(CompanySeoStoreUnavailableError);
    const failure = new Error("private-sentinel provider password=secret");
    const failing = createCompanySeoStore({ ...d.adapter, scanRefreshExpiring: async () => { throw failure; } });
    await expect(failing.listRefreshExpiring!(1, NOW, 60_000)).rejects.toThrow("Company SEO storage unavailable");
    await expect(failing.listRefreshExpiring!(1, NOW, 60_000)).rejects.not.toThrow("private-sentinel");
  });
});
