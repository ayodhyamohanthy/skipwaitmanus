// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureClientError, initClientSentry, installLifecycleBreadcrumbs, isClientSentryActive, scrubClientTelemetryUrl, scrubSentryUrl } from "./sentry";

describe("lifecycle breadcrumbs (SENTRY-8X/68)", () => {
  it("records pagehide, beforeunload and the tab going hidden, and registers only once", () => {
    // Without these, a teardown is invisible in the event and every cancellation looks like a failure. This is the
    // evidence the suppression rule asks for, put where the event can carry it. Both properties live in one test on
    // purpose: the watch is module state, so a second test would depend on running after this one.
    const recorded: string[] = [];
    const ignored: string[] = [];
    installLifecycleBreadcrumbs(event => recorded.push(event));
    installLifecycleBreadcrumbs(event => ignored.push(event));
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(recorded).toEqual(["pagehide", "beforeunload", "visibilitychange:visible"]);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(recorded[recorded.length - 1]).toBe("visibilitychange:hidden");
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    expect(ignored).toEqual([]);
  });
});

describe("client Sentry wiring", () => {
  it("stays inactive without VITE_SENTRY_DSN and never throws", async () => {
    expect(await initClientSentry()).toBe(false);
    expect(isClientSentryActive()).toBe(false);
    expect(() => captureClientError(new Error("boom"))).not.toThrow();
  });

  it("redacts single-use link tokens and query strings from event URLs", () => {
    expect(scrubSentryUrl("https://skipwait.me/email-review/abc123", "https://skipwait.me")).toBe("/email-review/:token");
    expect(scrubSentryUrl("https://skipwait.me/share-card/xyz?x=1#y", "https://skipwait.me")).toBe("/share-card/:token");
    expect(scrubSentryUrl("https://skipwait.me/fast/r12-34abcdef", "https://skipwait.me")).toBe("/fast/:token");
    // D-090 BYOR: the one-time bring-your-own-referrer token must never reach Sentry.
    expect(scrubSentryUrl("https://skipwait.me/r/abc123?x=1", "https://skipwait.me")).toBe("/r/:token");
    expect(scrubSentryUrl("https://skipwait.me/premium?role=job_seeker", "https://skipwait.me")).toBe("/premium");
  });
  it("redacts the one-time invite API token and keeps the action suffix", () => {
    const token = "Q".repeat(43);
    expect(scrubSentryUrl(`https://skipwait.me/api/ask-invites/${token}`, "https://skipwait.me")).toBe("/api/ask-invites/:token");
    expect(scrubSentryUrl(`https://skipwait.me/api/ask-invites/${token}/claim?x=1`, "https://skipwait.me")).toBe("/api/ask-invites/:token/claim");
  });

  it("redacts single-use tokens in API URLs (FND-4)", () => {
    expect(scrubSentryUrl("https://skipwait.me/api/referrer-review-links/abc123/decision", "https://skipwait.me")).toBe("/api/referrer-review-links/:token/decision");
    expect(scrubSentryUrl("/api/referral-share-cards/public/xyz?x=1", "https://skipwait.me")).toBe("/api/referral-share-cards/public/:token");
    expect(scrubSentryUrl("https://skipwait.me/refer/acme/jane", "https://skipwait.me")).toBe("/refer/:token/:token");
  });

  it("breadcrumb URLs keep another site's origin but never a query, fragment or reset token", () => {
    const origin = "https://skipwait.me";
    expect(scrubClientTelemetryUrl("/reset-password?token=wos_reset_abc#x", origin)).toBe("/reset-password");
    expect(scrubClientTelemetryUrl("https://skipwait.me/email-review/abc123?y=1", origin)).toBe("/email-review/:token");
    expect(scrubClientTelemetryUrl("https://api.workos.com/user_management/users?email=a%40b.c", origin)).toBe("https://api.workos.com/user_management/users");
    expect(scrubClientTelemetryUrl("http://[bad", origin)).toBe("[redacted]");
  });
});

