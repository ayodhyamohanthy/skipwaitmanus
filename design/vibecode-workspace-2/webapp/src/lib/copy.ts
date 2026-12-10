// Every word a person reads, in one place. There are few on purpose: the
// owner asked for a visual page, so a picture or a pressed state says a thing
// first and a sentence only fills what is left.
//
// The rules these words follow are the product's own (docs/TRUST.md,
// docs/POSITIONING.md in the SkipWait repo):
//   - say the true part of a fear first, even when it costs a sign-up;
//   - never call a real policy a myth, never say an employee is safe from
//     their employer's rules, never name an employer;
//   - never promise an interview, a job, a speed or odds;
//   - never invent a number, a person or a quote.
//
// Lines marked "product" are the live product's own words, kept as written.
// Money sentences are only ever the product's (shared/moneyCopy.ts).

import type { Side } from "@/lib/sides";

/** How true a fear is. Shown as a dot and its words, never as a badge. */
export type VerdictTone = "done" | "pending" | "ink";

export type FearId =
  | "s-real"
  | "s-resume"
  | "s-ignored"
  | "s-promise"
  | "s-boss"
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
  /** The fear, in the person's own words. */
  fear: string;
  verdict: { tone: VerdictTone; label: string };
  /** The answer: the true part first. */
  lines: readonly string[];
  /** A smaller line under the answer: a limit we admit, or the product's exact money words. */
  small?: readonly string[];
  /** A way to act on the answer, further up the page. */
  action?: { label: string; href: string };
}

export interface Rule {
  id: string;
  title: string;
  line: string;
}

export interface Limit {
  /** The thing nobody here can promise, shown struck through. */
  word: string;
  line: string;
}

export interface SideCopy {
  documentTitle: string;
  heading: string;
  support: string;
  fears: readonly Fear[];
  /** The link to the other side's fears. */
  otherFears: string;
  band: { quote?: string; heading: string; body: string };
  rules: readonly Rule[];
  limits: readonly Limit[];
  closing: string;
}

const seeker: SideCopy = {
  documentTitle: "Get referred by a verified employee · skipwait.me", // product
  heading: "Get referred by people who work there.",
  support: "One private request. Only verified employees at that company see it, and your name and resume stay hidden until one accepts.",
  fears: [
    {
      id: "s-real",
      fear: "It’s a scam. Nobody real is there.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["Only employees who verified a company email at that employer can see your request."], // product
      small: ["The limit: verification shows control of a company address. It does not prove current employment."],
    },
    {
      id: "s-resume",
      fear: "My resume will get passed around.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["Your name and resume stay hidden until an employee accepts. Then they open for that employee."],
    },
    {
      id: "s-ignored",
      fear: "I’ll pay and get ignored.",
      verdict: { tone: "pending", label: "Partly true" },
      lines: ["A request can wait, and an employee can pass. So you are told what each one costs before you send."],
      small: [
        // product (shared/moneyCopy.ts), word for word
        "A referral is used only when a verified employee can see your request. The charge is refunded if you withdraw before pickup, only if its original balance or allowance has not expired, ended or been revoked and has room for the refund.",
        "Once picked up, it stays charged, even if they pass.",
      ],
    },
    {
      id: "s-promise",
      fear: "Another site promising me a job.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["A referral is an introduction, never a promise of an interview or a job."], // product
    },
    {
      id: "s-boss",
      fear: "My boss will find out I’m looking.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["This is not a public feed. Your request goes only to verified employees at the company you chose, and they see no name until one accepts."],
    },
    {
      id: "s-catch",
      fear: "What’s the catch?",
      verdict: { tone: "ink", label: "Fair question" },
      lines: ["You pay to send a verified, private request, never for a yes. The employee is never paid."],
      small: [
        // product (shared/moneyCopy.ts), word for word
        "3 free referrals every month; extra referral requests use your balance.",
        "Referrers are never paid and never ask you for money.",
      ],
    },
  ],
  otherFears: "What employees fear",
  band: {
    heading: "Past the pile, into a conversation.", // product
    body: "A verified employee inside the company chooses your request and opens a private conversation.", // product
  },
  rules: [
    { id: "verified", title: "Verified employees", line: "Only work-email-verified employees of that company can see your request." },
    { id: "private", title: "Private until accepted", line: "Your name and resume stay private until the employee accepts." },
    { id: "unpaid", title: "Referrers aren’t paid", line: "Referrers are never paid, and no money moves between you and a referrer." },
    { id: "wait", title: "Requests may wait", line: "A request waits until a verified employee at that company picks it up." },
    { id: "noPromise", title: "No guarantee", line: "The employee can always pass. A referral never guarantees an interview or a job." },
  ],
  limits: [
    { word: "A yes", line: "The employee decides, and can always pass." },
    { word: "A fast answer", line: "A request waits until a verified employee at that company picks it up." },
    { word: "An interview or a job", line: "A referral is an introduction, never a promise." },
    { word: "That they still work there", line: "Verification shows control of a company address. It does not prove current employment." },
  ],
  closing: "Explore before signing in.", // product
};

