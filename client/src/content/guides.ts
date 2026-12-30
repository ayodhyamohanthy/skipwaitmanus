/**
 * Editorial content for the three public guide pages.
 *
 * These exist to answer questions a job seeker actually asks before they sign up
 * for anything: what the category is, how to compare services in it, and what
 * the employee on the inside is really doing. They follow four rules.
 *
 * 1. No competitor is named. A comparison page that lists other products has to
 *    be correct about them, and nothing here can verify what another service
 *    does with your resume.
 * 2. No number, price, or outcome appears unless this repository produces it.
 * 3. Where skipwait.me is mentioned, it is described the way the product is
 *    built, not the way it would market itself.
 * 4. Would this sentence be false if every other service in the category did the
 *    opposite? If yes, it is not ours to write.
 *
 * Type, registry, and lookup live here; @client/src/pages/GuidePage renders
 * them. Titles, descriptions, and canonical URLs stay in @shared/publicRoutes.
 */

import {
  EMPLOYER_RULES_LEAD,
  EMPLOYER_RULES_POINTS,
  EMPLOYER_RULES_QUESTION,
  EMPLOYER_RULES_VERIFICATION_NOTE,
} from "@shared/employerRulesCopy";

import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "@shared/planFamily";
import { ASK_NO_EXPIRY_ENABLED } from "@shared/askNoExpiry";

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition every free-allowance claim carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : "";

export type GuideSection = {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  /** Rendered as a list under the paragraphs. */
  readonly points?: readonly string[];
};

export type Guide = {
  /** Canonical path. Must match an entry in @shared/publicRoutes. */
  readonly route: string;
  /** One line, used wherever another page points here. */
  readonly summary: string;
  /** One or two sentences under the H1. The page's opening claim. */
  readonly intro: string;
  /**
   * One policy-first link, printed in plain HTML under the intro (REFER-door,
   * D-511). Only the two employee guides carry it: "does this fit my employer's
   * rules" belongs where an employee is deciding, and raising it on a seeker
   * page costs trust (docs/POSITIONING.md 4).
   */
  readonly callout?: { readonly href: string; readonly label: string; readonly body: string };
  readonly sections: readonly GuideSection[];
  /** Printed as visible questions *and* marked up as FAQPage. */
  readonly faq: readonly { readonly question: string; readonly answer: string }[];
};

const JOB_REFERRAL_PLATFORMS: Guide = {
  route: "/job-referral-platforms",
  summary: "What the category is, the three models behind it, and what a referral actually changes.",
  intro:
    "A job referral website connects you with an employee at the company you want to join, so a person reads your request instead of software screening an application first. These sites differ on three things that matter: whether the employee is verified, whether you stay private, and what happens to what you paid if nobody answers. skipwait.me is built around those three.",
  sections: [
    {
      heading: "How to compare job referral websites",
      paragraphs: ["Four checks, and how skipwait.me handles each."],
      points: [
        "Are the employees verified? You want to reach someone who really works there. On skipwait.me every referrer proves their company email before they can see a request.",
        "Is the first referral request private? You may be employed and searching quietly. On skipwait.me your name stays hidden until a referrer accepts.",
        "Can anyone buy a referral? Paid yes-answers are worth little. On skipwait.me referrers are never paid, and a verified employee can always pass.",
        "What happens if nobody picks it up? You should not pay for silence. On skipwait.me a referral is used only when a verified employee can see your request, and a request nobody has picked up can be withdrawn.",
        `What does it cost? Know before you send. On skipwait.me the cost is shown before you send, and you get 3 free referrals every month${VERIFIED_CARD}. See the pricing page.`,
      ],
    },
    {
      heading: "Referral versus applying on job boards",
      paragraphs: [
        "Mass applying puts one more application in a pile that software screens before any person reads it. A referral puts one request in front of a verified employee. Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: a 2019 Jobvite article, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
        "A referral is an introduction, never a promise of an interview or a job.",
      ],
    },
    {
      heading: "How to get a job referral when you don't know anyone",
      paragraphs: [],
      points: [
        "Pick the company and the role.",
        "Send one thoughtful request with your resume and a short note.",
        "A verified employee decides whether to help. If they accept, the conversation opens privately.",
      ],
    },
    {
      heading: "For employees who want to refer",
      paragraphs: [
        "Referring is free and referrers are never paid. Before accepting, a referrer confirms they will refer only through their company's official process and accept nothing in return.",
      ],
    },
    {
      heading: "The short definition",
      paragraphs: [
        "A job board shows you openings and takes your application. A referral platform does something different: it finds the people who already work at the company you want and gives one of them a way to vouch for you, privately, with your full application attached.",
        "The distinction matters because the two products fail differently. A job board fails when nobody reads your application. A referral platform fails when the person who would have vouched for you never worked there in the first place.",
      ],
    },
    {
      heading: "Three models you will run into",
      paragraphs: [
        "There are three ways a referral service can work. The three models look similar from the outside and differ on the single question that matters most: who sees your application, and when.",
      ],
      points: [
        "Direct submission. You apply normally, and the platform adds your name to a referral list inside the company. In this model the employer sees your identity at submission. This is fast and blunt: it works when the employee is genuinely willing to be associated with you, and it does nothing when they are not.",
        "Employee-mediated review. The employer does not see your application at all until an employee at that company chooses to forward it. Your identity is withheld unless they accept. This is the model that matters when you are not comfortable being one more name in an inbox, and it is the model where the platform's verification quality determines whether the whole thing works.",
        "Private talent pools. An employer hires from a pool of candidates who opted in, sometimes after a paid assessment. There is no referral from a specific person, so you are competing on a profile rather than on someone's judgement. This is a hiring pipeline rather than an introduction.",
      ],
    },
    {
      heading: "What every model needs in order to work",
      paragraphs: [
        "Strip away the features and three things have to be present. A service that is missing any of them is a listing site with a marketing budget.",
      ],
      points: [
        "A reviewer who provably works at the employer. Not claims a stranger made, not a profile picture, not a job title. Something tied to the company's email domain.",
        "A complete application. The employee needs the role, your resume, and enough context to judge fit. A name and a link is not a referral; it is an interruption.",
        "A human decision. Somebody has to choose to help. Any model that removes the choice and calls it a match has removed the only part that was valuable.",
      ],
    },
    {
      heading: "Ways a referral service can charge",
      paragraphs: [
        "A service can charge in one of four shapes, and you can tell which one you are in from where the charge happens rather than how much it is. If you are weighing a paid service, read [what a refund rule should say](/referral-refund-rules) first.",
      ],
      points: [
        "Free allowance for seekers, with a cap. A fixed number of referral requests each month, and no charge at all for the employee reviewing one.",
        "A per-request charge. A referral request is used only when a verified employee can see it. It comes back if you withdraw before anyone picks it up or the request expires unclaimed, and stays used once someone has picked it up, even if they pass. If a service keeps the charge when nobody ever picks up your request, that is the single most important thing to notice.",
        "Subscription for recurring volume. A monthly fee that includes a set number of referral requests, for people applying to many roles a month.",
        "Employer sponsorship. Companies pay to promote roles into seeker feeds. This costs a job seeker nothing, which is why it is the healthiest of the four from the seeker's side.",
      ],
    },
    {
      heading: "What a referral can and cannot do",
      paragraphs: [
        "A referral changes one thing: your application reaches a person who reads it, and that person has a reason to read it carefully. It does not change the job requirements, it does not shorten a process the employer runs on a schedule, and it does not create a role that is not budgeted.",
        "Treat any service that promises an interview as selling something it cannot deliver. The strongest available claim is that a referral materially improves the odds that a human reads your application, and that a careful, relevant application from someone who already knows the company beats a mass application with no introduction.",
      ],
    },
    {
      heading: "Questions worth asking before you sign up for anything",
      paragraphs: [
        "If a service cannot answer these clearly and in public, that is the answer.",
      ],
      points: [
        "Who reviews my request, and how do you know they work there?",
        "Exactly what does the reviewer see, and what do they not see?",
        "Does my employer find out I applied?",
        "When am I charged, and what happens to the money if nobody accepts?",
        "Can I withdraw a request nobody has claimed, and delete my resume?",
        "Who operates this, and where are they based?",
      ],
    },
  ],
  faq: [
    { question: "What is a job referral platform?", answer: "It is a service that connects a job seeker to an employee at the employer they are applying to, so that employee can pass the application on privately with their name on it." },
    { question: "Is a job referral platform the same as a job board?", answer: "No. A job board lists openings and takes your application. A referral platform routes that application to a specific person who already works at the company and lets them decide whether to pass it on." },
    { question: "Does a referral guarantee an interview?", answer: "No. The employee chooses whether to help, and the employer still runs its own process. A referral improves the chance that a human actually reads your application; it does not bypass the employer's requirements." },
    { question: "What does a job referral platform cost a job seeker?", answer: "Check two things: whether a free monthly allowance is offered, and whether a charge happens when you send the request or only once an employee picks it up. The second detail decides whether silence costs you anything." },
    { question: "How does skipwait.me verify employees?", answer: "Every referrer proves their company email before they can see a single request." },
    { question: "Does skipwait.me pay employees for referrals?", answer: "No. Referring is always free and referrers are never paid. Nobody can buy a referral, and a verified employee can always pass." },
    { question: "How do I get a job referral if I don't know anyone at the company?", answer: "Send a request on skipwait.me: pick the company and role, add your resume and a short note, and a verified employee decides whether to help. A referral is an introduction, never a promise of an interview or a job." },
    { question: "What does skipwait.me cost?", answer: `You get 3 free referrals every month${VERIFIED_CARD}. The cost of a request is shown before you send it, and prices are listed on the pricing page.` },
  ],
};

