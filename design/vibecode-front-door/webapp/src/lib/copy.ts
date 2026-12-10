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
