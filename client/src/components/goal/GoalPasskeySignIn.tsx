// Browser-owned seeker passkeys (/api/auth/passkey/*). Existing offer exports stay
// compatible until AUTH-passkey-first replaces their mounts with PasskeyStep.
import { startAuthentication, startRegistration, browserSupportsWebAuthn, browserSupportsWebAuthnAutofill } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { GoalButton } from "@/components/goal/GoalButton";
import { useCallback, useEffect, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { trackSignupComplete } from "@/lib/journeyEvents";
import { recordSavedPasskey, recordSuccessfulSignIn } from "@/pages/goal/sign-in/passkeyOfferPolicy";

// Created on first use, not at import: the app shell imports this module on every page.
let sharedClient: QueryClient | undefined;
function availabilityClient(): QueryClient { return (sharedClient ??= new QueryClient()); }
const availabilitySchema = z.object({ enabled: z.boolean() }).strict();
const registrationConfirmationSchema = z.object({ registered: z.literal(true) }).strict();
const signInConfirmationSchema = z.object({ signedIn: z.literal(true), role: z.enum(["user", "admin"]).optional() }).strict();

export function usePasskeyAvailability(active = true) {
  const query = useQuery({
    queryKey: ["passkey-availability"],
    enabled: active,
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let abort = () => controller.abort();
      try {
        return await Promise.race([
          (async () => {
            const response = await fetch("/api/auth/passkey/availability", { credentials: "same-origin", cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("Passkey availability could not be checked");
            return availabilitySchema.parse(await response.json());
          })(),
          new Promise<z.infer<typeof availabilitySchema>>((_resolve, reject) => {
            abort = () => { controller.abort(); reject(new Error("Passkey availability check ended")); };
            timer = setTimeout(abort, 2_000);
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          }),
        ]);
      } finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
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

type PasskeyApiResponse = {
  challenge?: string;
  error?: string;
  signedIn?: boolean;
  registered?: boolean;
  ceremonyId?: number | string;
  [key: string]: unknown;
};

async function postJSON(url: string, body: unknown, signal?: AbortSignal): Promise<{ ok: boolean; status: number; data: PasskeyApiResponse | null }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  let data: PasskeyApiResponse | null = null;
  try {
    data = (await res.json()) as PasskeyApiResponse;
  } catch {
    /* non-JSON */
  }
  return { ok: res.ok, status: res.status, data };
}

class RegistrationTimeoutError extends Error {
  constructor() { super("Passkey setup is taking too long. We could not confirm whether it was saved. You can continue and check your passkeys in Settings."); }
}

async function postRegistrationJSON(url: string, body: unknown) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      postJSON(url, body, controller.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new RegistrationTimeoutError()); controller.abort(); }, 15_000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

export type AddPasskeyResult = { ok: true } | { ok: false; error: string; reason?: "cancelled" | "unavailable" | "failed" };

/** D-437 (3): saves a passkey on this device for the signed-in seeker, whatever way they signed in. */
export async function addPasskeyOnThisDevice(): Promise<AddPasskeyResult> {
  try {
    const optionsRes = await postRegistrationJSON("/api/auth/passkey/register/options", {});
    if (optionsRes.status === 401) return { ok: false, reason: "failed", error: "Sign in first, then add a passkey." };
    if (optionsRes.status === 403) return { ok: false, error: "Referrers sign in with their work-email code, so passkeys here are for job seekers." };
    if (!optionsRes.ok || !optionsRes.data) return { ok: false, reason: optionsRes.status === 404 ? "unavailable" : "failed", error: optionsRes.data?.error ?? "Passkey setup is not available right now." };
    let attestation;
    try {
      attestation = await startRegistration({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"] });
    } catch (error) {
      if (passkeyErrorName(error) === "InvalidStateError") return { ok: false, error: "This device already has a passkey for your account." };
      return { ok: false, reason: dismissed(error) ? "cancelled" : ["NotSupportedError", "SecurityError"].includes(passkeyErrorName(error) ?? "") ? "unavailable" : "failed", error: dismissed(error) ? "Passkey setup was dismissed. You can try again any time." : "Your device could not create a passkey. Try again or keep using your current sign-in." };
    }
    const verifyRes = await postRegistrationJSON("/api/auth/passkey/register/verify", attestation);
    if (!verifyRes.ok || !registrationConfirmationSchema.safeParse(verifyRes.data).success) return { ok: false, reason: "failed", error: verifyRes.data?.error ?? "That passkey could not be saved. Try again." };
    recordSavedPasskey(attestation.id);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: "failed", error: error instanceof RegistrationTimeoutError ? error.message : "We could not connect. Check your connection and try again." };
  }
}

/** True when this browser can make a passkey with the device's own lock (face, fingerprint or screen lock). */
import { usePlatformPasskeySupport } from "./usePlatformPasskeySupport";
export { usePlatformPasskeySupport } from "./usePlatformPasskeySupport";

const OFFER_SEEN_KEY = "skipwait_passkey_offer_seen";
const OFFER_TOAST_ID = "passkey-add-offer";
const OFFER_RESULT_TOAST_ID = "passkey-add-offer-result";
const OFFER_TITLE = "Sign in faster next time";
const OFFER_DETAIL = "Save this device and sign in with your face, fingerprint or screen lock. Your other sign-in options keep working.";
const OFFER_SAVED = "Passkey saved. Next time, sign in with your face, fingerprint or screen lock.";
function readFlag(key: string): boolean { try { return Boolean(localStorage.getItem(key)); } catch { return true; } }
function writeFlag(key: string) { try { localStorage.setItem(key, "true"); } catch { /* storage restricted */ } }

/**
 * D-437 (3): the one-time offer for a signed-in seeker who has no passkey yet, whatever way they signed in
 * (Google, Microsoft, email link or password). Shown once per device; "Not now" or saving ends it.
 *
 * PASSKEY-offer-out-of-flow (owner, 28 Dec 2026): this used to be a 157px section in the page flow, mounted by the
 * app shell, so it pushed everything under it down by 173px (157 plus its 16px margin) at 11.8 s - after the policy,
 * availability and passkey-list reads answered. A prompt that arrives late must not move the page it arrives on, so it
 * now uses the app's existing out-of-flow surface: a toast on the single sonner Toaster mounted in App.tsx, whose
 * position and offsets GOAL_TOASTER_PROPS deliberately leaves untouched. It is dismissible, it never blocks the page,
 * and it takes no focus. The seen flag is written only by an explicit "Not now" or by a saved passkey, so a swipe or
 * the close button - the accidental dismissal - leaves the offer to return on the next visit. /signin's
 * managed-passkeys section is the second route to the same capability, and it ignores this flag.
 */
export function PasskeyAddOffer({ seeker }: { seeker: boolean }) {
  const [seen, setSeen] = useState(() => readFlag(OFFER_SEEN_KEY));
  // Cheapest checks first: no network call unless this device can use a passkey and has not answered the offer.
  const supported = usePlatformPasskeySupport(seeker && !seen);
  const availability = usePasskeyAvailability(supported === true);
  const credentials = useQuery({
    queryKey: ["passkey-offer-credentials"],
    enabled: supported === true && availability.enabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch("/api/auth/passkey/list", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { credentials?: unknown[] };
      return Array.isArray(body.credentials) ? body.credentials.length : null;
    },
  }, availabilityClient());
  const eligible = seeker && !seen && supported === true && availability.enabled && credentials.data === 0;
  const save: () => Promise<void> = useCallback(async () => {
    toast.dismiss(OFFER_TOAST_ID);
    toast.loading("Waiting for your device…", { id: OFFER_RESULT_TOAST_ID });
    const result = await addPasskeyOnThisDevice();
    if (result.ok) {
      writeFlag(OFFER_SEEN_KEY);
      setSeen(true);
      toast.success(OFFER_SAVED, { id: OFFER_RESULT_TOAST_ID, duration: 6000 });
      return;
    }
    toast.error(result.error, { id: OFFER_RESULT_TOAST_ID, duration: 10000, action: { label: "Try again", onClick: () => { void save(); } } });
  }, []);
  useEffect(() => {
    if (!eligible) return;
    toast(OFFER_TITLE, {
      id: OFFER_TOAST_ID,
      description: OFFER_DETAIL,
      duration: Infinity,
      closeButton: true,
      action: { label: "Save passkey", onClick: () => { void save(); } },
      // The explicit answer ends it on this device. Anything else that closes the toast leaves the flag alone.
      cancel: { label: "Not now", onClick: () => { writeFlag(OFFER_SEEN_KEY); setSeen(true); } },
    });
    return () => { toast.dismiss(OFFER_TOAST_ID); };
  }, [eligible, save]);
  return null;
}

async function authenticateWithPasskey(returnTo: string): Promise<{ signedIn: boolean; error?: string }> {
  try {
    const optionsRes = await postJSON("/api/auth/passkey/login/options", {});
    if (!optionsRes.ok || !optionsRes.data) return { signedIn: false, error: optionsRes.data?.error ?? "Passkey sign-in is not available right now." };
    const ceremonyId = optionsRes.data.ceremonyId;
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
    } catch (error) {
      return { signedIn: false, error: dismissed(error) ? undefined : "Your device could not start passkey sign-in. Try again or use another sign-in option." };
    }
    const verifyRes = await postJSON("/api/auth/passkey/login/verify", { ...assertion, ceremonyId });
    if (!verifyRes.ok || !signInConfirmationSchema.safeParse(verifyRes.data).success) return { signedIn: false, error: verifyRes.data?.error ?? "That sign-in could not be verified. Try again." };
    recordSuccessfulSignIn({ plane: "seeker", method: "passkey" });
    trackSignupComplete("passkey");
    window.location.assign(returnTo);
    return { signedIn: true };
  } catch {
    return { signedIn: false, error: "We could not connect. Check your connection and try again." };
  }
}

/** Headless conditional-UI listener: mount on the stage whose email input
 *  carries autocomplete="username webauthn". Saved passkeys appear in that
 *  field's autofill; choosing one signs in. Renders nothing. */
export function PasskeyAutofill({ returnTo, enabled = false }: { returnTo: string; enabled?: boolean }) {
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled || !browserSupportsWebAuthn()) return;
    let cancelled = false;
    (async () => {
      try {
        if (!(await browserSupportsWebAuthnAutofill())) return;
        const optionsRes = await postJSON("/api/auth/passkey/login/options", {});
        if (cancelled) return;
        if (!optionsRes.ok || !optionsRes.data) throw new Error("Passkey options unavailable");
        const ceremonyId = optionsRes.data.ceremonyId;
        const assertion = await startAuthentication({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"], useBrowserAutofill: true });
        if (cancelled) return;
        const verifyRes = await postJSON("/api/auth/passkey/login/verify", { ...assertion, ceremonyId });
        if (!cancelled && verifyRes.ok && signInConfirmationSchema.safeParse(verifyRes.data).success) {
          recordSuccessfulSignIn({ plane: "seeker", method: "passkey" });
          trackSignupComplete("passkey");
          window.location.assign(returnTo);
        }
        else if (!cancelled) setError(verifyRes.data?.error ?? "Passkey sign-in failed. Try another sign-in option.");
      } catch (error) {
        // Conditional autofill can exist without a usable passkey provider. It
        // must not announce a failed sign-in before the visitor chooses one.
        const unavailable = ["NotSupportedError", "SecurityError"].includes(passkeyErrorName(error) ?? "");
        if (!cancelled && !dismissed(error) && !unavailable) setError("Passkey sign-in could not connect to your device or the server. Try again or use another sign-in option.");
      }
    })();
    return () => { cancelled = true; };
  }, [returnTo, enabled]);
  // Issue 3148: the marker tells the app-wide device prompt that this form offers saved passkeys
  // itself, so it never starts a second passkey request (two sign-ins) or Google One Tap on top.
  return (
    <>
      <span hidden data-passkey-autofill="" />
      {enabled && error ? <p role="alert" className="text-g-meta text-g-ink-2">{error}</p> : null}
    </>
  );
}

export function PasskeySignInButton({ returnTo, enabled = false, primary = false }: { returnTo: string; enabled?: boolean; primary?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!enabled || !browserSupportsWebAuthn()) return null;
  return (
    <div>
      <GoalButton
        type="button"
        variant={primary ? "primary" : "outline"}
        className="w-full rounded-full!"
        leadingIcon={KeyRound}
        busy={busy}
        busyLabel="Waiting for your device…"
        onClick={async () => {
          setBusy(true); setError("");
          try {
            const result = await authenticateWithPasskey(returnTo);
            if (!result.signedIn && result.error) setError(result.error);
          } finally { setBusy(false); }
        }}
      >{primary ? "Sign in with Face ID / fingerprint" : "Use a saved passkey"}</GoalButton>
      {error && <p role="alert" className="mt-2 text-[13px] leading-[1.5] text-g-ink-3">{error}</p>}
    </div>
  );
}

export function PasskeyEnrollmentOffer({ email, returnTo, enabled = false }: { email: string; returnTo: string; enabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [supported, setSupported] = useState<boolean | null>(null);

  useEffect(() => {
    if (!enabled || !browserSupportsWebAuthn()) { setSupported(false); return; }
    window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(setSupported).catch(() => setSupported(false));
  }, [enabled]);

  useEffect(() => {
    if (supported === false) {
      window.location.assign(returnTo);
    }
  }, [supported, returnTo]);

  if (!enabled || supported !== true) {
    return null;
  }

  const finish = () => {
    try {
      localStorage.setItem("skipwait_passkey_dismissed_" + email.toLowerCase(), "true");
    } catch { /* storage restricted */ }
    window.location.assign(returnTo);
  };

  return (
    <div className="rounded-[10px] border border-g-hairline p-4">
      <p className="text-g-small font-semibold text-g-ink">Save this device for faster sign-in?</p>
      <p className="mt-1 text-[13px] leading-[1.5] text-g-ink-3">Next time, {email} can sign in with this device's fingerprint, face or screen lock - no code needed.</p>
      <div className="mt-3 flex gap-2">
        <GoalButton
          type="button"
          variant="primary"
          className="flex-1 rounded-full!"
          busy={busy}
          busyLabel="Waiting for your device…"
          onClick={async () => {
            setBusy(true); setError("");
            try {
              const result = await addPasskeyOnThisDevice();
              if (!result.ok) {
                setError(result.error);
              } else {
                try {
                  localStorage.setItem("skipwait_passkey_enrolled_" + email.toLowerCase(), "true");
                  localStorage.setItem(OFFER_SEEN_KEY, "true");
                } catch { /* storage restricted */ }
                window.location.assign(returnTo);
              }
            } finally { setBusy(false); }
          }}
        >Save passkey</GoalButton>
        <GoalButton type="button" variant="ghost" onClick={finish}>Not now</GoalButton>
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] leading-[1.5] text-g-ink-3">{error}</p>}
    </div>
  );
}