const CHOOSING_A_JOB_REFERRAL_PLATFORM: Guide = {
  route: "/choosing-a-job-referral-platform",
  summary: "Four checks, five red flags, and a shortlist template to fill in for each service.",
  intro:
    "The differences between these services are not usually in the pricing page. They are in four things you can check yourself in about ten minutes, without sending anyone your resume.",
  sections: [
    {
      heading: "Check 1: is the reviewer provably at the company?",
      paragraphs: [
        "This is the check that decides whether the product works at all. If the people reviewing your request are not tied to the employer's domain, then nobody is vouching for you and you have paid for a job board with extra steps.",
        "Three common approaches, in descending order of what they actually prove: a one-time code sent to a company email address, which ties a person to a domain; a LinkedIn connection, which proves a person once held a job somewhere and can be faked or stale; a self-declared employer and job title, which proves only that someone typed it.",
      ],
    },
    {
      heading: "Check 2: what is visible, and to whom?",
      paragraphs: [
        "The same product can either show your employer that you applied the moment you send it, or show them nothing until a reviewer accepts. Find out which one you are signing up for before you upload a resume.",
        "Three things to establish. Does your employer see your name and resume at submission, or only if a reviewer accepts? Does the reviewer see your email address and phone number, or only the work you have attached? And can other employees at that company browse requests meant for one specific team?",
      ],
    },
    {
      heading: "Check 3: when does money actually move?",
      paragraphs: [
        "Most of these services do not charge the same way, and the difference is entirely about timing.",
        "A charge reserved on submission and charged only once an employee picks your request up behaves very differently from one charged on submission. If nobody ever picks up your requests, the second model has taken your money and given you nothing in return. Find out which one you are in, then check the refund window in writing, and check whether unused referral requests expire. The five questions that settle it before you pay are on [referral refund rules](/referral-refund-rules).",
      ],
    },
    {
      heading: "Check 4: can you take it back?",
      paragraphs: [
        "Before you upload a resume, find out what happens to it. Can you withdraw a request that nobody has claimed yet? Can you delete the document after sending it? Can you get a copy of what the service holds about you?",
        "A service that cannot delete your resume on request is telling you something about how it treats it after you leave.",
      ],
    },
    {
      heading: "Red flags",
      paragraphs: [
        "These are the patterns that show up in services that are not really doing the thing they describe.",
      ],
      points: [
        "A guaranteed interview, or a stated success rate for an individual application. Nobody can promise either.",
        "“Our employee will submit your application for you” with no company domain named anywhere.",
        "A price that is hard to find until you are already inside a checkout.",
        "No operator, no address, and no named person behind the company page.",
        "A model where your employer is told you applied, sold as a privacy feature.",
      ],
    },
    {
      heading: "A shortlist you can fill in",
      paragraphs: [
        "Write these five answers down for every service you are considering, side by side. The service with the clearest answers is almost always the one to try first, regardless of what it charges.",
      ],
      points: [
        "How is a reviewer tied to the employer?",
        "Does my employer see my application before someone accepts it?",
        "What exactly does a reviewer see?",
        "When is a referral request charged, and what is the refund window?",
        "Can I withdraw an unclaimed request and delete my resume?",
      ],
    },
  ],
  faq: [
    { question: "What should I check before signing up for a job referral platform?", answer: "Four things: how a reviewer is tied to the employer, whether the employer sees your application before someone accepts it, when a referral request is actually charged and what the refund window is, and whether you can withdraw an unclaimed request and delete your resume." },
    { question: "How do I tell if a referral service actually has employees at the company?", answer: "Look for verification tied to the employer's email domain, such as a one-time code sent to a work address. A LinkedIn connection or a self-declared job title does not prove the person currently works there." },
    { question: "Is it normal for a referral service to charge per request?", answer: "Yes. The detail that matters is timing: a referral request that costs nothing until a verified employee can see your request, comes back if you withdraw before pickup, and is charged only once an employee picks it up is a different product from one charged at submission. Check the refund window before you start sending requests." },
  ],
};

