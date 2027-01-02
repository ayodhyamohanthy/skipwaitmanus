// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { DEVICE_AUTO_PROMPT_QUIET_MS } from "@shared/deviceAutoPrompt";
import { createDevicePromptStorage, type DevicePromptStorageLike } from "./devicePromptStorage";
import {
  DeviceAutoPrompt,
  GOOGLE_ONE_TAP_SCRIPT_SRC, ONE_TAP_FAILED_FALLBACK, ONE_TAP_LOAD_FAILED, ONE_TAP_NETWORK_FAILED,
  devicePromptReturnTo, isRequestInProgress, isSignInPath, maybeRunDeviceAutoPrompt, pageOffersPasskeyAutofill, requestInProgress,
} from "./DeviceAutoPrompt";
import { PasskeyAutofill } from "@/components/goal/GoalPasskeySignIn";
import { toast } from "sonner";

const trackSignupComplete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/journeyEvents", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/journeyEvents")>();
  return { ...actual, trackSignupComplete };
});

const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const realLocation = window.location;

function memoryStorage(): DevicePromptStorageLike & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return { entries, getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); } };
}

/**
 * ONE-TAP-phone-tap-first (2 Jan 2027): a phone is a coarse pointer, and jsdom reports a fine one. Any test that means
 * "on a phone" calls this, rather than discovering again that matchMedia exists and answers false.
 */
function stubCoarsePointer() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function fixture() {
  const sessionStorage = memoryStorage();
  const localStorage = memoryStorage();
  const storage = createDevicePromptStorage({ sessionStorage, localStorage });
  return { sessionStorage, localStorage, storage };
}

const base = {
  authLoaded: true,
  signedIn: false,
  pathname: "/",
  search: "",
  requestInProgress: false,
  origin: "https://skipwait.me",
  now: NOW,
};

afterEach(() => {
  delete (window as unknown as { google?: unknown }).google;
  delete document.documentElement.dataset.authIntent;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  // ONE-TAP-phone-tap-first: a test that puts the page on a phone restores jsdom's own desktop window here.
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  Reflect.deleteProperty(navigator, "credentials");
  trackSignupComplete.mockClear();
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
});

function addEmailField() {
  const field = document.createElement("input");
  field.type = "email";
  field.autocomplete = "username webauthn";
  field.getClientRects = () => ([{}] as unknown as DOMRectList);
  document.body.appendChild(field);
  return field;
}

function stubAssign() {
  const assign = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, assign, origin: "https://skipwait.me", host: "skipwait.me", href: "https://skipwait.me/", pathname: "/", search: "", hash: "" },
  });
  return assign;
}

function stubPasskeyCredential() {
  const get = vi.fn(async () => ({
    type: "public-key",
    id: "credential-A",
    rawId: new ArrayBuffer(0),
    response: {
      authenticatorData: new ArrayBuffer(0),
      clientDataJSON: new ArrayBuffer(0),
      signature: new ArrayBuffer(0),
      userHandle: null,
    },
    getClientExtensionResults: () => ({}),
  }));
  Object.defineProperty(navigator, "credentials", { configurable: true, value: { get } });
  return get;
}

function stubPasskeyFetch() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/login/options")) return { ok: true, status: 200, json: async () => ({ challenge: "eA", ceremonyId: 101 }) } as Response;
    if (url.endsWith("/login/verify")) return { ok: true, status: 200, json: async () => ({ signedIn: true }) } as Response;
    throw new Error(`unexpected fetch ${url}`);
  }));
}

