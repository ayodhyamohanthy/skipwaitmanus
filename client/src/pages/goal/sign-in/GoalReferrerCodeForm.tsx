// The referrer work-email code form on the goal /sign-in (D-048-p3-signin).
// D-030/D-049/D-057/D-494, FOUNDER-LOCKED: the work-email code is the first
// sign-in; under D-494 the same work-email account may also use its saved
// password (or released passkey), never personal email, social login or a
// personal-address password. Same contract and
// copy as goal/referrer/GoalOtpSignIn, but both calls go through apiFetch like
// the kit ReferrerOtpSignIn, so an OTP outage (5xx, HTML gateway page, dropped
// connection) still reaches the repair loop once, scrubbed (REL-client-capture,
// review F2 on PR 1245).
// D-490 A3: the code step shares the resend countdown, spam hint and support step (GoalCodeHelp).
import { useState } from "react";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { apiFetch } from "@/lib/apiFetch";
import { GoalButton, GoalCodeHelp, GoalField, GoalTextInput, CODE_RESEND_SECONDS, codeResentMessage, resendRefusalText, resendWaitSeconds, useCodeResendCountdown } from "@/components/goal";
import { SavePasswordSheet } from "@/components/goal/SavePasswordSheet";
import { PASSWORD_EVERYONE_ENABLED } from "@shared/emailSignIn";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { ReferrerPasswordForm } from "./ReferrerPasswordForm";
import { ReferrerPasskeySaveStep, ReferrerPasskeyButton, ReferrerPasskeySkipStep, useReferrerPasskeyAvailability, type ReferrerPasskeySaveOutcome } from "./ReferrerPasskeySignIn";
import { canOfferPasswordSave, hasSignedInBefore, markFirstSignInDone } from "./passwordOfferPolicy";
import { shouldLeadWithPasskey } from "./passkeyOfferPolicy";
import { forgetSignInEmail, rememberedSignInEmail, rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { ReferrerFears, ReferrerFearsLines, ReferrerFearsMarks } from "@/components/refer/ReferrerFears";
import { recordReferDoorSignInFinish } from "@/lib/referDoorTelemetry";
import { safeReturnTo } from "@/lib/referrerSignIn";
import { cn } from "@/lib/utils";
import { SIGN_IN_COMMIT_DOCK, SIGN_IN_COMMIT_DOCK_STUCK, SIGN_IN_COMMIT_SCROLL } from "./GoalAuthFrame";
import { useConsentBand } from "./useConsentBand";

const ERROR_CLASS = "rounded-[10px] border border-g-crimson/40 p-3 text-g-small text-g-crimson";
const REFERRER_DEFAULT_RETURN_TO = "/referrer-setup";

/** Same keys WorkEmailSignIn and GoalOtpSignIn write; /referrer's enrollment effect reads them (D-990 / D-064). */
const EMPLOYEE_SIGN_IN_EMAIL_KEY = "skipwait:employee-sign-in-email";
const COVERAGE_INVITE_KEY = "skipwait:company-coverage-invite";

/** D-990 / D-064: hand the verified work email and the door returnTo's coverage invite to /referrer's enrollment effect. */
function rememberGoalWorkEmail(email: string): void {
  if (typeof window === "undefined") return;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  try {
    window.sessionStorage.setItem(EMPLOYEE_SIGN_IN_EMAIL_KEY, normalized);
    const returnTo = new URLSearchParams(window.location.search).get("returnTo") ?? "";
    const invite = new URLSearchParams(returnTo.split("?")[1] ?? "").get("invite")?.trim();
    if (invite) window.sessionStorage.setItem(COVERAGE_INVITE_KEY, invite);
    else window.sessionStorage.removeItem(COVERAGE_INVITE_KEY);
  } catch { /* storage is best effort; the sign-in still stands */ }
}

type SendBody = { sent?: boolean; error?: string; retryAfterSeconds?: number };

export function GoalReferrerCodeForm({ returnTo, onSignedIn, compact = false, passwordEveryoneEnabled = PASSWORD_EVERYONE_ENABLED, referrerPasskeysEnabled = REFERRER_PASSKEY_SIGNIN_ENABLED }: { returnTo?: string; onSignedIn?: () => void; compact?: boolean; passwordEveryoneEnabled?: boolean; referrerPasskeysEnabled?: boolean } = {}) {
  const passwordReturnTo = returnTo ?? safeReturnTo(typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("returnTo"));
  // REFER-signin-email-link-return (D-10000000000000000000): the emailed one-click link carries this page's safe
  // returnTo; the /referrer-setup default is omitted so the default email link stays byte-identical.
  const sendPayload = (emailValue: string) => ({ email: emailValue, ...(passwordReturnTo !== REFERRER_DEFAULT_RETURN_TO ? { returnTo: passwordReturnTo } : {}) });
  const [email, setEmail] = useState(() => rememberedSignInEmail("referrer"));
  const [mode, setMode] = useState<"code" | "password" | "save" | "save-passkey">(() => passwordEveryoneEnabled && hasSignedInBefore(rememberedSignInEmail("referrer"), "referrer") ? "password" : "code");
  const passkeyAvailability = useReferrerPasskeyAvailability(referrerPasskeysEnabled);
  const [remembered, setRemembered] = useState(() => rememberedSignInEmail("referrer") !== "");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { resendIn, setResendIn } = useCodeResendCountdown();
  const normalizedEmail = email.trim().toLowerCase();
  const passkeyLeading = shouldLeadWithPasskey("referrer");
  const passkeyReady = referrerPasskeysEnabled && passkeyAvailability.enabled && browserSupportsWebAuthn();
  const passkeyPrimary = passkeyLeading && passkeyReady;
  const passkeySignedIn = () => { rememberGoalWorkEmail(rememberedSignInEmail("referrer") || email); recordReferDoorSignInFinish(); if (onSignedIn) onSignedIn(); else window.location.reload(); };
  // REFER-signin-consent-band: whether a notice is covering the screen right now; the commit dock
  // pins only while it is, so a returning visitor's layout is unchanged.
  const banded = useConsentBand();

  const send = async () => {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await apiFetch("/api/auth/otp/send", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sendPayload(normalizedEmail)) });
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
      const res = await apiFetch("/api/auth/otp/send", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sendPayload(normalizedEmail)) });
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
      const res = await apiFetch("/api/auth/otp/verify", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: normalizedEmail, code: code.trim() }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.signedIn) { setError(body.error || "That code could not be verified."); return; }
      rememberSignInEmail("referrer", email);
      rememberGoalWorkEmail(email);
      recordReferDoorSignInFinish();
      const normalized = email.trim().toLowerCase();
      if (passwordEveryoneEnabled) markFirstSignInDone(normalized, "referrer");
      // D-495: the biometric step comes first; the D-494 password sheet only where it could
      // not run or right after "Not now".
      if (referrerPasskeysEnabled) { setMode("save-passkey"); return; }
      if (passwordEveryoneEnabled && canOfferPasswordSave(normalized, "referrer", Date.now())) { setMode("save"); return; }
      if (onSignedIn) onSignedIn(); else window.location.reload();
    } catch { setError("That code could not be verified."); } finally { setBusy(false); }
  };

  if (passwordEveryoneEnabled && mode === "password") {
    return (
      <div className="w-full" onChange={event => { if (event.target instanceof HTMLInputElement && event.target.id === "goal-referrer-password-email") setEmail(event.target.value); }}>
        <ReferrerPasswordForm initialEmail={email} returnTo={passwordReturnTo} onSignedIn={() => { rememberGoalWorkEmail(email); recordReferDoorSignInFinish(); if (onSignedIn) onSignedIn(); else window.location.assign("/referrer-home"); }} onUseCode={typed => { rememberSignInEmail("referrer", typed); setEmail(typed); setMode("code"); setStage("email"); }} referrerPasskeysEnabled={referrerPasskeysEnabled} />
      </div>
    );
  }
  if (passwordEveryoneEnabled && mode === "save") {
    return <SavePasswordSheet email={email.trim().toLowerCase()} plane="referrer" onDone={() => { if (onSignedIn) onSignedIn(); else window.location.reload(); }} />;
  }
  if (referrerPasskeysEnabled && mode === "save-passkey") {
    const finish = () => { if (onSignedIn) onSignedIn(); else window.location.reload(); };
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
        {compact ? <p className="text-g-meta text-g-ink-2">We'll send a code to confirm you work there. We use it only for that.</p> : <>
          <p className="text-g-small leading-[1.6] text-g-ink">You can review the role and note before you choose. The seeker's name and resume stay hidden until you accept. After you accept, you can open the resume only while your document access is active. Decline or ask for context. Nothing is sent from your account.</p>
          <p className="mt-2 text-g-meta text-g-ink-3">Work email verifies company access; it stays private.</p>
        </>}
        {passkeyPrimary ? <div className="mt-4"><ReferrerPasskeyButton enabled primary onSignedIn={passkeySignedIn} /></div> : null}
        <div className="mt-4">
          <GoalField label={compact ? "Work email" : "Company email"} htmlFor="goal-otp-referrer-email">
            <GoalTextInput id="goal-otp-referrer-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} inputMode="email" placeholder="you@company.com" value={email}
              onChange={event => { setEmail(event.target.value); setError(""); }}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void send(); } }} />
          </GoalField>
        </div>
        {compact ? <ReferrerFearsLines /> : <ReferrerFears />}
        {!passkeyLeading ? <ReferrerPasskeyButton enabled={passkeyReady} onSignedIn={passkeySignedIn} /> : null}
        {remembered ? <button type="button" className="g-hit mt-2 text-g-meta font-semibold text-g-ink underline underline-offset-2" onClick={() => { forgetSignInEmail("referrer"); setRemembered(false); setEmail(""); setError(""); document.getElementById("goal-otp-referrer-email")?.focus(); }}>Not you? Forget this email</button> : null}
        {error ? <p role="alert" className={`mt-3 ${ERROR_CLASS}`}>{error}</p> : null}
        {/* REFER-signin-consent-band (D-1000000000000000000000000000000000000000000000000000000000000):
            on a first-visit phone the cookie notice covers the foot of the screen, which on this stage is
            `Send my code`. The dock pays the published band as its reserve and, only while a notice is
            actually there, pins the commit above it. With no notice it is today's row, unchanged. */}
        <div data-signin-commit-dock data-consent-banded={banded ? "" : undefined} className={cn("mt-4", SIGN_IN_COMMIT_DOCK, banded && SIGN_IN_COMMIT_DOCK_STUCK)}>
          <GoalButton variant={passkeyPrimary ? "outline" : "primary"} className={cn(compact && "w-full", SIGN_IN_COMMIT_SCROLL)} busy={busy} busyLabel="Sending code…" disabledReason={email.trim() ? undefined : "Enter your company email first."} onClick={() => { void send(); }}>{compact ? "Send my code" : "Send sign-in code"}</GoalButton>
        </div>
        {compact ? <ReferrerFearsMarks /> : null}
        {passwordEveryoneEnabled ? <button type="button" className={`g-hit mt-3 text-g-meta font-semibold text-g-ink underline underline-offset-2 ${SIGN_IN_COMMIT_SCROLL}`} onClick={() => setMode("password")}>Sign in with password instead</button> : null}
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
      {/* REFER-signin-consent-band: the code stage's commit (`Verify & sign in`) gets the same dock as the
          email stage, so it clears the notice on a first-visit phone; `Change email` stays beside it. */}
      <div data-signin-commit-dock data-consent-banded={banded ? "" : undefined} className={cn("mt-4 flex flex-wrap gap-2", SIGN_IN_COMMIT_DOCK, banded && SIGN_IN_COMMIT_DOCK_STUCK)}>
        <GoalButton variant="primary" className={SIGN_IN_COMMIT_SCROLL} busy={busy} busyLabel="Verifying…" disabledReason={code.length === 6 ? undefined : "Enter the six-digit code first."} onClick={() => { void verify(); }}>Verify &amp; sign in</GoalButton>
        <GoalButton variant="outline" className={SIGN_IN_COMMIT_SCROLL} onClick={() => { setStage("email"); setCode(""); setNotice(""); setError(""); setResendIn(0); }}>Change email</GoalButton>
      </div>
    </div>
  );
}