const referrer: SideCopy = {
  documentTitle: "Give a referral · skipwait.me",
  heading: "Refer on merit. Your call.",
  support: "You have never met them. Read the role and their note first. Nobody pays you, and passing is always fine.",
  fears: [
    {
      id: "r-fired",
      fear: "My company could fire me for this.",
      verdict: { tone: "pending", label: "True at some companies" },
      // product (shared/employerRulesCopy.ts), word for word
      lines: ["Some employers ask you to refer only people you know or have worked with. If that is your policy, do not accept. That is the product working as intended."],
      small: ["We don’t know your company’s policy. It wins."],
      action: { label: "Answer the policy question", href: "#next-step" },
    },
    {
      id: "r-know",
      fear: "I can only refer people I know.",
      verdict: { tone: "pending", label: "Depends on your company" },
      lines: ["A rule at some companies, a habit at the rest. Either way you say honestly how you know them: you reviewed their resume and note on SkipWait."],
    },
    {
      id: "r-paid",
      fear: "This is selling referrals.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["Nobody can buy your yes. Once you pick a request up, the job seeker is charged the same whether you accept or pass."],
      // product (shared/employerRulesCopy.ts), word for word
      small: ["SkipWait never pays for a referral, and a job seeker must never pay you or offer anything. If one does, report it."],
    },
    {
      // The one place an employer's own referral bonus is mentioned: as the
      // answer to a question, in the product's own neutral words, never as a
      // headline or a reason to refer (D-374).
      id: "r-gain",
      fear: "What’s in it for me?",
      verdict: { tone: "ink", label: "Nothing from us" },
      lines: ["No money moves to you from SkipWait or from a job seeker, ever."],
      // product (shared/moneyCopy.ts REFERRAL_BONUS_HONESTY), word for word
      small: ["Most companies pay their own referral bonus when a referral they make is hired. That programme is your employer's and they pay it - skipwait.me never pays referrers."],
    },
    {
      id: "r-flood",
      fear: "I’ll be flooded with strangers.",
      verdict: { tone: "done", label: "Not here" },
      lines: ["One request is one role, with a resume and a note. Only verified employees at your company see it, and you pick."],
      small: ["At most one email a day."], // product rule (D-060)
    },
    {
      id: "r-seen",
      fear: "My employer will see I’m on this.",
      verdict: { tone: "done", label: "Not from us" },
      // product (D-511), word for word
      lines: ["What your employer sees: nothing from us. We send one code to this address and never contact your employer."],
      small: ["Seekers never see your name or work email."],
    },
    {
      id: "r-name",
      fear: "What if they turn out weak? It’s my name.",
      verdict: { tone: "pending", label: "True, so you decide" },
      // product (shared/employerRulesCopy.ts), word for word
      lines: ["You read the role and the candidate's note first. Their name and resume open only if you accept. Passing is always fine."],
      small: ["Refer only people you believe in. A referral is an introduction, never a promise."],
    },
  ],
  otherFears: "What job seekers fear",
  band: {
    quote: "“Only refer people you know.”",
    heading: "A rule at some companies. A habit at the rest.",
    body: "Where it is a rule, pass. Where it is a habit, good people stay in the pile because nobody inside has met them.",
  },
  // The product's own five points (shared/employerRulesCopy.ts), word for word.
  rules: [
    { id: "unpaid", title: "Nobody pays you.", line: "SkipWait never pays for a referral, and a job seeker must never pay you or offer anything. If one does, report it." },
    { id: "decide", title: "You decide.", line: "You read the role and the candidate's note first. Their name and resume open only if you accept. Passing is always fine." },
    { id: "process", title: "You use your company’s process.", line: "Before you can accept, you confirm you will refer only through your company's official process and accept nothing in return. SkipWait submits nothing to your employer." },
    { id: "truth", title: "You tell the truth about how you know them.", line: "You reviewed their resume and note on SkipWait. If your company's form asks whether you know the candidate personally or have worked with them, answer honestly." },
    { id: "pass", title: "If your policy says no, pass.", line: "Some employers ask you to refer only people you know or have worked with. If that is your policy, do not accept. That is the product working as intended." },
  ],
  limits: [
    { word: "That your company allows it", line: "We don’t know your company’s policy. It wins, and if it says no, pass." },
    // product (shared/employerRulesCopy.ts), word for word
    { word: "Your employer’s approval", line: "Work-email verification shows you control an address at your company. It is not your employer's endorsement of SkipWait, and we never say it is." },
    { word: "A strong candidate every time", line: "You read the role, the resume and the note. The judgment is yours." },
    { word: "A reward", line: "SkipWait never pays for a referral. Nobody here pays you." },
  ],
  closing: "Look around first. Nothing on this page asks for your email.",
};

