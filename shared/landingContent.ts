/**
 * Public landing copy with one typed source of truth.
 *
 * The build step (@scripts/prerender-public-pages.tsx) writes these strings
 * into the crawler-visible HTML snapshot, and the React landing page
 * (@client/src/pages/Home.tsx) renders the same values. A single source is what
 * stops the no-JavaScript HTML that search engines and payment-provider
 * reviewers read from drifting away from the page a visitor actually sees.
 *
 * Nothing here may state an outcome, count, or identity that the product does
 * not produce itself.
 */
import { z } from "zod";
import { ASK_COST_SENTENCE, COVERAGE_WAIT_REASON, CREDIT_RULE, FREE_ASKS_CHIP, LANDING_REFERRAL_COST, REFERRERS_NEVER_PAID, REFERRER_MONEY_SENTENCE, MONEY_SENTENCE, MONEY_SENTENCE_SHORT, PAID_PLANS_SENTENCE, REFERRING_FREE_LINE } from "./moneyCopy";
import { CREDIT_PACKS_ON_SALE, firstPackClaim } from "./planCatalog";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { REFER_DOOR_ROUTE } from "./referDoorContent";
import { COOKIE_COPY_EN } from "./cookieCopy";

// PERF-phone-budget-2500-next: the small constants non-landing pages import live in ./landingMeta.
import { HOW_IT_WORKS, LANDING_SUMMARY, LANDING_TITLE, MOBILE_LANDING_V2, SEARCH_TRY_CHIPS, SEARCH_TRY_LABEL } from "./landingMeta";
export { HOW_IT_WORKS, LANDING_SUMMARY, LANDING_TITLE, MOBILE_LANDING_V2, SEARCH_TRY_CHIPS, SEARCH_TRY_LABEL } from "./landingMeta";

/** The first-pack claim, from the catalog the server sells (POSTMERGE-oct22 #534). */
// PERF-landing-perf (D-1233): built on first read, not at import. The landing loads this module on every first
// visit but never prints the cost answer (homeFaq leaves it out), and the two prices cost a phone ~0.1 s.
let firstPacks: { readonly inr: string; readonly usd: string } | undefined;
const firstPack = () => (firstPacks ??= { inr: firstPackClaim("INR") ?? "our smallest pack", usd: firstPackClaim("USD") ?? "our smallest pack" });

export type LandingStep = { title: string; body: string };
export type LandingLink = { href: string; label: string; summary: string };

/**
 * The hero headline, one line per row; the page breaks between them and adds the brand dot after the last.
 * Legacy lines, no longer the hero h1. D-063: asking is free only for a monthly allowance, so no headline says "free".
 */
export const LANDING_H1_LINES = ["Private job referrals.", "A warmer way in"] as const;
export const LANDING_H1 = `${LANDING_H1_LINES[0]} ${LANDING_H1_LINES[1]}.`;
/** The hero paragraph, one sentence group per row (the page breaks between them on wide screens). */
export const LANDING_HERO_LEAD_PARTS = ["Connect with people inside the companies you want to join.", "A real introduction. Not another application into the unknown."] as const;
export const LANDING_HERO_LEAD = LANDING_HERO_LEAD_PARTS.join(" ");

/**
 * The category-defining sentence each anchor page opens with (OPS-seo-summary).
 * One sentence, the same product category the home metadata and llms.txt name,
 * so a search engine or LLM crawler meets the definition before the detail.
 * Facts only: no number, rival or outcome the product does not itself produce.
 */
