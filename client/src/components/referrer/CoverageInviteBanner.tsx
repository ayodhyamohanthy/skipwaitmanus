import { useEffect, useRef } from "react";
import { OneTapShareActions } from "@/components/OneTapShareActions";
import { trackClarityEvent } from "@/lib/clarity";

/**
 * Company-coverage growth loop: one link a verified employee (or an invited
 * colleague) can share so someone else at the same company verifies a work
 * email and chooses whether to help. Informational, never a gate.
 */
export function ReferralCoverageInviteBanner({ companyDomain, inviteCode }: { companyDomain: string; inviteCode?: string }) {
  const origin = typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;
  const link = `${origin}/referrer?company=${encodeURIComponent(companyDomain)}${inviteCode ? `&invite=${encodeURIComponent(inviteCode)}` : ""}`;
  const landed = useRef(false);
  // REFER-coverage-invite-funnel-events (D-3500): an invited colleague saw the invitation. Once per mount, no identifier.
  useEffect(() => {
    if (landed.current) return;
    landed.current = true;
    trackClarityEvent("journey_coverage_invite_landed");
  }, []);
  return (
    <section aria-label={`Strengthen private coverage at ${companyDomain}`} className="w-full rounded-[8px] border border-g-hairline bg-g-surface-hover p-4 text-left">
      <p className="eyebrow text-g-ink">Strengthen private coverage</p>
      <p className="mt-2 text-sm leading-6 text-g-ink">A colleague at <strong>{companyDomain}</strong> invited you to verify your work email and choose whether to help. Your work email never appears to job seekers; they see your name and title only after you accept.</p>
      <OneTapShareActions
        title={`Strengthen private coverage at ${companyDomain}`}
        message={`If you work at ${companyDomain}, verify a work email and choose whether to help:`}
        link={link}
        className="mt-3"
      />
    </section>
  );
}
