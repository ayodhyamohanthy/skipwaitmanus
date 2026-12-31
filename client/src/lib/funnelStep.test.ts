// @vitest-environment jsdom
// ANALYTICS-journey-source-match: reportFunnelStep passes the page host (not the origin) to classifySource, so a
// same-site referrer is internal and a netflix.com / next.co referral is not mislabelled social. The POST body
// carries only the closed step, source and device labels.
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportFunnelStep } from "./funnelStep";

const setReferrer = (value: string) => Object.defineProperty(document, "referrer", { configurable: true, get: () => value });
const stubLocation = (origin: string, host: string) => vi.stubGlobal("location", { origin, host });

function stubFetch(result: Promise<unknown> = Promise.resolve({ ok: true })) {
  const calls: Array<{ url: unknown; init: RequestInit | undefined }> = [];
  const mock = vi.fn((url: unknown, init?: RequestInit) => {
    calls.push({ url, init });
    return result;
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}

const postedBody = (calls: Array<{ url: unknown; init: RequestInit | undefined }>, index = 0) =>
  JSON.parse(String(calls[index]?.init?.body ?? "")) as Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "referrer");
});

describe("reportFunnelStep journey source (ANALYTICS-journey-source-match)", () => {
  it("reports a same-site referrer as internal with the page host, not the origin", () => {
    stubLocation("https://skipwait.me", "skipwait.me");
    setReferrer("https://skipwait.me/explore");
    const { calls } = stubFetch();
    reportFunnelStep("ask_drawer_opened");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/funnel/step");
    expect(calls[0]?.init).toMatchObject({ method: "POST", keepalive: true, headers: { "content-type": "application/json" } });
    const body = postedBody(calls);
    expect(body).toEqual({ step: "ask_drawer_opened", source: "internal", device: expect.any(String) });
    expect(Object.keys(body).sort()).toEqual(["device", "source", "step"]);
  });

  it("reports a search engine referrer as search and an empty referrer as direct", () => {
    stubLocation("https://skipwait.me", "skipwait.me");
    for (const [referrer, expected] of [["https://www.google.com/search?q=engineer", "search"], ["", "direct"]] as const) {
      setReferrer(referrer);
      const { calls } = stubFetch();
      reportFunnelStep("ask_drafted_from_search");
      expect(postedBody(calls)).toMatchObject({ step: "ask_drafted_from_search", source: expected });
    }
  });

  it("reports demand_saved through the same closed client step body", () => {
    stubLocation("https://skipwait.me", "skipwait.me");
    setReferrer("");
    const { calls } = stubFetch();
    reportFunnelStep("demand_saved");
    expect(calls).toHaveLength(1);
    expect(postedBody(calls)).toEqual({ step: "demand_saved", source: "direct", device: expect.any(String) });
    expect(Object.keys(postedBody(calls)).sort()).toEqual(["device", "source", "step"]);
  });

  it("swallows a rejected report", async () => {
    stubLocation("https://skipwait.me", "skipwait.me");
    setReferrer("");
    const { mock, calls } = stubFetch(Promise.reject(new Error("offline")));
    expect(() => reportFunnelStep("ask_drawer_opened")).not.toThrow();
    await Promise.resolve();
    expect(mock).toHaveBeenCalledTimes(1);
    expect(calls[0]?.url).toBe("/api/funnel/step");
  });
});
