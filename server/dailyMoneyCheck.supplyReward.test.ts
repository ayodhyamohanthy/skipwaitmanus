// MONEY-check-supply-reward (D-457, D-473, D-065): the daily money check's line for the live
// supply-reward slice. Each grant is reconciled against the ledger rows its writers keep (one
// `invite_reward_granted` unlock row, one `credit_spend` per unit spent, 0-unit reversals that
// restore nothing), against its own state, unlock decision and the 3-a-month cap; every
// supply-reward spend must name a grant that was unlocked for the spending person; and the
// D-457 (3)(c) 10% monthly share is read for this month and last. Supply-reward rows also stay
// out of the banded purchased-lot and group-plan purchased-receipt id lookups they share
// numeric creditGrantIds with. Read-only, ids, counts and reasons only.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bandedReferralBalances, groupPlanGrantReceipts, referralTransitionEvents, supplyRewardGrants, tokenTransactions, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  createDailyMoneyCheck, defaultMoneyCheckDeps, FINDINGS_PREVIEW_LIMIT, listBandedMoneyCheckFindings,
  listGroupPlanMoneyCheckFindings, listSupplyRewardFindings, MONEY_CHECK_BATCH, type DailyMoneyCheckDeps,
} from "./dailyMoneyCheck";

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

const user = (id: number, canonicalPersonId: number | null): Row => full(users, { id, openId: `open-${id}`, canonicalPersonId, createdAt: new Date(NOW - 90 * DAY_MS) });
/** Unlocked grant #1: inviter person #1 (user #7), joiner person #2 (user #8), unlocked 21 Dec by event #70. */
const grant = (over: Row = {}): Row => full(supplyRewardGrants, {
  id: 1, inviterCanonicalPersonId: 1, inviterUserId: 7, joinerCanonicalPersonId: 2, joinerUserId: 8,
  companyKey: "acme", companyDomain: "acme.test", invitationId: 1, status: "unlocked", grantedMonthKey: "2026-12",
  unitsGranted: 3, unitsRemaining: 1, unlockedAt: new Date(NOW - 10 * DAY_MS), expiresAt: new Date(NOW + 80 * DAY_MS),
  unlockTransitionEventId: 70, createdAt: new Date(NOW - 20 * DAY_MS), updatedAt: new Date(NOW - 5 * DAY_MS), ...over,
});
const event = (over: Row = {}): Row => full(referralTransitionEvents, {
  id: 70, referralRequestId: 500, operationKey: "op-70", actorUserId: 8, action: "approve", fromStatus: "pending",
  resultingStatus: "approved", resultingRevision: 2, createdAt: new Date(NOW - 10 * DAY_MS), ...over,
});
const unlockRow = (id: number, grantId: number, over: Row = {}): Row => full(tokenTransactions, {
  id, userId: 7, role: "job_seeker", tokenCount: 3, kind: "invite_reward_granted", source: "banded:supply_reward",
  sourceCycleKey: `supply:${grantId}`, idempotencyKey: `supply-unlock:${grantId}`, createdAt: new Date(NOW - 10 * DAY_MS), ...over,
});
const spendRow = (id: number, grantId: number | null, over: Row = {}): Row => full(tokenTransactions, {
  id, userId: 7, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:supply_reward:mid",
  sourceCycleKey: grantId === null ? null : `supply:${grantId}`, referenceType: "referral_request", referenceId: `${id}#1`,
  idempotencyKey: `ask-${id}#1`, creditGrantId: grantId, createdAt: new Date(NOW - 5 * DAY_MS), ...over,
});
const reversalRow = (id: number, spendId: number, grantId: number): Row => full(tokenTransactions, {
  id, userId: 7, role: "job_seeker", tokenCount: 0, kind: "withdrawal_refund", source: "banded:supply_reward:mid",
  sourceCycleKey: `supply:${grantId}`, referenceType: "referral_request", referenceId: `${spendId}#refund#1`,
  idempotencyKey: `ask-${spendId}#refund#1`, reversesTransactionId: spendId, creditGrantId: grantId, createdAt: new Date(NOW - 4 * DAY_MS),
});
const paidSpend = (id: number, when: Date): Row => full(tokenTransactions, {
  id, userId: 20, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:purchased:mid",
  referenceType: "referral_request", referenceId: `${id}#1`, idempotencyKey: `paid-${id}#1`, creditGrantId: 900, createdAt: when,
});

