// Every word a person reads, in one place. There are few on purpose: the
// owner asked for a visual page with next to no text, so a picture or a state
// change says a thing first and words only fill what is left.
//
// The voice is SkipWait's: calm, short, true today. Lines marked "product" are
// the live product's own words, kept as written there.

import type { Side } from "@/lib/sides";

export const copy = {
  brand: {
    name: "skipwait.me",
    beta: "BETA",
    homeLabel: "skipwait.me home",
  },

  nav: {
    howItGoes: "How it goes",
    fairRules: "Fair rules",
    giveReferral: "Give a referral",
    signIn: "Sign in",
    menu: "Menu",
    newTab: " (opens in a new tab)",
  },

  hero: {
    // The owner's approved heading: two lines, then the company in the slot under them.
    headingLines: ["Get referred by", "people who work at"], // product
    /** Read out where the slot shows a logo: with no link yet, and for a link whose company is unknown. */
    anyCompany: "the company you want to join", // product
    unknownCompany: "that company",
    referrerLink: "I can refer at my company", // product
  },

  bar: {
    modeLabel: "What you have",
    linkTab: "Job link",
    searchTab: "Search",
    linkPlaceholder: "Paste job link",
    searchPlaceholder: "Job title or company",
    commitLink: "Request a referral",
    commitSearch: "Search",
    pasteLabel: "Paste from clipboard",
    clearLabel: "Clear",
    /** The one line the Beta search carries, shown only while searching. */
    betaNote: "Beta: can be buggy. A job link always works.",
    linkReady: (company: string | null) => (company ? `Link ready: ${company}` : "Link ready"),
    careersHint: "Looks like a careers page. One job’s link works best.",
    searchInstead: "Search instead",
    nothingToPaste: "Nothing to paste yet.",
    errors: {
      empty: "Paste a job link first.",
      incomplete: "That link looks incomplete.",
      shortLink: "Short links hide the job. Paste the full link.",
      ownSite: "Paste the job posting’s link.",
      unusable: "Can’t use that link.",
      searchEmpty: "Type a job title or company.",
      searchTooLong: "Too long to search.",
    },
    opened: "Opened on skipwait.me.",
    openAgain: "Open again",
    blocked: "New tab blocked.",
    open: "Open request form",
    copyLink: "Copy link",
    copied: "Copied",
  },

  globe: {
    companies: "Companies",
    jobsAt: (company: string) => `Jobs at ${company}`,
    jobOn: (platform: string) => `${platform} job`,
    qualifier: ["Illustrative company logos", "Referrer availability varies", "No employer endorsement."], // product
    pause: "Pause motion", // product
    resume: "Resume motion", // product
  },

  story: {
    heading: ["A real person.", "On the inside."], // product
    steps: ["Paste the link", "Say why you fit", "They decide"],
    // The words drawn inside the third picture.
    accept: "Accept",
    pass: "Pass",
    rulesLabel: "Fair rules",
    rules: {
      verified: "Verified employees",
      private: "Private until accepted",
      unpaid: "Referrers aren’t paid",
      wait: "Requests may wait",
      noPromise: "No guarantee",
    },
    /** One line behind each mark, shown only when it is pressed. Each is a fact the product enforces today. */
    ruleLines: {
      verified: "Only work-email-verified employees of that company can see your request.",
      private: "Your name and resume stay private until the employee accepts.",
      unpaid: "Referrers are never paid, and no money moves between you and a referrer.",
      wait: "A request waits until a verified employee at that company picks it up.",
      noPromise: "The employee can always pass. A referral never guarantees an interview or a job.",
    },
  },

  // The referrer's door: what they see before anyone asks for a work email.
  // It never says an employer allows this. The employer's policy wins, and the
  // page says so first (the product's POSITIONING.md, sections 4.3 and 5).
  refer: {
    documentTitle: "Give a referral · skipwait.me",
    heading: ["Refer on merit.", "Your call."],
    policy: {
      question: "Does your company let you refer someone you haven’t worked with?",
      choices: { yes: "Yes", unsure: "Not sure", no: "No" },
      answers: {
        yes: "Good. You refer through your company’s own process.",
        unsure: "Check your referral policy first. It wins.",
        no: "Then pass. Your policy wins.",
      },
    },
    commit: "Continue with work email",
    emailNote: "A one-time code confirms your company. Your name and work email never appear to job seekers.", // product
    art: {
      label: "What reaches you",
      decision: "Your decision",
      closed: "Their name and resume open only if you accept.",
      accepted: "You refer through your company’s own form. SkipWait sends it nothing.",
      passed: "Passing is always fine.", // product
    },
    band: {
      heading: ["Merit.", "Not spray."],
      spray: "Mass messages",
      merit: "One role. One note. Your pick.",
    },
    factsLabel: "What SkipWait does",
    // The product's own five points (shared/employerRulesCopy.ts), word for word.
    facts: [
      { title: "Nobody pays you.", body: "SkipWait never pays for a referral, and a job seeker must never pay you or offer anything. If one does, report it." },
      { title: "You decide.", body: "You read the role and the candidate’s note first. Their name and resume open only if you accept. Passing is always fine." },
      { title: "You use your company’s process.", body: "Before you can accept, you confirm you will refer only through your company’s official process and accept nothing in return. SkipWait submits nothing to your employer." },
      { title: "You tell the truth about how you know them.", body: "You reviewed their resume and note on SkipWait. If your company’s form asks whether you know the candidate personally or have worked with them, answer honestly." },
      { title: "If your policy says no, pass.", body: "Some employers ask you to refer only people you know or have worked with. If that is your policy, do not accept. That is the product working as intended." },
    ],
  },

  // The fears section, under the black band on both pages. The fears and
  // their answers are in `fearSets` at the end of this file; these are the
  // few words around them.
  fears: {
    heading: ["We tell you which", "fears are true."],
    sidesLabel: "Whose fears",
    sides: { seeker: "I need a referral", referrer: "I can refer at my company" }, // the second is the product's
    answerLabel: (fear: string) => `The answer to “${fear}”`,
    limitsLabel: "What we can’t promise",
    policyAction: "Answer the policy question",
    // The few words drawn inside the pictures.
    art: { yourCall: "Your call", introduction: "An introduction.", promise: "A promise." },
  },

  footer: {
    madeWithCare: "Made with care, in beta.", // product
    links: {
      howItWorks: "How it works",
      pricing: "Pricing",
      help: "Help",
      terms: "Terms",
      privacy: "Privacy",
    },
  },

  search: {
    documentTitle: "Search jobs and companies (Beta) · skipwait.me",
    title: "Search jobs and companies",
    tryLabel: "Try a search",
    tries: ["Stripe", "OpenAI", "Product designer", "Software engineer"],
    loading: "Searching…",
    slow: "Still searching…",
    jobs: "Jobs",
    jobsAt: (company: string) => `Jobs at ${company}`,
    otherJobs: (query: string) => `Also mentions “${query}”`,
    companies: "Companies",
    seeJobs: "See jobs",
    requestShort: "Request",
    requestFor: (title: string, company: string) => `Request a referral for ${title} at ${company}`,
    postingFor: (title: string) => `${title}: open the posting`,
    referrersHere: "Referrers here", // product
    notListed: "Jobs not listed yet",
    openSite: "Open site",
    openSiteFor: (company: string) => `Open ${company}’s site`,
    resultsSummary: (jobs: number, companies: number) =>
      `Showing ${jobs} ${jobs === 1 ? "job" : "jobs"} and ${companies} ${companies === 1 ? "company" : "companies"}.`,
    empty: (query: string) => `Nothing found for “${query}”.`,
    useLink: "Paste a job link",
    error: "Search hit a problem on our side.", // product
    busy: "Too many searches at once.",
    offline: "You’re offline.",
    limited: "Search couldn’t check everything just now.",
    retry: "Try again",
    catalogUnavailable: "Job listings can’t be read right now.",
    discoveryLimited: "Company search was limited just now.",
  },

  notFound: {
    title: "This page isn’t here.",
    action: "Paste a job link",
  },
} as const;

