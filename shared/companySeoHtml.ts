// Pure public rendering only: backend source ownership and edge delivery remain separate gates.
import {
  companySeoDemandLine, companySeoMetadata, companySeoRedirectPath,
  createCompanySeoDocumentSchema, type CompanySeoDocument,
} from "./companySeo";
import { demandHelpLine } from "./companyDemand";
import { LANDING_REFERRAL_COST, REFERRER_MONEY_SENTENCE } from "./moneyCopy";
import { noReferrerYetExplainer, referrerPresenceLabel } from "./referrerPresenceCopy";
import { REFER_DOOR_ROUTE } from "./referDoorContent";

export interface CompanySeoHtml {
  readonly metadata: ReturnType<typeof companySeoMetadata>;
  readonly rootHtml: string;
  /** The validated versioned document, safe inside an application/json script. */
  readonly bootstrapJson: string;
  /** Page/breadcrumb facts only; no job, employer-endorsement or people schema. */
  readonly jsonLdJson: string | null;
}

type IdentifiedDocument = Exclude<CompanySeoDocument, { state: "not_found" }>;
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
};
const JSON_ESCAPES: Readonly<Record<string, string>> = {
  "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029",
};
const html = (value: string): string => value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
const possessive = (name: string): string => `${name}${name.toLowerCase().endsWith("s") ? "’" : "’s"}`;
const safeJson = (value: object): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => JSON_ESCAPES[character] ?? character);
export const TEXT_LINK = "inline-flex min-h-11 items-center text-g-ink-2 underline underline-offset-[3px]";
export const MAIN = "mx-auto max-w-[696px] break-words px-4 py-6 text-g-body text-g-ink gdesk:px-8 gdesk:py-10";

function checkedTime(value: string): string {
  return `<time datetime="${html(value)}">${html(value.slice(0, 16).replace("T", " "))} UTC</time>`;
}

function nextStep(href: string, label: string, showCost: boolean): string {
  return `<section aria-labelledby="company-seo-next-step" class="mt-6 border-y border-g-hairline py-4">`
    + `<h2 id="company-seo-next-step" class="text-g-heading">Your next step</h2>`
    + (showCost ? `<p class="mt-2">${html(LANDING_REFERRAL_COST.stepBody)}</p><p class="mt-2">${html(LANDING_REFERRAL_COST.waitBody)}</p>` : "")
    + `<a data-company-seo-primary href="${html(href)}" class="mt-3 inline-flex min-h-11 items-center justify-center rounded-g-control bg-g-ink px-4 py-3 text-g-surface">${html(label)}</a></section>`;
}

function employeeInvitation(name?: string): string {
  const label = name ? demandHelpLine(name) : "Verify your work email to help with referral requests.";
  return `<aside aria-label="For employees" class="mt-6 border-t border-g-hairline pt-4 text-g-meta">`
    + `<a data-company-seo-invitation href="${html(REFER_DOOR_ROUTE)}" class="${TEXT_LINK}">${html(label)}</a>`
    + `<p>${html(REFERRER_MONEY_SENTENCE)} You decide whether to refer, following your employer’s process.</p></aside>`;
}

function presenceMarkup(document: IdentifiedDocument): string {
  if (document.presence === "unknown") return "";
  return `<div data-company-seo-presence class="mt-3 text-g-meta"><p>${html(referrerPresenceLabel(document.presence, document.name))}</p>`
    + (document.presence === "none" ? `<p class="mt-1">${html(noReferrerYetExplainer(document.name))}</p>` : "") + `</div>`;
}

