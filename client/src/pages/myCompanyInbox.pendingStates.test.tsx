// @vitest-environment jsdom
// Queue pending-state behaviour on the goal page (D-048 phase 3 W1): the
// decision dock (Pass privately / Accept & connect), the pass sheet posting a
// reason in one click, load-failure recovery, the accept race, the mono
// countdown and the honest slow-load caption.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
// D-174-no-expiry-release: this suite pins the legacy ask clocks, so it forces the switch off; the
// no-expiry path is pinned in the *.noExpiry tests and e2e/reconfirm-money.e2e.ts (D-411).
vi.mock("../../../shared/askNoExpiry", async importOriginal => ({
  ...await importOriginal<typeof import("../../../shared/askNoExpiry")>(),
  ASK_NO_EXPIRY_ENABLED: false,
}));
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";

const Queue = () => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>;

const { go, getToken } = vi.hoisted(() => ({ go: vi.fn(), getToken: vi.fn().mockResolvedValue("test-token") }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, getToken }),
  useUser: () => ({ user: { emailAddresses: [{ emailAddress: "employee@acme.com", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>, useLocation: () => ["/queue", go], useSearch: () => "" }));
// The verified-referrer gate itself is covered in myCompanyInbox.serverAccess.test.tsx; these cases start verified.
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "acme.com", companyName: null, companyInitials: null } }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const previewPayload = { request: { id: 7, candidateName: "Avery", candidateMessage: "I led a measurable product design launch.", companyDomain: "acme.com", targetRoleUrl: "https://careers.acme.com/jobs/design", attachments: [{ id: 1, fileName: "avery-resume.pdf" }], publicRef: "R-8F3K2" } };
const inboxItem = { id: 7, targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", companyName: "Acme", status: "pending", referrerId: null, savedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), attachmentCount: 1, isClaimedByYou: false, publicRef: "R-8F3K2" };

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // CLARIFY-release: the pre-accept panel is on; this fixture has no clarification.
    if (url.includes("/pre-accept-question")) return { ok: true, json: async () => ({ state: "unavailable" }) };
    // VOUCH-evidence (D-572) shared evidence read: this fixture has no evidence.
    const evidenceId = url.match(/\/api\/company-referrals\/(\d+)\/evidence$/)?.[1];
    if (evidenceId) return { ok: true, json: async () => ({ requestId: Number(evidenceId), pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } }) };
    const body = handler(url, init) as { __status?: number } | undefined;
    if (body && typeof body === "object" && "__status" in body) return { ok: false, status: body.__status, json: async () => ({ error: (body as { error?: string }).error }) };
    return { ok: true, json: async () => body ?? {} };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); getToken.mockResolvedValue("test-token"); });

/** FIRSTVISIT-accept-confirm: accepting is two steps. Answer how they know the person (REFER-honest-vouch), tick the open step's official-process line, press its Accept. */
function confirmOpenAcceptStep() {
  const step = screen.getByRole("group", { name: "Accept this request" });
  fireEvent.click(within(step).getByRole("radio", { name: "I know their work" }));
  fireEvent.click(within(step).getByRole("checkbox"));
  fireEvent.click(within(step).getByRole("button", { name: "Accept" }));
}

