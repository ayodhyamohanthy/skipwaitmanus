// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the settings continuity block states the personal-login status and the
// private record, never fabricates a zero while checking/offline, and AccountSection keeps exactly one
// black primary, restores trigger focus on close and reads no continuity data while the switch is off.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ContinuityContract from "@shared/referrerContinuity";
import { REFERRER_CONTINUITY_PATHS, type ContinuityState } from "@shared/referrerContinuity";
import { ReferrerContinuityPanel } from "./ReferrerContinuityPanel";
import AccountSection from "@/pages/goal/settings/AccountSection";

const { auth, flags, feed } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, userId: "u1", getToken: vi.fn().mockResolvedValue("t") },
  flags: { personal: true, employment: false },
  feed: { state: null as unknown, calls: [] as string[] },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@shared/referrerContinuity", async importOriginal => ({
  ...await importOriginal<typeof ContinuityContract>(),
  get REFERRER_CONTINUITY_ENABLED() { return flags.personal; },
  get REFERRER_EMPLOYMENT_CHANGE_ENABLED() { return flags.employment; },
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/pages/goal/settings/accountPanels", () => ({
  SessionsPanel: () => <div>sessions panel</div>,
  DeleteAccountPanel: () => <div>delete panel</div>,
}));

const VERIFIED_STATE: ContinuityState = {
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 2, canChangeEmployment: true,
  history: { acceptedCount: 5, referredCount: 2 },
};
const ABSENT_STATE: ContinuityState = { ...VERIFIED_STATE, personalLogin: "absent", canChangeEmployment: false, history: { acceptedCount: 3, referredCount: 1 } };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;

function renderAccount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AccountSection getToken={async () => "t"} online /></QueryClientProvider>);
}

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true; auth.userId = "u1";
  flags.personal = true; flags.employment = false;
  feed.state = ABSENT_STATE;
  feed.calls.length = 0;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    feed.calls.push(url);
    if (url === REFERRER_CONTINUITY_PATHS.state) return reply(feed.state);
    if (url === "/api/company-referrals/access") return reply({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC" });
    return reply({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("ReferrerContinuityPanel", () => {
  it("shows personal-login status and real private totals with no primary action of its own", () => {
    render(<ReferrerContinuityPanel status={{ status: "ready", state: VERIFIED_STATE, refreshing: false, retry: vi.fn() }} />);
    expect(screen.getByText("Personal login · Added")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(document.querySelector("[data-g-primary]")).toBeNull();
  });

  it("offers a ghost retry on error and a plain offline line, never a fabricated zero", () => {
    const retry = vi.fn();
    const { rerender } = render(<ReferrerContinuityPanel status={{ status: "error", code: "provider_unavailable", retrying: false, retry }} />);
    expect(screen.getByRole("alert").textContent).toContain("could not load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(<ReferrerContinuityPanel status={{ status: "offline" }} />);
    expect(screen.getByRole("status").textContent).toContain("offline");
    expect(screen.queryByText("0")).toBeNull();
  });

  it("renders nothing while the switch is off or signed out", () => {
    const { container, rerender } = render(<ReferrerContinuityPanel status={{ status: "disabled" }} />);
    expect(container.textContent).toBe("");
    rerender(<ReferrerContinuityPanel status={{ status: "signed-out" }} />);
    expect(container.textContent).toBe("");
  });
});

describe("AccountSection continuity next step", () => {
  it("reads nothing and keeps the existing work-email step while the switch is off", async () => {
    flags.personal = false;
    renderAccount();
    expect(await screen.findByText("Switch to Job Referrer mode")).toBeTruthy();
    expect(screen.queryByText("Your referral record")).toBeNull();
    expect(feed.calls).not.toContain(REFERRER_CONTINUITY_PATHS.state);
  });

  it("chooses one next step for an absent personal login, opens the sheet and restores focus on Escape", async () => {
    renderAccount();
    expect(await screen.findByText("Keep your referral record")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("3").length).toBeGreaterThan(0));
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    expect(screen.getByText("Personal login · Not added yet")).toBeTruthy();
    const trigger = screen.getByRole("button", { name: "Add a personal login" });
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Add a personal login" })).toBeTruthy();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("shows an honest error with a primary retry instead of a fabricated record", async () => {
    feed.state = null;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === REFERRER_CONTINUITY_PATHS.state) return reply({ version: 1, code: "provider_unavailable", retryAfterSeconds: null }, 503);
      if (url === "/api/company-referrals/access") return reply({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "AC" });
      return reply({}, 404);
    }));
    renderAccount();
    expect(await screen.findByText("Try again")).toBeTruthy();
    expect(screen.getByText("We could not check your personal login or record. Nothing was changed.")).toBeTruthy();
    expect(screen.queryByText("Your referral record")).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  it("offers the employment action only when the employment switch is on, with one primary", async () => {
    feed.state = VERIFIED_STATE;
    flags.employment = true;
    renderAccount();
    expect(await screen.findByText("Update your work email")).toBeTruthy();
    expect(screen.getByText("Personal login · Added")).toBeTruthy();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Update your work email" }));
    expect(await screen.findByRole("dialog", { name: "Your work details" })).toBeTruthy();
    expect(screen.getByText(/old company's requests ends/)).toBeTruthy();
  });

  it("keeps employer controls absent while REFERRER_EMPLOYMENT_CHANGE_ENABLED is off", async () => {
    feed.state = VERIFIED_STATE;
    flags.employment = false;
    renderAccount();
    expect(await screen.findByText("Personal login · Added")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update your work email/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /I've left this company/ })).toBeNull();
    expect(await screen.findByText("Switch to Job Referrer mode")).toBeTruthy();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
  });

  it("shows only a disabled commit while offline", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    renderAccount();
    expect(await screen.findByText(/You're offline/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect to continue" }).getAttribute("aria-disabled")).toBe("true");
    expect(feed.calls).not.toContain(REFERRER_CONTINUITY_PATHS.state);
  });
});
