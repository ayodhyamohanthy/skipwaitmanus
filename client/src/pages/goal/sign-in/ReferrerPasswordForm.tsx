// D-494: the returning referrer's password-first form. The username is always the work email; the same
// WorkOS-authenticated work-email account is opened and "Email me a code instead" stays one tap away.
import { useState } from "react";
import { Link } from "wouter";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { REFERRER_PASSWORD_SIGN_IN_PATH } from "@shared/emailSignIn";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { passwordAuthErrorSchema, passwordStepSchema } from "@shared/passwordAuth";
import { GoalButton, GoalField, GoalTextInput } from "@/components/goal";
import { apiFetch } from "@/lib/apiFetch";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { cn } from "@/lib/utils";
import { referrerForgotPasswordHref } from "@/lib/referrerSignIn";
import { ReferrerPasskeyButton, useReferrerPasskeyAvailability } from "./ReferrerPasskeySignIn";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { shouldLeadWithPasskey } from "./passkeyOfferPolicy";
import { SIGN_IN_COMMIT_DOCK, SIGN_IN_COMMIT_DOCK_STUCK, SIGN_IN_COMMIT_SCROLL } from "./GoalAuthFrame";
import { useConsentBand } from "./useConsentBand";

export function ReferrerPasswordForm({ initialEmail = "", returnTo, onSignedIn, onUseCode, referrerPasskeysEnabled = REFERRER_PASSKEY_SIGNIN_ENABLED }: {
  initialEmail?: string;
  returnTo?: string;
  onSignedIn: (redirectTo?: string) => void;
  onUseCode: (email: string) => void;
  referrerPasskeysEnabled?: boolean;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const passkeyAvailability = useReferrerPasskeyAvailability(referrerPasskeysEnabled);
  const passkeyEnabled = referrerPasskeysEnabled && passkeyAvailability.enabled && browserSupportsWebAuthn();
  const passkeyPrimary = passkeyEnabled && shouldLeadWithPasskey("referrer");
  // REFER-signin-consent-band: the dock pins only while the notice is covering the screen.
  const banded = useConsentBand();

  const submit = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await apiFetch(REFERRER_PASSWORD_SIGN_IN_PATH, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (response.ok) {
        const parsed = passwordStepSchema.safeParse(payload);
        if (parsed.success && parsed.data.step === "signed_in") {
          // REFER-password (D-494): remember the work email and mark this email as signed in before here, so the
          // next visit opens password-first with the email prefilled (the code path writes the same two values).
          rememberSignInEmail("referrer", email);
          markFirstSignInDone(email.trim().toLowerCase(), "referrer");
          onSignedIn(parsed.data.redirectTo);
          return;
        }
        setError("We couldn't sign you in. Try again, or use a work-email code.");
        return;
      }
      const failure = passwordAuthErrorSchema.safeParse(payload);
      setError(failure.success ? failure.data.message : "We couldn't sign you in. Try again, or use a work-email code.");
    } catch {
      setError("We couldn't reach skipwait.me. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p className="text-g-small font-semibold text-g-ink">Sign in with your work email and password</p>
      {passkeyEnabled ? <div className="mt-3"><ReferrerPasskeyButton enabled primary={passkeyPrimary} onSignedIn={onSignedIn} /></div> : null}
      <div className="mt-3">
        <GoalField label="Work email" htmlFor="goal-referrer-password-email">
          <GoalTextInput id="goal-referrer-password-email" name="username" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} inputMode="email" placeholder="you@company.com"
            value={email} onChange={event => { setEmail(event.target.value); setError(""); }} />
        </GoalField>
      </div>
      <div className="mt-3">
        <GoalField label="Password" htmlFor="goal-referrer-password">
          <GoalTextInput id="goal-referrer-password" name="password" type="password" autoComplete="current-password" value={password}
            onChange={event => { setPassword(event.target.value); setError(""); }} />
        </GoalField>
        <div className="mt-1">
          <Link href={referrerForgotPasswordHref(returnTo)} className="text-g-meta text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center">
            Forgot password?
          </Link>
        </div>
      </div>
      {error ? <p role="alert" className="mt-3 rounded-[10px] border border-g-crimson/40 p-3 text-g-small text-g-crimson">{error}</p> : null}
      {/* REFER-signin-consent-band (D-1000000000000000000000000000000000000000000000000000000000000):
          on a first-visit phone the cookie notice covers the foot of the screen, which here is `Sign in`.
          The dock pays the published band and pins the commit above the notice only while it is there. */}
      <div data-signin-commit-dock data-consent-banded={banded ? "" : undefined} className={cn("mt-4 flex flex-wrap items-center gap-3", SIGN_IN_COMMIT_DOCK, banded && SIGN_IN_COMMIT_DOCK_STUCK)}>
        <GoalButton variant={passkeyPrimary ? "outline" : "primary"} className={SIGN_IN_COMMIT_SCROLL} busy={busy} busyLabel="Signing in…" disabledReason={email.trim() && password ? undefined : "Enter your work email and password first."} onClick={() => { void submit(); }}>Sign in</GoalButton>
        <button type="button" className={`text-g-meta font-semibold text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center ${SIGN_IN_COMMIT_SCROLL}`} onClick={() => onUseCode(email)}>Email me a code instead</button>
      </div>
    </form>
  );
}