// D-090 re-review F2 (P1): breadcrumbs (navigation and fetch) went out with the
// raw one-time token because only event.request.url was scrubbed. Synthetic
// token, a fake DSN and an intercepted envelope hook: nothing leaves the test.
describe("client Sentry breadcrumbs never carry a one-time token", () => {
  const TOKEN = "Q".repeat(43);
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

  async function captureEnvelopes(run: () => Promise<void> | void): Promise<string> {
    vi.stubEnv("VITE_SENTRY_DSN", "https://examplekey@sentry.invalid/1");
    // The SDK only instruments a fetch that looks native, so the stub says it is.
    const stub = vi.fn(async () => new Response("{}", { status: 200 }));
    stub.toString = () => "function fetch() { [native code] }";
    vi.stubGlobal("fetch", stub);
    vi.resetModules();
    const Sentry = await import("@sentry/react");
    const fresh = await import("./sentry");
    expect(await fresh.initClientSentry()).toBe(true);
    const envelopes: string[] = [];
    Sentry.getClient()?.on("beforeEnvelope", envelope => { envelopes.push(JSON.stringify(envelope)); });
    await run();
    fresh.captureClientError(new Error("synthetic"));
    await Sentry.flush(2000);
    return envelopes.join("\n");
  }

  // One run covers both: the SDK keeps its fetch/history instrumentation on a
  // process-wide carrier, so a second init in the same file would not re-wrap.
  it("scrubs navigation and fetch breadcrumbs for /r/<token> and /api/ask-invites/<token>, and keeps ordinary ones", async () => {
    const sent = await captureEnvelopes(async () => {
      window.history.pushState({}, "", `/r/${TOKEN}`);
      await fetch(`/api/ask-invites/${TOKEN}`);
      await fetch(`/api/ask-invites/${TOKEN}/claim`, { method: "POST" });
      window.history.pushState({}, "", "/explore");
      await fetch("/api/companies");
    });
    expect(sent).toContain("synthetic");
    expect(sent).not.toContain(TOKEN);
    expect(sent).toContain("/api/companies");
  });
});

// D-090 post-fix regression round: request headers, error context and encoded
// or malformed route variants carried the token past the first scrub. Same
// synthetic token and intercepted envelope: nothing leaves the test.
describe("client Sentry event fields never carry a one-time token", () => {
  const TOKEN = "Q".repeat(43);
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

  async function captureEvent(event: Record<string, unknown>): Promise<string> {
    vi.stubEnv("VITE_SENTRY_DSN", "https://examplekey@sentry.invalid/1");
    vi.resetModules();
    const Sentry = await import("@sentry/react");
    const fresh = await import("./sentry");
    expect(await fresh.initClientSentry()).toBe(true);
    const envelopes: string[] = [];
    Sentry.getClient()?.on("beforeEnvelope", envelope => { envelopes.push(JSON.stringify(envelope)); });
    Sentry.captureEvent(event as Parameters<typeof Sentry.captureEvent>[0]);
    await Sentry.flush(2000);
    expect(envelopes.length).toBeGreaterThan(0);
    return envelopes.join("\n");
  }

  it("scrubs request headers, query, body, context, tags, message and exception text for /r/<token>", async () => {
    const sent = await captureEvent({
      message: `failed to load /api/ask-invites/${TOKEN}/claim`,
      transaction: `/r/${TOKEN}`,
      tags: { route: `/r/${TOKEN}`, healthy: "yes" },
      extra: { nested: { url: `/r/${TOKEN}` }, list: [`/api/ask-invites/${TOKEN}`], count: 2 },
      contexts: { app: { path: `/r/${TOKEN}`, plain: "/explore" } },
      request: {
        url: `https://skipwait.me/r/${TOKEN}`,
        headers: { Referer: `https://skipwait.me/r/${TOKEN}`, "x-page": `/api/ask-invites/${TOKEN}/claim` },
        query_string: `returnTo=${encodeURIComponent(`/r/${TOKEN}`)}`,
        data: { returnTo: `/r/${TOKEN}`, role: "job_seeker" },
      },
      exception: { values: [{ type: "Error", value: `Load failed /api/ask-invites/${TOKEN}` }] },
      breadcrumbs: [{ category: "navigation", data: { from: `/r/${TOKEN}`, to: "/explore" } }],
    });
    expect(sent).not.toContain(TOKEN);
    // Ordinary telemetry survives.
    expect(sent).toContain("/explore");
    expect(sent).toContain("job_seeker");
    expect(sent).toContain("healthy");
    expect(sent).toContain("count\":2");
  });

  it("scrubs encoded and malformed route variants without throwing", async () => {
    const variants = [
      `/R/${TOKEN}`,
      `/r%2F${TOKEN}`,
      `%2Fr%2F${TOKEN}`,
      `%252Fr%252F${TOKEN}`,
      `/%72%2F${TOKEN}`,
      `/api%2Fask-invites%2F${TOKEN}`,
      `/API/ASK-INVITES/${TOKEN}`,
      `/api/ask-invites/${TOKEN}%ZZ`,
      `/r/${TOKEN}%E0%A4%A`,
    ];
    const sent = await captureEvent({
      message: "encoded route variants",
      extra: { variants },
      tags: { route: variants[0] },
      request: { url: `https://skipwait.me${variants[1]}`, headers: { Referer: variants[2] } },
      breadcrumbs: [
        { category: "navigation", data: { from: variants[1], to: variants[2] } },
        { category: "fetch", data: { url: variants[5] } },
      ],
    });
    for (const variant of variants) expect(sent, variant).not.toContain(TOKEN);
    expect(sent).toContain("encoded route variants");
  });

  it("keeps ordinary URLs, tags and text untouched", async () => {
    const sent = await captureEvent({
      message: "boom",
      transaction: "/explore",
      tags: { route: "/explore", note: "100% healthy" },
      extra: { url: "/api/companies", count: 2 },
      request: { url: "https://skipwait.me/explore?tab=jobs", headers: { Referer: "https://skipwait.me/explore" } },
    });
    expect(sent).toContain("/explore");
    expect(sent).toContain("/api/companies");
    expect(sent).toContain("boom");
    expect(sent).toContain("100% healthy");
  });
});