export const ABOUT_CATEGORY_SUMMARY = "skipwait.me is a job referral platform where verified employees decide whether to refer a candidate for a role at their company.";
/** MONEY-free-card-claims-public (D-400000, D-219 (3), D-079): the verified-card condition the /pricing category summary carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : "";
export const PRICING_CATEGORY_SUMMARY = `skipwait.me is a job referral platform; referral requests come with a free monthly allowance${VERIFIED_CARD}, and paid plans add more.`;


export const LANDING_SEEKER_STEPS: readonly LandingStep[] = [
  { title: "Start with the role", body: "Paste the job link for the company you want to join." },
  { title: "Add your context", body: "Your resume and a short note about your fit." },
  { title: "Let the right people review", body: "Only verified employees of that company can review your request." },
];

export const LANDING_EMPLOYEE_STEPS: readonly LandingStep[] = [
  { title: "Verify your work email", body: "Get access to private requests for your company." },
  { title: "Review the whole picture", body: "The role, resume, and the candidate’s note, together." },
  { title: "Choose how to help", body: "Refer someone when it feels right. You can always pass." },
];

export const LANDING_COMMITMENTS: readonly LandingStep[] = [
  { title: "People, not a public feed.", body: "Your request is reviewed privately by verified employees at the target company." },
  { title: "An introduction. Not a guarantee.", body: "Employees decide whether to help. A referral never guarantees an interview or a job." },
];

export const LANDING_EXPLORE: readonly LandingLink[] = [
  { href: "/explore", label: "Explore companies", summary: "Start with a company. We’ll help you make a thoughtful ask." },
  { href: "/jobs", label: "Browse roles", summary: "Published roles worth a referral." },
  { href: "/wall", label: "Internal openings", summary: "Hiring signals shared privately by verified employees." },
  { href: REFER_DOOR_ROUTE, label: "For employees", summary: "Verify your work email to review private requests at your company." },
  ...(CREDIT_PACKS_ON_SALE
    ? [{ href: "/premium", label: "Extra referral requests", summary: "Extra referral requests are sold in one-time packs that never expire." }]
    : [{ href: "/premium", label: "Extra referral requests", summary: "Extra referral requests are paused while we update our plans." }]),
  { href: "/pricing", label: "Pricing", summary: "The free monthly allowance, extra referral requests, and what a referral request costs." },
  { href: "/plans", label: "Plans and pricing", summary: PAID_PLANS_SENTENCE },
  { href: "/about", label: "About us", summary: "Who runs skipwait.me and what it sells." },
  { href: "/contact", label: "Contact us", summary: "Reach the team about your account, a payment, or privacy." },
  { href: "/support", label: "Support", summary: "Self-serve answers first, then email. Replies within 2 business days." },
];

/**
 * Employer pitch from the footer. It lives here, not inline in Home.tsx, because
 * the crawler-visible snapshot has to carry it too: /employer had a link in the
 * rendered page and none in the no-JavaScript HTML, which is the only copy a
 * search engine reads. A route linked from nowhere else is an orphan.
 */
export const LANDING_EMPLOYER_LINK: LandingLink = {
  href: "/employer",
  label: "Hiring for your company?",
  summary: "Sponsor a role to opt-in seekers and unlock anonymized opt-in talent.",
};

/**
 * The public guides, linked from the home page. Copy lives in
 * @client/src/content/guides; this is only the entry point, so a visitor and a
 * crawler reach the same three pages.
 */
export const LANDING_GUIDES: readonly LandingLink[] = [
  { href: "/for-employees", label: "Refer people at your company", summary: "Verify your work email and review private referral requests, for free." },
  { href: "/how-to-apply-for-jobs", label: "How to apply for jobs", summary: "Job boards, careers pages and referrals, and how to use them together." },
  { href: "/job-applying-platforms", label: "Job applying platforms", summary: "Where to apply for jobs, and how to get your application read." },
  { href: "/skipwait-vs-job-boards", label: "Referral vs job boards", summary: "How a referral differs from applying on a job board, and why to use both." },
  { href: "/what-is-skipwait", label: "What is skipwait.me", summary: "The plain answer: a job referral website where verified employees decide." },
  { href: "/job-referral-platforms", label: "What a job referral platform is", summary: "The three models, how each charges, and what a referral changes." },
  { href: "/choosing-a-job-referral-platform", label: "Choosing one", summary: "Four checks, five red flags, and a shortlist template." },
  { href: "/how-employees-refer-candidates", label: "How referrals actually happen", summary: "What the employee reads, and what comes back to you." },
  { href: "/referral-request-message-template", label: "Referral request message template", summary: "Copy-and-edit referral request messages for email and LinkedIn, and what to put in each." },
  { href: "/how-to-ask-for-a-referral", label: "How to ask for a referral", summary: "Five steps to ask for a job referral politely, with what to send and when to follow up." },
  { href: "/how-to-get-a-referral-without-knowing-anyone", label: "How to get a referral without knowing anyone", summary: "Routes to a job referral when you know nobody at the company, from alumni to verified employees." },
  { href: "/linkedin-referral-message-examples", label: "LinkedIn referral message examples", summary: "Four LinkedIn referral request messages for different situations, and how to adapt them." },
  { href: "/referral-vs-cold-application", label: "Referral vs cold application", summary: "How a referral differs from applying cold, with one sourced statistic and when to do both." },
  { href: "/job-referral-platform-india", label: "Job referral platform in India", summary: "What is specific to job referrals in India: employers listed, rupee pricing shown before you pay, and what stays private." },
  { href: "/hi/job-referral-kaise-maange", label: "नौकरी रेफरल कैसे मांगें (हिंदी)", summary: "हिंदी में: रेफरल मांगने के आसान कदम और मैसेज टेम्पलेट।" },
  { href: "/hi/job-referral-platform", label: "जॉब रेफरल प्लेटफॉर्म कैसे चुनें (हिंदी)", summary: "हिंदी में: प्लेटफॉर्म चुनने से पहले चार जांच और खतरे के संकेत।" },
];

