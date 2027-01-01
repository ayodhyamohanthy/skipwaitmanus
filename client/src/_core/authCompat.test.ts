import React from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor, act } from "@testing-library/react";
import { builtinEnvironments } from "vitest/runtime";
import { AuthProvider, useAuth } from "./auth";
import { getGlobalAccessToken, setGlobalAccessToken } from "./accessToken";
import { PUSH_DEVICE_KEY } from "@/lib/webPush";

const mocks = vi.hoisted(() => ({
  sdk: { isLoading: false, user: null as null | { id: string; email: string; emailVerified: boolean }, getAccessToken: vi.fn(), signOut: vi.fn(), signIn: vi.fn() },
  me: { data: null as null | { id: number; openId: string; name: string; email: string }, isLoading: false, error: null as null | { data: { code: string; httpStatus: number } }, failureReason: null as null | { data: { code: string; httpStatus: number } } },
  meOptions: {} as Record<string, any>,
  invalidate: vi.fn(),
  setData: vi.fn(),
  cancel: vi.fn(),
  providerError: false,
  hookError: false,
  providerProps: {} as Record<string, any>,
}));
const utils = { auth: { me: { invalidate: mocks.invalidate, setData: mocks.setData, cancel: mocks.cancel } } };
vi.mock("@/lib/trpc", () => ({ trpc: { auth: { me: { useQuery: (_input: unknown, options: Record<string, any>) => { mocks.meOptions = options; return mocks.me; } } }, useUtils: () => utils } }));
vi.mock("@workos-inc/authkit-react", () => ({
  AuthKitProvider: (props: { children: React.ReactNode }) => {
    mocks.providerProps = props;
    if (mocks.providerError) throw new Error("SDK initialization failed");
    return props.children;
  },
  useAuth: () => {
    if (mocks.hookError) throw new Error("SDK context unavailable");
    return mocks.sdk;
  },
}));
vi.mock("@/contexts/smokeRuntime", () => ({ smokeState: () => ({ active: false }) }));

