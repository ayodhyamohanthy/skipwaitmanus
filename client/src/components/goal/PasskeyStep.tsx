import { useEffect, useId, useRef, useState } from "react";
import { KeyRound } from "lucide-react";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import {
  markSignInPromptShown, readPasskeyDevicePolicy, recordPasskeyDecline, writePasskeyDevicePolicy,
  type PresentationStorage, type SignInPlane,
} from "@/pages/goal/sign-in/passkeyOfferPolicy";
import { GoalButton } from "./GoalButton";
import { addPasskeyOnThisDevice, usePasskeyAvailability, usePlatformPasskeySupport, type AddPasskeyResult } from "./GoalPasskeySignIn";

export type PasskeyStepOutcome = "saved" | "declined" | "unavailable" | "failed";
export interface PasskeyStepProps {
  /** Mount only after authentication and account-scoped offer eligibility were independently confirmed. */
  onComplete: (outcome: PasskeyStepOutcome) => void;
  plane?: SignInPlane;
  /** Prevalidated server availability; omit to check the existing seeker availability route. */
  enabled?: boolean;
  /** Referrers require their own implementation AND prevalidated availability; never the seeker helper. */
  enroll?: () => Promise<AddPasskeyResult>;
  deviceStorage?: PresentationStorage | null;
  visitStorage?: PresentationStorage | null;
  /** Bind the shared prompt slot to the consumed sign-in attempt, including social return callbacks. */
  visitNonce?: string;
}
type StepState = { kind: "checking" | "ready" | "saving" | "saved" | "done" }
  | { kind: "failed"; message: string; outcome: "failed" | "unavailable" };

function UnavailableStep({ onComplete }: Pick<PasskeyStepProps, "onComplete">) {
  const completed = useRef(false);
  useEffect(() => {
    if (!completed.current) { completed.current = true; onComplete("unavailable"); }
  }, [onComplete]);
  return null;
}

/** Optional presentation only: never signs out, redirects, lists credentials or changes authentication. */
export function PasskeyStep({ plane = "seeker", ...props }: PasskeyStepProps) {
  if (plane === "referrer" && (!REFERRER_PASSKEY_SIGNIN_ENABLED || props.enabled !== true || !props.enroll)) {
    return <UnavailableStep onComplete={props.onComplete} />;
  }
  return <AvailablePasskeyStep {...props} />;
}

function AvailablePasskeyStep({ onComplete, enabled, enroll = addPasskeyOnThisDevice, deviceStorage, visitStorage, visitNonce }: PasskeyStepProps) {
  const supported = usePlatformPasskeySupport(enabled !== false);
  const availability = usePasskeyAvailability(supported === true && enabled === undefined);
  const available = enabled ?? availability.enabled;
  const [state, setState] = useState<StepState>({ kind: "checking" });
  const prepared = useRef(false);
  const completed = useRef(false);
  const saving = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const descriptionId = useId();

  function complete(outcome: PasskeyStepOutcome) {
    if (completed.current) return;
    completed.current = true;
    setState({ kind: "done" });
    onComplete(outcome);
  }

  useEffect(() => {
    if (prepared.current || supported === null && enabled !== false) return;
    if (supported === true && enabled === undefined && availability.pending) return;
    prepared.current = true;
    const policy = readPasskeyDevicePolicy(deviceStorage);
    if (supported !== true || !available || !policy || !writePasskeyDevicePolicy(policy, deviceStorage) || !markSignInPromptShown("passkey", visitStorage, Date.now(), visitNonce)) {
      if (!completed.current) { completed.current = true; onComplete("unavailable"); }
      return;
    }
    setState({ kind: "ready" });
  }, [supported, enabled, available, availability.pending, deviceStorage, visitStorage, visitNonce, onComplete]);

  useEffect(() => {
    if (state.kind === "ready") heading.current?.focus();
  }, [state.kind]);

  async function save() {
    if (saving.current || completed.current) return;
    saving.current = true;
    setState({ kind: "saving" });
    try {
      const result = await enroll();
      if (result.ok) setState({ kind: "saved" });
      else if (result.reason === "cancelled") setState({ kind: "ready" });
      else setState({ kind: "failed", message: result.error, outcome: result.reason === "unavailable" ? "unavailable" : "failed" });
    } catch {
      setState({ kind: "failed", message: "We could not connect to save your passkey.", outcome: "failed" });
    } finally { saving.current = false; }
  }

  if (state.kind === "checking" || state.kind === "done") return null;
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  const busy = state.kind === "saving";
  const finished = state.kind === "saved" || state.kind === "failed";
  return (
    <section aria-labelledby={headingId} aria-describedby={descriptionId} className="g-scope mx-auto w-full min-w-0 max-w-md bg-g-surface p-4 font-g-sans text-g-ink gdesk:p-6">
      <h1 id={headingId} ref={heading} tabIndex={-1} className="text-g-display text-balance">Sign in with your face or fingerprint next time</h1>
      <p id={descriptionId} className="mt-3 text-g-body text-pretty text-g-ink-2">Your device chooses its own lock: face, fingerprint or screen lock. Your other sign-in options keep working.</p>
      {state.kind === "saved" ? <p role="status" className="mt-4 text-g-body">Passkey saved. Next time, use this device&apos;s face, fingerprint or screen lock.</p> : null}
      {state.kind === "failed" ? <>
        <p role="alert" className="mt-4 text-g-body text-g-ink-2">{state.message}</p>
        <p className="mt-2 text-g-body text-g-ink-2">You are still signed in. Continue when you are ready.</p>
      </> : null}
      <div className="mt-6 grid min-w-0 gap-2">
        {finished ? <GoalButton variant="primary" className="min-h-12 h-auto whitespace-normal py-3 transition-none" onClick={() => complete(state.kind === "saved" ? "saved" : state.kind === "failed" ? state.outcome : "failed")}>Continue</GoalButton> : <>
          <GoalButton variant="primary" leadingIcon={KeyRound} className="min-h-12 h-auto whitespace-normal py-3 transition-none" busy={busy} busyLabel="Waiting for your device…" onClick={() => void save()}>{apple ? "Use Face ID / Touch ID" : "Use fingerprint or screen lock"}</GoalButton>
          <GoalButton variant="ghost" className="min-h-12 transition-none" disabledReason={busy ? "Finish or cancel the device sheet first." : undefined} onClick={() => { recordPasskeyDecline(deviceStorage); complete("declined"); }}>Not now</GoalButton>
        </>}
      </div>
    </section>
  );
}
