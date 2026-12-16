// @vitest-environment jsdom
// FIRSTVISIT-chat-live (docs/plans/FIRSTVISIT-fixes.md §2.23). Live, Dec 9 2026: a message did not appear on the other
// person's open conversation within 45 seconds, in either direction; it took a reload. The open page now asks again
// every few seconds while it is visible, and a refresh never undoes a message the person has just sent.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ReferralConversation from "./ReferralConversation";
import { LIVE_MESSAGES_INTERVAL_MS } from "./conversation/useLiveMessages";

const { authState, userState, meState } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: "Rahul K." as string | null } },
  meState: { data: { id: 9 } as { id: number } | undefined },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => userState, SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => meState } } } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
  useRoute: () => [true, { requestId: "601" }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });
const seekerPending = { id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", status: "pending", referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z", attachmentCount: 0 };
const seekerApproved = { ...seekerPending, status: "approved", referrerId: 77 };
const referrerPreview = { id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "pending", attachments: [] };
const message = (id: number, body: string, isMine: boolean) => ({ id, body, createdAt: `2026-12-09T05:0${id}:00.000Z`, isMine });

let visibility: DocumentVisibilityState = "visible";
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);
const oneInterval = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(LIVE_MESSAGES_INTERVAL_MS); }); };
const conversationCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), method: (init as RequestInit | undefined)?.method ?? "GET" })).filter(call => call.url.includes("/conversation") && call.method === "GET");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  authState.isSignedIn = true;
  meState.data = { id: 9 };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("an open conversation shows new messages without a reload", () => {
  it("shows the seeker a reply that arrives while the page is open", async () => {
    let served = [message(1, "Thanks for reviewing this.", true)];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [seekerApproved] });
      if (url.includes("/conversation")) return ok({ messages: served, referenceId: null });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    expect(await screen.findByText("Thanks for reviewing this.")).toBeTruthy();
    expect(screen.queryByText("Happy to help. Which email should I use?")).toBeNull();

    served = [...served, message(2, "Happy to help. Which email should I use?", false)];
    await oneInterval();

    expect(await screen.findByText("Happy to help. Which email should I use?")).toBeTruthy();
    const calls = conversationCalls(fetchMock);
    expect(calls[0].url).toBe("/api/company-referrals/601/conversation");
    expect(calls.slice(1).every(call => call.url === "/api/company-referrals/601/conversation?poll=1")).toBe(true);
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("shows the referrer a message that arrives while the page is open", async () => {
    let served = [message(1, "Hello, I have your résumé.", true)];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      if (url.includes("/conversation")) return ok({ messages: served, referenceId: null });
      return ok({ request: { ...referrerPreview, status: "approved", referrerId: 9, candidateName: "Asha R.", attachments: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    expect(await screen.findByText("Hello, I have your résumé.")).toBeTruthy();

    served = [...served, message(2, "Please use the email on my résumé.", false)];
    await oneInterval();

    expect(await screen.findByText("Please use the email on my résumé.")).toBeTruthy();
  });

  it("asks nothing while the request is still waiting, because no conversation is open yet", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [seekerPending] });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByRole("button", { name: /Withdraw request/ });

    await oneInterval();
    await oneInterval();

    expect(conversationCalls(fetchMock)).toHaveLength(0);
  });

  it("asks nothing while the page is hidden", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [seekerApproved] });
      if (url.includes("/conversation")) return ok({ messages: [message(1, "Thanks for reviewing this.", true)], referenceId: null });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByText("Thanks for reviewing this.");
    const before = conversationCalls(fetchMock).length;

    visibility = "hidden";
    await oneInterval();
    await oneInterval();

    expect(conversationCalls(fetchMock)).toHaveLength(before);
  });

  it("never lets a refresh that started before a send undo the message just sent", async () => {
    const first = message(1, "Thanks for reviewing this.", true);
    const mine = message(2, "One more detail: I can start in January.", true);
    let releaseStalePoll: (value: unknown) => void = () => {};
    let sent = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/mine")) return ok({ requests: [seekerApproved] });
      if (url.endsWith("/conversation") && init?.method === "POST") { sent = true; return ok({ message: mine }); }
      // The refresh that is in flight while the person sends: it answers late, with the list as it was before.
      if (url.endsWith("?poll=1") && !sent) return new Promise(resolve => { releaseStalePoll = () => resolve(ok({ messages: [first], referenceId: null })); });
      if (url.includes("/conversation")) return ok({ messages: sent ? [first, mine] : [first], referenceId: null });
      return ok({});
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByText("Thanks for reviewing this.");
    await oneInterval();

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: mine.body } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(mine.body)).toBeTruthy();

    await act(async () => { releaseStalePoll(undefined); await vi.advanceTimersByTimeAsync(0); });

    await waitFor(() => expect(screen.getByText(mine.body)).toBeTruthy());
    expect(screen.getByText("Thanks for reviewing this.")).toBeTruthy();
  });
});
