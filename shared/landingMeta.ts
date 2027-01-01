// PERF-phone-budget-2500-next: the small landing constants that non-landing pages import (publicRoutes,
// Explore's Try: chips, Home's mobile flag) live here, so those pages do not pull the whole landing copy
// deck (shared/landingContent.ts) into their route graphs. landingContent.ts re-exports them unchanged.
export const LANDING_TITLE = "Search jobs and ask a verified employee for a referral";
/** The search snippet (160 characters at most): the sourced benefit, then what the site is. D-063: the full credit rule is not in the snippet; it stays in the FAQ copy. */
export const LANDING_SUMMARY = `skipwait.me is a job referral platform where verified employees refer candidates. Search a role and ask; the request waits until an employee joins.`;

/** MOBILE-landing-choice (D-414): the one-screen phone landing. Desktop keeps GoalLandingV9 either way. */
export const MOBILE_LANDING_V2 = true;

/** /how-it-works: the landing's proof content on one indexable page (D-414 rule 5). */
export const HOW_IT_WORKS = {
  title: "How SkipWait works",
  description: "How a private referral request works, with sourced hiring-time figures, verified employees and the fair rules both sides keep.",
  h1: "How a referral request works.",
  lead: "Verified employees at the company see your request privately and decide. Here is what that changes, with the figures and their source.",
  nextStepReason: "Search a company, job title or job link to see who can refer you.",
  nextStepCta: "Find your company",
} as const;

/**
 * SEARCH-dual-bar-chips (D-477 (1)(b)): the `Try:` presets under the dual bar. Each fills the words and
 * the place; an empty place leaves the location field as the seeker left it. SEARCH-try-chips (D-758):
 * `Remote roles` opens the real remote-work search (`/jobs?workMode=remote`) from `/explore` and the
 * landing, and each chip carries the destination the landing opens. D-176: no availability suffix, no count.
 */
export const SEARCH_TRY_LABEL = "Try:";
export const SEARCH_TRY_CHIPS = [
  // D-30000: a company the catalog reads (Wipro's careers host is refused on its terms, D-1211), so the first Try: example returns jobs.
  { label: "Razorpay", query: "Razorpay", location: "", href: "/explore?q=Razorpay" },
  { label: "Stripe", query: "Stripe", location: "", href: "/explore?q=Stripe" },
  { label: "Engineer in Bengaluru", query: "Engineer", location: "Bengaluru", href: "/explore?q=Engineer&location=Bengaluru" },
  { label: "Remote roles", query: "", location: "", href: "/jobs?workMode=remote" },
] as const;
