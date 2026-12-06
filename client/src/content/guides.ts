/**
 * Editorial content for the three public guide pages.
 *
 * These exist to answer questions a job seeker actually asks before they sign up
 * for anything: what the category is, how to compare services in it, and what
 * the employee on the inside is really doing. They follow three rules.
 *
 * 1. No competitor is named. A comparison page that lists other products has to
 *    be correct about them, and nothing here can verify what another service
 *    does with your resume.
 * 2. No number, price, or outcome appears unless this repository produces it.
 * 3. Where skipwait.me is mentioned, it is described the way the product is
 *    built, not the way it would market itself.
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
        "Is the first ask private? You may be employed and searching quietly. On skipwait.me your name stays hidden until a referrer accepts.",
        "Can anyone buy a referral? Paid yes-answers are worth little. On skipwait.me referrers are never paid, and a verified employee can always pass.",
        "What happens if nobody picks it up? You should not pay for silence. On skipwait.me a referral is used only when a verified employee can see your request, and a request nobody has picked up can be withdrawn.",
        "What does it cost? Know before you send. On skipwait.me the cost is shown before you send, and you get 3 free referrals every month. See the pricing page.",
      ],
    },
    {
      heading: "Referral versus applying on job boards",
      paragraphs: [
        "Mass applying puts one more application in a pile that software screens before any person reads it. A referral puts one request in front of a verified employee. Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: Jobvite, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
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
        "Every service in this category does one of three things. They look similar from the outside and differ on the single question that matters most: who sees your application, and when.",
      ],
      points: [
        "Direct submission. You apply normally, and the platform adds your name to a referral list inside the company. Your identity is usually visible to the employer immediately. This is fast and blunt: it works when the employee is genuinely willing to be associated with you, and it does nothing when they are not.",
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
      heading: "How these services usually charge",
      paragraphs: [
        "Four pricing shapes are common, and you can usually tell which one you are in from where the charge happens rather than how much it is.",
      ],
      points: [
        "Free allowance for seekers, with a cap. Usually a handful of referral requests a month, and no charge at all for the employee reviewing one.",
        "Per-referral credit. A referral request is used only when a verified employee can see it. It comes back if you withdraw before anyone picks it up or the request expires unclaimed, and stays used once someone has picked it up, even if they pass. If a service keeps the charge when nobody ever picks up your request, that is the single most important thing to notice.",
        "Subscription for recurring volume. A monthly fee that includes a set number of credits, for people applying to many roles a month.",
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
    { question: "What does a job referral platform cost a job seeker?", answer: "Most offer a free monthly allowance. Where there is a charge, it is usually per referral request, and the important detail is whether it is consumed when you send the request or only once an employee picks it up." },
    { question: "How does skipwait.me verify employees?", answer: "Every referrer proves their company email before they can see a single request." },
    { question: "Does skipwait.me pay employees for referrals?", answer: "No. Referring is always free and referrers are never paid. Nobody can buy a referral, and a verified employee can always pass." },
    { question: "How do I get a job referral if I don't know anyone at the company?", answer: "Send a request on skipwait.me: pick the company and role, add your resume and a short note, and a verified employee decides whether to help. A referral is an introduction, never a promise of an interview or a job." },
    { question: "What does skipwait.me cost?", answer: "You get 3 free referrals every month. The cost of a request is shown before you send it, and prices are listed on the pricing page." },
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
        "A credit reserved on submission and spent only once an employee picks your request up behaves very differently from one spent on submission. If nobody ever picks up your requests, the second model has taken your money and given you nothing in return. Find out which one you are in, then check the refund window in writing, and check whether unused credits expire.",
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
        "When is a credit consumed, and what is the refund window?",
        "Can I withdraw an unclaimed request and delete my resume?",
      ],
    },
  ],
  faq: [
    { question: "What should I check before signing up for a job referral platform?", answer: "Four things: how a reviewer is tied to the employer, whether the employer sees your application before someone accepts it, when a credit is actually consumed and what the refund window is, and whether you can withdraw an unclaimed request and delete your resume." },
    { question: "How do I tell if a referral service actually has employees at the company?", answer: "Look for verification tied to the employer's email domain, such as a one-time code sent to a work address. A LinkedIn connection or a self-declared job title does not prove the person currently works there." },
    { question: "Is it normal for a referral service to charge per request?", answer: "Yes. The detail that matters is timing: a credit that costs nothing until a verified employee can see your request, comes back if you withdraw before pickup, and stays spent only once an employee picks it up is a different product from one spent at submission. Check the refund window before you start sending requests." },
  ],
};

const HOW_EMPLOYEES_REFER_CANDIDATES: Guide = {
  route: "/how-employees-refer-candidates",
  summary: "What the reviewer reads, how they decide, and what the employer and candidate end up with.",
  intro:
    "The employee side is the part most of these platforms never explain. Here is what happens between a person deciding to help and the candidate hearing anything back.",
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
    { question: "What happens if the employee passes on my request?", answer: "On skipwait.me the credit stays spent, because an employee still gave your request their time, and the request stays open for other employees at the company. Services that spend a credit only on acceptance charge nothing for a pass. A pass is usually about timing, band, location, or whether the team is hiring that role at all, rather than about the quality of your application." },
    { question: "How long does a referral take?", answer: "It depends on a person acting. Employee-mediated review is slower than applying directly because a human has to choose to pass it on, and most of the wait is the employer's own hiring schedule rather than the platform." },
  ],
};

const WHAT_IS_SKIPWAIT: Guide = {
  route: "/what-is-skipwait",
  summary: "The plain answer: a job referral website where verified employees read your request and decide.",
  intro:
    "skipwait.me is a job referral website. You send a private request to verified employees at the company you want to join. A verified employee reads it, decides for themselves, and can open a private conversation. Referrers are never paid, nobody can buy a referral, and you get 3 free referrals every month.",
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
        "Job seekers get 3 free referral requests every month. Extra requests use your balance, and the cost is shown before you send. The pricing page lists current plans and prices.",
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
    { question: "What is skipwait.me?", answer: "skipwait.me is a job referral website. You send a private request to verified employees at the company you want to join, and a verified employee decides whether to open a private conversation. Referrers are never paid." },
    { question: "How do I get a job referral if I don't know anyone at the company?", answer: "Send a request on skipwait.me. Pick the company and role, add your resume and a short note, and a verified employee decides whether to help. A referral is an introduction, never a promise of an interview or a job." },
    { question: "How does skipwait.me verify employees?", answer: "Every referrer proves their company email before they can see a single request." },
    { question: "Does skipwait.me pay employees for referrals?", answer: "No. Referring is always free and referrers are never paid. Nobody can buy a referral: you send a request, and a verified employee decides on their own and can always pass." },
    { question: "Is my request private?", answer: "Yes. Your name stays private until a referrer chooses to accept." },
    { question: "What does skipwait.me cost?", answer: "You get 3 free referrals every month. The cost of a request is shown before you send it, and prices are listed on the pricing page." },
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
        "Cost. Job boards are usually free to apply on. On skipwait.me you get 3 free referrals every month, and the cost of a request is shown before you send it.",
        "Speed. Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: Jobvite, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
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
    { question: "Does skipwait.me cost anything?", answer: "You get 3 free referrals every month. The cost of a request is shown before you send it, and prices are listed on the pricing page." },
  ],
};

const FOR_EMPLOYEES: Guide = {
  route: "/for-employees",
  summary: "How employees review private referral requests for their own company, for free.",
  intro:
    "If you work at a company, you can review private referral requests from job seekers who want to join it. You verify your work email once, you choose which requests to take, and you are never paid.",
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
        "Use \u201cJoin as a referrer\u201d in the site footer and verify your work email with the one-time code.",
      ],
    },
  ],
  faq: [
    { question: "How do I refer people at my company on skipwait.me?", answer: "Verify your company email with a one-time code, then review the private referral requests for your company and accept the ones you want to help with." },
    { question: "Do referrers get paid?", answer: "No. Referring is always free and referrers are never paid, and nobody can buy a referral." },
    { question: "Will a seeker see my name?", answer: "A seeker's name stays hidden from you until you accept, and you decide whether to accept." },
    { question: "Do I have to accept requests?", answer: "No. You can pass on any request." },
  ],
};

const HOW_TO_APPLY: Guide = {
  route: "/how-to-apply-for-jobs",
  summary: "Where to apply for jobs, and how a referral from a verified employee fits next to job boards and careers pages.",
  intro:
    "There are three places people apply for jobs: job boards, a company's own careers page, and through someone who works there. They are not rivals. Most people do the first two and skip the third, which is the one that puts a real person behind your application.",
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
        "You can browse companies and their open jobs without an account. The jobs shown come from companies' own careers sites. Sending a referral request needs a seeker account, and you get a free monthly allowance of requests.",
      ],
    },
    {
      heading: "How to apply for a job, step by step",
      paragraphs: [],
      points: [
        "Find the role. Use a job board or the company's careers page, or search companies and jobs on skipwait.me.",
        "Check who works there. A referral needs a verified employee at that company. If none has joined yet, your request still goes through, waits without spending anything, and reaches the first employee there who verifies a work email.",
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
    { question: "What if nobody at the company has joined skipwait.me yet?", answer: "Your request still goes through. It waits, nothing is spent, and it reaches the first employee there who verifies a work email." },
    { question: "Will a referral get me an interview?", answer: "No referral or interview is guaranteed. A referral is an introduction from someone inside the company." },
  ],
};

const JOB_APPLYING_PLATFORMS: Guide = {
  route: "/job-applying-platforms",
  summary: "Where to apply for jobs online, how to get your application read, and where a referral fits.",
  intro:
    "Most people apply for jobs through the same few kinds of sites, and most applications are read by software before a person. Knowing what each kind of platform is for helps you decide where to spend your time.",
  sections: [
    {
      heading: "The main types of job applying platforms",
      paragraphs: [],
      points: [
        "Job boards. They list openings from many employers in one place, so you can search and filter. They are good for seeing what is open, and the big job boards are where most applications pile up.",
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
        "Average hiring time is 39-55 days for job-board and career-site candidates and about 29 days for referred candidates. Source: Jobvite, \u201c4 Reasons to Invest in Employee Referrals\u201d (jobvite.com). These are employer-side averages, not a promise for any one person.",
      ],
    },
    {
      heading: "Where skipwait.me fits",
      paragraphs: [
        "You can browse companies and their open jobs without an account. The jobs come from companies' own career sites. To ask for a referral you pick a company or paste a job link, then send a short private note. Your name and resume stay hidden until an employee accepts. If nobody at the company has joined yet, the request waits, nothing is spent, and it reaches the first employee there who verifies a work email.",
        "Referrers are never paid, and nobody can buy a referral. No referral or interview is guaranteed. There is a free monthly allowance of requests.",
      ],
    },
  ],
  faq: [
    { question: "What are the best job applying platforms?", answer: "There is no single best one. Use a job board to see what is open, the company's own career site to apply, and a referral platform such as skipwait.me to ask an employee to put your name forward." },
    { question: "How do I stop my job applications being ignored?", answer: "Apply to fewer roles that match closely, apply through the company's own career site, and ask someone who works there to refer you. A referral puts your request in front of a person who chooses to help." },
    { question: "Are there job sites besides the big job boards?", answer: "Yes: company career sites, professional networks and referral platforms. skipwait.me is a job referral website where verified employees decide whether to refer you." },
    { question: "Does it cost anything to ask for a referral?", answer: "skipwait.me gives a free monthly allowance of referral requests, and paid plans add more. Referrers are never paid, and nobody can buy a referral. Current prices are on the pricing page." },
  ],
};

/** Every guide, in the order the sitemap lists them. */
export const GUIDES: readonly Guide[] = [WHAT_IS_SKIPWAIT, JOB_REFERRAL_PLATFORMS, SKIPWAIT_VS_JOB_BOARDS, HOW_TO_APPLY, JOB_APPLYING_PLATFORMS, FOR_EMPLOYEES, CHOOSING_A_JOB_REFERRAL_PLATFORM, HOW_EMPLOYEES_REFER_CANDIDATES];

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