export const LANDING_FAQ_HEADING = "Common questions, answered plainly.";

/**
 * Questions the product can answer without a promise. These render as visible
 * page copy and as FAQ structured data, so the structured data never describes
 * something a visitor cannot read.
 */
export const LANDING_FAQ: readonly { question: string; answer: string }[] = [
  { question: "Is skipwait.me a public job board?", answer: "No. A referral request is visible only to verified employees at the company behind the role link you paste, and your resume stays private." },
  { question: "Who can review my request?", answer: "Only employees who verified a company email at that employer. They see the role and your short note. Your name and resume stay hidden until a referrer accepts." },
  { question: "What does it cost?", get answer() { return `${MONEY_SENTENCE} Extra referral credits are sold in one-time packs (from ${firstPack().inr} in India, ${firstPack().usd} elsewhere) and never expire. ${CREDIT_RULE}`; } },
  { question: "Does a referral guarantee an interview?", answer: "No. Employees choose whether to help, and a referral never guarantees an interview, an offer, or a job. You can withdraw an unclaimed request at any time." },
];

/**
 * Goal landing (V9, D-131/D-150): the copy the released landing renders.
 * The static public snapshot must show THIS current design, never the pre-goal
 * landing (D-048-fix-landing-load-flash): on a slow or blocked bundle the
 * reveal failsafe paints the snapshot, and painting the old design is the bug.
 */
/** Owner, Dec 7 2026: logos and names in the hero. Only companies that already have a /explore/<slug> page on skipwait.me; files in client/public/brand/companies. */
export const LANDING_COMPANIES = [
  { name: "Stripe", slug: "stripe" },
  { name: "OpenAI", slug: "openai" },
  { name: "Coinbase", slug: "coinbase" },
  { name: "Pinterest", slug: "pinterest" },
  { name: "MongoDB", slug: "mongodb" },
  { name: "IBM", slug: "ibm" },
  { name: "Accenture", slug: "accenture" },
  { name: "Infosys", slug: "infosys" },
] as const;
/**
 * LANDING-link-first (D-508 (2), (3)): the six companies drawn on the hero's globe
 * (client/public/brand/landing/globe.svg, one card each). Every one has a page in the directory,
 * so its card is a real link to /explore/<slug>; shared/landingContent.test.ts pins each slug and
 * domain to the directory seed. `domain` is the company's own domain: a pasted job link shows this
 * company's name, and its wordmark where the hero has one, only when the link sits on that domain.
 * A handle on a shared applicant system never earns it. The logos illustrate; they claim no
 * endorsement, partnership or referrer availability (the hero's qualifier line says so).
 */
export const LANDING_GLOBE_COMPANIES = [
  { slug: "mongodb", name: "MongoDB", domain: "mongodb.com" },
  { slug: "openai", name: "OpenAI", domain: "openai.com" },
  { slug: "coinbase", name: "Coinbase", domain: "coinbase.com" },
  { slug: "stripe", name: "Stripe", domain: "stripe.com" },
  { slug: "ibm", name: "IBM", domain: "ibm.com" },
  { slug: "pinterest", name: "Pinterest", domain: "pinterest.com" },
] as const;
export type LandingGlobeCompany = (typeof LANDING_GLOBE_COMPANIES)[number];

export const GOAL_LANDING_QUOTE_LEAD = "A referral is an introduction,";
export const GOAL_LANDING_QUOTE_REST = "never a promise of an interview or a job.";
export const GOAL_LANDING_QUOTE = `${GOAL_LANDING_QUOTE_LEAD} ${GOAL_LANDING_QUOTE_REST}`;
export const GOAL_LANDING_EMPLOYEE_H2 = "Be the way in for someone good.";
export const GOAL_LANDING_EMPLOYEE_LEAD = "Review requests when it feels right, and refer only people you believe in, through your company's own referral process. Referrers are never paid, so every yes stays genuine.";
export const GOAL_LANDING_EXPLORE_NOTE = "Explore before signing in.";
export const GOAL_LANDING_BAND_H2 = "Past the pile, into a conversation.";
export const GOAL_LANDING_BAND_LEAD = "A verified employee inside the company chooses your request and opens a private conversation - so you arrive as a person, not one more application in the pile.";
export const GOAL_LANDING_COMPARE_H2 = "Mass applying vs a referral.";

