// Goal /forgot-password (D-048-p3-signin, packet section 6 step 3). The same
// POST /api/auth/password/forgot as the kit page, and the same neutral answer:
// the server says { ok: true } whether or not the account exists
// (server/passwordResetRoutes.ts), so this page never hints either way. The
// goal line stays the only h1 in both states; each state names its own title
// in an h2 and keeps one commit in the next-step block (section 4 rule 14).
import { CircleAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useSearch } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalField, GoalTextInput } from "@/components/goal/GoalField";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { apiFetch } from "@/lib/apiFetch";
import { cn } from "@/lib/utils";
import { referrerSignInHref, safeReturnTo } from "@/lib/referrerSignIn";
import { seekerPasswordReturnTo, seekerSignInHref } from "@/lib/seekerPasswordReturn";
import { GoalAuthFrame, NETWORK_MESSAGE, SIGN_IN_COMMIT_DOCK, SIGN_IN_COMMIT_DOCK_STUCK, SIGN_IN_COMMIT_SCROLL, serverWords } from "./GoalAuthFrame";
import { useConsentBand } from "./useConsentBand";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Get back into your account." } as const;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const OFFLINE_REASON = "You are offline. Your email is kept; send the link when you are back online.";

export default function GoalForgotPassword() {
  useGoalPageTitle("forgotPassword");
  const params = new URLSearchParams(useSearch());
  const referrerIntent = params.get("intent") === "referrer";
  const returnTo = safeReturnTo(params.get("returnTo"));
  const seekerReturnTo = seekerPasswordReturnTo(params.get("returnTo"));
  const signInHref = referrerIntent ? referrerSignInHref(returnTo) : seekerSignInHref(params.get("returnTo"));
  const online = useOnlineStatus();
  // REFER-signin-consent-band: the commit dock pins only while the notice is covering the screen.
  const banded = useConsentBand();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [triedOffline, setTriedOffline] = useState(false);
  const valid = EMAIL.test(email.trim());

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!online) { setTriedOffline(true); return; }
    if (!valid || busy) return;
    setBusy(true); setError("");
    try {
      const response = await apiFetch("/api/auth/password/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(referrerIntent ? { email: email.trim(), returnTo } : seekerReturnTo ? { email: email.trim(), returnTo: seekerReturnTo } : { email: email.trim() }),
      });
      const payload: unknown = await response.json().catch(() => ({}));
      if (!response.ok) { setError(serverWords(payload, "We could not send the link. Try again.")); return; }
      setSent(true);
    } catch {
      setError(NETWORK_MESSAGE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <GoalAuthFrame screen="forgot-password" page="forgot-password" goalLine={GOAL_PAGE.goalLine} back={{ href: signInHref, label: "Back to sign in" }}
      lead={<p>We email a link that lets you set a new password. It works for 1 hour, once.</p>}>
      <div className="mt-8">
        {sent ? (
          <GoalNextStep>
            <h2 className="mt-3 text-g-label text-g-ink">Check your email</h2>
            <p className="mt-1 text-g-meta text-g-ink-2">If an account exists for <span className="break-all text-g-ink">{email.trim()}</span>, a reset link is on its way. It works for 1 hour, once.</p>
            <div className="mt-4 grid gap-2">
              <GoalButton variant="primary" asChild className="w-full"><Link href={signInHref}>Back to sign in</Link></GoalButton>
              <GoalButton variant="ghost" className="w-full" onClick={() => { setSent(false); setError(""); }}>Use a different email</GoalButton>
            </div>
          </GoalNextStep>
        ) : (
          <GoalNextStep reason={referrerIntent ? "Enter the work email you use for SkipWait." : "Enter the email you use for SkipWait."}>
            <form className="mt-4 grid gap-3" onSubmit={send} noValidate>
              <GoalField label={referrerIntent ? "Work email" : "Account email"} htmlFor="forgot-email">
                <GoalTextInput id="forgot-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" value={email}
                  onChange={event => { setEmail(event.target.value); setError(""); }} />
              </GoalField>
              {error ? (
                <p role="alert" className="flex items-start gap-2 text-g-meta text-g-crimson">
                  <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />{error}
                </p>
              ) : null}
              {!online && (triedOffline || email) ? <p role="status" className="text-g-meta text-g-ink-2">{OFFLINE_REASON}</p> : null}
              {/* REFER-signin-consent-band (D-1000000000000000000000000000000000000000000000000000000000000):
                  the notice covers `Send reset link` at 320x568, so the commit pays the published band and
                  pins above the notice only while it is there. */}
              <div data-signin-commit-dock data-consent-banded={banded ? "" : undefined} className={cn(SIGN_IN_COMMIT_DOCK, banded && SIGN_IN_COMMIT_DOCK_STUCK)}>
                <GoalButton type="submit" variant="primary" className={`w-full ${SIGN_IN_COMMIT_SCROLL}`} busy={busy} busyLabel="Sending…"
                  disabledReason={online && !valid ? "Enter a valid email address" : undefined}>Send reset link</GoalButton>
              </div>
            </form>
          </GoalNextStep>
        )}
      </div>
    </GoalAuthFrame>
  );
}
