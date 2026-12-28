// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the linking email opens a purpose-bound password setter that never calls
// the ordinary reset finalizer, submits only on explicit action, survives a lost response and keeps the
// token in memory only. The reset page dispatches linking fragments before any ordinary work.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinkPersonalPassword } from "./LinkPersonalPassword";
import { continuityFailureCopy } from "@/lib/referrerContinuityApi";
import { REFERRER_CONTINUITY_PATHS } from "@shared/referrerContinuity";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: async () => "t", userId: "u1", isSignedIn: true, isLoaded: true }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/reset-password", vi.fn()],
  useSearch: () => "",
}));

const FRAGMENT = { kind: "password" as const, intentId: "22222222-2222-4222-8222-222222222222", resetToken: "reset-token-123456" };
const OPERATION = { version: 1, operationId: "11111111-1111-4111-8111-111111111111", intentId: FRAGMENT.intentId, expiresAt: "2099-01-01T00:10:00.000Z" };
const LINKED_STATE = {
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com", companyName: "Acme",
  companyInitials: "AC", employmentVersion: 2, canChangeEmployment: true, history: { acceptedCount: 1, referredCount: 0 },
};
const COMMITTED = { ...OPERATION, state: "committed", result: { version: 1, kind: "personal_linked", state: LINKED_STATE } };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;

function fill(password = "StrongPass9!", confirm = "StrongPass9!") {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: confirm } });
}

beforeEach(() => { window.history.replaceState(null, "", "/reset-password"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); });

describe("LinkPersonalPassword", () => {
  it("does nothing on open and never guesses a setter; a malformed link offers Settings only", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<LinkPersonalPassword fragment={{ kind: "invalid" }} />);
    expect(screen.getByText("This link is incomplete")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Settings" }).getAttribute("href")).toBe("/settings?section=account");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for explicit submission, then sets the password through the continuity confirm route only", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply(COMMITTED));
    vi.stubGlobal("fetch", fetchMock);
    render(<LinkPersonalPassword fragment={FRAGMENT} />);
    expect(screen.getByRole("heading", { level: 2 })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fill("weak", "weak");
    expect(screen.getByRole("button", { name: "Add personal login" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    expect(screen.getByText("At least 10 characters")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    expect(await screen.findByText("Personal login added")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REFERRER_CONTINUITY_PATHS.personalPasswordConfirm);
    expect(JSON.parse(String(init.body))).toEqual({ intentId: FRAGMENT.intentId, resetToken: FRAGMENT.resetToken, password: "StrongPass9!" });
    expect(typeof url === "string" && url.startsWith("/api/auth/password") === false).toBe(true);
    expect(screen.getByText(/Personal login added/)).toBeTruthy();
    expect(screen.queryByText(/signed in/i)).toBeNull();
  });

  it("recovers a lost response by retrying the same explicit confirmation, never a second credential", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      attempt += 1;
      if (attempt === 1) throw new TypeError("Failed to fetch");
      return reply(COMMITTED);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<LinkPersonalPassword fragment={FRAGMENT} />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(continuityFailureCopy("network"));
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    expect(await screen.findByText("Personal login added")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    expect(bodies[0]).toEqual(bodies[1]);
  });

  it("asks for a new ceremony when the original source session is missing, without disclosing anything", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ version: 1, code: "session_mismatch", retryAfterSeconds: null }, 403));
    vi.stubGlobal("fetch", fetchMock);
    render(<LinkPersonalPassword fragment={FRAGMENT} />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(continuityFailureCopy("session_mismatch"));
    expect(alert.textContent).not.toMatch(/@|password reset/i);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/password"))).toBe(false);
  });
});

describe("GoalResetPassword linking dispatch", () => {
  it("reads and clears the linking fragment before render/fetch and renders the linking setter", async () => {
    window.history.replaceState(null, "", "/reset-password#purpose=continuity-link&intent=22222222-2222-4222-8222-222222222222&token=reset-token-123456");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { default: GoalResetPassword } = await import("@/pages/goal/sign-in/GoalResetPassword");
    render(<GoalResetPassword />);
    expect(window.location.hash).toBe("");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Add a personal sign-in and set your password.");
    expect(screen.getByRole("button", { name: "Add personal login" })).toBeTruthy();
    expect(document.querySelector("#reset-password")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.body.innerHTML).not.toContain("reset-token-123456");
  });

  it("routes an ordinary reset link through confirmation without preflight", async () => {
    window.history.replaceState(null, "", "/reset-password?token=ordinary-reset-token");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ valid: true }));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules();
    const { default: GoalResetPassword } = await import("@/pages/goal/sign-in/GoalResetPassword");
    render(<GoalResetPassword />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Update password" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Set a new password and get back in.");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/password/reset/confirm", expect.objectContaining({ method: "POST", credentials: "include", body: JSON.stringify({ token: "ordinary-reset-token", password: "StrongPass9!", confirm: "StrongPass9!" }) })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