/**
 * The founder's own line (docs/IMPLEMENTATION-BACKLOG-oct25.md): "Rule #1: Never cold-apply. Check
 * if you can get referred first." It sits in the section that argues it, under the heading, rather
 * than as a banner of its own: the comparison below says why, this says what to do.
 */
export const GOAL_LANDING_RULE_ONE = "Rule #1: never cold-apply. Check whether you can get referred first.";
export const GOAL_LANDING_COMPARE_ROWS: ReadonlyArray<readonly [label: string, mass: string, referral: string]> = [
  ["Where you land", "One more application in a pile, screened by software before any person.", "One request, read by a verified employee inside the company."],
  ["Your effort", "The same form, re-filled for every posting, hearing nothing back.", "One thoughtful request with your resume and a short note - not another form."],
  ["Your wait", "39-55 days average hiring time for job-board and career-site candidates.", "About 29 days average hiring time for referred candidates."],
  ["The numbers", "One of every applicant in the pile.", "Referrals are about 7% of candidates and convert at nearly 40%."],
];
export const GOAL_LANDING_FIGURES_TEXT = "Figures: Jobvite, “4 Reasons to Invest in Employee Referrals” - jobvite.com - Employer-side averages, not a promise for any one person.";
export const GOAL_LANDING_FIGURES_HREF = "https://www.jobvite.com/blog/4-reasons-to-invest-in-employee-referrals/";
export const GOAL_LANDING_STEPS_H2 = "Three steps. No noise.";
export const GOAL_LANDING_TRUST_H2_PARTS: readonly [string, string] = ["Real insiders.", "Real rules."];
export const GOAL_LANDING_TRUST_H2 = GOAL_LANDING_TRUST_H2_PARTS.join(" ");
export const GOAL_LANDING_FAIR_H2 = "What never changes";

export const GOAL_LANDING_FAIR_NO_SALE = "Nobody can buy a referral. You send a request; a verified employee decides on their own, and can always pass.";
export const GOAL_LANDING_FAIR_EMPLOYER_PROCESS = "The employer's process, every time. Before accepting, a referrer confirms they will refer only through their company's official process and accept nothing in return.";

export const GOAL_LANDING_FOOTER_BLURB = "A warmer way in. Verified employees, private requests, their decision. skipwait.me is in beta.";
export const GOAL_LANDING_COMPARE_COLUMN = "One request on skipwait.me";

/** The three hero steps the goal landing renders, with its shared current cost body. */
export function goalLandingSteps(costCopy: { stepBody: string }): Array<{ title: string; body: string }> {
  return [
    { title: "Pick where you want in", body: "See the companies with verified employees inside, and the roles you can request a referral for." },
    { title: "Request with the cost up front", body: costCopy.stepBody },
    { title: "A yes opens a conversation", body: "An accepted request opens a private conversation. A referral is an introduction, never a promise of an interview or a job." },
  ];
}

/** The trust cards, including the shared first-visibility charge wording. */
export function goalLandingTrust(costCopy: { waitBody: string }): Array<{ title: string; body: string; blue: boolean }> {
  return [
    { title: "A real insider reads you", body: "Every referrer proves their company email before they can see a single request.", blue: true },
    { title: "Private until it counts", body: "Your name stays private until a referrer chooses to open the conversation.", blue: false },
    { title: "Nothing spent while it waits", body: costCopy.waitBody, blue: false },
  ];
}

/** The "What never changes" list, including the current request-level allowance rule. */
export function goalLandingFairRules(costCopy: { fairRule: string }): string[] {
  return [
    REFERRING_FREE_LINE,
    GOAL_LANDING_FAIR_NO_SALE,
    GOAL_LANDING_FAIR_EMPLOYER_PROCESS,
    costCopy.fairRule,
    "No outcome promises: a referral is an introduction, not an interview or a job.",
    "Private by default: your name stays hidden until a referrer accepts.",
  ];
}

/** The goal landing's footer columns (V9 and the prerendered snapshot share them). */
export const GOAL_FOOTER_COLS: Array<{ title: string; links: Array<[string, string]> }> = [
  { title: "Product", links: [["/explore", "Explore companies"], ["/jobs", "Browse roles"], ["/pricing", "Pricing"], ["/plans", "Plans"]] },
  { title: "People", links: [[REFER_DOOR_ROUTE, "Join as a referrer"], ["/help", "Help"], ["/contact", "Contact"]] },
  { title: "Guides", links: [["/what-is-skipwait", "What is skipwait.me"], ["/how-to-apply-for-jobs", "How to apply for jobs"], ["/job-applying-platforms", "Job applying platforms"], ["/skipwait-vs-job-boards", "Referral vs job boards"], ["/job-referral-platforms", "Job referral platforms"]] },
  { title: "Legal", links: [["/terms", "Terms"], ["/privacy", "Privacy"], ["/refunds", "Refunds"], ["/cancellations", "Cancellation"]] },
];

