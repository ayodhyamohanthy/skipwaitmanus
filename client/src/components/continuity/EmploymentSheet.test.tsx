// @vitest-environment jsdom
// D-057-referrer-continuity.ui: employment controls appear only for a linked account, confirm once with
// clear consequences, re-read on stale versions, hold on active-referral policy and never apply optimistically.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmploymentSheet } from "./EmploymentSheet";
import { continuityFailureCopy } from "@/lib/referrerContinuityApi";
import { REFERRER_CONTINUITY_PATHS, type ContinuityState } from "@shared/referrerContinuity";

const VERIFIED: ContinuityState = {
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com", companyName: "Acme",
  companyInitials: "AC", employmentVersion: 3, canChangeEmployment: true, history: { acceptedCount: 2, referredCount: 1 },
};
const MOVED_STATE: ContinuityState = { ...VERIFIED, companyDomain: "newco.com", companyName: "NewCo", companyInitials: "NE", employmentVersion: 4 };
const GAP_STATE: ContinuityState = { ...VERIFIED, employment: "gap", companyDomain: null, companyName: null, companyInitials: null, employmentVersion: 4 };
const OPERATION = { version: 1, operationId: "11111111-1111-4111-8111-111111111111", intentId: "22222222-2222-4222-8222-222222222222", expiresAt: "2099-01-01T00:10:00.000Z" };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;
const token = async () => "t";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("EmploymentSheet", () => {
  it("shows current company and consequences before any change, with one primary", () => {
    render(<EmploymentSheet open onOpenChange={() => {}} state={VERIFIED} getToken={token} online onCommitted={() => {}} onStale={() => {}} />);
    expect(screen.getByText("Verified · acme.com")).toBeTruthy();
    expect(screen.getByText(/old company's requests ends/)).toBeTruthy();
    expect(screen.getAllByRole("button").filter(button => button.hasAttribute("data-g-primary")).length).toBe(1);
  });

  it("verifies the new work email with an in-portal code and commits only after confirmation", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === REFERRER_CONTINUITY_PATHS.employmentStart) return reply({ ...OPERATION, state: "pending" });
      if (url === REFERRER_CONTINUITY_PATHS.employmentConfirm) {
        const body = JSON.parse(String(init?.body));
        return reply(body.code === "123456" ? { ...OPERATION, state: "committed", result: { version: 1, kind: "employment_verified", state: MOVED_STATE } } : { version: 1, code: "proof_invalid", retryAfterSeconds: null }, body.code === "123456" ? 200 : 403);
      }
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<EmploymentSheet open onOpenChange={() => {}} state={VERIFIED} getToken={token} online onCommitted={onCommitted} onStale={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Update work email" }));
    expect(screen.getByText(/old company's access ends only after you confirm/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/New work email/), { target: { value: "asha@newco.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    const code = await screen.findByLabelText(/6-digit code/);
    expect(onCommitted).not.toHaveBeenCalled();
    const startCall = fetchMock.mock.calls.find(([url]) => url === REFERRER_CONTINUITY_PATHS.employmentStart);
    expect(JSON.parse(String((startCall?.[1] as RequestInit).body))).toMatchObject({ email: "asha@newco.com", expectedEmploymentVersion: 3 });
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm change" }));
    expect(await screen.findByText("Verified · newco.com")).toBeTruthy();
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/auth/otp"))).toBe(false);
  });

  it("re-reads state on a stale employment version and shows no success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ version: 1, code: "stale_employment", retryAfterSeconds: null }, 409)));
    const onStale = vi.fn();
    const onCommitted = vi.fn();
    render(<EmploymentSheet open onOpenChange={() => {}} state={VERIFIED} getToken={token} online onCommitted={onCommitted} onStale={onStale} />);
    fireEvent.click(screen.getByRole("button", { name: "Update work email" }));
    fireEvent.change(screen.getByLabelText(/New work email/), { target: { value: "asha@newco.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert").textContent).toBe(continuityFailureCopy("stale_employment"));
    expect(screen.getByRole("button", { name: "Update work email" })).toBeTruthy();
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it("holds a gap on active-referral policy and confirms a gap only with a linked personal login", async () => {
    const fetchMock = vi.fn(async () => reply({ version: 1, code: "active_referrals_require_policy", retryAfterSeconds: null }, 409));
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<EmploymentSheet open onOpenChange={() => {}} state={VERIFIED} getToken={token} online onCommitted={onCommitted} onStale={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "I've left this company" }));
    expect(screen.getByText(/Active referral requests there are handed back/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm I've left" }));
    expect((await screen.findByRole("alert")).textContent).toBe(continuityFailureCopy("active_referrals_require_policy"));
    expect(onCommitted).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.gap, expect.objectContaining({ method: "POST" }));
    cleanup();

    render(<EmploymentSheet open onOpenChange={() => {}} state={{ ...VERIFIED, personalLogin: "absent", canChangeEmployment: false }} getToken={token} online onCommitted={() => {}} onStale={() => {}} />);
    expect(screen.getByRole("button", { name: "Update work email" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "I've left this company" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getAllByText(/Add a personal login first/).length).toBeGreaterThan(0);
  });

  it("enters a gap idempotently after one explicit confirmation", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return reply({ ...OPERATION, state: "committed", result: { version: 1, kind: "employment_gap", state: GAP_STATE } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const onCommitted = vi.fn();
    render(<EmploymentSheet open onOpenChange={() => {}} state={VERIFIED} getToken={token} online onCommitted={onCommitted} onStale={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "I've left this company" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm I've left" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm I've left" }));
    expect(await screen.findByText(/between companies/)).toBeTruthy();
    expect(onCommitted).toHaveBeenCalledTimes(1);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).operationId);
    expect(bodies[0]).toBe(bodies[1]);
  });

  it("cancels a pending code request and closes unchanged", async () => {
    const fetchMock = vi.fn(async (url: string) => url === REFERRER_CONTINUITY_PATHS.cancel
      ? reply({ ...OPERATION, state: "cancelled" })
      : reply({ ...OPERATION, state: "pending" }));
    vi.stubGlobal("fetch", fetchMock);
    const onOpenChange = vi.fn();
    render(<EmploymentSheet open onOpenChange={onOpenChange} state={VERIFIED} getToken={token} online onCommitted={() => {}} onStale={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Update work email" }));
    fireEvent.change(screen.getByLabelText(/New work email/), { target: { value: "asha@newco.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByLabelText(/6-digit code/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(fetchMock).toHaveBeenCalledWith(REFERRER_CONTINUITY_PATHS.cancel, expect.objectContaining({ method: "POST" }));
  });
});
