// SEARCH-job-pages-pages (D-545, D-503): a real path per open catalog role, server-rendered from the
// employer's own posting facts so a crawler or a plain fetch reads the role instead of the app shell.
// The app still mounts over it for people. Every failure answers a status that tells the truth - 404 for a
// role that is gone, 503 for one we could not read just now - and never a 200 with no job on it.
import { jobPath, jobPathSegment, parseJobPathSegment } from "../../shared/jobPath";
import { demandHelpLine } from "../../shared/companyDemand";
import { REFERRER_MONEY_SENTENCE } from "../../shared/moneyCopy";
import { countryName, postalAddresses, type PostalAddress } from "../../shared/jobPostingPlace";
import { jobsResultsJobSchema, type JobsResultsJob } from "../../shared/jobsResults";
import { jobPostingValidThrough } from "../../shared/jobPostingValidity";
import { jobDescriptionResponseSchema, type JobDescriptionBlock, type JobDescriptionResponse } from "../../shared/jobDescription";
import { readPublicPageJson, type PublicPageRead } from "../../shared/publicPageRead";
import { REFER_DOOR_ROUTE } from "../../shared/referDoorContent";
import { z } from "zod";

const SITE = "https://skipwait.me";
/**
 * PERF-jobs-description-ssr (D-1243, #5050): the /jobs route shell the build saves (scripts/prerender-public-pages.tsx).
 * A job page mounts JobPathRedirect -> JobExplorer -> JobsResultsPage, the graph this shell preloads, and its snapshot
 * reveals once the four Instrument Sans weights load, which this shell starts with the HTML. The generic /app-shell
 * carried the company-page graph and no font preloads: slow-4G 390 LCP 2.2 s -> 2.0 s and the page usable
 * 4.1 s -> 3.7 s (A/B in docs/qa/jobs-description-ssr.md).
 */
export const JOB_PAGE_SHELL_PATH = "/jobs-shell";
const DEFAULT_API_ORIGIN = "https://skipwait.me";
/**
 * SEO-tolerant-boundary (#5580): a page function is a consumer of the API, and a consumer ignores what it
 * does not know. The API payload is validated by a schema that ends in .strict(), which is right inside one
 * service where both sides ship together and wrong across a deploy boundary: on 25 Dec 2026 the API began
 * returning `lastSeenAt` while the deployed page function was built before that field existed, .strict()
 * rejected the answer, and every job URL served the fallback for twenty minutes.
 *
 * The unknown keys are dropped here, before the real schema runs, so every field this page actually uses is
 * still validated exactly as before. A payload missing or misspelling a field it needs still fails.
 *
 * z.preprocess, not a transform that parses: a transform throws, and a throw here escapes the read as an
 * exception rather than a failed parse, which is not how anything else in this function fails.
 */
const JOB_FIELDS = new Set(Object.keys(jobsResultsJobSchema.shape));
function knownJobFields(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => JOB_FIELDS.has(key)));
}
const JOB_READ_SCHEMA = z.object({ job: z.preprocess(knownJobFields, jobsResultsJobSchema) });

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

const SNIPPET_MAX = 400;
const EMPLOYEE_INVITATION_NOTE = `${REFERRER_MONEY_SENTENCE} You decide whether to refer, following your employer’s process.`;

/** D-871: the one description string the page and the JobPosting markup share. The stored snippet is cut
 * on a word boundary (≤ 400 characters) and ends with the careers-site sentence, so it never stops mid-word. */
