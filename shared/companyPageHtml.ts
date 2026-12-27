// AGENT-READ-company-pages (D-443, D-445): the HTML a plain fetch of /explore/<slug> receives, so
// search engines, AI assistants and agents that do not run our JavaScript read the company's real
// facts instead of the home page. The app still mounts over it for people. Pure: the Pages Function
// (functions/explore/[slug].ts) supplies the shell and the live API answers, and tests call it directly.
import { z } from "zod";
import { noReferrerYetExplainer, referrerPresenceLabel } from "./referrerPresenceCopy";
import { companyDetailResponseSchema, type CompanyDetailResponse } from "./companies";
import { REFERRAL_BONUS_HONESTY } from "./moneyCopy";
import { formatBonus, publicBonusSchema, type PublicBonus } from "./referralBonus";

export const COMPANY_PAGE_SLUG = /^[a-z0-9-]{1,48}$/;
/** At most this many job links in the HTML; the page itself loads the rest. */
export const COMPANY_PAGE_JOB_LIMIT = 20;

/** Only the company fields the page states; extra API fields are ignored, missing ones refuse the render. */
export const companyPageCompanySchema = z.object({
  slug: z.string().regex(COMPANY_PAGE_SLUG),
  name: z.string().min(1).max(160),
  industry: z.string().max(160).optional().default(""),
  location: z.string().max(160).optional().default(""),
  blurb: z.string().max(600).optional().default(""),
  domains: z.array(z.string().min(1).max(253)).max(20).optional().default([]),
  referrerPresence: z.enum(["present", "none"]).optional(),
});
export type CompanyPageCompany = z.infer<typeof companyPageCompanySchema>;

export const companyPageJobSchema = z.object({
  title: z.string().min(1).max(300),
  locations: z.array(z.string().max(120)).max(20).default([]),
  applyUrl: z.string().url(),
  publishedAt: z.string().nullable().optional(),
});
export type CompanyPageJob = z.infer<typeof companyPageJobSchema>;

/** The jobs part of `GET /api/companies/:slug/jobs`; anything unparseable is treated as "no list". */
export const companyPageJobsSchema = z.object({ jobs: z.array(z.unknown()) }).transform(value => value.jobs.flatMap(job => {
  const parsed = companyPageJobSchema.safeParse(job);
  return parsed.success && /^https:\/\//.test(parsed.data.applyUrl) ? [parsed.data] : [];
}));

/** RULES-ask (D-517): a post's public rules, as the company page renders them for readers without JavaScript. */
export const companyPageOpeningSchema = z.object({
  id: z.number().int().positive(),
  roleTitle: z.string().min(1).max(300),
  rules: z.array(z.object({ kind: z.enum(["check", "ask"]), text: z.string().min(1).max(140) })).max(5).nullable().optional(),
});
export type CompanyPageOpening = z.infer<typeof companyPageOpeningSchema>;

/** The openings part of `GET /api/companies/:slug/opportunities`; unparseable rows are left out, never guessed. */
export const companyPageOpeningsSchema = z.object({ opportunities: z.array(z.unknown()) }).transform(value => value.opportunities.flatMap(opening => {
  const parsed = companyPageOpeningSchema.safeParse(opening);
  return parsed.success ? [parsed.data] : [];
}));

const SITE = "https://skipwait.me";
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
/** JSON inside <script> must not be able to close the tag. */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

export function companyPageTitle(company: CompanyPageCompany): string {
  return `How to get a referral at ${company.name}`;
}

export function companyPageDescription(company: CompanyPageCompany): string {
  const lead = `Request a private job referral from verified ${company.name} employees on skipwait.me.`;
  const tail = company.referrerPresence === "none"
    ? " Your request goes to them as they join, and nothing is spent until one can see it."
    : " Employees decide, are never paid, and refer through their employer's own process.";
  return (lead + tail).slice(0, 300);
}

function postedDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** RULES-ask (D-517): the post's rules, readable without JavaScript, before any request is opened. */
function openingRulesHtml(opening: CompanyPageOpening): string {
  const rules = opening.rules ?? [];
  if (rules.length === 0) return "";
  const count = `${rules.length} ${rules.length === 1 ? "rule" : "rules"} before you ask`;
  return `<p>${escapeHtml(count)}</p><ol>${rules.map(rule => `<li>${escapeHtml(rule.text)} (${rule.kind === "check" ? "confirm" : "answer"})</li>`).join("")}</ol>`;
}

/** The checked date as the client line prints it: "1 Dec 2026" in UTC (dmy with year). */
function bonusCheckedDay(checkedAt: string): string | null {
  const date = new Date(checkedAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).formatToParts(date);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}`;
}

/**
 * AGENT-READ-company-bonus (D-443, D-374): the employer's published referral-programme fact, the same facts the
 * client line shows. The caller decides freshness and source-domain validity; a malformed shape prints nothing.
 */
function bonusHtml(company: CompanyPageCompany, bonus: PublicBonus | null): string {
  const parsed = publicBonusSchema.safeParse(bonus);
  if (!parsed.success) return "";
  const value = parsed.data;
  if (!/^https:\/\//.test(value.sourceUrl)) return "";
  const day = bonusCheckedDay(value.checkedAt);
  const scope = value.scopeNote ? ` (${escapeHtml(value.scopeNote)})` : "";
  const source = `<a href="${escapeHtml(value.sourceUrl)}" rel="nofollow noopener">${escapeHtml(value.sourceHost)}</a>`;
  const checked = day ? ` · checked ${escapeHtml(day)}` : "";
  return `<p>${escapeHtml(company.name)}&#39;s own referral programme: ${escapeHtml(formatBonus(value))}${scope} · source ${source}${checked}. ${escapeHtml(REFERRAL_BONUS_HONESTY)}</p>`;
}

export function companyPageMarkup(company: CompanyPageCompany, jobs: readonly CompanyPageJob[] | null, openings: readonly CompanyPageOpening[] | null = null, bonus: PublicBonus | null = null): string {
  const name = escapeHtml(company.name);
  const slug = encodeURIComponent(company.slug);
  const facts = [company.industry, company.location].filter(Boolean).map(escapeHtml).join(" · ");
  const presence = company.referrerPresence === "present"
    ? `<p>Verified employees of ${name} have joined skipwait.me and can review referral requests.</p>`
    : company.referrerPresence === "none"
      ? `<p>${escapeHtml(referrerPresenceLabel("none", company.name))}.</p><p>${escapeHtml(noReferrerYetExplainer(company.name))}</p>`
      : "";
  const shown = (jobs ?? []).slice(0, COMPANY_PAGE_JOB_LIMIT);
  const jobsHtml = jobs === null
    ? `<p>Open jobs load from ${name}’s careers site on this page.</p>`
    : shown.length === 0
      ? `<p>No open jobs are listed from ${name}’s careers site right now. You can still request a referral with a job link.</p>`
      : `<ul>${shown.map(job => {
        const where = job.locations.filter(Boolean).map(escapeHtml).join(" · ");
        const day = postedDay(job.publishedAt);
        return `<li><a href="${escapeHtml(job.applyUrl)}" rel="nofollow noopener">${escapeHtml(job.title)}</a>${where ? ` — ${where}` : ""}${day ? ` · posted ${day}` : ""}</li>`;
      }).join("")}</ul>${(jobs?.length ?? 0) > shown.length ? `<p>More jobs are listed on this page.</p>` : ""}`;
  const openingsHtml = openings === null || openings.length === 0
    ? ""
    : `<h2>Roles shared by verified employees</h2><ul>${openings.map(opening => `<li><p>${escapeHtml(opening.roleTitle)}</p>${openingRulesHtml(opening)}</li>`).join("")}</ul>`;
  return `<main data-skipwait-snapshot="company"><nav aria-label="Breadcrumb"><a href="/">skipwait.me</a> › <a href="/explore">Companies</a> › ${name}</nav>`
    + `<h1>How to get a referral at ${name}.</h1>${company.blurb ? `<p>${escapeHtml(company.blurb)}</p>` : ""}${facts ? `<p>${facts}</p>` : ""}${presence}${bonusHtml(company, bonus)}`
    + `<p><a href="/explore?company=${slug}">Request a referral at ${name}</a></p>`
    + `<h2>Open jobs at ${name}</h2>${jobsHtml}`
    + openingsHtml
    + `<p>Your name and resume stay private until an employee accepts. Employees are never paid. No referral is guaranteed. skipwait.me is independent and not affiliated with ${name}.</p>`
    + `</main>`;
}

