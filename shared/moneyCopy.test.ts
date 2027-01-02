import { afterEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("./askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("./askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import { ASK_TTL_DAYS, COVERAGE_WAIT_DAYS } from "./referral";
import { ASK_COST_SENTENCE, FREE_ASKS_CHIP, FREE_ASKS_PER_MONTH, LANDING_REFERRAL_COST, MONEY_SENTENCE, MONEY_SENTENCE_SHORT, askCostLine, CREDIT_RULE, CREDIT_RULE_V2, landingReferralCostCopy, topUpHref, FREE_ALLOWANCE_LINE } from "./moneyCopy";

// FIRST-REQUEST-FREE (2 Jan 2027, owner): the canonical sentence, long form above Send and short form on a chip.
const LONG = "First referral request free, no card. After that, 3 referral requests a month with a verified card, and no carry-forward.";
const SHORT = "First referral request free, no card.";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";

/*
 * D-038-reconcile F3 (R-2, D-042): the credit rule may promise the reopen path
 * only while part B can deliver it. The routes answer 409 and the timers job
 * skips its part B steps while REFERRED_DEADLINE_ENABLED is false, so the
 * sentence must be absent then and present once the lander turns the switch on.
 */

const REOPEN = /not marked Referred in time/;

async function ruleWithSwitch(enabled: boolean): Promise<string> {
  vi.resetModules();
  vi.doMock("./referral", async () => {
    const actual = await vi.importActual<typeof import("./referral")>("./referral");
    return { ...actual, REFERRED_DEADLINE_ENABLED: enabled };
  });
  const { CREDIT_RULE } = await import("./moneyCopy");
  return CREDIT_RULE;
}

afterEach(() => { vi.resetModules(); vi.doUnmock("./referral"); });

// Item 3 of D-048-p3-live-review: the drawer's cost line lives here, one
// function for every surface that quotes a price (flat 1 credit today, so
// D-132-audit can make it level-aware without touching the drawer).
describe("askCostLine", () => {
  it("says nothing is used while a company has no available employee", () => {
    const cost = askCostLine({ open: false, balance: 7 });
    expect(cost.line).toBe("Nothing deducted from your balance until a verified employee can see it");
    expect(cost.detail).toContain(`${COVERAGE_WAIT_DAYS} days`);
    expect(cost.blockedReason).toBeNull();
  });

  it("states the balance when it is known", () => {
    expect(askCostLine({ open: true, balance: 2 }).line).toBe("Uses 1 from your balance of 2");
    expect(askCostLine({ open: true, balance: 1 }).line).toBe("Uses 1 from your balance of 1");
    expect(askCostLine({ open: true, balance: 2 }).detail).toContain(`${ASK_TTL_DAYS} days`);
  });

  it("never invents a balance while it loads, and blocks a wallet with none", () => {
    expect(askCostLine({ open: true, balance: null }).line).toBe("Uses 1 from your balance");
    const none = askCostLine({ open: true, balance: 0 });
    expect(none.line).toBe("Your balance is empty");
    expect(none.blockedReason).toContain("Top up in Plans");
  });

  it("describes the waiting case when availability is not known yet", () => {
    expect(askCostLine({ open: null, balance: null }).line).toBe("Uses 1 from your balance when a verified employee can see it");
  });
});

describe("CREDIT_RULE follows the part B switch", () => {
  it("promises nothing about reopening while the switch is off", async () => {
    const rule = await ruleWithSwitch(false);
    expect(rule).not.toMatch(REOPEN);
    expect(rule).not.toContain("steps back");
    // The rest of the rule, the part the product does deliver, stays intact.
    // D-042: a 48-hour claim or allocation lapse moves no ledger row (D-076 (1)) — the credit comes
    // back only if the reopened ask is then withdrawn or expires unclaimed, and never if a colleague
    // picks it up. The rule may not promise a return at the lapse itself.
    expect(rule).not.toMatch(/48-hour hold lapses/);
    expect(rule).not.toMatch(/lapse/i);
  });

  it("states the reopen path when the switch is on", async () => {
    const rule = await ruleWithSwitch(true);
    expect(rule).toMatch(REOPEN);
    expect(rule).toContain("steps back");
  });
});

describe("level-aware ask cost (D-132 item 7)", () => {
  it("default cost is 1 credit: every existing line is unchanged", () => {
    expect(askCostLine({ open: true, balance: 2 }).line).toBe("Uses 1 from your balance of 2");
    expect(askCostLine({ open: null, balance: null }).line).toBe("Uses 1 from your balance when a verified employee can see it");
    expect(askCostLine({ open: false, balance: 7 }).detail).toContain("1 is deducted from your balance");
    expect(askCostLine({ open: false, balance: 7, cost: null }).detail).toContain("its cost is deducted from your balance");
  });
  it("a level cost is stated in the same line", () => {
    expect(askCostLine({ open: true, balance: 8, cost: 5 }).line).toBe("Uses 5 from your balance of 8");
    expect(askCostLine({ open: null, balance: null, cost: 5 }).line).toBe("Uses 5 from your balance when a verified employee can see it");
    expect(askCostLine({ open: false, balance: 8, cost: 5 }).detail).toContain("5 is deducted from your balance");
  });
  it("short of credits names the gap and blocks", () => {
    const line = askCostLine({ open: true, balance: 3, cost: 5 });
    expect(line.line).toBe("This referral request uses 5 from your balance. You have 3. Add 2 more.");
    expect(line.blockedReason).toBe("This referral request uses 5 from your balance. You have 3. Add 2 more.");
  });
  it("top-up destination: lands on packs when available, falls back to premium role for job seeker", () => {
    expect(topUpHref(true)).toBe("/plans#packs");
    expect(topUpHref(false)).toBe("/premium?role=job_seeker");
    expect(topUpHref()).toBe("/plans#packs");
  });
  it("landing copy explains eligible allowances without retired price models or outcome promises", () => {
    const { stepBody, waitBody, fairRule } = LANDING_REFERRAL_COST;
    expect(stepBody).toMatch(/cost before you send.*role.s level.*included.*monthly free.*purchased/i);
    expect(fairRule).toMatch(/only when a verified employee can see.*nothing while it waits/i);
    expect(fairRule).toMatch(/outside.*band.*only.*free allowance/i);
    expect(waitBody).toMatch(/refunded if you withdraw before pickup, only if its original balance or allowance has not expired, ended or been revoked and has room for the refund/);
    for (const text of [stepBody, waitBody, fairRule]) {
      expect(text).not.toMatch(/\basks?\b|\bcredits?\b|costs the same|same amount|from 1 to 10|guarantee|completed referral/i);
    }
  });
});

describe("CREDIT_RULE_V2 against the live CREDIT_RULE (D-132 item 11)", () => {
  it("holds an ask when credits are insufficient, not only when there are none", () => {
    expect(CREDIT_RULE_V2).toContain("if you do not have enough then");
    expect(CREDIT_RULE_V2).not.toContain("if you have none");
  });
  it("keeps the same waiting, refund, window and picked-up rules as the live rule", () => {
    for (const part of ["waits at no cost", `${ASK_TTL_DAYS} days after it first reached a verified employee`, `closes after ${COVERAGE_WAIT_DAYS} days and costs nothing`, "even if they pass"]) {
      expect(CREDIT_RULE_V2).toContain(part);
      expect(CREDIT_RULE).toContain(part);
    }
    expect(CREDIT_RULE_V2).toContain("the credits stay spent");
    expect(CREDIT_RULE).toContain("it stays charged");
  });
  it("states the reopen promise exactly when the live rule does", () => {
    const liveHas = CREDIT_RULE.includes("reopens to other employees");
    expect(CREDIT_RULE_V2.includes("reopens to other employees")).toBe(liveHas);
  });
});

describe("askCostLine: known-uncovered deferred cost grounding (D-132 item 3)", () => {
  it("names the deferred charge only when a current quote grounds it", () => {
    const grounded = askCostLine({ open: false, balance: null, cost: 6 });
    expect(grounded.line).toBe("Nothing deducted from your balance until a verified employee can see it");
    expect(grounded.detail).toContain("6 is deducted from your balance");
    const ungrounded = askCostLine({ open: false, balance: null, cost: null });
    expect(ungrounded.detail).toBe(`It waits up to ${COVERAGE_WAIT_DAYS} days. When one can, its cost is deducted from your balance; if you don't have enough then, we hold it until you add more.`);
    expect(ungrounded.detail).not.toContain("1 is deducted");
    expect(ungrounded.blockedReason).toBeNull();
  });
});

// MONEY-free-card-claims (D-150000, D-219 (3), D-079, D-1259): production unlocks the free allowance only after a
// verified card, so every short money sentence carries that condition from the production mirror; with the mirror
// off the sentence reverts byte-for-byte to the plain wording.
describe("MONEY-free-card-claims: the short free-allowance sentence names the verified card (D-150000)", () => {
  it("carries the verified-card condition on every short sentence while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    // FIRST-REQUEST-FREE (2 Jan 2027, owner): this assertion used to pin ASK_COST_SENTENCE to the LONG sentence. Its
    // meaning changed on the owner's decision: the sentence above Send is the short one, because a money sentence must not
    // state a count that is not true for the reader at that moment, and a carded reader past their third request would
    // read "3 referral requests a month" beside a charge it does not explain. The long sentence is still pinned, where it
    // lives: on the pricing surfaces, through FREE_ALLOWANCE_LINE.
    expect(FREE_ASKS_CHIP).toBe(SHORT);
    expect(ASK_COST_SENTENCE).toBe(SHORT);
    for (const line of [ASK_COST_SENTENCE, MONEY_SENTENCE, MONEY_SENTENCE_SHORT]) {
      expect(line).toContain(SHORT);
    }
    expect(FREE_ALLOWANCE_LINE).toBe(LONG);
    expect(FREE_ALLOWANCE_LINE).toContain("a month with a verified card");
    expect(FREE_ASKS_CHIP).not.toMatch(/verified card/i);
  });

  it("reverts to the plain sentence when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("./planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./moneyCopy");
      // With the card gate off there is no second clause, because there is no card to add.
      expect(mod.FREE_ASKS_CHIP).toBe(SHORT);
      expect(mod.ASK_COST_SENTENCE).toBe(SHORT);
      expect(mod.MONEY_SENTENCE).toBe(`${SHORT} Referrers are never paid and never ask you for money.`);
      expect(mod.MONEY_SENTENCE_SHORT).toBe(`${SHORT} Referrers are never paid.`);
    } finally {
      vi.doUnmock("./planFamily");
      vi.resetModules();
    }
  });
});

