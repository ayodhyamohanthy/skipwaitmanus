// Goal /settings > Account: the work-email next step, the D-057 continuity controls (behind
// REFERRER_CONTINUITY_ENABLED; on in wrangler.jsonc:127, runtimeFlag default off), device sessions and the account-deletion review request.
// Next step is chosen, not stacked: the continuity panel and sheets add no second black primary.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { useCompanyAccess } from "@/components/settings/settingsQueries";
import { hasVerifiedWorkEmail, type TokenSource } from "@/components/settings/settingsApi";
import { GoalButton, GoalNextStep, GoalSkeletonRows, GoalVerifiedMark } from "@/components/goal";
import { Link } from "wouter";
import { PASSWORD_EVERYONE_ENABLED } from "@shared/emailSignIn";
import { REFERRER_CONTINUITY_ENABLED, REFERRER_EMPLOYMENT_CHANGE_ENABLED } from "@shared/referrerContinuity";
import { EmploymentSheet } from "@/components/continuity/EmploymentSheet";
import { PersonalLoginSheet } from "@/components/continuity/PersonalLoginSheet";
import { ReferrerContinuityPanel } from "@/components/continuity/ReferrerContinuityPanel";
import { useInvalidateReferrerContinuity, useReferrerContinuityState } from "@/hooks/useReferrerContinuity";
import { captureSettingsContinuityFragment, type ContinuityLinkFragment } from "@/lib/referrerContinuityApi";
import { seekerForgotPasswordHref } from "@/lib/seekerPasswordReturn";
import { DeleteAccountPanel, SessionsPanel } from "./accountPanels";

// Read and strip a linking return before first render/network/telemetry; kept in memory only.
const capturedContinuity = captureSettingsContinuityFragment();
const initialContinuityReturn: ContinuityLinkFragment | null = capturedContinuity?.kind === "google" || capturedContinuity?.kind === "invalid" ? capturedContinuity : null;

function workEmailNextStep(accessPending: boolean, accessError: boolean, accessFetching: boolean, retryAccess: () => void, data: { verifiedCompanyAccess: boolean; workEmailDomain: string | null } | undefined, verified: boolean) {
  if (accessPending) return <div className="mt-2"><GoalSkeletonRows density="company" count={2} /></div>;
  if (accessError) {
    return (
      <GoalNextStep reason="We could not check your work email. Nothing was changed.">
        <GoalButton className="mt-4" variant="primary" touch="large" busy={accessFetching} busyLabel="Trying again…" onClick={retryAccess}>Try again</GoalButton>
      </GoalNextStep>
    );
  }
  if (!data) return null;
  return verified ? (
    <GoalNextStep reason="A verified company email unlocks private Job Referrer access. It is never shown to Job Seekers.">
      <GoalVerifiedMark as="p" className="mt-3">{`Verified · ${data.workEmailDomain ?? "work email"}`}</GoalVerifiedMark>
      <p className="mt-1 text-g-meta text-g-ink-2">Your account can receive private company referral requests.</p>
      <GoalButton className="mt-4" variant="primary" touch="large" asChild><Link href="/referrer">Switch to Job Referrer mode</Link></GoalButton>
    </GoalNextStep>
  ) : (
    <GoalNextStep reason="A verified company email unlocks private Job Referrer access. It is never shown to Job Seekers.">
      <p className="mt-3 text-g-label text-g-ink">No verified work email yet</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Use a company email and confirm the one-time code to unlock Job Referrer mode.</p>
      <GoalButton className="mt-4" variant="primary" touch="large" asChild><Link href={`/verify?returnTo=${encodeURIComponent("/settings?section=account")}`}>Add work email</Link></GoalButton>
    </GoalNextStep>
  );
}