export function jobPageSnippet(job: Pick<JobsResultsJob, "snippet" | "companyName">): string {
  const tail = ` Read the full description on ${job.companyName}’s careers site.`;
  const raw = job.snippet.trim();
  if (!raw) return tail.trimStart();
  if (raw.length < SNIPPET_MAX) return `${raw}${tail}`;
  const head = raw.slice(0, SNIPPET_MAX);
  if (/[.!?]["')\]]?$/.test(head)) return `${head}${tail}`;
  const boundary = head.lastIndexOf(" ");
  return `${boundary > 0 ? head.slice(0, boundary).trimEnd() : head}${tail}`;
}

/** JOBS-smartrecruiters-description (D-1256): when the posting's full description was read, the JobPosting
 * description is that text (the same blocks the page shows), not the stored snippet. Without it D-871's one
 * snippet string stands, so the markup never claims text the page does not show and never ends mid-word. */
function jobPostingDescriptionText(blocks: readonly JobDescriptionBlock[]): string {
  return blocks.map(block => block.type === "list" ? block.items.join("\n") : block.text).join("\n\n");
}

/** PERF-job-page-description-lcp (D-1214): the full description blocks as escaped text nodes, with the
 * same goal classes the React JobDescription uses, so the served HTML paints the LCP paragraph early and
 * the React repaint is not a larger element. Provider text is never interpreted as markup. */
function descriptionBlocksMarkup(blocks: readonly JobDescriptionBlock[]): string {
  return blocks.map(block => {
    if (block.type === "heading") {
      const tag = block.level === 2 ? "h3" : block.level === 3 ? "h4" : "h5";
      return `<${tag} class="mt-5 text-g-label text-g-ink [overflow-wrap:anywhere]">${escapeHtml(block.text)}</${tag}>`;
    }
    if (block.type === "paragraph") return `<p class="mt-3 whitespace-pre-wrap text-g-body text-g-ink-2 [overflow-wrap:anywhere]">${escapeHtml(block.text)}</p>`;
    const tag = block.ordered ? "ol" : "ul";
    const items = block.items.map(item => `<li class="whitespace-pre-wrap [overflow-wrap:anywhere]">${escapeHtml(item)}</li>`).join("");
    return `<${tag} class="mt-3 grid gap-1.5 pl-5 text-g-body text-g-ink-2 ${block.ordered ? "list-decimal" : "list-disc"}">${items}</${tag}>`;
  }).join("");
}

/** Visible role facts only; every field comes from the employer's stored posting, never invented. */
export function jobPageMarkup(job: JobsResultsJob, description: JobDescriptionResponse | null = null): string {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.companyName);
  const companyHref = `/explore/${encodeURIComponent(job.companySlug)}`;
  const locations = job.locations.filter(Boolean).map(escapeHtml).join(" · ");
  const posted = dayOf(job.publishedAt);
  const summary = escapeHtml(jobPageSnippet(job));
  const requestHref = `/ask?jobUrl=${encodeURIComponent(job.applyUrl)}`;
  const employment = job.employmentType ? EMPLOYMENT_TYPE_LABELS[job.employmentType] : null;
  const invitation = `<aside aria-label="For employees"><a data-job-page-invitation href="${escapeHtml(REFER_DOOR_ROUTE)}">${escapeHtml(demandHelpLine(job.companyName))}</a><p>${escapeHtml(EMPLOYEE_INVITATION_NOTE)}</p></aside>`;
  const descriptionMarkup = description?.state === "available" ? descriptionBlocksMarkup(description.blocks) : "";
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
    + `<section aria-labelledby="job-description"><h2 id="job-description">Description</h2><p class="mt-2 whitespace-pre-wrap text-g-body text-g-ink-2 [overflow-wrap:anywhere]">${summary}</p>${descriptionMarkup}</section>`
    + `<p>Your name and resume stay private until an employee accepts. No referral is guaranteed. skipwait.me is independent and not affiliated with ${company}.</p>`
    + invitation
    + `<p><a href="${escapeHtml(companyHref)}">More about ${company} on skipwait.me</a> · <a href="/jobs">Browse more jobs</a></p>`
    + `</main>`;
}

/** One Country entry per distinct resolved country, for a remote posting's applicantLocationRequirements. */
function applicantCountries(addresses: readonly PostalAddress[]): Array<Record<string, string>> {
  const seen = new Set<string>();
  const countries: Array<Record<string, string>> = [];
  for (const address of addresses) {
    if (seen.has(address.addressCountry)) continue;
    seen.add(address.addressCountry);
    const name = countryName(address.addressCountry);
    if (name) countries.push({ "@type": "Country", name });
  }
  return countries;
}

/** D-871: a JobPosting block only when at least one location resolves to a country; every jobLocation
 * carries addressCountry, a remote role also names the applicant countries, and directApply is false. */
export function jobPageJsonLd(job: JobsResultsJob, description: JobDescriptionResponse | null = null): Record<string, unknown> | null {
  const addresses = postalAddresses(job.locations);
  // SEO-remote-jobposting (owner, 26 Dec 2026): a 100% remote posting is not a posting with an unknown location, it is
  // one whose location is "anywhere the employer may hire", and the schema has a shape for it. Google Search Central,
  // JobPosting structured data, fetched 26 Dec 2026: "For jobs in which the employee may or must work remotely 100% of
  // the time, you must use jobLocationType"; "At least one country is required". The country is the posting's own:
  // the Ashby reader keeps the board's stated address country in `locations` instead of collapsing it to "Remote", so
  // this block (TELECOMMUTE plus applicantLocationRequirements) is emitted for those postings. A posting whose
  // locations resolve to no country still emits nothing, because a country we cannot source is a claim we cannot
  // support. D-871 is unchanged for every posting that is not remote.
  if (addresses.length === 0) return null;
  // JOBS-workday-work-mode (#5730): a mode nobody stated is not a located role. A block with jobLocation and no
  // jobLocationType tells Google the job is onsite at that place, which `unknown` does not support; the visible
  // page already says "Work mode not stated". Remote keeps TELECOMMUTE, onsite and hybrid keep the located block.
  if (job.workMode === "unknown") return null;
  const canonical = jobPageCanonicalUrl(job);
  const posted = dayOf(job.publishedAt);
  const salary = job.postedSalary;
  const posting: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    url: canonical,
    identifier: { "@type": "PropertyValue", name: "skipwait.me", value: String(job.id) },
    hiringOrganization: { "@type": "Organization", name: job.companyName, url: `${SITE}/explore/${encodeURIComponent(job.companySlug)}` },
    description: description?.state === "available" ? jobPostingDescriptionText(description.blocks) : jobPageSnippet(job),
    directApply: false,
    jobLocation: addresses.map(address => ({ "@type": "Place", address })),
  };
  if (posted) posting.datePosted = posted;
  // SEO-job-posting-required-fields (owner, 24 Dec 2026): validThrough is when skipwait.me stops
  // showing this posting - lastSeenAt plus our own absence window - never the employer's closing date,
  // which no board gives us. Recomputed from the current lastSeenAt on every render, and never earlier
  // than datePosted. No lastSeenAt in the payload means no validThrough at all, not a guessed one.
  // JOBS-full-read: derived from the last full read that returned this posting, never from lastSeenAt, which a 304
  // moves. A posting whose board has only answered 304 since the column existed has no full read and emits no date.
  const validThrough = jobPostingValidThrough(job.lastFullReadAt, posted);
  if (validThrough) posting.validThrough = validThrough;
  if (job.workMode === "remote") {
    posting.jobLocationType = "TELECOMMUTE";
    posting.applicantLocationRequirements = applicantCountries(addresses);
  }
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

/** PERF-job-page-perf (D-1233): the rules of the app stylesheet that the served job snapshot uses to paint.
 * The snapshot is the LCP, so it must not wait for the 42 KiB app stylesheet (render-blocking, ~750 ms on 4G).
 * Kept in the function rather than in a build asset so the Pages Function can inline it into the served head;
 * every class jobPageMarkup or the build can emit for the snapshot is covered (jobDescription.test.tsx pins them). */
const JOB_PAGE_CRITICAL_CSS = [
  ':root{--g-canvas:#fff;--g-ink:#0a0a0a;--g-ink-2:#52525b;--g-font-sans:"Instrument Sans","Instrument Sans Fallback Arial","Instrument Sans Fallback Roboto","Instrument Sans Fallback DejaVu",system-ui,sans-serif;--spacing:.25rem}',
  'html{background:var(--g-canvas);font-family:var(--g-font-sans);line-height:1.5;-webkit-text-size-adjust:100%;scroll-behavior:smooth}',
  'body{margin:0;min-width:320px;background:var(--g-canvas);color:var(--g-ink);font-family:var(--g-font-sans);letter-spacing:0}',
  'h1,h2,h3,h4,h5{font-size:inherit;font-weight:inherit}',
  'h1,h2{font-family:var(--g-font-sans);font-weight:600}',
  'h1,h2,h3,h4,h5,p,ol,ul{margin:0;padding:0}',
  'a{color:inherit;text-decoration:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
  // CLS-job-skip-link (31 Dec 2026): the shell emits <a id="sw-skip-link" class="sw-skip-link"> before #root, and
  // with no rule here it stays in flow until the app stylesheet lands, pushing #root from y=0 to y=24 and back -
  // the div#root 799px -> 823px shift measured 45-50ms after the sheet's responseEnd in 4 of 4 runs on build
  // a44293fc. Copied verbatim from the app stylesheet, like every rule above; the :focus companion is what keeps
  // the off-screen link visible when a keyboard user tabs to it.
  '.sw-skip-link{z-index:1000;background:var(--g-ink);color:var(--g-ink-inverse);font:600 14px/20px var(--g-font-sans);border-radius:0 0 6px;padding:12px 16px;text-decoration:none;position:fixed;top:0;left:0;transform:translateY(-120%)}',
  '.sw-skip-link:focus,.sw-skip-link:focus-visible{outline:2px solid var(--g-ink);outline-offset:2px;transform:translateY(0)}',
  // CLS-font-swap-job-route (31 Dec 2026): the 400 and 600 woff2 are preloaded in the shell, so they finish ~350ms
  // BEFORE this document's async app stylesheet (font responseEnd 1443-1471ms, sheet 1797-1830ms on build 74fda109).
  // The metrics-matched fallback faces live in that stylesheet, so at the moment of the swap they do not exist yet and
  // the description paragraphs re-wrap in plain system-ui: 0.0335 in 4 of 4 runs. Inlined here, the swap moves nothing -
  // 0.0335 gone in 4 of 4 injected runs. Values and rule text are the app stylesheet's, verbatim.
  '@font-face{font-family:"Instrument Sans Fallback Arial";font-style:normal;font-weight:400;src:local("Arial");size-adjust:102.02%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  '@font-face{font-family:"Instrument Sans Fallback Arial";font-style:normal;font-weight:600;src:local("Arial");size-adjust:97.3%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  '@font-face{font-family:"Instrument Sans Fallback Roboto";font-style:normal;font-weight:400;src:local("Roboto");size-adjust:102.48%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  '@font-face{font-family:"Instrument Sans Fallback Roboto";font-style:normal;font-weight:600;src:local("Roboto");size-adjust:103.6%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  '@font-face{font-family:"Instrument Sans Fallback DejaVu";font-style:normal;font-weight:400;src:local("DejaVu Sans");size-adjust:89.75%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  '@font-face{font-family:"Instrument Sans Fallback DejaVu";font-style:normal;font-weight:600;src:local("DejaVu Sans");size-adjust:81.53%;ascent-override:97%;descent-override:25%;line-gap-override:0%}',
  'ol,ul{list-style:none}',
  '.mt-2{margin-top:calc(var(--spacing)*2)}',
  '.mt-3{margin-top:calc(var(--spacing)*3)}',
  '.mt-5{margin-top:calc(var(--spacing)*5)}',
  '.grid{display:grid}',
  '.gap-1\\.5{gap:calc(var(--spacing)*1.5)}',
  '.pl-5{padding-left:calc(var(--spacing)*5)}',
  '.whitespace-pre-wrap{white-space:pre-wrap}',
  '.\\[overflow-wrap\\:anywhere\\]{overflow-wrap:anywhere}',
  '.text-g-body{font-size:16px;line-height:24px;letter-spacing:0;font-weight:400}',
  '.text-g-label{font-size:14px;line-height:20px;letter-spacing:.01em;font-weight:600}',
  '.text-g-ink{color:var(--g-ink)}',
  '.text-g-ink-2{color:var(--g-ink-2)}',
  '.list-decimal{list-style-type:decimal}',
  '.list-disc{list-style-type:disc}',
  // STYLE-job-failure-page (main's operator, 29 Dec 2026): the shell-less not-found document has no shell to inherit a
  // stylesheet from, so it needs the layout the snapshot paints with. Copied verbatim from the app stylesheet,
  // like every rule above.
  '.mx-auto{margin-inline:auto}',
  '.max-w-\\[696px\\]{max-width:696px}',
  '.px-4{padding-inline:calc(var(--spacing)*4)}',
  '.py-6{padding-block:calc(var(--spacing)*6)}',
  '.underline{text-decoration-line:underline}',
].join("");

/** Inline the snapshot's critical CSS in place of the render-blocking app stylesheet link, and load the sheet
 * asynchronously; without JS the noscript link still delivers it. Returns the shell unchanged when it has no
 * stylesheet link (tests and non-page shells). */
function withCriticalJobStyles(html: string): string {
  return html.replace(/<link rel="stylesheet" crossorigin href="([^"]+)"\s*\/?>/, (_, href: string) =>
    `<style data-skipwait-job-critical>${JOB_PAGE_CRITICAL_CSS}</style>`
    + `<link rel="preload" as="style" href="${href}" />`
    + `<link rel="stylesheet" href="${href}" media="print" onload="this.media='all'" />`
    + `<noscript><link rel="stylesheet" href="${href}" /></noscript>`);
}

/** Rewrite the app shell for one job: title, description, canonical, share tags, JobPosting data and body. */
export function renderJobPage(shell: string, job: JobsResultsJob, description: JobDescriptionResponse | null = null): string | null {
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const canonical = jobPageCanonicalUrl(job);
  const title = escapeHtml(jobPageTitle(job));
  const descriptionText = escapeHtml(jobPageDescription(job));
  const jsonLd = jobPageJsonLd(job, description);
  const html = shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${descriptionText}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${descriptionText}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${escapeHtml(canonical)}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${descriptionText}" />`)
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${jobPageMarkup(job, description)}</div>`);
  // PERF-job-page-description-lcp (D-1214): the client reads these validated preloads on first paint.
  const preloads = `<script type="application/json" data-skipwait-job-page>${safeJson(job)}</script>`
    + (description === null ? "" : `<script type="application/json" data-skipwait-job-description>${safeJson(description)}</script>`);
  const headScripts = preloads + (jsonLd === null ? "" : `<script type="application/ld+json" data-skipwait-jsonld="job-posting">${safeJson(jsonLd)}</script>`);
  return withCriticalJobStyles(html).replace("</head>", () => `${headScripts}</head>`);
}

async function readJob(api: Fetcher | undefined, url: string): Promise<PublicPageRead<{ job: JobsResultsJob }>> {
  return readPublicPageJson({
    url, schema: JOB_READ_SCHEMA, fetcher: api,
    headers: { "user-agent": "skipwait-job-page/1.0 (+https://skipwait.me/llms.txt)" },
  });
}

/** PERF-job-page-description-lcp (D-1214): one bounded best-effort read of the job's full description.
 * A failure, timeout or malformed answer returns null and the page keeps the snippet; it never breaks the page. */
const DESCRIPTION_READ_TIMEOUT_MS = 2000;
/** PERF-jobs-description-cache (owner, 26 Dec 2026): the copy of the last good answer, kept per job URL. */
const DESCRIPTION_COPY_MAX_AGE_S = 3600;
/** The edge cache's shape, typed here so this function needs no runtime-specific ambient types. */
type DescriptionCache = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
function descriptionCache(): DescriptionCache | undefined {
  try { return (globalThis as unknown as { caches?: { default?: DescriptionCache } }).caches?.default; } catch { return undefined; }
}
/**
 * One in twenty job pages used to be served with no description at all: the read above is bounded at 2s and returns
 * null when it is exceeded, and the page then renders the snippet only. Measured 26 Dec 2026 by sampling 20
 * cache-busted loads: 19 at 72,596 bytes carrying the description, 1 at 57,673 bytes carrying none, and for that
 * load the description only arrives from the client fetch - the shape of the worst LCP run on this page.
 *
 * So the last good answer for a job URL is kept at the edge and served when this read is slow or fails. A stale
 * description the API itself published is a far better page than no description, and a copy that cannot be read
 * simply falls through to today's behaviour.
 */
/** What this page's description read did, for the page's own response headers (PERF-jobs-description-read-counter). */
type DescriptionReadOutcome = { source: "api" | "copy" | "none"; cache: string; ms: string };

async function readDescription(api: Fetcher | undefined, url: string, outcome?: DescriptionReadOutcome): Promise<JobDescriptionResponse | null> {
  const cache = descriptionCache();
  const note = (source: DescriptionReadOutcome["source"], response?: Response) => {
    if (!outcome) return;
    outcome.source = source;
    // The API reports its own cache outcome and read time; forwarding them is what makes a slow page and a slow
    // provider distinguishable from outside, without a second instrument.
    outcome.cache = response?.headers.get("x-skipwait-description-cache") ?? "";
    outcome.ms = response?.headers.get("x-skipwait-description-ms") ?? "";
  };
  try {
    const init: RequestInit = {
      headers: { accept: "application/json", "user-agent": "skipwait-job-page/1.0 (+https://skipwait.me/llms.txt)" },
      signal: AbortSignal.timeout(DESCRIPTION_READ_TIMEOUT_MS),
    };
    const response = await (api ? api.fetch(url, init) : fetch(url, init));
    if (response.ok) {
      const parsed = jobDescriptionResponseSchema.safeParse(await response.json());
      if (parsed.success) {
        try {
          void cache?.put(new Request(url), new Response(JSON.stringify(parsed.data), {
            headers: { "content-type": "application/json", "cache-control": `max-age=${DESCRIPTION_COPY_MAX_AGE_S}` },
          }));
        } catch { /* the copy is an optimisation, never a failure */ }
        note("api", response);
        return parsed.data;
      }
    }
  } catch { /* fall through to the copy */ }
  try {
    const copy = await cache?.match(new Request(url));
    if (copy) {
      const parsed = jobDescriptionResponseSchema.safeParse(await copy.json());
      if (parsed.success) { note("copy"); return parsed.data; }
    }
  } catch { /* nothing cached */ }
  note("none");
  return null;
}

type FailurePage = { body: string; title: string; description: string; robots: string | null };

/** One failure document: built on the shell when it can be read, and on the snapshot's own rules when it cannot. */
function failureDocument(shell: string | null, page: FailurePage): string {
  if (shell && /<div id="root">\s*<\/div>/.test(shell) && /<title>[^<]*<\/title>/.test(shell)) {
    const html = shell
      .replace(/<title>[^<]*<\/title>/, () => `<title>${page.title}</title>`)
      .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${page.description}" />`)
      .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => "")
      .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${page.body}</div>`);
    // A 503 carries no robots meta: the status already says "temporary", and noindex is a permanent-removal signal.
    return page.robots === null
      ? html.replace(/<meta name="robots" content="[^"]*"\s*\/?>\s*/, "")
      : html.replace(/<meta name="robots" content="[^"]*"\s*\/?>/, () => `<meta name="robots" content="${page.robots}" />`);
  }
  // STYLE-job-failure-page (main's operator, 29 Dec 2026): the same failure that painted /explore/<slug> as bare browser HTML
  // on 28 Dec - black serif text, blue underlined links - lived here too, in the branch that answers when the shell
  // could not be read. The markup carries the product's own classes and the document carries the snapshot's rules.
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${page.robots === null ? "" : `<meta name="robots" content="${page.robots}">`}<title>${page.title}</title><meta name="description" content="${page.description}"><style data-skipwait-job-critical>${JOB_PAGE_CRITICAL_CSS}</style></head><body>${page.body}</body></html>`;
}

