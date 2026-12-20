// D-408 (2) / D-495: work-email-bound passkeys for referrers. Sign-in uses the
// referrer-only routes (`/api/auth/passkey/referrer/*`), never the seeker ones.
// The surfaces show "Use a passkey" beside the work-email code; enrolment is
// offered only right after a work-email-code sign-in. Gated by the released switch:
// with it off (rollback) nothing is fetched or rendered.
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { GoalButton } from "@/components/goal/GoalButton";
import { usePlatformPasskeySupport, type AddPasskeyResult } from "@/components/goal/GoalPasskeySignIn";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { recordSavedPasskey, recordSuccessfulSignIn, shouldLeadWithPasskey } from "./passkeyOfferPolicy";

const availabilitySchema = z.object({ enabled: z.boolean() }).strict();
const registeredSchema = z.object({ registered: z.literal(true) }).strict();
const signedInSchema = z.object({ signedIn: z.literal(true) }).strict();

let sharedClient: QueryClient | undefined;
function availabilityClient(): QueryClient { return (sharedClient ??= new QueryClient()); }

export function useReferrerPasskeyAvailability(active = true) {
  const query = useQuery({
    queryKey: ["referrer-passkey-availability"],
    enabled: active,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/auth/passkey/referrer/availability", { credentials: "same-origin", cache: "no-store", signal });
      if (!response.ok) throw new Error("Referrer passkey availability could not be checked");
      return availabilitySchema.parse(await response.json());
    },
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  }, availabilityClient());
  return { enabled: query.isFetchedAfterMount && !query.isFetching && query.data?.enabled === true && !query.isError, pending: query.isPending || query.isFetching };
}

function passkeyErrorName(error: unknown): string | undefined {
  for (let depth = 0; depth < 5; depth += 1) {
    if (!(error instanceof Error || error instanceof DOMException)) return;
    if (error instanceof Error && (error.cause instanceof Error || error.cause instanceof DOMException)) { error = error.cause; continue; }
    return error.name;
  }
}
function dismissed(error: unknown) { return ["NotAllowedError", "AbortError"].includes(passkeyErrorName(error) ?? ""); }

type ReferrerPasskeyReply = { error?: string; code?: string; signedIn?: boolean; registered?: boolean; ceremonyId?: number | string; [key: string]: unknown };

async function postJSON(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: ReferrerPasskeyReply | null }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  let data: ReferrerPasskeyReply | null = null;
  try { data = (await res.json()) as ReferrerPasskeyReply; } catch { /* non-JSON */ }
  return { ok: res.ok, status: res.status, data };
}

/** POST directly to the referrer passkey verify endpoint. Returns the user-facing error, or null on success. */
export async function signInWithReferrerPasskey(onSignedIn?: () => void): Promise<{ signedIn: boolean; error?: string }> {
  try {
    const optionsRes = await postJSON("/api/auth/passkey/referrer/login/options", {});
    if (!optionsRes.ok || !optionsRes.data) return { signedIn: false, error: optionsRes.data?.error ?? "Passkey sign-in is not available right now." };
    const ceremonyId = optionsRes.data.ceremonyId;
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
    } catch (error) {
      return { signedIn: false, error: dismissed(error) ? undefined : "Your device could not start passkey sign-in. Try again or use your work-email code." };
    }
    const verifyRes = await postJSON("/api/auth/passkey/referrer/login/verify", { ...assertion, ceremonyId });
    if (verifyRes.data?.code === "work_email_code_required") return { signedIn: false, error: verifyRes.data.error ?? "Enter your work-email code to continue" };
    if (!verifyRes.ok || !signedInSchema.safeParse(verifyRes.data).success) {
      return { signedIn: false, error: verifyRes.data?.error ?? "That sign-in could not be verified. Try again." };
    }
    recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    if (onSignedIn) onSignedIn(); else window.location.reload();
    return { signedIn: true };
  } catch {
    return { signedIn: false, error: "We could not connect. Check your connection and try again." };
  }
}

