// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UnifiedInbox from "./UnifiedInbox";
// Resolve the route's dependencies before testing inbox behavior through its lazy wrapper.
import "./goal/inbox/GoalInbox";

const { authState, userState } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token"), openSignIn: vi.fn() },
  userState: { user: null as unknown },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => userState,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ASKING = [{ id: 11, title: "Product Designer", companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "approved", referrerId: 9, queueStatus: null, referrerMessage: null, unreadMessageCount: 2, updatedAt: ago(3600000) }];
// candidateName is not part of the real inbox payload; it is here to prove the list never renders seeker identity.
const REFERRING_NEW = [{ id: 21, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", unreadMessageCount: 0, updatedAt: ago(7200000), candidateName: "Rahul Kumar" }];
const REFERRING_DONE = [{ id: 22, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "approved", unreadMessageCount: 0, updatedAt: ago(9000000) }];

const WORK_USER = { id: "41", emailAddresses: [{ emailAddress: "r@wipro.com", verification: { status: "verified" } }] };
const PERSONAL_USER = { id: "42", emailAddresses: [{ emailAddress: "r@gmail.com", verification: { status: "verified" } }] };

// The server's verified-referrer verdict (GET /api/company-referrals/access) decides the referring side.
const VERIFIED_ACCESS = { body: { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" } };
const UNVERIFIED_ACCESS = { body: { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } };

type Reply = { status?: number; body: unknown } | "network";
let replies: { access: Reply; mine: Reply; fresh: Reply; done: Reply };
// BUG-2077: the referring side's one call (/api/referrer/home-bundle?parts=inbox), answered from the same replies: the
// verdict, and both lists only for a verified account (an errored list is missing, so the page reads it separately).
function bundleReply(): Reply {
  const { access, fresh, done } = replies;
  if (access === "network" || (access.status ?? 200) >= 400) return access;
  const verified = (access.body as { verifiedCompanyAccess?: boolean }).verifiedCompanyAccess === true;
  const list = (reply: Reply) => (verified && reply !== "network" && (reply.status ?? 200) < 400 ? reply.body : null);
  return { body: { access: access.body, inboxNew: list(fresh), inboxSaved: { requests: [] }, inboxCompleted: list(done), failed: [] } };
}
const fetchMock = vi.fn(async (url: string) => {
  const key = String(url).endsWith("/access") ? "access" : String(url).endsWith("/mine") ? "mine" : String(url).includes("home-bundle") ? "bundle" : String(url).includes("scope=new") ? "fresh" : String(url).includes("scope=completed") ? "done" : null;
  const reply: Reply = key === "bundle" ? bundleReply() : key ? replies[key] : { body: {} };
  if (reply === "network") throw new TypeError("Failed to fetch");
  const status = reply.status ?? 200;
  return { ok: status < 400, status, url: String(url), json: async () => reply.body };
});

function stubAll(mine: unknown[], fresh: unknown[], done: unknown[]) {
  replies = { access: VERIFIED_ACCESS, mine: { body: { requests: mine } }, fresh: { body: { requests: fresh } }, done: { body: { requests: done } } };
}

function renderInbox() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  return render(<QueryClientProvider client={client}><UnifiedInbox /></QueryClientProvider>);
}

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = true;
  authState.openSignIn.mockReset();
  userState.user = WORK_USER;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("UnifiedInbox", () => {
  it("lists asking threads with unread state linking to the thread", async () => {
    stubAll(ASKING, [], []);
    renderInbox();
    const row = await screen.findByRole("link", { name: /^Your referrer · Wipro\s*Accepted\s*Product Designer.*, 2 unread$/ });
    expect(row.hasAttribute("aria-label")).toBe(false);
    expect(row.getAttribute("href")).toBe("/conversation/11");
    expect(row.textContent).toContain("2 new messages");
  });

  it("shows referring threads with hidden seeker identity, never names", async () => {
    stubAll([], REFERRING_NEW, []);
    renderInbox();
    const row = await screen.findByRole("link", { name: /^Seeker · identity hidden.*New referral request/ });
    expect(within(row).getByText("Seeker · identity hidden")).toBeTruthy();
    expect(within(row).getByText("New referral request")).toBeTruthy();
    expect(within(row).getByText(/New referral request to review/)).toBeTruthy();
    expect(row.getAttribute("href")).toBe("/conversation/21?from=inbox");
    expect(document.body.textContent).not.toContain("Rahul");
  });

  it("marks accepted referring threads as identity shared without inventing a name", async () => {
    stubAll([], [], REFERRING_DONE);
    renderInbox();
    expect(await screen.findByText("Seeker · identity shared")).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
  });

  it("filters by side and searches without inventing results", async () => {
    stubAll(ASKING, REFERRING_NEW, []);
    renderInbox();
    await screen.findByRole("link", { name: /^Your referrer · Wipro/ });
    fireEvent.click(await screen.findByRole("button", { name: /^Referring/ }));
    expect(screen.queryByRole("link", { name: /^Your referrer · Wipro/ })).toBeNull();
    expect(await screen.findByRole("link", { name: /^Seeker · identity hidden/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    fireEvent.change(screen.getByPlaceholderText("Search"), { target: { value: "tcs" } });
    expect(screen.getByText("No matching conversations.")).toBeTruthy();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
  });

  it("renders an honest referrer empty state pointing at the company queue, never Find a referrer", async () => {
    stubAll([], [], []);
    renderInbox();
    expect(await screen.findByText("No conversations yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review new referral requests" }).getAttribute("href")).toBe("/queue");
    expect(screen.queryByRole("link", { name: "Find a referrer" })).toBeNull();
    expect(screen.queryByText(/Review queue/)).toBeNull();
  });

  it("renders a seeker's empty state pointing at explore", async () => {
    stubAll([], [], []);
    userState.user = PERSONAL_USER;
    replies.access = UNVERIFIED_ACCESS;
    renderInbox();
    expect(await screen.findByText("No conversations yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Find a referrer" }).getAttribute("href")).toBe("/explore");
  });

  it("opens a verified referrer's new request from its row and next step, without a separate queue", async () => {
    stubAll([], REFERRING_NEW, REFERRING_DONE);
    renderInbox();
    const row = await screen.findByRole("link", { name: /^Seeker · identity hidden/ });
    expect(row.getAttribute("href")).toBe("/conversation/21?from=inbox");
    expect(screen.getByRole("link", { name: "Review the request" }).getAttribute("href")).toBe(row.getAttribute("href"));
    expect(screen.queryByRole("link", { name: /review queue/i })).toBeNull();
  });

  it("never asks the referrer inbox for an account the server has not verified", async () => {
    userState.user = PERSONAL_USER;
    stubAll(ASKING, REFERRING_NEW, []);
    replies.access = UNVERIFIED_ACCESS;
    renderInbox();
    await screen.findByRole("link", { name: /^Your referrer · Wipro/ });
    await waitFor(() => expect(screen.queryByText("Still checking for replies and new referral requests.")).toBeNull());
    expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(["/api/company-referrals/access", "/api/company-referrals/mine"]);
    expect(screen.queryByText(/Review queue/)).toBeNull();
    expect(screen.queryByText("Seeker · identity hidden")).toBeNull();
  });

  it("waits for verified access before loading the protected referring side", async () => {
    userState.user = PERSONAL_USER;
    stubAll(ASKING, REFERRING_NEW, []);
    const { promise: verdictHeld, resolve: release } = Promise.withResolvers<void>();
    const plain = fetchMock.getMockImplementation();
    if (!plain) throw new Error("fetch mock has no implementation");
    fetchMock.mockImplementation(async (url: string) => { if (String(url).endsWith("/access")) await verdictHeld; return plain(url); });
    try {
      renderInbox();
      await screen.findByRole("link", { name: /^Your referrer · Wipro/ });
      expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(["/api/company-referrals/access", "/api/company-referrals/mine"]);
      expect(screen.queryByRole("link", { name: /^Seeker · identity hidden/ })).toBeNull();
      release();
      expect(await screen.findByRole("link", { name: /^Seeker · identity hidden/ })).toBeTruthy();
      expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(["/api/company-referrals/access", "/api/company-referrals/mine", "/api/referrer/home-bundle?parts=inbox"]);
    } finally { release(); fetchMock.mockImplementation(plain); }
  });

  it("does not trust a company address on the sign-in account when the server says not verified", async () => {
    userState.user = WORK_USER;
    stubAll(ASKING, REFERRING_NEW, []);
    replies.access = UNVERIFIED_ACCESS;
    renderInbox();
    await screen.findByRole("link", { name: /^Your referrer · Wipro/ });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/access", expect.anything()));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/inbox?scope="))).toBe(false);
    expect(screen.queryByText("Seeker · identity hidden")).toBeNull();
  });

  it("shows referring threads for a Google SSO account whose work email the server verified by code (D-019)", async () => {
    userState.user = PERSONAL_USER;
    stubAll(ASKING, REFERRING_NEW, []);
    renderInbox();
    expect(await screen.findByRole("link", { name: /^Seeker · identity hidden/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Your referrer · Wipro/ })).toBeTruthy();
  });

  it("shows a failed verification check as a load error, never as a seeker-only inbox, then recovers on retry", async () => {
    userState.user = PERSONAL_USER;
    stubAll([], REFERRING_NEW, []);
    replies.access = { status: 500, body: { error: "We could not check your company-email access" } };
    renderInbox();
    expect(await screen.findByText("We couldn't load your inbox.", undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
    replies.access = VERIFIED_ACCESS;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Seeker · identity hidden/ })).toBeTruthy();
    expect(screen.queryByText("We couldn't load your inbox.")).toBeNull();
  });

  it("shows a load error instead of an empty inbox, then recovers on retry", async () => {
    stubAll([], [], []);
    replies.mine = { status: 500, body: { error: "We could not load your referral requests" } };
    renderInbox();
    expect(await screen.findByText("We couldn't load your inbox.")).toBeTruthy();
    expect(screen.getByText("Your conversations are still there — nothing was lost.")).toBeTruthy();
    expect(screen.queryByText("No conversations yet.")).toBeNull();
    replies.mine = { body: { requests: ASKING } };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Your referrer · Wipro/ })).toBeTruthy();
    expect(screen.queryByText("We couldn't load your inbox.")).toBeNull();
  });

  it.each([
    ["unverified", UNVERIFIED_ACCESS],
    ["code-required", { body: { ...VERIFIED_ACCESS.body, codeRequired: true } }],
    ["failed access", { status: 503, body: { error: "Access check unavailable" } }],
  ])("does not request protected data when retrying own rows with %s access", async (_state, access) => {
    stubAll([], REFERRING_NEW, []);
    replies.access = access;
    replies.mine = { status: 503, body: { error: "Requests unavailable" } };
    renderInbox();
    await screen.findByText("We couldn't load your inbox.", undefined, { timeout: 4000 });
    replies.mine = { body: { requests: ASKING } };
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /^Your referrer · Wipro/ })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => /home-bundle|inbox\?scope=/.test(String(url)))).toBe(false);
  });

  it("keeps loaded rows visible when only one source fails", async () => {
    stubAll(ASKING, [], []);
    replies.fresh = "network";
    renderInbox();
    expect(await screen.findByRole("link", { name: /^Your referrer · Wipro/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Some conversations could not load."));
  });

  it("rejects a malformed list payload rather than rendering it", async () => {
    stubAll([{ id: "x", companyDomain: 3 }], [], []);
    renderInbox();
    expect(await screen.findByText("We couldn't load your inbox.")).toBeTruthy();
  });

  it("keeps the list behind sign-in", async () => {
    authState.isSignedIn = false;
    stubAll(ASKING, [], []);
    renderInbox();
    const signIn = await screen.findByRole("button", { name: "Sign in" });
    expect(screen.getByRole("heading", { name: "Keep your referrals moving." })).toBeTruthy();
    fireEvent.click(signIn);
    expect(authState.openSignIn).toHaveBeenCalledTimes(1);
    // D-838: the only signed-out request is the public referrer passkey availability probe.
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual([]);
  });
});
