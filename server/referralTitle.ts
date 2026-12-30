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

// POOL-adjacent instrument (30 Dec 2026): a warn per request is not a signal anyone can watch, so the three expected
// reasons are counted in process and the hourly tick prints one line with the count per reason. A spike in that line
// is the alarm the error tracker no longer carries, and a line of zeros is proof the hour was quiet rather than unread.
// The counter is per container, like every in-process counter here: a rollout shows one line per instance.
const degradationCounts = new Map<ReferralTitleFailure, number>();

/** The reasons the hourly line reports. Every other reason still reaches the error tracker and is not counted here. */
export const COUNTED_DEGRADATIONS = ["timeout", "not_fresh", "not_fetched"] as const;

/** Reads the counts since the last read and resets them, so one line describes exactly one hour. */
export function takeDegradationCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const reason of COUNTED_DEGRADATIONS) counts[reason] = degradationCounts.get(reason) ?? 0;
  // POOL/REFERRAL-title-split: the reasons that still reach the error tracker are counted too. Without them the line
  // said "three expected reasons were quiet" and could not say why the issue was still firing - which is exactly the
  // question the six events after 05:23Z on 30 Dec left open.
  // forEach rather than for-of: this tsconfig does not enable downlevelIteration, so iterating a Map directly is a
  // typecheck error even though the runtime is fine.
  degradationCounts.forEach((count, reason) => { if (count > 0 && !(reason in counts)) counts[reason] = count; });
  degradationCounts.clear();
  return counts;
}

/** One stable prefix, greppable next to [pool-facts]. Printed every hour, zeros included. */
export function degradationLogLine(counts: Record<string, number>): string {
  const ordered = [...COUNTED_DEGRADATIONS, ...Object.keys(counts).filter(reason => !(COUNTED_DEGRADATIONS as readonly string[]).includes(reason)).sort()];
  return `[referral-title] warns last hour ${ordered.map(reason => `${reason}=${counts[reason] ?? 0}`).join(" ")}`;
}

function reportReferralTitleFailure(reason: ReferralTitleFailure): void {
  console.warn("[referral-title] optional metadata unavailable", { reason });
  // Every reason is counted, not only the silenced ones: the hourly line has to be able to say which class is still
  // firing, because the Sentry capture of the others cannot be read back (P8 adds the tag that fixes that).
  degradationCounts.set(reason, (degradationCounts.get(reason) ?? 0) + 1);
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