/** D-408 (1): add a passkey on this device. Server allows it only in a work-email-code session. */
export async function addReferrerPasskeyOnThisDevice(): Promise<AddPasskeyResult> {
  try {
    const optionsRes = await postJSON("/api/auth/passkey/referrer/register/options", {});
    if (optionsRes.status === 401) return { ok: false, reason: "failed", error: "Sign in with your work-email code first." };
    if (optionsRes.data?.code === "work_email_code_required" || optionsRes.status === 403) {
      return { ok: false, reason: "unavailable", error: optionsRes.data?.error ?? "Enter your work-email code to continue" };
    }
    if (!optionsRes.ok || !optionsRes.data) return { ok: false, reason: optionsRes.status === 404 ? "unavailable" : "failed", error: optionsRes.data?.error ?? "Passkey setup is not available right now." };
    let attestation;
    try {
      attestation = await startRegistration({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"] });
    } catch (error) {
      if (passkeyErrorName(error) === "InvalidStateError") return { ok: false, error: "This device already has a passkey for your account." };
      return { ok: false, reason: dismissed(error) ? "cancelled" : ["NotSupportedError", "SecurityError"].includes(passkeyErrorName(error) ?? "") ? "unavailable" : "failed", error: dismissed(error) ? "Passkey setup was dismissed. You can try again any time." : "Your device could not create a passkey. Try again or keep using your work-email code." };
    }
    const verifyRes = await postJSON("/api/auth/passkey/referrer/register/verify", attestation);
    if (!verifyRes.ok || !registeredSchema.safeParse(verifyRes.data).success) return { ok: false, reason: "failed", error: verifyRes.data?.error ?? "That passkey could not be saved. Try again." };
    recordSavedPasskey(attestation.id);
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed", error: "We could not connect. Check your connection and try again." };
  }
}

/** "Use a passkey" beside the work-email code. Renders nothing unless the switch is on and the server enables it. */
export function ReferrerPasskeyButton({ enabled, onSignedIn, primary = false }: { enabled: boolean; onSignedIn?: () => void; primary?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!enabled || !browserSupportsWebAuthn()) return null;
  return (
    <div className="w-full">
      <GoalButton
        type="button"
        variant={primary ? "primary" : "outline"}
        className="w-full border-g-control-edge"
        leadingIcon={KeyRound}
        busy={busy}
        busyLabel="Waiting for your device…"
        onClick={async () => {
          setBusy(true); setError("");
          try {
            const result = await signInWithReferrerPasskey(onSignedIn);
            if (!result.signedIn && result.error) setError(result.error);
          } finally { setBusy(false); }
        }}
      >Use a passkey</GoalButton>
      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink-2">{error}</p> : null}
    </div>
  );
}

/** Runs onDone once when mounted: the caller's silent skip for an unoffered optional step. */
export function ReferrerPasskeySkipStep({ onDone }: { onDone: () => void }) {
  const done = useRef(false);
  useEffect(() => { if (done.current) return; done.current = true; onDone(); }, [onDone]);
  return null;
}

/**
 * D-817: whether the referrer passkey leads on this device: the device's last confirmed sign-in was a
 * referrer passkey, the switch is on, the server enables passkeys and the browser supports WebAuthn.
 * Gates use it to make the work-email link outline only when the passkey button is shown primary.
 */
export function useReferrerPasskeyLead(active = true): boolean {
  const supported = REFERRER_PASSKEY_SIGNIN_ENABLED && active && browserSupportsWebAuthn();
  const { enabled } = useReferrerPasskeyAvailability(supported);
  return supported && enabled && shouldLeadWithPasskey("referrer");
}

/**
 * Switch-gated wrapper for the referrer pages' signed-out blocks (D-408 (2) point 4; D-817 passkey-first).
 * `primary` overrides the device-lead default: shared seeker/referrer gates pass false so their one
 * primary stays the seeker Sign in (D-838).
 */
export function ReferrerPasskeySignInLink({ returnTo, primary }: { returnTo: string; primary?: boolean }) {
  const supported = REFERRER_PASSKEY_SIGNIN_ENABLED && browserSupportsWebAuthn();
  const { enabled } = useReferrerPasskeyAvailability(supported);
  if (!supported || !enabled) return null;
  return <ReferrerPasskeyButton enabled primary={primary ?? shouldLeadWithPasskey("referrer")} onSignedIn={() => window.location.assign(returnTo)} />;
}

type SaveState = { kind: "idle" | "saving" | "saved" } | { kind: "failed"; message: string };

/**
 * Optional step right after a work-email-code sign-in: save a passkey on this
 * device for next time. D-495 copy, cancel stays quiet, never undoes sign-in.
 * Reports the outcome so the caller can order the D-494 password sheet after
 * it: passkeys first, a password only where the passkey step could not run or
 * after "Not now".
 */
export type ReferrerPasskeySaveOutcome = "saved" | "declined" | "unavailable" | "failed";
export function ReferrerPasskeySaveStep({ onDone, enabled = true }: { onDone: (outcome: ReferrerPasskeySaveOutcome) => void; enabled?: boolean }) {
  const supported = usePlatformPasskeySupport(enabled);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const heading = useRef<HTMLHeadingElement>(null);
  const finishedOnce = useRef(false);
  const finish = (outcome: ReferrerPasskeySaveOutcome) => {
    if (finishedOnce.current) return;
    finishedOnce.current = true;
    onDone(outcome);
  };
  // A browser or browser version without a platform passkey step skips silently, as D-495 asks.
  useEffect(() => { if (supported === false) finish("unavailable"); }, [supported]);
  useEffect(() => { if (supported === true) heading.current?.focus(); }, [supported]);
  if (supported === null) return <p role="status" className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4 text-g-small text-g-ink-2">Checking passkey setup…</p>;
  if (supported === false) return null;
  const apple = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  const busy = state.kind === "saving";
  const finished = state.kind === "saved" || state.kind === "failed";
  async function save() {
    if (busy) return;
    setState({ kind: "saving" });
    const result = await addReferrerPasskeyOnThisDevice();
    if (result.ok) setState({ kind: "saved" });
    else if (result.reason === "cancelled") setState({ kind: "idle" });
    else setState({ kind: "failed", message: result.error });
  }
  const continueOutcome: ReferrerPasskeySaveOutcome = state.kind === "saved" ? "saved" : state.kind === "failed" ? "failed" : "unavailable";
  return (
    <section className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4">
      <h2 ref={heading} tabIndex={-1} className="text-g-heading text-g-ink">Sign in with your face or fingerprint next time</h2>
      <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Your device chooses its own lock: face, fingerprint or screen lock. Your work-email code keeps working.</p>
      {state.kind === "saved" ? <p role="status" className="mt-3 text-g-small text-g-ink">Passkey saved. Next time, use this device&apos;s face, fingerprint or screen lock.</p> : null}
      {state.kind === "failed" ? <p role="alert" className="mt-3 text-g-small text-g-ink-2">{state.message}</p> : null}
      <div className="mt-4 grid gap-2">
        {finished ? <GoalButton variant="primary" onClick={() => finish(continueOutcome)}>Continue</GoalButton> : <>
          <GoalButton variant="primary" busy={busy} busyLabel="Waiting for your device…" leadingIcon={KeyRound} onClick={() => { void save(); }}>{apple ? "Use Face ID / Touch ID" : "Use fingerprint or screen lock"}</GoalButton>
          <GoalButton variant="ghost" disabledReason={busy ? "Finish or cancel the device sheet first." : undefined} onClick={() => finish("declined")}>Not now</GoalButton>
        </>}
      </div>
    </section>
  );
}
