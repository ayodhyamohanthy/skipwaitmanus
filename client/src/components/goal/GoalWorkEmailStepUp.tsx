// D-057-session-gate (D-245, packet §0b.6): the in-session work-email step-up.
// A signed-in referrer whose session needs a code confirms the work email they
// verified, in place, with goal primitives only. It never links to the
// standalone code sign-in (that would make another account): success
// re-checks the verdict and the surface opens for the same account.
import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Mail } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useAuth } from "@/_core/auth";
import type { CompanyAccess } from "@/components/referrer-home/referrerApi";
import { referrerAccessKey } from "@/hooks/useReferrerAccess";
import { usePersistFn } from "@/hooks/usePersistFn";
import { confirmStepUpCode, sendStepUpCode } from "@/lib/referrerStepUpApi";
import { REFERRER_WORK_EMAIL_RENEWAL_PATH, REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH } from "@shared/emailSignIn";
import { GoalButton } from "./GoalButton";
import { GoalField, GoalTextInput } from "./GoalField";

type Sent = { challengeId: string; email: string };

// REFER-stepup-band (D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999998):
// on a first-visit phone the pinned cookie notice covers the step-up's one black commit. The notice publishes
// the space it covers as `--sw-consent-height`; both sections collapse their vertical spacing by that band,
// pay it as their bottom reserve and give their primary controls its scroll margin. Every expression resolves
// to today's value at a 0px band, so a returning visitor's layout is unchanged.
const STEP_UP_SECTION = "g-scope mx-auto grid w-full max-w-[520px] gap-5 px-4 py-8 gdesk:py-12 max-gdesk:gap-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:pt-[max(0px,calc(2rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[calc(2rem+var(--sw-consent-height,0px))]";
const STEP_UP_HEADER = "grid gap-2 max-gdesk:gap-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const STEP_UP_COMMIT = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
// REFER-stepup-band live first-paint leg: the live consent band is 197px at 390x844 on /referrer-setup, so the
// form gap and the field's inner gap collapse by the band too (0-band keeps today's 16px and 8px), and the
// heading and body line-height collapse toward their readable minimum (0-band keeps today's 28px and 24px).
const STEP_UP_FORM = "grid gap-4 max-gdesk:gap-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&_[data-testid=goal-field]]:gap-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const STEP_UP_HEADING = "text-g-heading text-g-ink max-gdesk:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const STEP_UP_BODY = "text-g-body text-g-ink-2 max-gdesk:leading-[max(1.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]";