export default function AccountSection({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const access = useCompanyAccess(getToken);
  const verified = hasVerifiedWorkEmail(access.data);
  const continuity = useReferrerContinuityState();
  const invalidate = useInvalidateReferrerContinuity();
  const { userId } = useAuth();
  const accountId = typeof userId === "string" ? userId : "";
  const [loginOpen, setLoginOpen] = useState(() => initialContinuityReturn?.kind === "google" || initialContinuityReturn?.kind === "invalid");
  const [employmentOpen, setEmploymentOpen] = useState(false);
  const [returnFragment, setReturnFragment] = useState<ContinuityLinkFragment | null>(initialContinuityReturn);
  const loginTrigger = useRef<HTMLButtonElement>(null);
  const employmentTrigger = useRef<HTMLButtonElement>(null);
  const loginWasOpen = useRef(loginOpen);
  const employmentWasOpen = useRef(false);
  // Closing a sheet restores focus to the control that opened it (Escape and Cancel both).
  useEffect(() => {
    if (!loginOpen && loginWasOpen.current) loginTrigger.current?.focus();
    loginWasOpen.current = loginOpen;
  }, [loginOpen]);
  useEffect(() => {
    if (!employmentOpen && employmentWasOpen.current) employmentTrigger.current?.focus();
    employmentWasOpen.current = employmentOpen;
  }, [employmentOpen]);

  const retryAccess = () => { void access.refetch(); };
  const offlineLine = !online ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">You're offline. Reconnect to make changes. Nothing was changed.</p> : null;

  if (!REFERRER_CONTINUITY_ENABLED) {
    return (
      <>
        {workEmailNextStep(access.isPending, access.isError, access.isFetching, retryAccess, access.data, verified)}

        {PASSWORD_EVERYONE_ENABLED ? (
          <section className="mt-8">
            <h3 className="text-g-heading text-g-ink">Password</h3>
            <p className="mt-2 text-g-meta text-g-ink-2">Save a password so next time is one tap. You can also use Forgot password to set one.</p>
            <GoalButton className="mt-4" variant="outline" asChild><Link href={seekerForgotPasswordHref("/settings?section=account")}>Set or change password</Link></GoalButton>
          </section>
        ) : null}

        <SessionsPanel getToken={getToken} online={online} />
        <DeleteAccountPanel getToken={getToken} online={online} />
      </>
    );
  }

  const ready = continuity.status === "ready" ? continuity.state : null;
  const hasRecord = ready !== null && (ready.employment !== "unverified" || ready.history.acceptedCount > 0 || ready.personalLogin === "linked");
  let continuityNextStep: ReactNode = null;
  if (continuity.status === "checking") continuityNextStep = <div className="mt-2"><GoalSkeletonRows density="company" count={2} /></div>;
  else if (continuity.status === "offline") {
    continuityNextStep = (
      <GoalNextStep reason="You're offline. Reconnect to change your personal login or work email. Nothing was changed.">
        {offlineLine}
        <GoalButton className="mt-4" variant="primary" touch="large" disabledReason="Reconnect to continue.">Reconnect to continue</GoalButton>
      </GoalNextStep>
    );
  } else if (continuity.status === "error") {
    continuityNextStep = (
      <GoalNextStep reason="We could not check your personal login or record. Nothing was changed.">
        <GoalButton className="mt-4" variant="primary" touch="large" busy={continuity.retrying} busyLabel="Trying again…" onClick={continuity.retry}>Try again</GoalButton>
      </GoalNextStep>
    );
  } else if (ready) {
    if (ready.personalLogin === "absent" && hasRecord) {
      continuityNextStep = (
        <GoalNextStep reason="Add a personal login so your referral record stays with you after a job change or a break.">
          <p className="mt-3 text-g-label text-g-ink">Keep your referral record</p>
          <GoalButton ref={loginTrigger} className="mt-4" variant="primary" touch="large" disabledReason={!online ? "Reconnect to add a personal login." : undefined} onClick={() => setLoginOpen(true)}>Add a personal login</GoalButton>
          {offlineLine}
        </GoalNextStep>
      );
    } else if (ready.personalLogin === "linked" && REFERRER_EMPLOYMENT_CHANGE_ENABLED && ready.employment !== "unverified") {
      continuityNextStep = (
        <GoalNextStep reason={ready.employment === "gap" ? "You're between companies. Add your next work email when you're ready; your private record stays with you." : "Update your work email if you move, or tell us you've left. You confirm the change once."}>
          <p className="mt-3 text-g-label text-g-ink">{ready.employment === "gap" ? "Between companies" : "Your work email"}</p>
          {ready.employment === "verified" && ready.companyDomain ? <GoalVerifiedMark as="p" className="mt-1">{`Verified · ${ready.companyDomain}`}</GoalVerifiedMark> : null}
          <GoalButton ref={employmentTrigger} className="mt-4" variant="primary" touch="large" disabledReason={!online ? "Reconnect to change your work email." : undefined} onClick={() => setEmploymentOpen(true)}>{ready.employment === "gap" ? "Add work email" : "Update your work email"}</GoalButton>
          {offlineLine}
        </GoalNextStep>
      );
    }
  }

  return (
    <>
      {continuityNextStep ?? workEmailNextStep(access.isPending, access.isError, access.isFetching, retryAccess, access.data, verified)}

      {continuityNextStep && access.data ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          {verified ? <GoalVerifiedMark as="p">{`Verified · ${access.data.workEmailDomain ?? "work email"}`}</GoalVerifiedMark> : <p className="text-g-meta text-g-ink-2">No verified work email yet.</p>}
          {verified
            ? <GoalButton variant="outline" size="sm" asChild><Link href="/referrer">Switch to Job Referrer mode</Link></GoalButton>
            : <GoalButton variant="outline" size="sm" asChild><Link href={`/verify?returnTo=${encodeURIComponent("/settings?section=account")}`}>Add work email</Link></GoalButton>}
        </div>
      ) : null}
      {continuityNextStep && access.isError ? (
        <div role="alert" className="mt-4">
          <p className="text-g-meta text-g-ink-2">We could not check your work email. Nothing was changed.</p>
          <GoalButton className="mt-2" size="sm" variant="ghost" flush busy={access.isFetching} busyLabel="Trying again…" onClick={retryAccess}>Try again</GoalButton>
        </div>
      ) : null}

      {continuity.status === "ready" ? <ReferrerContinuityPanel status={continuity} /> : null}

      {accountId ? (
        <>
          <PersonalLoginSheet open={loginOpen} onOpenChange={setLoginOpen} userId={accountId} getToken={getToken} online={online}
            returnFragment={returnFragment} onReturnConsumed={() => setReturnFragment(null)} onCommitted={invalidate} />
          {REFERRER_EMPLOYMENT_CHANGE_ENABLED && continuity.status === "ready" ? (
            <EmploymentSheet open={employmentOpen} onOpenChange={setEmploymentOpen} state={continuity.state} getToken={getToken} online={online}
              onCommitted={invalidate} onStale={async () => { await invalidate(); }} />
          ) : null}
        </>
      ) : null}

      {PASSWORD_EVERYONE_ENABLED ? (
        <section className="mt-8">
          <h3 className="text-g-heading text-g-ink">Password</h3>
          <p className="mt-2 text-g-meta text-g-ink-2">Save a password so next time is one tap. You can also use Forgot password to set one.</p>
          <GoalButton className="mt-4" variant="outline" asChild><Link href={seekerForgotPasswordHref("/settings?section=account")}>Set or change password</Link></GoalButton>
        </section>
      ) : null}

      <SessionsPanel getToken={getToken} online={online} />
      <DeleteAccountPanel getToken={getToken} online={online} />
    </>
  );
}