const HOW_EMPLOYEES_REFER_CANDIDATES: Guide = {
  route: "/how-employees-refer-candidates",
  summary: "What the reviewer reads, how they decide, and what the employer and candidate end up with.",
  intro:
    "The employee side is the part most of these platforms never explain. Here is what happens between a person deciding to help and the candidate hearing anything back.",
  callout: {
    href: "/refer",
    label: "Check your employer's policy first",
    body: "Some employers ask you to refer only people you know or have worked with. Before you sign in, see what reaches you and the rules the product runs by.",
  },
  sections: [
    {
      heading: "Why an employee does this at all",
      paragraphs: [
        "Nobody refers a stranger out of duty. The motivations are ordinary and worth knowing, because the quality of the referral tracks the motivation almost exactly.",
      ],
      points: [
        "They have seen the work. The most reliable referrers are people who reviewed your resume, worked with you, or read something you wrote and could judge it themselves.",
        "They want to help a specific person. A colleague, a former mentee, someone whose interview they sat in on. This is the strongest reason and the hardest to buy.",
        "Someone is hiring on their team and they want good people in it. This is the most common reason in practice, and it is fine: a hiring manager still reviews the application and can still decline.",
        "It carries a small reward or is simply visible to be seen as helpful. This is the weakest reason, and it is the reason most referral incentives exist to address.",
      ],
    },
    {
      heading: "What the employee actually reads",
      paragraphs: [
        "Usually three things: the role, the resume, and a short note from you. That is it. Nobody is reading a cover letter, and nobody is going to reconstruct your career for you.",
        "This is worth internalising, because it changes what is worth writing. The note that works is short and specific about why you are applying for this role at this company. The note that gets ignored is a paragraph of adjectives with no claim in it. If you can say in two sentences what you have actually done and why it is relevant here, that is the whole job.",
      ],
    },
    {
      heading: "The decision itself",
      paragraphs: [
        "The reviewer has three options, and in practice they take all three over time: accept and pass your application on, ask you one question, or pass.",
        "A pass is not a judgement about your worth and is usually not about your resume. Most passes are about timing, band, location, or the fact that the team is not hiring that role this quarter. It is also the outcome that makes these systems honest: because passing is free and normal, the acceptances mean something.",
      ],
    },
    {
      heading: EMPLOYER_RULES_QUESTION,
      paragraphs: [
        EMPLOYER_RULES_LEAD,
        EMPLOYER_RULES_VERIFICATION_NOTE,
      ],
      points: EMPLOYER_RULES_POINTS.map(point => `${point.title} ${point.body}`),
    },
    {
      heading: "What the employer sees",
      paragraphs: [
        "This varies by service and it is the detail to check before you apply. In some models the employer sees your name and resume the moment you submit. In others it sees nothing at all until an employee forwards it, and in others it sees an anonymised profile with the role attached.",
        "Employee-mediated review is the most private of the three and also the slowest, because a referral only moves when a person acts. If a role is urgent, the slower path is the wrong path, and no service will tell you that.",
      ],
    },
    {
      heading: "What comes back to the candidate",
      paragraphs: [
        "Usually an accept or a pass, and then the employer's own process, at the employer's pace. Acceptance is not an interview. It means someone put your name in front of a hiring manager, which is more than most applications achieve and less than a job offer.",
        "Silence is normal and usually structural: requests expire, teams stop hiring mid-quarter, and people forget. If the status does not change for a long time, treat it as a decline rather than a rejection of you as a person.",
      ],
    },
    {
      heading: "If you are the employee thinking about it",
      paragraphs: [
        "The time cost is a few minutes of reading and one message, not an ongoing duty. You are agreeing to pass a name along, not to advocate for the outcome or to follow up on their behalf.",
        "You can decline without giving a reason. In every honest version of this, declining is cheaper than being the person who forwards something they do not believe in, and services that measure referral volume instead of referral accuracy are not measuring the thing that helps a candidate.",
      ],
    },
  ],
  faq: [
    { question: "What does an employee see when someone sends them a referral request?", answer: "Usually three things: the role, the applicant's resume, and a short note about why they are applying. Not a cover letter, and not their contact details unless the employee chooses to share them." },
    { question: "Does my employer find out that I sent a referral request?", answer: "It depends on the service. In an employee-mediated model the employer sees nothing until an employee forwards the application. In a direct-submission model the employer sees it immediately. Check which one you are using before you upload a resume." },
    { question: "What happens if the employee passes on my request?", answer: "On skipwait.me the referral request stays used, because an employee still gave your request their time, and the request stays open for other employees at the company. Services that charge only on acceptance cost nothing for a pass. A pass is usually about timing, band, location, or whether the team is hiring that role at all, rather than about the quality of your application." },
    { question: "How long does a referral take?", answer: "It depends on a person acting. Employee-mediated review is slower than applying directly because a human has to choose to pass it on, and most of the wait is the employer's own hiring schedule rather than the platform." },
  ],
};

const WHAT_IS_SKIPWAIT: Guide = {
  route: "/what-is-skipwait",
  summary: "The plain answer: a job referral website where verified employees read your request and decide.",
  intro:
    `skipwait.me is a job referral platform where verified employees refer candidates. You send a private request to verified employees at the company you want to join. A verified employee reads it, decides for themselves, and can open a private conversation. Referrers are never paid, nobody can buy a referral, and you get 3 free referrals every month${VERIFIED_CARD}.`,
  sections: [
    {
      heading: "How it works",
      paragraphs: [],
      points: [
        "Pick a company, or paste a link to a job you want.",
        "Send a private referral request. Your name and resume stay hidden until an employee accepts.",
        "A verified employee at that company reviews it and decides. If someone accepts, they refer you through the company's own process. If no verified employee at the company can see it yet, it waits without being charged and is delivered when one can.",
      ],
    },
    {
      heading: "Who it is for",
      paragraphs: [
        "Job seekers who already know the company or role they want and would rather have a person read their request than a screening tool. It also suits people who are employed and searching quietly, because your name stays private until a referrer accepts.",
      ],
    },
    {
      heading: "What it costs",
      paragraphs: [
        `Job seekers get 3 free referral requests every month${VERIFIED_CARD}. Extra requests use your balance, and the cost is shown before you send. The pricing page lists current plans and prices.`,
      ],
    },
    {
      heading: "The rules that do not change",
      paragraphs: [],
      points: [
        "Every referrer proves their company email before seeing a request.",
        "Your name stays hidden until a referrer accepts.",
        "Referrers are never paid, and nobody can buy a referral. A verified employee can always pass.",
        "A referral is used only when a verified employee can see your request.",
        "A referral is an introduction, never a promise of an interview or a job.",
      ],
    },
    {
      heading: "A job referral website versus a job board",
      paragraphs: [
        "A job board lists openings and takes your application. A job referral website routes your request to a person who already works at the employer and lets that person choose whether to pass it on. Use both: apply through the company's site and ask for a referral for the same role.",
      ],
    },
  ],
  faq: [
    { question: "What is skipwait.me?", answer: "skipwait.me is a job referral platform where verified employees refer candidates. You send a private request to verified employees at the company you want to join, and a verified employee decides whether to open a private conversation. Referrers are never paid." },
    { question: "How do I get a job referral if I don't know anyone at the company?", answer: "Send a request on skipwait.me. Pick the company and role, add your resume and a short note, and a verified employee decides whether to help. A referral is an introduction, never a promise of an interview or a job." },
    { question: "How does skipwait.me verify employees?", answer: "Every referrer proves their company email before they can see a single request." },
    { question: "Does skipwait.me pay employees for referrals?", answer: "No. Referring is always free and referrers are never paid. Nobody can buy a referral: you send a request, and a verified employee decides on their own and can always pass." },
    { question: "Is my request private?", answer: "Yes. Your name stays private until a referrer chooses to accept." },
    { question: "What does skipwait.me cost?", answer: `You get 3 free referrals every month${VERIFIED_CARD}. The cost of a request is shown before you send it, and prices are listed on the pricing page.` },
    { question: "What happens if no one picks up my request?", answer: "A referral is used only when a verified employee can see your request. Until then it waits without being charged, and it is delivered when one can." },
    { question: "Does a referral guarantee an interview or a job?", answer: "No. A referral is an introduction. The employer's own process decides what happens next." },
  ],
};

const SKIPWAIT_VS_JOB_BOARDS: Guide = {
  route: "/skipwait-vs-job-boards",
  summary: "Referral versus job boards: who reads your application, how long it takes, and when to use each.",
  intro:
    "A job board lists openings and takes your application. A job referral website like skipwait.me routes a request to a verified employee at the company, who decides whether to help. They do different jobs, and you can use both for the same role.",
  sections: [
    {
      heading: "Mass applying versus a referral request",
      paragraphs: [],
      points: [
        "Who reads it. Mass applying: your application joins a pile that software often screens before any person reads it. Referral: one request is read by a verified employee at the company.",
        "Who decides. Mass applying: the employer's screening process. Referral: a verified employee decides whether to help, and the employer still runs its own process after that.",
        "Privacy. Mass applying: the employer sees your application straight away. Referral on skipwait.me: your name stays hidden until a referrer accepts.",
        `Cost. Check what it costs to apply on a job board. On skipwait.me you get 3 free referrals every month${VERIFIED_CARD}, and the cost of a request is shown before you send it.`,
        "Speed. Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: a 2019 Jobvite article, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
      ],
    },
    {
      heading: "Use both",
      paragraphs: [
        "Apply through the company's own site, and ask for a referral for the same role. A job board is the place to find openings. A referral request is the way to have someone inside look at your application.",
        "A referral is an introduction, never a promise of an interview or a job.",
      ],
    },
    {
      heading: "When a job board is the right tool",
      paragraphs: [
        "Use a job board to find out what is open and to apply the normal way. Use a referral request when you have picked a company and a role and want a verified employee there to look at it. You can browse companies and their open jobs on skipwait.me without an account.",
      ],
    },
    {
      heading: "What skipwait.me is not",
      paragraphs: [
        "skipwait.me is not a public job board. A referral request is visible only to verified employees at the company behind the role you pick, and referrers are never paid.",
      ],
    },
  ],
  faq: [
    { question: "Is a job referral website the same as a job board?", answer: "No. A job board lists openings and takes your application. A job referral website routes your request to a verified employee at the company, who decides whether to help." },
    { question: "Should I use a referral or a job board?", answer: "Use both. Apply through the company's site and ask for a referral for the same role." },
    { question: "Does a referral guarantee an interview or a job?", answer: "No. A referral is an introduction. The employer's own process decides what happens next." },
    { question: "Does skipwait.me cost anything?", answer: `You get 3 free referrals every month${VERIFIED_CARD}. The cost of a request is shown before you send it, and prices are listed on the pricing page.` },
  ],
};