/**
 * MOBILE-landing-choice (D-414): the one-screen phone landing and the /how-it-works page.
 * The phone entry has a matching responsive snapshot. On under D-435 (4) after agent journeys
 * at 390 and 320 (MOBILE-v2-release); the comparison runs after launch and rollback is false.
 * Desktop keeps GoalLandingV9 either way.
 */



/**
 * The landing's hero and black band. LANDING-global-trust (owner-approved Dec 7 2026) set the globe hero, the
 * motion control and the band; LANDING-link-first (D-508, owner, Dec 10 2026: "i want next to 0 text and visual")
 * put the one link-first bar in the hero and told the band in three drawings and five marks. Every fact below
 * already holds in the product and in the landing FAQ; nothing here claims employment checks, endorsement,
 * coverage, live activity or an outcome.
 */
export const GLOBAL_LANDING = {
  /**
   * LANDING-hero-referrer-presence, amended 23 Dec 2026: the owner approved the conversion claim in the
   * hero (raised by him at 07:34, "May be our hero should show Referral converts better", then approved
   * the sourced wording). The attribution is part of the claim, so it lives in h1Sr - the element that
   * completes the heading - and never in fine print a layout can drop. Source: Ashby Talent Trends,
   * referrals (https://www.ashbyhq.com/talent-trends-report/reports/referrals), employer-side data.
   */
  h1Lines: ["Referred applications reach an interview 40% of the time.", "Cold ones, 3%."],
  h1Sr: "Ashby, 38 million applications across 93,000 jobs, January 2021 to December 2024. Employer-side figures, not a promise for any one person.",
  /** The four wordmarks that rotate in the hero slot; symbols live in HeroLogoSlot. */
  wordmarks: ["stripe", "openai", "coinbase", "pinterest"],
  wordmarkLead: "Search open roles at these companies and ask; your request waits free until an employee joins.",
  /** Read out in the heading for a pasted link whose address names no employer (a job board). */
  slotUnknownCompany: "that company",
  /** LANDING-hero-referrer-presence (D-592): the slot's neutral text before the presence read answers, or when no wordmark has a verified referrer. */
  slotNeutralCompany: "the company you want to join",
  /**
   * LANDING-explain-above-field (owner, 2 Jan 2027, phonemsg-01MBAAK1E1KAM67JGV1RWW2AM5): "I had to read below the
   * search box to understand what skipwait actually does. Try putting 'Find a job and ask a verified employee for a
   * referral' above the field." His words, in his order: the sentence sits above the field, not in the heading.
   */
  barLead: "Find a job and ask a verified employee for a referral",
  /** One label for the field, regardless of its current destination. */
  barPlaceholder: "Job title or job link",
  barCommitLink: "Request a referral",
  seekerSubmit: "Search",
  barPasteLabel: "Paste from clipboard",
  barClearLabel: "Clear",
  barLinkReady: "Link ready",
  barLinkReadyFor: "Link ready: {company}",
  barCareersHint: "Looks like a careers page. One job's own link works better.",
  barNothingToPaste: "Nothing to paste yet.",
  barErrorEmpty: "Enter a job title or paste a job link.",
  barErrorIncomplete: "That link looks incomplete.",
  barErrorShortLink: "Short links hide the job. Paste the full link.",
  barErrorOwnSite: "Paste the job posting's link.",
  barErrorUnusable: "Can't use that link.",
  barErrorSearchTooLong: "Too long to search.",
  /** SEARCH-dual-bar-chips (D-477): the search field's presets (SEARCH_TRY_CHIPS); locale twins add their own. */
  tryLabel: "Try a search",
  tryChips: SEARCH_TRY_CHIPS.map(chip => chip.label),
  /** Header nav + menu (chrome). English bytes are the design's; locale twins translate them. */
  navHowItGoes: "How it goes",
  navFairRules: "Fair rules",
  navPricing: "Pricing",
  navPlans: "Plans",
  navGiveReferral: "Give a referral",
  menuLabel: "Menu",
  signIn: "Sign in",
  /** Cookie banner (chrome); the wording lives in ./cookieCopy so the banner does not pull this deck. */
  ...COOKIE_COPY_EN,
  /** Footer badges (chrome). */
  featuredOnLabel: "Featured on",
  madeWithCare: "Made with care, in beta.",
  referrerLink: "I can refer at my company",
  createAccountLink: "New here? Create a free account",
  /**
   * The same review, second half: "Beside 'Create a free account,' explain which step needs an account and what
   * I'll see after signing up." Searching is open to anyone; the account is the send (PROGRESSIVE_SIGNIN, D-030),
   * and /ask opens with the pasted link so this sentence describes the page the visitor actually lands on.
   */
  createAccountNote: "No account needed to search. You sign in to send: the request opens with your job link, you add your résumé and a short note, and you follow it from your account.",
  /** The globe's six cards are links (D-508 (3)): the list's name, and each card's ("Stripe jobs"). `{platform}` names a job board. */
  globeCompaniesLabel: "Companies",
  globeJobsAt: "{company} jobs",
  globeJobOn: "{platform} job",
  qualifier: ["Companies with a verified employee", "Referrer availability varies", "No employer endorsement."],
  pauseLabel: "Pause motion",
  resumeLabel: "Resume motion",
  reducedLabel: "Reduced motion",
  saveDataLabel: "Data saver: static",
  staticLabel: "Motion is static",
  storyH2: ["A real person.", "On the inside."],
  /** "How it goes" in three drawings (D-508 (4)): one short caption each, and the two words drawn in the third. */
  storySteps: ["Paste the link", "Say why you fit", "They decide"],
  storyAccept: "Accept",
  storyPass: "Pass",
  /**
   * The fair rules as five marks, each opening one line. Every line is a sentence the landing or the
   * FAQ already said before D-508; the money line is shared/moneyCopy.ts's own. None promises an outcome.
   */
  rulesLabel: "Fair rules",
  rules: [
    { id: "verified", label: "Verified employees", line: "Only employees who verified a company email at that employer can see your request." },
    { id: "private", label: "Private until accepted", line: "Your name and résumé stay private until an employee accepts." },
    { id: "unpaid", label: "Referrers aren't paid", line: REFERRER_MONEY_SENTENCE },
    { id: "wait", label: "Requests may wait", line: "If no verified employee at that company has joined yet, your request waits, and you can withdraw it any time." },
    { id: "noPromise", label: "Not guaranteed", line: "Employees choose whether to refer. A request is not a guaranteed referral." },
  ],
  /**
   * LANDING-after-you-ask (owner, 2 Jan 2027): three reviews in seven minutes asked the same three things the page
   * never answered - how a referrer is verified, how long it takes, and what happens after a request is sent - plus
   * which markets and roles are covered, what it costs, and where the privacy page is. Every sentence states what the
   * product does today; none promises a reply time, an outcome or a matching process, because there is none. The
   * verification line says what the check does not prove, which is the part a seeker cannot get anywhere else.
   * The cost line is the existing money copy, not a new sentence.
   */
  afterH2: "What happens after you ask.",
  afterSteps: [
    "Your request goes to verified employees at that company. Nobody else can open it.",
    "They read the role and your note. Your name and résumé stay hidden until one accepts.",
    "An employee accepts or passes. A pass leaves it open for the other verified employees there.",
    "An accept opens a private conversation, and they refer you through their company's own process.",
  ],
  afterWaiting: "If nobody at that company has verified yet, the request waits without spending anything, and it goes to one when they join. You can withdraw it any time.",
  /** Owner, 2 Jan 2027: "Explore before signing in" is not the same as telling someone here that they can look at
   * real openings without an account - the sentence that answers "I would not register before seeing value". */
  afterBrowse: "Look before you commit: company pages and their open roles are open to anyone, no account needed.",
  afterVerifyLabel: "How we verify a referrer",
  afterVerify: "A referrer signs in with a six-digit code sent to a work address at that company's domain; personal inboxes are refused. That proves the work address, not a job title, a team or seniority.",
  afterTimingLabel: "How long it takes",
  afterTiming: "There is no matching queue: you pick the company and the role. A request reaches a verified employee there when one exists, and not every company has one yet.",
  afterWhereLabel: "Where it works",
  afterWhere: "Roles come from the companies' own career systems, so coverage is uneven: a few companies have a verified employee today and most do not. A request at the rest waits, and it goes to one when they join.",
  afterCostLabel: "What it costs",
  afterCost: ASK_COST_SENTENCE,
  afterLinks: [
    { href: "/pricing", label: "Plans and pricing" },
    { href: "/privacy", label: "Privacy" },
    { href: "/suggest-company", label: "Suggest a company" },
  ],
} as const;

