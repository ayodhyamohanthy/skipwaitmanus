// FUNNEL-drawer-open: the counter that makes "signed up, opened the drawer, left" visible.
//
// The second test is the one that matters: a request with no session at all still writes a row.
// If that path were only counted for signed-in visitors, the counter would pass every check while
// measuring the wrong cohort - the same failure as consent-gated analytics, from a different side.
import { describe, expect, it, vi } from "vitest";
import {
  CLIENT_COUNTER_STEPS, FUNNEL_STEP_MAX_PER_WINDOW, FUNNEL_STEP_WINDOW_MS,
  createFunnelStepWindow, decideFunnelStep, registerFunnelStepRoutes,
} from "./funnelStepRoutes";

const NOW = Date.parse("2026-12-27T10:00:00.000Z");
const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const validBody = (step: string = CLIENT_COUNTER_STEPS[0]) => ({ step, source: "search", device: "mobile" });

describe("decideFunnelStep (FUNNEL-drawer-open)", () => {
  it("counts an anonymous drawer open, with no session and no identity in the input", () => {
    const decision = decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "203.0.113.7", body: validBody() }, createFunnelStepWindow(), NOW);
    expect(decision).toEqual({ count: true, step: "ask_drawer_opened", source: "search", device: "mobile" });
  });

  it("pins the closed client counter step set and accepts demand_saved", () => {
    expect([...CLIENT_COUNTER_STEPS]).toEqual(["ask_drawer_opened", "ask_drafted_from_search", "demand_saved"]);
    const decision = decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "203.0.113.7", body: validBody("demand_saved") }, createFunnelStepWindow(), NOW);
    expect(decision).toEqual({ count: true, step: "demand_saved", source: "search", device: "mobile" });
  });

  it("carries nothing that could identify the person who sent it", () => {
    const decision = decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "203.0.113.7", body: validBody("ask_drafted_from_search") }, createFunnelStepWindow(), NOW);
    expect(decision.count).toBe(true);
    expect(Object.keys(decision).sort()).toEqual(["count", "device", "source", "step"]);
  });

  it("rejects an unknown step, including the link-preview steps that have their own path", () => {
    for (const step of ["visit", "landing_link_valid", "ask_link_valid", "sign_in"]) {
      expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "k", body: validBody(step) }, createFunnelStepWindow(), NOW)).toEqual({ count: false });
    }
  });

  it("rejects an open body: an extra key, a missing label or a wrong type never becomes a default", () => {
    const cases: unknown[] = [
      { ...validBody(), userId: 7 },
      { step: "ask_drawer_opened", source: "search" },
      { step: "ask_drawer_opened", source: "carrier_pigeon", device: "mobile" },
      { step: "ask_drawer_opened", source: "search", device: "toaster" },
      null,
      "ask_drawer_opened",
    ];
    for (const body of cases) {
      expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "k", body }, createFunnelStepWindow(), NOW)).toEqual({ count: false });
    }
  });

  it("drops an obvious crawler or link preview before it can inflate a drawer open", () => {
    expect(decideFunnelStep({ userAgent: "facebookexternalhit/1.1", clientKey: "k", body: validBody() }, createFunnelStepWindow(), NOW)).toEqual({ count: false });
    expect(decideFunnelStep({ userAgent: "Slackbot-LinkExpanding 1.0", clientKey: "k", body: validBody() }, createFunnelStepWindow(), NOW)).toEqual({ count: false });
  });

  it("caps one client at the window limit and lets it count again in the next window", () => {
    const window = createFunnelStepWindow();
    for (let i = 0; i < FUNNEL_STEP_MAX_PER_WINDOW; i += 1) {
      expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "same", body: validBody() }, window, NOW).count).toBe(true);
    }
    expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "same", body: validBody() }, window, NOW)).toEqual({ count: false });
    expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "other", body: validBody() }, window, NOW).count).toBe(true);
    expect(decideFunnelStep({ userAgent: BROWSER_UA, clientKey: "same", body: validBody() }, window, NOW + FUNNEL_STEP_WINDOW_MS).count).toBe(true);
  });
});

describe("POST /api/funnel/step (FUNNEL-drawer-open)", () => {
  type Handler = (req: unknown, res: unknown) => Promise<void> | void;

  function mount(deps: Parameters<typeof registerFunnelStepRoutes>[1] = {}) {
    let handler: Handler | null = null;
    const app = {
      post: (path: string, ...rest: unknown[]) => {
        expect(path).toBe("/api/funnel/step");
        handler = rest[rest.length - 1] as Handler;
      },
    };
    registerFunnelStepRoutes(app as never, deps);
    if (!handler) throw new Error("route was not registered");
    return handler as Handler;
  }

  const response = () => {
    const res = { status: vi.fn(), end: vi.fn() };
    res.status.mockReturnValue(res);
    return res;
  };

  it("writes a row for a request that carries no session at all", async () => {
    const increment = vi.fn(async () => true);
    const handler = mount({ increment, now: () => NOW });
    const res = response();
    // No cookies, no Authorization header, no identity resolver anywhere: this is the
    // sign-up-then-leave path, and it must still be counted.
    await handler({ body: validBody(), get: () => BROWSER_UA, ip: "203.0.113.7", headers: {} }, res);
    expect(increment).toHaveBeenCalledWith("ask_drawer_opened", "search", "mobile", NOW);
    expect(res.status).toHaveBeenCalledWith(204);
  });

  it("writes a row for a demand_saved report and still answers 204", async () => {
    const increment = vi.fn(async () => true);
    const handler = mount({ increment, now: () => NOW });
    const res = response();
    await handler({ body: validBody("demand_saved"), get: () => BROWSER_UA, ip: "203.0.113.7" }, res);
    expect(increment).toHaveBeenCalledWith("demand_saved", "search", "mobile", NOW);
    expect(res.status).toHaveBeenCalledWith(204);
  });

  it("answers 204 without writing when the step is not a counted one", async () => {
    const increment = vi.fn(async () => true);
    const handler = mount({ increment, now: () => NOW });
    const res = response();
    await handler({ body: { step: "visit", source: "search", device: "mobile" }, get: () => BROWSER_UA, ip: "203.0.113.7" }, res);
    expect(increment).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(204);
  });

  it("still answers 204 when the counter write itself fails", async () => {
    const increment = vi.fn(async () => { throw new Error("db down"); });
    const handler = mount({ increment, now: () => NOW });
    const res = response();
    await handler({ body: validBody(), get: () => BROWSER_UA, ip: "203.0.113.7" }, res);
    expect(res.status).toHaveBeenCalledWith(204);
  });
});