describe("My Company Inbox pending states", () => {
  it("passes privately with one reason click, and Cancel records nothing", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/one-click-review")) return { status: "declined" };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
    const sheet = await screen.findByTestId("goal-sheet");
    expect(sheet.textContent).toContain("Never your name.");
    // Seven reasons, including Prefer not to say; nothing posted until one is picked.
    expect(screen.getByRole("button", { name: /Not my team or function/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Prefer not to say/ })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/one-click-review"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("goal-sheet")).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/one-click-review"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(screen.getByRole("button", { name: /Not my team or function/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/7/one-click-review", expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit", passReason: "not_my_team" }) })));
  });

  // REFER-queue-pass-button-dialog-state: the Pass privately button says it opens a dialog and whether it is open,
  // matching the conversation page's button (ReferrerConversation) and the queue's own Accept & connect button.
  it("announces the pass sheet as a dialog on the Pass privately button, open and closed", async () => {
    stubFetch((url) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    const passButton = await screen.findByRole("button", { name: /Pass privately/ });
    await waitFor(() => expect(passButton.getAttribute("aria-disabled")).not.toBe("true"));
    expect(passButton.getAttribute("aria-haspopup")).toBe("dialog");
    expect(passButton.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(passButton);
    await screen.findByTestId("goal-sheet");
    expect(passButton.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("goal-sheet")).toBeNull();
    expect(passButton.getAttribute("aria-expanded")).toBe("false");
  });

  it("announces the pass sheet's one-tap reasons as a labelled group of buttons, not a radiogroup (D-1023)", async () => {
    stubFetch((url) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
    const sheet = await screen.findByTestId("goal-sheet");
    // WAI-ARIA 1.2: a radiogroup must own role="radio" children; these are one-tap buttons with no checked state.
    expect(within(sheet).queryByRole("radiogroup")).toBeNull();
    const group = within(sheet).getByRole("group", { name: "Pass reason" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons).toHaveLength(7);
    expect(buttons.every(button => button.getAttribute("role") === null)).toBe(true);
  });

  it("keeps the queue intact and offers Try again when the inbox fails to load", async () => {
    let attempts = 0;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/inbox?scope=new")) { attempts += 1; return attempts === 1 ? { __status: 503, error: "Private company inbox is temporarily unavailable" } : { requests: [] }; }
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/api/referrer/home")) return { home: { routing: { state: "at_capacity" } } };
      return {};
    });
    render(<Queue />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your queue");
    expect(alert.textContent).toContain("Private company inbox is temporarily unavailable");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await screen.findByText("Ready to help?")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/inbox?scope=new")).length).toBeGreaterThanOrEqual(2);
  });

  it("surfaces the race-condition copy and keeps the queue in view", async () => {
    stubFetch((url, init) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/one-click-review") && init?.method === "POST") return { __status: 409, error: "This referral request is no longer available" };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    const opener = await screen.findByRole("button", { name: /Accept & connect/ });
    await waitFor(() => expect(opener.getAttribute("aria-disabled")).not.toBe("true"));
    fireEvent.click(opener);
    confirmOpenAcceptStep();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Accept failed");
    expect(alert.textContent).toContain("Another employee accepted this request a moment earlier. Nothing was charged to you.");
    expect(alert.textContent).not.toMatch(/\bcredit/i);
    // The list stays in view; the referrer picks the next ask.
    expect(screen.getByRole("button", { name: /Private referral request/ })).toBeTruthy();
  });

  it("surfaces the pass-race copy with no money term when a decline is refused", async () => {
    stubFetch((url, init) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/one-click-review") && init?.method === "POST") return { __status: 409, error: "This referral request is no longer available" };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Not my team or function/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Pass failed");
    expect(alert.textContent).not.toContain("Accept failed");
    expect(alert.textContent).not.toMatch(/charged/i);
    expect(alert.textContent).toContain("Another employee accepted this request a moment earlier. Nothing changed for you.");
    expect(screen.getByRole("button", { name: /Private referral request/ })).toBeTruthy();
  });

  it("shows the mono ask countdown on the row and the detail", async () => {
    stubFetch((url) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    const row = await screen.findByRole("button", { name: /Private referral request/ });
    expect(row.textContent).toMatch(/\d+ days left/);
    fireEvent.click(row);
    const detail = await screen.findByTestId("goal-detail-pane");
    expect(detail.textContent).toMatch(/\d+ days left/);
    expect(detail.textContent).toContain("R-8F3K2");
  });

  // D-4020: a hung inbox now ends at a bounded load error instead of a permanent slow-load skeleton.
  it("offers Try again after a hung inbox reaches the ten-second read limit", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    render(<Queue />);
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your queue");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
  });
});

describe("REFER-queue-skeleton-block: only inbox reads hold the queue", () => {
  const jsonResponse = (body: object) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  const pendingResponse = () => new Promise<Response>(() => undefined);
  const deferredResponse = () => {
    let respond: (value: Response) => void = () => undefined;
    const promise = new Promise<Response>(resolve => { respond = resolve; });
    return { promise, respond: (value: Response) => respond(value) };
  };
  const fresh = { ...inboxItem, jobTitle: "Frontend engineer" };
  const saved = { ...inboxItem, id: 8, jobTitle: "Platform engineer" };
  const expectRows = () => {
    expect(screen.getByRole("button", { name: /Frontend engineer/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Platform engineer/ })).toBeTruthy();
    expect(screen.getByText((_, node) => node?.tagName === "SPAN" && node.textContent === "2 waiting")).toBeTruthy();
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  };

  it("renders both inbox lists while home and preferences never answer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/referrer/home" || url === "/api/referrer-preferences") return pendingResponse();
      return jsonResponse({ requests: url.includes("scope=new") ? [fresh] : [saved] });
    }));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expectRows();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expectRows();
  });

  it("uses the prefetched cookie-session lists while the prefetched optional reads hang", async () => {
    vi.useFakeTimers();
    getToken.mockResolvedValue(null);
    vi.stubGlobal("__swQueue", { at: Date.now(), fresh: Promise.resolve(jsonResponse({ requests: [fresh] })), saved: Promise.resolve(jsonResponse({ requests: [saved] })), home: pendingResponse(), prefs: pendingResponse() });
    const fetchMock = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expectRows();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["new", "saved"])("offers recovery when the %s inbox transport never answers", async scope => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === `/api/company-referrals/inbox?scope=${scope}` ? pendingResponse() : jsonResponse({ requests: [] })));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(9_999); });
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2); });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your queue");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
  });

  it("also bounds a prefetched inbox promise that never resolves", async () => {
    vi.useFakeTimers();
    getToken.mockResolvedValue(null);
    vi.stubGlobal("__swQueue", { at: Date.now(), fresh: pendingResponse(), saved: Promise.resolve(jsonResponse({ requests: [] })) });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your queue");
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
  });

  it("also bounds token lookup before an inbox request can start", async () => {
    vi.useFakeTimers();
    getToken.mockImplementation(() => new Promise<string>(() => undefined));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your queue");
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
  });

  it("also bounds a response whose JSON body never finishes", async () => {
    vi.useFakeTimers();
    const bodyPending = jsonResponse({});
    vi.spyOn(bodyPending, "json").mockImplementation(() => new Promise<object>(() => undefined));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("scope=new") ? bodyPending : jsonResponse({ requests: [] })));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    expect(screen.getByRole("alert").textContent).toContain("We could not load your queue");
    expect(screen.queryByTestId("goal-skeleton-rows")).toBeNull();
  });

  it("keeps the successful retry when an inbox answer arrives after its timeout", async () => {
    vi.useFakeTimers();
    const late = deferredResponse();
    let inboxReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("scope=new")) return ++inboxReads === 1 ? late.promise : jsonResponse({ requests: [fresh] });
      return jsonResponse({ requests: [] });
    }));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_001); });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(screen.getByRole("button", { name: /Frontend engineer/ })).toBeTruthy();
    await act(async () => { late.respond(jsonResponse({ requests: [{ ...fresh, jobTitle: "Outdated role" }] })); });
    expect(screen.getByRole("button", { name: /Frontend engineer/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Outdated role/ })).toBeNull();
  });

  it("keeps the routing retry when the initial optional answer arrives later", async () => {
    vi.useFakeTimers();
    const late = deferredResponse();
    let homeReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/referrer/home") return ++homeReads === 1 ? late.promise : jsonResponse({ home: { routing: { state: "paused" } } });
      return jsonResponse({ requests: [] });
    }));
    render(<Queue />);
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(screen.getByText("We couldn't check your referral capacity")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText("New referral requests are paused")).toBeTruthy();
    await act(async () => { late.respond(jsonResponse({ home: { routing: { state: "active" } } })); });
    expect(screen.getByText("New referral requests are paused")).toBeTruthy();
    expect(screen.queryByText("No referrals to review right now.")).toBeNull();
  });
});