const FOR_EMPLOYEES: Guide = {
  route: "/for-employees",
  summary: "How employees review private referral requests for their own company, for free.",
  intro:
    "If you work at a company, you can review private referral requests from job seekers who want to join it. You verify your work email once, you choose which requests to take, and you are never paid.",
  callout: {
    href: "/refer",
    label: "See the door before the work email",
    body: "Your employer's referral policy decides, not us. See what reaches you, and the five rules the product runs by, before any work email is asked for.",
  },
  sections: [
    {
      heading: "How it works for employees",
      paragraphs: [],
      points: [
        "Verify a company email. You sign in with a one-time code sent to your work email, which ties you to your company's email domain.",
        "Review requests when it feels right. Only verified employees at your company can see a request. You see the role and the seeker's short note, not their name, until you accept.",
        "Decide for yourself. You can pass on any request, and you can accept the ones you want to help with.",
        "Refer through your company's own process. Accepting is a decision to help, and the referral itself goes through your employer's official referral process.",
      ],
    },
    {
      heading: "What never changes",
      paragraphs: [],
      points: [
        "Referring is free and referrers are never paid.",
        "Nobody can buy a referral from you.",
        "Before accepting, you confirm that you will refer only through your company's official process and accept nothing in return.",
        "A referral is an introduction, never a promise of an interview or a job.",
      ],
    },
    {
      heading: "Why it is private",
      paragraphs: [
        "A seeker's name stays hidden until a referrer accepts. A request is visible only to verified employees at the company it is for, and skipwait.me is not a public job board.",
      ],
    },
    {
      heading: "What a request looks like",
      paragraphs: [
        "A seeker picks a company or pastes a link to a job, and sends a short note about why they are applying. You see the role and that note. The seeker's resume is shared only after you accept. If no verified employee at the company can see a request yet, it waits and is delivered when one can.",
        "Take as many or as few as you like. Passing is always an option.",
      ],
    },
    {
      heading: "Getting started",
      paragraphs: [
        "Use [Join as a referrer](/refer) and verify your work email with the one-time code.",
      ],
    },
  ],
  faq: [
    { question: "How do I refer people at my company on skipwait.me?", answer: "Verify your company email with a one-time code, then review the private referral requests for your company and accept the ones you want to help with." },
    { question: "Do referrers get paid?", answer: "No. Referring is always free and referrers are never paid, and nobody can buy a referral." },
    { question: "Will a seeker see my name?", answer: "Not before you accept. Until then your name and work email stay hidden from the seeker. After you accept, the seeker sees your name and title so they know who is referring them." },
    { question: "Do I have to accept requests?", answer: "No. You can pass on any request." },
  ],
};

const HOW_TO_APPLY: Guide = {
  route: "/how-to-apply-for-jobs",
  summary: "Where to apply for jobs, and how a referral from a verified employee fits next to job boards and careers pages.",
  intro:
    "There are three places people apply for jobs: job boards, a company's own careers page, and through someone who works there. They are not rivals. Many people do the first two and skip the third, which is the one that puts a real person behind your application.",
  sections: [
    {
      heading: "The three ways to apply",
      paragraphs: [],
      points: [
        "A job board lists openings from many employers in one place. You search, filter and apply to each role.",
        "A company's careers page lists that employer's own openings. The application goes straight into its hiring system.",
        "A referral is an employee at the company choosing to put your name forward. The application still goes through the company's official process.",
      ],
    },
    {
      heading: "Where skipwait.me fits",
      paragraphs: [
        "skipwait.me is a job referral website, so it covers the third way. You pick a company or paste a link to a job, and send a short private note. Only employees who verified a work email at that company can see it, and each one decides for themselves whether to help. Nobody is paid, and nobody can buy a referral.",
        `You can browse companies and their open jobs without an account. Many jobs shown come from companies' own careers sites. Sending a referral request needs a seeker account, and you get a free monthly allowance of requests${VERIFIED_CARD}.`,
      ],
    },
    {
      heading: "How to apply for a job, step by step",
      paragraphs: [],
      points: [
        "Find the role. Use a job board or the company's careers page, or search companies and jobs on skipwait.me.",
        "Check who works there. A referral needs a verified employee at that company. If none has joined yet, your request still goes through, waits without spending anything, and is delivered when one can.",
        "Send a short note. Say which role you want and why you fit it. Your name and resume stay hidden until an employee accepts.",
        "Apply through the official route too. A referral does not replace the application. The employee refers you through their employer's own process, and you still apply the way the company asks.",
      ],
    },
    {
      heading: "What a referral does and does not do",
      paragraphs: [
        "A referral is an introduction from someone inside. It can get your application noticed. It is never a promise of an interview or a job, and skipwait.me does not present it as one.",
        "The employee can pass on any request. That is by design: the people who say yes are doing it because they want to.",
      ],
    },
    {
      heading: "Using job boards and referrals together",
      paragraphs: [
        "Use a job board to see what is open. Use a referral on the roles you care about most. Applying on a board and asking for a referral at the same company are separate steps, and doing both is normal.",
        "To compare how referral websites work before you pick one, read how to compare job referral websites. To see how a referral differs from a board in detail, read referral vs job boards.",
      ],
    },
  ],
  faq: [
    { question: "What is the best way to apply for a job?", answer: "Apply through the company's official process, and where you can, ask an employee there to refer you as well. A referral sits alongside the application, it does not replace it." },
    { question: "Are there job applying sites where someone at the company puts my name forward?", answer: "Yes. skipwait.me is a job referral website: you send a private request, and verified employees at that company decide whether to refer you. Nobody is paid." },
    { question: "Do I need an account to look for jobs on skipwait.me?", answer: "No. You can browse companies and their open jobs without an account. Sending a referral request needs a seeker account." },
    { question: "What if nobody at the company has joined skipwait.me yet?", answer: "Your request still goes through. It waits, nothing is spent, and it is delivered when one can." },
    { question: "Will a referral get me an interview?", answer: "No referral or interview is guaranteed. A referral is an introduction from someone inside the company." },
  ],
};