export function companyPageJsonLd(company: CompanyPageCompany, jobs: readonly CompanyPageJob[] | null): Record<string, unknown>[] {
  const url = `${SITE}/explore/${encodeURIComponent(company.slug)}`;
  const graph: Record<string, unknown>[] = [
    { "@context": "https://schema.org", "@type": "WebPage", "@id": `${url}#webpage`, url, name: companyPageTitle(company), description: companyPageDescription(company), isPartOf: { "@id": `${SITE}/#website` }, inLanguage: "en", about: { "@id": `${url}#company` } },
    // SEO-org-sameas (owner, 27 Dec 2026): the additional domains the catalog holds for this company are the entity
    // signal that says they are one organisation rather than two, and they are a claim we can stand behind - every
    // entry here is a domain the catalog already records as this company's, never a domain inferred from the name.
    // A single-domain company gets no sameAs rather than a duplicate of `url`.
    // Deliberately absent, and not an oversight: `logo`. We hold no per-company logo - the mark the UI draws is
    // initials - so a `logo` here would have to point at an asset or a favicon service we do not control, which is a
    // claim about someone else's brand we cannot vouch for. Storing a sourced logo per company is its own row.
    { "@context": "https://schema.org", "@type": "Organization", "@id": `${url}#company`, name: company.name, ...(company.domains[0] ? { url: `https://${company.domains[0]}` } : {}), ...(company.domains.length > 1 ? { sameAs: company.domains.slice(1).map(domain => `https://${domain}`) } : {}), ...(company.blurb ? { description: company.blurb } : {}) },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "skipwait.me", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "Companies", item: `${SITE}/explore` },
      { "@type": "ListItem", position: 3, name: company.name, item: url },
    ] },
  ];
  const shown = (jobs ?? []).slice(0, COMPANY_PAGE_JOB_LIMIT);
  if (shown.length > 0) {
    graph.push({ "@context": "https://schema.org", "@type": "ItemList", name: `Open jobs at ${company.name}`, itemListElement: shown.map((job, index) => ({ "@type": "ListItem", position: index + 1, name: job.title, url: job.applyUrl })) });
  }
  return graph;
}

/**
 * Rewrite the app shell for one company: title, description, canonical, share tags, structured data and the
 * readable body. Replacements use functions so a `$` in a company name is never a substitution pattern.
 * Returns null when the shell is not the expected template, so the caller serves the page unchanged.
 */
export function renderCompanyPage(shell: string, company: CompanyPageCompany, jobs: readonly CompanyPageJob[] | null, detail?: CompanyDetailResponse, openings: readonly CompanyPageOpening[] | null = null, bonus: PublicBonus | null = null): string | null {
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const parsed = companyDetailResponseSchema.safeParse(detail);
  const snapshot = parsed.success && parsed.data.company.slug === company.slug
    ? `<script type="application/json" id="skipwait-company-data">${safeJson(parsed.data)}</script>` : "";
  const url = `${SITE}/explore/${encodeURIComponent(company.slug)}`;
  const title = escapeHtml(`${companyPageTitle(company)} — skipwait.me`);
  const description = escapeHtml(companyPageDescription(company));
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${url}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${url}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${companyPageMarkup(company, jobs, openings, bonus)}</div>`)
    .replace("</head>", () => `<script type="application/ld+json" data-skipwait-jsonld="prerender">${safeJson(companyPageJsonLd(company, jobs))}</script>${snapshot}</head>`);
}
