import { SITE_ORIGIN } from "@shared/publicRoutes";
import { GoalShareButton } from "@/components/goal/GoalShareButton";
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
  return <>
    {part !== "share" && known ? <>
      <p className="mt-1 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{presence === "none" ? referrerPresenceLabel("none", name) : "Verified referrers have joined"}</p>
      {presence === "none" ? <p data-testid="company-jobs-waiting-explainer" className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(name)}</p> : null}
    </> : null}
    {part !== "line" && presence === "none" ? <div className="mt-4 text-g-meta text-g-ink-3">
      <p>Know someone at {name}? Share this page so your request reaches them sooner.</p>
      <GoalShareButton title={`${name} on SkipWait`} text={`Work at ${name}? Verify your work email on SkipWait to see referral requests for your company. You decide each one.`} url={url} copyLabel={copyLabel} shareLabel={shareLabel} copiedText={copiedText} />
    </div> : null}
  </>;
}
