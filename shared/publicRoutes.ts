/**
 * Canonical registry for every public, indexable skipwait.me URL.
 *
 * One table is the source of truth for the sitemap
 * (@functions/sitemap.xml.ts), the no-JavaScript HTML the build writes
 * (@scripts/prerender-public-pages.tsx), and the client <head>
 * (@client/src/lib/seo.ts). A path that is not listed here is not a page we ask
 * a crawler to index, which is what stops the site from advertising an infinite
 * soft-404 surface to Google.
 *
 * Descriptions are the copy a search engine shows under the title, so they are
 * written to be read on their own. They must stay true to what the page
 * renders: no count, price, or outcome the product does not itself produce.
 */
import { HOW_IT_WORKS, LANDING_SUMMARY, LANDING_TITLE, MOBILE_LANDING_V2 } from "./landingMeta";
import { GROUP_PLAN_PAGES_ENABLED } from "./groupPlanPages";
import { PAID_PLANS_SENTENCE, PREMIUM_PAGE_DESCRIPTION, PRICING_PAGE_DESCRIPTION } from "./moneyCopy";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";
import { EXPLORE_ROUTE_META, QUEUE_ROUTE_META, REFERRER_HOME_ROUTE_META } from "./signedInRouteMeta";
import { SITE_ORIGIN } from "./siteOrigin";
export { SITE_ORIGIN };

/** MONEY-free-card-claims (D-150000, D-079): the verified-card condition every free-allowance description carries while the production mirror requires it. */
const VERIFIED_CARD = FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? " with a verified card" : "";

export type ChangeFreq = "hourly" | "daily" | "weekly" | "monthly";