describe("queue empty state follows routing state", () => {
  const stubRouting = (state: string, notifyNewAsk?: boolean) => stubFetch((url) => {
    if (url.includes("/api/referrer/home")) return { home: { routing: { state } } };
    if (url.includes("/api/referrer-preferences")) return { preferences: typeof notifyNewAsk === "boolean" ? { notifyNewAsk } : {} };
    if (url.includes("/inbox")) return { requests: [] };
    return {};
  });

  it("paused referrers see the paused state with a settings path and no open-capacity button", async () => {
    stubRouting("paused");
    render(<Queue />);
    expect(await screen.findByText("New referral requests are paused")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Open referral capacity/ })).toBeNull();
  });

  it("active referrers with the review email on see the email promise and no open-capacity button", async () => {
    stubRouting("active", true);
    render(<Queue />);
    expect(await screen.findByText("No referrals to review right now.")).toBeTruthy();
    expect(screen.getByText("Enjoy the quiet. We'll email you when a private referral request for your company arrives.")).toBeTruthy();
    expect(screen.queryByText(/New referral requests show up here/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Open referral capacity/ })).toBeNull();
  });

  it("active referrers who turned the review email off see the plain quiet line and no email promise", async () => {
    stubRouting("active", false);
    render(<Queue />);
    expect(await screen.findByText("No referrals to review right now.")).toBeTruthy();
    expect(screen.getByText("Enjoy the quiet. New referral requests show up here.")).toBeTruthy();
    expect(screen.queryByText(/email you/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Open referral capacity/ })).toBeNull();
  });

  it("keeps the plain quiet line when the email preference is unknown", async () => {
    stubRouting("active");
    render(<Queue />);
    expect(await screen.findByText("No referrals to review right now.")).toBeTruthy();
    expect(screen.getByText("Enjoy the quiet. New referral requests show up here.")).toBeTruthy();
    expect(screen.queryByText(/email you/)).toBeNull();
  });

  it("at-capacity referrers keep the open-capacity nudge", async () => {
    stubRouting("at_capacity");
    render(<Queue />);
    expect(await screen.findByText("Ready to help?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open referral capacity" })).toBeTruthy();
  });

  const expectUnknownRouting = async (homeResponse: unknown) => {
    stubFetch((url) => {
      if (url.includes("/api/referrer/home")) return homeResponse;
      if (url.includes("/api/referrer-preferences")) return { preferences: { notifyNewAsk: true } };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    expect(await screen.findByText("We couldn't check your referral capacity")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Ready to help?")).toBeNull();
    expect(screen.queryByRole("button", { name: /Open referral capacity/ })).toBeNull();
  };

  it("shows an honest retry and never the open-capacity nudge when the routing read fails", async () => {
    await expectUnknownRouting({ __status: 503, error: "Referrer home is temporarily unavailable" });
  });

  it("treats an empty routing answer as unknown and never offers capacity", async () => {
    await expectUnknownRouting({});
  });

  it("treats a malformed routing answer as unknown and never offers capacity", async () => {
    await expectUnknownRouting({ home: { routing: { state: "unexpected" } } });
  });

  const retryCases: Array<[state: "paused" | "active" | "at_capacity", expectedText: string, expectedAction: string | null]> = [
    ["paused", "New referral requests are paused", "Open settings"],
    ["active", "No referrals to review right now.", null],
    ["at_capacity", "Ready to help?", "Open referral capacity"],
  ];
  it.each(retryCases)("retry re-reads only the routing read and then shows the %s state", async (state, expectedText, expectedAction) => {
    let homeCalls = 0;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/api/referrer/home")) {
        homeCalls += 1;
        return homeCalls === 1 ? { __status: 503, error: "Referrer home is temporarily unavailable" } : { home: { routing: { state } } };
      }
      if (url.includes("/api/referrer-preferences")) return { preferences: { notifyNewAsk: true } };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    expect(await screen.findByText("We couldn't check your referral capacity")).toBeTruthy();
    const inboxCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes("/inbox")).length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(expectedText)).toBeTruthy();
    if (expectedAction) expect(screen.getByRole("button", { name: expectedAction })).toBeTruthy();
    else expect(screen.queryByRole("button", { name: /Open referral capacity/ })).toBeNull();
    expect(homeCalls).toBe(2);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/inbox")).length).toBe(inboxCalls);
  });

  // D-038-A: the referrer's own claim carries a 48-hour decision deadline; an ask nobody claimed does not.
  it("shows the decision deadline on the viewer's own claim, and only there", async () => {
    const dueAt = new Date(Date.now() + 30 * 3_600_000).toISOString();
    stubFetch((url) => {
      if (url.includes("/inbox?scope=new")) return { requests: [{ ...inboxItem, id: 7, referrerId: 2, isClaimedByYou: true, decisionDueAt: dueAt }, { ...inboxItem, id: 8, isClaimedByYou: false, decisionDueAt: null }] };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);

    expect(await screen.findByText("Decide within 30 hours")).toBeTruthy();
    // One chip, not one per card.
    expect(screen.getAllByText(/Decide within/)).toHaveLength(1);
  });

  describe("P1-queue-attestation: official-process attestation on /queue", () => {
    it("renders the official-process attestation with the company name directly above Accept and in keyboard help for a", async () => {
      stubFetch((url) => {
        if (url.includes("/preview")) return previewPayload;
        if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
        if (url.includes("/inbox")) return { requests: [] };
        return {};
      });
      render(<Queue />);
      fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));

      const acceptBtn = await screen.findByRole("button", { name: /Accept & connect/ });
      // The exact attestation sentence renders next to / directly above Accept with the company name
      const attestation = screen.getByText("By accepting, you confirm you'll refer only through Acme's official process.");
      expect(attestation).toBeTruthy();
      // In the keyboard help for 'a' (title on the button)
      expect(acceptBtn.getAttribute("title")).toBe("By accepting, you confirm you'll refer only through Acme's official process.");
    });

    it("the accept step opened by the button posts ethicsConfirmed: true only after the official-process line is ticked", async () => {
      const fetchMock = stubFetch((url) => {
        if (url.includes("/preview")) return previewPayload;
        if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
        if (url.includes("/inbox")) return { requests: [] };
        if (url.includes("/one-click-review")) return { status: "approved", vouchBasis: "known_work", replayed: false };
        return {};
      });
      render(<Queue />);
      fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));

      const acceptBtn = await screen.findByRole("button", { name: /Accept & connect/ });
      await waitFor(() => expect(acceptBtn.getAttribute("aria-disabled")).not.toBe("true"));
      fireEvent.click(acceptBtn);
      // The button only opens the step: nothing is decided, and nothing is confirmed on the referrer's behalf.
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/one-click-review"))).toHaveLength(0);
      confirmOpenAcceptStep();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/company-referrals/7/one-click-review",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }),
        })
      ));
    });

    it("pressing 'a' opens the accept step and posts nothing; its ticked Accept posts ethicsConfirmed: true", async () => {
      const fetchMock = stubFetch((url) => {
        if (url.includes("/preview")) return previewPayload;
        if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
        if (url.includes("/inbox")) return { requests: [] };
        if (url.includes("/one-click-review")) return { status: "approved", vouchBasis: "known_work", replayed: false };
        return {};
      });
      render(<Queue />);
      fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
      await screen.findByRole("button", { name: /Accept & connect/ });

      await waitFor(() => expect(screen.getByRole("button", { name: /Accept & connect/ }).getAttribute("aria-disabled")).not.toBe("true"));
      fireEvent.keyDown(window, { key: "a" });
      fireEvent.keyDown(window, { key: "a" });
      // Keys open confirm steps and never commit (DESIGN.md rule 15).
      expect(screen.getByRole("group", { name: "Accept this request" })).toBeTruthy();
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/one-click-review"))).toHaveLength(0);
      confirmOpenAcceptStep();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/company-referrals/7/one-click-review",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }),
        })
      ));
    });

    it("does not accept with 'a' while the pass sheet owns the keyboard, and restores the shortcut after Cancel", async () => {
      const fetchMock = stubFetch((url) => {
        if (url.includes("/preview")) return previewPayload;
        if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
        if (url.includes("/inbox")) return { requests: [] };
        if (url.includes("/one-click-review")) return { status: "approved", vouchBasis: "known_work", replayed: false };
        return {};
      });
      render(<Queue />);
      fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
      const reason = await screen.findByRole("button", { name: /Not my team or function/ });
      reason.focus();

      await act(async () => { fireEvent.keyDown(reason, { key: "a" }); });
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/one-click-review"))).toHaveLength(0);
      expect(screen.getByTestId("goal-sheet")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByTestId("goal-sheet")).toBeNull();
      await waitFor(() => expect(screen.getByRole("button", { name: /Accept & connect/ }).getAttribute("aria-disabled")).not.toBe("true"));
      // The shortcut is back: it opens the accept step, and still decides nothing by itself.
      fireEvent.keyDown(window, { key: "a" });
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/one-click-review"))).toHaveLength(0);
      confirmOpenAcceptStep();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/company-referrals/7/one-click-review",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }) })
      ));
    });

    it("pass path never posts ethicsConfirmed", async () => {
      const fetchMock = stubFetch((url) => {
        if (url.includes("/preview")) return previewPayload;
        if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
        if (url.includes("/inbox")) return { requests: [] };
        if (url.includes("/one-click-review")) return { status: "declined" };
        return {};
      });
      render(<Queue />);
      fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Pass privately/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Not my team or function/ }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        "/api/company-referrals/7/one-click-review",
        expect.objectContaining({ method: "POST" })
      ));
      const postCall = fetchMock.mock.calls.find(([url]) => String(url).includes("/one-click-review"));
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.ethicsConfirmed).toBeUndefined();
    });
  });
});

