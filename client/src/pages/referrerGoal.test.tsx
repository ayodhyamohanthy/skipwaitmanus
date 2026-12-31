// @vitest-environment jsdom
// D-048-K-referrer: goal-only defaults for /referrer and /referrer/impact,
// preserving work-email OTP, setup, capacity and private impact contracts.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Referrer from "./Referrer";
import ReferrerImpact from "./ReferrerImpact";
// Warm real chunks; these component contracts still mount the lazy route entrypoints.
import "./goal/referrer/GoalReferrer";
import "./goal/referrer/GoalReferrerImpact";
import { referDoorHref } from "@/lib/referrerSignIn";

const { authState, userState, go, search } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: null as null | { primaryEmailAddress?: { emailAddress?: string } } },
  go: vi.fn(),
  search: { value: "" },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => userState, SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children ?? "Sign in"}</button> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", go],
  useSearch: () => search.value,
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });
const ACCESS = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
const CODE_REQUIRED = { ...ACCESS, codeRequired: true };
const UNVERIFIED = { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
const PREFS = { preferences: { referralCapacity: 3, preferAreas: ["Design"], referrerVisibility: "anon", notifyNewAsk: true, paused: false } };
const renderWithQuery = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
function stubWorkspace(impactSummary?: unknown, preferences: unknown = PREFS) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/access")) return ok(ACCESS);
    if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok({ preferences: { referralCapacity: 4, preferAreas: ["Design"], paused: false } });
    if (path.endsWith("/referrer-preferences")) return ok(preferences);
    if (path.endsWith("/api/referrer/impact-summary")) return ok(impactSummary ?? { acceptedReferrals: 2, introductions: 2, activeConversations: 1, outcomesShared: 1, pendingRequests: 1, declinedRequests: 0, unreadMessages: 3, recentAccepted: [{ id: 9, companyDomain: "acme.com", acceptedAt: new Date(Date.now() - 86400000).toISOString() }] });
    if (path.includes("/api/company-referrals/inbox")) return fail(403, { error: "Verify your work email to view private company requests." });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  authState.isLoaded = true; authState.isSignedIn = true; userState.user = null;
  search.value = "";
  window.sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); go.mockClear(); });

describe("Goal-only referrer defaults", () => {
  it("renders the goal workspace without a surface override", async () => {
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(document.querySelector(".referrer-workspace")).toBeNull();
  });

  it("renders goal impact without a surface override", async () => {
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<ReferrerImpact />);
    expect(await screen.findByRole("link", { name: "Sign in with work email" })).toBeTruthy();
    expect(document.querySelector(".impact-zero")).toBeNull();
  });
});

