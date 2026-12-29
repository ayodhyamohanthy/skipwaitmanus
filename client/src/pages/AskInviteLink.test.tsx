// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AskInviteLink from "./AskInviteLink";
import { ASK_INVITE_STATE_COPY, type AskInviteLanding } from "@shared/askInvites";
import { AskInviteApiError } from "@/components/requests/askInviteApi";

const TOKEN = "K".repeat(43);
/** D-987: the employer-policy door comes before the work-email sign-in (D-508 (5)). */
const doorHref = (path: string) => `/refer?returnTo=${encodeURIComponent(path)}`;
const { auth, flags, route, api, access } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false },
  flags: { byor: true },
  route: { token: "K".repeat(43) },
  api: { fetch: vi.fn(), claim: vi.fn() },
  access: { fetch: vi.fn() },
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: auth.isLoaded, isSignedIn: auth.isSignedIn, getToken: async () => auth.isSignedIn ? "test-token" : null }) }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return flags.byor; }, COMPANY_RESPONSE_SIGNAL: false }));
vi.mock("wouter", () => ({ useRoute: () => [true, { token: route.token }] }));
vi.mock("@/components/requests/askInviteApi", () => ({
  AskInviteApiError: class extends Error { constructor(readonly status: number, readonly code: string) { super("Invite API failure"); } },
  fetchAskInviteLanding: (...args: unknown[]) => api.fetch(...args),
  claimAskInvite: (...args: unknown[]) => api.claim(...args),
}));
vi.mock("@/components/referrer-home/referrerApi", () => ({ fetchCompanyAccess: (...args: unknown[]) => access.fetch(...args) }));
vi.mock("@/components/goal/GoalWorkEmailStepUp", async () => {
  const { useQueryClient } = await import("@tanstack/react-query");
  return {
    GoalWorkEmailStepUp: ({ access: value }: { access: { domain: string } }) => {
      const client = useQueryClient();
      return <button onClick={() => { void client.invalidateQueries(); }}>Confirm {value.domain}</button>;
    },
  };
});

const openLanding: AskInviteLanding = { state: "open", companyName: "Acme", roleTitle: "Product Designer", jobFunction: "Design", workMode: "Hybrid", location: "Mumbai", note: null, lockedFileCount: null };
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AskInviteLink /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  auth.isLoaded = true;
  auth.isSignedIn = false;
  flags.byor = true;
  route.token = TOKEN;
  api.fetch.mockReset();
  api.claim.mockReset();
  access.fetch.mockReset();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});

function goOffline() {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
  fireEvent(window, new Event("offline"));
}
function goOnline() {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  fireEvent(window, new Event("online"));
}