function notFoundDocument(shell: string | null): string {
  return failureDocument(shell, {
    body: `<main data-skipwait-snapshot="job-not-found" class="mx-auto max-w-[696px] px-4 py-6 text-g-body text-g-ink"><h1>Job not found</h1><p class="mt-3">This role is closed or no longer listed. Search open roles or browse companies.</p><p class="mt-3"><a href="/jobs" class="underline text-g-ink-2">Browse jobs</a> · <a href="/explore" class="underline text-g-ink-2">Browse companies</a></p></main>`,
    title: "Job not found — skipwait.me",
    description: "This role is closed or no longer listed on skipwait.me.",
    robots: "noindex",
  });
}

/** STATUS-job-page-read (29 Dec 2026): the words the app already uses in place of a role it could not load, on a page. */
function unavailableDocument(shell: string | null, retryHref: string): string {
  return failureDocument(shell, {
    body: `<main data-skipwait-snapshot="job-unavailable" class="mx-auto max-w-[696px] px-4 py-6 text-g-body text-g-ink"><h1>We could not load this role</h1><p class="mt-3">It may still be open. This is our side, not your link. Try again in a moment.</p><p class="mt-3"><a href="${escapeHtml(retryHref)}" class="underline text-g-ink-2">Try again</a> · <a href="/jobs" class="underline text-g-ink-2">Browse jobs</a> · <a href="/explore" class="underline text-g-ink-2">Browse companies</a></p></main>`,
    title: "We could not load this role — skipwait.me",
    description: "This role did not load just now. It may still be open on skipwait.me.",
    robots: null,
  });
}

