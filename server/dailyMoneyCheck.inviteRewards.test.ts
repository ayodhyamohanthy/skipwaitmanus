// MONEY-check-invite-rewards (D-065): the daily money check's line for the action-gated invite-reward
// slice. Each personal referral reward row promises one pending invite reward for the inviter and one
// for the joiner (job seeker wallets); each legacy company coverage reward row promises one for its
// inviter (the joiner referrer side is off under D-055, and pre-D-055 referrer pending rows are left
// untouched). Every granted pending row carries exactly one action-gated `invite_reward_granted`
// ledger row (`source: "action_gated_reward"`, `referenceType: "pending_reward"`), and every such
// grant row names a granted pending row for the same user, role and count. Read-only, ids, counts
// and reasons only; supply-reward `invite_reward_granted` rows are a different slice and never
// reported here.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companyCoverageRewards, personalReferralRewards, tokenTransactions } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  createDailyMoneyCheck, defaultMoneyCheckDeps, FINDINGS_PREVIEW_LIMIT, listInviteRewardFindings, type DailyMoneyCheckDeps,
} from "./dailyMoneyCheck";
import { COMPANY_COVERAGE_REWARD_TOKENS, PERSONAL_REFERRAL_REWARD_TOKENS } from "./db";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({
  ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values,
});
const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);

/** Personal invite #1: inviter user #7 and joiner user #8 each get 1 pending credit. */
const personalReward = (over: Row = {}): Row => full(personalReferralRewards, {
  id: 1, invitationId: 11, inviterUserId: 7, joinerUserId: 8, joinerEmailHash: "a".repeat(64),
  tokenCount: PERSONAL_REFERRAL_REWARD_TOKENS, createdAt: new Date(NOW - 6 * DAY_MS), ...over,
});
/** Legacy company-coverage reward #1: inviter user #9 gets 1 pending credit; joiner user #10's referrer side is off under D-055. */
const coverageReward = (over: Row = {}): Row => full(companyCoverageRewards, {
  id: 1, invitationId: 12, inviterUserId: 9, joinerUserId: 10,
  tokenCount: COMPANY_COVERAGE_REWARD_TOKENS, createdAt: new Date(NOW - 7 * DAY_MS), ...over,
});
const pendingRow = (id: number, userId: number, role: "job_seeker" | "referrer", over: Row = {}): Row => full(tokenTransactions, {
  id, userId, role, tokenCount: 1, kind: "invite_reward_pending", source: null, rewardStatus: "pending",
  qualifiedByType: null, qualifiedById: null, qualifiedAt: null, createdAt: new Date(NOW - 6 * DAY_MS), ...over,
});
const grantedPending = (id: number, userId: number, role: "job_seeker" | "referrer", over: Row = {}): Row => pendingRow(id, userId, role, {
  rewardStatus: "granted", qualifiedByType: "referral_request", qualifiedById: "500", qualifiedAt: new Date(NOW - 3 * DAY_MS), ...over,
});
const grantRow = (id: number, pendingId: number, userId: number, role: "job_seeker" | "referrer", over: Row = {}): Row => full(tokenTransactions, {
  id, userId, role, tokenCount: 1, kind: "invite_reward_granted", source: "action_gated_reward",
  referenceType: "pending_reward", referenceId: String(pendingId), idempotencyKey: `reward-${pendingId}`,
  rewardStatus: "granted", qualifiedByType: "referral_request", qualifiedById: "500", qualifiedAt: new Date(NOW - 3 * DAY_MS),
  createdAt: new Date(NOW - 3 * DAY_MS), ...over,
});

type Seed = { personal: Row[]; coverage: Row[]; txns: Row[] };
/**
 * A clean slice. Personal invite #1 has its inviter pending #101 (granted by action-gated grant
 * #201) and joiner pending #102 (still pending). Legacy coverage invite #1 has inviter pending #103
 * (granted by grant #202) and a pre-D-055 joiner referrer pending #104 left untouched.
 */
function cleanSeed(): Seed {
  return {
    personal: [personalReward()],
    coverage: [coverageReward()],
    txns: [
      pendingRow(101, 7, "job_seeker", { rewardStatus: "granted", qualifiedByType: "referral_request", qualifiedById: "500", qualifiedAt: new Date(NOW - 3 * DAY_MS) }),
      grantRow(201, 101, 7, "job_seeker"),
      pendingRow(102, 8, "job_seeker"),
      grantedPending(103, 9, "job_seeker"),
      grantRow(202, 103, 9, "job_seeker"),
      pendingRow(104, 10, "referrer", { createdAt: new Date(NOW - 40 * DAY_MS) }),
    ],
  };
}