type Seed = { users: Row[]; grants: Row[]; events: Row[]; txns: Row[] };
/**
 * A clean slice. Grant #1 is unlocked with 3 granted and 2 spends (one returned by a 0-unit
 * reversal, which restores nothing), so 1 remains. Grant #2 was unlocked in September by the
 * joiner's alias account, spent once and expired. Grant #3 was capped, grant #4 is still waiting
 * for its first decision. December has 2 supply-reward sends against 20 paid sends: exactly 10%.
 */
function cleanSeed(): Seed {
  return {
    users: [user(7, 1), user(8, 2), user(9, 2), user(11, 3), user(12, 4), user(13, 4), user(14, 5), user(15, 7), user(20, 6), user(21, null)],
    grants: [
      grant(),
      grant({ id: 2, joinerCanonicalPersonId: 4, joinerUserId: 12, companyKey: "globex", companyDomain: "globex.test", invitationId: 2, status: "expired", grantedMonthKey: "2026-09", unitsRemaining: 0, unlockedAt: at("2026-09-01T10:00:00Z"), expiresAt: at("2026-11-30T10:00:00Z"), unlockTransitionEventId: 71, updatedAt: at("2026-12-01T00:00:00Z") }),
      grant({ id: 3, joinerCanonicalPersonId: 5, joinerUserId: 14, companyKey: "initech", companyDomain: "initech.test", invitationId: 3, status: "capped", grantedMonthKey: null, unitsRemaining: 0, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null }),
      grant({ id: 4, joinerCanonicalPersonId: 7, joinerUserId: 15, companyKey: "umbrella", companyDomain: "umbrella.test", invitationId: 4, status: "pending_first_decision", grantedMonthKey: null, unitsRemaining: 0, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null }),
    ],
    events: [event(), event({ id: 71, referralRequestId: 501, operationKey: "op-71", actorUserId: 13, action: "pass", resultingStatus: "pending", createdAt: at("2026-09-01T10:00:00Z") })],
    txns: [
      unlockRow(100, 1),
      spendRow(101, 1, { createdAt: at("2026-12-26T09:00:00Z") }),
      spendRow(102, 1, { createdAt: at("2026-12-26T10:00:00Z") }),
      reversalRow(103, 102, 1),
      unlockRow(104, 2, { createdAt: at("2026-09-01T10:00:00Z") }),
      spendRow(105, 2, { createdAt: at("2026-09-10T10:00:00Z") }),
      ...Array.from({ length: 20 }, (_, i) => paidSpend(200 + i, at(`2026-12-${String(i + 1).padStart(2, "0")}T08:00:00Z`))),
    ],
  };
}

