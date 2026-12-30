import { sql } from "drizzle-orm";
import { jobs } from "../drizzle/schema";
import { normalizeEmployerDomain } from "../shared/ownEmployer";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { normalizeTargetRoleUrl } from "../shared/referralUrl";
import { previewJobLink, type JobLinkPreview } from "./jobLinkPreview";
import { captureServerError } from "./sentry";

/** Use only in existing authorized display projections, never quote/classifier inputs. */
export const referralDisplayTitle = sql<string>`coalesce(nullif(trim(${jobs.referralRoleTitle}), ''), ${jobs.title})`;

export type ReferralTitleFailure = "preview_failed" | "timeout" | "url_mismatch" | "not_fresh"
  | "not_fetched" | "company_missing" | "company_mismatch" | "title_missing";

type TitleResult = { title: string; failure?: never } | { title?: never; failure: ReferralTitleFailure };
const PREVIEW_TIMEOUT_MS = 5_000;
const MAX_URL_LENGTH = 4_096;
const MAX_DOMAIN_LENGTH = 253;

/** Reasons the optional title is missing because the provider was slow or its cache was stale: the referral is
 * created without a title and nothing is broken, so they are a warn and not an error event. */
const EXPECTED_DEGRADATION: ReadonlySet<ReferralTitleFailure> = new Set<ReferralTitleFailure>(["timeout", "not_fresh", "not_fetched"]);

function reportReferralTitleFailure(reason: ReferralTitleFailure): void {
  console.warn("[referral-title] optional metadata unavailable", { reason });
  if (EXPECTED_DEGRADATION.has(reason)) return;
  // Never pass a provider error, URL, title or identity to logs/Sentry.
  captureServerError(new Error("Optional referral title unavailable"), { area: "referral_title", reason });
}

function titleFromPreview(input: { targetRoleUrl: string; companyDomain: string }, preview: JobLinkPreview): TitleResult {
  if (input.targetRoleUrl.length > MAX_URL_LENGTH || preview.canonicalUrl.length > MAX_URL_LENGTH
    || normalizeTargetRoleUrl(preview.canonicalUrl) !== normalizeTargetRoleUrl(input.targetRoleUrl)) {
    return { failure: "url_mismatch" };
  }
  if (preview.status !== "fresh") return { failure: "not_fresh" };
  if (preview.fetched !== true) return { failure: "not_fetched" };
  if (!preview.companyDomain || !input.companyDomain) return { failure: "company_missing" };
  if (preview.companyDomain.length > MAX_DOMAIN_LENGTH || input.companyDomain.length > MAX_DOMAIN_LENGTH) {
    return { failure: "company_mismatch" };
  }
  const company = normalizeEmployerDomain(input.companyDomain);
  const previewCompany = normalizeEmployerDomain(preview.companyDomain);
  if (!company || !previewCompany) return { failure: "company_missing" };
  if (company !== previewCompany) return { failure: "company_mismatch" };
  const title = normalizeReferralRoleTitle(preview.roleTitle);
  return title ? { title } : { failure: "title_missing" };
}

/** Optional enrichment outside transactions. Reuses the existing preview/cache/safety boundary exactly once. */
export async function resolveReferralRoleTitle(
  input: { targetRoleUrl: string; companyDomain: string },
  resolve: (url: string) => Promise<string | undefined>,
  dependencies: { preview?: typeof previewJobLink; reportFailure?: (reason: ReferralTitleFailure) => void } = {},
): Promise<string | null> {
  const reportFailure = dependencies.reportFailure ?? reportReferralTitleFailure;
  const timeout = Promise.withResolvers<TitleResult>();
  const timer = setTimeout(() => timeout.resolve({ failure: "timeout" }), PREVIEW_TIMEOUT_MS);
  let result: TitleResult;
  try {
    const work = (async () => titleFromPreview(input, await (dependencies.preview ?? previewJobLink)(input.targetRoleUrl, resolve)))();
    // Promise.race installs a rejection handler on work even if the timer wins.
    result = await Promise.race([work, timeout.promise]);
  } catch {
    result = { failure: "preview_failed" };
  } finally {
    clearTimeout(timer);
  }
  if (result.failure) {
    reportFailure(result.failure);
    return null;
  }
  return result.title;
}
