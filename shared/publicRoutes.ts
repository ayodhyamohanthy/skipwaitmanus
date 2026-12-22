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
import { HOW_IT_WORKS, LANDING_SUMMARY, LANDING_TITLE, MOBILE_LANDING_V2 } from "./landingContent";
import { LANDING_ES } from "./landingContentEs";
import { LANDING_PT_BR } from "./landingContentPtBr";
import { PAID_PLANS_SENTENCE, PREMIUM_PAGE_DESCRIPTION, PRICING_PAGE_DESCRIPTION } from "./moneyCopy";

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

export const SITE_ORIGIN = "https://skipwait.me";

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { route: "/", title: LANDING_TITLE, description: LANDING_SUMMARY, changefreq: "daily", priority: "1.0" },
  { route: "/jobs", title: "Browse roles worth a referral", description: "Search published roles, save the ones you like, and request a private referral from a verified employee at the company.", changefreq: "daily", priority: "0.9" },
  { route: "/explore", title: "Explore companies", description: "Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle.", changefreq: "weekly", priority: "0.7" },
  { route: "/wall", title: "Referrals offered by verified employees", description: "Roles and referral drives verified employees offer to refer for. Filter by company, role or location, see the poster's rules, and request a referral.", changefreq: "hourly", priority: "0.9" },
  { route: "/referrer", title: "Verify a work email to review private referrals", description: "Employees verify a company email once, then review private referral requests for their own company and choose whether to help.", changefreq: "weekly", priority: "0.6" },
  { route: "/refer", title: "Give a referral", seoTitle: "Give a referral: does your company allow it? | skipwait.me", description: "Before any work email: what reaches a referrer, and whether your employer lets you refer someone you haven't worked with. Referrers are never paid.", changefreq: "monthly", priority: "0.6" },
  { route: "/premium", title: "Get more referral requests", description: PREMIUM_PAGE_DESCRIPTION, changefreq: "weekly", priority: "0.7" },
  { route: "/plans", title: "Plans and pricing", description: PAID_PLANS_SENTENCE, changefreq: "weekly", priority: "0.6" },
  { route: "/pricing", title: "Pricing", description: PRICING_PAGE_DESCRIPTION, changefreq: "weekly", priority: "0.6" },
  { route: "/employer", title: "Hire: sponsor roles and find opt-in talent", description: "Sponsor roles to opt-in job seekers, unlock anonymized opt-in talent, and manage a self-serve promotion budget.", changefreq: "monthly", priority: "0.4" },
  { route: "/what-is-skipwait", title: "What is skipwait.me", seoTitle: "What is skipwait.me? A verified job referral website", description: "skipwait.me is a job referral platform where verified employees refer candidates. They decide on a private request. Nobody is paid. 3 free a month.", changefreq: "monthly", priority: "0.8" },
  { route: "/for-employees", title: "Refer people at your company", seoTitle: "Refer people at your company (free, verified) | skipwait.me", description: "Verify your work email, review private referral requests for your company, and refer through its official process. Free; referrers are never paid.", changefreq: "monthly", priority: "0.6" },
  { route: "/how-to-apply-for-jobs", title: "How to apply for jobs", seoTitle: "How to apply for jobs: job boards, careers pages and referrals | skipwait.me", h1: "How to apply for jobs: boards, careers pages and referrals", description: "Where to apply for jobs, and how a referral from a verified employee fits next to job boards. Private, never paid, 3 free referrals a month.", changefreq: "monthly", priority: "0.7" },
  { route: "/job-applying-platforms", title: "Job applying platforms", seoTitle: "Job Applying Platforms: Where to Apply and How to Get Seen | skipwait.me", h1: "Job applying platforms: where to apply, and how to get your application read", description: "The main types of job applying platforms, how to apply online and get read, and where a referral fits. 3 free referrals a month on skipwait.me.", changefreq: "monthly", priority: "0.8" },
  { route: "/skipwait-vs-job-boards", title: "Referral vs job boards", seoTitle: "Job referral vs job boards: how they differ | skipwait.me", h1: "Job referral vs job boards: how they differ and when to use each", description: "A job board lists openings. A referral routes your request to a verified employee. How they differ, and why to use both. 3 free referrals a month.", changefreq: "monthly", priority: "0.7" },
  { route: "/job-referral-platforms", title: "Job referral platforms", seoTitle: "Job referral websites: how to compare them | skipwait.me", h1: "Job referral websites: how to compare them and get referred in 2026", description: "How job referral websites work, how to compare them (verified employees, privacy, cost), and how skipwait.me handles each. 3 free referrals a month.", changefreq: "monthly", priority: "0.6" },
  { route: "/choosing-a-job-referral-platform", title: "Choosing a job referral platform", description: "Four checks that separate a real referral service from a job board with extra steps, plus five red flags and a shortlist template.", changefreq: "monthly", priority: "0.6" },
  { route: "/how-employees-refer-candidates", title: "How employees refer candidates", description: "What happens between an employee deciding to help and the candidate hearing back: what the reviewer reads, how they choose, and what you get.", changefreq: "monthly", priority: "0.6" },
  { route: "/referral-request-message-template", title: "Referral request message template", seoTitle: "Referral request message template | skipwait.me", h1: "Referral request message template", description: "A short referral request message to copy for email or LinkedIn, why each line is there, and what to leave out. Free referral requests on skipwait.me.", changefreq: "monthly", priority: "0.7" },
  { route: "/how-to-ask-for-a-referral", title: "How to ask for a referral", seoTitle: "How to ask for a referral: steps and examples | skipwait.me", h1: "How to ask for a referral", description: "Five steps to ask for a job referral politely: pick a role, find the person, send a short message, make the yes easy, follow up once.", changefreq: "monthly", priority: "0.7" },
  { route: "/how-to-get-a-referral-without-knowing-anyone", title: "How to get a referral without knowing anyone", seoTitle: "Get a job referral without knowing anyone | skipwait.me", h1: "How to get a job referral when you know nobody", description: "Routes to a job referral when you know nobody at the company: shared backgrounds, referral programs, communities and verified employees.", changefreq: "monthly", priority: "0.7" },
  { route: "/linkedin-referral-message-examples", title: "LinkedIn referral message examples", seoTitle: "LinkedIn referral request message examples | skipwait.me", h1: "LinkedIn referral request messages you can copy", description: "Four LinkedIn referral request messages for different situations, how to adapt them, and a private option that avoids cold messages.", changefreq: "monthly", priority: "0.7" },
  { route: "/referral-vs-cold-application", title: "Referral vs cold application", seoTitle: "Referral vs applying cold: what changes | skipwait.me", h1: "Referral vs applying cold", description: "How a referral differs from a cold application, with one sourced statistic from the Ashby Talent Trends Report, and why to do both.", changefreq: "monthly", priority: "0.7" },
  { route: "/job-referral-platform-india", title: "Job referral platform in India", seoTitle: "Job referral platform in India | skipwait.me", h1: "Job referral platform in India", description: "Job referrals in India: employers listed, rupee pricing shown before you pay, and what stays private with verified employees.", changefreq: "monthly", priority: "0.7" },
  // I18N-es-pt-landing (wave B): the Spanish landing twin. Meta copy comes from the twin file.
  { route: "/es", lang: "es", title: LANDING_ES.title, h1: LANDING_ES.h1, description: LANDING_ES.summary, changefreq: "daily", priority: "1.0" },
  // I18N-es-pt-landing (wave C): the Brazilian Portuguese landing twin.
  { route: "/pt-br", lang: "pt-BR", title: LANDING_PT_BR.title, h1: LANDING_PT_BR.h1, description: LANDING_PT_BR.summary, changefreq: "daily", priority: "1.0" },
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
  { route: "/company/claim", title: "Claim your company", description: "See aggregate referral activity for your company: asks answered, usual first-reply time and verified employees. Free to claim, with no seeker names or resumes.", changefreq: "monthly", priority: "0.2" },
  { route: "/circles", title: "Circles", description: "Create or join a private circle for alumni, a cohort or a laid-off team. Members see aggregate company coverage only, never who works where or is job-hunting.", changefreq: "monthly", priority: "0.2" },
  { route: "/referrer/find-candidates", title: "Find candidates", description: "Verified employees search opted-in people at their own company by job facts and send one interest for a role. Anonymous cards: no name, photo, email or resume.", changefreq: "monthly", priority: "0.2" },
  { route: "/referrer/wall-link", title: "Public link", description: "One opt-in, revocable public page listing the roles you refer for at your company. Off by default; nothing is posted for you.", changefreq: "monthly", priority: "0.2" },
  // QUALITY-referrer-routes-identity (D-PENDING): the referrer journey's review, home and setup pages.
  { route: "/queue", title: "Referral queue", description: "Review private referral requests for your company: read the role, the note and the resume, then accept or pass privately. Names stay hidden until you accept.", changefreq: "monthly", priority: "0.2" },
  { route: "/referrer-home", title: "Referrer home", description: "Your referral requests waiting for review, your monthly capacity and your private record. Verified employees choose who to help; referrers are never paid.", changefreq: "monthly", priority: "0.2" },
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
/** The localized landing a locale's breadcrumb "home" crumb points to. Wave C flips pt-BR to "/pt-br". */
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