const JOB_APPLYING_PLATFORMS: Guide = {
  route: "/job-applying-platforms",
  summary: "Where to apply for jobs online, how to get your application read, and where a referral fits.",
  intro:
    "Most people apply for jobs through the same few kinds of sites. Knowing what each kind of platform is for helps you decide where to spend your time.",
  sections: [
    {
      heading: "The main types of job applying platforms",
      paragraphs: [],
      points: [
        "Job boards. They list openings from many employers in one place, so you can search and filter. They are good for seeing what is open.",
        "Company career sites. Each employer lists its own openings and takes applications straight into its hiring system. This is the official route, and every route ends here.",
        "Professional networks. You can see who works at a company and message people directly. How much help you get depends on who answers.",
        "Referral platforms. A referral platform connects you with employees at the company who can put your name forward. skipwait.me is one: a private request goes only to employees who verified a work email at that company, and each decides for themselves.",
      ],
    },
    {
      heading: "How to apply online and get your application read",
      paragraphs: [],
      points: [
        "Pick fewer roles and match them closely. Mass applying puts one more application in a pile that software screens before any person reads it. Read the posting and show the match in your first lines.",
        "Apply through the company's own career site, so your application lands in the system the employer actually uses.",
        "Add a person. Ask someone who works there to refer you. A referral puts one request in front of an employee who chooses to help, and the application still goes through the official process.",
      ],
    },
    {
      heading: "Applying vs getting referred",
      paragraphs: [
        "Applying is how you enter the process. A referral is how someone inside tells the team your application is worth a look. They work together, and a referral never replaces the application.",
        "Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: a 2019 Jobvite article, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
      ],
    },
    {
      heading: "Where skipwait.me fits",
      paragraphs: [
        "You can browse companies and their open jobs without an account. Many jobs come from companies' own career sites. To ask for a referral you pick a company or paste a job link, then send a short private note. Your name and resume stay hidden until an employee accepts. If nobody at the company has joined yet, the request waits, nothing is spent, and is delivered when one can.",
        `Referrers are never paid, and nobody can buy a referral. No referral or interview is guaranteed. There is a free monthly allowance of requests${VERIFIED_CARD}.`,
      ],
    },
  ],
  faq: [
    { question: "What are the best job applying platforms?", answer: "There is no single best one. Use a job board to see what is open, the company's own career site to apply, and a referral platform such as skipwait.me to ask an employee to put your name forward." },
    { question: "How do I stop my job applications being ignored?", answer: "Apply to fewer roles that match closely, apply through the company's own career site, and ask someone who works there to refer you. A referral puts your request in front of a person who chooses to help." },
    { question: "Are there job sites besides the big job boards?", answer: "Yes: company career sites, professional networks and referral platforms. skipwait.me is a job referral website where verified employees decide whether to refer you." },
    { question: "Does it cost anything to ask for a referral?", answer: `skipwait.me gives a free monthly allowance of referral requests${VERIFIED_CARD}, and paid plans add more. Referrers are never paid, and nobody can buy a referral. Current prices are on the pricing page.` },
  ],
};

/** Every guide, in the order the sitemap lists them. */

const REFERRAL_REQUEST_MESSAGE_TEMPLATE: Guide = {
  route: "/referral-request-message-template",
  summary: "Copy-and-edit referral request messages for email and LinkedIn, and what to put in each.",
  intro:
    "A good referral request is short, specific and easy to say yes or no to. Below is a template you can copy, why each line is there, and a version for email and one for a direct message.",
  sections: [
    {
      heading: "A referral request template that does not make the referrer do the work",
      paragraphs: [
        "Put the job link first, keep it to three lines, and send one follow-up after about 3 days. That is all the referrer needs to decide.",
        "Subject (for email): Referral request for [role title] at [company].",
        "Line 1: Hi [first name], I am applying for the [role title] role at [company]: [link to the job].",
        "Line 2: My background in [one specific thing that matches the role] looks like a good fit, and my resume is attached with a two-line summary you can paste into a referral form.",
        "Line 3: Would you be open to referring me? If it is not a fit or you would rather not, no problem at all. Thank you for reading. [Your name]",
      ],
    },
    {
      heading: "Why each line is there",
      paragraphs: ["Every line makes the decision easier for the person reading it."],
      points: [
        "The role title and job link: the employee can check the opening in seconds and see exactly what you want.",
        "One matching strength: a single concrete line is easier to repeat to a hiring manager than a long list.",
        "The resume attached: they should not have to ask for it.",
        "An easy way out: people say yes more comfortably when saying no costs nothing.",
        "Your name and a thank you: it is a favour, and it reads like one.",
      ],
    },
    {
      heading: "A shorter version for LinkedIn",
      paragraphs: [
        "Direct messages have less room, so keep it short: Hi [first name], I am applying for [role title] at [company] ([job link]) and think [one matching strength] fits the team. Would you be open to referring me? Happy to send my resume. No worries if not.",
        "Send it only to someone who works at the company, ideally in or near the team that is hiring. A message to a stranger in an unrelated department is more likely to be ignored.",
      ],
    },
    {
      heading: "What not to put in it",
      paragraphs: ["Leave these out, because they make a busy person less likely to help."],
      points: [
        "A long life story. Save it for the interview.",
        "A promise of anything in return, or a request for a guaranteed outcome. A referral is an introduction, never a promise of an interview or a job.",
        "Several roles in one message. Pick the one you want most and ask once.",
        "Pressure or a deadline. The employee decides if and when to help.",
      ],
    },
    {
      heading: "If you would rather not message a stranger",
      paragraphs: [
        `On skipwait.me you send a private referral request instead of a cold message. Only verified employees at that company can see it, your name stays hidden until a referrer accepts, and referrers are never paid. You get 3 free referrals every month${VERIFIED_CARD}, and the cost is shown before you send. See how it works at [How SkipWait works](/how-it-works).`,
        "A referral request is used only when a verified employee can see it.",
      ],
    },
  ],
  faq: [
    { question: "How long should a referral request message be?", answer: "A few sentences. Name the role, link the job, give one reason you fit and attach your resume. Anything longer is harder to say yes to." },
    { question: "Should I attach my resume to the first message?", answer: "Yes. It saves the employee a round trip and shows you respect their time. Keep the file small and the filename clear." },
    { question: "What if they do not reply?", answer: "One polite follow-up after about 3 days is reasonable. After that, move on. They may be busy or the company's rules may not let them refer." },
    { question: "Does a referral guarantee an interview?", answer: "No. A referral is an introduction. The company still decides whether to interview or hire you." },
  ],
};

const HOW_TO_ASK_FOR_A_REFERRAL: Guide = {
  route: "/how-to-ask-for-a-referral",
  summary: "Five steps to ask for a job referral politely, with what to send and when to follow up.",
  intro:
    "Asking for a referral is a small favour from someone who does not owe you anything. Follow these steps and you make it easy for them to say yes, and fine for them to say no.",
  sections: [
    {
      heading: "How do you ask someone to refer you to their company?",
      paragraphs: [
        "Send a short message that names one role, links the job, gives one reason you fit, attaches your resume and makes it fine to say no.",
        "That is the whole referral request. The steps below show how to do each part, and [Referral request message template](/referral-request-message-template) has wording you can copy.",
      ],
    },
    {
      heading: "Which role should you ask about first?",
      paragraphs: [
        "Find an open role you actually want and would apply for anyway. Read the posting and note two or three things in your background that match it. A request for one named role is far easier to act on than a general request for help finding a job.",
      ],
    },
    {
      heading: "Who is the right person to ask?",
      paragraphs: ["You want someone who works at the company, ideally near the team that is hiring."],
      points: [
        "Friends, former colleagues, classmates and alumni who work there.",
        "People you already know a little from communities, events or open-source projects.",
        "A verified employee reached through a referral service, if you know nobody.",
      ],
    },
    {
      heading: "What should the message say?",
      paragraphs: [
        "Name the role, link the job, give one reason you fit, attach your resume and say plainly that it is fine to decline. A ready-to-edit version is at [Referral request message template](/referral-request-message-template).",
        "Send it on the channel the person already uses with you. For someone you know well that may be a text or email. For a weaker connection, a short LinkedIn message works.",
      ],
    },
    {
      heading: "How do you make it easy to say yes?",
      paragraphs: ["The employee often has to do a few things to refer you, so remove every step you can."],
      points: [
        "Give them the job link and the exact title.",
        "Attach a current resume.",
        "Offer a two-line summary they can paste into the company's referral form.",
        "Apply through the official application as well, if the company asks you to, so the referral has something to attach to.",
      ],
    },
    {
      heading: "Should I ask for a referral first, or apply first?",
      paragraphs: [
        "Check how the company handles referrals, and when you are unsure, apply to the official job and ask in the same week. A referral usually attaches to an application for that specific role.",
        "Ask the employee which they prefer. Some companies want the application in first, and some let the employee submit the referral and then ask you to apply.",
      ],
    },
    {
      heading: "When should you follow up, and how often?",
      paragraphs: [
        "If you hear nothing, one short follow-up after about 3 days is reasonable. If they decline or go quiet, thank them and move on to someone else.",
        "If they refer you, thank them right away and keep them updated. A referral is an introduction, never a promise of an interview or a job, so be gracious about the result either way.",
      ],
    },
    {
      heading: "A way to ask that does not need a contact",
      paragraphs: [
        `On skipwait.me you can send a private referral request for a specific role. Only verified employees at that company see it, your name stays hidden until a referrer accepts, referrers are never paid, and a verified employee can always pass. You get 3 free referrals every month${VERIFIED_CARD}, and the cost is shown before you send. Read what skipwait.me is at [What is skipwait.me](/what-is-skipwait).`,
      ],
    },
  ],
  faq: [
    { question: "Is it okay to ask a stranger for a referral?", answer: "It can be, if the message is short, specific and easy to decline. A private request through a referral service avoids the cold message." },
    { question: "How do I ask for a referral politely?", answer: "Name one role, link it, say why you fit, attach your resume and tell them it is fine to say no. Then thank them whatever they decide." },
    { question: "Should I apply before I ask for a referral?", answer: "Check the company's process. Many ask you to apply through their site so the referral can attach to your application. Ask the employee what they prefer, and if you are unsure, apply and ask in the same week." },
    { question: "What if the answer is no?", answer: "Thank them and move on. An employee may not be able to refer because of company rules, and a no says little about you." },
  ],
};