describe("Goal /referrer workspace", () => {
  it("opens no sign-in dialog for signed-out visitors and links the next step to the door (D-973)", async () => {
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Work email")).toBeNull();
    expect(screen.getByRole("link", { name: /Preview incoming referral requests/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
  });

  it.each([
    "company=acme&invite=abc123",
    "request=901",
    "setup=work-email",
    "returnTo=/post-opportunity",
  ])("keeps the deep link %s on the door return target (D-973)", async query => {
    search.value = query;
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    const expected = `/refer?returnTo=${encodeURIComponent(`/referrer?${query}`)}`;
    expect(screen.getByRole("link", { name: /Preview incoming referral requests/ }).getAttribute("href")).toBe(expected);
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe(expected);
  });

  it("sends the signed-out capacity panel's Use company email control to the door (D-973)", async () => {
    search.value = "view=setup";
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Protect your time.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Use company email/ }));
    expect(go).toHaveBeenCalledWith("/refer?returnTo=%2Freferrer%3Fview%3Dsetup");
  });

  it("makes the page behind the setup dialog inert and returns focus to the opener (D-1094)", async () => {
    authState.isSignedIn = true;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    const setupCta = await screen.findByRole("button", { name: /Set up as a referrer/ });
    fireEvent.click(setupCta);
    const dialog = await screen.findByRole("dialog");
    expect(setupCta.closest("[inert], [aria-hidden='true']")).toBeTruthy();
    expect(dialog.closest("[inert], [aria-hidden='true']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(setupCta);
  });

  it("tells the referrer on setup step 0 the truthful after-accept boundary (D-900000000000000000000000)", async () => {
    stubWorkspace();
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Your private profile.")).toBeTruthy();
    expect(within(dialog).getByText(/name and title only after you accept/i)).toBeTruthy();
    expect(within(dialog).getByText(/work email never appears to them/i)).toBeTruthy();
    expect(within(dialog).queryByText(/Seekers see the company, not who refers/i)).toBeNull();
    expect(within(dialog).queryByText(/not who refers/i)).toBeNull();
  });

  it("opens the work-email step directly for ?setup=work-email links when signed in", async () => {
    search.value = "setup=work-email";
    authState.isSignedIn = true;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("REFERRER SETUP · 2 OF 3")).toBeTruthy();
    expect(screen.getByText("Verify work email.")).toBeTruthy();
    const setupDialog = screen.getByRole("dialog", { name: "Verify work email." });
    expect(within(setupDialog).queryByRole("button", { name: /^Close sign[ -]in$/i })).toBeNull();
    fireEvent.click(within(setupDialog).getByRole("button", { name: "Close setup" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set up as a referrer" }));
  });

  it("sends a signed-in account without a verified domain to /verify from the setup dialog", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/access")) return ok(UNVERIFIED);
      if (path.endsWith("/referrer-preferences")) return ok(PREFS);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    const link = await screen.findByRole("link", { name: /Verify with a one-time code/ });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/verify-work-email"))).toBe(false);
  });

  it("makes the page behind the setup dialog inert and returns focus to the opener on close", async () => {
    stubWorkspace();
    renderWithQuery(<Referrer />);
    const setupCta = await screen.findByRole("button", { name: /Set up as a referrer/ });
    fireEvent.click(setupCta);
    const dialog = await screen.findByRole("dialog");
    expect(setupCta.closest("[inert], [aria-hidden='true']")).toBeTruthy();
    expect(dialog.closest("[inert], [aria-hidden='true']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close setup" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(setupCta);
  });

  it("shows the in-session work-email step-up in the setup dialog for a code_required session", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/access")) return ok(CODE_REQUIRED);
      if (path.endsWith("/referrer-preferences") && init?.method === "PUT") return ok(PREFS);
      if (path.endsWith("/referrer-preferences")) return ok(PREFS);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Set up as a referrer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(within(dialog).getByLabelText("Work email")).toBeTruthy();
    expect(within(dialog).queryByText("Your private profile.")).toBeNull();
    expect(within(dialog).queryByText("Choose your lane.")).toBeNull();
    expect(within(dialog).queryByText(/REFERRER SETUP · /)).toBeNull();
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences"))).toBe(false);
    expect(fetchMock.mock.calls.some(call => call[1]?.method === "PUT")).toBe(false);
  });

  it("opens the step-up, not the verify step, for a signed-in ?setup=work-email link in a code_required session", async () => {
    search.value = "setup=work-email";
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/access")) return ok(CODE_REQUIRED);
      if (path.endsWith("/referrer-preferences")) return ok(PREFS);
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Confirm you still work at Acme with a code to your work email.")).toBeTruthy();
    expect(within(dialog).queryByText("Verify work email.")).toBeNull();
    expect(within(dialog).queryByText(/REFERRER SETUP · 2 OF 3/)).toBeNull();
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences"))).toBe(false);
  });

  it("shows a retryable access error inside the setup dialog and never fetches settings", async () => {
    const fetchMock = vi.fn(async (_url: string) => { throw new TypeError("Failed to fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("We could not check your verification.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Set up as a referrer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("We could not check your verification.")).toBeTruthy();
    const retry = within(dialog).getByRole("button", { name: "Try again" });
    const before = fetchMock.mock.calls.length;
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences"))).toBe(false);
  });

  it("shows a loading state inside the setup dialog while the verdict is in flight", async () => {
    const fetchMock = vi.fn((url: string) => (String(url).endsWith("/access") ? new Promise(() => {}) : Promise.resolve(ok({}))));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(await screen.findByTestId("goal-skeleton-rows")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Set up as a referrer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(within(dialog).queryByText("Your private profile.")).toBeNull();
    expect(within(dialog).queryByText("Verify work email.")).toBeNull();
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences"))).toBe(false);
  });

  it("shows verification as done and saves the chosen lane through the real preferences contract", async () => {
    const fetchMock = stubWorkspace();
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByText(/Verified ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Choose your lane.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT" && String(call[1]?.body).includes('"preferAreas"'))).toBeTruthy();
  });

  it("shows the monthly capacity control in step 2 and saves the chosen capacity with the lane", async () => {
    const fetchMock = stubWorkspace();
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByText(/Verified ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Choose your lane.")).toBeTruthy();
    expect(screen.getByText("Pick the main kind of role you can assess and how many referral requests you want to receive.")).toBeTruthy();
    const capacity = screen.getByRole("slider", { name: "Monthly referral capacity" }) as HTMLInputElement;
    expect(capacity.value).toBe("3");
    expect(capacity.min).toBe("1");
    expect(capacity.max).toBe("15");
    expect(screen.getByText("3 referral requests each month")).toBeTruthy();
    fireEvent.change(capacity, { target: { value: "7" } });
    expect(screen.getByText("7 referral requests each month")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const put = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT");
    expect(put).toBeTruthy();
    const body = JSON.parse(String(put?.[1]?.body));
    expect(body.referralCapacity).toBe(7);
    expect(body.preferAreas).toEqual(["Design"]);
  });

  it("shows a saved capacity other than 3 before any change and does not overwrite it", async () => {
    const savedSix = { preferences: { ...PREFS.preferences, referralCapacity: 6 } };
    const fetchMock = stubWorkspace(undefined, savedSix);
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByText(/Verified ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Choose your lane.")).toBeTruthy();
    const capacity = screen.getByRole("slider", { name: "Monthly referral capacity" }) as HTMLInputElement;
    expect(capacity.value).toBe("6");
    expect(screen.getByText("6 referral requests each month")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const put = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT");
    expect(put).toBeTruthy();
    const body = JSON.parse(String(put?.[1]?.body));
    expect(body.referralCapacity).toBe(6);
  });

  it("shows the goal overview with one black commit and a quiet impact link for signed-in visitors", async () => {
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.getByText("Your next step")).toBeTruthy();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Set up as a referrer/ }).hasAttribute("data-g-primary")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Preview incoming referral requests/ }));
    expect(go).toHaveBeenCalledWith("/queue");
    expect(screen.getByRole("link", { name: /private impact/i }).getAttribute("href")).toBe("/referrer/impact");
    expect(screen.queryByRole("tab", { name: /impact/i })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("keeps a company-domain session behind the server verdict and never reads the inbox", async () => {
    userState.user = { primaryEmailAddress: { emailAddress: "rahul@acme.com" } };
    const fetchMock = vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe("/verify");
    expect(screen.queryByText("Help when the fit feels right.")).toBeNull();
    expect(fetchMock.mock.calls.every(call => !String(call[0]).includes("/api/company-referrals/inbox"))).toBe(true);
  });

  it("carries the waiting request from the verify gate into /verify as a safe returnTo", async () => {
    search.value = "request=901";
    const fetchMock = vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%3Frequest%3D901");
  });

  it("keeps the company and the waiting request on the verify gate link", async () => {
    search.value = "company=acme.com&request=901";
    const fetchMock = vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe("/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901");
  });

  it("keeps the verify gate link unchanged when the request is not a positive safe integer", async () => {
    search.value = "request=0";
    const fetchMock = vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    const link = await screen.findByRole("link", { name: /Verify your work email/ });
    expect(link.getAttribute("href")).toBe("/verify");
  });

  it("admits a personal-email session on the server verdict alone", async () => {
    userState.user = { primaryEmailAddress: { emailAddress: "rahul@gmail.com" } };
    const fetchMock = stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes("/api/company-referrals/inbox"))).toBe(true);
  });

  it("tells an invited referrer what the inviter earns in referral words only", async () => {
    window.sessionStorage.setItem("skipwait:employee-sign-in-email", "new@acme.com");
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/access")) return ok(ACCESS);
      if (path.endsWith("/verify-work-email") && init?.method === "POST") return ok({ verified: true, workEmailDomain: "acme.com", reward: { rewarded: true } });
      if (path.includes("/api/company-referrals/inbox")) return fail(403, { error: "Verify your work email to view private company requests." });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<Referrer />);
    expect(await screen.findByText(/one referral after their next referral request reaches a referrer/)).toBeTruthy();
    expect(screen.queryByText(/credit/i)).toBeNull();
    expect(screen.queryByText(/\bask\b/i)).toBeNull();
  });

  it("shows a checking skeleton, never the verify gate, while the server verdict is in flight", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).endsWith("/access") ? new Promise(() => {}) : Promise.resolve(ok({})))));
    renderWithQuery(<Referrer />);
    expect(await screen.findByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(screen.queryByText("Help when the fit feels right.")).toBeNull();
    expect(screen.queryByRole("link", { name: /Verify your work email/ })).toBeNull();
  });

  it("offers a retry, never the verify gate, when the verdict check fails offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("We could not check your verification.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Verify your work email/ })).toBeNull();
  });

  it("saves capacity settings through the real preferences write on the setup view", async () => {
    search.value = "view=setup";
    const fetchMock = stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Protect your time.")).toBeTruthy();
    expect(await screen.findByDisplayValue("Acme")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/referrer-preferences") && call[1]?.method === "PUT")).toBeTruthy());
    expect(await screen.findByText(/SETTINGS SAVED/)).toBeTruthy();
  });

  it("gives the setup selects and capacity sliders the phone target sizes (D-1364)", async () => {
    search.value = "view=setup";
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Protect your time.")).toBeTruthy();
    expect(await screen.findByDisplayValue("Acme")).toBeTruthy();
    expect(screen.getByLabelText("Company").className).toContain("max-gdesk:h-12");
    expect(screen.getByLabelText("Work function").className).toContain("max-gdesk:h-12");
    expect(screen.getByRole("slider").className).toContain("max-gdesk:h-11");
    cleanup();
    search.value = "";
    renderWithQuery(<Referrer />);
    fireEvent.click(await screen.findByRole("button", { name: /Set up as a referrer/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Continue/ }));
    expect(await screen.findByText(/Verified ·/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(await screen.findByText("Choose your lane.")).toBeTruthy();
    expect(screen.getByLabelText("Function").className).toContain("max-gdesk:h-12");
    expect(screen.getByRole("slider", { name: "Monthly referral capacity" }).className).toContain("max-gdesk:h-11");
  });
});

describe("REFER-coverage-invite-signed-out: a valid coverage invite shows the invitation on the signed-out page", () => {
  const INVITE = "company=acme.com&invite=abc123";
  const DOOR = `/refer?returnTo=${encodeURIComponent(`/referrer?${INVITE}`)}`;

  it("renders the invitation banner and a verify-work-email next step naming the company, keeping the door href", async () => {
    search.value = INVITE;
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    const banner = await screen.findByRole("region", { name: "Strengthen private coverage at acme.com" });
    expect(banner.textContent).toContain("A colleague at acme.com invited you to verify your work email and choose whether to help. Your work email never appears to job seekers; they see your name and title only after you accept.");
    expect(screen.getAllByRole("region", { name: "Strengthen private coverage at acme.com" })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /Preview incoming referral requests/ })).toBeNull();
    expect(screen.getByText("Help at acme.com, on your terms.")).toBeTruthy();
    expect(screen.getByText(/Verify your work email at acme.com to choose whether to help with referral requests there/)).toBeTruthy();
    const next = screen.getByRole("link", { name: /Verify your work email at acme.com/ });
    expect(next.getAttribute("href")).toBe(DOOR);
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe(DOOR);
    expect(screen.queryByText("Help when the fit feels right.")).toBeNull();
  });

  it("renders the invitation banner and a company next step for the company-only colleague invite link (D-2901)", async () => {
    search.value = "company=acme.com";
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    const banner = await screen.findByRole("region", { name: "Strengthen private coverage at acme.com" });
    expect(banner.textContent).toContain("A colleague at acme.com invited you to verify your work email and choose whether to help. Your work email never appears to job seekers; they see your name and title only after you accept.");
    expect(screen.getAllByRole("region", { name: "Strengthen private coverage at acme.com" })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: /Preview incoming referral requests/ })).toBeNull();
    expect(screen.getByText("Help at acme.com, on your terms.")).toBeTruthy();
    expect(screen.getByText(/Verify your work email at acme.com to choose whether to help with referral requests there/)).toBeTruthy();
    const next = screen.getByRole("link", { name: /Verify your work email at acme.com/ });
    expect(next.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com");
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com");
    expect(screen.queryByText("Help when the fit feels right.")).toBeNull();
  });

  it.each([
    ["bare /referrer", ""],
    ["a company with no dot", "company=acme&invite=abc123"],
    ["an unsafe company value", "company=javascript:alert(1)&invite=abc123"],
    ["an invite code with a slash", "company=acme.com&invite=bad%2Fcode"],
  ])("keeps the generic signed-out page for %s", async (_label, query) => {
    search.value = query;
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Strengthen private coverage/ })).toBeNull();
    expect(screen.queryByText(/Verify your work email at/)).toBeNull();
    const expected = referDoorHref(`/referrer${query ? `?${query}` : ""}`);
    expect(screen.getByRole("link", { name: /Preview incoming referral requests/ }).getAttribute("href")).toBe(expected);
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe(expected);
  });

  it("keeps the banner once on the signed-in unverified gate and never duplicates it", async () => {
    search.value = INVITE;
    authState.isSignedIn = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({}))));
    renderWithQuery(<Referrer />);
    const banner = await screen.findByRole("region", { name: "Strengthen private coverage at acme.com" });
    expect(banner.textContent).toContain("A colleague at acme.com invited you to verify your work email and choose whether to help.");
    expect(screen.getAllByRole("region", { name: "Strengthen private coverage at acme.com" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Verify your work email/ }).getAttribute("href")).toBe("/verify?company=acme.com");
  });

  it("leaves the signed-in verified overview generic even when the URL carries an invite", async () => {
    search.value = INVITE;
    authState.isSignedIn = true;
    stubWorkspace();
    renderWithQuery(<Referrer />);
    expect(await screen.findByText("Help when the fit feels right.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /Strengthen private coverage/ })).toBeNull();
    expect(screen.queryByText("Help at acme.com, on your terms.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Preview incoming referral requests/ }));
    expect(go).toHaveBeenCalledWith("/queue");
  });
});

describe("Goal /referrer/impact", () => {
  it("keeps impact behind the work-email door when signed out", async () => {
    authState.isSignedIn = false;
    stubWorkspace();
    renderWithQuery(<ReferrerImpact />);
    expect(await screen.findByText("Sign in with your work email to see your referral impact.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toBe(referDoorHref("/referrer/impact"));
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("sends a signed-in unverified referrer to the in-portal work-email enrollment at /verify", async () => {
    const fetchMock = vi.fn(async (url: string) => (String(url).endsWith("/access") ? ok(UNVERIFIED) : ok({})));
    vi.stubGlobal("fetch", fetchMock);
    renderWithQuery(<ReferrerImpact />);
    const link = await screen.findByRole("link", { name: /Add work email/ });
    expect(link.getAttribute("href")).toBe("/verify?returnTo=%2Freferrer%2Fimpact");
    expect(link.getAttribute("href")).not.toContain("/sign-in");
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes("/api/referrer/impact-summary"))).toBe(false);
  });

  it("shows the private stats and never-paid line for a verified referrer", async () => {
    stubWorkspace();
    renderWithQuery(<ReferrerImpact />);
    expect(await screen.findByText("Your private impact at a glance.")).toBeTruthy();
    expect(screen.getByText("ONLY YOU CAN SEE THIS")).toBeTruthy();
    expect(screen.getByText(/never pays referrers/)).toBeTruthy();
    expect(screen.getByText("referrals accepted")).toBeTruthy();
    expect(screen.getByText("acme.com")).toBeTruthy();
    expect(screen.getByText(/Accepted yesterday/)).toBeTruthy();
    expect(screen.queryByText(/credit/i)).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("shows the zero state without an invented scoreboard", async () => {
    stubWorkspace({ acceptedReferrals: 0, introductions: 0, activeConversations: 0, outcomesShared: 0, pendingRequests: 0, declinedRequests: 0, unreadMessages: 0, recentAccepted: [] });
    renderWithQuery(<ReferrerImpact />);
    expect(await screen.findByText("No invented scoreboards.")).toBeTruthy();
    expect(screen.getByText(/never rank generosity/)).toBeTruthy();
  });

  it("renders a retryable error when the access check fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(503, { error: "We could not check your work-email verification." })));
    renderWithQuery(<ReferrerImpact />);
    expect(await screen.findByText("We could not check your verification.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Verify your work email.")).toBeNull();
  });
});
