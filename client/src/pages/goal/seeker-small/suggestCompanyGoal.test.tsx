// @vitest-environment jsdom
// Goal company suggestions: validation, duplicate detection, and submit recovery.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = { isSignedIn: true };
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, getToken: async () => "tok" }), SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/usePersistFn", () => ({ usePersistFn: (fn: unknown) => fn }));
vi.mock("@/lib/companyDirectory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/companyDirectory")>();
  return { ...actual, useCompanyDirectory: () => ({ data: { companies: [] }, isError: false }) };
});

import SuggestCompany from "@/pages/SuggestCompany";

import "./GoalSuggestCompany";

function fill() {
  fireEvent.change(screen.getByPlaceholderText("e.g. Freshworks"), { target: { value: "Quillmint" } });
  fireEvent.change(screen.getByPlaceholderText("freshworks.com"), { target: { value: "quillmint.ai" } });
}

describe("goal suggest company", () => {
  beforeEach(() => { authState.isSignedIn = true; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("opens on the goal with one gated commit", async () => {
    render(<SuggestCompany />);
    expect(await screen.findByTestId("goal-suggest-company")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Bring a company onto skipwait." })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Submit for review/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("submits and lands on the reviewed state with the next step", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) } as Response)));
    render(<SuggestCompany />);
    fill();
    const commit = await screen.findByRole("button", { name: /Submit for review/ });
    expect(commit.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(commit);
    expect(await screen.findByText(/Quillmint is in review/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Invite someone/ }).getAttribute("href")).toBe("/invite?mode=invite");
  });

  it("sends an employee-role suggestion to work-email verification and returns to the page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) } as Response)));
    render(<SuggestCompany />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Working there now" }));
    fireEvent.click(await screen.findByRole("button", { name: /Submit for review/ }));
    expect(await screen.findByText(/Quillmint is in review/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Verify work email/ }).getAttribute("href")).toBe("/verify?returnTo=%2Fsuggest-company");
  });

  it("blocks the commit while sending and posts exactly once with the exact payload", async () => {
    let release: () => void = () => undefined;
    const calls: { url: string; method?: string; credentials?: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method, credentials: init?.credentials as string | undefined, body: init?.body as string | undefined });
      await new Promise<void>(resolve => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    }));
    render(<SuggestCompany />);
    fill();
    const commit = await screen.findByRole("button", { name: /Submit for review/ });
    fireEvent.click(commit);
    const sending = await screen.findByRole("button", { name: /Sending/ });
    expect(sending.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(sending);
    release();
    expect(await screen.findByText(/Quillmint is in review/)).toBeTruthy();
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("/api/company-suggestions");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].credentials).toBe("include");
    expect(JSON.parse(calls[0].body || "{}")).toEqual({ companyName: "Quillmint", website: "https://quillmint.ai", role: "seeker" });
  });

  it("network failure shows the reason and re-arms the commit for retry", async () => {
    let down = true;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (down) throw new TypeError("Failed to fetch");
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    }));
    render(<SuggestCompany />);
    fill();
    fireEvent.click(await screen.findByRole("button", { name: /Submit for review/ }));
    expect(await screen.findByText("We could not save this suggestion. Check your connection, then try again.")).toBeTruthy();
    const retry = screen.getByRole("button", { name: /Submit for review/ });
    expect(retry.getAttribute("aria-disabled")).not.toBe("true");
    down = false;
    fireEvent.click(retry);
    expect(await screen.findByText(/Quillmint is in review/)).toBeTruthy();
  });

  it("shows the duplicate hint and blocks the commit", async () => {
    const dir = await import("@/lib/companyDirectory");
    vi.spyOn(dir, "useCompanyDirectory").mockReturnValue({ data: { companies: [{ name: "Quillmint", slug: "quillmint" }] }, isError: false } as never);
    render(<SuggestCompany />);
    fill();
    expect(await screen.findByText(/already on skipwait.me/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Submit for review/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("gates the form behind sign-in", async () => {
    authState.isSignedIn = false;
    render(<SuggestCompany />);
    expect(await screen.findByTestId("goal-suggest-company")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /sign in with your work email/i }).getAttribute("href")).toBe("/refer?returnTo=%2Fsuggest-company");
  });

  it("pins the referrer work-email door and passkey link on the signed-out suggest-company gate", () => {
    const source = readFileSync("client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx", "utf8");
    expect(source).toContain('import { referDoorHref } from "@/lib/referrerSignIn"');
    expect(source).toContain("ReferrerPasskeySignInLink");
    expect(source).toContain('referDoorHref("/suggest-company")');
    expect(source).toContain('<ReferrerPasskeySignInLink returnTo="/suggest-company" primary={false} />');
    expect(source).toContain("Give referrals? You can");
  });

  it("renders the goal form without a surface override", async () => {
    render(<SuggestCompany />);
    expect(await screen.findByRole("heading", { name: "Bring a company onto skipwait." })).toBeTruthy();
    expect(screen.queryByText(/GROW THE MAP/)).toBeNull();
  });
});
