import { describe, expect, it } from "vitest";
import { DIRECTORY_EXPANSION_SEED, DIRECTORY_EXPANSION_SEED_2 } from "./companyDirectoryExpansionSeed";
import { GLOBAL_LANDING, LANDING_COMPANIES, LANDING_GLOBE_COMPANIES } from "./landingContent";
import { LANDING_ES } from "./landingContentEs";
import { LANDING_PT_BR } from "./landingContentPtBr";
import { REFERRERS_NEVER_PAID, REFERRER_MONEY_SENTENCE } from "./moneyCopy";

const text = JSON.stringify(GLOBAL_LANDING);
const rule = (id: string) => GLOBAL_LANDING.rules.find(item => item.id === id);

describe("global landing copy (LANDING-global-trust, owner concept Dec 7 2026; LANDING-link-first, D-508)", () => {
  it("keeps the two audience actions: one primary action, and the referrer link", () => {
    expect(GLOBAL_LANDING.barCommitLink).toBe("Request a referral");
    expect(GLOBAL_LANDING.seekerSubmit).toBe("Search");
    expect(GLOBAL_LANDING.referrerLink).toBe("I can refer at my company");
  });

  it("keeps the concept heading and small print verbatim", () => {
    // 23 Dec 2026: the owner moved the approved heading to the conversion claim, with its source in
    // h1Sr so the claim and the attribution cannot be separated by a layout.
    expect(GLOBAL_LANDING.h1Lines).toEqual(["Referred applications reach an interview 40% of the time.", "Cold ones, 3%."]);
    expect(GLOBAL_LANDING.h1Sr).toContain("Ashby, 38 million applications across 93,000 jobs, January 2021 to December 2024.");
    expect(GLOBAL_LANDING.wordmarks).toEqual(["stripe", "openai", "coinbase", "pinterest"]);
    expect(GLOBAL_LANDING.qualifier).toEqual(["Companies with a verified employee", "Referrer availability varies", "No employer endorsement."]);
  });

  it("holds the neutral hero slot text when no company has a verified referrer (LANDING-hero-referrer-presence, D-592)", () => {
    expect(GLOBAL_LANDING.slotNeutralCompany).toBe("the company you want to join");
    expect(LANDING_ES.global.slotNeutralCompany).toBe("la empresa donde quieres entrar");
    expect(LANDING_PT_BR.global.slotNeutralCompany).toBe("empresa onde você quer entrar");
    // The neutral slot text still holds; the heading moved to the approved conversion claim on 23 Dec.
    expect(GLOBAL_LANDING.h1Lines[0]).toContain("Referred applications reach an interview");
  });

  it("invites both job titles and direct links in each language", () => {
    expect(GLOBAL_LANDING.barPlaceholder).toBe("Job title or job link");
    expect(LANDING_ES.global.barPlaceholder).toBe("Puesto o enlace");
    expect(LANDING_PT_BR.global.barPlaceholder).toBe("Cargo ou link da vaga");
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
    expect(rule("wait")?.line).toMatch(/waits/);
  });

  it("keeps each mark's line to what the landing and its FAQ already said", () => {
    expect(rule("verified")?.line).toBe("Only employees who verified a company email at that employer can see your request.");
    expect(rule("private")?.line).toBe("Your name and résumé stay private until an employee accepts.");
    expect(rule("wait")?.line).toBe("If no verified employee at that company has joined yet, your request waits, and you can withdraw it any time.");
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
