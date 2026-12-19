// SEARCH-job-pages-pages (D-545, D-503): a real path per open catalog role, server-rendered from the
// employer's own posting facts so a crawler or a plain fetch reads the role instead of the app shell.
// The app still mounts over it for people. Every failure falls back to today's response; nothing here
// can break the page.
import { jobPath, jobPathSegment, parseJobPathSegment } from "../../shared/jobPath";
import { jobsResultsJobSchema, type JobsResultsJob } from "../../shared/jobsResults";
import { PUBLIC_PAGE_READ_BOUNDS, publicPageFallback, readPublicPageJson, rewriteShellForFallback } from "../../shared/publicPageRead";

const SITE = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx). */
export const APP_SHELL_PATH = "/app-shell";
const DEFAULT_API_ORIGIN = "https://skipwait.me";
const READ_HEADERS = { accept: "application/json", "user-agent": "skipwait-job-page/1.0 (+https://skipwait.me/llms.txt)" };

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };

const WORK_MODE_LABELS: Record<JobsResultsJob["workMode"], string> = {
  onsite: "Onsite", hybrid: "Hybrid", remote: "Remote", unknown: "Work mode not stated",
};
const EMPLOYMENT_TYPE_LABELS: Record<NonNullable<JobsResultsJob["employmentType"]>, string> = {
  full_time: "Full-time", part_time: "Part-time", contract: "Contract", temporary: "Temporary", internship: "Internship",
};
const EMPLOYMENT_TYPE_SCHEMA: Record<NonNullable<JobsResultsJob["employmentType"]>, string> = {
  full_time: "FULL_TIME", part_time: "PART_TIME", contract: "CONTRACTOR", temporary: "TEMPORARY", internship: "INTERN",
};
const SALARY_UNIT: Record<NonNullable<NonNullable<JobsResultsJob["postedSalary"]>["period"]>, string> = {
  year: "YEAR", month: "MONTH", day: "DAY", hour: "HOUR",
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
/** JSON inside <script> must not be able to close the tag (same escapes as shared/companySeoHtml.ts). */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" })[character] ?? character);

function dayOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

export function jobPageCanonicalUrl(job: Pick<JobsResultsJob, "id" | "title">): string {
  return `${SITE}${jobPath(job)}`;
}

export function jobPageTitle(job: Pick<JobsResultsJob, "id" | "title" | "companyName">): string {
  return `${job.title} at ${job.companyName} — skipwait.me`;
}

export function jobPageDescription(job: JobsResultsJob): string {
  const where = job.locations.length ? ` in ${job.locations.join(" · ")}` : "";
  const mode = WORK_MODE_LABELS[job.workMode];
  const posted = dayOf(job.publishedAt);
  const facts = [mode, posted ? `posted ${posted}` : null].filter(Boolean).join(", ");
  return `${job.title} at ${job.companyName}${where}${facts ? ` (${facts})` : ""}. Read the role and request a private referral from verified ${job.companyName} employees on skipwait.me.`.slice(0, 300);
}

/** Visible role facts only; every field comes from the employer's stored posting, never invented. */
export function jobPageMarkup(job: JobsResultsJob): string {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.companyName);
  const companyHref = `/explore/${encodeURIComponent(job.companySlug)}`;
  const locations = job.locations.filter(Boolean).map(escapeHtml).join(" · ");
  const posted = dayOf(job.publishedAt);
  const summary = job.snippet ? escapeHtml(job.snippet) : "The careers site has the full job description.";
  const requestHref = `/ask?jobUrl=${encodeURIComponent(job.applyUrl)}`;
  const employment = job.employmentType ? EMPLOYMENT_TYPE_LABELS[job.employmentType] : null;
  return `<main data-skipwait-snapshot="job">`
    + `<nav aria-label="Breadcrumb"><a href="/">skipwait.me</a> › <a href="/jobs">Jobs</a> › ${title}</nav>`
    + `<h1>${title}</h1>`
    + `<p><a href="${escapeHtml(companyHref)}">${company}</a></p>`
    + `<ul aria-label="Job facts">`
    + `<li>${locations || "Location not specified"}</li>`
    + `<li>${escapeHtml(WORK_MODE_LABELS[job.workMode])}</li>`
    + (employment ? `<li>${escapeHtml(employment)}</li>` : "")
    + (posted ? `<li>Posted <time datetime="${escapeHtml(posted)}">${escapeHtml(posted)}</time></li>` : "")
    + `</ul>`
    + `<p><a data-job-page-primary href="${escapeHtml(requestHref)}">Request a referral</a></p>`
    + `<p><a href="${escapeHtml(job.applyUrl)}" rel="nofollow noopener">View this role on ${company}’s careers site</a></p>`
    + `<section aria-labelledby="job-description"><h2 id="job-description">Description</h2><p>${summary}</p></section>`
    + `<p>Your name and resume stay private until an employee accepts. No referral is guaranteed. skipwait.me is independent and not affiliated with ${company}.</p>`
    + `<p><a href="${escapeHtml(companyHref)}">More about ${company} on skipwait.me</a> · <a href="/jobs">Browse more jobs</a></p>`
    + `</main>`;
}