// ---------------------------------------------------------------------------
// The fears, in each person's own words, and what is true about each one.
//
// The rule (the product's docs/TRUST.md): say the true part of a fear first,
// even when it costs a sign-up. Never call a real policy a myth, never say an
// employee is safe from their employer's rules, never name an employer, never
// promise an interview, a job, a speed or odds, never invent a number, a
// person or a quote. Money sentences are only ever the product's own.
// ---------------------------------------------------------------------------

/** How true a fear is. Shown as a dot and its words, never as a badge. */
export type FearTone = "done" | "pending" | "ink";

export type FearId =
  | "s-ignored"
  | "s-real"
  | "s-resume"
  | "s-public"
  | "s-promise"
  | "s-money"
  | "s-catch"
  | "r-fired"
  | "r-know"
  | "r-paid"
  | "r-gain"
  | "r-flood"
  | "r-seen"
  | "r-name";

export interface Fear {
  id: FearId;
  /** The fear, as the person would say it. */
  fear: string;
  verdict: { tone: FearTone; label: string };
  /** The answer in one line: the true part first. */
  line: string;
  /** Smaller, under the line: a limit we admit, or the product's exact words. */
  small?: readonly string[];
}

export interface FearSet {
  /** The fear that stops most people on this side: drawn first and larger, with its answer already said. */
  lead: Fear;
  fears: readonly Fear[];
  /** What nobody here can promise this person. Shown struck through. */
  limits: readonly string[];
}