describe("/r/:token BYOR landing", () => {
  it("shows only public company and role facts to a signed-out visitor and uses work-email sign-in", async () => {
    api.fetch.mockResolvedValue(openLanding);
    auth.isSignedIn = false;
    renderPage();
    expect(await screen.findByRole("heading", { name: "Product Designer" })).toBeTruthy();
    expect(screen.getByText("Acme")).toBeTruthy();
    expect(screen.queryByText(/private note/i)).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
    const signIn = screen.getByRole("link", { name: "Use your company email" });
    expect(signIn.getAttribute("href")).toBe(doorHref(`/r/${TOKEN}`));
  });

  // PUBLIC-frame-brand-target (D-13000): the frame's 26px brand home link is 44px tall on a phone.
  it("gives the brand home link a 44px phone target with its href and label unchanged", async () => {
    api.fetch.mockResolvedValue(openLanding);
    renderPage();
    await screen.findByRole("heading", { name: "Product Designer" });
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toContain("g-hit");
  });

  it("keeps the signed-in claim path off the employer-policy door", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    auth.isSignedIn = true;
    renderPage();
    expect(await screen.findByRole("button", { name: "Take this referral request" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Use your company email" })).toBeNull();
    expect(document.querySelector('a[href^="/refer"]')).toBeNull();
  });

  it("shows note and locked-file count only when the server returns verified-company fields", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, note: "I have shipped design systems at scale.", lockedFileCount: 2 });
    auth.isSignedIn = true;
    renderPage();
    expect(await screen.findByText("I have shipped design systems at scale.")).toBeTruthy();
    expect(screen.getByText(/2 files stay locked until you accept/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take this referral request" })).toBeTruthy();
  });

  it("sets and cleans up runtime noindex metadata", async () => {
    api.fetch.mockResolvedValue(openLanding);
    const page = renderPage();
    await screen.findByRole("heading", { name: "Product Designer" });
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,nofollow");
    page.unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("renders unavailable without an API call when the client flag is off", async () => {
    flags.byor = false;
    renderPage();
    expect(screen.getByText(ASK_INVITE_STATE_COPY.unavailable)).toBeTruthy();
    expect(api.fetch).not.toHaveBeenCalled();
    expect(api.claim).not.toHaveBeenCalled();
  });

  it.each(["used", "expired", "revoked", "closed", "unavailable"] as const)("shows only the neutral %s state sentence", async state => {
    api.fetch.mockResolvedValue({ ...openLanding, state, note: "Do not show me", lockedFileCount: 3 });
    renderPage();
    // Wait past the loading skeleton, which is also role="status" and would otherwise match at once.
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain(ASK_INVITE_STATE_COPY[state]));
    expect(screen.queryByText("Acme")).toBeNull();
    expect(screen.queryByText("Do not show me")).toBeNull();
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
  });

  it.each([
    ["delivered", "You have this referral request. It is now in your company inbox."],
    ["held", "This referral request is held for you. No credit was available, so it has not been delivered yet."],
    ["reserved", "This referral request is reserved for you and will be delivered when you have room."],
  ] as const)("reports the real %s claim outcome", async (outcome, copy) => {
    api.fetch.mockResolvedValue({ ...openLanding, note: null, lockedFileCount: 0 });
    api.claim.mockResolvedValue(outcome);
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    expect((await screen.findByRole("status")).textContent).toContain(copy);
    expect(screen.getByRole("link", { name: "Review your referral queue" }).getAttribute("href")).toBe("/queue");
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
    expect(api.claim).toHaveBeenCalledWith(TOKEN, expect.any(Function));
  });

  it("offers referrer work-email sign-in when claim requires a verified company email", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValue(new AskInviteApiError(403, "company_email_required"));
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    expect(await screen.findByText(/Use a verified work email at Acme/)).toBeTruthy();
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
    expect(screen.getByRole("link", { name: "Sign in with your work email" }).getAttribute("href")).toBe(doorHref(`/r/${TOKEN}`));
  });

  it.each([
    [409, "link_used", "used"],
    [404, "not_available", "unavailable"],
  ] as const)("maps claim status %s to the neutral %s copy", async (status, code, state) => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValue(new AskInviteApiError(status, code));
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    expect((await screen.findByRole("status")).textContent).toContain(ASK_INVITE_STATE_COPY[state]);
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("shows the claimer-only reservation message without offering another claim", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, state: "claimed_by_you", note: null, lockedFileCount: 1 });
    auth.isSignedIn = true;
    renderPage();
    expect(await screen.findAllByText("You have this referral request. Finish it when you are ready.")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Review your referral queue" }).getAttribute("href")).toBe("/queue");
    expect(document.body.textContent).toMatch(/referral/i);
    expect(document.body.textContent).not.toMatch(/\bask\b/i);
    expect(screen.queryByRole("button", { name: "Take this referral request" })).toBeNull();
  });

  // D-057 (§0b.8b): a personal-login session that verified its work email must confirm
  // it in place and retry the same claim for the same account, never the standalone
  // code sign-in (that would make another account).
  it("confirms the work email in place when the claim needs a code, then retries the same claim", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValueOnce(new AskInviteApiError(403, "work_email_code_required")).mockResolvedValueOnce("delivered");
    access.fetch.mockResolvedValue({ verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true });
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    expect(await screen.findByRole("button", { name: "Confirm acme.com" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();

    access.fetch.mockResolvedValue({ verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: false });
    fireEvent.click(screen.getByRole("button", { name: "Confirm acme.com" }));
    expect((await screen.findByRole("status")).textContent).toContain("You have this referral request. It is now in your company inbox.");
    expect(api.claim).toHaveBeenCalledTimes(2);
  });

  it("says the link needs a verified work email when the access verdict is not verified", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValue(new AskInviteApiError(403, "work_email_code_required"));
    access.fetch.mockResolvedValue({ verified: false, domain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true });
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("This link needs a verified work email at Acme.");
    expect(screen.queryByRole("link", { name: "Sign in with your work email" })).toBeNull();
  });

  it("uses the invite company and offers a Verify your work email link for the real unverified access shape", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValue(new AskInviteApiError(403, "work_email_code_required"));
    access.fetch.mockResolvedValue({ verified: false, domain: "", companyName: null, companyInitials: null });
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This link needs a verified work email at Acme.");
    expect(alert.textContent).not.toContain("at .");
    expect(screen.getByRole("link", { name: "Verify your work email" }).getAttribute("href")).toBe(
      `/sign-in?intent=referrer&returnTo=${encodeURIComponent(`/r/${TOKEN}`)}`,
    );
  });

  it("keeps a failed work-email access read retryable instead of checking forever", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, lockedFileCount: 0 });
    api.claim.mockRejectedValue(new AskInviteApiError(403, "work_email_code_required"));
    access.fetch
      .mockRejectedValueOnce(new Error("Server error"))
      .mockRejectedValueOnce(new Error("Server error"))
      .mockResolvedValue({ verified: false, domain: "", companyName: null, companyInitials: null });
    auth.isSignedIn = true;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    const alert = await screen.findByText(/couldn.t check your work email/i, {}, { timeout: 5000 });
    expect(alert.closest('[role="alert"]')).toBeTruthy();
    expect(screen.queryByText("Checking your work email…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Verify your work email" }, { timeout: 5000 })).toBeTruthy();
    expect(access.fetch.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  // INVITE-entry-clarity (QUALITY-ten.md, D-528): an offline reader is told to
  // reconnect, never to retry a request the network cannot carry; the online
  // failure keeps its own retryable line.
  it("tells an offline reader to reconnect and offers retry only once back online", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    api.fetch.mockRejectedValue(new Error("Failed to fetch"));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/You’re offline\. Reconnect to open this referral request, then try again\./);
    expect(alert.textContent).not.toMatch(/in a moment/i);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    goOnline();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps the online load failure retryable and distinct from the offline line", async () => {
    api.fetch.mockRejectedValue(new Error("Failed to fetch"));
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t open this referral request link. Try again in a moment.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(alert.textContent).not.toMatch(/offline/i);
  });

  it("keeps a permanent link state permanent while offline: no reconnect advice, no retry", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    api.fetch.mockResolvedValue({ ...openLanding, state: "expired", note: null, lockedFileCount: null });
    renderPage();
    expect((await screen.findByRole("status")).textContent).toContain(ASK_INVITE_STATE_COPY.expired);
    expect(document.body.textContent).not.toMatch(/reconnect|offline/i);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("tells an offline reader to reconnect when taking the referral request fails, then retries online", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, note: null, lockedFileCount: 0 });
    api.claim.mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValueOnce("delivered");
    auth.isSignedIn = true;
    renderPage();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    fireEvent.click(await screen.findByRole("button", { name: "Take this referral request" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/You’re offline\. Reconnect, then take this referral request again\./);
    goOnline();
    fireEvent.click(screen.getByRole("button", { name: "Take this referral request" }));
    expect((await screen.findByRole("status")).textContent).toContain("You have this referral request. It is now in your company inbox.");
  });

  it("shows Remote once when the work mode and location are the same fact", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, workMode: "Remote", location: "Remote" });
    renderPage();
    expect(await screen.findByText("Design · Remote")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Remote · Remote/);
  });

  it("matches the duplicate fact case-insensitively and keeps both facts when they differ", async () => {
    api.fetch.mockResolvedValue({ ...openLanding, workMode: "remote", location: " Remote " });
    renderPage();
    expect(await screen.findByText("Design · remote")).toBeTruthy();
    cleanup();
    api.fetch.mockResolvedValue({ ...openLanding, workMode: "Hybrid", location: "Mumbai" });
    renderPage();
    expect(await screen.findByText("Design · Hybrid · Mumbai")).toBeTruthy();
  });
});