/** How long a reader or a crawler is told to wait before asking for this role again. */
const JOB_PAGE_RETRY_AFTER_S = 60;
/** Which failure this was, in the response's own header, so a page that failed is diagnosable from outside. */
type JobPageFailure = "read" | "wrong-job" | "shell" | "render";

/**
 * STATUS-job-page-read (29 Dec 2026): a role we could not read is not a role that is gone.
 *
 * Until now every failure after the API read - a 5xx, a timeout, a wrong id, an unreadable shell, a payload this
 * build cannot parse - served today's response, which is the SPA shell with HTTP 200. A crawler was told the URL
 * exists and handed no job; a person following a shared link got a blank shell. Measured 28 Dec on production: two
 * sitemap job URLs answered 200 with the generic title and no Description heading, and the same URLs rendered their
 * roles minutes later, so the mechanism was the defect, not the job.
 *
 * A job that genuinely does not exist is still a 404, decided above from the API's own 404. Every failure that may
 * pass answers 503 with Retry-After: a crawler retries it later instead of dropping the URL, and a person gets the
 * product's own "could not load this role" page with a retry link to this exact URL. No canonical is left behind, so
 * a job URL never claims the home page, and the description read's single retry (shared/publicPageRead.ts) has
 * already run before this branch is reached.
 */