function load(seed: Seed) {
  store.reset([[personalReferralRewards, seed.personal], [companyCoverageRewards, seed.coverage], [tokenTransactions, seed.txns]]);
}
function loadWith(change: (seed: Seed) => void) {
  const seed = cleanSeed();
  change(seed);
  load(seed);
}
/** The clean seed with only the named token row replaced by `patch`. */
function patchRow(seed: Seed, id: number, patch: Row) {
  seed.txns = seed.txns.map(row => (row.id === id ? { ...row, ...patch } : row));
}
const snapshot = () => JSON.stringify([store.rows(personalReferralRewards), store.rows(companyCoverageRewards), store.rows(tokenTransactions)]);
const find = () => listInviteRewardFindings(NOW, 50);
const contains = async (text: string) => expect(await find()).toContain(text);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  load(cleanSeed());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("listInviteRewardFindings (MONEY-check-invite-rewards, D-065)", () => {
  it("reports nothing for a clean slice: a still-pending reward and a pre-D-055 referrer pending row are not findings", async () => {
    expect(await find()).toEqual([]);
  });

  it("ignores supply-reward invite_reward_granted rows (a different slice)", async () => {
    loadWith(seed => {
      seed.txns.push(full(tokenTransactions, {
        id: 300, userId: 20, role: "job_seeker", tokenCount: 3, kind: "invite_reward_granted", source: "banded:supply_reward",
        sourceCycleKey: "supply:9", idempotencyKey: "supply-unlock:9", createdAt: new Date(NOW - 2 * DAY_MS),
      }));
    });
    expect(await find()).toEqual([]);
  });

  it("reads every page on one repeatable-read, read-only snapshot and writes nothing", async () => {
    const transaction = vi.spyOn(store.db, "transaction");
    const before = snapshot();
    await find();
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
    expect(snapshot()).toBe(before);
  });

  describe("invite_reward_grant_unbacked", () => {
    it("reports a grant row whose pending row does not exist", async () => {
      loadWith(seed => patchRow(seed, 201, { referenceId: "999" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) names pending row #999, which does not exist");
    });

    it("reports a grant row whose referenceType is not pending_reward or whose referenceId is not an id", async () => {
      loadWith(seed => patchRow(seed, 201, { referenceType: "other" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) referenceType other is not pending_reward");
      loadWith(seed => patchRow(seed, 201, { referenceId: "abc" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) referenceId abc is not a pending invite reward id");
      loadWith(seed => patchRow(seed, 201, { referenceType: null }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) referenceType null is not pending_reward");
    });

    it("reports a grant row that disagrees with its pending row on user, role or count", async () => {
      loadWith(seed => patchRow(seed, 201, { tokenCount: 2 }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 2 credit(s)) disagrees with pending row #101: user #7, role job_seeker, 1 credit(s)");
      loadWith(seed => patchRow(seed, 201, { userId: 70 }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #70, job_seeker, 1 credit(s)) disagrees with pending row #101: user #7, role job_seeker, 1 credit(s)");
      loadWith(seed => patchRow(seed, 201, { role: "referrer" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, referrer, 1 credit(s)) disagrees with pending row #101: user #7, role job_seeker, 1 credit(s)");
    });

    it("reports a grant row whose pending row is not marked granted", async () => {
      loadWith(seed => patchRow(seed, 101, { rewardStatus: "pending" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) names pending row #101, which is not marked granted (pending)");
    });

    it("reports a grant row whose idempotency key does not name its pending row", async () => {
      loadWith(seed => patchRow(seed, 201, { idempotencyKey: "reward-999" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) has idempotencyKey reward-999, expected reward-101");
    });

    it("reports a pending row referenced by more than one action-gated grant row", async () => {
      loadWith(seed => { seed.txns.push(grantRow(203, 101, 7, "job_seeker", { idempotencyKey: "reward-101-dup" })); });
      await contains("invite_reward_grant_unbacked: pending row #101 has 2 action-gated grant ledger rows, expected 1");
    });

    it("names a pending row of another kind rather than treating it as an invite reward", async () => {
      loadWith(seed => { seed.txns.push(full(tokenTransactions, { id: 301, userId: 7, role: "job_seeker", tokenCount: 5, kind: "purchase", source: "purchased_balance", referenceType: "payment_fulfillment", referenceId: "41", idempotencyKey: "payment-credit-41", createdAt: new Date(NOW - 2 * DAY_MS) })); });
      loadWith(seed => patchRow(seed, 201, { referenceId: "301" }));
      await contains("invite_reward_grant_unbacked: grant ledger row #201 (user #7, job_seeker, 1 credit(s)) names pending row #301, which does not exist");
    });
  });

  describe("invite_reward_pending_granted_unbacked", () => {
    it("reports a granted pending row with no action-gated grant ledger row", async () => {
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 201); });
      await contains("invite_reward_pending_granted_unbacked: pending row #101 (user #7, job_seeker, 1 credit(s)) is marked granted but has 0 unique invite_reward_granted row(s) (source action_gated_reward, referenceType pending_reward, referenceId 101, idempotencyKey reward-101), expected 1");
    });

    it("reports a granted pending row whose grant row has the wrong count", async () => {
      loadWith(seed => patchRow(seed, 201, { tokenCount: 2 }));
      await contains("invite_reward_pending_granted_unbacked: pending row #101 (user #7, job_seeker, 1 credit(s)) is marked granted but has 0 unique invite_reward_granted row(s) (source action_gated_reward, referenceType pending_reward, referenceId 101, idempotencyKey reward-101), expected 1");
    });
  });

  describe("invite_reward_reward_unbacked", () => {
    it("reports a repeated personal inviter's missing pending row", async () => {
      loadWith(seed => {
        seed.personal.push(personalReward({ id: 2, invitationId: 13, joinerUserId: 11, joinerEmailHash: "b".repeat(64) }));
        seed.txns.push(pendingRow(105, 11, "job_seeker"));
      });
      expect(await find()).toEqual([
        "invite_reward_reward_unbacked: personal referral reward #2 (inviter user #7) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))",
      ]);
    });

    it("reports an extra pending row for an already-backed personal inviter", async () => {
      loadWith(seed => { seed.txns.push(pendingRow(105, 7, "job_seeker")); });
      expect(await find()).toEqual([
        "invite_reward_reward_unbacked: pending row #105 (user #7, job_seeker, 1 credit(s)) matches no reward row",
      ]);
    });

    it("reports nothing when a repeated personal inviter has one pending row per promise", async () => {
      loadWith(seed => {
        seed.personal.push(personalReward({ id: 2, invitationId: 13, joinerUserId: 11, joinerEmailHash: "b".repeat(64) }));
        seed.txns.push(pendingRow(105, 11, "job_seeker"), pendingRow(106, 7, "job_seeker"));
      });
      expect(await find()).toEqual([]);
    });

    it("reports a repeated coverage inviter's missing pending row without requiring a referrer row", async () => {
      loadWith(seed => { seed.coverage.push(coverageReward({ id: 2, invitationId: 13, joinerUserId: 11 })); });
      expect(await find()).toEqual([
        "invite_reward_reward_unbacked: company coverage reward #2 (inviter user #9) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))",
      ]);
    });

    it("reports nothing when a repeated coverage inviter has one pending row per promise", async () => {
      loadWith(seed => {
        seed.coverage.push(coverageReward({ id: 2, invitationId: 13, joinerUserId: 11 }));
        seed.txns.push(pendingRow(105, 9, "job_seeker"));
      });
      expect(await find()).toEqual([]);
    });

    it("does not reuse a personal inviter's pending row for a coverage promise", async () => {
      loadWith(seed => { seed.coverage.push(coverageReward({ id: 2, invitationId: 13, inviterUserId: 7, joinerUserId: 11 })); });
      expect(await find()).toEqual([
        "invite_reward_reward_unbacked: company coverage reward #2 (inviter user #7) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))",
      ]);
    });

    it("reports nothing when personal and coverage promises to the same inviter are both backed", async () => {
      loadWith(seed => {
        seed.coverage.push(coverageReward({ id: 2, invitationId: 13, inviterUserId: 7, joinerUserId: 11 }));
        seed.txns.push(pendingRow(105, 7, "job_seeker"));
      });
      expect(await find()).toEqual([]);
    });

    it("reports a personal referral reward with the wrong token count and the pending rows it then does not match", async () => {
      loadWith(seed => { seed.personal[0]!.tokenCount = PERSONAL_REFERRAL_REWARD_TOKENS + 1; });
      const lines = await find();
      expect(lines).toContain(`invite_reward_reward_unbacked: personal referral reward #1 (inviter user #7, joiner user #8) has tokenCount ${PERSONAL_REFERRAL_REWARD_TOKENS + 1}, expected ${PERSONAL_REFERRAL_REWARD_TOKENS}`);
      expect(lines).toContain(`invite_reward_reward_unbacked: personal referral reward #1 (inviter user #7) has no matching invite_reward_pending row (role job_seeker, ${PERSONAL_REFERRAL_REWARD_TOKENS + 1} credit(s))`);
      expect(lines).toContain(`invite_reward_reward_unbacked: personal referral reward #1 (joiner user #8) has no matching invite_reward_pending row (role job_seeker, ${PERSONAL_REFERRAL_REWARD_TOKENS + 1} credit(s))`);
      expect(lines).toContain("invite_reward_reward_unbacked: pending row #101 (user #7, job_seeker, 1 credit(s)) matches no reward row");
      expect(lines).toContain("invite_reward_reward_unbacked: pending row #102 (user #8, job_seeker, 1 credit(s)) matches no reward row");
    });

    it("reports a personal referral reward missing its joiner's pending row", async () => {
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 102); });
      await contains("invite_reward_reward_unbacked: personal referral reward #1 (joiner user #8) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))");
    });

    it("reports a personal referral reward missing its inviter's pending row", async () => {
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 101 && row.id !== 201); });
      await contains("invite_reward_reward_unbacked: personal referral reward #1 (inviter user #7) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))");
    });

    it("reports a legacy company coverage reward with the wrong token count or missing its inviter pending row", async () => {
      loadWith(seed => { seed.coverage[0]!.tokenCount = COMPANY_COVERAGE_REWARD_TOKENS + 1; });
      let lines = await find();
      expect(lines).toContain(`invite_reward_reward_unbacked: company coverage reward #1 (inviter user #9, joiner user #10) has tokenCount ${COMPANY_COVERAGE_REWARD_TOKENS + 1}, expected ${COMPANY_COVERAGE_REWARD_TOKENS}`);
      expect(lines).toContain(`invite_reward_reward_unbacked: company coverage reward #1 (inviter user #9) has no matching invite_reward_pending row (role job_seeker, ${COMPANY_COVERAGE_REWARD_TOKENS + 1} credit(s))`);
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 103 && row.id !== 202); });
      lines = await find();
      expect(lines).toContain("invite_reward_reward_unbacked: company coverage reward #1 (inviter user #9) has no matching invite_reward_pending row (role job_seeker, 1 credit(s))");
    });

    it("reports a pending row that matches no reward row", async () => {
      loadWith(seed => { seed.coverage = []; });
      await contains("invite_reward_reward_unbacked: pending row #103 (user #9, job_seeker, 1 credit(s)) matches no reward row");
      loadWith(seed => { seed.txns.push(pendingRow(105, 30, "job_seeker")); });
      await contains("invite_reward_reward_unbacked: pending row #105 (user #30, job_seeker, 1 credit(s)) matches no reward row");
    });
  });
});

describe("the daily money check carries the invite-reward findings", () => {
  function deps(overrides: Partial<DailyMoneyCheckDeps> = {}) {
    const sent: Array<{ subject: string; text: string }> = [];
    const value: DailyMoneyCheckDeps = {
      auditWallets: vi.fn(async () => ({ checkedWallets: 1, mismatches: [], integrity: [] })),
      listCreditedPayments: vi.fn(async () => []),
      countPaymentCreditRows: vi.fn(async () => []),
      listParkedPayments: vi.fn(async () => []),
      listUnmatchedRefunds: vi.fn(async () => []),
      listStaleCheckouts: vi.fn(async () => []),
      summarizeStaleCheckouts: vi.fn(async () => ({ total: 0, users: 0, oldest: null, newest: null })),
      listAllocatedAsks: vi.fn(async () => []),
      listLegacyPlanWallets: vi.fn(async () => []),
      listAskDeliverySpendsWhileWaiting: vi.fn(async () => []),
      listDoublyReversedSpends: vi.fn(async () => []),
      listAskCostMismatches: vi.fn(async () => []),
      listRefundsAfterPickup: vi.fn(async () => []),
      listReferredPastDeadline: vi.fn(async () => []),
      sendEmail: vi.fn(async (input: { subject: string; text: string }) => { sent.push(input); return true; }),
      recordActivity: vi.fn(async () => undefined),
      ...overrides,
    };
    return { deps: value, sent };
  }

  it("is wired into the default dependencies the scheduled job runs with", () => {
    expect(typeof listInviteRewardFindings).toBe("function");
    expect(defaultMoneyCheckDeps.listInviteRewardFindings).toBe(listInviteRewardFindings);
  });

  it("asks for at most FINDINGS_PREVIEW_LIMIT lines and sends every finding in the owner's one daily message", async () => {
    loadWith(seed => {
      seed.txns = seed.txns.filter(row => row.id !== 201);
      seed.personal[0]!.tokenCount = 2;
    });
    const slice = vi.fn(listInviteRewardFindings);
    const { deps: value, sent } = deps({ listInviteRewardFindings: slice });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(slice).toHaveBeenCalledWith(NOW, FINDINGS_PREVIEW_LIMIT);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("invite_reward_pending_granted_unbacked: pending row #101 (user #7, job_seeker, 1 credit(s)) is marked granted");
    expect(sent[0]!.text).toContain("invite_reward_reward_unbacked: personal referral reward #1 (inviter user #7, joiner user #8) has tokenCount 2, expected 1");
  });

  it("sends nothing when the invite-reward slice is clean", async () => {
    const { deps: value, sent } = deps({ listInviteRewardFindings });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toEqual([]);
  });
});
