// ACTIVATION-coverage-before-resume (#99) on the ask composer: the same public coverage read
// /start makes (GET /api/company-coverage/:domain), used here because the resume is added on this
// screen rather than at /start. A seeker sees whether any verified employee can review the request
// before the resume block asks them for a document.
//
// The read is one public, rate-limited SELECT of the directory's own presence (D-174: no person, no
// count). A refusal, an offline fetch or a malformed body leaves the answer "unavailable" so the
// caller can say something neutral instead of claiming coverage it did not read. The query keys on
// the normalised domain, so typing in the link field never shows the previous company's answer.
import { useEffect, useState } from "react";
import {
  COMPANY_COVERAGE_DOMAIN_PATTERN,
  COMPANY_COVERAGE_PATH,
  companyCoverageClientSchema,
  normalizeCoverageDomain,
  type CompanyCoverageClientResponse,
} from "@shared/companyCoverage";

export type CompanyCoverageRead =
  /** No company to ask about yet (no link, no company selected). */
  | { state: "unknown" }
  /** The read is in flight for this domain. */
  | { state: "pending" }
  /** The directory answered. */
  | { state: "ready"; coverage: CompanyCoverageClientResponse }
  /** The read failed or could not be trusted; say nothing about coverage. */
  | { state: "unavailable" };

export function useCompanyCoverage(domain: string | null | undefined): CompanyCoverageRead {
  const normalized = domain ? normalizeCoverageDomain(domain) : "";
  const valid = normalized.length > 0 && normalized.length <= 253 && COMPANY_COVERAGE_DOMAIN_PATTERN.test(normalized);
  const [answer, setAnswer] = useState<{ domain: string; coverage?: CompanyCoverageClientResponse; failed: boolean } | null>(null);
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${COMPANY_COVERAGE_PATH}/${encodeURIComponent(normalized)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!response.ok) { setAnswer({ domain: normalized, failed: true }); return; }
        const parsed = companyCoverageClientSchema.safeParse(await response.json());
        if (controller.signal.aborted) return;
        setAnswer(parsed.success && parsed.data.domain === normalized
          ? { domain: normalized, coverage: parsed.data, failed: false }
          : { domain: normalized, failed: true });
      } catch {
        if (!controller.signal.aborted) setAnswer({ domain: normalized, failed: true });
      }
    })();
    return () => controller.abort();
  }, [normalized, valid]);
  if (!valid) return { state: "unknown" };
  if (!answer || answer.domain !== normalized) return { state: "pending" };
  return answer.failed || !answer.coverage ? { state: "unavailable" } : { state: "ready", coverage: answer.coverage };
}