function load(seed: Seed) {
  store.reset([[users, seed.users], [supplyRewardGrants, seed.grants], [referralTransitionEvents, seed.events], [tokenTransactions, seed.txns]]);
}
/** The clean seed with `change` applied to a fresh copy. */
function loadWith(change: (seed: Seed) => void) {
  const seed = cleanSeed();
  change(seed);
  load(seed);
}
const grantOf = (seed: Seed, id: number): Row => {
  const found = seed.grants.find(row => row.id === id);
  if (!found) throw new Error(`fixture grant #${id} missing`);
  return found;
};
const snapshot = () => JSON.stringify([store.rows(users), store.rows(supplyRewardGrants), store.rows(referralTransitionEvents), store.rows(tokenTransactions)]);
const find = () => listSupplyRewardFindings(NOW, 50);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  load(cleanSeed());
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("listSupplyRewardFindings (MONEY-check-supply-reward, D-457, D-473)", () => {
  it("reports nothing for a clean slice: a 0-unit reversal is not a spend restored, an expired grant keeps its earlier spend, an alias account's decision unlocks, and exactly 10% is not over", async () => {
    expect(await find()).toEqual([]);
  });

  it("reads every page on one repeatable-read, read-only snapshot", async () => {
    const transaction = vi.spyOn(store.db, "transaction");
    await find();
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "repeatable read", accessMode: "read only" });
  });

  describe("supply_reward_grant_ledger_mismatch", () => {
    it("reports an unlocked grant whose units remaining disagree with its spend rows", async () => {
      loadWith(seed => { grantOf(seed, 1).unitsRemaining = 2; });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) has 2 unit(s) remaining but 3 granted - 2 spend row(s) = 1"]);
    });

    it("counts a 0-unit reversal as nothing: a grant that put the returned unit back is drift", async () => {
      loadWith(seed => { grantOf(seed, 1).unitsRemaining = 2; seed.txns = seed.txns.filter(row => row.id !== 101); });
      // One spend left (#102) and its 0-unit reversal: 3 - 1 = 2, so 2 remaining reconciles.
      expect(await find()).toEqual([]);
      loadWith(seed => { grantOf(seed, 1).unitsRemaining = 3; seed.txns = seed.txns.filter(row => row.id !== 101); });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) has 3 unit(s) remaining but 3 granted - 1 spend row(s) = 2"]);
    });

    it("reports an unlocked grant with no unlock ledger row, or with two", async () => {
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 100); });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) has 0 unlock ledger row(s) for supply-unlock:1, expected exactly 1"]);
      loadWith(seed => { seed.txns.push(unlockRow(106, 1, { userId: 11 })); });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) has 2 unlock ledger row(s) for supply-unlock:1, expected exactly 1"]);
    });

    it("reports an unlock row that grants the wrong count or sits on another user", async () => {
      loadWith(seed => { seed.txns = seed.txns.map(row => (row.id === 100 ? { ...row, tokenCount: 2 } : row)); });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) unlock ledger row #100 grants 2 unit(s), expected 3"]);
      loadWith(seed => { seed.txns = seed.txns.map(row => (row.id === 100 ? { ...row, userId: 11 } : row)); });
      expect(await find()).toEqual(["supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) unlock ledger row #100 is on user #11, expected inviter user #7"]);
    });

    it("reports an expired grant with more spend rows than it granted, and its missing unlock row", async () => {
      loadWith(seed => {
        seed.txns.push(...[106, 107, 108].map(id => spendRow(id, 2, { createdAt: at("2026-09-20T10:00:00Z") })));
        seed.txns = seed.txns.filter(row => row.id !== 104);
      });
      expect((await find()).sort()).toEqual([
        "supply_reward_grant_ledger_mismatch: grant #2 (inviter person #1, status expired) has 0 unlock ledger row(s) for supply-unlock:2, expected exactly 1",
        "supply_reward_grant_ledger_mismatch: grant #2 (inviter person #1, status expired) has 4 spend row(s) above 3 granted",
      ]);
    });
  });

  describe("supply_reward_grant_state_mismatch", () => {
    it("reports a waiting, capped or expired grant that still holds units", async () => {
      loadWith(seed => { grantOf(seed, 4).unitsRemaining = 3; grantOf(seed, 3).unitsRemaining = 1; grantOf(seed, 2).unitsRemaining = 2; });
      expect((await find()).sort()).toEqual([
        "supply_reward_grant_state_mismatch: grant #2 (inviter person #1, status expired) holds 2 unit(s), expected 0",
        "supply_reward_grant_state_mismatch: grant #3 (inviter person #1, status capped) holds 1 unit(s), expected 0",
        "supply_reward_grant_state_mismatch: grant #4 (inviter person #1, status pending_first_decision) holds 3 unit(s), expected 0",
      ]);
    });

    it("reports a grant that was never unlocked but carries a spend or an unlock row", async () => {
      loadWith(seed => {
        seed.txns.push(spendRow(106, 3, { createdAt: at("2026-10-05T10:00:00Z") }));
        seed.txns.push(unlockRow(107, 4));
      });
      const findings = await find();
      expect(findings).toContain("supply_reward_grant_state_mismatch: grant #3 (inviter person #1, status capped) has 1 spend row(s), expected none");
      expect(findings).toContain("supply_reward_grant_state_mismatch: grant #4 (inviter person #1, status pending_first_decision) has 1 unlock ledger row(s), expected none");
    });

    it("reports an unlocked or expired grant missing the facts its unlock writes, once, without a second unbacked line", async () => {
      loadWith(seed => { Object.assign(grantOf(seed, 1), { unlockedAt: null, unlockTransitionEventId: null }); Object.assign(grantOf(seed, 2), { grantedMonthKey: null, expiresAt: null }); });
      expect((await find()).sort()).toEqual([
        "supply_reward_grant_state_mismatch: grant #1 (inviter person #1, status unlocked) is missing unlockedAt, unlockTransitionEventId",
        "supply_reward_grant_state_mismatch: grant #2 (inviter person #1, status expired) is missing grantedMonthKey, expiresAt",
      ]);
    });

    it("does not report an unlocked grant past its expiry with units left: no sweep runs, and spend and quote check expiresAt inline", async () => {
      loadWith(seed => { grantOf(seed, 1).expiresAt = new Date(NOW - DAY_MS); });
      expect(await find()).toEqual([]);
    });
  });

  describe("supply_reward_unlock_unbacked", () => {
    it("reports an unlock event that is not a decision", async () => {
      loadWith(seed => { seed.events[0] = event({ action: "claim", resultingStatus: "pending" }); });
      expect(await find()).toEqual(["supply_reward_unlock_unbacked: grant #1 (inviter person #1, status unlocked) names transition event #70, action claim, not a decision (approve, review or pass)"]);
    });

    it("reports an unlock event that does not exist", async () => {
      loadWith(seed => { grantOf(seed, 1).unlockTransitionEventId = 99; });
      expect(await find()).toEqual(["supply_reward_unlock_unbacked: grant #1 (inviter person #1, status unlocked) names transition event #99, which does not exist"]);
    });

    it("reports a decision taken by someone other than the joiner, with or without a person", async () => {
      loadWith(seed => { seed.events[0] = event({ actorUserId: 11 }); });
      expect(await find()).toEqual(["supply_reward_unlock_unbacked: grant #1 (inviter person #1, status unlocked) names transition event #70 taken by user #11 (person #3), not the joiner (user #8, person #2)"]);
      loadWith(seed => { seed.events[0] = event({ actorUserId: 21 }); });
      expect(await find()).toEqual(["supply_reward_unlock_unbacked: grant #1 (inviter person #1, status unlocked) names transition event #70 taken by user #21 (no person), not the joiner (user #8, person #2)"]);
    });
  });

  describe("supply_reward_monthly_cap_exceeded", () => {
    const addUnlocked = (seed: Seed, id: number) => {
      seed.users.push(user(30 + id, 30 + id));
      seed.grants.push(grant({ id, joinerCanonicalPersonId: 30 + id, joinerUserId: 30 + id, companyKey: `co-${id}`, companyDomain: `co${id}.test`, invitationId: id, unitsRemaining: 3, unlockTransitionEventId: 70 + id }));
      seed.events.push(event({ id: 70 + id, referralRequestId: 500 + id, operationKey: `op-${70 + id}`, actorUserId: 30 + id }));
      seed.txns.push(unlockRow(300 + id, id));
    };

    it("reports a fourth unlocked grant for one inviter in one month and allows three", async () => {
      loadWith(seed => { addUnlocked(seed, 5); addUnlocked(seed, 6); });
      expect(await find()).toEqual([]);
      loadWith(seed => { addUnlocked(seed, 5); addUnlocked(seed, 6); addUnlocked(seed, 7); });
      expect(await find()).toEqual(["supply_reward_monthly_cap_exceeded: inviter person #1 unlocked 4 grant(s) in 2026-12 (#1, #5, #6, #7), above the cap of 3"]);
    });

    it("counts an expired grant in the month it unlocked", async () => {
      loadWith(seed => {
        for (const id of [5, 6, 7]) {
          addUnlocked(seed, id);
          Object.assign(grantOf(seed, id), { status: "expired", unitsRemaining: 0, grantedMonthKey: "2026-09", unlockedAt: at("2026-09-02T10:00:00Z"), expiresAt: at("2026-12-01T10:00:00Z") });
        }
      });
      expect(await find()).toEqual(["supply_reward_monthly_cap_exceeded: inviter person #1 unlocked 4 grant(s) in 2026-09 (#2, #5, #6, #7), above the cap of 3"]);
    });
  });

  describe("supply_reward_spend_unbacked", () => {
    it("reports a supply-reward spend that names no grant or a grant that does not exist", async () => {
      loadWith(seed => {
        seed.txns.push(spendRow(106, null, { createdAt: at("2026-10-05T10:00:00Z") }));
        seed.txns.push(spendRow(107, 999, { createdAt: at("2026-10-05T11:00:00Z") }));
      });
      expect(await find()).toEqual([
        "supply_reward_spend_unbacked: spend row #106 (user #7, source banded:supply_reward:mid) names no grant",
        "supply_reward_spend_unbacked: spend row #107 (user #7, source banded:supply_reward:mid) names grant #999, which does not exist",
      ]);
    });

    it("reports a spend on a grant that was never unlocked", async () => {
      loadWith(seed => { seed.txns.push(spendRow(106, 4, { createdAt: at("2026-10-05T10:00:00Z") })); });
      expect(await find()).toContain("supply_reward_spend_unbacked: spend row #106 (user #7, source banded:supply_reward:mid) names grant #4, which was never unlocked (status pending_first_decision)");
    });

    it("reports a spend on another person's grant, or by a user with no person", async () => {
      loadWith(seed => {
        seed.txns.push(spendRow(106, 2, { userId: 11, createdAt: at("2026-10-05T10:00:00Z") }));
        seed.txns.push(spendRow(107, 2, { userId: 21, createdAt: at("2026-10-05T11:00:00Z") }));
      });
      expect(await find()).toEqual([
        "supply_reward_spend_unbacked: spend row #106 (user #11, source banded:supply_reward:mid) names grant #2 of inviter person #1, but the spending user is person #3",
        "supply_reward_spend_unbacked: spend row #107 (user #21, source banded:supply_reward:mid) names grant #2 of inviter person #1, but the spending user has no person",
      ]);
    });
  });

  describe("supply_reward_share_over_10pct", () => {
    it("reports the current month once supply-reward sends exceed 10% of paid extra-referral sends", async () => {
      loadWith(seed => { seed.txns = seed.txns.filter(row => row.id !== 219); });
      expect(await find()).toEqual(["supply_reward_share_over_10pct: 2026-12 had 2 supply-reward send(s) against 19 paid extra-referral send(s), above 10%; D-457 (3)(c) sends the supply reward switch back for review"]);
    });

    it("reports the previous month, and ignores the month before it", async () => {
      loadWith(seed => { seed.txns.push(spendRow(106, 2, { createdAt: at("2026-11-29T10:00:00Z") })); });
      expect(await find()).toEqual(["supply_reward_share_over_10pct: 2026-11 had 1 supply-reward send(s) against 0 paid extra-referral send(s), above 10%; D-457 (3)(c) sends the supply reward switch back for review"]);
      loadWith(seed => { seed.txns.push(spendRow(106, 2, { createdAt: at("2026-10-29T10:00:00Z") })); });
      expect(await find()).toEqual([]);
    });
  });

  it("pages every grant and ledger row past MONEY_CHECK_BATCH", async () => {
    const count = MONEY_CHECK_BATCH + 5;
    const grants: Row[] = [];
    const events: Row[] = [];
    const txns: Row[] = [];
    for (let id = 1; id <= count; id += 1) {
      grants.push(grant({ id, inviterCanonicalPersonId: 1000 + id, inviterUserId: 1000 + id, joinerCanonicalPersonId: 5000 + id, joinerUserId: 5000 + id, companyKey: `co-${id}`, invitationId: id, unitsRemaining: id === count ? 2 : 3, unlockTransitionEventId: 10_000 + id }));
      events.push(event({ id: 10_000 + id, referralRequestId: id, operationKey: `op-${id}`, actorUserId: 5000 + id }));
      txns.push(unlockRow(20_000 + id, id, { userId: 1000 + id }));
    }
    load({ users: [], grants, events, txns });
    expect(await find()).toEqual([`supply_reward_grant_ledger_mismatch: grant #${count} (inviter person #${1000 + count}, status unlocked) has 2 unit(s) remaining but 3 granted - 0 spend row(s) = 3`]);
  });

  it("keeps only the newest `limit` lines and none at limit 0", async () => {
    loadWith(seed => {
      seed.txns.push(spendRow(106, null, { createdAt: at("2026-10-05T10:00:00Z") }));
      seed.txns.push(spendRow(107, null, { createdAt: at("2026-10-06T10:00:00Z") }));
      seed.txns.push(spendRow(108, null, { createdAt: at("2026-10-07T10:00:00Z") }));
    });
    expect(await listSupplyRewardFindings(NOW, 2)).toEqual([
      "supply_reward_spend_unbacked: spend row #107 (user #7, source banded:supply_reward:mid) names no grant",
      "supply_reward_spend_unbacked: spend row #108 (user #7, source banded:supply_reward:mid) names no grant",
    ]);
    expect(await listSupplyRewardFindings(NOW, 0)).toEqual([]);
  });

  it("is read-only: every seeded row is byte-identical after a run with findings", async () => {
    loadWith(seed => { grantOf(seed, 1).unitsRemaining = 3; seed.txns.push(spendRow(106, 4, { createdAt: at("2026-10-05T10:00:00Z") })); seed.events[0] = event({ action: "claim" }); });
    const before = snapshot();
    expect((await find()).length).toBeGreaterThan(0);
    expect(snapshot()).toBe(before);
  });
});

