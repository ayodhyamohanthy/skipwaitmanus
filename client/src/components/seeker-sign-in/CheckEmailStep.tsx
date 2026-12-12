import { MailCheck } from "lucide-react";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GoalButton } from "@/components/goal/GoalButton";
import type { PasswordMode } from "./PasswordForm";

const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

type CheckEmailStepProps = { readonly email: string; readonly origin: PasswordMode; readonly onBack: () => void };

/**
 * "Check your email" after sign-up, or after a sign-in that must prove the inbox first (D-049, D-078 ruling 2).
 * There is no code to type: the emailed link sets the password on /reset-password and signs in there. The words
 * never say whether the address has an account, and referrers are pointed to their work-email code.
 */
export function CheckEmailStep({ email, origin, onBack }: CheckEmailStepProps) {
  return <div className="g-scope grid gap-3 bg-g-surface font-g-sans text-g-ink" data-testid="seeker-check-email" aria-live="polite">
    <p className="flex items-center gap-2 text-g-label"><MailCheck className="size-4" aria-hidden="true" />Check your email</p>
    <p className="text-g-meta leading-relaxed text-g-ink-2">
      {origin === "sign_up"
        ? <>If <strong className="break-all text-g-ink">{email}</strong> can use a password on skipwait.me, we&apos;ve sent it a link to set one. Open it to finish creating your account.</>
        : <>To keep your account safe, this address needs confirming first. If <strong className="break-all text-g-ink">{email}</strong> can sign in with a password, we&apos;ve sent it a link to set your password and finish signing in.</>}
    </p>
    <p className="text-g-meta leading-relaxed text-g-ink-3">Already have an account with this email? The link sets a new password for that same account. It works once and can take a few minutes, so check spam too.</p>
    {/* An inline link inside the sentence with a phone-sized tap target; a full page load, so
        /sign-in really opens on the referrer side instead of keeping this seeker form. */}
    <p className="text-g-meta leading-relaxed text-g-ink-3">Give referrals? Referrers have no password: <a href={referrerSignInHref()} className={INLINE_LINK}>sign in with your work email</a>.</p>
    <GoalButton type="button" variant="ghost" className="w-full" onClick={onBack}>Use a different email</GoalButton>
  </div>;
}