export type PublicRoute = {
  /** Canonical path, no trailing slash. `/` is the home page. */
  readonly route: string;
  /** `<title>` text, without the ` — skipwait.me` suffix. */
  readonly title: string;
  /** Optional full `<title>` (no suffix added) for routes whose search title differs from their H1. */
  readonly seoTitle?: string;
  /** Optional on-page H1 when it should differ from `title` (which stays the short breadcrumb/link label). */
  readonly h1?: string;
  /** SERP description. Keep at or under 160 characters. */
  readonly description: string;
  readonly changefreq: ChangeFreq;
  readonly priority: string;
  /** Set on localized pages: drives <html lang>, the localized breadcrumb label and hreflang. */
  readonly lang?: "hi" | "es" | "pt-BR";
};

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { route: "/", title: LANDING_TITLE, description: LANDING_SUMMARY, changefreq: "daily", priority: "1.0" },
  { route: "/jobs", title: "Browse roles worth a referral", description: "Search published roles, save the ones you like, and request a private referral from a verified employee at the company.", changefreq: "daily", priority: "0.9" },
  { ...EXPLORE_ROUTE_META, changefreq: "weekly", priority: "0.7" },
  { route: "/wall", title: "Referrals offered by verified employees", description: "Roles and referral drives verified employees offer to refer for. Filter by company, role or location, see the poster's rules, and request a referral.", changefreq: "hourly", priority: "0.9" },
  { route: "/referrer", title: "Verify a work email to review private referrals", description: "Employees verify a company email once, then review private referral requests for their own company and choose whether to help.", changefreq: "weekly", priority: "0.6" },
  { route: "/refer", title: "Give a referral", seoTitle: "Give a referral: does your company allow it? | skipwait.me", description: "Before any work email: what reaches a referrer, and whether your employer lets you refer someone you haven't worked with. Referrers are never paid.", changefreq: "monthly", priority: "0.6" },
  { route: "/premium", title: "Get more referral requests", description: PREMIUM_PAGE_DESCRIPTION, changefreq: "weekly", priority: "0.7" },
  { route: "/plans", title: "Plans and pricing", description: PAID_PLANS_SENTENCE, changefreq: "weekly", priority: "0.6" },
  { route: "/pricing", title: "Pricing", description: PRICING_PAGE_DESCRIPTION, changefreq: "weekly", priority: "0.6" },
  { route: "/employer", title: "Hire: sponsor roles and find opt-in talent", description: "Sponsor roles to opt-in job seekers, unlock anonymized opt-in talent, and manage a self-serve promotion budget.", changefreq: "monthly", priority: "0.4" },
  { route: "/what-is-skipwait", title: "What is skipwait.me", seoTitle: "What is skipwait.me? A verified job referral website", description: `skipwait.me is a job referral platform where verified employees refer candidates. They decide in private. Nobody is paid. 3 free a month${VERIFIED_CARD}.`, changefreq: "monthly", priority: "0.8" },
  { route: "/for-employees", title: "Refer people at your company", seoTitle: "Refer people at your company (free, verified) | skipwait.me", description: "Verify your work email, review private referral requests for your company, and refer through its official process. Free; referrers are never paid.", changefreq: "monthly", priority: "0.6" },
  { route: "/how-to-apply-for-jobs", title: "How to apply for jobs", seoTitle: "How to apply for jobs: job boards, careers pages and referrals | skipwait.me", h1: "How to apply for jobs: boards, careers pages and referrals", description: `Where to apply for jobs, and how a referral from a verified employee fits beside job boards. Private, never paid, 3 free referrals a month${VERIFIED_CARD}.`, changefreq: "monthly", priority: "0.7" },
  { route: "/job-applying-platforms", title: "Job applying platforms", seoTitle: "Job Applying Platforms: Where to Apply and How to Get Seen | skipwait.me", h1: "Job applying platforms: where to apply, and how to get your application read", description: `The main job applying platforms, how to apply online and get read, and where a referral fits. 3 free referrals a month${VERIFIED_CARD} on skipwait.me.`, changefreq: "monthly", priority: "0.8" },
  { route: "/skipwait-vs-job-boards", title: "Referral vs job boards", seoTitle: "Job referral vs job boards: how they differ | skipwait.me", h1: "Job referral vs job boards: how they differ and when to use each", description: `Job boards list openings. A referral sends your request to a verified employee. How they differ and why use both. 3 free referrals a month${VERIFIED_CARD}.`, changefreq: "monthly", priority: "0.7" },
  { route: "/job-referral-platforms", title: "Job referral platforms", seoTitle: "Job referral websites: how to compare them | skipwait.me", h1: "Job referral websites: how to compare them and get referred in 2026", description: `How referral websites work, how they compare (verification, privacy, cost), and how skipwait.me handles each. 3 free referrals a month${VERIFIED_CARD}.`, changefreq: "monthly", priority: "0.6" },
  { route: "/choosing-a-job-referral-platform", title: "Choosing a job referral platform", description: "Four checks that separate a real referral service from a job board with extra steps, plus five red flags and a shortlist template.", changefreq: "monthly", priority: "0.6" },
  { route: "/referral-refund-rules", title: "Referral refund rules", seoTitle: "If nobody refers you: how referral refund rules work | skipwait.me", h1: "If nobody refers you: how a referral refund rule actually works", description: "Where a referral request is charged, what a wallet refund really means, and five questions to ask before you pay a referral service.", changefreq: "monthly", priority: "0.7" },
  { route: "/how-employees-refer-candidates", title: "How employees refer candidates", description: "What happens between an employee deciding to help and the candidate hearing back: what the reviewer reads, how they choose, and what you get.", changefreq: "monthly", priority: "0.6" },
  { route: "/referral-request-message-template", title: "Referral request message template", seoTitle: "Referral request message template | skipwait.me", h1: "Referral request message template", description: `A referral request message for email or LinkedIn, why each line is there, and what to leave out. ${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? `3 free referrals a month${VERIFIED_CARD}` : "Free referral requests"} on skipwait.me.`, changefreq: "monthly", priority: "0.7" },
  { route: "/how-to-ask-for-a-referral", title: "How to ask for a referral", seoTitle: "How to ask for a referral: steps and examples | skipwait.me", h1: "How to ask for a referral", description: "Five steps to ask for a job referral politely: pick a role, find the person, send a short message, make the yes easy, follow up once.", changefreq: "monthly", priority: "0.7" },
  { route: "/how-to-get-a-referral-without-knowing-anyone", title: "How to get a referral without knowing anyone", seoTitle: "Get a job referral without knowing anyone | skipwait.me", h1: "How to get a job referral when you know nobody", description: "Routes to a job referral when you know nobody at the company: shared backgrounds, referral programs, communities and verified employees.", changefreq: "monthly", priority: "0.7" },
  { route: "/linkedin-referral-message-examples", title: "LinkedIn referral message examples", seoTitle: "LinkedIn referral request message examples | skipwait.me", h1: "LinkedIn referral request messages you can copy", description: "Four LinkedIn referral request messages for different situations, how to adapt them, and a private option that avoids cold messages.", changefreq: "monthly", priority: "0.7" },
  { route: "/referral-vs-cold-application", title: "Referral vs cold application", seoTitle: "Referral vs applying cold: what changes | skipwait.me", h1: "Referral vs applying cold", description: "How a referral differs from a cold application, with one sourced statistic from the Ashby Talent Trends Report, and why to do both.", changefreq: "monthly", priority: "0.7" },
  { route: "/job-referral-platform-india", title: "Job referral platform in India", seoTitle: "Job referral platform in India | skipwait.me", h1: "Job referral platform in India", description: "Job referrals in India: employers listed, rupee pricing shown before you pay, and what stays private with verified employees.", changefreq: "monthly", priority: "0.7" },
  // I18N-es-pt-landing (wave B): the Spanish landing twin. PERF-phone-budget-2500-next: the meta copy is
  // repeated here instead of importing the whole locale landing content, which otherwise lands in the shared
  // seo chunk on every page (landingContentEs.test.ts pins the twin's own values).
  { route: "/es", lang: "es", title: "Consigue un referido de un empleado verificado", h1: "Referidos de trabajo privados. Una vía más humana.", description: "skipwait.me es una plataforma de referidos de empleo donde empleados verificados refieren candidatos.", changefreq: "daily", priority: "1.0" },
  // I18N-es-pt-landing (wave C): the Brazilian Portuguese landing twin.
  { route: "/pt-br", lang: "pt-BR", title: "Consiga uma indicação de um funcionário verificado", h1: "Indicações de emprego privadas. Um caminho mais humano.", description: "Uma indicação pode aumentar suas chances de conseguir uma entrevista. skipwait.me é uma plataforma onde funcionários verificados indicam candidatos.", changefreq: "daily", priority: "1.0" },
  { route: "/hi/job-referral-kaise-maange", lang: "hi", title: "नौकरी रेफरल कैसे मांगें", seoTitle: "नौकरी के लिए रेफरल कैसे मांगें: आसान तरीका और मैसेज टेम्पलेट", h1: "नौकरी रेफरल कैसे मांगें", description: "नौकरी के लिए रेफरल कैसे मांगें: पद चुनें, सही व्यक्ति से पूछें, छोटा मैसेज भेजें और 3 दिन बाद फॉलो-अप करें। मैसेज टेम्पलेट के साथ।", changefreq: "monthly", priority: "0.6" },
  { route: "/hi/job-referral-platform", lang: "hi", title: "जॉब रेफरल प्लेटफॉर्म", seoTitle: "जॉब रेफरल प्लेटफॉर्म क्या है और कैसे चुनें", h1: "जॉब रेफरल प्लेटफॉर्म", description: "जॉब रेफरल प्लेटफॉर्म चुनने से पहले चार जांच: रेफर करने वाला सच में कंपनी में है या नहीं, क्या दिखता है, पैसे कब जाते हैं, और खतरे के संकेत।", changefreq: "monthly", priority: "0.6" },
  { route: "/es/como-pedir-un-referido", lang: "es", title: "Cómo pedir un referido", seoTitle: "Cómo pedir un referido de trabajo: pasos y plantilla de mensaje", h1: "Cómo pedir un referido", description: "Cómo pedir un referido de trabajo: elige un puesto, pregunta a la persona adecuada, envía un mensaje corto y da seguimiento a los 3 días. Con plantilla.", changefreq: "monthly", priority: "0.6" },
  { route: "/es/elegir-plataforma-de-referidos", lang: "es", title: "Plataforma de referidos", seoTitle: "Qué es una plataforma de referidos y cómo elegirla", h1: "Plataforma de referidos", description: "Cuatro comprobaciones antes de elegir una plataforma de referidos: si el revisor trabaja ahí, qué se ve, cuándo se cobra y las señales de alerta.", changefreq: "monthly", priority: "0.6" },
  { route: "/pt-br/como-pedir-uma-indicacao", lang: "pt-BR", title: "Como pedir uma indicação", seoTitle: "Como pedir uma indicação de emprego: passos e modelo de mensagem", h1: "Como pedir uma indicação", description: "Como pedir uma indicação de emprego: escolha a vaga, pergunte à pessoa certa, envie uma mensagem curta e acompanhe após 3 dias. Com modelo de mensagem.", changefreq: "monthly", priority: "0.6" },
  { route: "/pt-br/como-escolher-plataforma-de-indicacoes", lang: "pt-BR", title: "Plataforma de indicações", seoTitle: "O que é uma plataforma de indicações e como escolher", h1: "Plataforma de indicações", description: "Quatro verificações antes de escolher uma plataforma de indicações: se o avaliador trabalha lá, o que fica visível, quando se cobra e sinais de alerta.", changefreq: "monthly", priority: "0.6" },
  // MOBILE-landing-choice (D-414 rule 5): listed (sitemap, prerender) only while MOBILE_LANDING_V2 is on.
  ...(MOBILE_LANDING_V2 ? [{ route: "/how-it-works", title: HOW_IT_WORKS.title, description: HOW_IT_WORKS.description, changefreq: "monthly", priority: "0.6" } satisfies PublicRoute] : []),
  // QUALITY-public-agent-read (D-528, D-443): public pages that had no HTML of their own and served the home shell.
  { route: "/help", title: "Help", description: "Answers about referral requests, work-email verification, plans, payments and privacy at skipwait.me, with a support contact when you are stuck.", changefreq: "monthly", priority: "0.4" },
  { route: "/guidelines", title: "Guidelines", description: "How seekers and referrers treat each other on skipwait.me: no money between them, honest requests, respectful passes, zero tolerance for scams.", changefreq: "monthly", priority: "0.3" },
  { route: "/safety", title: "Safety", description: "How skipwait.me keeps your referral private: your name and files stay hidden until a verified employee accepts, and how to report or block someone.", changefreq: "monthly", priority: "0.3" },
  { route: "/report", title: "Report or block", description: "Report a problem or block someone on skipwait.me. Reporting is confidential and the other person is never told who reported them.", changefreq: "monthly", priority: "0.2" },
  { route: "/suggest-company", title: "Suggest a company", description: "Ask skipwait.me to add a company you want to see. Name the company and its website; suggestions are reviewed before any page or role appears.", changefreq: "monthly", priority: "0.2" },
  { route: "/for-companies", title: "For companies", description: "How employer accounts work on skipwait.me: labelled Featured listings, opt-in anonymized talent, and no buying referrals or ranking of people.", changefreq: "monthly", priority: "0.4" },
  { route: "/developers", title: "Developers", description: "Connect an AI assistant with MCP or build with the skipwait.me API: personal tokens, your approval on every request, same rules and costs as people.", changefreq: "monthly", priority: "0.4" },
  { route: "/app-states", title: "App states", description: "A reference gallery of skipwait.me edge states: offline, slow connection, empty and error screens, and what stays saved on your device.", changefreq: "monthly", priority: "0.2" },
  { route: "/emails", title: "Email previews", description: "Every email skipwait.me sends: work-email codes, password resets, referral request updates and receipts, and what each one contains.", changefreq: "monthly", priority: "0.3" },
  { route: "/about", title: "About us", description: "skipwait.me connects job seekers with verified employees who can refer them for a specific role at their company. What we do, what we sell, and who runs it.", changefreq: "monthly", priority: "0.4" },
  { route: "/contact", title: "Contact us", description: "Questions about a payment, a referral request, or your account? Email us and a person will reply.", changefreq: "monthly", priority: "0.4" },
  { route: "/support", title: "Support", description: "Most questions are answered by a screen you already have access to. Money, verification, or data questions reach an administrator.", changefreq: "monthly", priority: "0.3" },
  { route: "/status", title: "Service status", description: "Current skipwait.me service status for search, sign-in, requests, email codes and payments, with 30 days of incidents, readable without JavaScript.", changefreq: "hourly", priority: "0.3" },
  { route: "/privacy", title: "Privacy & trust", description: "How skipwait.me keeps a referral private: company-matched visibility, documents that stay private, and the controls your account gives you.", changefreq: "monthly", priority: "0.3" },
  { route: "/account-deletion", title: "Delete your account", description: "Delete your SkipWait account and its data yourself from Settings: what is deleted, what is kept, and how to get help if you cannot sign in.", changefreq: "monthly", priority: "0.3" },
  { route: "/terms", title: "Terms of Service", description: "What skipwait.me does, what you agree to when you use it, and what we will never promise.", changefreq: "monthly", priority: "0.3" },
  { route: "/refunds", title: "Refunds & Cancellation", description: "Credits are reserved, not spent, until a Referrer acts. Subscriptions stop at the end of the cycle you already paid for.", changefreq: "monthly", priority: "0.3" },
  { route: "/cancellations", title: "Cancellation Policy", description: "How to cancel a referral request, a paid plan, or a credit purchase, and when any money comes back.", changefreq: "monthly", priority: "0.3" },
  { route: "/shipping", title: "Shipping & Delivery", description: "skipwait.me sells referral credits and plan subscriptions. They are delivered to your account online, usually within seconds of payment.", changefreq: "monthly", priority: "0.3" },
];

