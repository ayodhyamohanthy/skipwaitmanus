// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sdk = { init: ReturnType<typeof vi.fn>; track: ReturnType<typeof vi.fn>; opt_out_tracking: ReturnType<typeof vi.fn>; opt_in_tracking: ReturnType<typeof vi.fn> };

function stubSdk(): Sdk {
  const sdk = { init: vi.fn(), track: vi.fn(), opt_out_tracking: vi.fn(), opt_in_tracking: vi.fn() };
  (window as unknown as { mixpanel?: Sdk }).mixpanel = sdk;
  return sdk;
}

async function load() {
  vi.resetModules();
  return import("./mixpanel");
}

describe("mixpanel sink (D-715)", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { mixpanel?: unknown }).mixpanel;
    document.head.querySelectorAll("script").forEach(node => node.remove());
    try { sessionStorage.clear(); } catch { /* jsdom */ }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { mixpanel?: unknown }).mixpanel;
    try { sessionStorage.clear(); } catch { /* jsdom */ }
    window.history.replaceState({}, "", "/");
  });

  it("does nothing at all without a project token", async () => {
    const { initMixpanel, isMixpanelActive, trackMixpanel } = await load();
    expect(initMixpanel()).toBe(false);
    expect(isMixpanelActive()).toBe(false);
    expect(document.head.querySelectorAll("script").length).toBe(0);
    trackMixpanel("landing_view", {});
    expect((window as unknown as { mixpanel?: unknown }).mixpanel).toBeUndefined();
  });

  it("loads the snippet once, and only when asked", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, MIXPANEL_SCRIPT_SRC } = await load();
    expect(document.head.querySelectorAll("script").length).toBe(0);
    initMixpanel();
    const scripts = document.head.querySelectorAll("script");
    expect(scripts.length).toBe(1);
    expect(scripts[0].getAttribute("src")).toBe(MIXPANEL_SCRIPT_SRC);
    initMixpanel();
    expect(document.head.querySelectorAll("script").length).toBe(1);
  });

  it("sets up the snippet stub the Mixpanel library expects before loading it", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel } = await load();
    initMixpanel();
    const stub = (window as unknown as { mixpanel?: unknown }).mixpanel as { __SV?: number; _i?: unknown[] } | undefined;
    expect(Array.isArray(stub), "the library expects the snippet's array stub").toBe(true);
    expect(stub?.__SV).toBeGreaterThanOrEqual(1.1);
    expect(stub?._i).toHaveLength(1);
    const [token, options, name] = stub?._i?.[0] as [string, Record<string, unknown>, string];
    expect(token).toBe("tok-123");
    expect(name).toBe("mixpanel");
    expect(options.track_pageview).toBe(false);
    expect(options.ip).toBe(false);
  });

  it("initialises with the token and no page-view, no IP, and respect for Do Not Track", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel } = await load();
    const sdk = stubSdk();
    initMixpanel();
    document.head.querySelector("script")?.dispatchEvent(new Event("load"));
    expect(sdk.init).toHaveBeenCalledTimes(1);
    const [token, options] = sdk.init.mock.calls[0] as [string, Record<string, unknown>];
    expect(token).toBe("tok-123");
    expect(options.track_pageview).toBe(false);
    expect(options.ip).toBe(false);
    expect(options.ignore_dnt).toBe(false);
    expect(options.persistence).toBe("localStorage");
  });

  it("drops events fired before consent and forwards them after", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, trackMixpanel, isMixpanelActive } = await load();
    trackMixpanel("landing_view", { experiment: "guide" });
    expect(sdkTrackCalls()).toBe(0);
    const sdk = stubSdk();
    initMixpanel();
    document.head.querySelector("script")?.dispatchEvent(new Event("load"));
    expect(isMixpanelActive()).toBe(true);
    trackMixpanel("landing_view", { experiment: "guide" });
    expect(sdk.track).toHaveBeenCalledWith("landing_view", { experiment: "guide" });
  });

  it("opts the browser out when consent is withdrawn", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, optOutMixpanel } = await load();
    const sdk = stubSdk();
    initMixpanel();
    document.head.querySelector("script")?.dispatchEvent(new Event("load"));
    optOutMixpanel();
    expect(sdk.opt_out_tracking).toHaveBeenCalledTimes(1);
  });

  it("holds an event fired after consent while the snippet loads, then sends it when ready", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, trackMixpanel } = await load();
    initMixpanel();
    const sdk = stubSdk();
    trackMixpanel("landing_view", { experiment: "guide" });
    expect(sdk.track).not.toHaveBeenCalled();
    document.head.querySelector("script")?.dispatchEvent(new Event("load"));
    expect(sdk.track).toHaveBeenCalledWith("landing_view", { experiment: "guide" });
  });

  it("stops sending after withdrawal and accepts again only when consent is granted again", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, isMixpanelActive, optOutMixpanel, trackMixpanel } = await load();
    const sdk = stubSdk();
    initMixpanel();
    trackMixpanel("landing_view", {});
    expect(sdk.track).toHaveBeenCalledTimes(1);
    optOutMixpanel();
    expect(isMixpanelActive()).toBe(false);
    trackMixpanel("landing_view", {});
    expect(sdk.track).toHaveBeenCalledTimes(1);
    initMixpanel();
    expect(sdk.opt_in_tracking).toHaveBeenCalledTimes(1);
    trackMixpanel("landing_view", {});
    expect(sdk.track).toHaveBeenCalledTimes(2);
  });

  it("never flushes a held event when consent is withdrawn while the snippet loads", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel, optOutMixpanel, trackMixpanel } = await load();
    initMixpanel();
    const sdk = stubSdk();
    trackMixpanel("landing_view", {});
    optOutMixpanel();
    document.head.querySelector("script")?.dispatchEvent(new Event("load"));
    trackMixpanel("landing_view", {});
    expect(sdk.track).not.toHaveBeenCalled();
    expect(sdk.opt_out_tracking).toHaveBeenCalled();
  });

  it("drops a crawler's journey event even after consent", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    vi.resetModules();
    const { initMixpanel } = await import("./mixpanel");
    const { trackLandingView } = await import("./journeyEvents");
    const sdk = stubSdk();
    initMixpanel();
    const original = window.navigator.userAgent;
    Object.defineProperty(window.navigator, "userAgent", { value: "Googlebot/2.1", configurable: true });
    try {
      trackLandingView();
    } finally {
      Object.defineProperty(window.navigator, "userAgent", { value: original, configurable: true });
    }
    expect(sdk.track).not.toHaveBeenCalled();
    trackLandingView();
    expect(sdk.track).toHaveBeenCalledTimes(1);
  });

  it("pins the closed signup_complete method labels", async () => {
    const { SIGNUP_COMPLETE_METHODS } = await import("./journeyEvents");
    expect(SIGNUP_COMPLETE_METHODS).toEqual(["code", "link", "password", "social", "google", "passkey"]);
  });

  it("sends signup_complete with the method and the four journey dimensions", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    window.history.replaceState({}, "", "/?utm_campaign=guide&utm_source=referral");
    const { initMixpanel } = await load();
    const { trackSignupComplete } = await import("./journeyEvents");
    const sdk = stubSdk();
    initMixpanel();
    trackSignupComplete("code");
    expect(sdk.track).toHaveBeenCalledWith("signup_complete", {
      source: expect.any(String),
      device: expect.any(String),
      experiment: "guide",
      channel: "referral",
      method: "code",
    });
  });

  it("drops signup_complete before consent and for crawlers, then sends after consent", async () => {
    vi.stubEnv("VITE_MIXPANEL_TOKEN", "tok-123");
    const { initMixpanel } = await load();
    const { trackSignupComplete } = await import("./journeyEvents");
    const sdk = stubSdk();
    trackSignupComplete("link");
    expect(sdk.track).not.toHaveBeenCalled();
    initMixpanel();
    trackSignupComplete("link");
    expect(sdk.track).toHaveBeenCalledTimes(1);
    const original = window.navigator.userAgent;
    Object.defineProperty(window.navigator, "userAgent", { value: "Googlebot/2.1", configurable: true });
    try {
      trackSignupComplete("link");
    } finally {
      Object.defineProperty(window.navigator, "userAgent", { value: original, configurable: true });
    }
    expect(sdk.track).toHaveBeenCalledTimes(1);
  });
});

function sdkTrackCalls(): number {
  const sdk = (window as unknown as { mixpanel?: Sdk }).mixpanel;
  return sdk ? sdk.track.mock.calls.length : 0;
}
