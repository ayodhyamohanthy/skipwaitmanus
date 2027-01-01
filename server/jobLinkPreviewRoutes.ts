import express, { type Express } from "express";
import { completeTargetRoleUrl, isValidTargetRoleUrl, normalizeTargetRoleUrl, reviewedEmployerFromTargetRoleUrl } from "../shared/referralUrl";
import { forbiddenJobHostEmployerToken, isForbiddenJobLinkHost, isPermittedJobBoardHost, isSuccessFactorsVendorHost, permittedJobBoardFromUrl, smartRecruitersJobLinkFromUrl } from "../shared/jobLinkHosts";
import { ownJobPageId } from "../shared/jobPath";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { previewJobLink, type JobLinkPreview } from "./jobLinkPreview";
import { withJobLinkCatalogLookupTimeout, type JobLinkCatalogLookup, type JobLinkCatalogMatch, type JobLinkCatalogPreviewByIdLookup, type JobLinkCatalogPreviewByUrlLookup } from "./jobLinkCatalogLookup";
import { employerHandlesFromTargetUrl, employerSuggestionFromTargetUrl, type EmployerSuggestion } from "./employerSuggestion";
import { classifyDevice, isBotUserAgent, type JourneyDevice, type JourneySource } from "../shared/journeyDimensions";
import { VISIT_COUNTER_STEPS, type FunnelCounterStep } from "../shared/activationFunnel";
import { incrementFunnelStep, isJourneySource } from "./funnelCounter";

type Preview = (url: string, resolve: (url: string) => Promise<string | undefined>) => Promise<JobLinkPreview>;
type SuggestEmployer = (targetRoleUrl: string) => Promise<EmployerSuggestion | undefined>;
export type JobLinkPreviewRouteDeps = {
  resolveEmployerDomainFromTargetUrl: (url: string) => Promise<string | undefined>;
  preview?: Preview;
  /** BUG-3329: exact-name lookup for a hosted link's tenant; defaults to directory/discovery. */
  suggestEmployer?: SuggestEmployer;
  /** START-catalog-preview (D-754): read-only catalog lookup for a permitted board job link; absent means today's answer. */
  lookupCatalogJob?: JobLinkCatalogLookup;
  /** SEARCH-own-job-page-link (D-866): catalog lookup by job id for a SkipWait job page URL; defaults to the catalog read. */
  lookupCatalogJobById?: JobLinkCatalogPreviewByIdLookup;
  /** START-workday-catalog-preview (D-1308): read-only catalog lookup by canonical apply URL for a Workday-hosted link; absent means today's forbidden-host answer. */
  lookupCatalogJobByUrl?: JobLinkCatalogPreviewByUrlLookup;
  /** D-937: best-effort aggregate visit counter; defaults to the funnelDaily increment. */
  recordFunnelVisit?: (step: FunnelCounterStep, source: JourneySource, device: JourneyDevice) => void | Promise<unknown>;
};

/** The person route's own invalid-link sentence; the agent route answers the same one (D-443). */
export const JOB_LINK_PREVIEW_INVALID_URL_ERROR = "Paste a complete public HTTP(S) job link.";
/** The person route's own failure sentence when the preview cannot be resolved safely. */
export const JOB_LINK_PREVIEW_UNSAFE_ERROR = "We could not safely preview this job link.";

/** The read-only preview inputs: the same deps without the person route's browser visit counter. */
export type JobLinkPreviewRequestDeps = Omit<JobLinkPreviewRouteDeps, "recordFunnelVisit">;

/** `invalid_url` carries the person route's 400 sentence; `unavailable` its safe-failure sentence. */
export type JobLinkPreviewRequestOutcome =
  | { ok: true; result: JobLinkPreview }
  | { ok: false; kind: "invalid_url" | "unavailable"; error: string };

const VISIT_STEP_SET: ReadonlySet<string> = new Set(VISIT_COUNTER_STEPS);

function isVisitCounterStep(value: unknown): value is (typeof VISIT_COUNTER_STEPS)[number] {
  return typeof value === "string" && VISIT_STEP_SET.has(value);
}

