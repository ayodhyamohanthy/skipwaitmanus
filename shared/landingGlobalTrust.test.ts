import { describe, expect, it } from "vitest";
import { GLOBAL_LANDING } from "./landingContent";
import { COVERAGE_WAIT_REASON, REFERRERS_NEVER_PAID } from "./moneyCopy";

const text = JSON.stringify(GLOBAL_LANDING);

describe("global landing copy (LANDING-global-trust)", () => {
  it("reuses the shared money lines instead of forking them", () => {
    expect(text).toContain(JSON.stringify(REFERRERS_NEVER_PAID).slice(1, -1));
    expect(GLOBAL_LANDING.checks.map(check => check.body)).toContain(COVERAGE_WAIT_REASON);
  });

  it("keeps the two audience actions and the black Search label", () => {
    expect(GLOBAL_LANDING.seekerSubmit).toBe("Search");
    expect(GLOBAL_LANDING.referrerLink).toBe("I can refer at my company");
  });

  it("makes no ranking, partnership, background-check, outcome or activity claim", () => {
    expect(text).not.toMatch(/#1|number one|best|partner|endors|background check|guarantee(?!d)|vetted|live|online now|available referrers|in your city/i);
    expect(JSON.stringify(GLOBAL_LANDING.steps) + JSON.stringify(GLOBAL_LANDING.trustH2)).not.toMatch(/\d/);
  });

  it("promises no interview, offer or job", () => {
    expect(GLOBAL_LANDING.closing).toMatch(/never a promise of an interview or a job/);
  });
});
