import { SITE_ORIGIN } from "@shared/siteOrigin";
import { GoalShareButton } from "@/components/goal/GoalShareButton";
import { CompanyReferMeHere } from "@/components/goal/CompanyReferMeHere";
import { noReferrerYetExplainer, referrerPresenceLabel } from "@shared/referrerPresenceCopy";

export type CompanyPresenceValue = "present" | "none" | "unknown" | undefined;

interface CompanyPresenceProps {
  presence: CompanyPresenceValue;
  name: string;
  /** The public company path, e.g. /explore/<slug>. */
  path: string;
  /** Which part to render: the presence line and explainer, the share prompt, or both. */
  part?: "all" | "line" | "share";
  /** Optional labels when the shared URL is a specific page rather than the company page. */
  copyLabel?: string;
  shareLabel?: string;
  copiedText?: string;
}

/**
 * The company slug from the public company path (`/explore/<slug>`). CompanyPresence is also used on
 * non-company paths (a job link), so an unparseable path yields no slug and the refer-me-here control
 * simply does not render there.
 */
function companySlugFromPath(path: string): string | null {
  const match = path.match(/^\/explore\/([^/?#]+)\/?$/);
  if (!match) return null;
  try {
    const slug = decodeURIComponent(match[1]).toLowerCase();
    return /^[a-z0-9][a-z0-9-]{0,63}$/.test(slug) ? slug : null;
  } catch {
    return null;
  }
}

/**
 * D-818 (COMPANY-presence-empty-source): the honest presence line, the no-referrer explainer and the
 * share prompt, shared by the ready jobs list and the empty/unavailable careers-source state so a
 * company with no listed jobs keeps them after hydration.
 */
export function CompanyPresence({
  presence, name, path, part = "all",
  copyLabel = "Copy company link", shareLabel = "Share company page", copiedText = "Company link copied.",
}: CompanyPresenceProps) {
  const known = presence === "present" || presence === "none";
  const url = new URL(path, SITE_ORIGIN).href;
  const companySlug = companySlugFromPath(path);
  return <>
    {part !== "share" && known ? <>
      <p className="mt-1 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{presence === "none" ? referrerPresenceLabel("none", name) : "Verified referrers have joined"}</p>
      {presence === "none" ? <p data-testid="company-jobs-waiting-explainer" className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(name)}</p> : null}
      {presence === "none" && companySlug ? <CompanyReferMeHere companySlug={companySlug} companyName={name} source="company_page" presence={presence} /> : null}
    </> : null}
    {part !== "line" && presence === "none" ? <div className="mt-4 text-g-meta text-g-ink-3">
      <p>Know someone at {name}? Share this page so your request reaches them sooner.</p>
      <GoalShareButton title={`${name} on SkipWait`} text={`Work at ${name}? Verify your work email on SkipWait to see referral requests for your company. You decide each one.`} url={url} copyLabel={copyLabel} shareLabel={shareLabel} copiedText={copiedText} />
    </div> : null}
  </>;
}