describe("D-510 device prompt destination", () => {
  it("returns to the page the seeker was on, or the sign-in page's safe destination", () => {
    expect(devicePromptReturnTo("/", "", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/explore/acme", "?tab=jobs", "https://skipwait.me")).toBe("/explore/acme?tab=jobs");
    expect(devicePromptReturnTo("/sign-in", "?returnTo=%2Fask%3FjobUrl%3Dx", "https://skipwait.me")).toBe("/ask?jobUrl=x");
    expect(devicePromptReturnTo("/sign-in", "?returnTo=https://evil.example", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/sign-in", "", "https://skipwait.me")).toBe("/explore");
  });
  it("never lands a seeker on pricing, premium or root; the page asked or search is kept", () => {
    expect(devicePromptReturnTo("/pricing", "?plan=mid", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/premium?quantity=7", "", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/sign-in", "?returnTo=%2Fpricing", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/sign-in", "?returnTo=%2Fpremium%3Fquantity%3D7", "https://skipwait.me")).toBe("/explore");
    expect(devicePromptReturnTo("/ask?company=acme", "", "https://skipwait.me")).toBe("/ask?company=acme");
  });
});

describe("D-510 prompt suppression source", () => {
  it("does not let the cookie notice count as a request in progress, while a real dialog still does", () => {
    const consent = document.createElement("div");
    consent.setAttribute("role", "dialog");
    consent.setAttribute("data-cookie-consent", "true");
    document.body.appendChild(consent);
    expect(requestInProgress()).toBe(false);
    const request = document.createElement("div");
    request.setAttribute("role", "dialog");
    document.body.appendChild(request);
    expect(requestInProgress()).toBe(true);
  });

  it("treats the first-visit cookie notice as no request, but any other dialog or open composer as one (issue #2890)", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div role="dialog" aria-label="Cookie notice">Cookies, honestly.</div><div role="dialog" aria-label="Cookie choices"></div>';
    expect(isRequestInProgress(root)).toBe(false);
    root.insertAdjacentHTML("beforeend", '<div role="dialog" aria-label="Request a referral"></div>');
    expect(isRequestInProgress(root)).toBe(true);
    const composer = document.createElement("div");
    composer.innerHTML = '<section data-request-composer-open="true"></section>';
    expect(isRequestInProgress(composer)).toBe(true);
    expect(isRequestInProgress(null)).toBe(false);
  });

  it("marks every cookie notice dialog as consent, never as a request dialog", () => {
    // D-510 (29 Dec 2026): count the dialogs this component RENDERS, not every line that mentions the attribute.
    // 8c989f965 added a lookup, document.querySelector('[role="dialog"][aria-modal="true"]'), so the notice can
    // step aside while a modal is open; a substring count read that selector as a fourth dialog and failed main
    // on 0a27845fd while the component was correct. A dialog is a JSX element here, so the match starts at a tag
    // and a selector inside a query does not count as one.
    const source = readFileSync("client/src/components/CookieConsent.tsx", "utf8");
    const dialogLines = source.split("\n").filter(line => /<[A-Za-z][^>]*\brole="dialog"/.test(line));
    expect(dialogLines.length).toBe(3);
    expect(dialogLines.every(line => line.includes("data-cookie-consent"))).toBe(true);
  });
});

describe("D-510 device prompt orchestration", () => {
  it("does nothing when the server switch is off, without reserving the visit", async () => {
    const { storage } = fixture();
    const runGoogle = vi.fn(async () => {});
    const result = await maybeRunDeviceAutoPrompt({ ...base, storage, enabled: async () => false, runGoogle });
    expect(result).toBe("skipped");
    expect(runGoogle).not.toHaveBeenCalled();
    expect(storage.read(NOW)).toEqual({ status: "ready", visitUsed: false, dismissedAt: null });
  });

  it("never asks for a One Tap nonce when the server says it cannot issue one", async () => {
    const { storage } = fixture();
    const runGoogle = vi.fn(async () => {});
    const result = await maybeRunDeviceAutoPrompt({ ...base, storage, enabled: async () => true, oneTapReady: () => false, runGoogle });
    expect(result).toBe("skipped");
    expect(runGoogle).not.toHaveBeenCalled();
  });

  it("shows the saved-account prompt once per visit and again on a new visit", async () => {
    const { storage, localStorage } = fixture();
    const runGoogle = vi.fn(async () => {});
    expect(await maybeRunDeviceAutoPrompt({ ...base, storage, enabled: async () => true, runGoogle })).toBe("attempted");
    expect(runGoogle).toHaveBeenCalledTimes(1);
    expect(await maybeRunDeviceAutoPrompt({ ...base, storage, enabled: async () => true, runGoogle })).toBe("skipped");
    expect(runGoogle).toHaveBeenCalledTimes(1);
    const nextVisit = createDevicePromptStorage({ sessionStorage: memoryStorage(), localStorage });
    expect(await maybeRunDeviceAutoPrompt({ ...base, storage: nextVisit, enabled: async () => true, runGoogle })).toBe("attempted");
    expect(runGoogle).toHaveBeenCalledTimes(2);
  });

  it("stays quiet while signed in, mid-request, or on a quiet handoff page", async () => {
    const { storage } = fixture();
    const enabled = vi.fn(async () => true);
    const runGoogle = vi.fn(async () => {});
    expect(await maybeRunDeviceAutoPrompt({ ...base, signedIn: true, storage, enabled, runGoogle })).toBe("quiet");
    expect(await maybeRunDeviceAutoPrompt({ ...base, requestInProgress: true, storage, enabled, runGoogle })).toBe("quiet");
    expect(await maybeRunDeviceAutoPrompt({ ...base, pathname: "/ask", storage, enabled, runGoogle })).toBe("quiet");
    expect(await maybeRunDeviceAutoPrompt({ ...base, authLoaded: false, storage, enabled, runGoogle })).toBe("quiet");
    expect(enabled).not.toHaveBeenCalled();
    expect(runGoogle).not.toHaveBeenCalled();
  });

  it("keeps quiet for 14 days after a dismissal and allows the exact boundary", async () => {
    const sessionStorage = memoryStorage();
    const localStorage = memoryStorage();
    const storage = createDevicePromptStorage({ sessionStorage, localStorage });
    expect(storage.reserveAttempt({ enabled: true, authLoaded: true, signedIn: false, surface: "seeker", now: NOW })).toBe(true);
    expect(storage.recordDismissal("user", NOW)).toBe(true);
    const enabled = vi.fn(async () => true);
    const runGoogle = vi.fn(async () => {});
    expect(await maybeRunDeviceAutoPrompt({ ...base, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS - 1, storage, enabled, runGoogle })).toBe("skipped");
    expect(enabled).not.toHaveBeenCalled();
    expect(await maybeRunDeviceAutoPrompt({ ...base, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS, storage, enabled, runGoogle })).toBe("skipped");
    const nextVisit = createDevicePromptStorage({ sessionStorage: memoryStorage(), localStorage });
    expect(await maybeRunDeviceAutoPrompt({ ...base, now: NOW + DEVICE_AUTO_PROMPT_QUIET_MS, storage: nextVisit, enabled, runGoogle })).toBe("attempted");
    expect(runGoogle).toHaveBeenCalledTimes(1);
  });

  it("never runs Google One Tap on a referrer route or a live referrer role; the referrer passkey runner is used once", async () => {
    for (const input of [
      { pathname: "/refer", search: "" },
      { pathname: "/referrer-home", search: "" },
      { pathname: "/drives/new", search: "" },
      { pathname: "/verified-history", search: "" },
      { pathname: "/sign-in", search: "?intent=referrer" },
      { pathname: "/sign-in", search: "", activeIntent: "referrer" as const },
    ]) {
      const { storage } = fixture();
      const runGoogle = vi.fn(async () => {});
      const runPasskey = vi.fn(async () => "signed-in" as const);
      const result = await maybeRunDeviceAutoPrompt({ ...base, ...input, storage, enabled: async () => true, passkeyHint: () => true, passkeySupported: () => true, runPasskey, runGoogle });
      expect(result).toBe("attempted");
      expect(runGoogle).not.toHaveBeenCalled();
      expect(runPasskey).toHaveBeenCalledTimes(1);
      expect(runPasskey).toHaveBeenCalledWith(expect.any(String), storage, expect.any(Function));
    }
  });

  it("offers the device passkey sheet on arrival when this device has a passkey and an eligible email field", async () => {
    addEmailField();
    const { storage } = fixture();
    const runPasskey = vi.fn(async () => "signed-in" as const);
    const runGoogle = vi.fn(async () => {});
    const result = await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", search: "?returnTo=%2Fexplore%2Facme",
      storage, enabled: async () => true, passkeyHint: () => true, passkeySupported: () => true, runPasskey, runGoogle,
    });
    expect(result).toBe("attempted");
    expect(runPasskey).toHaveBeenCalledWith("/explore/acme", storage, expect.any(Function));
    expect(runGoogle).not.toHaveBeenCalled();
  });

  it("waits for a sign-in email field that renders just after the prompt starts, and never starts Google (issue #3148)", async () => {
    const { storage } = fixture();
    const runPasskey = vi.fn(async () => "signed-in" as const);
    const runGoogle = vi.fn(async () => {});
    const pending = maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", search: "?intent=seeker",
      storage, enabled: async () => true, passkeyHint: () => true, passkeySupported: () => true, runPasskey, runGoogle,
    });
    window.setTimeout(addEmailField, 120);
    expect(await pending).toBe("attempted");
    expect(runPasskey).toHaveBeenCalledTimes(1);
    expect(runGoogle).not.toHaveBeenCalled();
  });

  it("leaves a sign-in form that runs its own passkey autofill alone: no second passkey request, no Google (issue #3148)", async () => {
    const { storage } = fixture();
    const runPasskey = vi.fn(async () => "signed-in" as const);
    const runGoogle = vi.fn(async () => {});
    const view = render(<form><PasskeyAutofill returnTo="/explore" /></form>);
    view.container.querySelector("form")?.appendChild(addEmailField());
    expect(pageOffersPasskeyAutofill()).toBe(true);
    const result = await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", search: "?intent=seeker",
      storage, enabled: async () => true, oneTapReady: () => true,
      passkeyHint: () => true, passkeySupported: () => true, runPasskey, runGoogle,
    });
    expect(result).toBe("attempted");
    expect(runPasskey).not.toHaveBeenCalled();
    expect(runGoogle).not.toHaveBeenCalled();
    view.unmount();
    expect(pageOffersPasskeyAutofill()).toBe(false);
  });

  it("still offers Google One Tap to a passkey device when no email field appears within the wait", async () => {
    const { storage } = fixture();
    const runPasskey = vi.fn(async () => "signed-in" as const);
    const runGoogle = vi.fn(async () => {});
    const result = await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, oneTapReady: () => true,
      passkeyHint: () => true, passkeySupported: () => true, emailFieldWaitMs: 100, runPasskey, runGoogle,
    });
    expect(result).toBe("attempted");
    expect(runGoogle).toHaveBeenCalledTimes(1);
    expect(runPasskey).not.toHaveBeenCalled();
  });

  it("does not start the 14-day quiet when conditional passkey is cancelled", async () => {
    addEmailField();
    const { storage, localStorage } = fixture();
    const runPasskey = vi.fn(async () => "cancelled" as const);
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, passkeyHint: () => true, passkeySupported: () => true,
      runPasskey, runGoogle: async () => {},
    });
    await vi.waitFor(() => expect(runPasskey).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
  });

  it("fires signup_complete passkey once when the seeker conditional passkey verifies", async () => {
    addEmailField();
    const { storage } = fixture();
    const assign = stubAssign();
    stubPasskeyCredential();
    stubPasskeyFetch();
    const result = await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", search: "?returnTo=%2Fexplore", storage,
      enabled: async () => true, passkeyHint: () => true, passkeySupported: () => true, emailFieldWaitMs: 0,
    });
    expect(result).toBe("attempted");
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("/explore"));
    expect(trackSignupComplete).toHaveBeenCalledExactlyOnceWith("passkey");
  });

  it("never fires signup_complete on the referrer conditional passkey surface", async () => {
    addEmailField();
    const { storage } = fixture();
    const assign = stubAssign();
    stubPasskeyCredential();
    stubPasskeyFetch();
    const result = await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/refer", search: "", storage, enabled: async () => true,
    });
    expect(result).toBe("attempted");
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });

  it("never asks Google for a prompt on a narrow phone, where the prompt would cover the hero input", async () => {
    // ONE-TAP-narrow-phone (23 Dec 2026): on production 64f62f284 the One Tap iframe covered the hero input and
    // the create-account link at 320 and 360. A prompt that cannot sit is not requested, and no ceremony is spent.
    const initialize = vi.fn();
    const prompt = vi.fn();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt } } };
    const fetchMock = vi.fn(async () => { throw new Error("no network call expected on a narrow phone"); });
    vi.stubGlobal("fetch", fetchMock);
    for (const width of [320, 360]) {
      const attempt = fixture();
      const result = await maybeRunDeviceAutoPrompt({
        ...base, storage: attempt.storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
        passkeyHint: () => false, passkeySupported: () => false, viewportWidth: width,
      });
      expect(result).toBe("skipped");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(initialize).not.toHaveBeenCalled();
      expect(prompt).not.toHaveBeenCalled();
    }
  });

  it("asks Google for the prompt on a desktop width, where it sits clear of the input and the link", async () => {
    for (const width of [641, 1280]) {
      const { storage } = fixture();
      const initialize = vi.fn();
      const prompt = vi.fn();
      (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt } } };
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === "/api/auth/one-tap/ceremony") return { ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) } as Response;
        throw new Error(`unexpected fetch ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      const result = await maybeRunDeviceAutoPrompt({
        ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
        passkeyHint: () => false, passkeySupported: () => false, viewportWidth: width, viewportHeight: 800,
      });
      expect(result).toBe("attempted");
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/one-tap/ceremony", expect.objectContaining({ method: "POST" }));
      expect(initialize).toHaveBeenCalledTimes(1);
      expect(prompt).toHaveBeenCalledTimes(1);
    }
  });

  it("ONE-TAP-phone-tap-first: a phone arrival asks for no prompt and spends no visit, so the Sign in tap still starts it", async () => {
    // 2 Jan 2027, owner: on a phone the prompt waits until the visitor taps Sign in, so the hero search field is
    // never covered. 390 is a phone width and used to prompt; desktop (641 and wider) keeps the automatic prompt.
    const { sessionStorage, storage } = fixture();
    const initialize = vi.fn();
    const prompt = vi.fn();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt } } };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/auth/one-tap/ceremony") return { ok: true, status: 200, json: async () => ({ nonce: "nonce-tap" }) } as Response;
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const arrival = await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      passkeyHint: () => false, passkeySupported: () => false, viewportWidth: 390, viewportHeight: 844, coarsePointer: true,
    });
    expect(arrival).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(initialize).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("skipwait-device-prompt-visit-v1")).toBeNull();
    // The tap on Sign in lands on the sign-in page in the same visit; the prompt starts there.
    const tapped = await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      passkeyHint: () => false, passkeySupported: () => false, viewportWidth: 390, viewportHeight: 844, coarsePointer: true, signInIntent: true,
    });
    expect(tapped).toBe("attempted");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/one-tap/ceremony", expect.objectContaining({ method: "POST" }));
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("ONE-TAP-phone-tap-first: a phone is a phone in landscape too, and the narrow-phone floor still holds after the tap", async () => {
    const { storage } = fixture();
    const fetchMock = vi.fn(async () => { throw new Error("no network call expected"); });
    vi.stubGlobal("fetch", fetchMock);
    // A phone turned sideways is wide but short; the 240px prompt would cover the field just the same.
    expect(await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, passkeyHint: () => false, passkeySupported: () => false,
      viewportWidth: 844, viewportHeight: 390, coarsePointer: true,
    })).toBe("skipped");
    // 320 and 360 stay without a prompt even once the visitor asked to sign in (ONE-TAP-narrow-phone).
    expect(await maybeRunDeviceAutoPrompt({
      ...base, pathname: "/sign-in", storage, enabled: async () => true, passkeyHint: () => false, passkeySupported: () => false,
      viewportWidth: 320, viewportHeight: 780, coarsePointer: true, signInIntent: true,
    })).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ONE-TAP-phone-tap-first: the mounted prompt starts on the Sign in tap, not on arrival", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    stubCoarsePointer();
    const initialize = vi.fn();
    const prompt = vi.fn();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt } } };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/auth/device-auto-prompt/availability") return { ok: true, status: 200, json: async () => ({ enabled: true, oneTap: true }) } as Response;
      if (url === "/api/auth/one-tap/ceremony") return { ok: true, status: 200, json: async () => ({ nonce: "nonce-tap" }) } as Response;
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    // The component path reads the client ID from the bundle, so the test supplies it the same way a deploy does.
    vi.stubEnv("VITE_GOOGLE_ONE_TAP_CLIENT_ID", "test-client.apps.googleusercontent.com");
    render(<DeviceAutoPrompt authLoaded signedIn={false} />);
    // Arrival: nothing is asked of Google while the phone visitor is looking at the search field.
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(initialize).not.toHaveBeenCalled();
    // The tap: the hero's Sign in link is a real anchor to /sign-in, so the tap navigates and the app mounts there.
    // Simulating it that way matters. This test used to dispatch the click and wait for prompt, and it passed for
    // months because the ARRIVAL attempt was calling prompt, not the tap - the assertion named the tap and measured
    // the bug. With the arrival correctly silent, the click alone calls nothing (jsdom does not navigate), so the
    // navigation is made explicit: pushState to /sign-in and render again, which is what a real tap causes.
    window.history.pushState({}, "", "/sign-in");
    render(<DeviceAutoPrompt authLoaded signedIn={false} />);
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/one-tap/ceremony", expect.objectContaining({ method: "POST" }));
  });

  it("initializes Google One Tap with the nonce, verifies the credential and navigates", async () => {
    const { storage } = fixture();
    const initialize = vi.fn();
    const prompt = vi.fn();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt } } };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/auth/one-tap/ceremony") return { ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) } as Response;
      if (url === "/api/auth/one-tap/verify") {
        const body = JSON.parse(String(init?.body)) as { credential: string; returnTo: string };
        return body.credential === "google-jwt"
          ? { ok: true, status: 200, json: async () => ({ signedIn: true, redirectTo: "/explore" }) } as Response
          : { ok: false, status: 400, json: async () => ({ error: "bad" }) } as Response;
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const navigate = vi.fn();
    const result = await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com", navigate,
      passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(result).toBe("attempted");
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({
      client_id: "test-client.apps.googleusercontent.com",
      nonce: "nonce-1",
      use_fedcm_for_prompt: true,
      itp_support: true,
      auto_select: false,
    }));
    const config = initialize.mock.calls[0]?.[0] as { callback: (response: { credential?: string }) => void };
    config.callback({ credential: "google-jwt" });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith("/explore"));
    expect(trackSignupComplete).toHaveBeenCalledExactlyOnceWith("google");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/one-tap/verify", expect.objectContaining({ method: "POST" }));
    expect(GOOGLE_ONE_TAP_SCRIPT_SRC).toBe("https://accounts.google.com/gsi/client");
  });

  // Issue #2850: a refused or failed verify must be shown, never swallowed.
  async function oneTapVerifyWith(verify: () => Promise<Response>) {
    const { storage } = fixture();
    const initialize = vi.fn();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt: vi.fn() } } };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/auth/one-tap/ceremony") return { ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) } as Response;
      if (url === "/api/auth/one-tap/verify") return verify();
      throw new Error(`unexpected fetch ${url}`);
    }));
    const navigate = vi.fn();
    const notify = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com", navigate, notify,
      oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    const config = initialize.mock.calls[0]?.[0] as { callback: (response: { credential?: string }) => void };
    config.callback({ credential: "google-jwt" });
    return { navigate, notify };
  }

  it("shows the server's reason when Google One Tap sign-in is refused", async () => {
    const { navigate, notify } = await oneTapVerifyWith(async () => ({ ok: false, status: 409, json: async () => ({ error: "Use Continue with Google or another sign-in method.", code: "use_another_method" }) }) as Response);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("Use Continue with Google or another sign-in method."));
    expect(navigate).not.toHaveBeenCalled();
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });

  it("continues to Google sign-in with the existing account's email prefilled", async () => {
    const target = "/api/auth/workos/sign-in?provider=google&login_hint=seeker%40gmail.com&returnTo=%2F";
    const { navigate, notify } = await oneTapVerifyWith(async () => ({ ok: false, status: 409, json: async () => ({ error: "Continue with Google to sign in to your existing account.", code: "use_another_method", redirectTo: target }) }) as Response);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(target));
    expect(notify).not.toHaveBeenCalled();
    expect(trackSignupComplete).not.toHaveBeenCalled();
  });

  it("asks for no ceremony nonce when Google's own script did not load", async () => {
    // Noise reduction (19 Dec 2026): a headless or blocked browser never gets the GSI script, so the ceremony
    // request could only go nowhere. The visitor still hears the load-failed message, and no request is made.
    const { storage } = fixture();
    const notify = vi.fn();
    const navigate = vi.fn();
    const fetchMock = vi.fn(async () => { throw new Error("unexpected fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    const script = document.createElement("script");
    script.src = GOOGLE_ONE_TAP_SCRIPT_SRC;
    document.head.appendChild(script);
    const run = maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com", navigate, notify,
    });
    await Promise.resolve();
    script.dispatchEvent(new Event("error"));
    await run;
    expect(notify).toHaveBeenCalledWith(ONE_TAP_LOAD_FAILED);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the One Tap ceremony cannot start", async () => {
    const { storage } = fixture();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: vi.fn(), prompt: vi.fn() } } };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: "Google sign-in is not available right now." }) }) as Response));
    const notify = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), notify, oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(notify).toHaveBeenCalledWith("Google sign-in is not available right now.");
  });

  it("fails quietly when the background One Tap ceremony request cannot reach SkipWait before any prompt", async () => {
    const { storage } = fixture();
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: vi.fn(), prompt: vi.fn() } } };
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const notify = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), notify, oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it("still notifies when a picked account's One Tap verify request cannot reach SkipWait", async () => {
    const { notify } = await oneTapVerifyWith(async () => { throw new TypeError("Failed to fetch"); });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(ONE_TAP_NETWORK_FAILED));
  });

  it("shows why when the Google One Tap script cannot load", async () => {
    const { storage } = fixture();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) }) as Response));
    vi.spyOn(document.head, "appendChild").mockImplementation(node => {
      const script = node as HTMLScriptElement;
      queueMicrotask(() => script.dispatchEvent(new Event("error")));
      return node;
    });
    const notify = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), notify, oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(notify).toHaveBeenCalledWith(ONE_TAP_LOAD_FAILED);
  });

  it("shows why when Google One Tap cannot initialize", async () => {
    const { storage } = fixture();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) }) as Response));
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: () => { throw new Error("blocked"); }, prompt: vi.fn() } } };
    const notify = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), notify, oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(notify).toHaveBeenCalledWith(ONE_TAP_FAILED_FALLBACK);
  });

  it("shows a plain message when the One Tap verify request cannot reach SkipWait", async () => {
    const { notify } = await oneTapVerifyWith(async () => { throw new TypeError("Failed to fetch"); });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(ONE_TAP_NETWORK_FAILED));
  });

  // Issue #2890: picking an account is a "dismissed" moment with reason credential_returned; it must not start the quiet period.
  it("never starts the quiet period when the person picks an account", async () => {
    const { storage, localStorage } = fixture();
    const initialize = vi.fn();
    let listener: ((moment: { isDismissedMoment?: () => boolean; isSkippedMoment?: () => boolean; getDismissedReason?: () => string }) => void) | undefined;
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt: (given?: typeof listener) => { listener = given; } } } };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) }) as Response));
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    listener?.({ isDismissedMoment: () => true, getDismissedReason: () => "credential_returned" });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
    listener?.({ isDismissedMoment: () => true, getDismissedReason: () => "cancel_called" });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBe(String(NOW));
  });

  it("records a Google One Tap dismissal only on an explicit user close", async () => {
    const { storage, localStorage } = fixture();
    const initialize = vi.fn();
    type Moment = { isDismissedMoment?: () => boolean; isSkippedMoment?: () => boolean; getDismissedReason?: () => string };
    let listener: ((moment: Moment) => void) | undefined;
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, prompt: (given?: typeof listener) => { listener = given; } } } };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ nonce: "nonce-1" }) }) as Response));
    await maybeRunDeviceAutoPrompt({
      ...base, storage, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate: vi.fn(), passkeyHint: () => false, passkeySupported: () => false,
    });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
    listener?.({ isDismissedMoment: () => false, isSkippedMoment: () => false });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
    listener?.({ isSkippedMoment: () => true });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
    listener?.({ isDismissedMoment: () => true, getDismissedReason: () => "credential_returned" });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBeNull();
    listener?.({ isDismissedMoment: () => true, getDismissedReason: () => "cancel_called" });
    expect(localStorage.getItem("skipwait-device-prompt-dismissed-v1")).toBe(String(NOW));
  });
});

// D-1451 (AUTH-device-prompt-fallback-return): the default failure toast's "Other ways to sign in"
// keeps the seeker's validated destination through sign-in.
describe("One Tap failure toast keeps the destination (D-1451)", () => {
  async function failureToastAction(pathname: string, search: string) {
    const { storage } = fixture();
    // Noise reduction (19 Dec 2026): the flow now loads Google's own script before it asks for a ceremony nonce, so a
    // browser without the script never reaches the server at all. These three tests are about the SERVER-unavailable
    // message and the destination kept with it, so the script has to be present for them to get there. The no-script
    // path has its own test above ("asks for no ceremony nonce when Google's own script did not load"). No assertion
    // here changes.
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: vi.fn(), prompt: vi.fn() } } };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: "Google sign-in is not available right now." }) }) as Response));
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "toast-id" as never);
    const navigate = vi.fn();
    await maybeRunDeviceAutoPrompt({
      ...base, storage, pathname, search, enabled: async () => true, googleClientId: "test-client.apps.googleusercontent.com",
      navigate, oneTapReady: () => true, passkeyHint: () => false, passkeySupported: () => false,
    });
    const call = toastError.mock.calls.at(-1);
    const action = call?.[1] as { action?: { label?: string; onClick?: () => void } } | undefined;
    expect(action?.action?.label).toBe("Other ways to sign in");
    action?.action?.onClick?.();
    return { navigate, message: call?.[0] };
  }

  it("navigates to /sign-in with an /explore company page kept", async () => {
    const { navigate, message } = await failureToastAction("/explore/acme", "?tab=jobs");
    expect(message).toBe("Google sign-in is not available right now.");
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/sign-in?returnTo=%2Fexplore%2Facme%3Ftab%3Djobs");
  });

  it("navigates to /sign-in with the /explore search kept", async () => {
    const { navigate } = await failureToastAction("/explore", "?q=stripe");
    expect(navigate).toHaveBeenCalledWith("/sign-in?returnTo=%2Fexplore%3Fq%3Dstripe");
  });

  it("keeps the safe /explore default on the home page", async () => {
    const { navigate } = await failureToastAction("/", "");
    expect(navigate).toHaveBeenCalledWith("/sign-in?returnTo=%2Fexplore");
  });
});
