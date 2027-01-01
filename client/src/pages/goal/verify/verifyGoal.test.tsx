// @vitest-environment jsdom
// D-064 / D-1002: a signed-in colleague who opens a coverage invite link lands on /verify with
// the company context and the invite code. /verify preselects the matching listed company,
// sends the invite code once in the verify-work-email body, shows the server-confirmed
// join-from-invite line and removes the invite key after a successful enrollment.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDirectoryResponse } from "@shared/companies";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import { trackClarityEvent } from "@/lib/clarity";
import Verify from "@/pages/Verify";

const { authState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const asResponse = ({ status, body }: Reply) => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });

const DIRECTORY: CompanyDirectoryResponse = {
  companies: LAUNCH_COMPANY_SEED.map(seed => ({ slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true })),
  openCount: LAUNCH_COMPANY_SEED.length,
};

const renderVerify = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Verify /></QueryClientProvider>);

/** Routes each endpoint to a queue of replies (the last reply repeats) and records the requests. */
function stubApi(routes: { send?: Reply[]; check?: Reply[]; enroll?: Reply[]; preferences?: Reply[]; profile?: Reply[]; referrerSearch?: Reply[]; inbox?: Reply[]; access?: Reply[] } = {}) {
  const calls: { path: string; body: Record<string, string> }[] = [];
  const next = (queue: Reply[] | undefined) => (queue && queue.length > 1 ? queue.shift() : queue?.[0]) ?? ok({});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    if (path === "/api/companies") return asResponse(ok(DIRECTORY));
    if (path === "/api/referrer-search/aggregate") return asResponse(ok({ aggregate: { state: "count", count: 4 } }));
    // REFER-home-reverify-context (D-33000): the company step reads the signed-in account's own work domain
    // from the existing access read when no listed company is selected.
    if (path === "/api/company-referrals/access") return asResponse(next(routes.access ?? [ok({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null })]));
    // D-3701 (REFER-verify-candidates-entry-verdict): the done panel reads the server's candidate-search verdict.
    if (path === "/api/company-referrals/access?referrerSearch=1") return asResponse(next(routes.referrerSearch ?? [ok({ verifiedCompanyAccess: true, workEmailDomain: "tcs.com", companyName: "TCS", companyInitials: "T", referrerSearchAvailable: true })]));
    if (path === "/api/work-email/otp/send") return asResponse(next(routes.send));
    if (path === "/api/work-email/otp/verify") return asResponse(next(routes.check));
    if (path === "/api/company-referrals/verify-work-email") return asResponse(next(routes.enroll));
    if (path === "/api/referrer-preferences") return asResponse(next(routes.preferences ?? [ok({ preferences: {} })]));
    if (path === "/api/profile/me") return asResponse(next(routes.profile ?? [ok({ profile: { handle: null } })]));
    // REFER-verify-waiting-requests (D-9999): the done panel reads the referrer's assigned waiting requests.
    if (path === "/api/company-referrals/inbox?scope=new") return asResponse(next(routes.inbox ?? [ok({ requests: [] })]));
    throw new Error(`unexpected ${path}`);
  }));
  return calls;
}

function enterCode(digits: string) {
  for (let i = 0; i < 6; i++) fireEvent.change(screen.getByLabelText(`Digit ${i + 1}`), { target: { value: digits[i] ?? "" } });
}

const JOINED = "You joined from an invite. The person who invited you gets one referral after their next referral request reaches a referrer. skipwait.me never pays referrers.";
const JOINED_PENDING = "You joined from an invite. Your first decision on a referral request unlocks 3 extra referral requests for the person who invited you. skipwait.me never pays referrers.";
const INVITE_KEY = "skipwait:company-coverage-invite";

/** Walks /verify with the stored coverage invite to the done panel for the given enroll reply. */
async function completeInviteVerify(enroll: Reply, options: { referrerSearch?: Reply[]; inbox?: Reply[]; preferences?: Reply[]; url?: string } = {}) {
  sessionStorage.setItem(INVITE_KEY, "cov-tcs-1");
  window.history.replaceState({}, "", options.url ?? "/verify?company=tcs.com");
  const calls = stubApi({
    send: [ok({ sent: true })],
    check: [ok({ verified: true, receipt: "receipt-invite" })],
    enroll: [enroll],
    ...options,
  });
  renderVerify();
  await screen.findAllByRole("radio");
  fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
  fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@tcs.com" } });
  fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
  await screen.findByText("Enter the code");
  enterCode("123456");
  fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
  expect(await screen.findByText("You're verified at TCS.")).toBeTruthy();
  return calls;
}

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  sessionStorage.clear();
  window.history.replaceState({}, "", "/verify");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/verify");
});

