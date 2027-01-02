// SEO-company-backend: the scheduled company SEO refresh stays bounded (COMPANY_SEO_REFRESH_BATCH identities, 2 at
// once, 12 s each),
// keeps failures per item, rotates hidden/unknown rows behind older work and does nothing while off.
import { describe, expect, it, vi } from "vitest";
import type { CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import { buildCompanySeoDirectory, COMPANY_SEO_UNINVENTORIED_LIMIT_MAX, createMysqlUninventoriedDirectoryDomains } from "./companySeoDirectory";
import { currentRefreshSignal } from "./companySeoAbort";
import { COMPANY_SEO_ABANDON_GRACE_MS, COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_BUDGET_MS, COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS, COMPANY_SEO_REFRESH_ITEM_MS, createCompanySeoRefresh, type CompanySeoRefreshDeps } from "./companySeoRefresh";
import { COMPANY_SEO_REFRESH_EXPIRED_MAX, COMPANY_SEO_REFRESH_EXPIRING_MAX } from "./companySeoStore";
import { COMPANY_SEO_MAX_AGE_MS } from "../shared/companySeo";
import { createCompanySeoStore } from "./companySeoStore";
import type { CompanySeoRefreshResult, CompanySeoTarget } from "./companySeoService";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const company = (id: number, slug: string, status: "listed" | "hidden" = "listed"): CompanyRecord =>
  ({ id, slug, name: slug, initials: "XX", industry: "", location: "", functions: "[]", blurb: "", status, sortOrder: id, updatedAt: new Date(T0) });
const view = () => buildCompanySeoDirectory(
  [company(1, "cedar-labs"), company(2, "hush-co", "hidden")],
  [{ companyId: 1, domain: "cedar-labs.com", isPrimary: true }, { companyId: 1, domain: "cedarlabs.io", isPrimary: false }, { companyId: 2, domain: "hush.com", isPrimary: true }] satisfies CompanyDomainRecord[],
);

function harness(options: { due?: string[]; expired?: string[]; expiring?: Array<{ domain: string; expiresAtMs: number }>; candidates?: string[]; demand?: Map<string, number>; missing?: string[]; result?: (target: CompanySeoTarget) => Promise<CompanySeoRefreshResult>; enabled?: boolean; itemMs?: number; budgetMs?: number; clock?: () => number } = {}) {
  const listRefreshDue = vi.fn(async () => options.due ?? []);
  const listRefreshExpired = vi.fn(async () => options.expired ?? []);
  const listRefreshExpiring = vi.fn(async (limit: number) => (options.expiring ?? []).slice(0, limit));
  const listRefreshCandidates = vi.fn(async (limit: number) => (options.candidates ?? []).slice(0, limit));
  const reserveRefresh = vi.fn(async () => "1");
  const listUninventoried = vi.fn(async () => options.missing ?? []);
  let running = 0, peak = 0;
  const refresh = vi.fn(async (target: CompanySeoTarget) => {
    running += 1; peak = Math.max(peak, running);
    try { return await (options.result ? options.result(target) : Promise.resolve("published" as const)); } finally { running -= 1; }
  });
  const loadDirectory = vi.fn(async () => view());
  const deps: CompanySeoRefreshDeps = {
    enabled: () => options.enabled ?? true,
    store: () => ({
      listRefreshDue, reserveRefresh,
      ...(options.expired === undefined ? {} : { listRefreshExpired }),
      ...(options.expiring === undefined ? {} : { listRefreshExpiring }),
      ...(options.candidates === undefined ? {} : { listRefreshCandidates }),
    }),
    ...(options.demand ? { demandOf: async () => options.demand! } : {}),
    service: () => ({ refresh }) as never,
    loadDirectory, listUninventoried, itemMs: options.itemMs,
    ...(options.budgetMs === undefined ? {} : { budgetMs: options.budgetMs }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  };
  return { run: createCompanySeoRefresh(deps), listRefreshDue, listRefreshExpired, listRefreshExpiring, listRefreshCandidates, reserveRefresh, listUninventoried, refresh, loadDirectory, peak: () => peak };
}
const ctx = { nowMs: T0, windowKey: "2026-12-17T08:00Z" };

describe("company-seo-refresh", () => {
  it("off: reads and writes nothing", async () => {
    const h = harness({ enabled: false, due: ["cedar-labs.com"] });
    expect(await h.run(ctx)).toEqual({ processed: 0, failed: 0, skipped: "company SEO off" });
    expect(h.listRefreshDue).not.toHaveBeenCalled();
    expect(h.loadDirectory).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("takes due rows first, then uninventoried listed companies, never more than the batch", async () => {
    const due = Array.from({ length: 20 }, (_, index) => `firm${index}.com`);
    const h = harness({ due, missing: ["cedar-labs.com", "firm1.com", "z1.com", "z2.com", "z3.com"] });
    await h.run(ctx);
    expect(h.listRefreshDue).toHaveBeenCalledWith(COMPANY_SEO_REFRESH_BATCH, T0);
    expect(h.listUninventoried).toHaveBeenCalledWith(COMPANY_SEO_REFRESH_BATCH - due.length);
    expect(h.refresh).toHaveBeenCalledTimes(24);
    const full = harness({ due: Array.from({ length: COMPANY_SEO_REFRESH_BATCH }, (_, index) => `firm${index}.com`) });
    await full.run(ctx);
    expect(full.listUninventoried).not.toHaveBeenCalled();
    expect(full.refresh).toHaveBeenCalledTimes(COMPANY_SEO_REFRESH_BATCH);
  });

  it("BUG-8241: asks the uninventoried read with a limit the real directory reader accepts when the due queue is short", async () => {
    // 08:06 and 01:04 UTC on 2 Jan: the due queue was short, the fill asked for 180 - picked (up to 179), and the
    // directory reader's old 1..25 bound threw before it reached the database. The remainder of the batch must be
    // accepted by the same reader the production job wires.
    const h = harness({ candidates: ["firm0.com"] });
    const out = await h.run(ctx);
    expect(h.listUninventoried).toHaveBeenCalledWith(COMPANY_SEO_REFRESH_BATCH - 1);
    expect(out.failed).toBe(0);
    const read = createMysqlUninventoriedDirectoryDomains(async () => null);
    expect(COMPANY_SEO_UNINVENTORIED_LIMIT_MAX).toBeGreaterThanOrEqual(COMPANY_SEO_REFRESH_BATCH);
    // Past validation the missing database is the only thing left; the old bound threw "limit must be 1..25".
    await expect(read(COMPANY_SEO_REFRESH_BATCH - 1)).rejects.toThrow("Company SEO directory unavailable");
    await expect(read(COMPANY_SEO_UNINVENTORIED_LIMIT_MAX + 1)).rejects.toThrow(`limit must be 1..${COMPANY_SEO_UNINVENTORIED_LIMIT_MAX}`);
  });

  it("BUG-8241: stops starting new identities when the wall-clock budget is spent and leaves the rest due for the next hour", async () => {
    const due = Array.from({ length: 6 }, (_, index) => `firm${index}.com`);
    let now = 1_000_000;
    const h = harness({
      due, budgetMs: 100, clock: () => now,
      result: async () => { now += 60; return "published"; },
    });
    const out = await h.run(ctx);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["firm0.com", "firm1.com"]);
    expect(out.processed).toBe(2);
    expect(out.failed).toBe(0);
    expect(out.itemFailures).toBe(0);
    expect(out.notes).toEqual([expect.stringMatching(/^budget: stopped starting new identities after \d+ s with 4 identities left for the next run$/)]);
  });

  it("BUG-8241: the default budget plus one in-flight item stays well inside the Worker cron's 15-minute limit", () => {
    // Cloudflare Workers cron triggers have a 15-minute wall-clock limit; a run ends within budget + one item deadline
    // + abandon grace, and runs on the :30 sweeps tick beside two sweeps that took ~7 s on 2 Jan.
    expect(COMPANY_SEO_REFRESH_BUDGET_MS + COMPANY_SEO_REFRESH_ITEM_MS + COMPANY_SEO_ABANDON_GRACE_MS).toBeLessThan(8 * 60_000);
  });

  it("refreshes a directory primary as its directory identity and a candidate as worldwide, reading boards afresh", async () => {
    const h = harness({ due: ["cedar-labs.com", "northwind.com"] });
    await h.run(ctx);
    const targets = h.refresh.mock.calls.map(call => call[0]);
    expect(targets).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "directory", identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" } }),
      { kind: "worldwide", identity: { kind: "worldwide", domain: "northwind.com" } },
    ]));
    for (const call of h.refresh.mock.calls) expect(call[1]).toEqual({ reserveFirst: true, maxAgeMs: 0 });
  });

  it("never refreshes a hidden, alias-only or ambiguous row; it rotates the row behind older work", async () => {
    const h = harness({ due: ["hush.com", "cedarlabs.io"] });
    expect(await h.run(ctx)).toMatchObject({ processed: 2, failed: 0 });
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.reserveRefresh.mock.calls.map(call => call[0])).toEqual(["hush.com", "cedarlabs.io"]);
  });

  it("at most four at once; a failed or slow item is an item failure, never the run's verdict", async () => {
    const due = Array.from({ length: 10 }, (_, index) => `firm${index}.com`);
    const h = harness({
      due, itemMs: 20,
      result: async target => {
        await new Promise(resolve => setTimeout(resolve, 5));
        if (target.identity.domain === "firm1.com") return "unavailable:read_failed";
        // A read that ignores the deadline until the refresh aborts it, which is what a stalled
        // upstream does: it stops only because the refresh cancelled it, and it says so.
        if (target.identity.domain === "firm2.com") {
          const signal = currentRefreshSignal();
          return new Promise<CompanySeoRefreshResult>((_, reject) => {
            if (!signal) return;
            if (signal.aborted) reject(new Error("aborted"));
            else signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          });
        }
        if (target.identity.domain === "firm3.com") throw new Error("ECONNRESET");
        return "published";
      },
    });
    const output = await h.run(ctx);
    expect(h.peak()).toBeLessThanOrEqual(4);
    expect(output).toMatchObject({ processed: 7, failed: 0, itemFailures: 3 });
  });

  it("counts a deferred domain as processed, not an item failure", async () => {
    const h = harness({ due: ["cedar-labs.com"], result: async () => "deferred" });
    expect(await h.run(ctx)).toMatchObject({ processed: 1, failed: 0, itemFailures: 0 });
  });

  it("a store failure listing due work fails the run so the scheduler retries it", async () => {
    const h = harness();
    h.listRefreshDue.mockRejectedValueOnce(new Error("Company SEO storage unavailable"));
    await expect(h.run(ctx)).rejects.toThrow("Company SEO storage unavailable");
  });

  it("nothing due: one bounded read and no directory load", async () => {
    const h = harness();
    expect(await h.run(ctx)).toEqual({ processed: 0, failed: 0 });
    expect(h.loadDirectory).not.toHaveBeenCalled();
  });

  it("runs its batch through a factory store whose adapter has only the due scan", async () => {
    const due = Array.from({ length: COMPANY_SEO_REFRESH_BATCH }, (_, index) => `firm${index}.com`);
    const rows = due.map(domain => ({
      domain, schemaVersion: 1 as const, refreshGeneration: "1", generation: null, companyId: null,
      payload: null, digest: null, checkedAt: null, expiresAt: null, generatedAt: null, contentLastmod: null,
      updatedAt: new Date(T0 - 50 * 60_000),
    }));
    const store = createCompanySeoStore({
      withLockedRow: async () => { throw new Error("reserve not expected in this fixture"); },
      read: async () => undefined,
      scan: async () => [],
      scanRefreshDue: async (_before: Date, limit: number) => rows.slice(0, limit),
      scanRefreshExpired: async () => [],
    });
    const refresh = vi.fn(async () => "published" as const);
    const run = createCompanySeoRefresh({
      store: () => store,
      service: () => ({ refresh }) as never,
      loadDirectory: async () => view(),
      listUninventoried: async () => [],
    });
    expect(await run(ctx)).toMatchObject({ processed: COMPANY_SEO_REFRESH_BATCH, failed: 0, itemFailures: 0 });
    expect(refresh).toHaveBeenCalledTimes(COMPANY_SEO_REFRESH_BATCH);
  });
});

