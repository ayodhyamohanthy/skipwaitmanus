// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the client edge parses every shared contract, maps closed refusals to plain
// words, strips linking fragments before they can spread and keeps pending Google links per signed-in user.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContinuityApiError, cancelContinuityIntent, captureSettingsContinuityFragment, clearPendingContinuityGoogle,
  confirmPersonalPasswordLink, continuityFailureCopy, fetchContinuityState, parseContinuityFragment,
  readPendingContinuityGoogle, recoverContinuityOperation, resetSettingsContinuityFragmentForTests,
  savePendingContinuityGoogle, startPersonalGoogleLink, startPersonalPasswordLink, takeContinuityFragment,
} from "./referrerContinuityApi";
import { REFERRER_CONTINUITY_PATHS } from "@shared/referrerContinuity";
import { notePageTeardown, resetPageTeardownForTest } from "@/lib/cancelledRequest";

const STATE = {
  version: 1, personalLogin: "absent", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 3, canChangeEmployment: false,
  history: { acceptedCount: 4, referredCount: 2 },
};
const OPERATION = {
  version: 1, operationId: "11111111-1111-4111-8111-111111111111", intentId: "22222222-2222-4222-8222-222222222222",
  expiresAt: "2026-12-18T10:10:00.000Z", state: "expired",
};
const reply = (payload: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => payload }) as unknown as Response;
const token = async () => "test-token";

const T0 = 1_700_000_000_000;

beforeEach(() => { sessionStorage.clear(); window.history.replaceState(null, "", "/settings"); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); resetPageTeardownForTest(); resetSettingsContinuityFragmentForTests(); });

describe("continuity API edge", () => {
  it("reads the private state with the session bearer and parses it strictly", async () => {
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchContinuityState(token)).resolves.toEqual(STATE);
    expect(fetchMock).toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.state, expect.objectContaining({ credentials: "include", cache: "no-store", headers: { Authorization: "Bearer test-token" } }));
  });

  it("treats a malformed or unknown payload as an error, never a zero history", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ ...STATE, history: { acceptedCount: 1, referredCount: 5 } })));
    await expect(fetchContinuityState(token)).rejects.toMatchObject({ code: "invalid_response" });
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "html gateway" })));
    await expect(fetchContinuityState(token)).rejects.toBeInstanceOf(ContinuityApiError);
  });

  it("maps refusals to plain words without exposing another account or email", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ version: 1, code: "alias_conflict", retryAfterSeconds: null }, 409)));
    const error = await fetchContinuityState(token).catch(reason => reason as ContinuityApiError);
    expect(error).toBeInstanceOf(ContinuityApiError);
    expect(error.code).toBe("alias_conflict");
    expect(error.message).toBe(continuityFailureCopy("alias_conflict"));
    expect(error.message).not.toMatch(/@/);
    vi.stubGlobal("fetch", vi.fn(async () => reply({ version: 1, code: "rate_limited", retryAfterSeconds: 125 }, 429)));
    await expect(fetchContinuityState(token)).rejects.toMatchObject({ code: "rate_limited", retryAfterSeconds: 125 });
    expect(continuityFailureCopy("rate_limited", 125)).toContain("3 minutes");
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "Sign in to continue" }, 401)));
    await expect(fetchContinuityState(token)).rejects.toMatchObject({ code: "signed_out" });
  });

  it("surfaces a dropped connection as the network refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchContinuityState(token)).rejects.toMatchObject({ code: "network" });
  });

  it("rethrows a fetch the browser cancelled at teardown instead of calling it a network failure", async () => {
    // TEARDOWN-not-network (2 Jan 2027): React Query's controller is not aborted when a tab closes, so the browser
    // kills the request and it arrives as a TypeError. That is not a dropped connection and must not be reported as
    // one - the query client's own classifier (lib/cancelledRequest) decides. The test above is the control: the same
    // TypeError, outside a teardown turn, still becomes the network refusal.
    // The window is a wall clock, so the test pins one. The three steps are the real shape: the request starts, the
    // teardown is noted, and the browser delivers the rejection 60ms later. On the real clock those three steps can
    // straddle the 3s window on a loaded shard box, and the test then measures the shard's queueing rather than the
    // classifier. The fetch mock is where the 60ms passes, because the request's start time is taken before it runs.
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    resetPageTeardownForTest();
    notePageTeardown();
    vi.stubGlobal("fetch", vi.fn(async () => { vi.advanceTimersByTime(60); throw new TypeError("Failed to fetch"); }));
    await expect(fetchContinuityState(token)).rejects.toBeInstanceOf(TypeError);
    resetPageTeardownForTest();
  });

  it("starts password and Google links on their own routes with strict bodies", async () => {
    const fetchMock = vi.fn(async () => reply({ response: OPERATION, authorizationUrl: "https://auth.example/google" }));
    vi.stubGlobal("fetch", fetchMock);
    await startPersonalPasswordLink(token, { operationId: OPERATION.operationId, method: "password", email: "asha@example.com" });
    expect(fetchMock).toHaveBeenLastCalledWith(REFERRER_CONTINUITY_PATHS.personalPasswordStart, expect.objectContaining({ method: "POST", body: JSON.stringify({ operationId: OPERATION.operationId, method: "password", email: "asha@example.com" }) }));
    await startPersonalGoogleLink(token, { operationId: OPERATION.operationId, method: "google", email: "asha@example.com" });
    expect(fetchMock).toHaveBeenLastCalledWith(REFERRER_CONTINUITY_PATHS.personalGoogleStart, expect.objectContaining({ method: "POST" }));
  });

  it("confirms, cancels and recovers through the owner-bound routes only", async () => {
    const fetchMock = vi.fn(async () => reply(OPERATION));
    vi.stubGlobal("fetch", fetchMock);
    await confirmPersonalPasswordLink(token, { intentId: OPERATION.intentId, resetToken: "reset-token-123456", password: "StrongPass9!" });
    expect(fetchMock).toHaveBeenLastCalledWith(REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, expect.objectContaining({ method: "POST" }));
    await cancelContinuityIntent(token, OPERATION.intentId);
    expect(fetchMock).toHaveBeenLastCalledWith(REFERRER_CONTINUITY_PATHS.cancel, expect.objectContaining({ method: "POST" }));
    await recoverContinuityOperation(token, OPERATION.operationId);
    expect(fetchMock).toHaveBeenLastCalledWith(`${REFERRER_CONTINUITY_PATHS.state}/operations/${OPERATION.operationId}`, expect.objectContaining({ method: "GET" }));
  });
});

