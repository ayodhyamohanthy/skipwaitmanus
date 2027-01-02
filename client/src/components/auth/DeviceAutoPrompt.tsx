import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useEffect } from "react";
import { toast } from "sonner";
import { trackSignupComplete } from "@/lib/journeyEvents";
import { seekerSignInReturnTo } from "@/pages/goal/sign-in/seekerReturnTo";
import {
  canAttemptDeviceAutoPrompt,
  classifyDevicePromptSurface,
  isPhoneViewport,
  oneTapPromptAllowed,
  ONE_TAP_MIN_VIEWPORT_WIDTH,
  type DevicePromptIntent,
  type DevicePromptSurface,
} from "@shared/deviceAutoPrompt";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { signInPagePath } from "@shared/authReturnTo";
import { createDevicePromptStorage, type DevicePromptStorage } from "./devicePromptStorage";

/** D-510: browser-owned saved-account prompt on seeker surfaces; DEVICE_AUTO_PROMPT_ENABLED is true (shared/deviceAutoPrompt.ts; false is the rollback). */
export const GOOGLE_ONE_TAP_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
export const PASSKEY_PRESENT_KEY = "skipwait_passkey_present_v1";

type GoogleMoment = {
  isDismissedMoment?: () => boolean;
  isSkippedMoment?: () => boolean;
  getDismissedReason?: () => string;
};
type GoogleAccountsId = {
  initialize: (config: Record<string, unknown>) => void;
  prompt: (listener?: (moment: GoogleMoment) => void) => void;
};
type GoogleWindow = { google?: { accounts?: { id?: GoogleAccountsId } } };
type PasskeyOutcome = "signed-in" | "cancelled" | "unavailable" | "failed";
type ApiBody = {
  nonce?: string; expiresAt?: string; signedIn?: boolean; redirectTo?: string;
  error?: string; code?: string; ceremonyId?: number | string; challenge?: string;
  rpId?: string; timeout?: number; userVerification?: string;
  [key: string]: unknown;
};

function readActiveIntent(): DevicePromptIntent | null {
  if (typeof document === "undefined") return null;
  const value = document.documentElement.dataset.authIntent;
  return value === "seeker" || value === "referrer" ? value : null;
}

/**
 * Mid-request means an open dialog/drawer (the ask composer, a sheet, a confirmation).
 * Issue #2890 and D-510: the cookie notice is a non-blocking role="dialog" shown on every
 * first visit; it is not a request, so it never silences the sign-in prompt.
 */
const REQUEST_IN_PROGRESS_SELECTOR = [
  '[role="dialog"]:not([aria-label="Cookie notice"]):not([aria-label="Cookie choices"]):not([data-cookie-consent])',
  '[data-request-in-progress="true"]',
  '[data-request-composer-open="true"]',
].join(", ");

export function isRequestInProgress(root: ParentNode | null = typeof document === "undefined" ? null : document): boolean {
  return Boolean(root?.querySelector(REQUEST_IN_PROGRESS_SELECTOR));
}

export function requestInProgress(): boolean {
  return isRequestInProgress();
}

/**
 * Where a signed-in seeker lands: the sign-in page's validated destination, or the page they were on.
 * Every entry uses the one seeker return rule (PR #2383), so root, premium and pricing never receive
 * the seeker and the default is the job search.
 */
export function devicePromptReturnTo(pathname: string, search: string, origin: string): string {
  if (pathname === "/sign-in") return seekerSignInReturnTo(new URLSearchParams(search).get("returnTo"), origin);
  return seekerSignInReturnTo(`${pathname}${search}`, origin);
}

async function postJson(path: string, payload: object): Promise<{ ok: boolean; status: number; data: ApiBody }> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let data: ApiBody = {};
  try { data = (await response.json()) as ApiBody; } catch { /* non-JSON error */ }
  return { ok: response.ok, status: response.status, data };
}

function base64urlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64url(value: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(value);
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function serializeAssertion(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: bytesToBase64url(credential.rawId),
    type: credential.type,
    response: {
      authenticatorData: bytesToBase64url(response.authenticatorData),
      clientDataJSON: bytesToBase64url(response.clientDataJSON),
      signature: bytesToBase64url(response.signature),
      ...(response.userHandle ? { userHandle: bytesToBase64url(response.userHandle) } : {}),
    },
    clientExtensionResults: credential.getClientExtensionResults(),
    ...(credential.authenticatorAttachment ? { authenticatorAttachment: credential.authenticatorAttachment } : {}),
  };
}

