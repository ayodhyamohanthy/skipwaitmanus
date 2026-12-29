// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useSignupAttributionSync } from "./useSignupAttributionSync";

const authState = { isLoaded: true, isSignedIn: true, userId: "person-test-1" as string | null };

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({
    isLoaded: authState.isLoaded,
    isSignedIn: authState.isSignedIn,
    userId: authState.userId,
    getToken: async () => "test-token",
    signOut: async () => undefined,
    openSignIn: () => undefined,
    user: null,
  }),
}));

type FetchCall = { url: string; init?: RequestInit };
let calls: FetchCall[];
let postStatus: number;
let postThrows: boolean;

beforeEach(() => {
  calls = [];
  postStatus = 204;
  postThrows = false;
  authState.isLoaded = true;
  authState.isSignedIn = true;
  authState.userId = "person-test-1";
  globalThis.localStorage?.clear();
  globalThis.sessionStorage?.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    if (postThrows) throw new Error("network down");
    return new Response(null, { status: postStatus });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.localStorage?.clear();
  globalThis.sessionStorage?.clear();
});

const posts = () => calls.filter(call => call.url === "/api/account/signup-attribution" && call.init?.method === "POST");

describe("signup attribution sync (D-1245)", () => {
  it("posts the remembered campaign labels once per account per device", async () => {
    globalThis.sessionStorage.setItem("skipwait:journey-campaign", JSON.stringify({ experiment: "referral-guide", channel: "linkedin" }));
    const first = renderHook(() => useSignupAttributionSync());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(String(posts()[0].init?.body))).toEqual({ experiment: "referral-guide", channel: "linkedin" });
    expect(posts()[0].init).toMatchObject({ credentials: "include", headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" } });
    expect(globalThis.localStorage.getItem("sw:signup-attribution-sent:person-test-1")).toBe("1");
    first.unmount();
    const second = renderHook(() => useSignupAttributionSync());
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(posts()).toHaveLength(1);
    second.unmount();
  });

  it("sends the none bucket when no campaign label was remembered", async () => {
    renderHook(() => useSignupAttributionSync());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(String(posts()[0].init?.body))).toEqual({ experiment: "none", channel: "none" });
  });

  it("does nothing while signed out", async () => {
    authState.isSignedIn = false;
    renderHook(() => useSignupAttributionSync());
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(posts()).toHaveLength(0);
  });

  it("fails soft and retries on the next mount when the capture fails", async () => {
    postStatus = 500;
    const first = renderHook(() => useSignupAttributionSync());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(globalThis.localStorage.getItem("sw:signup-attribution-sent:person-test-1")).toBeNull();
    first.unmount();
    postStatus = 204;
    const second = renderHook(() => useSignupAttributionSync());
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(globalThis.localStorage.getItem("sw:signup-attribution-sent:person-test-1")).toBe("1");
    second.unmount();
  });

  it("fails soft when the network throws and never throws from the hook", async () => {
    postThrows = true;
    expect(() => renderHook(() => useSignupAttributionSync())).not.toThrow();
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(globalThis.localStorage.getItem("sw:signup-attribution-sent:person-test-1")).toBeNull();
  });

  it("posts without any analytics consent gate", async () => {
    // No consent module is mocked or consulted: the capture is server-side and closed-label only.
    renderHook(() => useSignupAttributionSync());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(calls.map(call => call.url)).toEqual(["/api/account/signup-attribution"]);
  });
});