/**
 * QUALITY-public-agent-read (D-528, D-443): private entry pages (sign-in, work-email
 * verification, password reset, reviewer sign-in, the offline screen and the newer
 * released entry pages: company claim, circles, candidate search and the public
 * referrals link). Each gets its own plain HTML (title, canonical, h1, facts and
 * matching JSON-LD) so a fetch without JavaScript reads the page it asked for,
 * while `noindex` and their absence from the sitemap keep them out of the public index.
 */
export const ENTRY_ROUTES: readonly PublicRoute[] = [
  { route: "/sign-in", title: "Sign in", description: "Sign in to skipwait.me to find or give a referral: seekers use a personal email or Google, referrers use their work email and a one-time code.", changefreq: "monthly", priority: "0.2" },
  { route: "/verify", title: "Verify your work email", description: "Referrers verify a company email with a one-time code before they review referral requests, then choose the roles and requests they can take.", changefreq: "monthly", priority: "0.2" },
  { route: "/reviewer-sign-in", title: "Reviewer sign in", description: "Sign in with a demo review account for website and payment review. These accounts hold demo data only, and this page is not listed in search.", changefreq: "monthly", priority: "0.1" },
  { route: "/forgot-password", title: "Forgot password", description: "Ask skipwait.me to send a password reset link to the email you use for your account.", changefreq: "monthly", priority: "0.1" },
  { route: "/reset-password", title: "Reset password", description: "Choose a new password for your skipwait.me account. A reset link works for one hour, once.", changefreq: "monthly", priority: "0.1" },
  { route: "/offline", title: "Offline", description: "When skipwait.me is offline: reconnect, then retry. What stays saved on your device while the connection is down.", changefreq: "monthly", priority: "0.1" },
  // QUALITY-newer-routes-identity (D-1054): released entry routes added after QUALITY-public-agent-read.
  { route: "/company/claim", title: "Claim your company", description: "See aggregate referral activity for your company: referral requests answered, usual first-reply time and verified employees. Free to claim, no seeker names.", changefreq: "monthly", priority: "0.2" },
  { route: "/circles", title: "Circles", description: "Create or join a private circle for alumni, a cohort or a laid-off team. Members see aggregate company coverage only, never who works where or is job-hunting.", changefreq: "monthly", priority: "0.2" },
  { route: "/referrer/find-candidates", title: "Find candidates", description: "Verified employees search opted-in people at their own company by job facts and send one interest for a role. Anonymous cards: no name, photo, email or resume.", changefreq: "monthly", priority: "0.2" },
  { route: "/referrer/wall-link", title: "Public link", description: "One opt-in, revocable public page listing the roles you refer for at your company. Off by default; nothing is posted for you.", changefreq: "monthly", priority: "0.2" },
  // QUALITY-signed-in-routes-identity (D-1082): the remaining static signed-in routes. Each gets its own
  // plain HTML (title, canonical, h1, facts and matching JSON-LD) with noindex, follow, out of the sitemap.
  // /review and /drives are not routed screens (404 on live, absent from App.tsx and KNOWN_ROUTE_PATTERNS).
  { route: "/requests", title: "My referrals", description: "Track every referral request you sent: pending, accepted, referred and closed, with the real status and next step.", changefreq: "monthly", priority: "0.1" },
  { route: "/billing", title: "Billing", description: "See your plan, payment history and cancellation options, and manage the referral requests on your account.", changefreq: "monthly", priority: "0.1" },
  { route: "/settings", title: "Settings", description: "Choose your region and how skipwait.me reaches you, then control what the account keeps and who can find you.", changefreq: "monthly", priority: "0.1" },
  { route: "/inbox", title: "Inbox", description: "Read and reply to referral conversations and updates. Names stay private until a referrer accepts.", changefreq: "monthly", priority: "0.1" },
  { route: "/skippy", title: "Skippy", description: "Get your referral request ready with Skippy: compare your resume with the job, draft your note and confirm every skill before saving.", changefreq: "monthly", priority: "0.1" },
  { route: "/verified-history", title: "Verified work history", description: "Each company you proved with a work-email code, with the dates of that proof. Private by default, shareable by link.", changefreq: "monthly", priority: "0.1" },
  { route: "/ask", title: "Ask for a referral", description: "Ask a verified employee for a referral. Your name and resume stay private until one accepts.", changefreq: "monthly", priority: "0.1" },
  { route: "/start", title: "Start a referral request", description: "Paste a job link to start a private referral request. We match it to the company, then your resume comes next.", changefreq: "monthly", priority: "0.1" },
  { route: "/landed", title: "Landed", description: "Say thanks to the referrer who helped you land the role, and choose whether to hold the door for the next person.", changefreq: "monthly", priority: "0.1" },
  { route: "/share", title: "Share", description: "Share one personal link with a friend, and bring a verified employee to earn extra referral requests.", changefreq: "monthly", priority: "0.1" },
  // GROUP-buyer-ui (D-826): listed (prerender) only while the Group Plan pages are on (shared/groupPlanPages.ts).
  ...(GROUP_PLAN_PAGES_ENABLED ? [{ route: "/groups", title: "Group plans", description: "Buy and manage referral seats for your candidates, with every send waiting for the candidate's own approval.", changefreq: "monthly", priority: "0.1" } satisfies PublicRoute] : []),
  { route: "/post-opportunity", title: "Post an opportunity", description: "Verified employees share a company opportunity: role, location, link and optional rules a seeker answers before asking.", changefreq: "monthly", priority: "0.1" },
  { route: "/referrer/impact", title: "Your impact", description: "Accepted referrals, pending decisions and private messages in one private view. Referrers are never paid.", changefreq: "monthly", priority: "0.1" },
  { route: "/messages", title: "Messages", description: "Your chats with referrers and seekers. Messages open after acceptance, and you can leave a conversation at any time.", changefreq: "monthly", priority: "0.1" },
  { route: "/notifications", title: "Notifications", description: "Replies, accepted referral requests and allowance updates land here once you sign in.", changefreq: "monthly", priority: "0.1" },
  { route: "/onboarding", title: "Get ready to ask", description: "Pick the roles you target, add your resume, show your work and say where you can work, so your referral request is ready.", changefreq: "monthly", priority: "0.1" },
  { route: "/profile", title: "Profile", description: "Choose what referrers see about you: your headline, the work you show and how you can be discovered.", changefreq: "monthly", priority: "0.1" },
  { route: "/radar", title: "My radar", description: "Companies you chose, what is new there, and how you can reach them.", changefreq: "monthly", priority: "0.1" },
  { route: "/warm-paths", title: "Warm paths", description: "See who you already know at companies on skipwait.me and copy a message to send yourself. Your list is read in this browser and never uploaded.", changefreq: "monthly", priority: "0.1" },
  { route: "/work", title: "My work", description: "Add a case study, project, article or code, then pin your best so it leads your profile. You choose who sees each piece.", changefreq: "monthly", priority: "0.1" },
  { route: "/wallet", title: "Wallet", description: "Your wallet now opens Plans, where you can see your referral balance and plan options.", changefreq: "monthly", priority: "0.1" },
  { route: "/request", title: "Start a request", description: "Start a referral request with the job link you shared. We keep only the hand-off fields and take you to the request form.", changefreq: "monthly", priority: "0.1" },
  { route: "/thread", title: "Inbox", description: "Your referral conversations and updates, the same inbox as /inbox.", changefreq: "monthly", priority: "0.1" },
  { route: "/invite", title: "Invite", description: "Send your personal invite link or name a company you want on skipwait.me. They choose whether to verify and help.", changefreq: "monthly", priority: "0.1" },
  { route: "/admin-review", title: "Admin review", description: "Decide what's waiting: reports, enrollments and company submissions, with the evidence and a required note saved with each decision.", changefreq: "monthly", priority: "0.1" },
  { route: "/approve", title: "Approve assistant actions", description: "Review each referral or paid tool your assistant prepares before anything is sent or spent.", changefreq: "monthly", priority: "0.1" },
  { route: "/assistants", title: "Connected assistants", description: "Use skipwait.me from ChatGPT, Claude and your own tools. You stay in control of every referral.", changefreq: "monthly", priority: "0.1" },
  { route: "/agents", title: "Agents", description: "Give your own AI assistant limited, expiring access. It may look up companies and prices, draft referrals and ask you to approve each send.", changefreq: "monthly", priority: "0.1" },
  { route: "/connect-assistant", title: "Connect assistant", description: "Check the permissions, the account and the return address before connecting your assistant to skipwait.me.", changefreq: "monthly", priority: "0.1" },
  { route: "/developer-console", title: "Developer console", description: "Register your app, manage credentials and webhooks, and submit it for review to go live with a verified badge.", changefreq: "monthly", priority: "0.1" },
  { route: "/alerts", title: "Alerts", description: "See what needs you: replies, accepted referral requests and allowance updates, plus watched companies and job alerts.", changefreq: "monthly", priority: "0.1" },
  { route: "/referral-proof", title: "Referral proof", description: "Share proof of a real referral. Both people must agree before the link shows the company, role and date.", changefreq: "monthly", priority: "0.1" },
  { route: "/share-target", title: "Share to skipwait.me", description: "That share didn't include a job link. Paste the link in the request form to start a referral request.", changefreq: "monthly", priority: "0.1" },
  // GROUP-buyer-ui (D-826): listed (prerender) only while the Group Plan pages are on (shared/groupPlanPages.ts).
  ...(GROUP_PLAN_PAGES_ENABLED ? [{ route: "/groups/claim", title: "Claim your seat", description: "Claim the referral seat bought for you. Only you can claim it with your own account, and every send still needs your approval.", changefreq: "monthly", priority: "0.1" } satisfies PublicRoute] : []),
  // GROUP-buyer-ui (D-826): listed (prerender) only while the Group Plan pages are on (shared/groupPlanPages.ts).
  ...(GROUP_PLAN_PAGES_ENABLED ? [{ route: "/groups/permissions", title: "Group Plan permissions", description: "Choose whether a buyer may prepare referral proposals for you to review. They never see your documents or send anything until you approve.", changefreq: "monthly", priority: "0.1" } satisfies PublicRoute] : []),
  { route: "/drives/new", title: "Create a referral drive", description: "Share 1–10 roles your team is hiring for on a public page open for 30 days. No payment, bonus or guaranteed referral is offered.", changefreq: "monthly", priority: "0.1" },
  { route: "/employer/billing", title: "Employer billing", description: "Control what you spend on sponsored roles and opt-in talent. Nothing is ever for sale about a referral request.", changefreq: "monthly", priority: "0.1" },
  { route: "/employer/opportunities", title: "Sponsor a role", description: "A featured listing is labeled as paid and sits in its own slot — never above employee posts, and never inside a referral request.", changefreq: "monthly", priority: "0.1" },
  { route: "/employer/talent", title: "Meet opt-in talent", description: "Search people who opted in by skill, headline or place. You only ever see people who chose to be found.", changefreq: "monthly", priority: "0.1" },
  // QUALITY-referrer-routes-identity (D-PENDING): the referrer journey's review, home and setup pages.
  { ...QUEUE_ROUTE_META, changefreq: "monthly", priority: "0.2" },
  { ...REFERRER_HOME_ROUTE_META, changefreq: "monthly", priority: "0.2" },
  { route: "/referrer-setup", title: "Referrer setup", description: "Choose the roles and levels you can review, a monthly request limit and whether to get new-request emails. Change or pause them at any time.", changefreq: "monthly", priority: "0.2" },
];