describe("company-seo-refresh registration", () => {
  it("runs hourly after careers-site-refresh and on the :30 sweeps tick (BUG-8241)", async () => {
    const { SCHEDULED_JOBS } = await import("./scheduledJobRegistry");
    const { jobInTickScope } = await import("../shared/scheduledJobs");
    const names = SCHEDULED_JOBS.map(job => job.name);
    expect(names.indexOf("company-seo-refresh")).toBe(names.indexOf("careers-site-refresh") + 1);
    expect(jobInTickScope("company-seo-refresh", "sweeps")).toBe(true);
    expect(jobInTickScope("company-seo-refresh", "main")).toBe(false);
    const job = SCHEDULED_JOBS.find(entry => entry.name === "company-seo-refresh");
    expect(job).toMatchObject({ windowMs: 60 * 60_000, leaseMs: 25 * 60_000 });
    expect(job?.description.length).toBeLessThanOrEqual(200);
  });
});

// SEO-company-capacity (owner, 1 Jan 2027): the batch is only large enough if it covers the directory inside one
// validity window. The directory held 899 companies on 1 Jan 2027 and the window is six hours, so 180 x 6 = 1,080 is
// the smallest round batch with headroom. At 25 the cycle was 36 hours against a six-hour window, and pages expired in
// waves: 766 companies in the sitemap at 19:00, 735 at 19:44, 582 at 20:44 on an unmoved build.
describe("capacity against the validity window", () => {
  it("re-derives the whole directory inside one validity window", () => {
    const windowHours = COMPANY_SEO_MAX_AGE_MS / 3_600_000;
    expect(COMPANY_SEO_REFRESH_BATCH * windowHours).toBeGreaterThanOrEqual(900);
  });
});

