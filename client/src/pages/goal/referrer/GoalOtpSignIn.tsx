// Goal work-email sign-in for referrers (D-030/D-049/D-057/D-494, FOUNDER-LOCKED):
// the work-email code is the first sign-in; under D-494 the same work-email
// account may also use its saved password (or released passkey). Never personal
// email, social login or a personal-address password. Goal-styled twin of the kit ReferrerOtpSignIn with the
// same /api/auth/otp/send + /api/auth/otp/verify contract and server copy.
// D-490 A3: the code step shares the resend countdown, spam hint and support step (GoalCodeHelp).
import { useState } from "react";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { GoalButton, GoalCodeHelp, GoalField, GoalTextInput, CODE_RESEND_SECONDS, codeResentMessage, resendRefusalText, resendWaitSeconds, useCodeResendCountdown } from "@/components/goal";
import { coverageInviteSessionKey } from "@/components/WorkEmailSignIn";
import { forgetSignInEmail, rememberedSignInEmail, rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { SavePasswordSheet } from "@/components/goal/SavePasswordSheet";
import { PASSWORD_EVERYONE_ENABLED } from "@shared/emailSignIn";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { ReferrerPasswordForm } from "../sign-in/ReferrerPasswordForm";
import { ReferrerPasskeySaveStep, ReferrerPasskeyButton, ReferrerPasskeySkipStep, useReferrerPasskeyAvailability, type ReferrerPasskeySaveOutcome } from "../sign-in/ReferrerPasskeySignIn";
import { canOfferPasswordSave, hasSignedInBefore, markFirstSignInDone } from "../sign-in/passwordOfferPolicy";
import { shouldLeadWithPasskey } from "../sign-in/passkeyOfferPolicy";
import { ReferrerFears } from "@/components/refer/ReferrerFears";
import { recordReferDoorSignInFinish } from "@/lib/referDoorTelemetry";

const ERROR_CLASS = "rounded-[10px] border border-g-crimson/40 p-3 text-g-small text-g-crimson";
/** Same key WorkEmailSignIn writes; /referrer's enrollment effect reads it (D-990 / D-064). */
const EMPLOYEE_SIGN_IN_EMAIL_KEY = "skipwait:employee-sign-in-email";

type SendBody = { sent?: boolean; error?: string; retryAfterSeconds?: number };

/** D-990 / D-064: hand the verified work email (and the link's coverage invite, when present) to /referrer's enrollment effect. */
function rememberGoalWorkEmail(email: string, inviteCode?: string): void {
  if (typeof window === "undefined") return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  try {
    window.sessionStorage.setItem(EMPLOYEE_SIGN_IN_EMAIL_KEY, normalized);
    const code = inviteCode?.trim();
    if (code) window.sessionStorage.setItem(coverageInviteSessionKey, code);
    else window.sessionStorage.removeItem(coverageInviteSessionKey);
  } catch { /* storage is best effort; the sign-in still stands */ }
}

export function GoalOtpSignIn({ onSignedIn, inviteCode = "", passwordEveryoneEnabled = PASSWORD_EVERYONE_ENABLED, referrerPasskeysEnabled = REFERRER_PASSKEY_SIGNIN_ENABLED }: { onSignedIn?: () => void; inviteCode?: string; passwordEveryoneEnabled?: boolean; referrerPasskeysEnabled?: boolean } = {}) {
  const [email, setEmail] = useState(() => rememberedSignInEmail("referrer"));
  const [mode, setMode] = useState<"code" | "password" | "save" | "save-passkey">(() => passwordEveryoneEnabled && hasSignedInBefore(rememberedSignInEmail("referrer"), "referrer") ? "password" : "code");
  const passkeyAvailability = useReferrerPasskeyAvailability(referrerPasskeysEnabled);
  const passkeyLeading = shouldLeadWithPasskey("referrer");
  const passkeyReady = referrerPasskeysEnabled && passkeyAvailability.enabled && browserSupportsWebAuthn();
  const passkeyPrimary = passkeyLeading && passkeyReady;
  const [remembered, setRemembered] = useState(() => rememberedSignInEmail("referrer") !== "");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { resendIn, setResendIn } = useCodeResendCountdown();
  const normalizedEmail = email.trim().toLowerCase();
  const finish = () => { if (onSignedIn) onSignedIn(); else window.location.reload(); };
  // REFER-passkey-remember (D-4002): hand off the address the passkey verify route just confirmed; the typed
  // field is only a fallback for an older server answer without it.
  const passkeySignedIn = (verifiedEmail?: string) => { rememberGoalWorkEmail(typeof verifiedEmail === "string" && verifiedEmail.trim() ? verifiedEmail : email, inviteCode); recordReferDoorSignInFinish(); finish(); };

  const send = async () => {
    if (busy) return;
    if (!normalizedEmail) { setError("Enter your work email first."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await fetch("/api/auth/otp/send", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: normalizedEmail }) });
      const body = (await res.json().catch(() => ({}))) as SendBody;
      if (!res.ok || !body.sent) { setError(resendRefusalText(body.error || "We could not send the code. Try again shortly.", res.status === 429 ? body.retryAfterSeconds : undefined)); return; }
      setNotice("Code sent to your company email.");
      setStage("code");
      setResendIn(CODE_RESEND_SECONDS);
    } catch { setError("We could not send the code. Try again shortly."); } finally { setBusy(false); }
  };

  const resend = async () => {
    if (busy || resending) return;
    setResending(true); setError("");
    try {
      const res = await fetch("/api/auth/otp/send", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: normalizedEmail }) });
      const body = (await res.json().catch(() => ({}))) as SendBody;
      if (!res.ok || !body.sent) {
        setNotice("");
        setError(resendRefusalText(body.error || "We could not send the code. Try again shortly.", res.status === 429 ? body.retryAfterSeconds : undefined));
        if (res.status === 429) setResendIn(resendWaitSeconds(body.retryAfterSeconds));
        return;
      }
      setNotice(codeResentMessage(normalizedEmail));
      setResendIn(CODE_RESEND_SECONDS);
    } catch { setError("We could not send the code. Try again shortly."); } finally { setResending(false); }
  };

  const verify = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/auth/otp/verify", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: normalizedEmail, code: code.trim() }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.signedIn) { setError(body.error || "That code could not be verified."); return; }
      rememberSignInEmail("referrer", email);
      recordReferDoorSignInFinish();
      const normalized = email.trim().toLowerCase();
      // D-990 / D-064: the verified work email (and the invite the link carried) lets /referrer redeem the coverage invite.
      rememberGoalWorkEmail(normalized, inviteCode);
      if (passwordEveryoneEnabled) markFirstSignInDone(normalized, "referrer");
      // D-495: the biometric step comes first; the D-494 password sheet only where it could
      // not run or right after "Not now".
      if (referrerPasskeysEnabled) { setMode("save-passkey"); return; }
      if (passwordEveryoneEnabled && canOfferPasswordSave(normalized, "referrer", Date.now())) { setMode("save"); return; }
      finish();
    } catch { setError("That code could not be verified."); } finally { setBusy(false); }
  };

  if (passwordEveryoneEnabled && mode === "password") {
    const passwordSignedIn = () => { rememberGoalWorkEmail(email, inviteCode); recordReferDoorSignInFinish(); finish(); };
    return (
      <div
        className="w-full"
        onChange={event => { if (event.target instanceof HTMLInputElement && event.target.id === "goal-referrer-password-email") setEmail(event.target.value); }}
      >
        <ReferrerPasswordForm initialEmail={email} onSignedIn={passwordSignedIn} onUseCode={typed => { rememberSignInEmail("referrer", typed); setEmail(typed); setMode("code"); setStage("email"); }} />
      </div>
    );
  }
  if (passwordEveryoneEnabled && mode === "save") {
    return <SavePasswordSheet email={email.trim().toLowerCase()} plane="referrer" onDone={finish} />;
  }
  if (referrerPasskeysEnabled && mode === "save-passkey") {
    const afterPasskey = (outcome: ReferrerPasskeySaveOutcome) => {
      const normalized = email.trim().toLowerCase();
      if (passwordEveryoneEnabled && outcome !== "saved" && canOfferPasswordSave(normalized, "referrer", Date.now())) { setMode("save"); return; }
      finish();
    };
    if (passkeyAvailability.pending) return <p role="status" className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4 text-g-small text-g-ink-2">Checking passkey setup…</p>;
    if (!passkeyAvailability.enabled) return <ReferrerPasskeySkipStep onDone={() => afterPasskey("unavailable")} />;
    return <ReferrerPasskeySaveStep enabled onDone={afterPasskey} />;
  }
  if (stage === "email") {
    return (
      <div className="w-full">
        <p className="text-g-small leading-[1.6] text-g-ink">We'll send a code to confirm you work there. We use it only for that.</p>
        <p className="mt-2 text-g-meta text-g-ink-3">Always free. Referrers are never paid.</p>
        <details className="mt-3 text-g-meta text-g-ink-3">
          <summary className="g-hit w-fit cursor-pointer font-semibold text-g-ink underline underline-offset-2">How it works</summary>
          <div className="mt-2 grid gap-2 text-g-small leading-[1.6] text-g-ink-2">
            <p>You can review the role and note before you choose. The seeker's name and resume stay hidden until you accept. After you accept, you can open the resume only while your document access is active. Decline or ask for context. Nothing is sent from your account.</p>
            <p>Work email verifies company access; it stays private.</p>
            <p>This confirms access to a company email address - not employment or employer endorsement.</p>
          </div>
        </details>
        {passkeyPrimary ? <div className="mt-4"><ReferrerPasskeyButton enabled primary onSignedIn={passkeySignedIn} /></div> : null}
        <div className="mt-4">
          <GoalField label="Work email" htmlFor="goal-otp-referrer-email">
            <GoalTextInput id="goal-otp-referrer-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} inputMode="email" placeholder="you@company.com" value={email}
              onChange={event => { setEmail(event.target.value); setError(""); }}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void send(); } }} />
          </GoalField>
        </div>
        <ReferrerFears />
        {!passkeyLeading ? <ReferrerPasskeyButton enabled={passkeyReady} onSignedIn={passkeySignedIn} /> : null}
        {remembered ? <button type="button" className="g-hit mt-2 text-g-meta font-semibold text-g-ink underline underline-offset-2" onClick={() => { forgetSignInEmail("referrer"); setRemembered(false); setEmail(""); setError(""); document.getElementById("goal-otp-referrer-email")?.focus(); }}>Not you? Forget this email</button> : null}
        {/* REFER-signin-dialog-phone-action (D-1088): on a phone the dialog scrolls, so the
            primary action stays pinned to the bottom of its scrollport while ReferrerFears
            keeps its place beside the work-email field (D-511). Desktop keeps the original flow. */}
        <div data-testid="referrer-signin-action-footer" className="sticky bottom-0 z-10 -mx-6 -mb-6 mt-4 border-t border-g-hairline bg-g-surface px-6 pb-6 pt-4 gdesk:static gdesk:z-auto gdesk:mx-0 gdesk:mb-0 gdesk:mt-0 gdesk:border-t-0 gdesk:bg-transparent gdesk:p-0">
          {error ? <p role="alert" className={`${ERROR_CLASS} mb-3 gdesk:mb-0 gdesk:mt-3`}>{error}</p> : null}
          <div className="gdesk:mt-4"><GoalButton variant={passkeyPrimary ? "outline" : "primary"} busy={busy} busyLabel="Sending code…" onClick={() => { void send(); }}>Send my code</GoalButton></div>
          {passwordEveryoneEnabled ? <button type="button" className="g-hit mt-3 text-g-meta font-semibold text-g-ink underline underline-offset-2" onClick={() => setMode("password")}>Sign in with password instead</button> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4">
      <p className="text-g-small font-semibold text-g-ink">Code sent to {normalizedEmail}</p>
      {notice ? <p role="status" className="mt-1 text-g-meta text-g-emerald">{notice}</p> : null}
      <div className="mt-3">
        <GoalField label="Six-digit code" htmlFor="goal-otp-referrer-code">
          <GoalTextInput id="goal-otp-referrer-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} autoFocus placeholder="123456" value={code}
            onChange={event => { setCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
            onKeyDown={event => { if (event.key === "Enter" && code.length === 6) { event.preventDefault(); void verify(); } }}
            className="font-semibold tracking-[.3em]" />
        </GoalField>
      </div>
      <GoalCodeHelp resendIn={resendIn} resending={resending} onResend={() => { void resend(); }} />
      {error ? <p role="alert" className={`mt-3 ${ERROR_CLASS}`}>{error}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <GoalButton variant="primary" busy={busy} busyLabel="Verifying…" disabledReason={code.length === 6 ? undefined : "Enter the six-digit code first."} onClick={() => { void verify(); }}>Verify &amp; sign in</GoalButton>
        <GoalButton variant="outline" onClick={() => { setStage("email"); setCode(""); setNotice(""); setError(""); setResendIn(0); }}>Change email</GoalButton>
      </div>
    </div>
  );
}