export function hasPasskeyHint(): boolean {
  try {
    if (localStorage.getItem(PASSKEY_PRESENT_KEY) === "1") return true;
    for (let index = 0; index < localStorage.length; index += 1) {
      if (localStorage.key(index)?.startsWith("skipwait_passkey_enrolled_")) return true;
    }
  } catch { /* storage restricted */ }
  return false;
}

function rememberPasskeyHint(): void {
  try { localStorage.setItem(PASSKEY_PRESENT_KEY, "1"); } catch { /* storage restricted */ }
}

// The server says whether it can issue a One Tap nonce (client ID and cookie secret
// configured). An older server without the field keeps the previous behaviour.
let serverOneTapReady = true;

async function availabilityEnabled(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/device-auto-prompt/availability", {
      credentials: "same-origin", cache: "no-store",
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { enabled?: unknown; oneTap?: unknown };
    serverOneTapReady = data.oneTap !== false;
    return data.enabled === true;
  } catch { return false; }
}

function googleGlobal(): GoogleAccountsId | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as GoogleWindow).google?.accounts?.id ?? null;
}

/** A script that never fires load or error must not hang the flow: the wait is bounded. */
const GOOGLE_SCRIPT_WAIT_MS = 4_000;

function loadGoogleScript(): Promise<void> {
  if (googleGlobal()) return Promise.resolve();
  if (typeof document === "undefined") return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(), GOOGLE_SCRIPT_WAIT_MS);
    const done = () => { clearTimeout(timer); resolve(); };
    const existing = document.querySelector(`script[src="${GOOGLE_ONE_TAP_SCRIPT_SRC}"]`);
    if (existing) { existing.addEventListener("load", done, { once: true }); existing.addEventListener("error", done, { once: true }); return; }
    const script = document.createElement("script");
    script.src = GOOGLE_ONE_TAP_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", done, { once: true });
    script.addEventListener("error", done, { once: true });
    document.head.appendChild(script);
  });
}

/** Conditional WebAuthn needs a visible email/username field to attach the browser's saved passkey UI. */
export function hasEligibleEmailField(): boolean {
  if (typeof document === "undefined") return false;
  return Array.from(document.querySelectorAll<HTMLInputElement>("input")).some(input => {
    if (input.disabled || input.readOnly || input.type === "hidden" || input.getClientRects().length === 0) return false;
    const autocomplete = (input.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
    return input.type === "email" || autocomplete.includes("username") || autocomplete.includes("email") || autocomplete.includes("webauthn");
  });
}

/**
 * Issue #3148: the sign-in page renders its email field a moment after the prompt starts. A device
 * with a saved passkey waits briefly for that field before choosing; deciding at once sent a slow
 * render to Google One Tap on top of the page's own passkey autofill.
 */
export const PASSKEY_FIELD_WAIT_MS = 1_500;
const PASSKEY_FIELD_POLL_MS = 50;

export async function waitForEligibleEmailField(timeoutMs: number = PASSKEY_FIELD_WAIT_MS): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (!hasEligibleEmailField()) {
    if (Date.now() >= deadline) return false;
    await new Promise(resolve => setTimeout(resolve, PASSKEY_FIELD_POLL_MS));
  }
  return true;
}

/** A sign-in form that runs its own passkey autofill (`PasskeyAutofill`) marks itself (issue #3148). */
export function pageOffersPasskeyAutofill(root: ParentNode | null = typeof document === "undefined" ? null : document): boolean {
  return Boolean(root?.querySelector("[data-passkey-autofill]"));
}

