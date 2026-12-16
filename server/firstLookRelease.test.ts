import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { companyOpportunities, jobs, referralRequests } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { FIRST_LOOK_RELEASE_BATCH, createFirstLookRelease, isRulesRequest, listLapsedFirstLooks, type LapsedFirstLook } from "./firstLookRelease";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const NOW = Date.parse("2026-10-16T12:00:00.000Z");
const context = { nowMs: NOW, windowKey: "2026-10-16T12:00Z" };

describe("first-look release sweep", () => {
  it("asks for lapsed first looks, oldest first, in one bounded batch", async () => {
    const listLapsed = vi.fn(async () => [] as LapsedFirstLook[]);
    const release = vi.fn();
    expect(await createFirstLookRelease({ listLapsed, release })(context)).toEqual({ processed: 0, failed: 0 });
    expect(listLapsed).toHaveBeenCalledWith(new Date(NOW), FIRST_LOOK_RELEASE_BATCH);
    expect(release).not.toHaveBeenCalled();
  });

  it("releases each lapsed ask under its own row lock and counts only real releases", async () => {
    const lapsed: LapsedFirstLook[] = [{ id: 601 }, { id: 602 }, { id: 603 }];
    // 602 was claimed between the listing and its locked re-check: not released, not a failure.
    const release = vi.fn(async (requestId: number) => ({ released: requestId !== 602 }));
    const output = await createFirstLookRelease({ listLapsed: async () => lapsed, release })(context);
    expect(output).toEqual({ processed: 2, failed: 0 });
    expect(release.mock.calls).toEqual([[601, NOW], [602, NOW], [603, NOW]]);
  });

  it("keeps going past a failing ask and reports the first cause", async () => {
    const cause = new Error("Your referral credit wallet is unavailable; contact support to restore this credit");
    const release = vi.fn(async (requestId: number) => {
      if (requestId === 601) throw cause;
      if (requestId === 602) throw new Error("second");
      return { released: true };
    });
    const output = await createFirstLookRelease({ listLapsed: async () => [{ id: 601 }, { id: 602 }, { id: 603 }], release })(context);
    expect(output).toEqual({ processed: 1, failed: 2, firstError: cause });
  });

  it("releases nothing on a repeated sweep because release itself is idempotent", async () => {
    const released = new Set<number>();
    const release = vi.fn(async (requestId: number) => {
      const fresh = !released.has(requestId);
      released.add(requestId);
      return { released: fresh };
    });
    const sweep = createFirstLookRelease({ listLapsed: async () => [{ id: 601 }], release });
    expect((await sweep(context)).processed).toBe(1);
    expect((await sweep(context)).processed).toBe(0);
  });
});

describe("D-517: a rules request stays with its poster (never released to colleagues)", () => {
  it("treats a stored rules version as a rules request and an empty/absent value as a plain post", () => {
    expect(isRulesRequest("9f21c4aa77b31e05")).toBe(true);
    expect(isRulesRequest(" 9f21c4aa77b31e05 ")).toBe(true);
    expect(isRulesRequest(null)).toBe(false);
    expect(isRulesRequest(undefined)).toBe(false);
    expect(isRulesRequest("")).toBe(false);
    expect(isRulesRequest("   ")).toBe(false);
  });
});

describe("listLapsedFirstLooks", () => {
  const store = createInMemoryDrizzle();
  const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
  const LAPSED = new Date(NOW - 3_600_000);
  const ask = (over: Row = {}): Row => full(referralRequests, { id: 501, jobId: 11, jobSeekerId: 7, referrerId: null, personalPitch: "I shipped the redesign this role describes.", status: "pending", revision: 0, waitingForCoverage: false, createdAt: new Date(NOW - 2 * 86_400_000), updatedAt: new Date(NOW), firstLookReferrerId: 9, firstLookUntil: LAPSED, opportunityId: 55, ...over });
  const post = (over: Row = {}): Row => full(companyOpportunities, { id: 55, ownerId: 9, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Product Designer", targetRoleUrl: "https://careers.acme.com/designer", isActive: true, expiresAt: new Date(NOW + 10 * 86_400_000), ...over });

  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
    mocks.createPool.mockResolvedValue({});
    mocks.drizzle.mockReturnValue(store.db);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("lists a lapsed plain-post request for release", async () => {
    store.reset([
      [jobs, [full(jobs, { id: 11, company: "acme.com", title: "Role from shared job link" })]],
      [companyOpportunities, [post()]],
      [referralRequests, [ask()]],
    ]);
    expect(await listLapsedFirstLooks(new Date(NOW), FIRST_LOOK_RELEASE_BATCH)).toEqual([{ id: 501 }]);
  });

  it("skips a lapsed request answered on a post with rules, so it stays with the poster", async () => {
    store.reset([
      [jobs, [full(jobs, { id: 11, company: "acme.com", title: "Role from shared job link" })]],
      [companyOpportunities, [post({ askRules: JSON.stringify([{ kind: "check", text: "Meet every must-have in the job post" }]), askRulesVersion: "9f21c4aa77b31e05" })]],
      [referralRequests, [ask({ askRulesVersion: "9f21c4aa77b31e05" })]],
    ]);
    expect(await listLapsedFirstLooks(new Date(NOW), FIRST_LOOK_RELEASE_BATCH)).toEqual([]);
  });

  it("still lists a lapsed plain request beside a rules request, so only the rules request stays", async () => {
    store.reset([
      [jobs, [full(jobs, { id: 11, company: "acme.com", title: "Role from shared job link" })]],
      [companyOpportunities, [post(), post({ id: 56, ownerId: 10, askRulesVersion: "9f21c4aa77b31e05" })]],
      [referralRequests, [ask(), ask({ id: 502, opportunityId: 56, askRulesVersion: "9f21c4aa77b31e05" })]],
    ]);
    expect(await listLapsedFirstLooks(new Date(NOW), FIRST_LOOK_RELEASE_BATCH)).toEqual([{ id: 501 }]);
  });
});
