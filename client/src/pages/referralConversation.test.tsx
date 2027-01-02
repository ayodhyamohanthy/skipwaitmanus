// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../../../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { REFERRED_DEADLINE_ENABLED } from "@shared/referral";
import { DECLINED_LINE, WITHDRAW_CONFIRM_AWAITING, WITHDRAW_CONFIRM_VISIBLE, seekerTerminalLine, withdrawConfirmLine } from "@shared/conversationCopy";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import ReferralConversation from "./ReferralConversation";
import { GOAL_PAGE as CONVERSATION_GOAL } from "./conversation/ReferrerConversation";
import { assertGoalPage } from "@/test/goalPageContract";
import { setDeviceNativeForTests } from "@/lib/deviceNative";

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);

const { authState, userState, go } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: "Rahul K." as string | null } },
  go: vi.fn(),
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => userState, SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
// The signed-in account (auth.me): the referrer goal page compares its id with
// the ask's referrerId so a colleague's pending ask never offers Accept (#831 F1).
const { meState } = vi.hoisted(() => ({ meState: { data: { id: 9 } as { id: number } | undefined } }));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => meState } } } }));
// Retirement: every route-level case exercises the released goal page directly.
const { referrerAccessOverride } = vi.hoisted(() => ({
  referrerAccessOverride: { value: null as null | { status: "verified"; access: { verified: true; domain: string; companyName: string | null; companyInitials: string | null } } },
}));
vi.mock("@/hooks/useReferrerAccess", async importOriginal => {
  const actual = await importOriginal<typeof import("@/hooks/useReferrerAccess")>();
  return { ...actual, useReferrerAccess: () => referrerAccessOverride.value ?? actual.useReferrerAccess() };
});
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", go],
  useRoute: () => [true, { requestId: "601" }],
}));
// The decision-due probe reports only unexpected failures (a not-assigned 404
// is the expected answer), so the tests can tell the two apart (#831 note).
const { captureSpy } = vi.hoisted(() => ({ captureSpy: vi.fn() }));
vi.mock("@/lib/sentry", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureClientError: captureSpy }));

beforeEach(() => {
  referrerAccessOverride.value = null;
  authState.isSignedIn = true;
  authState.getToken = vi.fn().mockResolvedValue("test-token");
  go.mockReset();
  captureSpy.mockReset();
  meState.data = { id: 9 };
});
const originalVibrate = navigator.vibrate;
function nativeHaptics(enabled = true, phone = true) {
  setDeviceNativeForTests(enabled);
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: phone && query === "(max-width: 640px)", addEventListener() {}, removeEventListener() {} }));
  const vibrate = vi.fn().mockReturnValue(true);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
  return vibrate;
}
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); setDeviceNativeForTests(null);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: originalVibrate });
});

const seekerPending = { id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", status: "pending", referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, createdAt: "2026-09-01T08:00:00.000Z", updatedAt: "2026-09-01T08:00:00.000Z", attachmentCount: 0 };
const seekerApproved = { ...seekerPending, status: "approved", referrerId: 77 };
const referrerPreview = { id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "pending", attachments: [] };

function stubFetch(handler: (url: string, init?: RequestInit) => unknown, clarify?: () => unknown) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    // CLARIFY-release: the pre-accept panel is on; these fixtures have no clarification unless the test supplies one.
    if (String(input).includes("/pre-accept-question")) return ok(clarify ? clarify() : { state: "unavailable" });
    // REFER-conversation-evidence (D-899): the deciding page mounts the shared evidence section; these fixtures have none.
    if (String(input).includes("/evidence")) return ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    return handler(String(input), init);
  }));
}
const ok = (json: unknown) => ({ ok: true, json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });

describe("ReferralConversation thread", () => {
  it("uses referral-request wording throughout the visible referrer conversation (D-180)", async () => {
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/601/preview") ? ok({ request: referrerPreview }) : ok({ messages: [] }));
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "Would you refer this person?" });
    expect((container.textContent ?? "").replace(REFERRER_MONEY_SENTENCE, "")).not.toMatch(/\basks?\b/i);
    expect(screen.getByRole("region", { name: "The referral request" })).toBeTruthy();
  });

  it("keeps the thread behind sign-in and offers the referrer work-email sign-in", () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState({}, "", "/conversation/601");
    try {
      renderPage();
      expect(screen.getByRole("heading", { level: 1, name: "Sign in to see this conversation." })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
      const workEmail = screen.getByRole("link", { name: /sign in with your work email/i });
      expect(workEmail.getAttribute("href")).toBe("/refer?returnTo=%2Fconversation%2F601");
      expect(screen.getByText(/stay private to the two people/)).toBeTruthy();
      // D-838: the only signed-out request is the public referrer passkey availability probe.
      expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual([]);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("offers only the work-email sign-in on the referrer inbox conversation path", () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    window.history.replaceState({}, "", "/conversation/601?from=inbox");
    try {
      renderPage();
      expect(screen.getByRole("heading", { level: 1, name: "Sign in to see this conversation." })).toBeTruthy();
      const gate = document.querySelector('[data-skipwait-screen="referral-conversation-sign-in"]') as HTMLElement;
      expect(within(gate).getByRole("link", { name: "Inbox" }).getAttribute("href")).toBe("/inbox");
      expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
      const workEmail = screen.getByRole("link", { name: "Sign in with your work email" });
      expect(workEmail.getAttribute("href")).toBe("/refer?returnTo=%2Fconversation%2F601%3Ffrom%3Dinbox");
      // D-838: the only signed-out request is the public referrer passkey availability probe.
      expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual([]);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("names the company from the server directory fields on the thread", async () => {
    stubFetch(() => ok({ requests: [{ ...seekerPending, companyDomain: "goneutrinos.com", companyName: "Go Neutrinos", companyInitials: "GN" }] }));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Get referred at Go Neutrinos." })).toBeTruthy();
    expect(screen.getByText("Product Designer", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Waiting for a verified Go Neutrinos referrer/)).toBeTruthy();
    expect(screen.queryByText(/goneutrinos\.com/)).toBeNull();
  });

  it("leads the reviewing referrer's eyebrow with the ask's job function", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/601/preview") ? ok({ request: { ...referrerPreview, companyName: "Wipro", companyInitials: "W", jobFunction: "Data" } }) : ok({ messages: [] })));
    renderPage();
    await screen.findByText(/Product Designer/);
    expect(screen.getByText("Data · Wipro", { exact: true })).toBeTruthy();
  });

  it("never names the platform as the company: unknown company falls back to the role title and neutral copy", async () => {
    stubFetch(() => ok({ requests: [{ ...seekerPending, companyDomain: "skipwait.me", title: "Product Designer" }] }));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Get referred." })).toBeTruthy();
    expect(screen.getByText("Product Designer", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Waiting for a verified referrer at the company\./)).toBeTruthy();
    expect(within(document.querySelector("[data-skipwait-screen]") as HTMLElement).queryByText(/skipwait\.me/)).toBeNull();
  });

  it("shows no referrer line when the accepted referrer has no display name", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerApproved, referrerName: "priya@acme.com" }] }) : ok({ messages: [] })));
    renderPage();
    await screen.findByText(/through acme\.com’s process/);
    expect(screen.queryByText("Your referrer")).toBeNull();
    expect(screen.queryByText(/priya/)).toBeNull();
  });

  it("shows the seeker status row: Waiting word, stepper and the thread's honesty line", async () => {
    stubFetch(() => ok({ requests: [{ ...seekerPending, companyName: "Wipro", companyInitials: "W" }] }));
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Get referred at Wipro." });
    expect(screen.getByTestId("goal-status").textContent).toContain("Waiting");
    expect(screen.getAllByTestId("goal-mini-stepper").length).toBeGreaterThan(0);
    expect(screen.getByText(/A referral is an introduction\. It never promises an interview or a job\. Companies decide hiring\./)).toBeTruthy();
  });

  it("shows the seeker their ask with waiting state and a working withdraw", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/withdraw")) return ok({ withdrawn: true, requestId: 601, status: "withdrawn" });
      return ok({ requests: [seekerPending] });
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText(/Product Designer/)).toBeTruthy();
    expect(screen.getByText(/I have led two end-to-end redesigns/)).toBeTruthy();
    expect(screen.getByText(/Waiting for a verified acme.com referrer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Withdraw request/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/withdraw", expect.objectContaining({ method: "POST" })));
  });

  it("gives the referrer accept and pass decisions backed by one-click review", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/one-click-review")) {
        const body = JSON.parse(String(init?.body));
        if (body.decision === "approved") { expect(body).toEqual({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }); return ok({ status: "approved", vouchBasis: "known_work", replayed: false }); }
        expect(body).toEqual({ decision: "declined", declineReason: "timing" });
        return ok({ status: "passed", companyDomain: "acme.com", declineReason: "timing" });
      }
      if (String(url).endsWith("/mine")) return ok({ requests: [] });
      if (String(url).endsWith("/preview")) return ok({ request: referrerPreview });
      return fail(404, "This private request is not assigned to your verified employee account");
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText("Would you refer this person?")).toBeTruthy();
    // Seeker identity stays hidden pre-accept even though the preview payload carries a name.
    expect(screen.getByText("Seeker · identity hidden")).toBeTruthy();
    expect(screen.queryByText(/Asha R\./)).toBeNull();
    expect(screen.getByText(/Resume and profile shared after acceptance/)).toBeTruthy();
    // No referrer question primitive exists, so the kit's "Ask one question" is not offered.
    expect(screen.queryByRole("button", { name: /Ask one question/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    const acceptButton = await screen.findByRole("button", { name: "Accept" });
    expect(acceptButton.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByLabelText(/refer only through/));
    // REFER-honest-vouch: the official-process tick alone is not enough; the answer is explicit and never preselected.
    expect(screen.getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    expect((await screen.findByRole("button", { name: "Accept" })).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/one-click-review", expect.objectContaining({ method: "POST" })));
  });

  it("passes privately with the chosen reason and never reveals identity", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith("/mine")) return ok({ requests: [] });
      if (String(url).endsWith("/preview")) return ok({ request: referrerPreview });
      if (String(url).includes("/one-click-review")) return ok({ status: "passed", companyDomain: "acme.com" });
      return fail(404, "gone");
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText("Would you refer this person?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    // D-052: no reason is preselected, and Pass stays off until the referrer picks one.
    const reasons = await screen.findAllByRole("radio");
    expect(reasons).toHaveLength(7);
    expect(reasons.filter(radio => radio.getAttribute("aria-checked") === "true")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /^Pass$/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /^Pass$/ }));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/one-click-review"))).toBe(false);
    fireEvent.click(await screen.findByRole("radio", { name: /At capacity right now/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Pass$/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/601/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "timing", passReason: "at_capacity" }) }),
    ));
    expect(await screen.findByText("You passed privately.")).toBeTruthy();
  });

  it("shows the poster's rules and the seeker's answers for a rules request preview (D-886)", async () => {
    const rulesPreview = {
      ...referrerPreview,
      rules: [{ kind: "check", text: "Meet every must-have in the job post" }, { kind: "ask", text: "Tell me in one line why this role" }],
      ruleAnswers: [{ kind: "check", met: true }, { kind: "ask", answer: "I have shipped two payments platforms." }],
      rulesStillMatch: true,
    };
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/preview") ? ok({ request: rulesPreview }) : fail(404, "gone"));
    renderPage();
    const block = await screen.findByTestId("post-rules-review");
    expect(within(block).getByText("2 rules before asking")).toBeTruthy();
    expect(within(block).getByText("Meet every must-have in the job post")).toBeTruthy();
    expect(within(block).getByText("Seeker confirmed they meet this.")).toBeTruthy();
    expect(within(block).getByText("Tell me in one line why this role")).toBeTruthy();
    expect(within(block).getByText("Answer: “I have shipped two payments platforms.”")).toBeTruthy();
  });

  it("renders no rules block for a plain request preview (D-886)", async () => {
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/preview") ? ok({ request: referrerPreview }) : fail(404, "gone"));
    renderPage();
    await screen.findByText("Would you refer this person?");
    expect(screen.queryByTestId("post-rules-review")).toBeNull();
  });

  it("declines naming the rule the seeker did not follow and sends declineRuleIndex (D-886)", async () => {
    const rulesPreview = {
      ...referrerPreview,
      rules: [{ kind: "check", text: "Meet every must-have in the job post" }],
      ruleAnswers: [{ kind: "check", met: true }],
      rulesStillMatch: true,
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/mine")) return ok({ requests: [] });
      if (String(url).endsWith("/preview")) return ok({ request: rulesPreview });
      if (String(url).includes("/one-click-review")) {
        expect(JSON.parse(String(init?.body))).toEqual({ decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 });
        return ok({ status: "declined", companyDomain: "acme.com", declineReason: "role_not_a_fit", declineMessage: "Didn't follow: Meet every must-have in the job post" });
      }
      return fail(404, "gone");
    });
    stubFetch(fetchMock);
    renderPage();
    await screen.findByText("Would you refer this person?");
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const choices = await screen.findByTestId("post-rules-decline");
    fireEvent.click(within(choices).getByRole("button", { name: "Didn't follow: Meet every must-have in the job post" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/one-click-review", expect.objectContaining({ method: "POST" })));
    expect(await screen.findByText("You passed privately.")).toBeTruthy();
    // D-9998 (REFER-rules-decline-closed-copy): a declined rules request is closed, not reopened.
    expect(screen.getByText("The request is closed. The job seeker was told the rule you named - or that it was not a fit for this role. Your identity was never revealed.")).toBeTruthy();
    expect(screen.queryByText(/stays active for other verified employees/)).toBeNull();
  });

  it("returns a signed-in referrer to the queue from a conversation opened without from=inbox (D-853, D-11000)", async () => {
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/preview") ? ok({ request: referrerPreview }) : fail(404, "gone"));
    window.history.replaceState({}, "", "/conversation/601");
    try {
      renderPage();
      const page = await screen.findByTestId("goal-referrer-conversation");
      const back = within(page).getByRole("link", { name: "Referral queue" });
      expect(back.getAttribute("href")).toBe("/queue");
      expect(within(page).queryByRole("link", { name: "All requests" })).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("points the passed-state Referral queue commit at the referrer queue without from=inbox (D-853, D-11000)", async () => {
    stubFetch(async url => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return ok({ request: referrerPreview });
      if (url.includes("/one-click-review")) return ok({ status: "passed", companyDomain: "acme.com" });
      return fail(404, "gone");
    });
    window.history.replaceState({}, "", "/conversation/601");
    try {
      renderPage();
      await screen.findByText("Would you refer this person?");
      fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
      fireEvent.click(await screen.findByRole("radio", { name: /At capacity right now/ }));
      fireEvent.click(screen.getByRole("button", { name: /^Pass$/ }));
      expect(await screen.findByText("You passed privately.")).toBeTruthy();
      const page = screen.getByTestId("goal-referrer-conversation");
      const links = within(page).getAllByRole("link", { name: "Referral queue" });
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href")).toBe("/queue");
      expect(within(page).queryByRole("link", { name: "All requests" })).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("keeps /inbox for a referrer conversation opened from the Inbox (D-853)", async () => {
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [] }) : url.endsWith("/preview") ? ok({ request: referrerPreview }) : fail(404, "gone"));
    window.history.replaceState({}, "", "/conversation/601?from=inbox");
    try {
      renderPage();
      const page = await screen.findByTestId("goal-referrer-conversation");
      expect(within(page).getByRole("link", { name: "Inbox" }).getAttribute("href")).toBe("/inbox");
      expect(within(page).queryByRole("link", { name: "Referral queue" })).toBeNull();
      expect(within(page).queryByRole("link", { name: "All requests" })).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("keeps the seeker's My referrals return on a conversation without from=inbox (D-853)", async () => {
    stubFetch(url => url.endsWith("/mine") ? ok({ requests: [seekerPending] }) : ok({ messages: [] }));
    window.history.replaceState({}, "", "/conversation/601");
    try {
      renderPage();
      const links = await screen.findAllByRole("link", { name: "My referrals" });
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href")).toBe("/requests");
      expect(screen.queryByRole("link", { name: "All requests" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Referral queue" })).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("renders the approved conversation and sends a message through the request-scoped endpoint", async () => {
    let messageCount = 1;
    stubFetch(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        expect(url).toBe("/api/company-referrals/601/conversation");
        expect(JSON.parse(String(init.body))).toEqual({ body: "Thank you — what should I prepare next?" });
        messageCount = 2;
        return ok({ message: { id: 2 } });
      }
      if (url.endsWith("/mine")) return ok({ requests: [seekerApproved] });
      return ok({ messages: messageCount === 1 ? [{ id: 1, body: "I accepted your referral request.", createdAt: "2026-08-19T09:00:00.000Z", isMine: false }] : [{ id: 1, body: "I accepted your referral request.", createdAt: "2026-08-19T09:00:00.000Z", isMine: false }, { id: 2, body: "Thank you — what should I prepare next?", createdAt: "2026-08-19T09:01:00.000Z", isMine: true }] });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("I accepted your referral request.")).toBeTruthy());
    // The referrer's name is never exposed to the seeker.
    expect(screen.getByText("Referrer")).toBeTruthy();
    expect(screen.queryByText(/Someone at/)).toBeNull();
    const composer = screen.getByLabelText("Message");
    fireEvent.change(composer, { target: { value: "Thank you — what should I prepare next?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText("Thank you — what should I prepare next?")).toBeTruthy());
  });

  it("asks the accepted seeker to confirm the referral email only while part B is on; progress opens once referred (kit v4)", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [seekerApproved] }) : ok({ messages: [] })));
    renderPage();
    await screen.findByText("Product Designer", { exact: false });
    // D-038-reconcile R-2: the confirm route answers 409 while part B is off, so no control is offered.
    if (REFERRED_DEADLINE_ENABLED) {
      expect(screen.getByRole("button", { name: "I got the referral email" })).toBeTruthy();
    } else {
      expect(screen.queryByRole("button", { name: "I got the referral email" })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: /Mark Interviewing/ })).toBeNull();
  });

  it("lets the referred seeker record the next factual progress milestone", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/progress")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({ status: "interview" });
        return ok({ progress: { status: "interview", changed: true } });
      }
      if (url.endsWith("/mine")) return ok({ requests: [{ ...seekerApproved, status: "intro_made" }] });
      return ok({ messages: [] });
    });
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Mark Interviewing" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/progress", expect.objectContaining({ method: "POST" })));
  });

  it("reveals the referrer's name and title to the seeker only after accept", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerApproved, status: "approved", referrerId: 9, referrerName: "Priya Nair", referrerTitle: "Staff Designer" }] }) : ok({ messages: [] })));
    renderPage();
    expect(await screen.findByText("Priya Nair · Staff Designer")).toBeTruthy();
  });

  it("keeps the referrer anonymous to the seeker while the ask is pending", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerPending, referrerName: "Priya Nair" }] }) : ok({ messages: [] })));
    renderPage();
    await screen.findByText(/Waiting for a verified/);
    expect(screen.queryByText(/Priya Nair/)).toBeNull();
  });

  it("shows the referred seeker the reference ID the referrer recorded", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerApproved, status: "intro_made" }] }) : ok({ messages: [], referenceId: "TC-4410" })));
    renderPage();
    expect(await screen.findByText("TC-4410")).toBeTruthy();
    expect(screen.getByText(/Reference ID/)).toBeTruthy();
  });

  it("shows the seeker the kit's kind pass note, never the raw decline text", async () => {
    stubFetch(url => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerApproved, status: "declined", referrerMessage: "I do not think this role is the right fit for my referral." }] }) : ok({ messages: [] })));
    renderPage();
    expect(await screen.findByText(DECLINED_LINE)).toBeTruthy();
    expect(DECLINED_LINE).toBe(seekerTerminalLine("declined", { claimed: true }));
    expect(screen.queryByText(/right fit for my referral/)).toBeNull();
  });

  it("marks the referral submitted through the referrer's Mark as referred", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/progress")) {
        expect(JSON.parse(String(init?.body))).toEqual({ status: "intro_made" });
        return ok({ progress: { status: "intro_made", changed: true } });
      }
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      return ok({ request: { ...referrerPreview, status: "approved", referrerId: 9, candidateName: "Asha R.", attachments: [] } });
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText("Submit through your company.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Mark as referred/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirm/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/progress", expect.objectContaining({ method: "POST" })));
  });

  // FIRSTVISIT-hired-ending (§2.22): after the seeker marks Hired the server now serves the closed request to the
  // referrer who accepted it (server/hiredEnding.test.ts), so the page shows the happy ending and the thank-you
  // message instead of "This thread isn't available."
  it("shows the referrer the Hired ending, the thank-you and a file whose access has ended", async () => {
    stubFetch(url => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      if (url.endsWith("/conversation")) return ok({ messages: [{ id: 1, body: "Thank you for opening the door.", createdAt: "2026-12-09T05:06:00.000Z", isMine: false }], progressStatus: "closed", referenceId: "TC-4410" });
      return ok({ request: { ...referrerPreview, status: "closed", referrerId: 9, candidateName: "Asha R.", attachments: [{ id: 7, fileName: "asha-resume.pdf", mimeType: "application/pdf", fileSize: 2048 }] } });
    });
    renderPage();
    expect(await screen.findByText("Hired. Thank you for opening this door.")).toBeTruthy();
    expect(await screen.findByText("Thank you for opening the door.")).toBeTruthy();
    expect(screen.getAllByText("Asha R.").length).toBeGreaterThan(0);
    expect(screen.queryByText(/This thread isn.t available/)).toBeNull();
    expect(screen.queryByRole("link", { name: /asha-resume\.pdf/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Mark as referred/ })).toBeNull();
  });

  it("sends the optional portal reference ID with Mark as referred", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/progress")) { bodies.push(JSON.parse(String(init?.body))); return ok({ progress: { status: "intro_made", changed: true } }); }
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      return ok({ request: { ...referrerPreview, status: "approved", referrerId: 9, candidateName: "Asha R.", attachments: [] } });
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText("Submit through your company.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Mark as referred/ }));
    expect(await screen.findByText(/Optional: add your portal/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reference ID/), { target: { value: " TC-4410 " } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
    await waitFor(() => expect(bodies).toEqual([{ status: "intro_made", referenceId: "TC-4410" }]));
  });
  it("shows a retryable error when the network fails, then recovers", async () => {
    let attempts = 0;
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) { attempts += 1; if (attempts === 1) throw new TypeError("Failed to fetch"); return ok({ requests: [seekerPending] }); }
      return fail(404, "gone");
    });
    renderPage();
    expect(await screen.findByText("This thread isn’t available.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't reach skipwait.me/);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Waiting for a verified/)).toBeTruthy();
  });

  it("treats an unclaimed closed ask as expired, never hired, with no composer", async () => {
    stubFetch(async (url: string) => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerPending, status: "closed", referrerId: null }] }) : fail(404, "gone")));
    renderPage();
    expect(await screen.findByText("Nobody could take it. This referral request is closed.")).toBeTruthy();
    expect(screen.queryByText(/7 days/)).toBeNull();
    expect(screen.queryByText(/slot is free/i)).toBeNull();
    expect(screen.queryByText("Hired. Congratulations.")).toBeNull();
    expect(screen.getByRole("link", { name: /Find another referrer/ }).getAttribute("href")).toBe("/explore");
    expect(screen.queryByLabelText("Message")).toBeNull();
  });

  it("shows the Hired thank-you link for the specific referrer on a closed ask (ROW20-CD / D-149)", async () => {
    stubFetch(async (url: string) => (
      url.endsWith("/mine")
        ? ok({ requests: [{ ...seekerApproved, status: "closed", referrerId: 9, referrerName: "Priya Nair", referrerTitle: "Staff Designer" }] })
        : ok({ messages: [] })
    ));
    renderPage();
    const link = await screen.findByRole("link", { name: "Thank Priya" });
    expect(link.getAttribute("href")).toBe("/landed?request=601");
  });

  it("hides withdraw once a verified employee has claimed the pending ask", async () => {
    stubFetch(async (url: string) => (url.endsWith("/mine") ? ok({ requests: [{ ...seekerPending, referrerId: 77 }] }) : fail(404, "gone")));
    renderPage();
    expect(await screen.findByText(/is reviewing your request/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Withdraw request/ })).toBeNull();
  });

  it("denies a pending seeker the message box at the page level, not just the component's prop (packet item 3)", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/withdraw")) return ok({ withdrawn: true, requestId: 601, status: "withdrawn" });
      if (String(url).endsWith("/conversation")) return ok({ messages: [{ id: 1, body: "leak", isMine: false, createdAt: "2026-10-20T10:42:00.000Z" }] });
      return ok({ requests: [{ ...seekerPending, referrerId: 77, companyName: "Wipro", companyInitials: "W" }] });
    });
    stubFetch(fetchMock);
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Get referred at Wipro." });
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    // The page never even asks for the messages a pending seeker may not read.
    expect(fetchMock.mock.calls.some(call => String(call[0]).endsWith("/conversation"))).toBe(false);
  });

  it("offers Withdraw on a personal-link ask its employee has not acted on, with truthful waiting copy (D-050)", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/withdraw")) return ok({ withdrawn: true, requestId: 601, status: "withdrawn" });
      return ok({ requests: [{ ...seekerPending, referrerId: 77, queueStatus: "available_for_review", heldForReferrer: true, createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }] });
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText(/Sent privately/)).toBeTruthy();
    expect(screen.getByText(/Sent privately to the acme\.com employee whose link you used\. Expires in 5 days if they don't respond/)).toBeTruthy();
    expect(screen.queryByText(/is reviewing your request/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Withdraw request/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/withdraw", expect.objectContaining({ method: "POST" })));
  });

  it("offers Withdraw on a delivered ask nobody picked up (unclaimedAssignment), and its dialog uses the shared visible-withdraw line (P0-allocated-ask-stuck)", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/withdraw")) return ok({ withdrawn: true, requestId: 601, status: "withdrawn" });
      return ok({ requests: [{ ...seekerPending, referrerId: 77, queueStatus: "available_for_review", heldForReferrer: false, unclaimedAssignment: true }] });
    });
    stubFetch(fetchMock);
    renderPage();
    expect(await screen.findByText(/is reviewing your request/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Withdraw request/ }));
    expect(await screen.findByText(WITHDRAW_CONFIRM_VISIBLE)).toBeTruthy();
    expect(WITHDRAW_CONFIRM_VISIBLE).toBe(withdrawConfirmLine("available_for_review"));
    expect(screen.queryByText(WITHDRAW_CONFIRM_AWAITING)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/withdraw", expect.objectContaining({ method: "POST" })));
  });

  it("gives the referrer who accepted the candidate, the resume and the note the ask was sent with", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      if (url.endsWith("/conversation")) return ok({ messages: [] });
      return ok({ request: { ...referrerPreview, status: "intro_made", referrerId: 9, attachments: [{ id: 31, fileName: "Resume.pdf", url: "/api/documents/31" }] } });
    });
    renderPage();
    expect((await screen.findAllByText("Asha R.")).length).toBeGreaterThan(0);
    // Opened straight from the claimed detail, with no preview loaded first: the
    // ask's role title and note come from that response alone (D-019(d)).
    expect(screen.getAllByText("Product Designer").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/I have led two end-to-end redesigns/).length).toBeGreaterThan(0);
    const resumeLinks = screen.getAllByRole("link", { name: /Resume\.pdf/ });
    expect(resumeLinks.length).toBeGreaterThan(0);
    expect(resumeLinks.every(link => link.getAttribute("href") === "/api/documents/31")).toBe(true);
    expect(screen.getByText("Rahul K.")).toBeTruthy();
    expect(screen.getByText("Referred", { exact: true })).toBeTruthy();
    expect(screen.getByLabelText("Message")).toBeTruthy();
  });

  // D-019(e): a claimed ask stays anonymous until acceptance, and an accepted
  // referrer whose resume access ended is told so instead of getting a dead link.
  it("keeps a claimed but not yet accepted ask anonymous while counting its locked files", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      return ok({ request: { id: 601, title: "Product Designer", targetRoleUrl: null, companyDomain: "acme.com", status: "pending", referrerId: 9, candidateMessage: "I have led two end-to-end redesigns.", attachments: [{ mimeType: "application/pdf", fileSize: 10, availability: "after_claim" }] } });
    });
    renderPage();
    expect(await screen.findByText("Seeker · identity hidden")).toBeTruthy();
    expect(screen.getByText(/I have led two end-to-end redesigns\./)).toBeTruthy();
    expect(screen.getByText("Resume and profile shared after acceptance")).toBeTruthy();
    expect(screen.queryByText("This thread isn't available.")).toBeNull();
  });

  it("names an accepted referrer's file whose access ended, without a dead link, and says so", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "accepted");
      if (url.endsWith("/conversation")) return ok({ messages: [] });
      return ok({ request: { id: 601, title: "Product Designer", targetRoleUrl: null, companyDomain: "acme.com", status: "approved", referrerId: 9, candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", attachments: [{ id: 31, fileName: "Asha_R_Resume.pdf", mimeType: "application/pdf", fileSize: 10, url: null }] } });
    });
    renderPage();
    expect(await screen.findByText("Asha R.")).toBeTruthy();
    expect(screen.getByText("Asha_R_Resume.pdf")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Asha_R_Resume/ })).toBeNull();
    expect(screen.getByText("Resume access has ended. Message the Job Seeker here if you still need it.")).toBeTruthy();
  });

  it("links an accepted referrer's file while access is active, with no access-ended line", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "accepted");
      if (url.endsWith("/conversation")) return ok({ messages: [] });
      return ok({ request: { id: 601, title: "Product Designer", targetRoleUrl: null, companyDomain: "acme.com", status: "approved", referrerId: 9, candidateName: "Asha R.", candidateMessage: "Note.", attachments: [{ id: 31, fileName: "Asha_R_Resume.pdf", mimeType: "application/pdf", fileSize: 10, url: "/api/documents/31" }] } });
    });
    renderPage();
    const resumeLinks = await screen.findAllByRole("link", { name: /Asha_R_Resume/ });
    expect(resumeLinks.length).toBeGreaterThan(0);
    expect(resumeLinks.every(link => link.getAttribute("href") === "/api/documents/31")).toBe(true);
    expect(screen.queryByText(/Resume access has ended/)).toBeNull();
  });

  it("keeps the accept confirmation open with the server error when accepting fails", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return ok({ request: referrerPreview });
      if (url.includes("/one-click-review")) return fail(409, "Another verified employee already accepted this request");
      return fail(404, "gone");
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & connect/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(screen.getByLabelText(/refer only through/));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    const confirmation = await screen.findByRole("group", { name: "Accept this request" });
    expect((await screen.findByRole("alert")).textContent).toBe("Another verified employee already accepted this request");
    expect(confirmation).toBeTruthy();
    // A retry keeps the referrer's own answer.
    expect((screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }) as HTMLInputElement).checked).toBe(true);
  });

  it("surfaces a failed message send without losing the draft", async () => {
    stubFetch(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return fail(403, "We could not send this private message");
      if (url.endsWith("/mine")) return ok({ requests: [seekerApproved] });
      return ok({ messages: [] });
    });
    renderPage();
    const composer = await screen.findByLabelText("Message");
    fireEvent.change(composer, { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("We could not send this private message")).toBeTruthy();
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Hello");
  });
});

