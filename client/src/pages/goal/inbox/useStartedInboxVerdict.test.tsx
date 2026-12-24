// @vitest-environment jsdom
// BUG-2178: the inbox bundle index.html started at page load carries the server's verified-referrer verdict. Seeding the
// access check with it lets the referring side open as soon as sign-in answers, instead of after a second round trip.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { referrerAccessKey } from "@/hooks/useReferrerAccess";

const { authState } = vi.hoisted(() => ({ authState: { isSignedIn: true, userId: "12" as string | null, token: null as string | null } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, userId: authState.userId, getToken: async () => authState.token }) }));

const VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const holder = globalThis as unknown as { __swInboxBundle?: { at: number; response: Promise<Response> } };
const start = (access: unknown, status = 200) => { holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json({ access, inboxNew: { requests: [] }, inboxCompleted: { requests: [] }, failed: [] }, status)) }; };

async function renderVerdict(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  vi.resetModules();
  const { useStartedInboxVerdict } = await import("./useStartedInboxVerdict");
  renderHook(() => useStartedInboxVerdict(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  return client;
}

beforeEach(() => { authState.isSignedIn = true; authState.userId = "12"; authState.token = null; localStorage.clear(); });
afterEach(() => { cleanup(); holder.__swInboxBundle = undefined; });

describe("useStartedInboxVerdict", () => {
  it("seeds the signed-in account's access check with the early bundle's verified verdict", async () => {
    start(VERIFIED);
    const client = await renderVerdict();
    await waitFor(() => expect(client.getQueryData(referrerAccessKey("12"))).toEqual({ verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W" }));
  });

  it("never overwrites an answer the access check already has", async () => {
    start(VERIFIED);
    const client = new QueryClient();
    const own = { verified: true, domain: "wipro.com", companyName: "Wipro", companyInitials: "W", codeRequired: true };
    client.setQueryData(referrerAccessKey("12"), own);
    await renderVerdict(client);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(client.getQueryData(referrerAccessKey("12"))).toEqual(own);
  });

  it("seeds nothing for an answer that is not a verified referrer, so the gate waits for the real check", async () => {
    start({ verifiedCompanyAccess: false, workEmailDomain: null });
    const client = await renderVerdict();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(client.getQueryData(referrerAccessKey("12"))).toBeUndefined();
  });

  it("seeds nothing for a refused early bundle, or for a session that carries a WorkOS token", async () => {
    start(VERIFIED, 403);
    const refused = await renderVerdict();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(refused.getQueryData(referrerAccessKey("12"))).toBeUndefined();
    cleanup();
    start(VERIFIED);
    authState.token = "t";
    const token = await renderVerdict();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(token.getQueryData(referrerAccessKey("12"))).toBeUndefined();
  });

  it("seeds nothing while signed out", async () => {
    start(VERIFIED);
    authState.isSignedIn = false;
    authState.userId = null;
    const client = await renderVerdict();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });
});