// MONEY-free-card-claims-how-it-works (D-720000, D-079, D-1259): the two landing cost sentences that render on
// /how-it-works and every company page carry the same verified-card condition as the short claims; with the mirror
// off they stay byte-identical to the earlier words.
describe("MONEY-free-card-claims-how-it-works: the landing cost sentences name the verified card (D-720000)", () => {
  it("carries the verified-card condition in stepBody and fairRule while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    // FIRST-REQUEST-FREE (2 Jan 2027): the card now starts at the second request, so the card clause moved into the
    // sentence that says what happens after the free one, and the fair rule states the allowance without it.
    expect(LANDING_REFERRAL_COST.stepBody).toContain("Your first referral request is free.");
    expect(LANDING_REFERRAL_COST.stepBody).toContain("needs a card, and it is included in your plan first, then your monthly free allowance, then one you purchased.");
    expect(LANDING_REFERRAL_COST.fairRule).toContain("only your free allowance applies.");
    expect(LANDING_REFERRAL_COST.stepBody).not.toMatch(/no card needed/i);
    expect(landingReferralCostCopy()).toEqual({ stepBody: LANDING_REFERRAL_COST.stepBody, fairRule: LANDING_REFERRAL_COST.fairRule });
  });

  it("keeps today's exact sentences when the mirror is off", () => {
    const off = landingReferralCostCopy(false);
    expect(off.stepBody).toBe("See the cost before you send. Your first referral request is free. After that a referral at the role's level is included in your plan first, then your monthly free allowance, then one you purchased.");
    expect(off.fairRule).toBe("A referral is used only when a verified employee can see your request; nothing while it waits. Outside your plan's band, only your free allowance applies.");
    expect(LANDING_REFERRAL_COST.waitBody).toBe("A referral is used only when a verified employee can see your request. The charge is refunded if you withdraw before pickup, only if its original balance or allowance has not expired, ended or been revoked and has room for the refund.");
  });
});