export function GoalWorkEmailStepUp({ access }: { access: CompanyAccess }) {
  const { userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const emailId = useId();
  const codeId = useId();
  const company = access.companyName || access.domain;
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState<"" | "send" | "confirm">("");
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  // D-494/D-529: a stale work-email password session gets one next step, the one-click confirm email.
  const [renewal, setRenewal] = useState<"code" | "needed">("code");
  const [renewalSent, setRenewalSent] = useState(false);
  const [renewalBusy, setRenewalBusy] = useState(false);
  const [renewalError, setRenewalError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await fetchToken();
        const response = await fetch(REFERRER_WORK_EMAIL_RENEWAL_PATH, {
          method: "GET", credentials: "include", signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) return;
        const body: unknown = await response.json().catch(() => null);
        if (!cancelled && body && typeof body === "object" && (body as { renewalRequired?: unknown }).renewalRequired === true) setRenewal("needed");
      } catch { /* an older server or no network: the code step-up still works */ }
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [fetchToken]);

  const sendRenewalLink = async () => {
    if (renewalBusy) return;
    setRenewalBusy(true); setRenewalError("");
    try {
      const token = await fetchToken();
      const response = await fetch(REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({}),
      });
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
        setRenewalError(typeof message === "string" ? message : "We could not send the email. Try again in a moment.");
        return;
      }
      setRenewalSent(true);
    } catch {
      setRenewalError("You seem to be offline. Check your connection and try again. Nothing was sent.");
    } finally {
      setRenewalBusy(false);
    }
  };

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    const address = email.trim().toLowerCase();
    if (!address.includes("@")) { setError(`Enter your work email at ${access.domain}.`); return; }
    setBusy("send"); setError("");
    const result = await sendStepUpCode(address, fetchToken);
    setBusy("");
    if (!result.ok) { setError(result.error); return; }
    setSent({ challengeId: result.challengeId, email: address });
    setCode("");
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !sent) return;
    if (!/^\d{6}$/.test(code.trim())) { setError("Enter the six-digit code from your work email."); return; }
    setBusy("confirm"); setError("");
    const result = await confirmStepUpCode(sent.challengeId, code.trim(), fetchToken);
    setBusy("");
    if (!result.ok) { setError(result.error); return; }
    setConfirmed(true);
    // The verdict re-checks and the surface opens in place for this same account.
    await queryClient.invalidateQueries({ queryKey: referrerAccessKey(userId ?? null) });
  };

  if (renewal === "needed") {
    return (
      <section data-skipwait-screen="referrer-work-email-renewal" aria-labelledby={`${emailId}-title`} className={STEP_UP_SECTION}>
        <div className={STEP_UP_HEADER}>
          <p className="flex items-center gap-2 text-g-meta text-g-ink-3"><BadgeCheck aria-hidden="true" className="size-4" strokeWidth={1.75} />Verified at {company}</p>
          <h2 id={`${emailId}-title`} className={STEP_UP_HEADING}>Confirm you still work at {company}.</h2>
          <p className={STEP_UP_BODY}>We&apos;ll email a one-click link to your work email. Tapping it confirms you still work there; your requests and history stay as they are.</p>
        </div>
        {renewalSent ? <p role="status" className="text-g-small text-g-ink-2">Check your work email for the one-click link. It works once and expires in 10 minutes.</p> : null}
        {renewalError ? <p role="alert" className="rounded-[10px] border border-g-crimson/40 p-3 text-g-small text-g-crimson">{renewalError}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <GoalButton type="button" variant="primary" busy={renewalBusy} busyLabel="Sending link" className={STEP_UP_COMMIT} onClick={() => { void sendRenewalLink(); }}>{renewalSent ? "Send the link again" : "Email me a confirmation link"}</GoalButton>
          <GoalButton type="button" variant="ghost" onClick={() => { setRenewal("code"); setRenewalError(""); }}>Use a code instead</GoalButton>
        </div>
      </section>
    );
  }

  return (
    <section data-skipwait-screen="referrer-step-up" aria-labelledby={`${emailId}-title`} className={STEP_UP_SECTION}>
      <div className={STEP_UP_HEADER}>
        <p className="flex items-center gap-2 text-g-meta text-g-ink-3"><BadgeCheck aria-hidden="true" className="size-4" strokeWidth={1.75} />Verified at {company}</p>
        <h2 id={`${emailId}-title`} className={STEP_UP_HEADING}>Confirm you still work at {company} with a code to your work email.</h2>
        <p className={STEP_UP_BODY}>Your requests and history stay as they are. The code works for this sign-in only.</p>
      </div>
      {!sent ? (
        <form className={STEP_UP_FORM} onSubmit={send} noValidate>
          <GoalField label="Work email" htmlFor={emailId} hint={{ icon: Mail, text: `@${access.domain}`, tone: "muted" }} error={error || undefined}>
            <GoalTextInput id={emailId} type="email" inputMode="email" autoComplete="email" value={email} invalid={Boolean(error)} onChange={event => setEmail(event.target.value)} placeholder={`you@${access.domain}`} />
          </GoalField>
          <GoalButton type="submit" variant="primary" busy={busy === "send"} busyLabel="Sending code" className={STEP_UP_COMMIT}>Send code</GoalButton>
        </form>
      ) : (
        <form className={STEP_UP_FORM} onSubmit={confirm} noValidate>
          <p role="status" className="text-g-small text-g-ink-2">We sent a code to {sent.email}. It works once and expires in 10 minutes.</p>
          <GoalField label="Code" htmlFor={codeId} error={error || undefined}>
            <GoalTextInput id={codeId} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} invalid={Boolean(error)} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6-digit code" />
          </GoalField>
          <div className="flex flex-wrap items-center gap-2">
            <GoalButton type="submit" variant="primary" busy={busy === "confirm"} busyLabel="Confirming" className={STEP_UP_COMMIT} disabledReason={confirmed ? "Confirmed" : undefined}>Confirm</GoalButton>
            <GoalButton type="button" variant="ghost" onClick={() => { setSent(null); setError(""); }}>Use another address</GoalButton>
            <GoalButton type="button" variant="ghost" onClick={() => { void send(); }} disabledReason={busy ? "Sending" : undefined}>Send a new code</GoalButton>
          </div>
        </form>
      )}
    </section>
  );
}
