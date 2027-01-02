// D-094 item 2 (D-264 (2), packet §4.0–4.5): behind JOB_LINK_PREFILL_ENABLED
// (on below; false is the one-line rollback), the ask composer asks the existing public preview route which company
// and role a pasted job link is for. The line is text, never an input the
// seeker must accept, and the send body never carries a preview value
// (askSend.ts is untouched): the server stays the authority. Nothing here
// runs while JOB_LINK_PREFILL_ENABLED is false.
import { useEffect, useState } from "react";
import { z } from "zod";
import type { PublicCompany } from "@shared/companies";
import { ownJobPageId } from "@shared/jobPath";
import { completeTargetRoleUrl, jobLinkFitsCompany, isValidTargetRoleUrl, normalizeTargetRoleUrl } from "@shared/referralUrl";
import { classifySource, type JourneySource } from "@shared/journeyDimensions";
import { timeoutSignal } from "@/lib/abortSignals";

export const JOB_LINK_PREFILL_ENABLED = true;

let testOverride: boolean | null = null;
/** The packet's test seam: production reads the constant above, the release row flips it. */
export function setJobLinkPrefillForTests(value: boolean | null): void { testOverride = value; }
export function jobLinkPrefillEnabled(): boolean { return testOverride ?? JOB_LINK_PREFILL_ENABLED; }

/** The route's payload, additive over the fields onboarding and goal start already read. */
export const jobLinkPreviewSchema = z.object({
  canonicalUrl: z.string(),
  status: z.enum(["fresh", "unreachable"]),
  employerConfidence: z.enum(["verified", "direct-domain", "ambiguous", "unreachable"]),
  companyDomain: z.string().optional(),
  companyName: z.string().optional(),
  roleTitle: z.string().optional(),
  fetched: z.boolean().optional(),
  /** START-catalog-preview (D-754): verified from SkipWait's own job catalog, not a fetched page. */
  catalogListed: z.boolean().optional(),
  /** BUG-3329: the exact directory/discovery company named by a hosted link's tenant (never routed). */
  companySuggestion: z.object({ name: z.string().min(1), domain: z.string().min(1) }).optional(),
  reason: z.string().optional(),
  recoveryAction: z.string().optional(),
});
export type JobLinkPreview = z.infer<typeof jobLinkPreviewSchema>;

/** D-9675 (ASK-jobs-list-known-employer): the preview's own sentence for a jobs-index link (not one posting). */
export const JOBS_LIST_REASON = "This link is a jobs list, not one job posting.";
/** A usable preview whose answer is the jobs-list one (a listing page, never a single posting). */
export function isJobsListPreview(preview: JobLinkPreview | null | undefined): boolean {
  return preview !== null && preview !== undefined && preview.fetched !== false && preview.reason?.trim() === JOBS_LIST_REASON;
}

const SAFE_CONFIDENCE: ReadonlySet<string> = new Set(["verified", "direct-domain"]);
/** A preview that safely names one employer; only these can block a send (§4.4). */
export function isSafePreview(preview: JobLinkPreview | null): preview is JobLinkPreview & { companyDomain: string } {
  return preview !== null && SAFE_CONFIDENCE.has(preview.employerConfidence) && typeof preview.companyDomain === "string" && preview.companyDomain.trim().length > 0;
}
/** `fetched: false` means the body was never requested, so we must not narrate a reachability failure (§15 F2).
 * START-catalog-preview (D-754): a catalog-listed preview is verified by the catalog even though no page was fetched. */
function isUsablePreview(preview: JobLinkPreview): boolean { return preview.fetched !== false || preview.catalogListed === true; }

/**
 * ASK-own-job-page-link (owner, 2 Jan 2027): true when the pasted link is one of SkipWait's own
 * catalog job pages (`https://skipwait.me/jobs/<id>-<slug>`). That address names a posting in our
 * catalog, never an employer: the site's own host is not the company the ask belongs to.
 */
export function isOwnJobPageLink(url: string): boolean {
  return ownJobPageId(completeTargetRoleUrl(url).trim()) !== null;
}

/**
 * ASK-own-job-page-link: a link to our own job page fits the company its catalog posting names.
 * The preview route resolves that employer from the catalog (D-866 does the same on the server), so
 * the link the seeker pasted is the right link for that company even though its host is ours.
 */