export const fearSets: Record<Side, FearSet> = {
  seeker: {
    lead: {
      id: "s-ignored",
      fear: "I’ll pay and get ignored.",
      verdict: { tone: "pending", label: "Partly true" },
      line: "A request can wait, and an employee can pass. You see the cost before you send.",
      small: [
        // product (shared/moneyCopy.ts): each a whole sentence of its own there
        "A referral is used only when a verified employee can see your request.",
        "Once picked up, it stays charged, even if they pass.",
      ],
    },
    fears: [
      {
        id: "s-real",
        fear: "It’s a scam. Nobody real is there.",
        verdict: { tone: "done", label: "Not here" },
        line: "Only employees who verified a company email at that employer can see your request.", // product
        small: ["The limit: verification shows control of a company address. It does not prove current employment."],
      },
      {
        id: "s-resume",
        fear: "My resume will get passed around.",
        verdict: { tone: "done", label: "Not here" },
        line: "Your name and resume stay hidden until an employee accepts. Then they open for that employee.",
      },
      {
        id: "s-public",
        fear: "Everyone will see I’m looking.",
        verdict: { tone: "done", label: "Not here" },
        // product (the landing's own answer to "Is skipwait.me a public job board?")
        line: "A referral request is visible only to verified employees at the company behind the role link you paste, and your resume stays private.",
      },
      {
        id: "s-promise",
        fear: "Another site promising me a job.",
        verdict: { tone: "done", label: "Not here" },
        line: "A referral is an introduction, never a promise of an interview or a job.", // product
      },
      {
        id: "s-money",
        fear: "The insider will ask me for money.",
        verdict: { tone: "done", label: "Not here" },
        line: "Referrers are never paid and never ask you for money.", // product
        small: ["No money moves between you and a referrer. If one asks, report it."],
      },
      {
        id: "s-catch",
        fear: "What’s the catch?",
        verdict: { tone: "ink", label: "Fair question" },
        line: "You pay to send a verified, private request, never for a yes.",
        small: ["3 free referrals every month; extra referral requests use your balance."], // product
      },
    ],
    limits: ["A yes", "A fast answer", "An interview or a job", "That they still work there"],
  },

  referrer: {
    lead: {
      id: "r-fired",
      fear: "My company will fire me for referring a stranger.",
      verdict: { tone: "pending", label: "True at some companies" },
      line: "Some employers only allow referring people you know or have worked with. Many have no such rule. We don’t know yours, and it wins.",
      small: ["If your policy says no, pass. That is the product working as intended."],
    },
    fears: [
      {
        id: "r-know",
        fear: "Only refer people you know.",
        verdict: { tone: "pending", label: "A rule at some, a habit at the rest" },
        line: "Where it is a rule, pass. Where it is only a habit, good people stay in the pile because nobody inside has met them.",
        // product (shared/employerRulesCopy.ts), word for word
        small: ["If your company's form asks whether you know the candidate personally or have worked with them, answer honestly."],
      },
      {
        id: "r-paid",
        fear: "This is selling referrals.",
        verdict: { tone: "done", label: "Not here" },
        // product (shared/employerRulesCopy.ts), word for word
        line: "SkipWait never pays for a referral, and a job seeker must never pay you or offer anything. If one does, report it.",
        small: ["Once you pick a request up, the job seeker is charged the same whether you accept or pass."],
      },
      {
        // The one place an employer's own referral bonus is mentioned: behind a
        // question, in the product's own neutral words, never as a headline or
        // a reason to refer (the owner's ruling D-374).
        id: "r-gain",
        fear: "What’s in it for me?",
        verdict: { tone: "ink", label: "Nothing from us" },
        line: "No money moves to you from SkipWait or from a job seeker, ever.",
        // product (shared/moneyCopy.ts REFERRAL_BONUS_HONESTY), word for word
        small: ["Most companies pay their own referral bonus when a referral they make is hired. That programme is your employer's and they pay it - skipwait.me never pays referrers."],
      },
      {
        id: "r-flood",
        fear: "I’ll be flooded with strangers.",
        verdict: { tone: "done", label: "Not here" },
        line: "One request is one role, with a resume and a note. Only verified employees at your company see it, and you pick.",
        small: ["At most one email a day."], // the product's rule (D-060)
      },
      {
        id: "r-seen",
        fear: "My employer will see I’m on this.",
        verdict: { tone: "done", label: "Not from us" },
        // product (D-511), with "this address" said in full because no field is beside it here
        line: "What your employer sees: nothing from us. We send one code to your work email and never contact your employer.",
        small: ["Seekers never see your name or work email."], // product
      },
      {
        id: "r-name",
        fear: "What if they’re weak? It’s my name.",
        verdict: { tone: "pending", label: "True, so you decide" },
        // product (shared/employerRulesCopy.ts), word for word
        line: "You read the role and the candidate's note first. Their name and resume open only if you accept. Passing is always fine.",
      },
    ],
    limits: ["That your company allows it", "Your employer’s approval", "A strong candidate every time", "A reward"],
  },
};
