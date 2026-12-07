import { describe, expect, it } from "vitest";
import { GLOBAL_LANDING } from "./landingContent";
import { REFERRERS_NEVER_PAID } from "./moneyCopy";

const text = JSON.stringify(GLOBAL_LANDING);

describe("global landing copy (LANDING-global-trust, owner concept Dec 7 2026)", () => {
  it("keeps the two audience actions and the black Search label", () => {
    expect(GLOBAL_LANDING.seekerSubmit).toBe("Search");
    expect(GLOBAL_LANDING.referrerLink).toBe("I can refer at my company");
  });

  it("keeps the concept hero copy verbatim", () => {
    expect(GLOBAL_LANDING.eyebrow).toBe("JOB REFERRALS. A HUMAN WAY IN.");
    expect(GLOBAL_LANDING.h1Lines).toEqual(["Get referred by", "people who work at"]);
    expect(GLOBAL_LANDING.support).toBe("A better way into your next role. Request a referral from a verified employee.");
    expect(GLOBAL_LANDING.choice).toEqual(["Employees choose whether to refer.", "Requests may wait."]);
    expect(GLOBAL_LANDING.qualifier).toEqual(["Illustrative company logos", "Referrer availability varies", "No employer endorsement."]);
  });

  it("keeps the concept story band and fair rules, with the brand name substituted", () => {
    expect(GLOBAL_LANDING.storyEyebrow).toBe("HOW IT GOES");
    expect(GLOBAL_LANDING.storyH2).toEqual(["A real person.", "On the inside."]);
    expect(GLOBAL_LANDING.steps).toHaveLength(3);
    expect(GLOBAL_LANDING.fairH3).toBe("Fair rules. Real trust.");
    expect(GLOBAL_LANDING.fairParagraphs[0]).toContain("aren't paid by skipwait.me");
    expect(GLOBAL_LANDING.fairParagraphs[1]).toBe("A request is not a guaranteed referral.");
  });

  it("makes no ranking, partnership, background-check, outcome or activity claim", () => {
    // "No employer endorsement." and "Referrer availability varies" are disclaimers, not claims.
    expect(text).not.toMatch(/#1|number one|best|partnership|endorsed|endorsement by|background check|guarantee(?!d)|vetted|online now|available referrers|in your city/i);
    expect(JSON.stringify(GLOBAL_LANDING.steps) + JSON.stringify(GLOBAL_LANDING.storyH2)).not.toMatch(/\d/);
  });

  it("still says referrers are never paid, without forking the money copy", () => {
    // The concept paragraph states the same rule in the founder's words; the shared constant stays the canonical FAQ wording.
    expect(GLOBAL_LANDING.fairParagraphs[0]).toMatch(/aren't paid/);
    expect(REFERRERS_NEVER_PAID).toMatch(/never paid/i);
  });

  it("promises no referral outcome", () => {
    expect(GLOBAL_LANDING.fairParagraphs[1]).toMatch(/not a guaranteed referral/);
  });
});
