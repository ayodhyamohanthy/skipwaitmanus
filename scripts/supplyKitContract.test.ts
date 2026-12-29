// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * D-814 (SUPPLY-kit-truth): docs/SUPPLY_SPRINT.md is the D-064 supply sprint kit the founder copies
 * outreach messages from. It drifted from live product truth (D-128, D-173, D-174, D-180, D-219,
 * D-089/D-421, D-147, D-176, D-729, D-805); this contract pins the current truth so a retired phrase
 * cannot come back.
 */
const root = path.resolve(__dirname, "..");
const KIT = "docs/SUPPLY_SPRINT.md";
const kit = () => readFileSync(path.join(root, KIT), "utf8");

describe("the D-064 supply sprint kit states live product truth (D-814)", () => {
  it("points a newly verified referrer at the live referral link panel on /referrer-home", () => {
    const text = kit();
    expect(text).toContain("Your referral link");
    expect(text).toContain("/referrer-home");
    expect(text).not.toContain("Fast-Track Link");
  });

  it("drops every retired field, card, meter and phrase", () => {
    const text = kit();
    for (const retired of [
      "openToReferrals", "Referral credits", "3 free credits", "expire after 7 days",
      "CandidatePreviewCard", "D-050 not live", "openCount", "Credits are paid",
    ]) {
      expect(text, retired).not.toContain(retired);
    }
    expect(text).not.toMatch(/\bcredits?\b/i);
  });

  it("states the no-expiry demand rule and the admin availability source", () => {
    const text = kit();
    expect(text).toMatch(/no expiry|never expire|do not expire|does not expire/i);
    expect(text).toContain("Oldest waiting");
    expect(text).toContain("admin/flow-health");
    expect(text).not.toMatch(/public page shows only whether someone there is open/i);
  });

  it("states the current referral money and decline rules", () => {
    const text = kit();
    expect(text).toContain("3 free referrals");
    expect(text).toContain("Referrers are never paid");
    expect(text).toMatch(/decline|Pass privately/i);
    expect(text).toMatch(/keeps the referral used|keeps the referral charged|stays spent|keeps the internal charge spent/i);
    expect(text).not.toMatch(/requests are free|referrals are free/i);
  });

  it("keeps the founder-only outreach rule and the private-copy warning", () => {
    const text = kit();
    expect(text).toMatch(/The founder sends every message\. Agents never send outreach\./);
    expect(text).toMatch(/public on GitHub/i);
    expect(text).toMatch(/private copy|never here/i);
    expect(text).toMatch(/Never send a link that contains|never send .*invite/i);
  });

  // SUPPLY-kit-door-reward-truth (D-18000, D-508, D-511): outreach sends the policy-first /refer door,
  // never the bare work-email sign-in, and the kit states the live supply reward (D-450, D-473).
  it("sends outreach through the policy-first /refer door, not the bare work-email sign-in", () => {
    const text = kit();
    expect(text).toContain("https://skipwait.me/refer");
    expect(text).not.toContain("https://skipwait.me/sign-in?intent=referrer");
    expect(text).toMatch(/Does your company let you refer/i);
    expect(text).toContain("Continue with work email");
  });

  it("states the live supply reward and no longer says there is no reward for inviting a referrer", () => {
    const text = kit();
    expect(text).not.toMatch(/no bonus, reward or gift/i);
    expect(text).toMatch(/3 extra referral requests/);
    expect(text).toMatch(/no monetary value|cannot be transferred/i);
    expect(text).toContain("Referrers are never paid");
  });
});