describe("supply-reward rows stay out of the plan and purchase id lookups (MONEY-check-supply-reward)", () => {
  it("a supply-reward spend sharing a banded purchase lot's numeric id does not count as a spend of that lot", async () => {
    store.reset([
      [bandedReferralBalances, [{ id: 1, userId: 7, level: "mid", includedRemaining: 0, purchasedRemaining: 2, updatedAt: new Date(NOW) }]],
      [tokenTransactions, [
        full(tokenTransactions, { id: 1, userId: 7, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "chargebee_invoice", referenceId: "inv_1:mid", createdAt: new Date(NOW) }),
        // Supply grant #1's spend: creditGrantId 1 is a supplyRewardGrants id, not tokenTransactions #1.
        spendRow(2, 1),
      ]],
    ]);
    const purchasedLines = async () => (await listBandedMoneyCheckFindings(NOW, 50)).filter(line => line.startsWith("banded_purchased_balance_mismatch"));
    expect(await purchasedLines()).toEqual([]);
    // Control: a real purchased spend on that lot still moves the expected balance.
    store.reset([
      [bandedReferralBalances, store.rows(bandedReferralBalances)],
      [tokenTransactions, [...store.rows(tokenTransactions), spendRow(3, 1, { source: "banded:purchased:mid", sourceCycleKey: null })]],
    ]);
    expect(await purchasedLines()).toEqual(["banded_purchased_balance_mismatch: user #7 level mid has balance 2 but ledger expects 1"]);
  });

  it("a supply-reward spend sharing a group-plan purchased receipt's ledger id does not count as spent", async () => {
    const receipt = full(groupPlanGrantReceipts, {
      id: 2, allocationId: "11111111-1111-4111-8111-111111111111", componentId: "22222222-2222-4222-8222-222222222222", providerTermKey: "l:1",
      level: "mid", grantKind: "purchased", ledgerTransactionId: 500, grantedUnits: BigInt(2), remainingUnits: BigInt(2), revokedUnits: BigInt(0),
      candidateProofAt: new Date(NOW), createdAt: new Date(NOW),
    });
    const purchase = full(tokenTransactions, { id: 500, userId: 10, role: "job_seeker", tokenCount: 2, kind: "purchase", source: "banded:purchased:mid", referenceType: "group_plan_allocation", referenceId: "a:mid", idempotencyKey: "pur", createdAt: new Date(NOW) });
    const receiptLines = async () => (await listGroupPlanMoneyCheckFindings(NOW, 50)).filter(line => line.startsWith("group_plan_grant_receipt_mismatch"));
    store.reset([[groupPlanGrantReceipts, [receipt]], [tokenTransactions, [purchase, spendRow(501, 500, { userId: 10 })]]]);
    expect(await receiptLines()).toEqual([]);
    // Control: the lot's own purchased spend is still counted.
    store.reset([[groupPlanGrantReceipts, [receipt]], [tokenTransactions, [purchase, spendRow(502, 500, { userId: 10, source: "banded:purchased:mid", sourceCycleKey: null })]]]);
    expect(await receiptLines()).toEqual(["group_plan_grant_receipt_mismatch: purchased receipt #2 has 2 remaining but 2 granted - 0 revoked - 1 spent = 1"]);
  });
});