function jobsMarkup(document: IdentifiedDocument): string {
  const heading = `<h2 id="company-seo-jobs" class="text-g-heading">Jobs at ${html(document.name)}</h2>`;
  let body: string;
  if (document.state === "unavailable") {
    body = `<div role="alert" class="mt-3"><p>We couldn’t reach ${html(document.name)}’s careers board just now, so we can’t say yet which jobs it lists.</p>`
      + `<a href="${html(document.canonicalPath)}" class="${TEXT_LINK}">Try again</a></div>`;
  } else if (document.state === "empty") {
    body = `<p class="mt-3">${document.sources.length ? "No jobs were returned by these checked careers sources." : `We can’t read ${html(possessive(document.name))} job list yet. Its jobs may be on its own careers site.`}</p>`;
  } else {
    const seeAllHref = document.identity.kind === "directory" && document.truncated
      ? `/jobs?company=${encodeURIComponent(document.identity.slug)}` : null;
    body = `<p class="mt-2 text-g-meta">Showing ${document.jobs.length} of ${document.total} jobs from these checked sources.</p>`
      + (seeAllHref ? `<p class="mt-1"><a data-company-seo-see-all href="${html(seeAllHref)}" class="${TEXT_LINK}">See all ${document.total} jobs at ${html(document.name)}</a></p>` : "")
      + `<ul aria-label="Careers-site jobs" class="mt-3 divide-y divide-g-hairline border-t border-g-hairline">`
      + document.jobs.map(job => {
        const sourceNumber = document.sources.findIndex(source => source.key === job.sourceKey) + 1;
        return `<li class="min-w-0 py-3"><a href="${html(job.applyUrl)}" rel="noopener noreferrer" class="block min-h-11 underline-offset-[3px] hover:underline">`
          + `<h3 class="text-g-label">${html(job.title)}</h3></a><p class="text-g-meta text-g-ink-2">${html(job.locations.join(" · ") || "Location not stated")}</p>`
          + (job.publishedAt ? `<p class="text-g-meta">Posted <time datetime="${html(job.publishedAt)}">${html(job.publishedAt.slice(0, 10))}</time></p>` : "")
          + `<a href="#company-seo-source-${sourceNumber}" class="${TEXT_LINK} text-g-meta">Source ${sourceNumber}</a></li>`;
      }).join("") + `</ul>`
      + (document.truncated ? `<p class="mt-2">This list is partial. More jobs may be listed on the careers sources below.</p>` : "");
  }
  return `<section aria-labelledby="company-seo-jobs" class="mt-6">${heading}${body}`
    + (document.checkedAt ? `<p class="mt-3 text-g-meta">Careers check: ${checkedTime(document.checkedAt)}. This check covers the checked sources, not every company opening.</p>` : "")
    + `</section>`;
}

function sourcesMarkup(document: IdentifiedDocument): string {
  if (!document.sources.length) return "";
  return `<section aria-labelledby="company-seo-sources" class="mt-6 border-t border-g-hairline pt-4">`
    + `<h2 id="company-seo-sources" class="text-g-heading">Careers sources</h2><ol class="mt-2">`
    + document.sources.map((source, index) => `<li id="company-seo-source-${index + 1}" class="py-2 text-g-meta">`
      + `<a href="${html(source.boardUrl)}" rel="noopener noreferrer" class="${TEXT_LINK}">Source ${index + 1}: ${html(source.provider)} careers source</a>`
      + `<p>Checked ${checkedTime(source.checkedAt)}.</p></li>`).join("") + `</ol></section>`;
}

function structuredData(document: CompanySeoDocument, metadata: CompanySeoHtml["metadata"]): string | null {
  const url = metadata.canonicalUrl;
  if (document.state === "not_found" || url === null) return null;
  return safeJson({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": document.state === "ready" ? "CollectionPage" : "WebPage", "@id": `${url}#webpage`, url,
        name: metadata.title, description: metadata.description, inLanguage: "en",
        // SEO-job-posting-required-fields (owner, 24 Dec 2026): the page is about the employer, so it
        // names the employer as the entity it is about rather than leaving every company page a page
        // about skipwait.me.
        about: { "@id": `${url}#company` } },
      // The employer itself, name only. We hold no verified employer website and no licensed logo, and
      // either one would misstate a relationship we do not have: no url, no logo, no sameAs to their
      // properties. skipwait.me is the referral route to this employer, not an affiliate.
      { "@type": "Organization", "@id": `${url}#company`, name: document.name },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "skipwait.me", item: "https://skipwait.me/" },
        { "@type": "ListItem", position: 2, name: "Companies", item: "https://skipwait.me/explore" },
        { "@type": "ListItem", position: 3, name: document.name, item: url },
      ] },
    ],
  });
}

