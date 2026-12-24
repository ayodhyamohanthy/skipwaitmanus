// Every word a person reads, in one place. There are few on purpose: the
// owner asked for a visual page with next to no text, so a picture or a state
// change says a thing first and words only fill what is left.
//
// The voice is SkipWait's: calm, short, true today. Lines marked "product" are
// the live product's own words, kept as written there.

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
