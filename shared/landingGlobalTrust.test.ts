import { describe, expect, it } from "vitest";
import { DIRECTORY_EXPANSION_SEED, DIRECTORY_EXPANSION_SEED_2 } from "./companyDirectoryExpansionSeed";
import { GLOBAL_LANDING, LANDING_COMPANIES, LANDING_GLOBE_COMPANIES } from "./landingContent";
import { LANDING_ES } from "./landingContentEs";
import { LANDING_PT_BR } from "./landingContentPtBr";
import { REFERRERS_NEVER_PAID, REFERRER_MONEY_SENTENCE } from "./moneyCopy";

const text = JSON.stringify(GLOBAL_LANDING);
const rule = (id: string) => GLOBAL_LANDING.rules.find(item => item.id === id);

describe("global landing copy (LANDING-global-trust, owner concept Dec 7 2026; LANDING-link-first, D-508)", () => {
  it("keeps the two audience actions: one black commit per mode, and the referrer link", () => {
    expect(GLOBAL_LANDING.barCommitLink).toBe("Request a referral");
    expect(GLOBAL_LANDING.seekerSubmit).toBe("Search");
    expect(GLOBAL_LANDING.referrerLink).toBe("I can refer at my company");
  });

  it("keeps the concept heading and small print verbatim", () => {
    expect(GLOBAL_LANDING.h1Lines).toEqual(["Get referred by", "people who work at"]);
    expect(GLOBAL_LANDING.h1Sr).toBe("the company you want to join. Company logos below are illustrative.");
    expect(GLOBAL_LANDING.wordmarks).toEqual(["stripe", "openai", "coinbase", "pinterest"]);
    expect(GLOBAL_LANDING.qualifier).toEqual(["Illustrative company logos", "Referrer availability varies", "No employer endorsement."]);
  });

  it("holds the neutral hero slot text when no company has a verified referrer (LANDING-hero-referrer-presence, D-592)", () => {
    expect(GLOBAL_LANDING.slotNeutralCompany).toBe("the company you want to join");
    expect(LANDING_ES.global.slotNeutralCompany).toBe("la empresa donde quieres entrar");
    expect(LANDING_PT_BR.global.slotNeutralCompany).toBe("empresa onde você quer entrar");
    // The owner-approved heading wording is unchanged.
    expect(GLOBAL_LANDING.h1Lines).toEqual(["Get referred by", "people who work at"]);
  });

  it("opens one search bar with no Job link tab, in the owner's words (D-617)", () => {
    expect(GLOBAL_LANDING.barLabel).toBe("Search jobs or paste a job link");
    expect(GLOBAL_LANDING.barSearchPlaceholder).toBe("Job title, company or job link");
    expect(GLOBAL_LANDING.barBetaNote).toBe("Beta: can be buggy. A job link always works.");
    expect("barLinkTab" in GLOBAL_LANDING).toBe(false);
    expect("barSearchTab" in GLOBAL_LANDING).toBe(false);
  });

  it("tells the story band in three captions and five marks, each with one line (D-508 (4))", () => {
    expect(GLOBAL_LANDING.storyH2).toEqual(["A real person.", "On the inside."]);
    expect(GLOBAL_LANDING.storySteps).toEqual(["Paste the link", "Say why you fit", "They decide"]);
    expect(GLOBAL_LANDING.rules.map(item => item.id)).toEqual(["verified", "private", "unpaid", "wait", "noPromise"]);
    for (const item of GLOBAL_LANDING.rules) {
      // Two or three words on the mark; one or two sentences behind it.
      expect(item.label.split(" ").length, item.id).toBeLessThanOrEqual(3);
      expect(item.line.endsWith("."), item.id).toBe(true);
    }
  });

  it("makes no ranking, partnership, background-check, outcome or activity claim", () => {
    // "No employer endorsement." and "Referrer availability varies" are disclaimers, not claims.
    expect(text).not.toMatch(/#1|number one|best|partnership|endorsed|endorsement by|background check|guarantee(?!d)|vetted|online now|available referrers|in your city/i);
    expect(JSON.stringify(GLOBAL_LANDING.storySteps) + JSON.stringify(GLOBAL_LANDING.storyH2)).not.toMatch(/\d/);
    // The bar promises nothing either: no speed, no "all jobs", no referral.
    expect(text).not.toMatch(/all jobs|every job|instant|in minutes|get (?:a )?referr(?:al|ed) (?:now|today|fast)/i);
  });

  it("still says referrers are never paid, in the money copy's own sentence", () => {
    expect(rule("unpaid")?.line).toBe(REFERRER_MONEY_SENTENCE);
    expect(rule("unpaid")?.line).toMatch(/never paid/i);
    expect(REFERRERS_NEVER_PAID).toMatch(/never paid/i);
  });

  it("promises no referral outcome", () => {
    expect(rule("noPromise")?.line).toMatch(/not a guaranteed referral/);
    expect(rule("noPromise")?.line).toMatch(/Employees choose whether to refer/);
    expect(rule("wait")?.line).toMatch(/it waits/);
  });

  it("keeps each mark's line to what the landing and its FAQ already said", () => {
    expect(rule("verified")?.line).toBe("Only employees who verified a company email at that employer can see your request.");
    expect(rule("private")?.line).toBe("Your name and résumé stay private until an employee accepts.");
    expect(rule("wait")?.line).toBe("If no eligible employee can review your request yet, it waits.");
  });
});

describe("the globe's six companies (D-508 (2), (3))", () => {
  const directory = [...DIRECTORY_EXPANSION_SEED, ...DIRECTORY_EXPANSION_SEED_2];

  it("links a card only to a company the directory has a page for, on that company's own domain", () => {
    expect(LANDING_GLOBE_COMPANIES).toHaveLength(6);
    for (const company of LANDING_GLOBE_COMPANIES) {
      const seeded = directory.find(item => item.slug === company.slug);
      expect(seeded?.name, company.slug).toBe(company.name);
      expect(seeded?.domains, company.slug).toContain(company.domain);
      // The crawler links in the prerendered landing already name the same page.
      expect(LANDING_COMPANIES.some(item => item.slug === company.slug && item.name === company.name), company.slug).toBe(true);
    }
  });

  it("has a globe company for every wordmark the heading slot can show", () => {
    for (const slug of GLOBAL_LANDING.wordmarks) expect(LANDING_GLOBE_COMPANIES.some(company => company.slug === slug), slug).toBe(true);
  });
});