/**
 * D-937: count one valid preview request. The client sends the closed `source` and `step` labels;
 * the server validates them — `step` must be one of the two visit labels, never a drawer step — and
 * derives the device from the User-Agent. Missing or invalid labels and obvious bots are not
 * counted, and the request's Referer is never read as the source. The increment is fired without
 * awaiting it ahead of the response, and a failure never fails the preview.
 */
function recordPreviewVisit(req: express.Request, deps: JobLinkPreviewRouteDeps): void {
  const userAgent = req.headers["user-agent"];
  if (isBotUserAgent(userAgent)) return;
  const source = req.body?.source;
  const step = req.body?.step;
  if (!isJourneySource(source) || !isVisitCounterStep(step)) return;
  const device = classifyDevice(userAgent);
  const record = deps.recordFunnelVisit ?? incrementFunnelStep;
  try {
    void Promise.resolve(record(step, source, device)).catch(() => undefined);
  } catch { /* a counter failure never fails the preview */ }
}

/** START-catalog-preview (D-754): a catalog-listed job is verified by SkipWait's own catalog, never a fetched page. */
function catalogPreview(canonicalUrl: string, match: JobLinkCatalogMatch): JobLinkPreview {
  if (match.closed) {
    return {
      canonicalUrl, status: "unreachable", employerConfidence: "verified",
      companyDomain: match.companyDomain, companyName: match.companyName, roleTitle: match.roleTitle,
      fetched: false, catalogListed: true,
      reason: "This role is no longer listed.",
      recoveryAction: "Check that the job is still open, then continue.",
    };
  }
  return {
    canonicalUrl, status: "fresh", employerConfidence: "verified",
    companyDomain: match.companyDomain, companyName: match.companyName, roleTitle: match.roleTitle,
    fetched: false, catalogListed: true,
    reason: "This role is listed in our job catalog.",
    recoveryAction: "Continue to your resume.",
  };
}

/** A suggestion is only a hint for the seeker; its failure never breaks the preview. */
async function safeSuggestion(suggest: SuggestEmployer, targetRoleUrl: string): Promise<EmployerSuggestion | undefined> {
  if (employerHandlesFromTargetUrl(targetRoleUrl).length === 0) return undefined;
  try { return await suggest(targetRoleUrl); } catch { return undefined; }
}

const hits = new Map<string, { start: number; count: number }>();
let calls = 0;

function prune(now: number) {
  if (++calls % 100 !== 0 && hits.size < 5000) return;
  hits.forEach((value, key) => { if (now - value.start >= 60000) hits.delete(key); });
  while (hits.size > 5000) hits.delete(hits.keys().next().value!);
}

/** START-workday-catalog-preview (D-1308): only Workday-hosted links consult the catalog by apply URL; every other forbidden host keeps today's answer. */
function isWorkdayCatalogHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  return ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"].some(domain => normalized === domain || normalized.endsWith(`.${domain}`));
}

/**
 * JOBS-url-any: a host we may not read is never fetched to "check" (D-452 (4)). Its company can
 * come only from an exact reviewed listing or one unambiguous link-text handle (for example
 * `<company>.wd5.myworkdayjobs.com`); anything else is an honest "couldn't read this link".
 */
async function previewForbiddenHost(canonicalUrl: string, deps: JobLinkPreviewRequestDeps, suggest: SuggestEmployer): Promise<JobLinkPreview> {
  const reviewed = reviewedEmployerFromTargetRoleUrl(canonicalUrl);
  if (reviewed) {
    return {
      canonicalUrl, status: "fresh", employerConfidence: "verified",
      companyDomain: reviewed.domain, companyName: reviewed.name, fetched: false,
      reason: "Company identified from the job link.", recoveryAction: "Continue to your resume.",
    };
  }
  if (forbiddenJobHostEmployerToken(canonicalUrl)) {
    let domain: string | undefined;
    try { domain = await deps.resolveEmployerDomainFromTargetUrl(canonicalUrl); } catch { domain = undefined; }
    if (domain) {
      return {
        canonicalUrl, status: "fresh", employerConfidence: "verified",
        companyDomain: domain, fetched: false,
        reason: "Company identified from the job link.", recoveryAction: "Continue to your resume.",
      };
    }
  }
  // BUG-3329: the link names its tenant (for example `nvidia.wd5.myworkdayjobs.com`); offer the
  // exact directory/discovery company as a confirmable suggestion, never a routed employer.
  const suggestion = await safeSuggestion(suggest, canonicalUrl);
  return {
    canonicalUrl, status: "unreachable", employerConfidence: "unreachable", fetched: false,
    ...(suggestion ? { companySuggestion: suggestion } : {}),
    reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
  };
}