describe("REFER-coverage-invite-signed-in: /verify keeps the coverage invite", () => {
  it("preselects the company from the link and sends the stored invite code once on enrollment", async () => {
    sessionStorage.setItem(INVITE_KEY, "cov-tcs-1");
    window.history.replaceState({}, "", "/verify?company=tcs.com");
    const calls = stubApi({
      send: [ok({ sent: true })],
      check: [ok({ verified: true, receipt: "receipt-1" })],
      enroll: [ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: true, tokenCount: 1 } })],
    });
    renderVerify();
    await screen.findAllByRole("radio");
    expect(screen.getByRole("radio", { name: /TCS/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: /Wipro/ }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(screen.getByText("Your TCS email")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@tcs.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    // REFER-home-verify-inline-targets (D-1360): the code step's Change control needs a 44x44 phone hit box.
    expect(screen.getByRole("button", { name: "Change" }).className.split(/\s+/)).toContain("g-hit");
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at TCS.")).toBeTruthy();
    const enrolls = calls.filter(call => call.path === "/api/company-referrals/verify-work-email");
    expect(enrolls).toHaveLength(1);
    expect(enrolls[0]?.body).toEqual({ email: "name@tcs.com", receipt: "receipt-1", inviteCode: "cov-tcs-1" });
    expect(await screen.findByText(JOINED)).toBeTruthy();
    await waitFor(() => expect(sessionStorage.getItem(INVITE_KEY)).toBeNull());
  });

  it("sends no invite code and shows no join-from-invite line when the link carries no invite", async () => {
    window.history.replaceState({}, "", "/verify?company=tcs.com");
    const calls = stubApi({
      send: [ok({ sent: true })],
      check: [ok({ verified: true, receipt: "receipt-2" })],
      enroll: [ok({ verified: true, workEmailDomain: "tcs.com" })],
    });
    renderVerify();
    await screen.findAllByRole("radio");
    expect(screen.getByRole("radio", { name: /TCS/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@tcs.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at TCS.")).toBeTruthy();
    const enrolls = calls.filter(call => call.path === "/api/company-referrals/verify-work-email");
    expect(enrolls).toHaveLength(1);
    expect(enrolls[0]?.body).toEqual({ email: "name@tcs.com", receipt: "receipt-2" });
    expect(screen.queryByText(JOINED)).toBeNull();
    expect(vi.mocked(trackClarityEvent)).not.toHaveBeenCalled();
  });

  it("shows the v2 pending-first-decision line and not the v1 line for a pending reward", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: false, reason: "pending_first_decision" } }));
    expect(await screen.findByText(JOINED_PENDING)).toBeTruthy();
    expect(screen.queryByText(JOINED)).toBeNull();
  });

  it("keeps the v1 rewarded line and shows no pending line for a rewarded response", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: true, tokenCount: 1 } }));
    expect(await screen.findByText(JOINED)).toBeTruthy();
    expect(screen.queryByText(JOINED_PENDING)).toBeNull();
  });

  it("shows neither join-from-invite line when the reward is ineligible", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: false, reason: "ineligible" } }));
    await waitFor(() => expect(sessionStorage.getItem(INVITE_KEY)).toBeNull());
    expect(screen.queryByText(JOINED)).toBeNull();
    expect(screen.queryByText(JOINED_PENDING)).toBeNull();
    expect(screen.queryByText(/You joined from an invite/)).toBeNull();
    expect(vi.mocked(trackClarityEvent)).not.toHaveBeenCalled();
  });

  // REFER-coverage-invite-funnel-events (D-3500): verify emits its funnel step once for an invite
  // outcome, with no code, email or domain, and nothing when there is no invite outcome.
  it("emits journey_coverage_invite_verified with no identifiers for a pending-first-decision outcome", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: false, reason: "pending_first_decision" } }));
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_verified"]]);
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("cov-tcs-1");
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("tcs.com");
  });

  it("emits journey_coverage_invite_verified for the legacy rewarded outcome", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: true, tokenCount: 1 } }));
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_verified"]]);
  });

  it("ignores an unsafe company param and preselects no company (D-997)", async () => {
    window.history.replaceState({}, "", "/verify?company=not%20a%20domain");
    stubApi();
    renderVerify();
    const radios = await screen.findAllByRole("radio");
    for (const radio of radios) expect(radio.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Pick your company first")).toBeTruthy();
  });

  it("keeps the invite key when enrollment fails so the retry still carries it", async () => {
    sessionStorage.setItem(INVITE_KEY, "cov-tcs-1");
    window.history.replaceState({}, "", "/verify?company=tcs.com");
    const calls = stubApi({
      send: [ok({ sent: true })],
      check: [ok({ verified: true, receipt: "receipt-3" })],
      enroll: [{ status: 500, body: { error: "We could not verify your work email" } }, ok({ verified: true, workEmailDomain: "tcs.com", reward: { rewarded: true, tokenCount: 1 } })],
    });
    renderVerify();
    await screen.findAllByRole("radio");
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@tcs.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not verify your work email"));
    expect(sessionStorage.getItem(INVITE_KEY)).toBe("cov-tcs-1");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at TCS.")).toBeTruthy();
    expect(calls.filter(call => call.path === "/api/company-referrals/verify-work-email").map(call => call.body.inviteCode)).toEqual(["cov-tcs-1", "cov-tcs-1"]);
    await waitFor(() => expect(sessionStorage.getItem(INVITE_KEY)).toBeNull());
  });

  it("gives Suggest it a 44px phone target", async () => {
    stubApi();
    renderVerify();
    await screen.findAllByRole("radio");
    const link = screen.getByRole("link", { name: "Suggest it" });
    expect(link.getAttribute("href")).toBe("/suggest-company");
    expect(link.className).toContain("max-gdesk:min-h-11");
  });

  // D-3701 (REFER-verify-candidates-entry-verdict): the done panel reads the server's candidate-search verdict
  // before offering the entry, and an ineligible verified account never sees the entry or its 403 aggregate call.
  it("hides the candidate-search entry and makes no aggregate request when the server says the viewer cannot search", async () => {
    const calls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), {
      referrerSearch: [ok({ verifiedCompanyAccess: true, workEmailDomain: "tcs.com", companyName: "TCS", companyInitials: "T", referrerSearchAvailable: false })],
    });
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/access?referrerSearch=1")).toBe(true));
    expect(screen.queryByTestId("find-candidates-entry")).toBeNull();
    expect(calls.some(call => call.path === "/api/referrer-search/aggregate")).toBe(false);
  });

  it("shows the candidate-search entry and reads the aggregate when the server says the viewer can search", async () => {
    const calls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), {
      referrerSearch: [ok({ verifiedCompanyAccess: true, workEmailDomain: "tcs.com", companyName: "TCS", companyInitials: "T", referrerSearchAvailable: true })],
    });
    expect(await screen.findByTestId("find-candidates-entry")).toBeTruthy();
    await waitFor(() => expect(calls.some(call => call.path === "/api/referrer-search/aggregate")).toBe(true));
  });

  // REFER-verify-waiting-requests (D-9999): the done panel names a waiting request and makes /queue
  // the one primary next step when the link carried no returnTo.
  const INBOX_REQUEST = { id: 7, companyDomain: "tcs.com", jobFunction: "Engineering", status: "pending", createdAt: "2026-12-28T10:00:00.000Z" };

  it("makes Review the request the primary next step when a request is waiting and returnTo is empty", async () => {
    const calls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), { inbox: [ok({ requests: [INBOX_REQUEST] })] });
    const review = await screen.findByRole("link", { name: /Review the request/ });
    expect(review.getAttribute("href")).toBe("/queue");
    expect(review.hasAttribute("data-g-primary")).toBe(true);
    expect(screen.getByText("1 referral request is waiting for your review at TCS.")).toBeTruthy();
    const setup = screen.getByRole("link", { name: "Set up referring" });
    expect(setup.getAttribute("href")).toBe("/referrer-setup");
    expect(setup.hasAttribute("data-g-primary")).toBe(false);
    expect(calls.some(call => call.path === "/api/company-referrals/inbox?scope=new")).toBe(true);
  });

  it("keeps Set up referring as the primary when the inbox is empty or its read fails", async () => {
    const calls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), { inbox: [ok({ requests: [] })] });
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/inbox?scope=new")).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const setup = await screen.findByRole("link", { name: "Set up referring" });
    expect(setup.getAttribute("href")).toBe("/referrer-setup");
    expect(setup.hasAttribute("data-g-primary")).toBe(true);
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
    cleanup();
    const errorCalls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), { inbox: [{ status: 500, body: { error: "unavailable" } }] });
    await waitFor(() => expect(errorCalls.some(call => call.path === "/api/company-referrals/inbox?scope=new")).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const setupAfterError = await screen.findByRole("link", { name: "Set up referring" });
    expect(setupAfterError.getAttribute("href")).toBe("/referrer-setup");
    expect(setupAfterError.hasAttribute("data-g-primary")).toBe(true);
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
  });

  it("keeps an explicit safe returnTo over the queue when a request is waiting", async () => {
    const calls = await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), { url: "/verify?company=tcs.com&returnTo=%2Fsettings", inbox: [ok({ requests: [INBOX_REQUEST] })] });
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/inbox?scope=new")).toBe(true));
    const next = await screen.findByRole("link", { name: "Continue" });
    expect(next.getAttribute("href")).toBe("/settings");
    expect(next.hasAttribute("data-g-primary")).toBe(true);
    expect(screen.queryByRole("link", { name: /Review the request/ })).toBeNull();
    expect(screen.queryByText(/waiting for your review/)).toBeNull();
  });
});

