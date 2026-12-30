// @vitest-environment jsdom
// Goal /messages (D-048-p3-messages; packet docs/plans/D-048-account.md).
// Tier 1 privacy: the composer is replaced by the server's rule whenever the
// server says a referrer has not accepted (the thread's sendBlock or a 403 on
// send), the refusal's own words are shown as they are, a refused draft never
// travels to another chat, and a failed load renders its error, never an
// empty inbox.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { GOAL_PAGE } from "./GoalMessages";

const { getToken, openSignIn, authState } = vi.hoisted(() => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  openSignIn: vi.fn(),
  authState: { isSignedIn: true },
}));
const referrerAccess = vi.hoisted(() => ({ status: "unverified" as "unverified" | "verified" }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: authState.isSignedIn, getToken, openSignIn }),
  useUser: () => ({ user: null }),
}));
// Keep the real app shell/menu, with only its unrelated data sources isolated from the DM fixtures.
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: referrerAccess.status }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
// D-16420000: the passkey control's own ceremony is pinned in ReferrerPasskeySignIn.test.tsx; here the stub
// proves the /messages gate wires it with the /messages return path and outline emphasis.
vi.mock("@/pages/goal/sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeySignInLink: ({ returnTo, primary }: { returnTo: string; primary?: boolean }) =>
    <button type="button" data-return-to={returnTo} data-primary={String(primary)}>Use a passkey</button>,
}));
vi.mock("wouter", () => ({
  useLocation: () => ["/messages", vi.fn()],
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));

import Messages from "../../Messages";

const now = new Date().toISOString();
const memberBlock = { reason: "referrer_acceptance_required", error: "Messages with a referrer open after they accept your request.", senderRole: "member" };
const referrerBlock = { reason: "referrer_acceptance_required", error: "You can message this member after you accept their referral request.", senderRole: "referrer" };
const followRule = { reason: "mutual_follow_required", error: "You can message this member once you follow each other." };
const summary = (id: number, label: string, mine: boolean, unread = 0) => ({ counterpartUserId: id, counterpartLabel: label, lastMessageBody: mine ? "Thanks again" : "Happy to help", lastMessageIsMine: mine, lastMessageAt: now, unreadCount: unread });
const thread = (id: number, label: string) => ({ counterpartUserId: id, counterpartLabel: label, messages: [{ id: 1, body: "Happy to help", createdAt: now, isMine: false }] });
const followPayload = (overrides: Partial<{ followers: number; followingCount: number; isFollowingViewer: boolean; isFollowingTarget: boolean; isMutual: boolean; joinedMonthYear: string }> = {}) => ({ followers: 2, followingCount: 1, isFollowingViewer: false, isFollowingTarget: false, isMutual: false, joinedMonthYear: "September 2026", viewerSignedIn: true, ...overrides });

type Reply = { status: number; body: unknown } | "network" | (() => Promise<{ status: number; body: unknown }>);
const server = {
  threads: [] as unknown[],
  listReply: null as Reply | null,
  threadReply: {} as Record<number, Reply>,
  sendBlock: {} as Record<number, unknown>,
  postReply: null as Reply | null,
  posts: [] as { url: string; key: string | undefined; body: unknown }[],
  gets: [] as string[],
  followState: {} as Record<number, Reply>,
  followReply: {} as Record<number, Reply>,
  followRequests: [] as { url: string; method: string }[],
};
function respond(reply: { status: number; body: unknown }) {
  return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.body } as Response;
}
async function resolveReply(reply: Reply) {
  if (reply === "network") throw new TypeError("Failed to fetch");
  return respond(typeof reply === "function" ? await reply() : reply);
}
beforeEach(() => {
  authState.isSignedIn = true; openSignIn.mockClear(); referrerAccess.status = "unverified";
  server.threads = [summary(22, "Referrer · acme.com", true), summary(33, "Member · Asha", false, 2)];
  server.listReply = null; server.threadReply = {}; server.sendBlock = {}; server.postReply = null; server.posts = []; server.gets = [];
  server.followState = {}; server.followReply = {}; server.followRequests = [];
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const followMatch = url.match(/\/api\/users\/(\d+)\/follow$/);
    if (followMatch && (method === "POST" || method === "DELETE")) {
      const id = Number(followMatch[1]);
      server.followRequests.push({ url, method });
      if (server.followReply[id]) return resolveReply(server.followReply[id]);
      return respond({ status: method === "POST" ? 201 : 200, body: { following: method === "POST", ...followPayload({ isFollowingViewer: method === "POST" }) } });
    }
    if (init?.method === "POST") {
      const headers = (init.headers ?? {}) as Record<string, string>;
      server.posts.push({ url, key: headers["Idempotency-Key"], body: JSON.parse(String(init.body)) });
      if (server.postReply) return resolveReply(server.postReply);
      return respond({ status: 201, body: { message: { id: 99 } } });
    }
    server.gets.push(url);
    const followStateMatch = url.match(/\/api\/users\/(\d+)\/follow-state$/);
    if (followStateMatch) return resolveReply(server.followState[Number(followStateMatch[1])] ?? { status: 200, body: followPayload() });
    if (url === "/api/dms/threads") return resolveReply(server.listReply ?? { status: 200, body: { threads: server.threads } });
    const id = Number(/\/api\/dms\/threads\/(\d+)$/.exec(url)?.[1]);
    if (server.threadReply[id]) return resolveReply(server.threadReply[id]);
    const label = (server.threads as { counterpartUserId: number; counterpartLabel: string }[]).find(item => item.counterpartUserId === id)?.counterpartLabel ?? "Member";
    return respond({ status: 200, body: { thread: thread(id, label), sendBlock: server.sendBlock[id] ?? null } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.sessionStorage.clear(); });

const primaries = () => document.querySelectorAll("[data-g-primary]");
/** Opens a chat from its row in the list (the next-step button names the same person). */
async function openChat(name: RegExp) {
  fireEvent.click(within(await screen.findByRole("list", { name: "Chats" })).getByRole("button", { name }));
  return within(screen.getByRole("main")).findByRole("heading", { level: 1 });
}

// Assert the page contract only on inbox states with its single next-step block.
// Loading/error and open-chat/pre-acceptance panels intentionally have no such block.
describe("goal /messages: inbox", () => {
  it("renders the released goal page when the surface flag is off", async () => {
    vi.stubEnv("VITE_GOAL_SURFACES", "");
    server.threads = [];
    render(<Messages />);
    expect(await screen.findByRole("heading", { level: 1, name: "Your chats." })).toBeTruthy();
    assertGoalPage(screen.getByRole("main"), GOAL_PAGE);
    expect(screen.queryByText("Your chats live here.")).toBeNull();
  });

  it("opens on the goal with the chat waiting on you first and one black commit to answer it", async () => {
    render(<Messages />);
    expect(await screen.findByRole("heading", { level: 1, name: "Your chats." })).toBeTruthy();
    const rows = await screen.findAllByTestId("goal-chat-row");
    assertGoalPage(screen.getByRole("main"), GOAL_PAGE);
    expect(rows[0]?.textContent).toMatch(/Member · Asha/);
    expect(rows[0]?.textContent).toMatch(/Waiting on you/);
    expect(rows[1]?.textContent).toMatch(/Referrer · acme\.com/);
    expect(rows[1]?.textContent).toContain("you: Thanks again");
    expect(primaries()).toHaveLength(1);
    expect(primaries()[0]?.textContent).toMatch(/Reply to Member · Asha/);
    fireEvent.click(primaries()[0] as HTMLElement);
    expect(await screen.findByRole("heading", { level: 1, name: "Member · Asha" })).toBeTruthy();
    expect(server.gets).toContain("/api/dms/threads/33");
    expect(within(screen.getByRole("list", { name: "Messages" })).getByText("Happy to help")).toBeTruthy();
    expect(screen.getByPlaceholderText("Write a message")).toBeTruthy();
  });

  it("keeps a long Reply-to label inside a 320px phone (BUG-5154)", async () => {
    server.threads = [summary(44, "Priya Raghavan-Subramanian (Wipro)", false, 1)];
    render(<Messages />);
    await screen.findAllByTestId("goal-chat-row");
    const button = primaries()[0] as HTMLElement;
    expect(button.textContent).toMatch(/Reply to Priya Raghavan-Subramanian \(Wipro\)/);
    // A nowrap button wider than the 320px viewport scrolled /messages sideways; it must wrap and stay inside its box.
    expect(button.classList.contains("whitespace-normal")).toBe(true);
    expect(button.classList.contains("whitespace-nowrap")).toBe(false);
    expect(button.classList.contains("max-w-full")).toBe(true);
    expect(button.classList.contains("h-auto")).toBe(true);
  });

  it("states the acceptance rule and offers no way to start a new chat from the inbox", async () => {
    render(<Messages />);
    await screen.findAllByTestId("goal-chat-row");
    expect(screen.getByText(/Messages with a referrer open after they accept your request\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New chat" })).toBeNull();
    // D-568: /wall is now a main-navigation destination ("Referrals offered"); the inbox content itself still has no new-chat entry.
    expect(screen.getByRole("main").querySelector("a[href='/wall']")).toBeNull();
  });

  it("an empty inbox points at a referral request and names where those conversations live", async () => {
    server.threads = [];
    render(<Messages />);
    expect(await screen.findByText("No chats yet.")).toBeTruthy();
    assertGoalPage(screen.getByRole("main"), GOAL_PAGE);
    expect(screen.getByText(/Referral-request conversations stay in/)).toBeTruthy();
    expect(screen.getByText(/Messages with a referrer open after they accept your request\./)).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "My requests" }).getAttribute("href")).toBe("/requests");
    expect(primaries()).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Ask for a referral/ }).getAttribute("href")).toBe("/ask");
    expect(screen.queryByRole("link", { name: /Find referrers/ })).toBeNull();
  });

  it("gives the My requests link a 44px phone hit area (D-9980)", async () => {
    render(<Messages />);
    await screen.findAllByTestId("goal-chat-row");
    const link = within(screen.getByRole("main")).getByRole("link", { name: "My requests" });
    expect(link.getAttribute("href")).toBe("/requests");
    expect(link.className).toMatch(/\bg-hit\b/);
  });

  it("shows loading while the chats are on their way", async () => {
    let release: () => void = () => {};
    server.listReply = () => new Promise(resolve => { release = () => resolve({ status: 200, body: { threads: server.threads } }); });
    render(<Messages />);
    expect(await screen.findByText("Loading your chats…")).toBeTruthy();
    expect(screen.queryByText("No chats yet.")).toBeNull();
    release();
    expect((await screen.findAllByTestId("goal-chat-row")).length).toBe(2);
  });

  it("a failed load renders its error and a retry, never an empty inbox", async () => {
    server.listReply = { status: 500, body: { error: "Chats are down for a moment" } };
    render(<Messages />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Chats are down for a moment/);
    expect(screen.queryByText("No chats yet.")).toBeNull();
    expect(primaries()).toHaveLength(0);
    server.listReply = null;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByTestId("goal-chat-row")).length).toBe(2);
  });

  it("an unreachable server says so in plain words", async () => {
    server.listReply = "network";
    render(<Messages />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not reach skipwait\.me/);
  });

  it("a chat that fails to open says so with a retry instead of staying silent", async () => {
    server.threadReply[33] = { status: 500, body: { error: "We could not open this conversation" } };
    render(<Messages />);
    fireEvent.click(within(await screen.findByRole("list", { name: "Chats" })).getByRole("button", { name: /Member · Asha/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/We could not open this conversation/);
    delete server.threadReply[33];
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Member · Asha" })).toBeTruthy();
  });

  it("a verified referrer's empty state offers the queue and company inbox, not the seeker's Ask flow", async () => {
    referrerAccess.status = "verified";
    server.threads = [];
    render(<Messages />);
    expect(await screen.findByText("No chats yet.")).toBeTruthy();
    assertGoalPage(screen.getByRole("main"), GOAL_PAGE);
    expect(screen.queryByText(/Messages with a referrer open after they accept your request\./)).toBeNull();
    expect(screen.queryByRole("link", { name: /Ask for a referral/ })).toBeNull();
    expect(screen.getByText(/Messages with a seeker open after you accept their referral request\./)).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "My company inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.getByText("A seeker can message you once you accept their referral request.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review new requests" }).getAttribute("href")).toBe("/queue");
    expect(primaries()).toHaveLength(1);
  });

  it("signed out: one next step to sign in, the rule stated, nothing fetched", async () => {
    authState.isSignedIn = false;
    const { container } = render(<Messages />);
    expect(await screen.findByRole("heading", { level: 1, name: "Your chats." })).toBeTruthy();
    assertGoalPage(screen.getByRole("main"), GOAL_PAGE);
    expect(screen.getByText("Messages open once a referral request is accepted.")).toBeTruthy();
    expect(screen.queryByText(/Messages with a referrer open after they accept your request\./)).toBeNull();
    expect(screen.getByText("Sign in to see your messages.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Upgrade to Pro" })).toBeNull();
    expect(container.querySelectorAll("button button")).toHaveLength(0);
    // REFER-messages-referrer-gate (D-16420000; D-716, D-2900000): a referrer gets the work-email door and passkey.
    const workEmail = screen.getByRole("link", { name: /sign in with your work email/i });
    expect(workEmail.getAttribute("href")).toBe("/refer?returnTo=%2Fmessages");
    const passkey = await screen.findByRole("button", { name: "Use a passkey" });
    expect(passkey.getAttribute("data-return-to")).toBe("/messages");
    expect(passkey.getAttribute("data-primary")).toBe("false");
    const signIn = screen.getByRole("button", { name: "Sign in" });
    fireEvent.click(signIn);
    expect(openSignIn).toHaveBeenCalledTimes(1);
    expect(openSignIn.mock.calls).toEqual([[]]);
    expect(server.gets).toHaveLength(0);
  });
});