/** The landing h1's full accessible name: the two light lines plus the visually hidden continuation. */
export const GOAL_LANDING_H1 = `${GLOBAL_LANDING.h1Lines[0]} ${GLOBAL_LANDING.h1Lines[1]} ${GLOBAL_LANDING.h1Sr}`;

/**
 * The companies the landing may name (LANDING-hero-referrer-presence, D-592, widened 23 Dec 2026):
 * the hero's four rotating wordmarks plus the globe's six cards, as one public presence read. The
 * landing names only the ones the read answers `present` for; a company whose verified employee has
 * not joined yet is never drawn or linked, so the page cannot promise a referrer who is not there.
 */
export const LANDING_PRESENCE_COMPANIES = ["stripe", "openai", "coinbase", "pinterest", "mongodb", "ibm"] as const;

/** LANDING-hero-referrer-presence (D-592): the public read of which hero wordmarks have a verified referrer today. */
export const LANDING_WORDMARKS_PATH = "/api/landing/wordmarks";
export const landingWordmarkPresenceSchema = z.object({ slug: z.string().min(1), present: z.boolean() }).strict();
export const landingWordmarksResponseSchema = z.object({ wordmarks: z.array(landingWordmarkPresenceSchema) }).strict();
export type LandingWordmarksResponse = z.infer<typeof landingWordmarksResponseSchema>;

