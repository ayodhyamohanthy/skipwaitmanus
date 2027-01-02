import { describe, expect, it, vi } from "vitest";
import { LANDING_REFERRAL_COST } from "./moneyCopy";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import {
  GOAL_FOOTER_COLS,
  GOAL_LANDING_BAND_H2,
  GOAL_LANDING_BAND_LEAD,
  GOAL_LANDING_COMPARE_COLUMN,
  GOAL_LANDING_COMPARE_H2,
  GOAL_LANDING_COMPARE_ROWS,
  GOAL_LANDING_EMPLOYEE_H2,
  GOAL_LANDING_EMPLOYEE_LEAD,
  GOAL_LANDING_EXPLORE_NOTE,
  GOAL_LANDING_FAIR_EMPLOYER_PROCESS,
  GOAL_LANDING_FAIR_H2,
  GOAL_LANDING_FAIR_NO_SALE,
  GOAL_LANDING_FIGURES_HREF,
  GOAL_LANDING_FIGURES_TEXT,
  GOAL_LANDING_FOOTER_BLURB,
  GOAL_LANDING_H1,
  GOAL_LANDING_QUOTE,
  GOAL_LANDING_QUOTE_LEAD,
  GOAL_LANDING_QUOTE_REST,
  GOAL_LANDING_STEPS_H2,
  GOAL_LANDING_TRUST_H2,
  GOAL_LANDING_TRUST_H2_PARTS,
  GLOBAL_LANDING,
  LANDING_COMMITMENTS,
  LANDING_EMPLOYEE_STEPS,
  LANDING_EMPLOYER_LINK,
  LANDING_EN,
  LANDING_EXPLORE,
  LANDING_FAQ,
  LANDING_FAQ_HEADING,
  LANDING_GUIDES,
  LANDING_H1,
  LANDING_H1_LINES,
  LANDING_HERO_LEAD,
  LANDING_HERO_LEAD_PARTS,
  LANDING_SEEKER_STEPS,
  LANDING_SUMMARY,
  LANDING_TITLE,
  PRICING_CATEGORY_SUMMARY,
  SEARCH_TRY_CHIPS,
  goalLandingFairRules,
  goalLandingSteps,
  goalLandingTrust,
} from "./landingContent";

// I18N-es-pt-landing (wave A): the singleton is the named exports, so the
// English landing cannot drift while locale twins land in waves B and C.
describe("SEARCH_TRY_CHIPS (D-477, D-758)", () => {
  it("carries the preset destination for each chip", () => {
    expect(SEARCH_TRY_CHIPS).toEqual([
      { label: "Razorpay", query: "Razorpay", location: "", href: "/explore?q=Razorpay" },
      { label: "Stripe", query: "Stripe", location: "", href: "/explore?q=Stripe" },
      { label: "Engineer in Bengaluru", query: "Engineer", location: "Bengaluru", href: "/explore?q=Engineer&location=Bengaluru" },
      { label: "Remote roles", query: "", location: "", href: "/jobs?workMode=remote" },
    ]);
  });
});