describe("goal /messages: a chat", () => {
  it("sends through the idempotent path and shows the sent message", async () => {
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "  Thanks for the help  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Thanks for the help")).toBeTruthy();
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0]?.url).toBe("/api/dms/threads/33");
    expect(server.posts[0]?.body).toEqual({ body: "Thanks for the help" });
    expect(server.posts[0]?.key).toMatch(/^[\x21-\x7E]{16,64}$/);
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("");
    expect(window.sessionStorage.length).toBe(0);
    expect(primaries()).toHaveLength(1);
  });

  it("no message box before acceptance: the server's sendBlock replaces the composer as soon as the chat opens", async () => {
    server.sendBlock[22] = memberBlock;
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    expect(within(screen.getByRole("list", { name: "Messages" })).getByText("Happy to help")).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    const rule = screen.getByTestId("goal-dm-rule");
    expect(rule.textContent).toMatch(/Messages open after acceptance/);
    expect(rule.textContent).toMatch(/Messages with a referrer open after they accept your request\. No plan or follow changes this\./);
    expect(within(rule).getByRole("link", { name: "Go to My requests" }).getAttribute("href")).toBe("/requests");
    expect(document.body.textContent).not.toMatch(/upgrade|premium|\bPro\b|\bMax\b/i);
  });

  it("a referrer who has not accepted is pointed at the company inbox", async () => {
    server.sendBlock[22] = referrerBlock;
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    const rule = screen.getByTestId("goal-dm-rule");
    expect(rule.textContent).toMatch(/You can message this member after you accept their referral request\./);
    expect(within(rule).getByRole("link", { name: "Open my company inbox" }).getAttribute("href")).toBe("/inbox");
    expect(screen.queryByLabelText("Message")).toBeNull();
  });

  it("a sendBlock the server did not shape as the rule keeps the composer", async () => {
    server.sendBlock[22] = { reason: "something_else" };
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(screen.queryByTestId("goal-dm-rule")).toBeNull();
  });

  it("a 403 refusal on send replaces the composer with the rule as the server worded it and keeps the text copyable", async () => {
    server.postReply = { status: 403, body: memberBlock };
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Can you refer me?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const rule = await screen.findByTestId("goal-dm-rule");
    expect(within(rule).getByRole("heading", { name: "Messages open after acceptance" })).toBeTruthy();
    expect(rule.textContent).toMatch(/Messages with a referrer open after they accept your request\. No plan or follow changes this\./);
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(within(rule).getByRole("link", { name: "Go to My requests" }).getAttribute("href")).toBe("/requests");
    expect(screen.queryByRole("link", { name: "Upgrade to Pro" })).toBeNull();
    expect(screen.getByTestId("goal-dm-unsent").textContent).toMatch(/Can you refer me\?/);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("never carries a refused draft into another chat", async () => {
    server.postReply = { status: 403, body: memberBlock };
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Can you refer me?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByTestId("goal-dm-rule");
    fireEvent.click(screen.getByRole("button", { name: "All chats" }));
    await openChat(/Member · Asha/);
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("goal-dm-rule")).toBeNull();
    expect(document.body.textContent).not.toContain("Can you refer me?");
  });

  it("does not show a late refusal in a chat the member already left", async () => {
    let answer: (value: { status: number; body: unknown }) => void = () => {};
    server.postReply = () => new Promise(resolve => { answer = resolve; });
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Can you refer me?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(server.posts).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "All chats" }));
    await openChat(/Member · Asha/);
    answer({ status: 403, body: memberBlock });
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
    expect(screen.queryByTestId("goal-dm-rule")).toBeNull();
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Can you refer me?");
  });

  it.each([
    { name: "409 conflict", status: 409, body: {} },
    { name: "429 rate limit", status: 429, body: { error: "You're sending messages too quickly." } },
    { name: "500 server error", status: 500, body: { error: "Message service is down" } },
  ])("does not show a late $name in a different chat", async ({ status, body }) => {
    let release: (value: { status: number; body: unknown }) => void = () => {};
    server.postReply = () => new Promise(resolve => { release = resolve; });
    render(<Messages />);
    await openChat(/Referrer · acme\.com/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "A message for the referrer" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(server.posts).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "All chats" }));
    await openChat(/Member · Asha/);
    const sendButton = screen.getByRole("button", { name: "Send message" });
    expect(sendButton.getAttribute("aria-busy")).toBe("true");
    release({ status, body });
    await waitFor(() => expect(sendButton.getAttribute("aria-busy")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Message")).toBeTruthy();
  });

  it("the follow rule keeps the draft and offers no upgrade", async () => {
    server.postReply = { status: 403, body: followRule };
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi there" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const card = await screen.findByTestId("goal-dm-follow-rule");
    expect(card.getAttribute("role")).toBe("status");
    expect(card.textContent).toMatch(/Follow each other to message/);
    expect(card.textContent).toMatch(/You can message this member once you follow each other\./);
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Hi there");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("a[href^='/premium'], a[href^='/plans']")).toBeNull();
    expect(document.body.textContent).not.toMatch(/upgrade|premium|\bPro\b|\bMax\b/i);
    expect(document.body.textContent).not.toMatch(/message (verified )?referrers directly|answers faster/i);
  });

  it("a 429 says when to try again and a 409 keeps the text without a duplicate", async () => {
    server.postReply = { status: 429, body: { error: "You're sending messages too quickly." } };
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/You're sending messages too quickly\. Try again in a few minutes\./);
    server.postReply = { status: 409, body: {} };
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/did not send a duplicate/);
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Hi");
  });

  it("a send that fails shows the server's words and keeps the text", async () => {
    server.postReply = { status: 500, body: { error: "Message service is down" } };
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Message service is down/);
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Hello");
  });

  it("offline: says so and holds the send", async () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    render(<Messages />);
    await openChat(/Member · Asha/);
    expect(screen.getByTestId("goal-offline-state").textContent).toMatch(/offline/);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(server.posts).toHaveLength(0);
  });
});