export const PUBLIC_ROUTE_BY_PATH: ReadonlyMap<string, PublicRoute> = new Map([...PUBLIC_ROUTES, ...ENTRY_ROUTES].map(route => [route.route, route]));

export function publicRoute(path: string): PublicRoute | undefined {
  return PUBLIC_ROUTE_BY_PATH.get(path);
}

/** The home page keeps its trailing slash: `https://skipwait.me/`, not the bare origin. */
export function canonicalUrl(path: string): string {
  return path === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${path}`;
}

export type Breadcrumb = { label: string; path: string };

/**
 * `Home > Page` for every public route. The public tree is flat, so the trail
 * never invents a section that does not exist as a page of its own.
 */
/**
 * The localized landing a locale's breadcrumb "home" crumb points to. Wave C flips pt-BR to "/pt-br".
 *
 * I18N-hi-breadcrumb-home (owner, 27 Dec 2026): Hindi deliberately falls through to "/". Hindi has
 * guides under /hi/* and no landing at /hi, so the crumb labelled होम on a Hindi guide lands on the
 * English home. That mismatch is left in place on purpose, and every fix available is worse than it:
 * there is no Hindi home to point at, building one is scope nobody asked for, and relabelling the crumb
 * in English on a Hindi page trades a wrong destination for a wrong word. Do not "fix" this by
 * returning "/hi" - that route 404s, and a 404 is worse than an English page. It resolves itself if a
 * Hindi landing is ever built, which is the only change that should move this line.
 */
export function localeHomeFor(lang: PublicRoute["lang"]): string {
  if (lang === "es") return "/es";
  if (lang === "pt-BR") return "/pt-br";
  return "/";
}

export function breadcrumbsFor(route: PublicRoute): readonly Breadcrumb[] {
  // A locale home, like the home page, has nothing above it in the trail.
  if (route.route === "/" || (route.lang !== undefined && route.route === localeHomeFor(route.lang))) return [];
  const home: Record<NonNullable<PublicRoute["lang"]>, string> = { hi: "होम", es: "Inicio", "pt-BR": "Início" };
  return [
    { label: route.lang ? home[route.lang] : "Home", path: route.lang ? localeHomeFor(route.lang) : "/" },
    { label: route.title, path: route.route },
  ];
}

/**
 * BreadcrumbList structured data for one route, or undefined for the home page
 * (a single-item trail is not worth marking up).
 */
export function breadcrumbJsonLd(path: string): Record<string, unknown> | undefined {
  const route = publicRoute(path);
  if (!route) return undefined;
  const trail = breadcrumbsFor(route);
  if (trail.length < 2) return undefined;
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.label,
      item: canonicalUrl(crumb.path),
    })),
  };
}