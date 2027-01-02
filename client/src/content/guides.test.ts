import { describe, expect, it, vi } from "vitest";
import { GUIDES } from "./guides";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";
import { ASK_NO_EXPIRY_ENABLED } from "../../../shared/askNoExpiry";

// MONEY-free-card-claims-guides-remaining (D-450000, D-150000, D-219 (3), D-079, D-1259): production unlocks the
// FIRST-REQUEST-FREE (2 Jan 2027): no English claim may say a card is needed for the first referral request, and the old
// carded-allowance wording is gone rather than reworded around.
// while the production mirror requires it; with the mirror off the copy reverts byte-for-byte to today's wording.
describe("English guides state the verified-card free allowance (D-450000)", () => {
  const claims = [
    "Sending a referral request needs a seeker account, and your first referral request is free, no card.",
    "No referral or interview is guaranteed. Your first referral request is free, no card.",
    "skipwait.me gives you your first referral request free, no card, and paid plans add more.",
  ];

  it("carries the condition on every free-allowance claim while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const text = JSON.stringify(GUIDES);
    for (const claim of claims) expect(text, claim).toContain(claim);
    // The generic "check whether a free monthly allowance is offered" advice stays; what may not stay is skipwait claiming
    // one, in the old carded shape.
    expect(text).not.toMatch(/free monthly allowance of (?:requests|referral requests)/i);
  });

  it("keeps the rest of each sentence, the links and the no-guarantee line unchanged", () => {
    const text = JSON.stringify(GUIDES);
    expect(text).toContain("Many jobs shown come from companies' own careers sites. Sending a referral request needs a seeker account, and your first referral request is free, no card.");
    expect(text).toContain("Referrers are never paid, and nobody can buy a referral. No referral or interview is guaranteed. Your first referral request is free, no card.");
    expect(text).toContain("skipwait.me gives you your first referral request free, no card, and paid plans add more. Referrers are never paid, and nobody can buy a referral. Current prices are on the pricing page.");
    expect(text).toContain("whether a free monthly allowance is offered");
  });

  it("no longer depends on the card mirror, because the first request needs no card", async () => {
    const onText = JSON.stringify(GUIDES);
    vi.resetModules();
    vi.doMock("../../../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./guides");
      const offText = JSON.stringify(mod.GUIDES);
      // FIRST-REQUEST-FREE (2 Jan 2027): the guides state the first request is free with no card, which is true with the
      // card gate on or off, so the flag no longer changes a word of them.
      expect(offText).toBe(onText);
      for (const claim of claims) expect(offText).toContain(claim);
      expect(offText).not.toMatch(/verified card/i);
    } finally {
      vi.doUnmock("../../../shared/planFamily");
      vi.resetModules();
    }
  });
});

// GUIDES-refund-no-expiry (D-31000000, D-174, D-411, D-153): live has no request expiry, so the refund-rules FAQ
// answer says the charge returns on withdrawal and the request stays open until answered or withdrawn; with the
// switch off the expiring answer stays byte-for-byte.
describe("REFERRAL_REFUND_RULES states the live no-expiry rule (D-31000000)", () => {
  const question = "Does skipwait.me refund a request nobody answers?";
  const NO_EXPIRY_ANSWER = "The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request stays open until someone answers it or you withdraw it; it does not expire.";
  const EXPIRING_ANSWER = "The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up or the request expires unclaimed. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request to a company where no verified employee is available yet waits at no cost and does not expire.";
  const answerOf = (guides: typeof GUIDES) => guides.find(guide => guide.route === "/referral-refund-rules")?.faq.find(entry => entry.question === question)?.answer ?? "";

  it("states the no-expiry rule while ASK_NO_EXPIRY_ENABLED is on", () => {
    expect(ASK_NO_EXPIRY_ENABLED).toBe(true);
    const answer = answerOf(GUIDES);
    expect(answer).toBe(NO_EXPIRY_ANSWER);
    expect(answer).not.toMatch(/expires unclaimed/);
    expect(answer).toMatch(/stays open until someone answers it or you withdraw it/);
  });

  it("keeps the rest of the refund-rules guide and every other guide unchanged", () => {
    const text = JSON.stringify(GUIDES);
    expect(text).toContain("On skipwait.me, First referral request free, no card. After that, 3 referral requests a month with a verified card, and no carry-forward.");
    expect(text).toContain("One limit stated plainly: skipwait.me does not promise that a referral will happen, and a request nobody has picked up is not one yet.");
    expect(GUIDES.map(guide => guide.route)).toContain("/referral-refund-rules");
  });

  it("keeps today's expiring answer byte-for-byte when the switch is off", async () => {
    vi.resetModules();
    vi.doMock("../../../shared/askNoExpiry", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
      ASK_NO_EXPIRY_ENABLED: false,
    }));
    try {
      const mod = await import("./guides");
      expect(answerOf(mod.GUIDES)).toBe(EXPIRING_ANSWER);
    } finally {
      vi.doUnmock("../../../shared/askNoExpiry");
      vi.resetModules();
    }
  });
});

// GUIDES-no-expiry-ambiguity (D-174, D-31000000): two guides described a referral request that expires - one in the
// market-comparison bullet for a per-request charge, one in the silence paragraph - and a skimming reader takes
// either as skipwait.me's own rule, which the live product no longer has. The copy states no expiry anywhere; the
// off-state refund answer above is the only place the expiring wording survives, and it is built behind the switch.
describe("no guide tells a reader a referral request expires", () => {
  it("keeps the per-request charge bullet and the silence paragraph free of the expiring claim", () => {
    const text = JSON.stringify(GUIDES);
    expect(text).not.toMatch(/expires unclaimed/);
    expect(text).not.toContain("structural: requests expire,");
    expect(text).toContain("It comes back if you withdraw before anyone picks it up, and stays used once someone has picked it up, even if they pass.");
    expect(text).toContain("Silence is normal and usually structural: requests go unanswered, teams stop hiring mid-quarter, and people forget.");
  });
});