// COMPANY-seo-expired-named (#7913): an already-lapsed publication is retried ahead of due work, deduplicated
// against the demand-ranked candidates, and expired or failing identities are named in the run notes.
describe("expired publications first and named in notes", () => {
  it("puts expired domains ahead of demand-ranked due candidates even when recently updated, and dedupes them", async () => {
    const h = harness({
      due: ["demanded.com", "lapsed.com", "other.com"],
      expired: ["lapsed.com"],
      demand: new Map([["demanded.com", 9]]),
    });
    const out = await h.run(ctx);
    expect(h.listRefreshExpired).toHaveBeenCalledWith(COMPANY_SEO_REFRESH_EXPIRED_MAX, T0);
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["lapsed.com", "demanded.com", "other.com"]);
    expect(out.processed).toBe(3);
  });

  it("fills the 180 cap with expired first, then demand-ranked candidates, never more than the batch", async () => {
    const expired = Array.from({ length: COMPANY_SEO_REFRESH_EXPIRED_MAX }, (_, index) => `lapsed${index}.com`);
    const candidates = Array.from({ length: 300 }, (_, index) => `due${index}.com`);
    const h = harness({ expired, candidates });
    const out = await h.run(ctx);
    const order = h.refresh.mock.calls.map(call => call[0].identity.domain);
    expect(order).toHaveLength(COMPANY_SEO_REFRESH_BATCH);
    expect(order.slice(0, COMPANY_SEO_REFRESH_EXPIRED_MAX)).toEqual(expired);
    expect(new Set(order).size).toBe(COMPANY_SEO_REFRESH_BATCH);
    expect(h.listUninventoried).not.toHaveBeenCalled();
    expect(out.processed).toBe(COMPANY_SEO_REFRESH_BATCH);
  });

  it("dedupes an expired domain that is also in the candidate list", async () => {
    const h = harness({ expired: ["lapsed.com"], candidates: ["lapsed.com", "other.com"] });
    await h.run(ctx);
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["lapsed.com", "other.com"]);
  });

  it("names expired domains still expired at the end of the run and failed domains, and a clean run emits no notes", async () => {
    const h = harness({
      due: ["failing.com", "fine.com"],
      expired: ["lapsed.com"],
      result: async target => target.identity.domain === "lapsed.com" ? "deferred"
        : target.identity.domain === "failing.com" ? "unavailable:read_failed" : "published",
    });
    const out = await h.run(ctx);
    expect(out.notes).toEqual(expect.arrayContaining([
      expect.stringMatching(/^expired: lapsed\.com /),
      "failed: failing.com (unavailable:read_failed)",
    ]));
    expect(out.notes?.join("\n")).not.toContain("fine.com");
    expect(out).toMatchObject({ itemFailures: 1 });
    expect(out.notes?.length).toBe(2);
    const clean = harness({ due: ["fine.com"], expired: ["fine.com"], result: async () => "published" });
    expect(await clean.run(ctx)).not.toHaveProperty("notes");
  });

  it("names a thrown refresh error by class without its message", async () => {
    const h = harness({ due: ["boom.com"], result: async () => { throw new TypeError("private-sentinel detail"); } });
    const out = await h.run(ctx);
    expect(out.notes).toEqual(["failed: boom.com (TypeError)"]);
    expect(JSON.stringify(out.notes)).not.toContain("private-sentinel");
  });

  it("bounds the notes to 20 lines of 300 characters", async () => {
    const due = Array.from({ length: 30 }, (_, index) => `fail${index}.com`);
    const h = harness({ due, result: async () => "unavailable:read_failed" });
    const out = await h.run(ctx);
    expect(out.notes).toHaveLength(20);
    for (const line of out.notes!) expect(line.length).toBeLessThanOrEqual(300);
  });
});

