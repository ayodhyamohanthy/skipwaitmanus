// REFER-company-verify-link (D-940, D-919, D-057) and REFER-door-entries (D-948):
// the company-page and demand-line "Verify your work email" links follow the
// signed-in referrer verdict. A signed-out visitor meets the referrer door /refer
// before any work-email field (D-508/D-511); a signed-in unverified account adds
// its work email at the in-portal /verify enrollment (never the standalone sign-in,
// which would mint a session for another account); a code_required session gets
// the in-session step-up; a verified referrer gets a real next step.
import { Suspense, type ReactNode } from "react";
import { Link } from "wouter";
import { QuietBoundary } from "@/components/app-states/QuietBoundary";
import { GoalErrorState } from "@/components/goal/GoalStates";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";

const GoalWorkEmailStepUp = lazyWithReload(() => import("@/components/goal/GoalWorkEmailStepUp").then(module => ({ default: module.GoalWorkEmailStepUp })));

export type ReferrerVerifyLinkProps = {
  children: ReactNode;
  /** The company's primary domain, for the verified referrer's next step. */
  companyDomain?: string | null;
  className?: string;
  onClick?: () => void;
};

const normalizeDomain = (value: string | null | undefined): string => (value ?? "").trim().toLowerCase();

export function ReferrerVerifyLink({ children, companyDomain, className, onClick }: ReferrerVerifyLinkProps) {
  const access = useReferrerAccess();
  if (access.status === "code_required") return (
    <QuietBoundary name="referrer-work-email-step-up" fallback={
      <GoalErrorState title="We couldn’t load work email verification" retry={{ label: "Reload page", onClick: () => window.location.reload() }} />
    }>
      <Suspense fallback={<span className={className}>{children}</span>}>
        <GoalWorkEmailStepUp access={access.access} />
      </Suspense>
    </QuietBoundary>
  );
  if (access.status === "checking") return <span className={className}>{children}</span>;
  if (access.status === "unverified") {
    // REFER-verify-company-context (D-1012): keep the company page's company on the enrollment link,
    // so the colleague lands on /verify with their employer preselected instead of searching for it.
    const domain = normalizeDomain(companyDomain);
    return <Link href={domain ? `/verify?company=${encodeURIComponent(domain)}` : "/verify"} className={className} onClick={onClick}>{children}</Link>;
  }
  if (access.status === "verified") {
    const domain = normalizeDomain(companyDomain);
    const sameCompany = domain !== "" && domain === normalizeDomain(access.access.domain);
    return sameCompany
      ? <Link href="/queue" className={className} onClick={onClick}>Review referral requests</Link>
      : <Link href="/post-opportunity" className={className} onClick={onClick}>Share a role</Link>;
  }
  // signed-out: the referrer door before any work-email field (D-508/D-511).
  if (access.status === "signed-out") return <Link href={REFER_DOOR_ROUTE} className={className} onClick={onClick}>{children}</Link>;
  // error: the work-email sign-in (a failed verdict check never dead-ends).
  return <Link href={referrerSignInHref()} className={className} onClick={onClick}>{children}</Link>;
}

export default ReferrerVerifyLink;