/**
 * AGENT-ACT-job-link-preview (D-443 (2), D-110000000000): resolve one pasted job link into the
 * same strict JobLinkPreview the person's POST /api/job-link/preview route answers — the same URL
 * validation, own-job-page (D-866), permitted-board (D-754), Workday (D-1308), SmartRecruiters
 * (D-1296) and SuccessFactors (D-1328) catalog branches, forbidden-host rules, previewJobLink and
 * employer suggestion. Never records a browser visit: the person route keeps `recordPreviewVisit`
 * beside its per-IP limiter and cache headers, and the agent route records no funnel count.
 */
export async function previewJobLinkRequest(input: { url: string }, deps: JobLinkPreviewRequestDeps): Promise<JobLinkPreviewRequestOutcome> {
  const url = input.url;
  if (url.length > 4096 || !isValidTargetRoleUrl(url)) return { ok: false, kind: "invalid_url", error: JOB_LINK_PREVIEW_INVALID_URL_ERROR };
  let host = "";
  try { host = new URL(completeTargetRoleUrl(url)).hostname.toLowerCase().replace(/\.$/, ""); } catch { host = ""; }
  try {
    const suggest = deps.suggestEmployer ?? employerSuggestionFromTargetUrl;
    const forbidden = isForbiddenJobLinkHost(host);
    const canonicalUrl = normalizeTargetRoleUrl(url);
    // SEARCH-own-job-page-link (D-866): a SkipWait job page URL names a catalog job by its id, never
    // the skipwait.me directory company; answer it from the catalog like the D-754 board preview.
    let result: JobLinkPreview | undefined;
    const ownJobId = ownJobPageId(canonicalUrl);
    if (ownJobId !== null) {
      let match: JobLinkCatalogMatch | null = null;
      try {
        const lookup = deps.lookupCatalogJobById ?? (await import("./jobLinkCatalogLookup")).createJobLinkCatalogPreviewByIdLookup();
        match = await withJobLinkCatalogLookupTimeout(lookup(ownJobId));
      } catch { match = null; }
      result = match ? catalogPreview(canonicalUrl, match) : {
        canonicalUrl, status: "unreachable", employerConfidence: "unreachable", fetched: false,
        reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
      };
    }
    // START-catalog-preview (D-754): answer a permitted board job from the open catalog row before
    // today's hosted-board answer. Forbidden hosts are never looked up; a failed read falls back.
    if (!result && !forbidden && deps.lookupCatalogJob) {
      const board = permittedJobBoardFromUrl(canonicalUrl);
      if (board?.isJobUrl && board.externalId) {
        try {
          const match = await withJobLinkCatalogLookupTimeout(deps.lookupCatalogJob({ provider: board.provider, boardToken: board.boardToken, externalId: board.externalId }));
          if (match) result = catalogPreview(canonicalUrl, match);
        } catch { /* A catalog read failure falls back to today's answer. */ }
      }
    }
    // START-workday-catalog-preview (D-1308): a Workday-hosted link that matches an open catalog row
    // answers from that row (read-only, never fetching the host); any link with no match keeps today's
    // forbidden-host answer.
    if (!result && forbidden && deps.lookupCatalogJobByUrl && isWorkdayCatalogHost(host)) {
      try {
        const match = await withJobLinkCatalogLookupTimeout(deps.lookupCatalogJobByUrl(canonicalUrl));
        if (match) result = catalogPreview(canonicalUrl, match);
      } catch { /* A catalog read failure falls back to today's forbidden-host answer. */ }
    }
    // START-smartrecruiters-preview (D-1296): a SmartRecruiters job link the catalog holds answers
    // from its verified catalog row by board token and posting id. The host stays forbidden and is
    // never fetched; a miss, timeout or error falls through to today's forbidden-host answer. Every
    // other forbidden host never reaches the catalog lookup.
    if (!result && forbidden && deps.lookupCatalogJob) {
      const job = smartRecruitersJobLinkFromUrl(canonicalUrl);
      if (job) {
        try {
          const match = await withJobLinkCatalogLookupTimeout(deps.lookupCatalogJob(job));
          if (match) result = catalogPreview(canonicalUrl, match);
        } catch { /* A catalog read failure falls back to today's forbidden-host answer. */ }
      }
    }
    // START-successfactors-catalog-preview (D-1328): a SuccessFactors-hosted link that matches an open
    // catalog row by canonical apply URL answers from that row before the page fetch: a non-forbidden
    // company career-site host (for example southasiacareers.deloitte.com, identified by its verified
    // catalog row) and a forbidden SuccessFactors vendor host. The lookup already requires an open row, a
    // verified source and a listed company; a miss, timeout or error falls through to today's answer, and
    // a forbidden vendor host is never fetched. Permitted boards keep their D-754 branch untouched.
    if (!result && deps.lookupCatalogJobByUrl && (isSuccessFactorsVendorHost(host) || (!forbidden && !isPermittedJobBoardHost(host)))) {
      try {
        const match = await withJobLinkCatalogLookupTimeout(deps.lookupCatalogJobByUrl(canonicalUrl));
        if (match) result = catalogPreview(canonicalUrl, match);
      } catch { /* A catalog read failure falls back to today's answer. */ }
    }
    if (!result) {
      result = forbidden
        ? await previewForbiddenHost(canonicalUrl, deps, suggest)
        : await (deps.preview ?? previewJobLink)(url, deps.resolveEmployerDomainFromTargetUrl);
    }
    // BUG-3329: a permitted hosted board a strict resolver could not name (for example an
    // unknown Lever/Teamtailor tenant) still gets its tenant's exact company as a suggestion.
    if (ownJobId === null && !forbidden && !result.companyDomain && !result.companySuggestion) {
      const suggestion = await safeSuggestion(suggest, result.canonicalUrl || canonicalUrl);
      if (suggestion) result = { ...result, companySuggestion: suggestion };
    }
    return { ok: true, result };
  } catch {
    return { ok: false, kind: "unavailable", error: JOB_LINK_PREVIEW_UNSAFE_ERROR };
  }
}