// WEBAPP-2Y: Google Identity Services throws inside its own XHR readystatechange handler, and every frame is
// inside /gsi/client, so there is nothing for us to fix - but an error of ours that merely passes through GSI
// must still report. The filter is only as safe as these three cases.
describe("a third-party GSI error is dropped, and only when every frame is GSI", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

  async function sendEvent(event: Record<string, unknown>): Promise<string> {
    vi.stubEnv("VITE_SENTRY_DSN", "https://examplekey@sentry.invalid/1");
    vi.resetModules();
    const Sentry = await import("@sentry/react");
    const fresh = await import("./sentry");
    expect(await fresh.initClientSentry()).toBe(true);
    const envelopes: string[] = [];
    Sentry.getClient()?.on("beforeEnvelope", envelope => { envelopes.push(JSON.stringify(envelope)); });
    Sentry.captureEvent(event as Parameters<typeof Sentry.captureEvent>[0]);
    await Sentry.flush(2000);
    return envelopes.join("\n");
  }

  const frames = (...filenames: string[]) => ({ values: [{ type: "Error", value: "synthetic", stacktrace: { frames: filenames.map(filename => ({ filename })) } }] });

  it("drops an event whose every frame is the GSI script", async () => {
    const sent = await sendEvent({
      message: "gsi-readystatechange-marker",
      exception: frames("https://accounts.google.com/gsi/client", "https://accounts.google.com/gsi/client?v=1"),
    });
    expect(sent).not.toContain("gsi-readystatechange-marker");
  });

  it("reports an event with one SkipWait frame among the GSI frames", async () => {
    const sent = await sendEvent({
      message: "gsi-with-our-frame-marker",
      exception: frames("https://accounts.google.com/gsi/client", "https://skipwait.me/assets/index-abc.js"),
    });
    expect(sent).toContain("gsi-with-our-frame-marker");
  });

  it("reports an event with no frames at all, and one from another script", async () => {
    const noFrames = await sendEvent({ message: "gsi-no-frames-marker" });
    expect(noFrames).toContain("gsi-no-frames-marker");
    const other = await sendEvent({ message: "gsi-other-script-marker", exception: frames("https://example.com/gsi/other.js") });
    expect(other).toContain("gsi-other-script-marker");
  });
});
