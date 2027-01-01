// @vitest-environment jsdom
// D-057-referrer-continuity.ui: gated by the personal switch, keyed per signed-in user, cleared on
// sign-out/account switch, offline/retry honest, and invalidated after commit/step-up changes.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ContinuityContract from "@shared/referrerContinuity";
import { continuityStateKey, useInvalidateReferrerContinuity, useReferrerContinuityState } from "./useReferrerContinuity";
import { notifyWorkEmailCodeRequired, notifyWorkEmailStepUpCompleted } from "@/lib/referrerStepUpApi";
import { REFERRER_CONTINUITY_PATHS } from "@shared/referrerContinuity";

const { auth, flags } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, userId: "u1" as string | null, getToken: async () => "t" },
  flags: { enabled: true },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/referrerContinuity", async importOriginal => ({
  ...await importOriginal<typeof ContinuityContract>(),
  get REFERRER_CONTINUITY_ENABLED() { return flags.enabled; },
}));

const STATE = {
  version: 1, personalLogin: "absent", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 2, canChangeEmployment: false,
  history: { acceptedCount: 3, referredCount: 1 },
};

function wrapper(client: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => React.createElement(QueryClientProvider, { client }, children);
}
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;

beforeEach(() => {
  flags.enabled = true;
  auth.isSignedIn = true; auth.userId = "u1"; auth.isLoaded = true;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("useReferrerContinuityState", () => {
  it("reads nothing while the switch is off", async () => {
    flags.enabled = false;
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });
    expect(result.current).toEqual({ status: "disabled" });
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays signed-out without a read and loads the state when signed in", async () => {
    auth.isSignedIn = false; auth.userId = null;
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });
    expect(result.current.status).toBe("signed-out");
    expect(fetchMock).not.toHaveBeenCalled();
    auth.isSignedIn = true; auth.userId = "u1";
    rerender();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    if (result.current.status === "ready") expect(result.current.state.history).toEqual({ acceptedCount: 3, referredCount: 1 });
    expect(fetchMock).toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.state, expect.objectContaining({ credentials: "include" }));
  });

  it("reports offline without a read, then loads when the connection returns", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });
    expect(result.current).toEqual({ status: "offline" });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("shows a retryable error instead of a zero record, and retries on request", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () => fail ? reply({ version: 1, code: "provider_unavailable", retryAfterSeconds: null }, 503) : reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.status).toBe("error"));
    if (result.current.status === "error") {
      expect(result.current.code).toBe("provider_unavailable");
      fail = false;
      act(() => result.current.retry());
    }
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("clears the previous account's cached record on sign-out or account switch", async () => {
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(client.getQueryData(continuityStateKey("u1"))).toEqual(STATE);
    auth.userId = "u2";
    rerender();
    await waitFor(() => expect(client.getQueryData(continuityStateKey("u1"))).toBeUndefined());
    auth.isSignedIn = false; auth.userId = null;
    rerender();
    expect(result.current.status).toBe("signed-out");
    expect(client.getQueryData(continuityStateKey("u2"))).toBeUndefined();
  });

  it("invalidates the state and access verdicts after a commit or step-up change", async () => {
    const fetchMock = vi.fn(async () => reply(STATE));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => ({ feed: useReferrerContinuityState(), invalidate: useInvalidateReferrerContinuity() }), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.feed.status).toBe("ready"));
    const before = fetchMock.mock.calls.length;
    await act(async () => { await result.current.invalidate(); });
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    await act(async () => { notifyWorkEmailCodeRequired(); });
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before + 1));
  });
});

// D-057-continuity-after-stepup (owner, 1 Jan 2027): the sequence that was broken in production and had no test - a
// referrer refused mid-step-up, then the step-up clearing, then the offer becoming available in the same session.
describe("useReferrerContinuityState after a work-email step-up clears", () => {
  it("re-reads on completion so an offer that was refused becomes available in the same session", async () => {
    let cleared = false;
    const fetchMock = vi.fn(async () => cleared ? reply(STATE) : reply({ version: 1, code: "reauth_required", retryAfterSeconds: null }, 403));
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReferrerContinuityState(), { wrapper: wrapper(client) });

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Step-up clears in this session. Nothing else happens: no retry press, no refocus, no remount.
    cleared = true;
    await act(async () => { notifyWorkEmailStepUpCompleted(); });

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