export function ownJobPageNamesCompany(url: string, company: JobLinkCompany | null, preview: JobLinkPreview | null): boolean {
  if (company === null || !isOwnJobPageLink(url)) return false;
  return preview !== null && isSafePreview(preview) && domainBelongsToCompany(preview.companyDomain, company.domains);
}

const normalizedHost = (value: string) => value.trim().toLowerCase().replace(/^www\./, "");
export function domainBelongsToCompany(domain: string, companyDomains: readonly string[]): boolean {
  const host = normalizedHost(domain);
  if (!host) return false;
  return companyDomains.some(value => {
    const own = normalizedHost(value);
    return own.length > 0 && (host === own || host.endsWith(`.${own}`));
  });
}

export type JobLinkCompany = Pick<PublicCompany, "name" | "domains">;
export const possessive = (name: string) => `${name}${name.toLowerCase().endsWith("s") ? "’" : "’s"}`;

/** The one mismatch sentence (§4.3/§4.4), or null when the preview names this door's company. */
export function jobLinkMismatch(preview: JobLinkPreview, company: JobLinkCompany, companies: readonly JobLinkCompany[] = []): string | null {
  if (!isUsablePreview(preview) || !isSafePreview(preview)) return null;
  if (domainBelongsToCompany(preview.companyDomain, company.domains)) return null;
  const other = companies.find(item => domainBelongsToCompany(preview.companyDomain, item.domains))?.name ?? preview.companyName?.trim() ?? preview.companyDomain;
  return `This posting looks like ${possessive(other)}, not ${possessive(company.name)}.`;
}

/**
 * What the seeker reads under "Job link" (packet §4.3). Pure: no request and
 * no state. A link that was never fetched shows nothing at all; a fetched
 * preview that cannot name one company keeps today's send and says so.
 */
export function jobLinkLine(input: { url: string; preview: JobLinkPreview | null; company: JobLinkCompany | null; companies?: readonly JobLinkCompany[] }): string | null {
  const { url, preview, company, companies = [] } = input;
  if (!isValidTargetRoleUrl(url)) return null;
  if (preview !== null && !isUsablePreview(preview)) return null;
  if (preview !== null && isSafePreview(preview)) {
    const belongsToTarget = company !== null && domainBelongsToCompany(preview.companyDomain, company.domains);
    if (company !== null && !belongsToTarget) return jobLinkMismatch(preview, company, companies);
    // START-catalog-preview (D-754): a closed catalog job says so plainly; the seeker can still send it.
    if (preview.catalogListed === true && preview.status === "unreachable") {
      const reason = preview.reason?.trim();
      const fallback = "You can still send it; we check the company when you send.";
      return reason ? `${reason} ${fallback}` : fallback;
    }
    const owner = belongsToTarget ? company : companies.find(item => domainBelongsToCompany(preview.companyDomain, item.domains)) ?? null;
    const name = owner?.name ?? preview.companyName?.trim() ?? preview.companyDomain;
    return preview.roleTitle ? `From the posting: ${preview.roleTitle} at ${name}` : `From the posting: a role at ${name}`;
  }
  // Owner, 21 Dec 2026: a link that sits on the company's own domain has already been placed, so the
  // reachability line changes nothing the seeker can do and would say "we could not reach" beside
  // "Matches <company>'s careers site". The line keeps its place for a link we cannot place at all.
  // D-9675: a jobs-list link on the company's own domain is not a reachability note - the jobs-list sentence speaks.
  if (!isJobsListPreview(preview) && company !== null && linkHost(url) !== "" && domainBelongsToCompany(linkHost(url), company.domains)) return null;
  // D-10000000000000000000000000000000000000000000000: on a company door a foreign link that is neither the
  // company's own nor a hosted job board is stopped by the field error ("This link isn’t from <company>...");
  // "You can still send it" would contradict it. A jobs-list link keeps its own sentence (Send is not blocked there).
  if (!isJobsListPreview(preview) && company !== null && !jobLinkFitsCompany(url, company.domains)) return null;
  const reason = preview?.reason?.trim();
  const fallback = "You can still send it; we check the company when you send.";
  return reason ? `${reason} ${fallback}` : fallback;
}

