import { describe, expect, it, vi } from "vitest";
import { GUIDES } from "./guides";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

// MONEY-free-card-claims-guides-remaining (D-450000, D-150000, D-219 (3), D-079, D-1259): production unlocks the
// free allowance only after a verified card, so every English free-allowance claim carries "with a verified card"
// while the production mirror requires it; with the mirror off the copy reverts byte-for-byte to today's wording.
describe("English guides state the verified-card free allowance (D-450000)", () => {
  const claims = [
    "Sending a referral request needs a seeker account, and you get a free monthly allowance of requests with a verified card.",
    "No referral or interview is guaranteed. There is a free monthly allowance of requests with a verified card.",
    "skipwait.me gives a free monthly allowance of referral requests with a verified card, and paid plans add more.",
  ];

  it("carries the condition on every free-allowance claim while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const text = JSON.stringify(GUIDES);
    for (const claim of claims) expect(text, claim).toContain(claim);
    expect(text).not.toMatch(/free monthly allowance of (?:requests|referral requests)(?! with a verified card)/);
  });

  it("keeps the rest of each sentence, the links and the no-guarantee line unchanged", () => {
    const text = JSON.stringify(GUIDES);
    expect(text).toContain("Many jobs shown come from companies' own careers sites. Sending a referral request needs a seeker account, and you get a free monthly allowance of requests with a verified card.");
    expect(text).toContain("Referrers are never paid, and nobody can buy a referral. No referral or interview is guaranteed. There is a free monthly allowance of requests with a verified card.");
    expect(text).toContain("skipwait.me gives a free monthly allowance of referral requests with a verified card, and paid plans add more. Referrers are never paid, and nobody can buy a referral. Current prices are on the pricing page.");
    expect(text).toContain("whether a free monthly allowance is offered");
  });

  it("reverts to byte-for-byte old wording when the mirror is off", async () => {
    const onText = JSON.stringify(GUIDES);
    vi.resetModules();
    vi.doMock("../../../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./guides");
      const offText = JSON.stringify(mod.GUIDES);
      expect(offText).toBe(onText.split(" with a verified card").join(""));
      expect(offText).toContain(claims[0].replace(" with a verified card", ""));
      expect(offText).toContain(claims[1].replace(" with a verified card", ""));
      expect(offText).toContain(claims[2].replace(" with a verified card", ""));
      expect(offText).not.toContain("verified card");
    } finally {
      vi.doUnmock("../../../shared/planFamily");
      vi.resetModules();
    }
  });
});
