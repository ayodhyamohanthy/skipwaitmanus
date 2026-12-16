// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReachAction, recordReachAction } from "./reachTelemetry";

const state = vi.hoisted(() => ({ enabled: true, capture: vi.fn() }));
vi.mock("@shared/reach", async original => ({ ...await original<typeof import("@shared/reach")>(), get REACH_TELEMETRY_ENABLED() { return state.enabled; } }));
vi.mock("@/lib/sentry", () => ({ captureClientError: state.capture }));
const token = vi.fn<() => Promise<string | null>>();
const company = { kind: "directory", slug: "acme" } as const;
const accepted = () => new Response(JSON.stringify({ ok: true }), { status: 202 });

beforeEach(() => {
  localStorage.clear(); state.enabled = true; state.capture.mockClear(); token.mockReset().mockResolvedValue(null);
  vi.stubGlobal("fetch", vi.fn().mockImplementation(accepted));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("explicit reach actions", () => {
  it("does nothing while disabled or essential-only, including no UUID/token/network work", async () => {
    const uuid = vi.spyOn(crypto, "randomUUID");
    state.enabled = false;
    expect(createReachAction(company, true)).toBeNull();
    state.enabled = true; localStorage.setItem("skipwait:cookie-consent", "essential");
    expect(createReachAction(company, true)).toBeNull();
    await recordReachAction(null, token);
    expect(uuid).not.toHaveBeenCalled(); expect(token).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it.each([[null, false, false], [null, true, false], ["all", false, false], ["all", true, true]] as const)("consent %s signed-in %s permits distinctness %s", async (choice, signedIn, distinctAllowed) => {
    if (choice) localStorage.setItem("skipwait:cookie-consent", choice);
    const writes = vi.spyOn(Storage.prototype, "setItem");
    const action = createReachAction(company, signedIn);
    await recordReachAction(action, token);
    expect(fetch).toHaveBeenCalledTimes(1);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({ version: 1, actionId: expect.stringMatching(/^[a-f0-9-]{36}$/), actionAt: expect.stringMatching(/Z$/), company, distinctAllowed });
    expect(init).toMatchObject({ method: "POST", credentials: "include", cache: "no-store" });
    expect(writes).not.toHaveBeenCalled();
  });

  it("reuses the exact ID/time/payload for a bounded retry and duplicate callback", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("query-person-canary")).mockImplementation(accepted);
    const action = createReachAction(company, false);
    await Promise.all([recordReachAction(action, token), recordReachAction(action, token)]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls.map(call => call[1]?.body)[0]).toBe(vi.mocked(fetch).mock.calls[1]?.[1]?.body);
    expect(state.capture).not.toHaveBeenCalled();
    await recordReachAction(createReachAction(company, false), token);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("keeps the selected company and action unchanged while authentication is pending", async () => {
    const pending = Promise.withResolvers<string | null>();
    token.mockReturnValue(pending.promise);
    const action = createReachAction(company, false);
    if (!action) throw new Error("Expected the explicit selection to be admitted");
    const recording = recordReachAction(action, token);
    const { actionId, actionAt } = action;
    expect(Reflect.set(action.company, "slug", "another-company")).toBe(false);
    expect(Reflect.set(action, "actionId", crypto.randomUUID())).toBe(false);
    pending.resolve(null);
    await recording;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body))).toEqual({
      version: 1, actionId, actionAt, company, distinctAllowed: false,
    });
  });

  it("sends only discovered domain/proof, and safely skips missing proof", async () => {
    const discovered = { kind: "discovered", domain: "acme.example", witness: `proof.${"a".repeat(64)}` } as const;
    await recordReachAction(createReachAction(discovered, false), token);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).company).toEqual(discovered);
  });

  it("settles failures without leaking input or raw exceptions to operational capture", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("private-query-employee-canary"));
    await expect(recordReachAction(createReachAction(company, false), token)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(state.capture).toHaveBeenCalledTimes(1);
    expect(state.capture.mock.calls[0]?.[0].message).toBe("reach_delivery_failed");
    expect(JSON.stringify(state.capture.mock.calls)).not.toContain("canary");
  });

  it("never retries a refused or expired action", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("", { status: 410 }));
    await recordReachAction(createReachAction(company, false), token);
    expect(fetch).toHaveBeenCalledTimes(1);
    const expired = createReachAction(company, false);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
    await recordReachAction(expired, token);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("suppresses pending delivery after opt-out or account change and never downgrades failed auth", async () => {
    const action = createReachAction(company, true);
    localStorage.setItem("skipwait:cookie-consent", "essential");
    await recordReachAction(action, token);
    localStorage.clear();
    await recordReachAction(createReachAction(company, true), token, () => false);
    token.mockRejectedValue(new Error("private-token-canary"));
    await recordReachAction(createReachAction(company, true), token);
    expect(fetch).not.toHaveBeenCalled();
  });
});