async function attemptConditionalPasskey(returnTo: string, storage: DevicePromptStorage, now: () => number, plane: "seeker" | "referrer" = "seeker"): Promise<PasskeyOutcome> {
  if (typeof navigator === "undefined" || !navigator.credentials?.get || typeof document === "undefined") return "unavailable";
  const field = Array.from(document.querySelectorAll<HTMLInputElement>("input")).find(input =>
    !input.disabled && !input.readOnly && input.type !== "hidden" && input.getClientRects().length > 0
    && (input.type === "email" || /(?:^|\s)(?:username|email|webauthn)(?:\s|$)/.test((input.getAttribute("autocomplete") ?? "").toLowerCase())));
  if (!field) return "unavailable";
  // D-408 (2): a referrer surface never calls the seeker passkey routes.
  const base = plane === "referrer" ? "/api/auth/passkey/referrer" : "/api/auth/passkey";
  try {
    const options = await postJson(`${base}/login/options`, {});
    if (!options.ok || typeof options.data.challenge !== "string") return "unavailable";
    let credential: Credential | null;
    try {
      // D-510's documented browser limit: `conditional` on an eligible email field is the supported
      // automatic WebAuthn path. Chrome rejects `immediate` mediation.
      if (document.activeElement === document.body || document.activeElement === null) field.focus({ preventScroll: true });
      const publicKey: PublicKeyCredentialRequestOptions = {
        challenge: base64urlToBytes(options.data.challenge),
        ...(typeof options.data.rpId === "string" ? { rpId: options.data.rpId } : {}),
        ...(typeof options.data.timeout === "number" ? { timeout: options.data.timeout } : {}),
        allowCredentials: [],
      };
      credential = await navigator.credentials.get({
        mediation: "conditional" as CredentialMediationRequirement,
        publicKey,
      });
    } catch (error) {
      const name = error instanceof Error || (typeof DOMException !== "undefined" && error instanceof DOMException) ? error.name : "";
      if (name === "NotAllowedError" || name === "AbortError") return "cancelled";
      return "unavailable";
    }
    if (!credential || credential.type !== "public-key") return "unavailable";
    const verify = await postJson(`${base}/login/verify`, {
      ...serializeAssertion(credential as PublicKeyCredential),
      ceremonyId: options.data.ceremonyId,
    });
    if (!verify.ok || verify.data.signedIn !== true) return "failed";
    if (plane === "seeker") trackSignupComplete("passkey");
    rememberPasskeyHint();
    storage.recordDismissal("programmatic", now());
    window.location.assign(returnTo);
    return "signed-in";
  } catch {
    return "unavailable";
  }
}

type GoogleOneTapOptions = {
  googleClientId?: string;
  now?: () => number;
  navigate?: (url: string) => void;
  /** Issue #2850: a refused or failed verify is shown, never swallowed. */
  notify?: (message: string) => void;
  /** ONE-TAP-narrow-phone: the viewport the prompt must fit in; defaults to the live window. */
  viewportWidth?: number;
  viewportHeight?: number;
  /** ONE-TAP-phone-tap-first: a coarse pointer, which a sideways phone has and a short desktop window does not. */
  coarsePointer?: boolean;
  /** ONE-TAP-phone-tap-first: the visitor asked to sign in, so a phone may show the prompt. */
  signInIntent?: boolean;
};

export const ONE_TAP_FAILED_FALLBACK = "Google sign-in didn't finish. Try again or use another way to sign in.";
export const ONE_TAP_NETWORK_FAILED = "We couldn't reach SkipWait to finish Google sign-in. Check your connection and try again.";
export const ONE_TAP_UNAVAILABLE_FALLBACK = "Google sign-in isn't available right now. Try again or use another way to sign in.";
export const ONE_TAP_LOAD_FAILED = "Google sign-in couldn't load. Check your connection and try again, or use another way to sign in.";

function notifyOneTapFailure(message: string, navigate: (url: string) => void, signInHref: string): void {
  toast.error(message, { action: { label: "Other ways to sign in", onClick: () => navigate(signInHref) } });
}

function internalRedirect(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : null;
}