describe("goal /messages: follow control", () => {
  it("opening a chat reads follow state and shows the follow control beside the counterpart's name", async () => {
    render(<Messages />);
    await openChat(/Member · Asha/);
    await waitFor(() => expect(server.gets).toContain("/api/users/33/follow-state"));
    const button = await screen.findByRole("button", { name: "Follow" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("data-skipwait-follow-state")).toBe("not-following");
    // A 44px phone target (D-437): the control is at least 44px tall on a phone.
    expect(button.className).toMatch(/max-gdesk:h-12|min-h-11/);
  });

  it("pressing Follow POSTs, flips to Following, and pressing again DELETEs", async () => {
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    await waitFor(() => expect(server.followRequests).toEqual([{ url: "/api/users/33/follow", method: "POST" }]));
    const following = await screen.findByRole("button", { name: "Following" });
    expect(following.getAttribute("aria-pressed")).toBe("true");
    expect(following.getAttribute("data-skipwait-follow-state")).toBe("following");
    fireEvent.click(following);
    await waitFor(() => expect(server.followRequests).toEqual([
      { url: "/api/users/33/follow", method: "POST" },
      { url: "/api/users/33/follow", method: "DELETE" },
    ]));
    const back = await screen.findByRole("button", { name: "Follow" });
    expect(back.getAttribute("aria-pressed")).toBe("false");
  });

  it("a failed follow toggle shows a plain alert and keeps the previous state", async () => {
    server.followReply[33] = { status: 500, body: { error: "We could not save this follow" } };
    render(<Messages />);
    await openChat(/Member · Asha/);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/We could not save this follow/);
    const button = screen.getByRole("button", { name: "Follow" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("button", { name: "Following" })).toBeNull();
  });

  it("shows the mutual state when the pair already follows each other", async () => {
    server.followState[33] = { status: 200, body: followPayload({ isFollowingViewer: true, isFollowingTarget: true, isMutual: true }) };
    render(<Messages />);
    await openChat(/Member · Asha/);
    expect(await screen.findByText("You follow each other")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Following" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Follows you")).toBeNull();
  });

  it("shows Follows you, then the mutual line, and clears the follow rule when the follow makes the pair mutual", async () => {
    server.followState[33] = { status: 200, body: followPayload({ isFollowingTarget: true }) };
    server.postReply = { status: 403, body: followRule };
    server.followReply[33] = { status: 201, body: { following: true, ...followPayload({ isFollowingViewer: true, isFollowingTarget: true, isMutual: true }) } };
    render(<Messages />);
    await openChat(/Member · Asha/);
    expect(await screen.findByText("Follows you")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi there" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByTestId("goal-dm-follow-rule");
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    expect(await screen.findByText("You follow each other")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("goal-dm-follow-rule")).toBeNull());
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Hi there");
    expect(screen.getByRole("button", { name: "Following" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a failed follow-state read leaves the thread usable", async () => {
    server.followState[33] = { status: 500, body: { error: "We could not load follow info" } };
    render(<Messages />);
    await openChat(/Member · Asha/);
    expect(within(screen.getByRole("list", { name: "Messages" })).getByText("Happy to help")).toBeTruthy();
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(await screen.findByText(/could not load your follow status/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
  });

  it("signed out: no follow control and no follow-state read", async () => {
    authState.isSignedIn = false;
    render(<Messages />);
    expect(await screen.findByRole("heading", { level: 1, name: "Your chats." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
    expect(server.gets.filter(url => /follow-state$/.test(url))).toEqual([]);
  });
});