export function registerJobLinkPreviewRoutes(app: Express, deps: JobLinkPreviewRouteDeps) {
  app.post("/api/job-link/preview", express.json({ limit: "8kb" }), async (req, res) => {
    const serialized = JSON.stringify(req.body ?? {});
    if (Buffer.byteLength(serialized) > 8192) return res.status(413).json({ error: "Request body is too large" });
    const key = req.ip || "unknown";
    const now = Date.now();
    prune(now);
    const hit = hits.get(key);
    if (hit && now - hit.start < 60000 && hit.count >= 12) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + 60000, now));
      return res.status(429).json({ error: "Too many previews. Wait a minute and try again." });
    }
    hits.set(key, !hit || now - hit.start >= 60000 ? { start: now, count: 1 } : { ...hit, count: hit.count + 1 });
    const url = typeof req.body?.url === "string" ? req.body.url : "";
    const outcome = await previewJobLinkRequest({ url }, deps);
    if (!outcome.ok) {
      if (outcome.kind === "invalid_url") return res.status(400).json({ error: outcome.error });
      return res.set("Cache-Control", "no-store").status(400).json({ error: outcome.error });
    }
    res.set("Cache-Control", `public, max-age=${outcome.result.status === "fresh" ? 120 : 15}`);
    recordPreviewVisit(req, deps);
    return res.json(outcome.result);
  });
}
