// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, expectTypeOf, it } from "vitest";
import { GlobalLandingFaq } from "../client/src/pages/goal/home/GlobalLandingTrust";
import { HOME_FAQ, LandingFaq } from "../client/src/pages/goal/home/LandingFaq";
import { GLOBAL_LANDING, LANDING_EN, LANDING_FAQ, LANDING_FAQ_HEADING, type LandingFaqItem } from "./landingContent";
import { COVERAGE_WAIT_REASON, CREDIT_RULE, FREE_ASKS_CHIP, LANDING_REFERRAL_COST, REFERRERS_NEVER_PAID } from "./moneyCopy";

const text = JSON.stringify(GLOBAL_LANDING);

function faqAnswer(question: string): string {
  const entry = GLOBAL_LANDING.faq.find(item => item.question === question);
  if (!entry) throw new Error(`Missing landing FAQ: ${question}`);
  return entry.answer;
}

function renderedFaq(): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(createElement(GlobalLandingFaq));
  return container;
}

describe("global landing copy (LANDING-global-trust, owner concept Dec 7 2026)", () => {
  it("exposes the same qualified eight-entry FAQ through the English global contract", () => {
    expectTypeOf(LANDING_EN.global.faq).toEqualTypeOf<readonly LandingFaqItem[]>();
    expect(LANDING_EN.global.faq).toBe(GLOBAL_LANDING.faq);
    expect(LANDING_EN.global.faq.map(item => item.question)).toEqual([
      "What does work-email verification prove?",
      "Who can see my name and résumé?",
      "Do employees have to refer me?",
      "What does a referral request cost?",
      "What if no employee can review my request yet?",
      "When is a request charged, and can it be refunded?",
      "What do progress updates mean?",
      "Does sending a request guarantee a result?",
    ]);
  });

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
    // FAQ explanations explicitly deny background checks and guarantees; those limits are pinned below.
    const conceptText = JSON.stringify({ ...GLOBAL_LANDING, faq: undefined });
    expect(conceptText).not.toMatch(/#1|number one|best|partnership|endorsed|endorsement by|background check|guarantee(?!d)|vetted|online now|available referrers|in your city/i);
    expect(text).not.toMatch(/#1|number one|best|partnership|endorsed|endorsement by|vetted|online now|available referrers|in your city/i);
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

  it("keeps each reviewer's own acceptance and continuing access visible in the story", () => {
    const story = GLOBAL_LANDING.fairParagraphs.join(" ");
    expect(story).toMatch(/name and résumé.*each reviewer.*their own acceptance/i);
    expect(story).toMatch(/while.*access.*authorized/i);
    expect(GLOBAL_LANDING.fairParagraphs).toContain(LANDING_REFERRAL_COST.fairRule);
  });

  it("explains exactly what a work-email code proves", () => {
    const answer = faqAnswer("What does work-email verification prove?");
    expect(answer).toMatch(/code proves control of.*work.email address/i);
    expect(answer).toMatch(/not a background check/i);
    expect(answer).toMatch(/not.*proof of current employment/i);
    expect(answer).toMatch(/not.*employer endorsement/i);
    expect(answer).toMatch(/authorized.*target company/i);
  });

  it("distinguishes each reviewer's acceptance from claiming and from owner or operational access", () => {
    const answer = faqAnswer("Who can see my name and résumé?");
    expect(answer).toMatch(/each reviewer.*only after their own acceptance/i);
    expect(answer).toMatch(/while their access remains authorized/i);
    expect(answer).toMatch(/claiming.*does not.*access/i);
    expect(answer).toMatch(/you.*own.*files/i);
    expect(answer).toMatch(/authorized.*operations/i);
  });

  it("preserves voluntary employee choice, employer rules and no SkipWait payout", () => {
    const answer = faqAnswer("Do employees have to refer me?");
    expect(answer).toMatch(/choose whether to help.*can.*pass/i);
    expect(answer).toMatch(/employer's official referral rules/i);
    expect(answer).toMatch(/policy.*does not allow.*pass/i);
    expect(answer).toContain(REFERRERS_NEVER_PAID);
    expect(answer).toMatch(/skipwait.me.*does not pay/i);
    expect(answer).not.toMatch(/every.*confirms|ethics checkbox/i);
  });

  it("imports the current monthly allowance and banded first-visibility cost rules", () => {
    const answer = faqAnswer("What does a referral request cost?");
    expect(answer).toContain(FREE_ASKS_CHIP);
    expect(answer).toContain(LANDING_REFERRAL_COST.stepBody);
    expect(answer).toContain(LANDING_REFERRAL_COST.fairRule);
    expect(answer).not.toMatch(/packs|paid plans arrive soon|free to send|credits/i);
  });

  it("imports waiting, no-expiry, reconfirmation, withdrawal and decline qualifications", () => {
    expect(faqAnswer("What if no employee can review my request yet?")).toBe(COVERAGE_WAIT_REASON);
    const answer = faqAnswer("When is a request charged, and can it be refunded?");
    expect(answer).toBe(CREDIT_RULE);
    expect(answer).toContain("does not expire");
    expect(answer).toContain("confirm it once before it is sent or charged");
    expect(answer).toContain("withdraw before someone picks it up");
    expect(answer).toContain("has not expired, ended or been revoked and has room for the refund");
    expect(answer).toContain("stays charged, even if they pass");
  });

  it("separates participant-recorded progress from employer verification and completed referrals", () => {
    const answer = faqAnswer("What do progress updates mean?");
    expect(answer).toMatch(/participants record.*progress/i);
    expect(answer).toMatch(/not independently verified by.*employer/i);
    expect(answer).toMatch(/requested.*accepted.*Referred.*distinct/i);
    expect(answer).toMatch(/acceptance.*does not mean.*submitted/i);
  });

  it("rules out guaranteed reads as well as referrals, interviews and jobs", () => {
    expect(faqAnswer("Does sending a request guarantee a result?")).toMatch(/no guaranteed human read, referral, interview or job/i);
    expect(text).not.toMatch(/reasons coach|autofill|two.sided scoring|candidate score|testimonials|success rate/i);
  });

  it("renders the same complete FAQ as native disclosures without JavaScript", () => {
    const container = renderedFaq();
    const section = container.querySelector("section");
    expect(section?.getAttribute("aria-label")).toBe("Common questions");
    expect(section?.querySelector("h2")?.textContent).toBe(LANDING_FAQ_HEADING);
    const disclosures = Array.from(container.querySelectorAll("details"));
    expect(disclosures).toHaveLength(GLOBAL_LANDING.faq.length);
    expect(disclosures.length).toBeGreaterThanOrEqual(6);
    expect(new Set(GLOBAL_LANDING.faq.map(item => item.question)).size).toBe(disclosures.length);
    expect(disclosures.map(item => ({
      question: item.querySelector("summary")?.textContent,
      answer: item.querySelector("p")?.textContent,
    }))).toEqual(GLOBAL_LANDING.faq);
    expect(disclosures.every(item => !item.hasAttribute("open"))).toBe(true);
  });

  it("keeps the existing FAQ data and default renderer for /how-it-works", () => {
    expect(LANDING_FAQ.map(item => item.question)).toEqual([
      "Is skipwait.me a public job board?", "Who can review my request?", "What does it cost?", "Does a referral guarantee an interview?",
    ]);
    expect(HOME_FAQ).toHaveLength(3);
    expect(GLOBAL_LANDING.faq).not.toBe(LANDING_FAQ);
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(createElement(LandingFaq));
    expect(container.querySelector("details")).toBeNull();
    expect(Array.from(container.querySelectorAll("h3")).map(item => item.textContent)).toEqual(HOME_FAQ.map(item => item.question));
    expect(Array.from(container.querySelectorAll("h3 + p")).map(item => item.textContent)).toEqual(HOME_FAQ.map(item => item.answer));
  });
});