/**
 * I18N-es-pt-landing (wave A): the translatable landing surface as one value,
 * so a locale twin (shared/landingContentEs.ts, shared/landingContentPtBr.ts)
 * mirrors a single shape and the wave-B resolver (shared/landingLocales.ts)
 * falls back to this English singleton for any code without a registered twin,
 * never to a guess. LANDING_EN is assembled from the named exports above, so
 * English bytes are unchanged by construction; shared/landingContent.test.ts
 * pins the identity. LANDING_COMPANIES (names/slugs), MOBILE_LANDING_V2 and
 * HOW_IT_WORKS are data or config, not landing copy, and stay outside; the
 * /how-it-works page stays English in this wave.
 */
export type LandingLocaleCode = "en" | "es" | "pt-BR";

/** The LANDING-global-trust block as a structural type, so a locale twin's strings fit. */
/** One fair-rule mark on the black band: a short label, and the one line it opens. */
export type LandingRuleId = "verified" | "private" | "unpaid" | "wait" | "noPromise";
export type LandingRule = { id: LandingRuleId; label: string; line: string };

export type LandingGlobalContent = {
  h1Lines: readonly string[];
  h1Sr: string;
  wordmarks: readonly string[];
  /** I18N-landing-wordmark-lead: the line under the wordmarks. It is copy, not a constant, so every locale says it in its own words. */
  wordmarkLead: string;
  slotUnknownCompany: string;
  slotNeutralCompany: string;
  barLead: string;
  barPlaceholder: string;
  barCommitLink: string;
  seekerSubmit: string;
  barPasteLabel: string;
  barClearLabel: string;
  barLinkReady: string;
  barLinkReadyFor: string;
  barCareersHint: string;
  barNothingToPaste: string;
  barErrorEmpty: string;
  barErrorIncomplete: string;
  barErrorShortLink: string;
  barErrorOwnSite: string;
  barErrorUnusable: string;
  barErrorSearchTooLong: string;
  /** SEARCH-dual-bar-chips (D-477): the search field's `Try:` presets; locale twins add their own words. */
  tryLabel?: string;
  tryChips?: readonly string[];
  navHowItGoes: string;
  navFairRules: string;
  navPricing: string;
  navPlans: string;
  navGiveReferral: string;
  menuLabel: string;
  signIn: string;
  cookieStrong: string;
  cookieBody: string;
  cookieAcceptAll: string;
  cookieEssential: string;
  cookieEssentialOnly: string;
  cookieDismiss: string;
  cookiePrivacy: string;
  featuredOnLabel: string;
  madeWithCare: string;
  referrerLink: string;
  createAccountLink: string;
  createAccountNote: string;
  globeCompaniesLabel: string;
  globeJobsAt: string;
  globeJobOn: string;
  qualifier: readonly string[];
  pauseLabel: string;
  resumeLabel: string;
  reducedLabel: string;
  saveDataLabel: string;
  staticLabel: string;
  storyH2: readonly string[];
  storySteps: readonly string[];
  storyAccept: string;
  storyPass: string;
  rulesLabel: string;
  rules: readonly LandingRule[];
  /** LANDING-after-you-ask: the section under the story band that answers what happens after a request is sent. */
  afterH2: string;
  afterSteps: readonly string[];
  afterWaiting: string;
  afterBrowse: string;
  afterVerifyLabel: string;
  afterVerify: string;
  afterTimingLabel: string;
  afterTiming: string;
  afterWhereLabel: string;
  afterWhere: string;
  afterCostLabel: string;
  afterCost: string;
  afterLinks: readonly { href: string; label: string }[];
};

