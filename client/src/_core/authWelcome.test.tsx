import React from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { builtinEnvironments } from "vitest/runtime";
import { AuthProvider, useAuth } from "./auth";
import { markSignedInWelcomeShown, welcomedUserId } from "@/lib/signedInWelcome";

// SHELL-who-signed-in (D-493): the per-tab welcome mark is cleared centrally in auth.tsx only
// after a successful sign-out; a failed sign-out keeps it, so the line does not repeat.
const mocks = vi.hoisted(() => ({
  sdk: { isLoading: false, user: null as null | { id: string; email: string; emailVerified: boolean }, getAccessToken: vi.fn(), signOut: vi.fn(), signIn: vi.fn() },
  me: { data: null as null | { id: number; openId: string; name: string; email: string }, isLoading: false },
  invalidate: vi.fn(),
  setData: vi.fn(),
  cancel: vi.fn(),
}));
const utils = { auth: { me: { invalidate: mocks.invalidate, setData: mocks.setData, cancel: mocks.cancel } } };
vi.mock("@/lib/trpc", () => ({ trpc: { auth: { me: { useQuery: () => mocks.me } }, useUtils: () => utils } }));
vi.mock("@workos-inc/authkit-react", () => ({
  AuthKitProvider: (props: { children: React.ReactNode }) => props.children,
  useAuth: () => mocks.sdk,
}));
vi.mock("@/contexts/smokeRuntime", () => ({ smokeState: () => ({ active: false }) }));

let environment: Awaited<ReturnType<typeof builtinEnvironments.jsdom.setup>>;
let auth: ReturnType<typeof useAuth>;
type WindowWithLocation = Window & { location: Location & { assign?: (url: string) => void } };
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
  mocks.invalidate.mockReset().mockResolvedValue(undefined);
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  mocks.setData.mockReset();
  window.sessionStorage.clear();
  markSignedInWelcomeShown("1");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("auth signOut clears the per-tab welcome mark (D-493)", () => {
  it("clears the mark only after a successful sign-out", async () => {
    mount();
    await waitFor(() => expect(auth.isLoaded).toBe(true));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, href: "http://localhost/" } as WindowWithLocation["location"]);
    let clearedBeforeResolve = true;
    mocks.sdk.signOut.mockImplementation(async () => { clearedBeforeResolve = welcomedUserId() === "1"; });
    await act(async () => { await auth.signOut(); });
    expect(clearedBeforeResolve).toBe(true);
    expect(welcomedUserId()).toBeNull();
  });

  it("keeps the mark when sign-out fails", async () => {
    mount();
    await waitFor(() => expect(auth.isLoaded).toBe(true));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(auth.signOut()).rejects.toThrow("Sign out could not be completed");
    expect(welcomedUserId()).toBe("1");
    expect(mocks.sdk.signOut).not.toHaveBeenCalled();
  });
});