/** The lowercased host of a valid link, without a leading www., or "" when it has none. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

const DEBOUNCE_MS = 450;
const REQUEST_TIMEOUT_MS = 8000;
const CACHE_LIMIT = 50;
/** The last answer per normalized URL, including "no preview", so one link is asked about once. */
const cache = new Map<string, JobLinkPreview | null>();
const inFlight = new Map<string, Promise<JobLinkPreview | null>>();
/** When a request last failed, so sibling consumers of one edit coalesce (F2). */
const failures = new Map<string, number>();
/** A failure is retried after this long; inside it, one typing gesture makes one request. */
export const FAILURE_COALESCE_MS = 3_000;

export function resetJobLinkPreviewForTests(): void { cache.clear(); inFlight.clear(); failures.clear(); }

/**
 * D-937: the closed acquisition source label the browser can compute from `document.referrer`.
 * Only the label is sent; the raw referrer never leaves the page. A test/SSR environment with no
 * document sends `unknown`, which the server counts as a closed label rather than guessing.
 */
export function previewSourceLabel(): JourneySource {
  if (typeof document === "undefined" || typeof window === "undefined") return "unknown";
  return classifySource(document.referrer, window.location.host);
}

async function requestPreview(normalizedUrl: string): Promise<JobLinkPreview | null> {
  const cached = cache.get(normalizedUrl);
  if (cached !== undefined) return cached;
  const active = inFlight.get(normalizedUrl);
  if (active) return active;
  // F2 (PR #1172 review): a timeout, a 429/5xx or a dropped connection is a
  // transport failure, not a verdict on the link. It is never cached as "no
  // preview" for the session; a sibling consumer of the same edit reuses the
  // failure briefly, then the next paste retries the link.
  const failedAt = failures.get(normalizedUrl);
  if (failedAt !== undefined && Date.now() - failedAt < FAILURE_COALESCE_MS) return null;
  const request = (async () => {
    const settle = (value: JobLinkPreview) => {
      if (cache.size >= CACHE_LIMIT) { const oldest = cache.keys().next().value; if (oldest !== undefined) cache.delete(oldest); }
      cache.set(normalizedUrl, value);
      failures.delete(normalizedUrl);
      return value;
    };
    const fail = () => { failures.set(normalizedUrl, Date.now()); return null; };
    try {
      const response = await fetch("/api/job-link/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalizedUrl, source: previewSourceLabel(), step: "ask_link_valid" }),
        signal: timeoutSignal(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) return fail();
      const parsed = jobLinkPreviewSchema.safeParse(await response.json());
      if (!parsed.success || normalizeTargetRoleUrl(parsed.data.canonicalUrl) !== normalizedUrl) return fail();
      return settle(parsed.data);
    } catch {
      return fail();
    } finally {
      inFlight.delete(normalizedUrl);
    }
  })();
  inFlight.set(normalizedUrl, request);
  return request;
}

export type JobLinkPreviewState = { preview: JobLinkPreview | null; pending: boolean };

/**
 * Debounced one-request-per-link preview (§4.2). A 429, 400, network error or
 * timeout resolves to "no preview", never an error banner; a result is kept
 * for its normalized URL, and composer and drawer share one request.
 */
export function useJobLinkPreview(url: string, options?: { enabled?: boolean }): JobLinkPreviewState {
  const enabled = options?.enabled ?? jobLinkPrefillEnabled();
  const normalized = isValidTargetRoleUrl(url) ? normalizeTargetRoleUrl(url) : "";
  const [settled, setSettled] = useState<{ url: string; preview: JobLinkPreview | null }>({ url: "", preview: null });
  useEffect(() => {
    if (!enabled || !normalized) return;
    const cached = cache.get(normalized);
    if (cached !== undefined) { setSettled({ url: normalized, preview: cached }); return; }
    let live = true;
    const timer = setTimeout(() => {
      void requestPreview(normalized).then(preview => { if (live) setSettled({ url: normalized, preview }); });
    }, DEBOUNCE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [enabled, normalized]);
  if (!enabled || !normalized) return { preview: null, pending: false };
  const current = settled.url === normalized ? settled : null;
  return { preview: current?.preview ?? null, pending: current === null };
}