describe("LANDING_EN (I18N-es-pt-landing wave A)", () => {
  it("carries the exact named-export values", () => {
    expect(LANDING_EN.title).toBe(LANDING_TITLE);
    expect(LANDING_EN.summary).toBe(LANDING_SUMMARY);
    expect(LANDING_EN.h1Lines).toBe(LANDING_H1_LINES);
    expect(LANDING_EN.h1).toBe(LANDING_H1);
    expect(LANDING_EN.heroLeadParts).toBe(LANDING_HERO_LEAD_PARTS);
    expect(LANDING_EN.heroLead).toBe(LANDING_HERO_LEAD);
    expect(LANDING_EN.seekerSteps).toBe(LANDING_SEEKER_STEPS);
    expect(LANDING_EN.employeeSteps).toBe(LANDING_EMPLOYEE_STEPS);
    expect(LANDING_EN.commitments).toBe(LANDING_COMMITMENTS);
    expect(LANDING_EN.explore).toBe(LANDING_EXPLORE);
    expect(LANDING_EN.employerLink).toBe(LANDING_EMPLOYER_LINK);
    expect(LANDING_EN.guides).toBe(LANDING_GUIDES);
    expect(LANDING_EN.faqHeading).toBe(LANDING_FAQ_HEADING);
    expect(LANDING_EN.faqKicker).toBe("Questions");
    expect(LANDING_EN.faq).toBe(LANDING_FAQ);
    expect(LANDING_EN.homeFaq).toEqual(LANDING_FAQ.filter(item => item.question !== "What does it cost?"));
    expect(LANDING_EN.quoteLead).toBe(GOAL_LANDING_QUOTE_LEAD);
    expect(LANDING_EN.quoteRest).toBe(GOAL_LANDING_QUOTE_REST);
    expect(LANDING_EN.quote).toBe(GOAL_LANDING_QUOTE);
    expect(LANDING_EN.employeeH2).toBe(GOAL_LANDING_EMPLOYEE_H2);
    expect(LANDING_EN.employeeLead).toBe(GOAL_LANDING_EMPLOYEE_LEAD);
    expect(LANDING_EN.exploreNote).toBe(GOAL_LANDING_EXPLORE_NOTE);
    expect(LANDING_EN.bandH2).toBe(GOAL_LANDING_BAND_H2);
    expect(LANDING_EN.bandLead).toBe(GOAL_LANDING_BAND_LEAD);
    expect(LANDING_EN.compareH2).toBe(GOAL_LANDING_COMPARE_H2);
    expect(LANDING_EN.compareRows).toBe(GOAL_LANDING_COMPARE_ROWS);
    expect(LANDING_EN.compareColumn).toBe(GOAL_LANDING_COMPARE_COLUMN);
    expect(LANDING_EN.figuresText).toBe(GOAL_LANDING_FIGURES_TEXT);
    expect(LANDING_EN.figuresHref).toBe(GOAL_LANDING_FIGURES_HREF);
    expect(LANDING_EN.stepsH2).toBe(GOAL_LANDING_STEPS_H2);
    expect(LANDING_EN.trustH2Parts).toBe(GOAL_LANDING_TRUST_H2_PARTS);
    expect(LANDING_EN.trustH2).toBe(GOAL_LANDING_TRUST_H2);
    expect(LANDING_EN.fairH2).toBe(GOAL_LANDING_FAIR_H2);
    expect(LANDING_EN.fairNoSale).toBe(GOAL_LANDING_FAIR_NO_SALE);
    expect(LANDING_EN.fairEmployerProcess).toBe(GOAL_LANDING_FAIR_EMPLOYER_PROCESS);
    expect(LANDING_EN.footerBlurb).toBe(GOAL_LANDING_FOOTER_BLURB);
    expect(LANDING_EN.footerCols).toBe(GOAL_FOOTER_COLS);
    expect(LANDING_EN.costCopy).toBe(LANDING_REFERRAL_COST);
    expect(LANDING_EN.global).toBe(GLOBAL_LANDING);
    expect(GLOBAL_LANDING.createAccountLink).toBe("New here? Create a free account");
    // Owner review, 2 Jan 2027 (phonemsg-01MBAAK1E1KAM67JGV1RWW2AM5): his words above the field, and the account
    // sentence that says which step needs one.
    expect(GLOBAL_LANDING.barLead).toBe("Find a job and ask a verified employee for a referral");
    expect(GLOBAL_LANDING.createAccountNote).toBe("No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.");
    expect(LANDING_EN.goalH1).toBe(GOAL_LANDING_H1);
  });

  it("delegates the cost-copy builders to the existing functions", () => {
    expect(LANDING_EN.steps({ stepBody: "X" })).toEqual(goalLandingSteps({ stepBody: "X" }));
    expect(LANDING_EN.trust({ waitBody: "Y" })).toEqual(goalLandingTrust({ waitBody: "Y" }));
    expect(LANDING_EN.fairRules({ fairRule: "Z" })).toEqual(goalLandingFairRules({ fairRule: "Z" }));
  });
});

// MONEY-free-card-claims-public (D-400000, D-219 (3), D-079): production unlocks the free allowance only after a
// verified card, so the /pricing category summary carries that condition from the production mirror; with the
// mirror off the sentence reverts byte-for-byte to the plain wording.
describe("PRICING_CATEGORY_SUMMARY states the verified-card free allowance (D-400000)", () => {
  it("carries the verified-card condition while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    expect(PRICING_CATEGORY_SUMMARY).toBe("skipwait.me is a job referral platform; referral requests come with a free monthly allowance with a verified card, and paid plans add more.");
    expect(PRICING_CATEGORY_SUMMARY).toContain("with a verified card");
    expect(PRICING_CATEGORY_SUMMARY).not.toContain("free monthly allowance,");
  });

  it("reverts byte-for-byte to the plain sentence when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("./planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./landingContent");
      expect(mod.PRICING_CATEGORY_SUMMARY).toBe("skipwait.me is a job referral platform; referral requests come with a free monthly allowance, and paid plans add more.");
      expect(mod.PRICING_CATEGORY_SUMMARY).not.toContain("verified card");
    } finally {
      vi.doUnmock("./planFamily");
      vi.resetModules();
    }
  });
});