const HOW_TO_GET_A_REFERRAL_WITHOUT_KNOWING_ANYONE: Guide = {
  route: "/how-to-get-a-referral-without-knowing-anyone",
  summary: "Routes to a job referral when you know nobody at the company, from alumni to verified employees.",
  intro:
    "You do not need a friend inside the company to get a referral, but you do need a real person who works there. These are the routes that work when you start with no contacts.",
  sections: [
    {
      heading: "Start with who you already share something with",
      paragraphs: [
        "You can get a referral without knowing anyone by starting with what you already share with someone who works there. Your school, a past employer, a city, a community or a project is a reason for someone to reply. Search the company's name together with your school or a former employer and see who turns up. A shared background turns a cold message into a warm one.",
      ],
    },
    {
      heading: "Check whether the company runs a referral program",
      paragraphs: [
        "Many companies ask their own employees to refer people and have a form for it. Their careers page or an employee can tell you. If you can reach any employee, ask whether the company has a referral process and how it works.",
      ],
    },
    {
      heading: "Show up where employees already are",
      paragraphs: ["People help people they have seen being useful."],
      points: [
        "Industry communities, meetups and online groups for your field.",
        "Open-source projects and public work that employees follow.",
        "Alumni groups and mentoring programs from your school.",
      ],
    },
    {
      heading: "Does messaging strangers for job referrals work?",
      paragraphs: [
        "Sometimes. It depends on how easy you make it for the referrer to say yes.",
        "A stranger has no reason to help you, so the message has to do the work: one role, the job link, one matching strength and a clear way to decline. Expect many people not to reply.",
      ],
    },
    {
      heading: "Send a small, specific message",
      paragraphs: [
        "When you do reach out to someone you do not know, keep it to a few lines: the role, the link, one reason you fit and an easy way to say no. A ready-to-edit version is at [Referral request message template](/referral-request-message-template). Expect some people not to reply, and ask a few rather than one.",
      ],
    },
    {
      heading: "Use a service built for people with no contacts",
      paragraphs: [
        "A referral service can introduce you to employees you have no link to. On skipwait.me you send a private referral request for a role. Only verified employees at that company can see it, because they prove a work email first. Your name stays hidden until a referrer accepts, referrers are never paid, and a verified employee can always pass.",
        `You get 3 free referrals every month${VERIFIED_CARD}, and the cost is shown before you send. A referral is used only when a verified employee can see your request.`,
      ],
    },
  ],
  faq: [
    { question: "Can I get a job referral if I do not know anyone?", answer: "Yes. Use a shared background, a company referral program, communities where employees are, or a referral service that connects you with verified employees." },
    { question: "Do I have to pay for a referral?", answer: `You should not pay an employee for a yes. On skipwait.me referrers are never paid, and you get 3 free referrals every month${VERIFIED_CARD}.` },
    { question: "Will a referral from a stranger carry weight?", answer: "That is up to the company and the employee. A referral is an introduction and no one can promise an interview or a job." },
    { question: "How do I know the person really works at the company?", answer: "Ask for proof where you can. On skipwait.me every referrer verifies a work email before they can see a request." },
  ],
};

const LINKEDIN_REFERRAL_MESSAGE_EXAMPLES: Guide = {
  route: "/linkedin-referral-message-examples",
  summary: "Four LinkedIn referral request messages for different situations, and how to adapt them.",
  intro:
    "A LinkedIn message has a few lines to be read and answered. These examples cover four common situations. Copy one, swap in your details and keep it short.",
  sections: [
    {
      heading: "Example 1: someone you know a little",
      paragraphs: [
        "Hi [first name], good to see you are at [company]. I am applying for [role title] there ([job link]) and my work on [one matching thing] lines up with it. Would you be open to referring me? Happy to send my resume. No worries if it is not possible.",
      ],
    },
    {
      heading: "Example 2: an alumnus you have never spoken to",
      paragraphs: [
        "Hi [first name], I am also a [school] graduate and saw you work on [team or area] at [company]. I am applying for [role title] ([job link]). Would you be open to referring me, or pointing me to the right person? I have my resume ready. Thank you for considering it.",
      ],
    },
    {
      heading: "Example 3: after a conversation or event",
      paragraphs: [
        "Hi [first name], thanks for the chat at [event or call]. You mentioned [specific thing]. I have applied for [role title] ([job link]). If you think I fit, would you be willing to refer me? I can send a short summary you can forward.",
      ],
    },
    {
      heading: "Example 4: a polite follow-up",
      paragraphs: [
        "Hi [first name], following up on my note about [role title] at [company]. I understand you are busy, and it is completely fine if you cannot refer me. If it helps, I can send my resume again. Thank you for your time.",
      ],
    },
    {
      heading: "How to adapt any of them",
      paragraphs: ["Small changes make a message read like it was written for one person."],
      points: [
        "Open with a real reason you chose them: a shared school, team or project.",
        "Name one role and link it, so the answer is a quick yes or no.",
        "Keep it under about five sentences. Move the detail to the resume.",
        "Never ask for a guaranteed outcome. A referral is an introduction, never a promise of an interview or a job.",
        "Send to people at the company, not a mass list. Ask a few, one at a time.",
      ],
    },
    {
      heading: "If you would rather not send cold messages",
      paragraphs: [
        `On skipwait.me you can send a private referral request for a specific role instead of a direct message. Only verified employees at that company can see it, your name stays hidden until a referrer accepts and referrers are never paid. You get 3 free referrals every month${VERIFIED_CARD}, and the cost is shown before you send. See how it works at [How SkipWait works](/how-it-works).`,
      ],
    },
  ],
  faq: [
    { question: "How do I ask for a referral on LinkedIn?", answer: "Send a short message to someone at the company. Name the role, link it, give one reason you fit and make it easy to say no." },
    { question: "Should I connect first or message directly?", answer: "Either can work. Keep any connection note brief and put the request in a follow-up message once they accept." },
    { question: "How many people should I message?", answer: "A few people at the company, one at a time. A mass message to many employees reads as spam." },
    { question: "Is there a way to ask without messaging someone I do not know?", answer: "Yes. A private referral request on skipwait.me goes only to verified employees at the company, and your name stays hidden until one accepts." },
  ],
};