async function runGoogleOneTap(returnTo: string, storage: DevicePromptStorage, options: GoogleOneTapOptions = {}): Promise<void> {
  // ONE-TAP-narrow-phone (23 Dec 2026): a 240px provider iframe on a 320 or 360 phone covers the hero input and
  // the create-account link, so the prompt is not asked for where it cannot sit. ONE-TAP-phone-tap-first
  // (2 Jan 2027, owner): on a phone the prompt also waits for the visitor to tap Sign in, so the search field is
  // never covered; desktop keeps the automatic prompt. Both are checked before the ceremony request, so a phone
  // arrival makes no network call for a prompt that would never be usable.
  const viewportWidth = options.viewportWidth ?? (typeof window === "undefined" ? ONE_TAP_MIN_VIEWPORT_WIDTH : window.innerWidth);
  const viewportHeight = options.viewportHeight ?? (typeof window === "undefined" ? 0 : window.innerHeight);
  const coarsePointer = options.coarsePointer ?? hasCoarsePointer();
  if (!oneTapPromptAllowed(viewportWidth, viewportHeight, options.signInIntent === true, coarsePointer)) return;
  const clientId = (options.googleClientId ?? ((import.meta.env.VITE_GOOGLE_ONE_TAP_CLIENT_ID as string | undefined) ?? "")).trim();
  if (!clientId) return;
  const navigate = options.navigate ?? ((url: string) => window.location.assign(url));
  const now = options.now ?? (() => Date.now());
  // D-1451 (AUTH-device-prompt-fallback-return): the failure toast's "Other ways to sign in" keeps
  // the seeker's validated destination through sign-in instead of a bare /sign-in that lands on /explore.
  const signInHref = signInPagePath(returnTo, "https://skipwait.me");
  const notify = options.notify ?? ((message: string) => notifyOneTapFailure(message, navigate, signInHref));
  // Noise reduction (19 Dec 2026): load Google's own script first and stop here when it did not arrive, instead of
  // asking the server for a ceremony nonce and then failing. A headless or blocked browser never gets the GSI
  // script, so that ceremony request could only ever be a request that goes nowhere — and it is the kind of
  // failure that hides a real one in the same family. Same message to the visitor, one request fewer.
  await loadGoogleScript();
  const accounts = googleGlobal();
  if (!accounts) {
    notify(ONE_TAP_LOAD_FAILED);
    return;
  }
  let ceremony: { ok: boolean; status: number; data: ApiBody };
  try {
    ceremony = await postJson("/api/auth/one-tap/ceremony", {});
  } catch {
    // D-925: the background attempt never showed the person a Google prompt; a ceremony request
    // that cannot reach SkipWait before any prompt or user action fails quietly instead of
    // blaming their connection on arrival. A picked account's verify failure still notifies.
    return;
  }
  if (!ceremony.ok || typeof ceremony.data.nonce !== "string") {
    const reason = typeof ceremony.data.error === "string" && ceremony.data.error.trim() ? ceremony.data.error.trim() : ONE_TAP_UNAVAILABLE_FALLBACK;
    notify(reason);
    return;
  }
  let credentialReturned = false;
  try {
    accounts.initialize({
      client_id: clientId,
      nonce: ceremony.data.nonce,
      use_fedcm_for_prompt: true,
      // ITP browsers (Safari and iOS browsers) need the upgraded One Tap UX to show the prompt at all.
      itp_support: true,
      auto_select: false,
      cancel_on_tap_outside: true,
      callback: (response: { credential?: string }) => {
        if (!response?.credential) return;
        credentialReturned = true;
        void postJson("/api/auth/one-tap/verify", { credential: response.credential, returnTo }).then(result => {
          if (result.ok && result.data.signedIn === true) {
            trackSignupComplete("google");
            navigate(typeof result.data.redirectTo === "string" ? result.data.redirectTo : returnTo);
            return;
          }
          const continuation = result.data.code === "use_work_email_code" || result.data.code === "use_another_method"
            ? internalRedirect(result.data.redirectTo) : null;
          if (continuation) {
            navigate(continuation);
          } else {
            const message = typeof result.data.error === "string" && result.data.error.trim() ? result.data.error.trim() : ONE_TAP_FAILED_FALLBACK;
            notify(message);
          }
        }).catch(() => notify(ONE_TAP_NETWORK_FAILED));
      },
    });
    accounts.prompt(notification => {
      // Issue #2890 and D-510: only an explicit close (never an auto-skip or a returned credential)
      // starts the 14-day quiet period.
      if (credentialReturned) return;
      const pickedAccount = notification?.isDismissedMoment?.() && notification.getDismissedReason?.() === "credential_returned";
      if (!pickedAccount && notification?.isDismissedMoment?.()) {
        storage.recordDismissal("user", now());
      }
    });
  } catch {
    // A provider that cannot initialize never blocks the page or another sign-in method, and says why.
    notify(ONE_TAP_FAILED_FALLBACK);
  }
}