async function unavailable(shell: string | null, request: Request, failure: JobPageFailure, message: string): Promise<Response> {
  console.error(message);
  const url = new URL(request.url);
  const html = unavailableDocument(shell, `${url.pathname}${url.search}`);
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "retry-after": String(JOB_PAGE_RETRY_AFTER_S),
    // Kept from the old fallback so every existing check of "this was not the job page" still reads it.
    "x-skipwait-snapshot-fallback": "1",
    "x-skipwait-job-page-failure": failure,
  };
  return new Response(request.method === "HEAD" ? null : html, { status: 503, headers });
}

export const onRequest: PagesFunction<Env> = async context => {
  const segment = String(context.params.id ?? "");
  if (context.request.method !== "GET" && context.request.method !== "HEAD") return context.next();
  const parsed = parseJobPathSegment(segment);
  if (!parsed || !context.env.ASSETS) {
    return new Response(notFoundDocument(null), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const shellPromise = context.env.ASSETS.fetch(new URL(JOB_PAGE_SHELL_PATH, context.request.url)).catch(() => null);
  const descriptionOutcome: DescriptionReadOutcome = { source: "none", cache: "", ms: "" };
  const [read, descriptionRead] = await Promise.all([
    readJob(context.env.API, `${apiOrigin}/api/jobs/${parsed.id}`),
    readDescription(context.env.API, `${apiOrigin}/api/jobs/${parsed.id}/description`, descriptionOutcome),
  ]);
  const shellResponse = await shellPromise;
  const shell = shellResponse?.ok ? await shellResponse.text().catch(() => null) : null;
  if (!read.ok && read.status === 404) {
    return new Response(notFoundDocument(shell), { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
  }
  if (!read.ok) {
    return unavailable(shell, context.request, "read", `[job-page] could not read ${segment}: shell=${shellResponse?.status ?? "error"} job=${read.status ?? "error"}`);
  }
  const job = read.data.job;
  if (job.id !== parsed.id) {
    return unavailable(shell, context.request, "wrong-job", `[job-page] wrong job for ${segment}: shell=${shellResponse?.status ?? "error"} job=${job.id}`);
  }
  if (shell === null) {
    return unavailable(null, context.request, "shell", `[job-page] no shell for ${segment}: shell=${shellResponse?.status ?? "error"} job=200`);
  }
  const canonicalSegment = jobPathSegment(job);
  if (segment !== canonicalSegment) {
    const target = new URL(`/jobs/${canonicalSegment}`, context.request.url);
    target.search = new URL(context.request.url).search;
    return new Response(null, { status: 301, headers: { location: `${target.pathname}${target.search}`, "cache-control": "public, max-age=300" } });
  }
  const description = descriptionRead && descriptionRead.jobId === job.id ? descriptionRead : null;
  const html = renderJobPage(shell, job, description);
  if (html === null) {
    return unavailable(shell, context.request, "render", `[job-page] shell is not the expected template for ${segment}`);
  }
  return new Response(context.request.method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "job",
      // PERF-jobs-description-read-counter (owner, 26 Dec 2026): this page's own answer to "where did the read go".
      "x-skipwait-description-source": descriptionOutcome.source,
      ...(descriptionOutcome.cache ? { "x-skipwait-description-cache": descriptionOutcome.cache } : {}),
      ...(descriptionOutcome.ms ? { "x-skipwait-description-ms": descriptionOutcome.ms } : {}),
    },
  });
};