describe("REFER-queue-open-capacity-error: a failed open-capacity request stays in the at-capacity state", () => {
  it("keeps Ready to help?, shows the server's sentence, and the retry re-posts availability/open until it succeeds", async () => {
    let openAttempts = 0;
    const fetchMock = stubFetch((url, init) => {
      if (url.includes("/api/referrer/home")) return { home: { routing: { state: "at_capacity" } } };
      if (url.includes("/api/referrer-preferences")) return { preferences: { notifyNewAsk: true } };
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/availability/open") && init?.method === "POST") {
        openAttempts += 1;
        return openAttempts === 1
          ? { __status: 500, error: "We could not open a referral slot right now. Nothing changed." }
          : { availability: { allocatedCount: 0 } };
      }
      return {};
    });
    render(<Queue />);
    expect(await screen.findByText("Ready to help?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open referral capacity" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not open a referral slot right now. Nothing changed.");
    expect(screen.getByText("Ready to help?")).toBeTruthy();
    expect(screen.queryByText("We could not load your queue")).toBeNull();
    expect(screen.getByRole("button", { name: "Open referral capacity" })).toBeTruthy();
    expect(openAttempts).toBe(1);

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(openAttempts).toBe(2));
    expect(await screen.findByText("No waiting requests at your company right now.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("Ready to help?")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/availability/open") && init?.method === "POST")).toHaveLength(2);
  });

  it("keeps a failed inbox read on the queue-load error and Try again re-reads /inbox", async () => {
    let inboxAttempts = 0;
    const fetchMock = stubFetch((url) => {
      if (url.includes("/availability/open")) return { availability: { allocatedCount: 0 } };
      if (url.includes("/inbox?scope=new")) { inboxAttempts += 1; return inboxAttempts === 1 ? { __status: 503, error: "Private company inbox is temporarily unavailable" } : { requests: [] }; }
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/api/referrer/home")) return { home: { routing: { state: "at_capacity" } } };
      if (url.includes("/api/referrer-preferences")) return { preferences: { notifyNewAsk: true } };
      return {};
    });
    render(<Queue />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your queue");
    expect(alert.textContent).toContain("Private company inbox is temporarily unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ready to help?")).toBeTruthy();
    expect(inboxAttempts).toBe(2);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/availability/open"))).toHaveLength(0);
  });
});