/** Reject stale/malformed/private input before producing any public output.
 * The caller owns status/cache/HEAD handling and safe native metadata insertion. */
export function renderCompanySeoHtml(document: CompanySeoDocument, nowMs: number): CompanySeoHtml {
  const current = createCompanySeoDocumentSchema(() => nowMs).parse(document);
  const metadata = companySeoMetadata(current, nowMs);
  const bootstrapJson = safeJson(current);
  const jsonLdJson = structuredData(current, metadata);
  if (current.state === "not_found") return {
    metadata, bootstrapJson, jsonLdJson,
    rootHtml: `<main data-company-seo-state="not_found" class="${MAIN}"><h1 class="text-g-title">${html(metadata.h1)}</h1>`
      + `<p class="mt-3">${html(metadata.description)}</p>${nextStep("/explore", "Search for a company", false)}${employeeInvitation()}</main>`,
  };
  const name = html(current.name);
  const demand = companySeoDemandLine(current);
  // Worldwide requests need the web child's validated local handoff; a plain /ask URL cannot carry it.
  const primaryHref = current.identity.kind === "directory" ? companySeoRedirectPath(current.identity, { open: "1" })
    : `/explore?${new URLSearchParams({ q: current.identity.domain })}`;
  const primaryLabel = current.identity.kind === "directory" ? "Ask for a referral" : `Search for ${current.name}`;
  const rootHtml = `<main data-company-seo-state="${current.state}" class="${MAIN}">`
    + `<nav aria-label="Breadcrumb" class="text-g-meta"><ol><li><a href="/" class="${TEXT_LINK}">skipwait.me</a></li>`
    + `<li><a href="/explore" class="${TEXT_LINK}">Companies</a></li><li aria-current="page">${name}</li></ol></nav>`
    + `<h1 class="mt-4 text-g-title">${html(metadata.h1)}</h1><p class="mt-3">${html(metadata.description)}</p>`
    + presenceMarkup(current) + (demand ? `<p data-company-seo-demand class="mt-3 text-g-meta">${html(demand)}</p>` : "")
    + nextStep(primaryHref, primaryLabel, current.identity.kind === "directory") + jobsMarkup(current) + sourcesMarkup(current)
    + `<p class="mt-4"><a href="${html(current.officialWebsite)}" rel="noopener noreferrer" class="${TEXT_LINK}">Visit ${name}’s official website</a></p>`
    // Preserve the existing shared/companyPageHtml.ts privacy/independence prose.
    + `<p class="mt-4 text-g-meta text-g-ink-2">Your name and resume stay private until an employee accepts. No referral is guaranteed. skipwait.me is independent and not affiliated with ${name}.</p>`
    + employeeInvitation(current.name) + `</main>`;
  return { metadata, rootHtml, bootstrapJson, jsonLdJson };
}

/** One complete, escaped head metadata set for the edge's native HTMLRewriter
 * injection: title, description, robots, canonical, share tags and the
 * non-executable bootstrap/JSON-LD scripts. Replaces the generic shell tags. */
export function renderCompanySeoHeadHtml(rendered: CompanySeoHtml): string {
  const { metadata } = rendered;
  const tags = [
    `<title>${html(metadata.title)}</title>`,
    `<meta name="description" content="${html(metadata.description)}">`,
    `<meta name="robots" content="${html(metadata.robots)}">`,
    `<meta property="og:title" content="${html(metadata.title)}">`,
    `<meta property="og:description" content="${html(metadata.description)}">`,
    `<meta name="twitter:title" content="${html(metadata.title)}">`,
    `<meta name="twitter:description" content="${html(metadata.description)}">`,
  ];
  if (metadata.canonicalUrl !== null) {
    tags.push(
      `<link rel="canonical" href="${html(metadata.canonicalUrl)}">`,
      `<meta property="og:url" content="${html(metadata.canonicalUrl)}">`,
    );
  }
  tags.push(`<script id="skipwait-company-seo-data" type="application/json">${rendered.bootstrapJson}</script>`);
  if (rendered.jsonLdJson !== null) {
    tags.push(`<script type="application/ld+json" data-skipwait-jsonld="company-seo">${rendered.jsonLdJson}</script>`);
  }
  return tags.join("");
}
