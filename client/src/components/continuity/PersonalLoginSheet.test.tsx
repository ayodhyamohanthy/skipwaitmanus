// @vitest-environment jsdom
// D-057-referrer-continuity.ui: personal-login sheet drives only the purpose-bound continuity routes,
// keeps the same account, recovers owner-bound results, reports refusals without disclosure and cancels cleanly.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonalLoginSheet } from "./PersonalLoginSheet";
import { readPendingContinuityGoogle, savePendingContinuityGoogle, continuityFailureCopy } from "@/lib/referrerContinuityApi";
import { REFERRER_CONTINUITY_PATHS } from "@shared/referrerContinuity";

const OPERATION = {
  version: 1, operationId: "11111111-1111-4111-8111-111111111111",
  intentId: "22222222-2222-4222-8222-222222222222", expiresAt: "2099-01-01T00:10:00.000Z",
};
const LINKED_STATE = {
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com", companyName: "Acme",
  companyInitials: "AC", employmentVersion: 2, canChangeEmployment: true, history: { acceptedCount: 1, referredCount: 0 },
};
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;
const token = async () => "t";

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("PersonalLoginSheet", () => {
  it("sends a password link through the purpose-bound start route and keeps the email step pending", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ response: { ...OPERATION, state: "pending" }, authorizationUrl: null }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online onCommitted={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Personal email/), { target: { value: "asha.personal@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    expect(await screen.findByText(/Check your personal email/)).toBeTruthy();
    expect(screen.getByText("asha.personal@example.com")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REFERRER_CONTINUITY_PATHS.personalPasswordStart);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ method: "password", email: "asha.personal@example.com" });
    expect(url).not.toContain("/api/auth/password");
  });

  it("starts Google, stores only the owner-bound operation and navigates to the provider chooser", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ response: { ...OPERATION, state: "pending" }, authorizationUrl: "https://auth.example/google-start" }));
    vi.stubGlobal("fetch", fetchMock);
    const navigate = vi.fn();
    render(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online onCommitted={() => {}} navigate={navigate} />);
    fireEvent.change(screen.getByLabelText(/Personal email/), { target: { value: "asha.personal@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("https://auth.example/google-start"));
    const startBody = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(readPendingContinuityGoogle("u1")).toMatchObject({ operationId: startBody.operationId, intentId: OPERATION.intentId });
    expect(startBody.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(readPendingContinuityGoogle("u2")).toBeNull();
    expect(JSON.stringify(sessionStorage)).not.toMatch(/asha|reset-token|purpose=continuity/);
  });

  it("recovers a proven Google return and attaches only after the explicit confirmation", async () => {
    savePendingContinuityGoogle("u1", { operationId: OPERATION.operationId, intentId: OPERATION.intentId, expiresAt: OPERATION.expiresAt });
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes("/operations/")) return reply({ ...OPERATION, state: "proven" });
      if (url === REFERRER_CONTINUITY_PATHS.personalConfirm) return reply({ ...OPERATION, state: "committed", result: { version: 1, kind: "personal_linked", state: LINKED_STATE } });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    const onReturnConsumed = vi.fn();
    render(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online
      returnFragment={{ kind: "google", result: "proven", refused: null }} onReturnConsumed={onReturnConsumed} onCommitted={onCommitted} />);
    expect(await screen.findByRole("button", { name: "Add personal login" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(`${REFERRER_CONTINUITY_PATHS.state}/operations/${OPERATION.operationId}`, expect.objectContaining({ method: "GET" }));
    expect(onCommitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add personal login" }));
    expect(await screen.findByText(/Personal login added/)).toBeTruthy();
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(readPendingContinuityGoogle("u1")).toBeNull();
    const confirmCall = fetchMock.mock.calls.find(([url]) => url === REFERRER_CONTINUITY_PATHS.personalConfirm);
    expect(JSON.parse(String((confirmCall?.[1] as RequestInit).body))).toEqual({ intentId: OPERATION.intentId });
  });

  it("shows a closed refusal on alias conflict without exposing another account or email", async () => {
    savePendingContinuityGoogle("u1", { operationId: OPERATION.operationId, intentId: OPERATION.intentId, expiresAt: OPERATION.expiresAt });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/operations/")) return reply({ ...OPERATION, state: "proven" });
      return reply({ version: 1, code: "alias_conflict", retryAfterSeconds: null }, 409);
    }));
    render(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online
      returnFragment={{ kind: "google", result: "proven", refused: null }} onCommitted={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add personal login" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(continuityFailureCopy("alias_conflict"));
    expect(alert.textContent).not.toMatch(/@|another account exists/i);
    expect(screen.getByRole("button", { name: "Add personal login" })).toBeTruthy();
  });

  it("never guesses a request for an invalid or refused return, and shows the refusal plainly", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online returnFragment={{ kind: "invalid" }} onCommitted={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("couldn't read that sign-in result");
    rerender(<PersonalLoginSheet open onOpenChange={() => {}} userId="u1" getToken={token} online returnFragment={{ kind: "google", result: null, refused: "reauth_required" }} onCommitted={() => {}} />);
    expect(screen.getByRole("alert").textContent).toBe(continuityFailureCopy("reauth_required"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels a pending password request and closes unchanged", async () => {
    const fetchMock = vi.fn(async (url: string) => url === REFERRER_CONTINUITY_PATHS.cancel
      ? reply({ ...OPERATION, state: "cancelled" })
      : reply({ response: { ...OPERATION, state: "pending" }, authorizationUrl: null }));
    vi.stubGlobal("fetch", fetchMock);
    const onOpenChange = vi.fn();
    render(<PersonalLoginSheet open onOpenChange={onOpenChange} userId="u1" getToken={token} online onCommitted={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Personal email/), { target: { value: "asha.personal@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    await screen.findByText(/Check your personal email/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(fetchMock).toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.cancel, expect.objectContaining({ method: "POST", body: JSON.stringify({ intentId: OPERATION.intentId }) }));
  });

  it("keeps the pending email when closing Done and disables starts while offline", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ response: { ...OPERATION, state: "pending" }, authorizationUrl: null }));
    vi.stubGlobal("fetch", fetchMock);
    const onOpenChange = vi.fn();
    const { rerender } = render(<PersonalLoginSheet open onOpenChange={onOpenChange} userId="u1" getToken={token} online onCommitted={() => {}} />);
    fireEvent.change(screen.getByLabelText(/Personal email/), { target: { value: "asha.personal@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    await screen.findByText(/Check your personal email/);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(fetchMock).not.toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.cancel, expect.anything());
    rerender(<PersonalLoginSheet open={false} onOpenChange={onOpenChange} userId="u1" getToken={token} online={false} onCommitted={() => {}} />);
    rerender(<PersonalLoginSheet open onOpenChange={onOpenChange} userId="u1" getToken={token} online={false} onCommitted={() => {}} />);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email me a link" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Continue with Google" }).getAttribute("aria-disabled")).toBe("true");
  });
});