const REFERRAL_VS_COLD_APPLICATION: Guide = {
  route: "/referral-vs-cold-application",
  summary: "How a referral differs from applying cold, with one sourced statistic and when to do both.",
  intro:
    "A cold application goes into a pile. A referral puts a person's name next to yours. Here is what changes, what the data says, and why most people should do both.",
  sections: [
    {
      heading: "What a cold application is",
      paragraphs: [
        "You find an opening and apply through the company's site or a job board. Your application joins everyone else's and is read by software and then by a recruiter, if it gets through. You control everything about the application and nothing about who sees it.",
      ],
    },
    {
      heading: "What a referral changes",
      paragraphs: [
        "An employee tells the company they know you and think you should be considered. Many companies run formal referral programs for exactly this. You still have to apply and pass the same interviews. A referral is an introduction, never a promise of an interview or a job.",
      ],
    },
    {
      heading: "What the data says",
      paragraphs: [
        "In the Ashby Talent Trends Report (2025), which reports application-to-interview rates by source, 40% of referred candidates went from application to interview, against 3% of inbound applicants.",
        "Source: Ashby Talent Trends Report, referrals, https://www.ashbyhq.com/talent-trends-report/reports/referrals. This is employer-side data from one hiring platform. It describes groups of candidates, not a promise for any one person.",
      ],
    },
    {
      heading: "What each route costs you",
      paragraphs: ["Both routes cost effort, in different places."],
      points: [
        "Cold application: low effort per application, and in the data above a small share of inbound applicants reached an interview.",
        "Referral: more effort up front, because you need a person and a good message, and the employee decides whether to help.",
        "Doing both: apply and ask at the same time rather than one after the other.",
      ],
    },
    {
      heading: "Why do both",
      paragraphs: [
        "Apply through the official site and ask for a referral for the same role. The employee can then attach their referral to your application. Pick the roles you care most about for referrals, since each referral request uses someone's goodwill.",
        `If you know nobody at the company, skipwait.me lets you send a private referral request to verified employees. Referrers are never paid, your name stays hidden until a referrer accepts, and you get 3 free referrals every month${VERIFIED_CARD}. Read the wider comparison at [Referral vs job boards](/skipwait-vs-job-boards) and the message guides at [How to ask for a referral](/how-to-ask-for-a-referral).`,
      ],
    },
  ],
  faq: [
    { question: "Is a referral better than applying cold?", answer: "In the Ashby Talent Trends Report (2025), 40% of referred candidates went from application to interview against 3% of inbound applicants. That is employer-side data from one hiring platform, not a promise for you." },
    { question: "Do I still need to apply if I have a referral?", answer: "Usually yes. Ask the employee. Many companies attach a referral to your application." },
    { question: "Can I apply cold and ask for a referral for the same role?", answer: "Yes, and it is the common approach. Apply through the official site and ask an employee to refer you for that role." },
    { question: "Does a referral guarantee an interview or a job?", answer: "No. The company still decides. A referral is an introduction." },
  ],
};

const JOB_REFERRAL_PLATFORM_INDIA: Guide = {
  route: "/job-referral-platform-india",
  summary: "What is specific to job referrals in India: large employers listed, rupee pricing shown before you pay, and what stays private.",
  intro:
    "If you are looking for a job in India, a few details matter more than the general advice on referrals. They are which employers you can ask at, what you pay and in which currency, and what the company sees about you. This page covers those points for skipwait.me.",
  sections: [
    {
      heading: "What is a job referral platform in India?",
      paragraphs: [
        "A job referral platform is a service where you ask a person who works at a company to refer you for a role. A referral puts a real name next to your application, which a cold application on a careers page does not.",
        "skipwait.me is a job referral platform. It is not a job board: it connects you with an employee who can refer you. For the general checks to run on any referral service, see [Choosing a job referral platform](/choosing-a-job-referral-platform).",
      ],
    },
    {
      heading: "Which employers hiring in India can you ask at?",
      paragraphs: [
        "The companies listed on [Explore companies](/explore) include Infosys, TCS, Wipro, Cognizant, Accenture and Capgemini, alongside other employers. Search a company there, or paste a job link, to see the open roles from its own careers site.",
        "If no verified employee can see your request yet, it waits for one, and a referral is not guaranteed. Referrers decide each request, and some requests are not picked up.",
      ],
    },
    {
      heading: "What do prices look like in India?",
      paragraphs: [
        `You get 3 free referrals a month${VERIFIED_CARD}. Extra referral requests are priced in Indian rupees (INR) for India and in US dollars everywhere else, and the price is shown before you pay.`,
        "The plans and the current prices are on [Pricing](/pricing). Referrers are never paid and never ask you for money, so anyone who asks you to pay them for a referral is not a referrer on skipwait.me.",
      ],
    },
    {
      heading: "What does the company see about you?",
      paragraphs: [
        "Only employees with a verified work email can see a request. Your name and resume stay hidden until an employee accepts.",
        "Private by default is the point: a request is meant to be read by the person who might refer you, not by everyone at the company.",
      ],
    },
    {
      heading: "How do you make a request that gets picked up?",
      paragraphs: [
        "Name one role, link the job, give one reason you fit and make it easy to say no. A request that takes a referrer thirty seconds to read is easier to act on than a long story.",
        "If you do not yet know anyone at the company, [How to get a referral without knowing anyone](/how-to-get-a-referral-without-knowing-anyone) covers the other routes, and [Referral request message template](/referral-request-message-template) has wording you can copy.",
      ],
    },
  ],
  faq: [
    { question: "Does skipwait.me show prices in rupees?", answer: `Yes, for India. Extra referral requests are priced in Indian rupees for India and in US dollars elsewhere, and the price is shown before you pay. You also get 3 free referrals a month${VERIFIED_CARD}.` },
    { question: "Which Indian employers can I ask for a referral at?", answer: "The companies on skipwait.me include Infosys, TCS, Wipro, Cognizant, Accenture and Capgemini. Search a company on [Explore companies](/explore) to see its open roles." },
    { question: "Who can see my referral request?", answer: "Only employees with a verified work email can see a request, and your name and resume stay hidden until an employee accepts." },
    { question: "Does a referral guarantee an interview?", answer: "No. A referral puts a person's name next to your application, and the company still decides. If no verified employee can see your request yet, it waits for one." },
  ],
};