export const copy = {
  brand: {
    name: "skipwait.me",
    homeLabel: "skipwait.me home",
  },

  nav: {
    label: "On this page",
    fears: "Your fears",
    rules: "Fair rules", // product
    giveReferral: "Give a referral", // product
    getReferred: "Get referred",
    signIn: "Sign in",
    newTab: " (opens in a new tab)",
  },

  sides: {
    label: "Who you are",
    seeker: "I need a referral",
    referrer: "I can refer at my company", // product
  },

  step: {
    label: "Your next step", // product (the goal UI's one next step)
    back: "Back to your next step",
  },

  // The job seeker's next step: the owner's link-first front door. It hands the
  // link to the live request form and sends nothing itself.
  bar: {
    label: "Job link",
    placeholder: "Paste job link", // product
    commit: "Request a referral", // product
    note: "Opens the request form on skipwait.me. You see the cost before you send.",
    errors: {
      empty: "Paste a job link first.",
      incomplete: "That link looks incomplete.",
    },
    opened: "Opened on skipwait.me.",
    openAgain: "Open again",
    blocked: "New tab blocked.",
    open: "Open request form",
  },

  // The employee's next step: the question their fear turns on, asked before
  // any work email. "No" is told to pass and is not offered the way in.
  policy: {
    question: "Does your company let you refer someone you haven’t worked with?",
    choices: { yes: "Yes", unsure: "Not sure", no: "No" },
    before: "A no is a fine answer.",
    answers: {
      yes: "Good. You refer through your company’s own process.",
      unsure: "Check your referral policy first. It wins.",
      no: "Then pass. Your policy wins.",
    },
    noExtra: "That is the product working as intended.", // product
    commit: "Continue with work email",
    // product (D-511), word for word
    employerSees: "What your employer sees: nothing from us. We send one code to this address and never contact your employer.",
    seekersSee: "Seekers never see your name or work email.",
  },

  // The picture at the top: one request, seen from both sides.
  stage: {
    label: "One request, seen from both sides",
    you: "You",
    seeker: "A job seeker",
    employee: "An employee there",
    name: "Name",
    resume: "Resume",
    hidden: "Hidden",
    locked: "Locked",
    shown: "Shown",
    open: "Open",
    verified: "Verified",
    verifiedWhat: "work email",
    neverShown: "Never shown to job seekers",
    request: "Referral request",
    role: "Product designer",
    roleAt: { seeker: "at the company you chose", referrer: "at your company" },
    note: { seeker: "Your note", referrer: "Their note" },
    status: { waiting: "Waiting", accepted: "Accepted", passed: "Passed" },
    accept: "Accept",
    pass: "Pass",
    reset: "Start over",
    decision: "Your decision",
    when: "What an employee sees",
    before: "Before a yes",
    after: "After a yes",
    captions: {
      referrer: {
        waiting: "Their name and resume open only if you accept.",
        accepted: "You refer through your company’s own form. SkipWait sends it nothing.",
        passed: "Passing is always fine.", // product
      },
      seeker: {
        waiting: "Before a yes, an employee sees the role and your note. Your name and resume stay hidden.",
        accepted: "After a yes, the employee who accepted sees your name and resume.",
      },
    },
  },

  fears: {
    heading: "We tell you which fears are true.",
    hint: "Press a fear.",
    listLabel: "Fears",
  },

  // The words drawn inside the pictures.
  art: {
    verify: { email: "Work email", code: "One-time code", verified: "Verified" },
    resume: { title: "Your resume", opens: "Opens for the employee who accepts" },
    charge: {
      waiting: "Waiting",
      waitingCost: "Nothing used",
      seen: "A verified employee can see it",
      seenCost: "Charged once",
      answered: "Accepted or passed",
      answeredCost: "Same charge either way",
      withdraw: "Withdraw before pickup: refunded",
    },
    promise: { yes: "An introduction.", no: "A promise." },
    same: { who: "The job seeker’s charge", charge: "The same either way" },
    rings: {
      everyone: "Everyone else",
      everyoneSees: "Sees nothing",
      company: "Verified employees at that company",
      companySees: "The role and your note",
      one: "The one who accepts",
      oneSees: "Your name and resume",
    },
    money: {
      seeker: "Job seeker",
      skipwait: "skipwait.me",
      employee: "Employee",
      pays: "Pays for the request",
      never: "Never",
      programme: "Its own referral programme, if it has one",
    },
    policyPages: {
      rule: "Refer only people you know",
      ruleVerdict: "Says this: pass",
      noRule: "No such rule: your call",
    },
    form: {
      title: "Your company’s referral form",
      candidate: "Candidate",
      question: "How do you know this candidate?",
      answer: "I reviewed their resume and note on SkipWait.",
    },
    spray: { spray: "Mass messages", one: "One role. One note. Your pick." },
    email: {
      field: "Work email",
      inbox: "Your inbox",
      code: "One code",
      employer: "Your employer",
      nothing: "Nothing from us",
    },
    read: { role: "Read the role", note: "Read their note", decide: "Then decide", locked: "Opens only if you accept" },
    pile: { pile: "The pile", one: "One request, read by a person" },
  },

  rules: {
    heading: "What never changes", // product
  },

  limits: {
    heading: "What we can’t promise",
  },

  footer: {
    madeWithCare: "Made with care, in beta.", // product
    qualifier: "No employer endorsement.", // product
    links: {
      howItWorks: "How it works",
      pricing: "Pricing",
      help: "Help",
      terms: "Terms",
      privacy: "Privacy",
      refunds: "Refunds",
    },
  },

  notFound: {
    title: "This page isn’t here.",
    action: "Go to the start",
  },
} as const;

export const sideCopy: Record<Side, SideCopy> = { seeker, referrer };