export type DeviceAutoPromptRunInput = {
  authLoaded: boolean;
  signedIn: boolean;
  pathname: string;
  search: string;
  activeIntent?: DevicePromptIntent | null;
  requestInProgress: boolean;
  origin?: string;
  now?: number;
  storage?: DevicePromptStorage;
  enabled?: () => Promise<boolean>;
  passkeyHint?: () => boolean;
  passkeySupported?: () => boolean;
  /** How long a passkey device waits for an email field before choosing (issue #3148). */
  emailFieldWaitMs?: number;
  runPasskey?: (returnTo: string, storage: DevicePromptStorage, now: () => number) => Promise<PasskeyOutcome>;
  runGoogle?: (returnTo: string, storage: DevicePromptStorage, options: GoogleOneTapOptions) => Promise<void>;
  /** Whether the server can issue a One Tap nonce; defaults to the last availability answer. */
  oneTapReady?: () => boolean;
  googleClientId?: string;
  navigate?: (url: string) => void;
  notify?: (message: string) => void;
  /** ONE-TAP-narrow-phone: the viewport the prompt must fit in; defaults to the live window. */
  viewportWidth?: number;
  viewportHeight?: number;
  /** ONE-TAP-phone-tap-first: a coarse pointer, which a sideways phone has and a short desktop window does not. */
  coarsePointer?: boolean;
  /** ONE-TAP-phone-tap-first: the visitor asked to sign in (a tap on Sign in, or the sign-in page itself). */
  signInIntent?: boolean;
};

/** Pure orchestration: policy, one reservation, then one provider. Returns what it did. */
export async function maybeRunDeviceAutoPrompt(input: DeviceAutoPromptRunInput): Promise<"quiet" | "skipped" | "attempted"> {
  const storage = input.storage ?? createDevicePromptStorage();
  const now = () => input.now ?? Date.now();
  const origin = input.origin ?? (typeof window === "undefined" ? "https://skipwait.me" : window.location.origin);
  const surface: DevicePromptSurface = classifyDevicePromptSurface({
    pathname: input.pathname, search: input.search,
    activeIntent: input.activeIntent ?? null, requestInProgress: input.requestInProgress, origin,
  });
  if (!input.authLoaded || input.signedIn || surface === "quiet") return "quiet";
  const state = storage.read(now());
  if (!canAttemptDeviceAutoPrompt({ enabled: true, authLoaded: input.authLoaded, signedIn: input.signedIn, surface, state, now: now() })) return "skipped";
  const viewportWidth = input.viewportWidth ?? (typeof window === "undefined" ? ONE_TAP_MIN_VIEWPORT_WIDTH : window.innerWidth);
  const viewportHeight = input.viewportHeight ?? (typeof window === "undefined" ? 0 : window.innerHeight);
  const signInIntent = input.signInIntent === true;
  const coarsePointer = input.coarsePointer ?? hasCoarsePointer();
  const googleAllowed = oneTapPromptAllowed(viewportWidth, viewportHeight, signInIntent, coarsePointer);
  const supported = (input.passkeySupported ?? browserSupportsWebAuthn)();
  const passkeyHint = supported && (input.passkeyHint ?? hasPasskeyHint)();
  // ONE-TAP-phone-tap-first (2 Jan 2027, owner): on a phone the Google prompt waits for a Sign in tap, so a phone
  // arrival asks for nothing and spends nothing - the visit stays unused, and the tap later in the same visit can
  // still start it. The browser's own saved-passkey UI is unchanged: it cannot cover the search field.
  if (!googleAllowed && !passkeyHint) return "skipped";
  const enabled = await (input.enabled ?? availabilityEnabled)();
  if (!enabled) return "skipped";
  const reserve = () => storage.reserveAttempt({ enabled: true, authLoaded: input.authLoaded, signedIn: input.signedIn, surface, now: now() });
  const returnTo = devicePromptReturnTo(input.pathname, input.search, origin);
  const runPasskey = input.runPasskey ?? ((destination, store, clock) => attemptConditionalPasskey(destination, store, clock));
  if (surface === "referrer") {
    // D-030/D-408: only a work-email passkey may prompt on referrer surfaces, never Google,
    // and it uses the referrer-only passkey routes.
    if (!REFERRER_PASSKEY_SIGNIN_ENABLED) return "attempted";
    const runReferrer = input.runPasskey ?? ((destination, store, clock) => attemptConditionalPasskey(destination, store, clock, "referrer"));
    if (!reserve()) return "skipped";
    void runReferrer(returnTo, storage, now).catch(() => {});
    return "attempted";
  }
  if (passkeyHint && await waitForEligibleEmailField(input.emailFieldWaitMs)) {
    // The page already offers the saved passkey in its email field; a second request would race it.
    if (pageOffersPasskeyAutofill()) return "attempted";
    // Conditional UI stays open until the person picks a saved passkey; it must not block other sign-in paths.
    // A cancellation is not an explicit close of a prompt, so it never starts the 14-day quiet.
    if (!reserve()) return "skipped";
    void runPasskey(returnTo, storage, now).catch(() => {});
    return "attempted";
  }
  if (!googleAllowed) return "skipped";
  // Never ask a server that cannot issue a nonce: it would answer 503 on every signed-out page.
  if (!(input.oneTapReady ?? (() => serverOneTapReady))()) return "skipped";
  if (!reserve()) return "skipped";
  await (input.runGoogle ?? runGoogleOneTap)(returnTo, storage, {
    googleClientId: input.googleClientId, now, navigate: input.navigate, notify: input.notify,
    viewportWidth, viewportHeight, coarsePointer, signInIntent,
  });
  return "attempted";
}

