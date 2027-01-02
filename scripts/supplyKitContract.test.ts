// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIRST_REQUEST_FREE_SHORT, FREE_ALLOWANCE_LINE, FREE_ASKS_CHIP } from "../shared/moneyCopy";
import { REVERIFY_DAYS } from "../shared/reverify";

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
    expect(text).toContain("First referral request free, no card.");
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

  // SUPPLY-kit-panel-reading-truth (D-46000): the checkpoint readings must match the D-018 baseline the
  // admin panel prints — real asks only (D-704/D-710/D-800/D-393), rows keyed by the listed company's
  // primary domain (D-828), and the median measured from request creation to its first decision.
  it("states panel numbers count real asks only and rows key by the company's primary domain", () => {
    const text = kit();
    expect(text).not.toContain("includes SkipWait's own");
    expect(text).not.toContain("SkipWait included");
    expect(text).not.toContain("mixes in SkipWait's own");
    expect(text).not.toContain("Rows are keyed by email domain");
    expect(text).toMatch(/rows? (?:are|is) keyed by[^.]*primary domain/i);
    expect(text).toMatch(/real asks/i);
    expect(text).toMatch(/SkipWait's own[^.]*excluded/i);
    expect(text).toMatch(/request's creation[^.]*first decision/i);
  });

  // SUPPLY-kit-first-look-24h (D-50002, D-220, D-1014): the poster's first look is 24 hours in both
  // kit places — the After-they-verify message and the §7 Posted roles row — never the retired 48 (D-022).
  it("states the posted-role first look is 24 hours, not the retired 48", () => {
    const text = kit();
    expect(text).toContain("come to you first for 24 hours");
    expect(text).toContain("go to the poster alone for 24 hours");
    expect(text).not.toContain("first for 48 hours");
    expect(text).not.toContain("alone for 48 hours");
  });

  // SUPPLY-kit-money-card-truth (D-3600000, D-219 (3), D-079, D-1259, D-150000): every kit money place
  // states the verified-card condition production requires, tied to the shared money copy.
  it("states the verified-card condition on the free allowance in every kit money place", () => {
    const text = kit();
    expect(FREE_ALLOWANCE_LINE).toContain("no card");
    expect(text).toContain(FREE_ALLOWANCE_LINE);
    // FIRST-REQUEST-FREE: the chip ends with a full stop now, so the join is a space rather than a semicolon.
    expect(text).toContain(`${FREE_ASKS_CHIP} Extra referral requests use your balance.`);
    expect(text).toContain(FIRST_REQUEST_FREE_SHORT);
    expect(text).not.toContain("3 free referrals every month at any level; extra referral requests use the balance.");
    expect(text).not.toContain("3 free referrals every month; extra referral requests use your balance.");
    expect(text).not.toContain("Three referrals a month at any level are free");
  });

  // COMPANY-presence-label-consistent (D-10000000, D-818, D-439): the kit quotes the company page's own presence
  // line ("Verified referrers have joined") and keeps "Referrers here" only for search and job rows beside a company.
  it("quotes the company page presence line as Verified referrers have joined", () => {
    const text = kit();
    expect(text).toContain("A company page says \"Verified referrers have joined\"");
    expect(text).not.toContain("A company page says \"Referrers here\"");
    expect(text).toContain("Search and job rows beside a company say \"Referrers here\"");
  });

  // SUPPLY-kit-reverify-30d (D-71000000, D-494, D-724): the kit's four availability definitions and the
  // new-referrer script carry the live 30-day work-email freshness rule tied to shared/reverify.ts.
  it("states the 30-day work-email freshness rule in every availability definition", () => {
    const text = kit();
    expect(REVERIFY_DAYS).toBe(30);
    const lines = text.split("\n");
    const definitionLines = [
      lines.find((line) => line.startsWith("- **Verified / available:**")),
      lines.find((line) => line.startsWith("| What the public sees |")),
      lines.find((line) => line.startsWith("- **Verified:**")),
      lines.find((line) => line.startsWith("- **Available now:**")),
    ];
    for (const line of definitionLines) {
      expect(line, "availability definition line missing").toBeDefined();
      expect(line).toContain("verified within the last 30 days");
      expect(line).toContain("not bounced");
    }
  });

  it("tells a newly verified referrer about the day-25 confirm email and the Re-verify notice", () => {
    const text = kit();
    const start = text.indexOf("**After they verify**");
    const end = text.indexOf("**Optional demand line.**");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const afterVerify = text.slice(start, end);
    expect(afterVerify).toContain("SkipWait emails you a one-click confirm around day 25");
    expect(afterVerify).toContain("Still at {Company}? Tap to confirm.");
    expect(afterVerify).toContain("Re-verify your {Company} email within N days to keep receiving referral requests.");
    expect(afterVerify).toContain("/referrer-home");
    expect(afterVerify).toContain("https://skipwait.me/verify");
  });

  it("adds the fresh-work-email row to section 7 and the verify-again answer to If they ask", () => {
    const text = kit();
    expect(text).toContain("| Keeping your work email fresh (D-494, D-724) | https://skipwait.me/verify, https://skipwait.me/referrer-home |");
    expect(text).toMatch(/\| Keeping your work email fresh \(D-494, D-724\) \|[^\n]*verified within the last 30 days and not bounced[^\n]*day 25[^\n]*Re-verify your \{Company\} email/);
    expect(text).toContain("*Do I have to verify again?*");
    expect(text).toMatch(/\*Do I have to verify again\?\* "Yes, every 30 days to stay available\./);
  });
});