// D-048-p3-conversation's goal contracts continue without any flag forcing.
describe("ReferralConversation referrer goal page (D-048-p3-conversation)", () => {
  const pendingFetch = (extra?: (url: string, init?: RequestInit) => unknown) => vi.fn(async (url: string, init?: RequestInit) => {
    const hit = extra?.(String(url), init);
    if (hit) return hit;
    if (String(url).endsWith("/mine")) return ok({ requests: [] });
    if (String(url).endsWith("/preview")) return ok({ request: referrerPreview });
    return fail(404, "gone");
  });
  const acceptedFetch = (status: string, extra?: (url: string, init?: RequestInit) => unknown) => vi.fn(async (url: string, init?: RequestInit) => {
    const hit = extra?.(String(url), init);
    if (hit) return hit;
    if (String(url).endsWith("/mine")) return ok({ requests: [] });
    if (String(url).endsWith("/preview")) return fail(404, "claimed");
    if (String(url).endsWith("/conversation")) return ok({ messages: [{ id: 1, body: "Thanks for accepting.", createdAt: "Wed 2026-08-19 2:30 PM IST (UTC+05:30)", isMine: false }], referenceId: null });
    return ok({ request: { ...referrerPreview, status, referrerId: 9, candidateName: "Asha R.", attachments: [{ id: 31, fileName: "Asha_R_Resume.pdf", url: "/api/documents/31" }] } });
  });

  // D-467 F3: g-num's negative word spacing squeezed "Referral request" to one word at 390.
  const expectWordLabel = (label: HTMLElement) => {
    expect(label.classList.contains("g-num")).toBe(false);
    expect(label.classList.contains("font-g-mono")).toBe(true);
  };

  it("labels the Referral request section in the mono kicker, not the numeral style (D-467 F3)", async () => {
    stubFetch(pendingFetch());
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expectWordLabel(within(page).getByRole("heading", { level: 2, name: "Referral request" }));
  });

  it("labels the accepted Conversation section in the mono kicker too (D-467 F3)", async () => {
    stubFetch(acceptedFetch("approved"));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expectWordLabel(await within(page).findByRole("heading", { level: 2, name: "Conversation" }));
    expectWordLabel(within(page).getByRole("heading", { level: 2, name: "Referral request" }));
  });

  it("renders the released goal referrer page by default without a surface override", async () => {
    stubFetch(pendingFetch());
    renderPage();
    expect(await screen.findByText("Would you refer this person?")).toBeTruthy();
    expect(screen.getByTestId("goal-referrer-conversation")).toBeTruthy();
  });

  it("renders the pending ask as a goal page: one next step, one black Accept, identity, resume and composer hidden (D-019)", async () => {
    stubFetch(pendingFetch());
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(within(page).getByRole("heading", { level: 1, name: "Would you refer this person?" })).toBeTruthy();
    // D-167 (3): the moved-page contract itself, not just its parts.
    assertGoalPage(page, CONVERSATION_GOAL);
    expect(within(page).getByText(/Product Designer/)).toBeTruthy();
    expect(within(page).getByRole("heading", { name: "Your next step" })).toBeTruthy();
    expect(page.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(within(page).getByRole("button", { name: /Accept & connect/ }).hasAttribute("data-g-primary")).toBe(true);
    expect(within(page).getByText("Seeker · identity hidden")).toBeTruthy();
    expect(within(page).getByText(/I have led two end-to-end redesigns/)).toBeTruthy();
    expect(within(page).getByText("Resume and profile shared after acceptance")).toBeTruthy();
    expect(screen.queryByText(/Asha R\./)).toBeNull();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByRole("link", { name: /Resume/ })).toBeNull();
  });

  it("accepts only after the official-process attestation, through one-click review", async () => {
    const vibrate = nativeHaptics();
    const fetchMock = pendingFetch(url => (url.includes("/one-click-review") ? ok({ status: "approved", vouchBasis: "profile_match", replayed: false }) : undefined));
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & connect/ }));
    const group = await screen.findByRole("group", { name: "Accept this request" });
    fireEvent.click(within(group).getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    expect(within(group).getByText(/both see names, and you.ll get the resume/)).toBeTruthy();
    const accept = within(group).getByRole("button", { name: /^Accept/ });
    expect(accept.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(accept);
    expect(vibrate).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/one-click-review"))).toBe(false);
    fireEvent.click(within(group).getByLabelText(/refer only through .+ official process/i));
    expect(vibrate).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: /^Accept/ }));
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(10);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/601/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }) }),
    ));
  });

  it.each([{ enabled: false, phone: true }, { enabled: true, phone: false }])("accepts without a tick when native=$enabled and phone=$phone", async ({ enabled, phone }) => {
    const vibrate = nativeHaptics(enabled, phone);
    const fetchMock = pendingFetch(url => url.includes("/one-click-review") ? ok({ status: "approved", vouchBasis: "known_work", replayed: false }) : undefined);
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & connect/ }));
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByLabelText(/refer only through/));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url.includes("/one-click-review"))).toBe(true));
    expect(vibrate).not.toHaveBeenCalled();
  });

  it.each(["accept", "referred"])("ticks only once while the final %s commit is pending", async kind => {
    const vibrate = nativeHaptics();
    const pending = new Promise<ReturnType<typeof ok>>(() => {});
    const mutation = (url: string) => url.includes("/one-click-review") || url.endsWith("/progress") ? pending : undefined;
    const fetchMock = kind === "accept" ? pendingFetch(mutation) : acceptedFetch("approved", mutation);
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: kind === "accept" ? "Accept & connect" : "Mark as referred" }));
    if (kind === "accept") { fireEvent.click(screen.getByRole("radio", { name: "I know their work" })); fireEvent.click(screen.getByLabelText(/refer only through/)); }
    const commit = screen.getByRole("button", { name: kind === "accept" ? "Accept" : "Confirm" });
    fireEvent.click(commit);
    fireEvent.click(commit);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(10);
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.includes("/one-click-review") || url.endsWith("/progress"))).toHaveLength(1));
  });

  it.each(["accept", "referred"])("opening and cancelling %s never ticks", async kind => {
    const vibrate = nativeHaptics();
    const fetchMock = kind === "accept" ? pendingFetch() : acceptedFetch("approved");
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: kind === "accept" ? "Accept & connect" : "Mark as referred" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(vibrate).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "POST" && !String(url).endsWith("/claim"))).toBe(false);
  });

  it("an offline final confirmation never ticks or submits", async () => {
    const vibrate = nativeHaptics();
    const fetchMock = pendingFetch();
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Accept & connect" }));
    fireEvent.click(screen.getByLabelText(/refer only through/));
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    fireEvent(window, new Event("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(vibrate).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url, init]) => init?.method === "POST" && !String(url).endsWith("/claim"))).toBe(false);
  });

  it("renders a server refusal of the accept in plain words and keeps the confirm open", async () => {
    stubFetch(pendingFetch(url => (url.includes("/one-click-review") ? fail(409, "Another verified employee already accepted this request") : undefined)));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Accept & connect/ }));
    const group = await screen.findByRole("group", { name: "Accept this request" });
    fireEvent.click(within(group).getByRole("radio", { name: "I know their work" }));
    fireEvent.click(within(group).getByLabelText(/official process/i));
    fireEvent.click(within(group).getByRole("button", { name: /^Accept/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Another verified employee already accepted this request");
    expect(screen.getByRole("group", { name: "Accept this request" })).toBeTruthy();
  });

  it("passes privately with an actively picked reason and says the identity stayed hidden (D-052)", async () => {
    const vibrate = nativeHaptics();
    const fetchMock = pendingFetch(url => (url.includes("/one-click-review") ? ok({ status: "passed", companyDomain: "acme.com" }) : undefined));
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
    const reasons = await screen.findAllByRole("radio");
    expect(reasons).toHaveLength(7);
    expect(reasons.filter(radio => radio.getAttribute("aria-checked") === "true")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /^Pass$/ }));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/one-click-review"))).toBe(false);
    fireEvent.click(screen.getByRole("radio", { name: /At capacity right now/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Pass$/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/601/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "timing", passReason: "at_capacity" }) }),
    ));
    expect(await screen.findByText(/You passed privately/)).toBeTruthy();
    expect(screen.getByText(/Your identity was never revealed/)).toBeTruthy();
    // A plain declined request keeps the D-021 open wording.
    expect(screen.getByText("The request stays open and costs nothing; if another verified employee there joins, they can see it. Your identity was never revealed.")).toBeTruthy();
    expect(screen.queryByText(/The request is closed/)).toBeNull();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("opens names, resume and messages only after acceptance, and marks Referred with the optional reference", async () => {
    const vibrate = nativeHaptics();
    const bodies: unknown[] = [];
    stubFetch(acceptedFetch("approved", (url, init) => {
      if (url.endsWith("/progress")) { bodies.push(JSON.parse(String(init?.body))); return ok({ progress: { status: "intro_made", changed: true } }); }
      return undefined;
    }));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(within(page).getAllByText("Asha R.").length).toBeGreaterThan(0);
    const resumeLinks = within(page).getAllByRole("link", { name: /Asha_R_Resume\.pdf/ });
    expect(resumeLinks.length).toBeGreaterThan(0);
    expect(resumeLinks.every(link => link.getAttribute("href") === "/api/documents/31")).toBe(true);
    expect(await within(page).findByText("Thanks for accepting.")).toBeTruthy();
    expect(within(page).getByLabelText("Message")).toBeTruthy();
    expect(page.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    fireEvent.click(within(page).getByRole("button", { name: /Mark as referred/ }));
    const group = await screen.findByRole("group", { name: "Mark as referred" });
    fireEvent.change(within(group).getByLabelText(/Reference ID/), { target: { value: " TC-4410 " } });
    expect(vibrate).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: /Confirm/ }));
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(10);
    await waitFor(() => expect(bodies).toEqual([{ status: "intro_made", referenceId: "TC-4410" }]));
  });

  it("sends a message as the accepted referrer and keeps the draft when the server refuses", async () => {
    const vibrate = nativeHaptics();
    stubFetch(acceptedFetch("approved", (url, init) => (init?.method === "POST" && url.endsWith("/conversation") ? fail(403, "We could not send this private message") : undefined)));
    renderPage();
    const composer = await screen.findByLabelText("Message");
    fireEvent.change(composer, { target: { value: "Submitted today." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("We could not send this private message")).toBeTruthy();
    expect((screen.getByLabelText("Message") as HTMLInputElement).value).toBe("Submitted today.");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it.runIf(REFERRED_DEADLINE_ENABLED)("extends the deadline without a commit haptic", async () => {
    const vibrate = nativeHaptics();
    const fetchMock = acceptedFetch("approved", (url, init) => {
      if (init?.method === "POST" && url.endsWith("/extend-referred-deadline")) return ok({ extended: true });
      if (url.endsWith("/601")) return ok({ request: { ...referrerPreview, status: "approved", referrerId: 9, referredDueAt: "2026-12-09T12:00:00.000Z", extensionUsed: false } });
      return undefined;
    });
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Need 3 more days" }));
    fireEvent.click(screen.getByRole("button", { name: "Extend" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/extend-referred-deadline", expect.objectContaining({ method: "POST" })));
    expect(vibrate).not.toHaveBeenCalled();
  });

  // #2078 (live QA, Dec 4): after a successful step back the request is no longer this referrer's, so the reload
  // was refused and the page kept the stale Accepted controls under that refusal.
  it.runIf(REFERRED_DEADLINE_ENABLED)("closes the page kindly after Step back instead of reloading a request that is no longer theirs", async () => {
    const vibrate = nativeHaptics();
    let steppedBack = false;
    stubFetch(acceptedFetch("approved", (url, init) => {
      if (init?.method === "POST" && url.endsWith("/step-back")) { steppedBack = true; return ok({ steppedBack: true }); }
      if (steppedBack && !url.endsWith("/mine")) return fail(403, "This private request is not assigned to your verified employee account");
      return undefined;
    }));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    fireEvent.click(await within(page).findByRole("button", { name: "I can’t refer this after all" }));
    const group = await screen.findByRole("group", { name: "Step back from this referral" });
    fireEvent.click(within(group).getByRole("button", { name: "Step back" }));
    expect(await within(page).findByRole("heading", { level: 1, name: "You stepped back." })).toBeTruthy();
    expect(within(page).getByText(/told kindly, and the request is open to your colleagues/)).toBeTruthy();
    expect(within(page).queryByRole("alert")).toBeNull();
    expect(within(page).queryByText(/not assigned to your verified employee account/)).toBeNull();
    expect(within(page).queryByRole("button", { name: /Mark as referred/ })).toBeNull();
    expect(within(page).queryByRole("button", { name: "I can’t refer this after all" })).toBeNull();
    expect(within(page).queryByLabelText("Message")).toBeNull();
    expect(within(page).queryByRole("link", { name: /Asha_R_Resume\.pdf/ })).toBeNull();
    expect(within(page).queryByText("Asha R.")).toBeNull();
    const primaries = page.querySelectorAll("[data-g-primary]");
    expect(primaries).toHaveLength(1);
    expect(primaries[0].textContent).toBe("Referral queue");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("states the referred outcome without promising a hire", async () => {
    stubFetch(acceptedFetch("intro_made"));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(within(page).getByText(/Companies decide hiring/)).toBeTruthy();
    expect(within(page).queryByRole("button", { name: /Mark as referred/ })).toBeNull();
  });

  it("keeps a claimed but not yet accepted ask anonymous with no composer", async () => {
    stubFetch(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      return ok({ request: { id: 601, title: "Product Designer", targetRoleUrl: null, companyDomain: "acme.com", status: "pending", referrerId: 9, candidateName: "Asha R.", candidateMessage: "Note.", attachments: [{ mimeType: "application/pdf", fileSize: 10, availability: "after_claim" }] } });
    });
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(within(page).getByText("Seeker · identity hidden")).toBeTruthy();
    expect(screen.queryByText(/Asha R\./)).toBeNull();
    expect(screen.queryByLabelText("Message")).toBeNull();
  });

  it("says the referrer is offline instead of failing silently", async () => {
    stubFetch(pendingFetch());
    renderPage();
    await screen.findByTestId("goal-referrer-conversation");
    const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    onTestFinished(() => onLine.mockRestore());
    fireEvent(window, new Event("offline"));
    expect(await screen.findByText(/You.re offline\. Your decision and messages can send/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Accept & connect/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows a verified referrer their own count as plain text and no seeker money copy, with the never-paid line (D-222 over D-055)", async () => {
    referrerAccessOverride.value = { status: "verified", access: { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "A" } };
    stubFetch(pendingFetch());
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills.length).toBeGreaterThan(0);
    for (const pill of pills) expect(pill.tagName).not.toBe("A");
    expect(screen.queryByRole("link", { name: /Open plan details/ })).toBeNull();
    expect(within(page).queryByText(/credit/i)).toBeNull();
    expect(within(page).getByText(/Referrers are never paid and never ask you for money\./)).toBeTruthy();
  });
  // #831 review findings (Cline · 4255 on 0da0c28).
  it("never offers Accept on a pending ask a colleague holds; says it is with a colleague (#831 F1)", async () => {
    meState.data = { id: 9 };
    stubFetch(vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "not available");
      return ok({ request: { ...referrerPreview, status: "pending", referrerId: 44, candidateName: null, attachments: [] } });
    }));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(within(page).getByRole("heading", { level: 1, name: "A colleague has this request." })).toBeTruthy();
    expect(within(page).queryByRole("button", { name: /Accept & connect/ })).toBeNull();
    expect(within(page).queryByRole("button", { name: /Pass privately/ })).toBeNull();
    // The back link and the next step's own "Referral queue" commit.
    expect(within(page).getAllByRole("link", { name: "Referral queue" })).toHaveLength(2);
    expect(screen.queryByText(/Asha R\./)).toBeNull();
  });

  it("offers no decision until the signed-in account is known when the ask names a referrer (#831 F1)", async () => {
    meState.data = undefined;
    stubFetch(vi.fn(async (url: string) => {
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "not available");
      return ok({ request: { ...referrerPreview, status: "pending", referrerId: 9, candidateName: null, attachments: [] } });
    }));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    await waitFor(() => expect(within(page).getByText(/Product Designer/)).toBeTruthy());
    expect(within(page).queryByRole("button", { name: /Accept & connect/ })).toBeNull();
  });

  // #831 F1 (Qoder · 6792): `GET /api/company-referrals/:id` serves
  // buildClaimedAskDetailView, whose allow-list has no decisionDueAt, so the
  // probe could never fill the deadline line. The page now reads only what the
  // routes actually serve; the deadline line is a server-field question for the
  // P0 lane and is not promised here.
  it("reads only the preview for a pending ask and never probes the claimed detail (#831 F1)", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith("/mine")) return ok({ requests: [] });
      if (String(url).endsWith("/preview")) return ok({ request: referrerPreview });
      if (String(url).includes("/messages")) return ok({ messages: [] });
      return fail(404, "gone");
    });
    stubFetch(fetchMock);
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(await within(page).findByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(within(page).getByRole("button", { name: /Pass privately/ })).toBeTruthy();
    expect(within(page).getByText(/No reply needed to pass/)).toBeTruthy();
    expect(within(page).queryByText(/^Accept or pass by /)).toBeNull();
    expect(fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.endsWith("/api/company-referrals/601"))).toEqual([]);
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("keeps the preview's pending card when no assignment exists, with no extra request (#831 F1)", async () => {
    const fetchMock = pendingFetch();
    stubFetch(fetchMock);
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(await within(page).findByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(within(page).queryByText(/^Accept or pass by /)).toBeNull();
    expect(fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.endsWith("/api/company-referrals/601"))).toEqual([]);
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("never renders a decision deadline from a field the server does not serve, even if a payload carries one (#831 F1)", async () => {
    stubFetch(vi.fn(async (url: string) => {
      if (String(url).endsWith("/mine")) return ok({ requests: [] });
      if (String(url).endsWith("/preview")) return ok({ request: { ...referrerPreview, decisionDueAt: "2026-11-14T09:00:00.000Z" } });
      if (String(url).includes("/messages")) return ok({ messages: [] });
      return fail(404, "gone");
    }));
    renderPage();
    const page = await screen.findByTestId("goal-referrer-conversation");
    expect(await within(page).findByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(within(page).queryByText(/^Accept or pass by /)).toBeNull();
    expect(within(page).getByText(/No reply needed to pass/)).toBeTruthy();
    expect(screen.queryByText(/nothing is held against you/i)).toBeNull();
    expect(captureSpy).not.toHaveBeenCalled();
  });

  it("opens the pass reasons as a bottom sheet on a phone, so the header and the ask stay unclipped (#831 F3)", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
    const fetchMock = pendingFetch(url => (url.includes("/one-click-review") ? ok({ status: "passed", companyDomain: "acme.com" }) : undefined));
    stubFetch(fetchMock);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
    const sheet = await screen.findByTestId("goal-sheet");
    expect(screen.queryByTestId("goal-pass-reasons")).toBeNull();
    const reasons = within(sheet).getAllByRole("radio");
    expect(reasons).toHaveLength(7);
    expect(reasons.filter(radio => radio.getAttribute("aria-checked") === "true")).toHaveLength(0);
    const pass = within(sheet).getByRole("button", { name: /^Pass$/ });
    expect(pass.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(reasons[3]!);
    fireEvent.click(within(sheet).getByRole("button", { name: /^Pass$/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes("/one-click-review") && String((init as RequestInit | undefined)?.body).includes("declined"))).toBe(true));
  });
});

// REFER-conversation-accept-step-focus (D-1047): the conversation page's accept step behaves like the
// queue's (MyCompanyInbox.tsx:489-499,542,552-553,563): opening Accept & connect moves focus into the
// step and announces the open state on the opener; closing without accepting returns focus to it.
describe("ReferralConversation accept step focus (REFER-conversation-accept-step-focus)", () => {
  const pendingConversation = () => vi.fn(async (url: string) => {
    if (String(url).endsWith("/mine")) return ok({ requests: [] });
    if (String(url).endsWith("/preview")) return ok({ request: referrerPreview });
    if (String(url).includes("/messages")) return ok({ messages: [] });
    return fail(404, "gone");
  });

  it("moves focus into the accept step and announces the open state on the opener", async () => {
    stubFetch(pendingConversation());
    renderPage();
    const opener = await screen.findByRole("button", { name: /Accept & connect/ });
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(opener.getAttribute("aria-controls")).toBeNull();
    fireEvent.click(opener);
    const group = await screen.findByRole("group", { name: "Accept this request" });
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(group.id).not.toBe("");
    expect(opener.getAttribute("aria-controls")).toBe(group.id);
    expect(group.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("type")).toBe("radio");
  });

  it("returns focus to the opener when the accept step is cancelled", async () => {
    stubFetch(pendingConversation());
    renderPage();
    const opener = await screen.findByRole("button", { name: /Accept & connect/ });
    fireEvent.click(opener);
    await screen.findByRole("group", { name: "Accept this request" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Accept this request" })).toBeNull();
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(opener);
  });
});

// REFER-clarify-claim-event (D-4600): the released pre-accept question panel only reads can_ask while the viewer
// holds a current claim event. Opening a deciding pending referrer thread claims the request once (the idempotent
// claim:<userId> operation), then remounts the panel so it reads can_ask; an accepted thread claims nothing.
describe("ReferralConversation claims a deciding pending request for review (REFER-clarify-claim-event)", () => {
  const deadline = new Date(Date.now() + 60 * 60_000).toISOString();
  const claimPosts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/claim") && (init as RequestInit | undefined)?.method === "POST");
  const evidence = () => ok({ requestId: 601, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });

  it("opening a deciding pending thread posts the claim once and the released panel then offers the anonymous question", async () => {
    let claimed = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/claim") && init?.method === "POST") { claimed = true; return ok({ requestId: 601, claimed: true, replayed: false }); }
      if (path.includes("/pre-accept-question")) return ok(claimed ? { state: "can_ask", claimEventId: 77, replyDeadlineAt: deadline } : { state: "unavailable" });
      if (path.endsWith("/mine")) return ok({ requests: [] });
      if (path.endsWith("/601/preview")) return ok({ request: referrerPreview });
      if (path.includes("/evidence")) return evidence();
      return ok({ messages: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByRole("heading", { name: "Would you refer this person?" });
    const ask = await screen.findByRole("button", { name: "Ask one anonymous question" });
    expect(claimPosts(fetchMock)).toHaveLength(1);
    expect(String(claimPosts(fetchMock)[0]?.[0])).toBe("/api/company-referrals/601/claim");
    expect(claimPosts(fetchMock)[0]?.[1]).toMatchObject({ method: "POST" });
    fireEvent.click(ask);
    expect(await screen.findByLabelText("Your question")).toBeTruthy();
    expect(claimPosts(fetchMock)).toHaveLength(1);
  });

  it("an accepted thread posts no claim", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith("/mine")) return ok({ requests: [] });
      if (path.endsWith("/601/preview")) return fail(404, "claimed");
      if (path.includes("/evidence")) return evidence();
      if (path.includes("/api/company-referrals/601/conversation")) return ok({ messages: [] });
      return ok({ request: { ...referrerPreview, status: "approved", referrerId: 9, candidateName: "Asha R.", attachments: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByRole("heading", { name: "Submit through your company." });
    expect(claimPosts(fetchMock)).toHaveLength(0);
  });

  it("a refused claim shows its existing message and the decision stays available", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith("/claim") && init?.method === "POST") return fail(409, "You can hold 5 asks at once. Accept or pass one of them first.");
      if (path.includes("/pre-accept-question")) return ok({ state: "unavailable" });
      if (path.endsWith("/mine")) return ok({ requests: [] });
      if (path.endsWith("/601/preview")) return ok({ request: referrerPreview });
      if (path.includes("/evidence")) return evidence();
      return ok({ messages: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByRole("heading", { name: "Would you refer this person?" });
    expect(await screen.findByText("You can hold 5 asks at once. Accept or pass one of them first.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
    expect(claimPosts(fetchMock)).toHaveLength(1);
  });
});
