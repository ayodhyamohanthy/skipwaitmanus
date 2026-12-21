// @vitest-environment jsdom
// SKIPPY-surface (D-540): the seeker screens link Skippy only when the server says the signed-in
// account can use it (D-153 zero dead links); a failed check, 404 or signed-out visitor sees nothing.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkippyEntry } from "./SkippyEntry";

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: auth.signedIn, isLoaded: true, userId: auth.signedIn ? "user-7" : null, getToken: async () => "tok" }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

let reply: { ok: boolean; status: number; body?: unknown } = { ok: true, status: 200, body: { available: true } };
const fetchMock = vi.fn(async () => ({ ok: reply.ok, status: reply.status, json: async () => reply.body ?? {} }));

function renderEntry() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><SkippyEntry /></QueryClientProvider>);
}

beforeEach(() => {
  auth.signedIn = true;
  reply = { ok: true, status: 200, body: { available: true } };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SkippyEntry (SKIPPY-surface, D-540)", () => {
  it("shows one real /skippy link when the server says the signed-in account has assistant access", async () => {
    renderEntry();
    const link = await screen.findByRole("link", { name: "Get help from Skippy" });
    expect(link.getAttribute("href")).toBe("/skippy");
    expect(fetchMock).toHaveBeenCalledWith("/api/skippie/access", expect.objectContaining({ credentials: "include" }));
  });

  it("stays hidden when the server says the assistant is off (404) or the account is not allowed yet", async () => {
    reply = { ok: false, status: 404, body: { error: "Not found" } };
    renderEntry();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("skippy-entry")).toBeNull();
    cleanup();
    reply = { ok: true, status: 200, body: { available: false } };
    renderEntry();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("skippy-entry")).toBeNull();
  });

  it("stays hidden when the check cannot be made, and signed out it does not call the server", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderEntry();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("skippy-entry")).toBeNull();
    cleanup();
    auth.signedIn = false;
    renderEntry();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("skippy-entry")).toBeNull();
  });
});