// REFER-queue-network-copy (1 Jan 2027): a dropped connection on /queue says what happened and what to do in
// plain words, never the browser's own "Failed to fetch" / "Load failed", matching the sibling claimed-review copy.
describe("REFER-queue-network-copy: a dropped connection on /queue says plain words, not the browser's error", () => {
  const NETWORK = "Unable to reach the server. Please check your connection and try again.";
  const OFFLINE = "You are currently offline. Check your connection and try again.";
  const setOnline = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });

  afterEach(() => { setOnline(true); });

  it("shows the plain network sentence under 'We could not load your queue', not Failed to fetch", async () => {
    stubFetch((url) => {
      if (url.includes("/inbox")) throw new TypeError("Failed to fetch");
      return {};
    });
    render(<Queue />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your queue");
    expect(alert.textContent).toContain(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("shows the offline sentence when the queue load fails while the browser is offline", async () => {
    setOnline(false);
    stubFetch((url) => {
      if (url.includes("/inbox")) throw new TypeError("Failed to fetch");
      return {};
    });
    render(<Queue />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not load your queue");
    expect(alert.textContent).toContain(OFFLINE);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });

  it("shows the plain network sentence when opening referral capacity loses the connection", async () => {
    stubFetch((url, init) => {
      if (url.includes("/api/referrer/home")) return { home: { routing: { state: "at_capacity" } } };
      if (url.includes("/api/referrer-preferences")) return { preferences: { notifyNewAsk: true } };
      if (url.includes("/inbox")) return { requests: [] };
      if (url.includes("/availability/open") && init?.method === "POST") throw new TypeError("Failed to fetch");
      return {};
    });
    render(<Queue />);
    expect(await screen.findByText("Ready to help?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open referral capacity" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(NETWORK);
    expect(alert.textContent).not.toContain("Failed to fetch");
  });
});

describe("REFER-queue-phone-decision: the decision block comes before the evidence in the detail pane", () => {
  it("renders Your next step, the locked panel, Pass privately and Accept & connect before the evidence", async () => {
    stubFetch((url) => {
      if (url.includes("/preview")) return previewPayload;
      if (url.includes("/inbox?scope=new")) return { requests: [inboxItem] };
      if (url.includes("/inbox")) return { requests: [] };
      return {};
    });
    render(<Queue />);
    fireEvent.click(await screen.findByRole("button", { name: /Private referral request/ }));
    const detail = await screen.findByTestId("goal-detail-pane");
    const decisionHeading = await within(detail).findByRole("heading", { name: "Your next step" });
    const decision = decisionHeading.closest("section");
    expect(decision).toBeTruthy();
    // The unchanged decision block: locked panel, accept note, both actions.
    expect(within(decision!).getByText("Identity and resume are shared after you accept")).toBeTruthy();
    expect(within(decision!).getByRole("button", { name: /Pass privately/ })).toBeTruthy();
    expect(within(decision!).getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    // One decision block, and it comes after the title/meta but before the evidence.
    expect(within(detail).getAllByRole("heading", { name: "Your next step" })).toHaveLength(1);
    const title = within(detail).getByRole("heading", { level: 2, name: "Private referral request" });
    expect(title.compareDocumentPosition(decision!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const evidence = await within(detail).findByRole("heading", { name: "Why me" });
    expect(decision!.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(detail).getByText(/Job posting/)).toBeTruthy();
  });
});