describe("linking fragments", () => {
  it("leaves an ordinary reset hash alone and never treats it as linking", () => {
    expect(parseContinuityFragment("")).toBeNull();
    expect(parseContinuityFragment("#section-2")).toBeNull();
    expect(parseContinuityFragment("#purpose=signin")).toBeNull();
  });

  it("parses the password linker, clears it with the query kept and keeps the value in memory", () => {
    window.history.replaceState(null, "", "/reset-password?from=email#purpose=continuity-link&intent=22222222-2222-4222-8222-222222222222&token=reset-token-123456");
    expect(takeContinuityFragment()).toEqual({ kind: "password", intentId: OPERATION.intentId, resetToken: "reset-token-123456" });
    expect(window.location.pathname).toBe("/reset-password");
    expect(window.location.search).toBe("?from=email");
    expect(window.location.hash).toBe("");
  });

  it("parses Google results and refusals, and flags a malformed continuity fragment", () => {
    expect(parseContinuityFragment("#purpose=continuity-link&result=proven")).toEqual({ kind: "google", result: "proven", refused: null });
    expect(parseContinuityFragment("#purpose=continuity-link&refused=reauth_required")).toEqual({ kind: "google", result: null, refused: "reauth_required" });
    expect(parseContinuityFragment("#purpose=continuity-link&result=unknown")).toEqual({ kind: "invalid" });
    expect(parseContinuityFragment("#purpose=continuity-link&intent=nope&token=x")).toEqual({ kind: "invalid" });
  });

  it("captures the Settings return once and clears the address bar immediately", () => {
    window.history.replaceState(null, "", "/settings#purpose=continuity-link&result=proven");
    expect(captureSettingsContinuityFragment()).toEqual({ kind: "google", result: "proven", refused: null });
    expect(window.location.hash).toBe("");
    expect(captureSettingsContinuityFragment()).toEqual({ kind: "google", result: "proven", refused: null });
    expect(takeContinuityFragment()).toBeNull();
  });
});

describe("pending Google link storage", () => {
  const pending = { operationId: OPERATION.operationId, intentId: OPERATION.intentId, expiresAt: "2099-01-01T00:00:00.000Z" };
  it("round-trips per signed-in user without any email, token or fragment", () => {
    savePendingContinuityGoogle("user-1", pending);
    expect(readPendingContinuityGoogle("user-1")).toEqual(pending);
    expect(readPendingContinuityGoogle("user-2")).toBeNull();
    expect(JSON.stringify(sessionStorage)).not.toMatch(/@|reset-token/);
    clearPendingContinuityGoogle("user-1");
    expect(readPendingContinuityGoogle("user-1")).toBeNull();
  });

  it("never returns an expired or malformed record", () => {
    savePendingContinuityGoogle("user-1", { ...pending, expiresAt: "2020-01-01T00:00:00.000Z" });
    expect(readPendingContinuityGoogle("user-1")).toBeNull();
    sessionStorage.setItem("skipwait:continuity-google:user-1", JSON.stringify({ operationId: "x" }));
    expect(readPendingContinuityGoogle("user-1")).toBeNull();
  });
});