export function jobPageJsonLd(job: JobsResultsJob): Record<string, unknown> {
  const canonical = jobPageCanonicalUrl(job);
  const posted = dayOf(job.publishedAt);
  const locations = job.locations.filter(Boolean);
  const salary = job.postedSalary;
  const posting: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    url: canonical,
    identifier: { "@type": "PropertyValue", name: "skipwait.me", value: String(job.id) },
    hiringOrganization: { "@type": "Organization", name: job.companyName, url: `${SITE}/explore/${encodeURIComponent(job.companySlug)}` },
  };
  if (job.snippet) posting.description = job.snippet;
  if (posted) posting.datePosted = posted;
  if (locations.length) {
    posting.jobLocation = locations.map(place => ({
      "@type": "Place",
      address: { "@type": "PostalAddress", addressLocality: place },
    }));
  }
  if (job.workMode === "remote") posting.jobLocationType = "TELECOMMUTE";
  if (job.employmentType) posting.employmentType = EMPLOYMENT_TYPE_SCHEMA[job.employmentType];
  if (salary && salary.currency && salary.period && (salary.min !== null || salary.max !== null)) {
    posting.baseSalary = {
      "@type": "MonetaryAmount",
      currency: salary.currency,
      value: {
        "@type": "QuantitativeValue",
        ...(salary.min !== null ? { minValue: salary.min } : {}),
        ...(salary.max !== null ? { maxValue: salary.max } : {}),
        unitText: SALARY_UNIT[salary.period],
      },
    };
  }
  return posting;
}

/** Rewrite the app shell for one job: title, description, canonical, share tags, JobPosting data and body. */
export function renderJobPage(shell: string, job: JobsResultsJob): string | null {
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const canonical = jobPageCanonicalUrl(job);
  const title = escapeHtml(jobPageTitle(job));
  const description = escapeHtml(jobPageDescription(job));
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${escapeHtml(canonical)}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`)
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${jobPageMarkup(job)}</div>`)
    .replace("</head>", () => `<script type="application/ld+json" data-skipwait-jsonld="job-posting">${safeJson(jobPageJsonLd(job))}</script></head>`);
}

function notFoundDocument(shell: string | null): string {
  const body = `<main data-skipwait-snapshot="job-not-found"><h1>Job not found</h1><p>This role is closed or no longer listed. Search open roles or browse companies.</p><p><a href="/jobs">Browse jobs</a> · <a href="/explore">Browse companies</a></p></main>`;
  const title = "Job not found — skipwait.me";
  const description = "This role is closed or no longer listed on skipwait.me.";
  if (shell && /<div id="root">\s*<\/div>/.test(shell) && /<title>[^<]*<\/title>/.test(shell)) {
    return shell
      .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
      .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
      .replace(/<meta name="robots" content="[^"]*"\s*\/?>/, () => `<meta name="robots" content="noindex" />`)
      .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => "")
      .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${body}</div>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${title}</title><meta name="description" content="${description}"></head><body>${body}</body></html>`;
}

async function readJob(api: Fetcher | undefined, url: string): Promise<{ status: number; job: JobsResultsJob | null } | null> {
  const read = await readPublicPageJson(api, url, { ...PUBLIC_PAGE_READ_BOUNDS, headers: READ_HEADERS });
  if (read === null) return null;
  if (read.status === 404) return { status: 404, job: null };
  if (read.status !== 200) return { status: read.status, job: null };
  const job = jobsResultsJobSchema.safeParse((read.json as { job?: unknown } | null)?.job);
  // An answer that is not this role is unreadable, exactly as an invalid payload was before (D-645).
  return job.success ? { status: 200, job: job.data } : null;
}

/**
 * A job URL must not answer the home page when its role cannot be read (D-645): the fallback shell keeps
 * the app working for a person, rewritten to this job's own canonical, a neutral title and noindex.
 */
function fallbackPage(shell: string | null, request: Request, id: number): Response | null {
  if (shell === null) return null;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  return publicPageFallback(rewriteShellForFallback(shell, {
    canonicalUrl: `${SITE}${path}`,
    title: `Job ${id} — skipwait.me`,
    description: "This role could not be read just now. Open the page to see it, or browse the other open roles on skipwait.me.",
  }));
}

export const onRequest: PagesFunction<Env> = async context => {
  const segment = String(context.params.id ?? "");
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return context.next();
  const parsed = parseJobPathSegment(segment);
  if (!parsed || !context.env.ASSETS) {
    return new Response(notFoundDocument(null), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const shellPromise = context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null);
  const read = await readJob(context.env.API, `${apiOrigin}/api/jobs/${parsed.id}`);
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (read?.status === 404) {
    return new Response(notFoundDocument(shell), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  if (!read || read.status !== 200 || !read.job || read.job.id !== parsed.id) {
    console.error(`[job-page] fell back for ${segment}: shell=${shellResponse?.status ?? "error"} job=${read?.status ?? "error"}`);
    const fallback = fallbackPage(shell, context.request, parsed.id);
    return fallback ?? context.next();
  }
  if (shell === null) {
    console.error(`[job-page] fell back for ${segment}: app shell unreadable`);
    return context.next();
  }
  const canonicalSegment = jobPathSegment(read.job);
  if (segment !== canonicalSegment) {
    const target = new URL(`/jobs/${canonicalSegment}`, context.request.url);
    target.search = new URL(context.request.url).search;
    return new Response(null, { status: 301, headers: { location: `${target.pathname}${target.search}`, "cache-control": "public, max-age=300" } });
  }
  const html = renderJobPage(shell, read.job);
  if (html === null) {
    console.error(`[job-page] fell back for ${segment}: app shell is not the expected template`);
    return context.next();
  }
  return new Response(context.request.method === "HEAD" ? null : html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "job" },
  });
};
