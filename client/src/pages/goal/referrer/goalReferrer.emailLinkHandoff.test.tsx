// @vitest-environment jsdom
// REFER-email-link-handoff (D-161803398874989484820458683436563811): /referrer's enrollment effect depends on the
// handoff every referrer sign-in path writes (D-990 / D-064). With the keys the emailed one-click link now writes,
// /referrer posts verify-work-email with the coverage invite and lands /inbox once; without them it does neither.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Referrer from "../../Referrer";
import "./GoalReferrer";
import { COVERAGE_INVITE_KEY, EMPLOYEE_SIGN_IN_EMAIL_KEY } from "../sign-in/referrerWorkEmailHandoff";

const { authState, go } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  go: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => ({ user: null }), SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children ?? "Sign in"}</button> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", go],
  useSearch: () => "",
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
type Call = { path: string; method: string; body: unknown };

function stubReferrer() {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    calls.push({ path, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (path.endsWith("/access")) return ok(ACCESS);
    if (path.endsWith("/verify-work-email") && init?.method === "POST") return ok({ verified: true, workEmailDomain: "acme.com", reward: { rewarded: true } });
    if (path.includes("/api/company-referrals/inbox")) return ok({ requests: [] });
    return ok({});
  }));
  return calls;
}
const renderReferrer = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><Referrer /></QueryClientProvider>);
const enrollments = (calls: Call[]) => calls.filter(call => call.path.endsWith("/verify-work-email") && call.method === "POST");

beforeEach(() => { authState.isSignedIn = true; window.sessionStorage.clear(); go.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REFER-email-link-handoff: /referrer reads the handoff the emailed link writes", () => {
  it("redeems the coverage invite and lands /inbox once", async () => {
    window.sessionStorage.setItem(EMPLOYEE_SIGN_IN_EMAIL_KEY, "ref@acme.com");
    window.sessionStorage.setItem(COVERAGE_INVITE_KEY, "abc123");
    const calls = stubReferrer();
    renderReferrer();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/inbox"));
    expect(enrollments(calls).map(call => call.body)).toEqual([{ email: "ref@acme.com", inviteCode: "abc123" }]);
    expect(window.sessionStorage.getItem(COVERAGE_INVITE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(EMPLOYEE_SIGN_IN_EMAIL_KEY)).toBe("landed");
    expect(go.mock.calls.filter(([to]) => to === "/inbox")).toHaveLength(1);
  });

  it("enrolls a bare link's work email without an invite code", async () => {
    window.sessionStorage.setItem(EMPLOYEE_SIGN_IN_EMAIL_KEY, "ref@acme.com");
    const calls = stubReferrer();
    renderReferrer();
    await waitFor(() => expect(go).toHaveBeenCalledWith("/inbox"));
    expect(enrollments(calls).map(call => call.body)).toEqual([{ email: "ref@acme.com" }]);
  });

  it("without the handoff it never enrolls and never lands /inbox", async () => {
    const calls = stubReferrer();
    renderReferrer();
    await waitFor(() => expect(calls.some(call => call.path.includes("/api/company-referrals/inbox"))).toBe(true));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(enrollments(calls)).toEqual([]);
    expect(go).not.toHaveBeenCalledWith("/inbox");
  });
});
