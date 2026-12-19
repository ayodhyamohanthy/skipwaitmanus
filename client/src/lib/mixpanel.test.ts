// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sdk = { init: ReturnType<typeof vi.fn>; track: ReturnType<typeof vi.fn>; opt_out_tracking: ReturnType<typeof vi.fn> };

function stubSdk(): Sdk {
  const sdk = { init: vi.fn(), track: vi.fn(), opt_out_tracking: vi.fn() };
  (window as unknown as { mixpanel?: Sdk }).mixpanel = sdk;
  return sdk;
}

async function load() {
  vi.resetModules();
  return import("./mixpanel");
}

describe("mixpanel sink (D-631)", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { mixpanel?: unknown }).mixpanel;
    document.head.querySelectorAll("script").forEach(node => node.remove());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as { mixpanel?: unknown }).mixpanel;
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
});

function sdkTrackCalls(): number {
  const sdk = (window as unknown as { mixpanel?: Sdk }).mixpanel;
  return sdk ? sdk.track.mock.calls.length : 0;
}
