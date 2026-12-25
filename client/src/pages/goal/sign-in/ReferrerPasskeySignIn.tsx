// D-408 (2) / D-495: work-email-bound passkeys for referrers. Sign-in uses the
// referrer-only routes (`/api/auth/passkey/referrer/*`), never the seeker ones.
// The surfaces show "Use a passkey" beside the work-email code; enrolment is
// offered only right after a work-email-code sign-in. Gated by the released switch:
// with it off (rollback) nothing is fetched or rendered.
import { KeyRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { GoalButton } from "@/components/goal/GoalButton";
import { browserSupportsWebAuthn, usePlatformPasskeySupport } from "@/components/goal/usePlatformPasskeySupport";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { shouldLeadWithPasskey } from "./passkeyOfferPolicy";

const availabilitySchema = z.object({ enabled: z.boolean() }).strict();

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
            const { signInWithReferrerPasskey } = await import("./referrerPasskeyCeremony");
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
  const { enabled } = useReferrerPasskeyAvailability(REFERRER_PASSKEY_SIGNIN_ENABLED && active);
  return REFERRER_PASSKEY_SIGNIN_ENABLED && active && enabled && browserSupportsWebAuthn() && shouldLeadWithPasskey("referrer");
}

/**
 * Switch-gated wrapper for the referrer pages' signed-out blocks (D-408 (2) point 4; D-817 passkey-first).
 * `primary` overrides the device-lead default: shared seeker/referrer gates pass false so their one
 * primary stays the seeker Sign in (D-838).
 */
export function ReferrerPasskeySignInLink({ returnTo, primary }: { returnTo: string; primary?: boolean }) {
  const { enabled } = useReferrerPasskeyAvailability(REFERRER_PASSKEY_SIGNIN_ENABLED);
  if (!REFERRER_PASSKEY_SIGNIN_ENABLED || !enabled) return null;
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
    const { addReferrerPasskeyOnThisDevice } = await import("./referrerPasskeyCeremony");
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