// COMPANY-seo-expiring-soon: expiry first, demand second. A copy about to lapse is the only thing
// that matters at that moment, because the sitemap drops an expired row the moment it expires and the page stays gone
// until the queue reaches it again. The order is expiry, then demand, then the oldest-first arrival order.
describe("expiry first, demand second", () => {
  it("renews a copy inside the horizon before a high-demand copy refreshed recently, and asks for the horizon", async () => {
    const h = harness({
      candidates: ["demanded.com", "expiring.com", "old.com"],
      expiring: [{ domain: "expiring.com", expiresAtMs: T0 + 30 * 60_000 }],
      demand: new Map([["demanded.com", 9]]),
    });
    const out = await h.run(ctx);
    expect(h.listRefreshExpiring).toHaveBeenCalledWith(COMPANY_SEO_REFRESH_EXPIRING_MAX, T0, COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS);
    expect(h.listRefreshExpired).not.toHaveBeenCalled();
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["expiring.com", "demanded.com", "old.com"]);
    expect(out.processed).toBe(3);
  });

  it("keeps the store's expiry order inside the horizon instead of re-ranking it by demand", async () => {
    const h = harness({
      expiring: [
        { domain: "soon.com", expiresAtMs: T0 + 10 * 60_000 },
        { domain: "later.com", expiresAtMs: T0 + 80 * 60_000 },
      ],
      candidates: ["later.com", "demanded.com", "soon.com"],
      demand: new Map([["later.com", 5], ["demanded.com", 9]]),
    });
    await h.run(ctx);
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["soon.com", "later.com", "demanded.com"]);
  });

  it("leads with an already-lapsed copy, names it expired, and names a still-current one as expiring", async () => {
    const h = harness({
      expiring: [
        { domain: "lapsed.com", expiresAtMs: T0 - 60_000 },
        { domain: "soon.com", expiresAtMs: T0 + 60_000 },
      ],
      candidates: ["demanded.com"],
      demand: new Map([["demanded.com", 9]]),
      result: async target => target.identity.domain === "demanded.com" ? "published" : "deferred",
    });
    const out = await h.run(ctx);
    expect(h.refresh.mock.calls.map(call => call[0].identity.domain)).toEqual(["lapsed.com", "soon.com", "demanded.com"]);
    expect(out.notes).toEqual([
      "expired: lapsed.com publication still expired at the end of the run (last result: deferred)",
      "expiring: soon.com publication expired before this run renewed it (last result: deferred)",
    ]);
  });

  it("fills the batch with expiring rows first, then demand-ranked candidates, never more than the batch", async () => {
    const expiring = Array.from({ length: COMPANY_SEO_REFRESH_EXPIRED_MAX }, (_, index) => ({ domain: `soon${index}.com`, expiresAtMs: T0 + index * 1_000 }));
    const candidates = Array.from({ length: 300 }, (_, index) => `due${index}.com`);
    const h = harness({ expiring, candidates });
    await h.run(ctx);
    const order = h.refresh.mock.calls.map(call => call[0].identity.domain);
    expect(order).toHaveLength(COMPANY_SEO_REFRESH_BATCH);
    expect(order.slice(0, COMPANY_SEO_REFRESH_EXPIRED_MAX)).toEqual(expiring.map(row => row.domain));
    expect(new Set(order).size).toBe(COMPANY_SEO_REFRESH_BATCH);
  });
});

describe("expiry horizon constants (2 Jan 2027, measured)", () => {
  it("keeps the lead longer than the gap between runs plus a worst-case run", () => {
    const worstRunMs = COMPANY_SEO_REFRESH_BUDGET_MS + COMPANY_SEO_REFRESH_ITEM_MS + COMPANY_SEO_ABANDON_GRACE_MS;
    expect(COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS).toBe(70 * 60_000);
    expect(COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS).toBeGreaterThan(60 * 60_000 + worstRunMs);
  });

  it("reads at least a batch of expiring copies, and far more than the lapsed read", () => {
    // Expiries arrive in cohorts, not evenly: the largest observed was 189 copies inside ten minutes, so a cap has to
    // cover a cohort rather than an average. The batch is what renews them, so the cap does not go below it.
    expect(COMPANY_SEO_REFRESH_EXPIRING_MAX).toBeGreaterThanOrEqual(COMPANY_SEO_REFRESH_BATCH);
    expect(COMPANY_SEO_REFRESH_EXPIRING_MAX).toBeGreaterThan(COMPANY_SEO_REFRESH_EXPIRED_MAX);
  });
});