let environment: Awaited<ReturnType<typeof builtinEnvironments.jsdom.setup>>;
let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return React.createElement("div", null, auth.isLoaded ? "loaded" : "loading");
}
function mount() {
  return render(React.createElement(AuthProvider, null, React.createElement(Probe)));
}
beforeAll(async () => { environment = await builtinEnvironments.jsdom.setup(globalThis, {}); });
afterAll(() => environment.teardown(globalThis));
beforeEach(() => {
  vi.stubEnv("VITE_WORKOS_CLIENT_ID", "client_test");
  mocks.sdk.isLoading = false;
  mocks.sdk.user = null;
  mocks.sdk.getAccessToken.mockReset().mockResolvedValue(null);
  mocks.sdk.signOut.mockReset().mockResolvedValue(undefined);
  mocks.me.data = { id: 1, openId: "workemail_test@example.com", name: "Employee", email: "test@example.com" };
  mocks.me.isLoading = false;
  mocks.me.error = null;
  mocks.me.failureReason = null;
  mocks.invalidate.mockReset().mockResolvedValue(undefined);
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  mocks.setData.mockReset();
  mocks.providerError = false;
  mocks.hookError = false;
  setGlobalAccessToken(null);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("WorkOS client and server-session compatibility", () => {
  it.each([undefined, "/plans?role=referrer&plan=max&currency=INR"]) ("passes the current or explicit destination to server sign-in", returnTo => {
    mocks.me.data = null;
    mount();
    const location = { href: "https://skipwait.me/premium?role=job_seeker#credits", origin: "https://skipwait.me" };
    vi.stubGlobal("window", { location });
    auth.openSignIn(returnTo ? { returnTo } : undefined);
    expect(new URL(location.href, location.origin).searchParams.get("returnTo")).toBe(returnTo ?? "/premium?role=job_seeker#credits");
    vi.unstubAllGlobals();
  });

  it("does not start unnecessary authentication for a known signed-in user", () => {
    mount();
    const location = { href: "https://skipwait.me/premium?role=job_seeker", origin: "https://skipwait.me" };
    vi.stubGlobal("window", { location });
    auth.openSignIn();
    expect(location.href).toBe("https://skipwait.me/premium?role=job_seeker");
    vi.unstubAllGlobals();
  });

  it.each(["loading-cookie", "loading-sdk"]) ("honors an explicit sign-in click during %s", state => {
    mocks.me.data = null;
    mocks.me.isLoading = state === "loading-cookie";
    mocks.sdk.isLoading = state === "loading-sdk";
    mount();
    const location = { href: "https://skipwait.me/ask?fast=abc#draft", origin: "https://skipwait.me" };
    vi.stubGlobal("window", { location });
    auth.openSignIn();
    expect(new URL(location.href, location.origin).pathname).toBe("/sign-in");
    expect(new URL(location.href, location.origin).searchParams.get("returnTo")).toBe("/ask?fast=abc#draft");
    vi.unstubAllGlobals();
  });

  it("loads a valid cookie identity without waiting for the independent SDK", () => {
    mocks.sdk.isLoading = true;
    mount();
    expect(auth.isSignedIn).toBe(true);
    expect(auth.isLoaded).toBe(true);
  });

  it.each(["providerError", "hookError"] as const)("keeps cookie auth usable after %s", failure => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks[failure] = true;
    expect(() => mount()).not.toThrow();
    expect(auth.isSignedIn).toBe(true);
    expect(auth.isLoaded).toBe(true);
  });

  it("refreshes auth.me once the SDK token is available to the tRPC transport", async () => {
    mocks.sdk.user = { id: "user_test", email: "test@example.com", emailVerified: true };
    mocks.sdk.getAccessToken.mockResolvedValue("sdk-access-token");
    mocks.me.data = null;
    mount();
    await waitFor(() => expect(getGlobalAccessToken()).toBe("sdk-access-token"));
    expect(mocks.invalidate).toHaveBeenCalled();
  });

  it("publishes rotated SDK tokens even when the user object does not change", async () => {
    mocks.sdk.user = { id: "user_test", email: "test@example.com", emailVerified: true };
    mocks.sdk.getAccessToken.mockResolvedValue("old-access-token");
    mount();
    await waitFor(() => expect(getGlobalAccessToken()).toBe("old-access-token"));
    await act(async () => { mocks.providerProps.onRefresh?.({ accessToken: "new-access-token" }); });
    expect(getGlobalAccessToken()).toBe("new-access-token");
  });

  it("clears the app session before asking the SDK to sign out without navigation", async () => {
    mount();
    const events: string[] = [];
    vi.mocked(fetch).mockImplementation(async () => { events.push("cookie"); return { ok: true } as Response; });
    mocks.sdk.signOut.mockImplementation(async () => { events.push("sdk"); });
    setGlobalAccessToken("old-access-token");
    await act(async () => { await auth.signOut(); });
    expect(events).toEqual(["cookie", "sdk"]);
    expect(mocks.sdk.signOut).toHaveBeenCalledWith({ navigate: false });
    expect(getGlobalAccessToken()).toBeNull();
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalled();
    expect(mocks.setData).toHaveBeenCalledWith(undefined, null);
  });

  it("does not pretend logout succeeded when the server could not clear the cookie", async () => {
    mount();
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 503 } as Response);
    await expect(auth.signOut()).rejects.toThrow("Sign out could not be completed");
    expect(mocks.sdk.signOut).not.toHaveBeenCalled();
    expect(mocks.setData).not.toHaveBeenCalled();
  });

  it("detaches only this browser's push bookkeeping and subscription on sign-out", async () => {
    mount();
    localStorage.setItem(PUSH_DEVICE_KEY, JSON.stringify({
      installationId: "22222222-2222-4222-8222-222222222222", subscriptionId: "11111111-1111-4111-8111-111111111111",
      generation: 1, state: "enabled", timeZone: "UTC", quietStartMinute: 1320, quietEndMinute: 480,
    }));
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", unsubscribe };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) },
    });
    try {
      await act(async () => { await auth.signOut(); });
      expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    } finally {
      localStorage.removeItem(PUSH_DEVICE_KEY);
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });

  it("uses the registered dev logout route when WorkOS routes are absent", async () => {
    vi.stubEnv("VITE_WORKOS_CLIENT_ID", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404 } as Response).mockResolvedValueOnce({ ok: true } as Response);
    mount();
    await act(async () => { await auth.signOut(); });
    expect(fetch).toHaveBeenCalledWith("/api/dev-auth/logout", { method: "POST", credentials: "include" });
  });

  // AUTH-session-read-transient-503 (#7693): the server could not check the cookie session (auth.me 503) during a rollout.
  describe("a session the server could not check is never shown as signed out", () => {
    const UNAVAILABLE = { data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503 } };
    const NOTICE = "We could not check your sign-in just now. Trying again.";

    it("stays loading, says so plainly and offers no sign-in state", () => {
      mocks.me.data = null;
      mocks.me.error = UNAVAILABLE;
      const view = mount();
      expect(auth.isLoaded).toBe(false);
      expect(auth.isSignedIn).toBe(false);
      expect(view.getByRole("status").textContent).toBe(NOTICE);
    });

    it("says so during react-query's own retries too, when the answer is still only a failure reason", () => {
      mocks.me.data = null;
      mocks.me.isLoading = true;
      mocks.me.failureReason = UNAVAILABLE;
      const view = mount();
      expect(auth.isLoaded).toBe(false);
      expect(view.getByRole("status").textContent).toBe(NOTICE);
    });

    it("returns to the signed-in view once a retried read succeeds", () => {
      mocks.me.data = null;
      mocks.me.error = UNAVAILABLE;
      const view = mount();
      mocks.me.error = null;
      mocks.me.data = { id: 1, openId: "workemail_test@example.com", name: "Employee", email: "test@example.com" };
      view.rerender(React.createElement(AuthProvider, null, React.createElement(Probe)));
      expect(auth.isLoaded).toBe(true);
      expect(auth.isSignedIn).toBe(true);
      expect(view.queryByText(NOTICE)).toBeNull();
    });

    it("a genuine null answer is still signed out, with no notice", () => {
      mocks.me.data = null;
      const view = mount();
      expect(auth.isLoaded).toBe(true);
      expect(auth.isSignedIn).toBe(false);
      expect(view.queryByText(NOTICE)).toBeNull();
    });

    it("an AuthKit session keeps its signed-in view whatever the cookie check says", () => {
      mocks.me.data = null;
      mocks.me.error = UNAVAILABLE;
      mocks.sdk.user = { id: "user_sdk", email: "sdk@example.test", emailVerified: true };
      const view = mount();
      expect(auth.isLoaded).toBe(true);
      expect(auth.isSignedIn).toBe(true);
      expect(view.queryByText(NOTICE)).toBeNull();
    });

    it("retries the read only for that answer, and polls only while it lasts", () => {
      mount();
      const { retry, refetchInterval } = mocks.meOptions;
      expect(retry(0, UNAVAILABLE)).toBe(true);
      expect(retry(2, UNAVAILABLE)).toBe(false);
      expect(retry(0, { data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } })).toBe(false);
      expect(retry(0, null)).toBe(false);
      expect(refetchInterval({ state: { error: UNAVAILABLE } })).toBe(5000);
      expect(refetchInterval({ state: { error: null } })).toBe(false);
    });

    // BUG-7874: live QA run 53104762917 measured /requests commit usable at 5154 ms with LCP 1648 ms on
    // 9557fa36. During that run's Deploy API rollout two transient auth.me 503s waited react-query's default
    // backoff (1 s, then 2 s = 3 s), so the signed-in page never left the loading state before the budget.
    // Two retries must recover well inside a second.
    it("retries a failed session check quickly, so two transient 503s do not stall a signed-in page", () => {
      mount();
      const { retryDelay } = mocks.meOptions;
      expect(typeof retryDelay).toBe("function");
      const first = retryDelay(0, UNAVAILABLE);
      const second = retryDelay(1, UNAVAILABLE);
      expect(first).toBeGreaterThan(0);
      expect(first).toBeLessThanOrEqual(250);
      expect(second).toBeLessThanOrEqual(500);
      expect(first + second).toBeLessThanOrEqual(750);
      expect(retryDelay(10, UNAVAILABLE)).toBeLessThanOrEqual(1_000);
    });
  });
});