describe("REFER-home-reverify-context: /verify offers the signed-in account's own work domain", () => {
  const UNLISTED = { verifiedCompanyAccess: true, workEmailDomain: "unlisted.example", companyName: null, companyInitials: null };
  const LISTED_TCS = { verifiedCompanyAccess: true, workEmailDomain: "tcs.com", companyName: "TCS", companyInitials: "T" };

  it("shows a signed-in account's unlisted work domain from the Re-verify link selected and enables Continue", async () => {
    window.history.replaceState({}, "", "/verify?company=unlisted.example&returnTo=%2Freferrer-home");
    const calls = stubApi({ access: [ok(UNLISTED)], send: [ok({ sent: true })] });
    renderVerify();
    const own = await screen.findByRole("radio", { name: /unlisted\.example/ });
    expect(own.getAttribute("aria-checked")).toBe("true");
    const continueButton = screen.getByRole("button", { name: /Continue/ });
    expect(continueButton.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(continueButton);
    expect(screen.getByText("Your unlisted.example email")).toBeTruthy();
    // Only the account's own domain is accepted: another domain is refused before any code is sent.
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@other.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText("This doesn't match unlisted.example. unlisted.example emails end in @unlisted.example.")).toBeTruthy();
    expect(calls.some(call => call.path === "/api/work-email/otp/send")).toBe(false);
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@unlisted.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    expect(calls.filter(call => call.path === "/api/work-email/otp/send")).toHaveLength(1);
  });

  it("offers the unlisted own domain selected even without a company param", async () => {
    const calls = stubApi({ access: [ok(UNLISTED)] });
    renderVerify();
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/access")).toBe(true));
    const own = await screen.findByRole("radio", { name: /unlisted\.example/ });
    expect(own.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("keeps no company selected and Continue disabled on bare /verify when the signed-in account has no work domain", async () => {
    window.history.replaceState({}, "", "/verify");
    const calls = stubApi();
    renderVerify();
    const radios = await screen.findAllByRole("radio");
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/access")).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    for (const radio of radios) expect(radio.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Pick your company first")).toBeTruthy();
  });

  it("keeps a listed company param preselected unchanged", async () => {
    window.history.replaceState({}, "", "/verify?company=tcs.com");
    stubApi({ access: [ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" })] });
    renderVerify();
    const tcs = await screen.findByRole("radio", { name: /TCS/ });
    expect(tcs.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("preselects the signed-in account's own listed company on bare /verify", async () => {
    const calls = stubApi({ access: [ok(LISTED_TCS)] });
    renderVerify();
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/access")).toBe(true));
    await waitFor(() => expect(screen.getByRole("radio", { name: /TCS/ }).getAttribute("aria-checked")).toBe("true"));
    expect(screen.getByRole("button", { name: /Continue/ }).getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("REFER-verify-result-hidden-copy: the verified-result panel states the real boundary", () => {
  it("says the work email stays hidden from seekers and the name and title show only after acceptance", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }));
    const copy = document.body.textContent ?? "";
    expect(copy).toContain("Your work email stays hidden from seekers; they see your name and title only after you accept one.");
    expect(copy).not.toMatch(/name and address/i);
    expect(copy).not.toMatch(/stay hidden until you accept one/i);
  });
});

describe("REFER-verify-done-return: the done panel keeps the carried return link when the referral-preferences read fails", () => {
  const PREFERENCES_FAILED: Reply = { status: 500, body: { error: "We could not load your referrer settings." } };

  it("keeps the waiting-request return link beside the error and Try again", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), {
      url: "/verify?company=tcs.com&returnTo=%2Freferrer%3Frequest%3D901",
      preferences: [PREFERENCES_FAILED],
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your referrer settings.");
    const review = screen.getByRole("link", { name: /Review the request/ });
    expect(review.getAttribute("href")).toBe("/referrer?request=901");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps the conversation return link beside the error and Try again", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), {
      url: "/verify?company=tcs.com&returnTo=%2Fconversation%2F9%3Ffrom%3Dinbox",
      preferences: [PREFERENCES_FAILED],
    });
    await screen.findByRole("alert");
    const conversation = screen.getByRole("link", { name: /Open the conversation/ });
    expect(conversation.getAttribute("href")).toBe("/conversation/9?from=inbox");
  });

  it("keeps the no-returnTo error branch as today: Try again only, no invented destination", async () => {
    await completeInviteVerify(ok({ verified: true, workEmailDomain: "tcs.com" }), { preferences: [PREFERENCES_FAILED] });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your referrer settings.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Set up referring" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Go to referrer home" })).toBeNull();
  });
});

describe("REFER-unlisted: /verify offers a carried unlisted company domain", () => {
  it("offers an unlisted ?company= domain selected and redeems the coverage invite after verifying at it", async () => {
    sessionStorage.setItem(INVITE_KEY, "cov-unlisted-1");
    window.history.replaceState({}, "", "/verify?company=unlisted.example");
    const calls = stubApi({
      send: [ok({ sent: true })],
      check: [ok({ verified: true, receipt: "receipt-unlisted" })],
      enroll: [ok({ verified: true, workEmailDomain: "unlisted.example", reward: { rewarded: true, tokenCount: 1 } })],
    });
    renderVerify();
    const option = await screen.findByRole("radio", { name: /unlisted\.example/ });
    expect(option.getAttribute("aria-checked")).toBe("true");
    const continueButton = screen.getByRole("button", { name: /Continue/ });
    expect(continueButton.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(continueButton);
    expect(screen.getByText("Your unlisted.example email")).toBeTruthy();
    expect(screen.getByLabelText(/Work email/).getAttribute("placeholder")).toBe("you@unlisted.example");
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@other.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    expect(await screen.findByText("This doesn't match unlisted.example. unlisted.example emails end in @unlisted.example.")).toBeTruthy();
    expect(calls.some(call => call.path === "/api/work-email/otp/send")).toBe(false);
    fireEvent.change(screen.getByLabelText(/Work email/), { target: { value: "name@unlisted.example" } });
    fireEvent.click(screen.getByRole("button", { name: /Send code/ }));
    await screen.findByText("Enter the code");
    enterCode("123456");
    fireEvent.click(screen.getByRole("button", { name: /Verify/ }));
    expect(await screen.findByText("You're verified at unlisted.example.")).toBeTruthy();
    const enrolls = calls.filter(call => call.path === "/api/company-referrals/verify-work-email");
    expect(enrolls).toHaveLength(1);
    expect(enrolls[0]?.body).toEqual({ email: "name@unlisted.example", receipt: "receipt-unlisted", inviteCode: "cov-unlisted-1" });
    await waitFor(() => expect(sessionStorage.getItem(INVITE_KEY)).toBeNull());
  });

  it("defaults to the carried unlisted company and keeps both it and the account's own listed company selectable", async () => {
    window.history.replaceState({}, "", "/verify?company=unlisted.example");
    const calls = stubApi({ access: [ok({ verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" })] });
    renderVerify();
    const carried = await screen.findByRole("radio", { name: /unlisted\.example/ });
    await waitFor(() => expect(calls.some(call => call.path === "/api/company-referrals/access")).toBe(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(carried.getAttribute("aria-checked")).toBe("true");
    const wipro = screen.getByRole("radio", { name: /Wipro/ });
    expect(wipro.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(wipro);
    expect(wipro.getAttribute("aria-checked")).toBe("true");
    expect(carried.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(carried);
    expect(carried.getAttribute("aria-checked")).toBe("true");
  });

  it("filters the carried option with the company search like the listed cards", async () => {
    window.history.replaceState({}, "", "/verify?company=unlisted.example");
    stubApi();
    renderVerify();
    await screen.findByRole("radio", { name: /unlisted\.example/ });
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "wipro" } });
    expect(screen.queryByRole("radio", { name: /unlisted\.example/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /Wipro/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search companies"), { target: { value: "unlisted" } });
    expect(screen.getByRole("radio", { name: /unlisted\.example/ })).toBeTruthy();
  });
});