/** ONE-TAP-phone-tap-first: the controls a visitor taps to ask to sign in (the landing hero's Sign in link). */
export const SIGN_IN_ENTRY_SELECTOR = 'a[href^="/sign-in"], a[href^="/signin"], [data-sign-in-entry]';

/** A page that is itself the result of asking to sign in. */
export function isSignInPath(pathname: string): boolean {
  return pathname === "/sign-in" || pathname === "/signin" || pathname.startsWith("/sign-in/");
}

/**
 * ONE-TAP-phone-tap-first: a coarse pointer is what separates a sideways phone from a short desktop window. Read the
 * same way this app already reads viewport queries (GoalSignInPage's PHONE_QUERY): matchMedia, optional, with a
 * harmless default when the platform has no matchMedia at all.
 */
export const COARSE_POINTER_QUERY = "(pointer: coarse)";

export function hasCoarsePointer(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(COARSE_POINTER_QUERY).matches : false;
}

function liveViewport(): { width: number; height: number } {
  if (typeof window === "undefined") return { width: ONE_TAP_MIN_VIEWPORT_WIDTH, height: 0 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Mounted once inside the app's auth provider; renders nothing and never covers a signed-in person. */
export function DeviceAutoPrompt({ authLoaded, signedIn }: { authLoaded: boolean; signedIn: boolean }) {
  useEffect(() => {
    if (!authLoaded || signedIn) return;
    let cancelled = false;
    const attempt = (signInIntent: boolean) => {
      if (cancelled) return;
      void maybeRunDeviceAutoPrompt({
        authLoaded, signedIn,
        pathname: window.location.pathname,
        search: window.location.search,
        activeIntent: readActiveIntent(),
        requestInProgress: requestInProgress(),
        origin: window.location.origin,
        now: Date.now(),
        signInIntent,
      });
    };
    // The role switch on /sign-in updates the live intent attribute first; give it a tick.
    const timer = window.setTimeout(() => attempt(isSignInPath(window.location.pathname)), 200);
    // ONE-TAP-phone-tap-first (2 Jan 2027, owner): on a phone the prompt waits for the visitor to tap Sign in, so
    // the tap is what arms it. The tap navigates, and the prompt is asked for once the sign-in page is the page.
    const { width, height } = liveViewport();
    const armed = isPhoneViewport(width, height);
    const onTap = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(SIGN_IN_ENTRY_SELECTOR)) return;
      window.setTimeout(() => attempt(true), 250);
    };
    if (armed) document.addEventListener("click", onTap, true);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (armed) document.removeEventListener("click", onTap, true);
    };
  }, [authLoaded, signedIn]);
  return null;
}