// REFERRAL-refund-rules (owner, 26 Dec 2026): the money and the failure case that the platform guides raise but do
// not answer. It names no service and quotes no one's prices, and every skipwait.me statement below is taken from
// the copy the repository already publishes: the free allowance from planFamily, the charge condition from
// moneyCopy's ASK_CHARGE_SENTENCE, the withdraw and pickup rules from /refunds, and no-expiry from askNoExpiry.
const REFERRAL_REFUND_RULES: Guide = {
  route: "/referral-refund-rules",
  summary: "Where a referral request is charged, what a refund rule should say, and the questions that settle it before you pay.",
  intro:
    "A referral request can be charged at three different moments, and which one decides whether a service has taken your money for nothing. This page is about that difference, and the five questions that settle it before you pay anyone.",
  sections: [
    {
      heading: "Three events, and only one of them is a referral",
      paragraphs: [
        "Sending a request is not a referral. It is the start of one. Three separate things happen after you press send, and a service can attach its charge to any of them.",
      ],
      points: [
        "The request is sent. The platform accepts it. Nothing has happened at the employer yet, and no person has read anything.",
        "An employee accepts. Someone who verified a work email at that company has read your request and agreed to help.",
        "The referral is submitted. The employee has put your application through the employer's own referral process.",
      ],
    },
    {
      heading: "Where the charge lands",
      paragraphs: [
        "A charge can land at one of four moments. They are not the same product, and the price alone will not tell you which one you are being offered.",
      ],
      points: [
        "Charged on send. If a service charges when you send, you have paid for distribution and not for a referral: nobody has read anything, and the money is gone unless the service refunds it.",
        "Reserved on send, taken on acceptance. If the amount is held when you send and captured only once an employee accepts, silence costs you nothing.",
        "Charged on submission. If the charge follows the referral itself, you pay only when a person has acted, and silence costs nothing.",
        "A membership with included requests. If the fee is recurring and the requests are bundled, the question moves to what happens to the ones you do not use before renewal.",
      ],
    },
    {
      heading: "Returned to a wallet is not returned to your card",
      paragraphs: [
        "A refund can go to one of two places: back to the payment method you paid with, or into a balance on the service. A balance keeps the money with the service, where it can only be spent on more requests, unless the service lets you withdraw a balance to your card.",
        "Both are described as refunds. Only one of them gets your money back. Ask which one the rule means, and whether the balance expires if you stop using the service.",
      ],
    },
    {
      heading: "What starts the clock",
      paragraphs: [
        "A refund window is only as good as the event that starts it. Three days measured from when you send, three days measured from when an employee accepts, and three days measured from when a referral should have been submitted are three different promises, and only the last two have anything to do with whether you were helped.",
        "Ask for the trigger and the window together, in writing, before you pay. A rule that says only \"within three days\" has not told you three days from when.",
      ],
    },
    {
      heading: "Five questions to send before you pay",
      paragraphs: [
        "Copy these into an email. An answer that is vague before you pay will be vaguer afterwards.",
      ],
      points: [
        "If no employee ever looks at my request, do I get my money back to the card I paid with, and how long does that take?",
        "Is the refund a card refund or a balance on the service, and does that balance expire?",
        "What event starts the refund window: when I send the request, when an employee accepts it, or when the referral is submitted?",
        "If an employee accepts and then does nothing, is that treated as submitted or as unsubmitted?",
        "Can I withdraw a request nobody has claimed, and is the charge returned if I do?",
      ],
    },
    {
      heading: "What a fair rule looks like",
      paragraphs: [
        "You do not need to know how a service is built to judge its rule. Five things are enough, and all of them can be published on a pricing page.",
      ],
      points: [
        "Nothing is charged when nobody ever sees the request.",
        "The rule names the event that starts the clock, not just the number of days.",
        "A balance on the service is labelled as a balance, not as a refund.",
        "An unclaimed request can be withdrawn, and withdrawing it returns the charge.",
        "The page says in public what happens to your resume if you leave.",
      ],
    },
    {
      heading: "Where skipwait.me fits",
      paragraphs: [
        `On skipwait.me, 3 free referrals every month${VERIFIED_CARD}; extra referral requests use your balance. Referrers are never paid and never ask you for money. A request uses your referral balance only when a verified employee can see it, so a request to a company where no verified employee has joined yet waits and costs nothing while it waits. The employee decides, and the referral goes through the employer's own process. Prices are on the [pricing page](/pricing).`,
        "One limit stated plainly: skipwait.me does not promise that a referral will happen, and a request nobody has picked up is not one yet. If you are comparing what you pay against what you get, that distinction is worth keeping in view.",
      ],
    },
  ],
  faq: [
    {
      question: "Is a refund to a wallet the same as a refund?",
      answer:
        "No. A wallet refund is a balance on that service. It may be spendable only there and may expire, and some services let you withdraw it to a card. A refund to your card returns the money. Both get called refunds, so check which one the rule means.",
    },
    {
      question: "When is a referral request actually charged?",
      answer:
        "A charge can attach to one of three points: when you send the request, when an employee accepts it, or when the referral is submitted. Each one means something different about who carries the risk of nobody answering.",
    },
    {
      question: "What should I ask a referral service before paying?",
      answer:
        "Five things: what happens to my money if nobody looks at my request, whether the refund is a card refund or an expiring balance, which event starts the refund window, how an employee accepting and then doing nothing is treated, and whether I can withdraw an unclaimed request for a refund.",
    },
    {
      question: "Does skipwait.me refund a request nobody answers?",
      // GUIDES-refund-no-expiry (D-31000000, D-174, D-411): live has no request expiry, so the answer states the
      // no-expiry rule; with the switch off it keeps the expiring answer byte-for-byte.
      answer: ASK_NO_EXPIRY_ENABLED
        ? "The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request stays open until someone answers it or you withdraw it; it does not expire."
        : "The moment one can see your referral request, 1 is deducted from your balance, and it comes back if you withdraw before anyone picks it up or the request expires unclaimed. If a claimed request reopens after an employee declines, you can withdraw it, but the referral stays used - a decline does not return it, only a withdrawal before pickup does. A request to a company where no verified employee is available yet waits at no cost and does not expire.",
    },
    {
      question: "Is a paid referral worth it?",
      answer:
        "A referral changes whether a person reads your application, not whether you get the job. Pay only for a rule you have read and understood, and never for a promised interview, because nobody can deliver one.",
    },
  ],
};

export const GUIDES: readonly Guide[] = [WHAT_IS_SKIPWAIT, JOB_REFERRAL_PLATFORMS, SKIPWAIT_VS_JOB_BOARDS, HOW_TO_APPLY, JOB_APPLYING_PLATFORMS, FOR_EMPLOYEES, CHOOSING_A_JOB_REFERRAL_PLATFORM, HOW_EMPLOYEES_REFER_CANDIDATES, REFERRAL_REQUEST_MESSAGE_TEMPLATE, HOW_TO_ASK_FOR_A_REFERRAL, HOW_TO_GET_A_REFERRAL_WITHOUT_KNOWING_ANYONE, LINKEDIN_REFERRAL_MESSAGE_EXAMPLES, REFERRAL_VS_COLD_APPLICATION, JOB_REFERRAL_PLATFORM_INDIA, REFERRAL_REFUND_RULES];

const GUIDE_BY_ROUTE: ReadonlyMap<string, Guide> = new Map(GUIDES.map(guide => [guide.route, guide]));

export function guideFor(path: string): Guide | undefined {
  return GUIDE_BY_ROUTE.get(path);
}

/**
 * The other guides. Derived, never stored: a hand-written "related" list is a
 * second thing to forget when a guide is added or renamed, and a guide with no
 * inbound link from a sibling is an orphan as far as a crawler is concerned.
 */
export function relatedGuides(guide: Guide): readonly Guide[] {
  return GUIDES.filter(candidate => candidate.route !== guide.route);
}

/**
 * GUIDES-inline-page-links (D-528): guide prose names another page as a Markdown-style
 * link, `[readable title](/path)`, so the SPA and the prerendered HTML render a real
 * anchor with the page's title as its text instead of a bare path a reader cannot follow.
 */
const GUIDE_INLINE_LINK = /\[([^\]\n]+)\]\((\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)\)/g;
export type GuideInlineSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string };

export function guideInlineSegments(text: string): readonly GuideInlineSegment[] {
  const segments: GuideInlineSegment[] = [];
  let last = 0;
  GUIDE_INLINE_LINK.lastIndex = 0;
  let match = GUIDE_INLINE_LINK.exec(text);
  while (match !== null) {
    const index = match.index;
    if (index > last) segments.push({ kind: "text", text: text.slice(last, index) });
    segments.push({ kind: "link", text: match[1] ?? "", href: match[2] ?? "" });
    last = index + match[0].length;
    match = GUIDE_INLINE_LINK.exec(text);
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}

/** The same sentence with each link reduced to its readable text, for JSON-LD and meta text. */
export function guideInlinePlainText(text: string): string {
  return guideInlineSegments(text).map(segment => segment.text).join("");
}

export function guideInlineLinks(text: string): readonly { readonly text: string; readonly href: string }[] {
  return guideInlineSegments(text).flatMap(segment => segment.kind === "link" ? [{ text: segment.text, href: segment.href }] : []);
}
