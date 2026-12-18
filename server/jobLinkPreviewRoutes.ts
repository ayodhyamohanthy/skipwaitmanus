import express, { type Express } from "express";
import { completeTargetRoleUrl, isValidTargetRoleUrl, normalizeTargetRoleUrl, reviewedEmployerFromTargetRoleUrl } from "../shared/referralUrl";
import { forbiddenJobHostEmployerToken, isForbiddenJobLinkHost } from "../shared/jobLinkHosts";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { previewJobLink, type JobLinkPreview } from "./jobLinkPreview";
import { employerHandlesFromTargetUrl, employerSuggestionFromTargetUrl, type EmployerSuggestion } from "./employerSuggestion";

type Preview = (url: string, resolve: (url: string) => Promise<string | undefined>) => Promise<JobLinkPreview>;
type SuggestEmployer = (targetRoleUrl: string) => Promise<EmployerSuggestion | undefined>;
export type JobLinkPreviewRouteDeps = {
  resolveEmployerDomainFromTargetUrl: (url: string) => Promise<string | undefined>;
  preview?: Preview;
  /** BUG-3329: exact-name lookup for a hosted link's tenant; defaults to directory/discovery. */
  suggestEmployer?: SuggestEmployer;
};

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

/**
 * JOBS-url-any: a host we may not read is never fetched to "check" (D-452 (4)). Its company can
 * come only from an exact reviewed listing or one unambiguous link-text handle (for example
 * `<company>.wd5.myworkdayjobs.com`); anything else is an honest "couldn't read this link".
 */
async function previewForbiddenHost(canonicalUrl: string, deps: JobLinkPreviewRouteDeps, suggest: SuggestEmployer): Promise<JobLinkPreview> {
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
    if (url.length > 4096 || !isValidTargetRoleUrl(url)) return res.status(400).json({ error: "Paste a complete public HTTP(S) job link." });
    let host = "";
    try { host = new URL(completeTargetRoleUrl(url)).hostname.toLowerCase().replace(/\.$/, ""); } catch { host = ""; }
    try {
      const suggest = deps.suggestEmployer ?? employerSuggestionFromTargetUrl;
      const forbidden = isForbiddenJobLinkHost(host);
      let result = forbidden
        ? await previewForbiddenHost(normalizeTargetRoleUrl(url), deps, suggest)
        : await (deps.preview ?? previewJobLink)(url, deps.resolveEmployerDomainFromTargetUrl);
      // BUG-3329: a permitted hosted board a strict resolver could not name (for example an
      // unknown Lever/Teamtailor tenant) still gets its tenant's exact company as a suggestion.
      if (!forbidden && !result.companyDomain && !result.companySuggestion) {
        const suggestion = await safeSuggestion(suggest, result.canonicalUrl || normalizeTargetRoleUrl(url));
        if (suggestion) result = { ...result, companySuggestion: suggestion };
      }
      res.set("Cache-Control", `public, max-age=${result.status === "fresh" ? 120 : 15}`);
      return res.json(result);
    } catch {
      return res.set("Cache-Control", "no-store").status(400).json({ error: "We could not safely preview this job link." });
    }
  });
}