describe("the daily money check carries the supply-reward findings", () => {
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
    expect(typeof listSupplyRewardFindings).toBe("function");
    expect(defaultMoneyCheckDeps.listSupplyRewardFindings).toBe(listSupplyRewardFindings);
  });

  it("asks for at most FINDINGS_PREVIEW_LIMIT lines and sends every finding in the owner's one daily message", async () => {
    loadWith(seed => {
      grantOf(seed, 1).unitsRemaining = 2;
      seed.txns.push(spendRow(106, 3, { createdAt: at("2026-10-05T10:00:00Z") }));
      seed.txns = seed.txns.filter(row => row.id !== 219);
    });
    const slice = vi.fn(listSupplyRewardFindings);
    const { deps: value, sent } = deps({ listSupplyRewardFindings: slice });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(slice).toHaveBeenCalledWith(NOW, FINDINGS_PREVIEW_LIMIT);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain("supply_reward_grant_ledger_mismatch: grant #1 (inviter person #1, status unlocked) has 2 unit(s) remaining but 3 granted - 2 spend row(s) = 1");
    expect(sent[0]!.text).toContain("supply_reward_spend_unbacked: spend row #106 (user #7, source banded:supply_reward:mid) names grant #3, which was never unlocked (status capped)");
    expect(sent[0]!.text).toContain("supply_reward_share_over_10pct: 2026-12 had 2 supply-reward send(s) against 19 paid extra-referral send(s)");
  });

  it("sends nothing when the supply-reward slice is clean", async () => {
    const { deps: value, sent } = deps({ listSupplyRewardFindings });
    await createDailyMoneyCheck(value)({ nowMs: NOW, windowKey: "2026-12-31T12:00Z" });
    expect(sent).toEqual([]);
  });
});