export type LandingContent = {
  title: string;
  summary: string;
  h1Lines: readonly [string, string];
  h1: string;
  heroLeadParts: readonly [string, string];
  heroLead: string;
  seekerSteps: readonly LandingStep[];
  employeeSteps: readonly LandingStep[];
  commitments: readonly LandingStep[];
  explore: readonly LandingLink[];
  employerLink: LandingLink;
  guides: readonly LandingLink[];
  faqHeading: string;
  /** The short kicker above the FAQ heading ("Questions"). */
  faqKicker: string;
  faq: readonly { question: string; answer: string }[];
  /** The landing's visible FAQ: the cost answer (D-063, full credit rule) lives on /pricing and the fair rules, so the home block keeps the short answers. */
  homeFaq: readonly { question: string; answer: string }[];
  quoteLead: string;
  quoteRest: string;
  quote: string;
  employeeH2: string;
  employeeLead: string;
  exploreNote: string;
  bandH2: string;
  bandLead: string;
  compareH2: string;
  compareRows: ReadonlyArray<readonly [label: string, mass: string, referral: string]>;
  compareColumn: string;
  figuresText: string;
  figuresHref: string;
  stepsH2: string;
  trustH2Parts: readonly [string, string];
  trustH2: string;
  fairH2: string;
  fairNoSale: string;
  fairEmployerProcess: string;
  footerBlurb: string;
  footerCols: Array<{ title: string; links: Array<[string, string]> }>;
  global: LandingGlobalContent;
  /** The request-level allowance copy the step/trust/fair builders weave in; a twin carries its own translation (moneyCopy stays English-only). */
  costCopy: { stepBody: string; waitBody: string; fairRule: string };
  goalH1: string;
  steps(costCopy: { stepBody: string }): Array<{ title: string; body: string }>;
  trust(costCopy: { waitBody: string }): Array<{ title: string; body: string; blue: boolean }>;
  fairRules(costCopy: { fairRule: string }): string[];
};

/** The English landing, assembled from the named exports above (identical bytes). */
export const LANDING_EN: LandingContent = {
  title: LANDING_TITLE,
  summary: LANDING_SUMMARY,
  h1Lines: LANDING_H1_LINES,
  h1: LANDING_H1,
  heroLeadParts: LANDING_HERO_LEAD_PARTS,
  heroLead: LANDING_HERO_LEAD,
  seekerSteps: LANDING_SEEKER_STEPS,
  employeeSteps: LANDING_EMPLOYEE_STEPS,
  commitments: LANDING_COMMITMENTS,
  explore: LANDING_EXPLORE,
  employerLink: LANDING_EMPLOYER_LINK,
  guides: LANDING_GUIDES,
  faqHeading: LANDING_FAQ_HEADING,
  faqKicker: "Questions",
  faq: LANDING_FAQ,
  homeFaq: LANDING_FAQ.filter(item => item.question !== "What does it cost?"),
  quoteLead: GOAL_LANDING_QUOTE_LEAD,
  quoteRest: GOAL_LANDING_QUOTE_REST,
  quote: GOAL_LANDING_QUOTE,
  employeeH2: GOAL_LANDING_EMPLOYEE_H2,
  employeeLead: GOAL_LANDING_EMPLOYEE_LEAD,
  exploreNote: GOAL_LANDING_EXPLORE_NOTE,
  bandH2: GOAL_LANDING_BAND_H2,
  bandLead: GOAL_LANDING_BAND_LEAD,
  compareH2: GOAL_LANDING_COMPARE_H2,
  compareRows: GOAL_LANDING_COMPARE_ROWS,
  compareColumn: GOAL_LANDING_COMPARE_COLUMN,
  figuresText: GOAL_LANDING_FIGURES_TEXT,
  figuresHref: GOAL_LANDING_FIGURES_HREF,
  stepsH2: GOAL_LANDING_STEPS_H2,
  trustH2Parts: GOAL_LANDING_TRUST_H2_PARTS,
  trustH2: GOAL_LANDING_TRUST_H2,
  fairH2: GOAL_LANDING_FAIR_H2,
  fairNoSale: GOAL_LANDING_FAIR_NO_SALE,
  fairEmployerProcess: GOAL_LANDING_FAIR_EMPLOYER_PROCESS,
  footerBlurb: GOAL_LANDING_FOOTER_BLURB,
  footerCols: GOAL_FOOTER_COLS,
  costCopy: LANDING_REFERRAL_COST,
  global: GLOBAL_LANDING,
  goalH1: GOAL_LANDING_H1,
  steps: goalLandingSteps,
  trust: goalLandingTrust,
  fairRules: goalLandingFairRules,
};
