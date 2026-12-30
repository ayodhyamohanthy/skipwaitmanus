// @vitest-environment jsdom
// D-048-p3-admin-people goal /admin/privacy-requests (D-048-admin.md §3-§5):
// the same people goal line, and the review keeps the kit page's exact server
// call and body - POST /api/admin/privacy-requests/:id/review with
// { status: "in_review" } plus the typed resolution note only when there is
// one (guardrail 1). With ERASURE_COMPLETION_ENABLED on (wrangler.jsonc:123;
// VITE_ERASURE_COMPLETION_ENABLED "true" in deploy-pages.yml:183) the page offers
// the audited "Complete erasure"; this suite's default-off render pins the
// rollback path where completion stays blocked. Loading, empty, error and the
// access gate are pinned; fixtures are synthetic.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalAdminPrivacyRequests, { GOAL_PAGE } from "./GoalAdminPrivacyRequests";

const { authState } = vi.hoisted(() => ({ authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, ...authState }), SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));

const REQUESTS = [
  { id: 7, kind: "erasure", status: "requested", source: "account", resolution: null, userId: 9, requesterName: "Avery Nair", requesterEmail: "avery@example.com", createdAt: "2026-10-05T09:00:00.000Z", updatedAt: "2026-10-05T09:00:00.000Z", reviewedAt: null },
  { id: 8, kind: "erasure", status: "in_review", source: "account", resolution: "Identity review started", userId: 12, requesterName: null, requesterEmail: null, createdAt: "2026-10-04T09:00:00.000Z", updatedAt: "2026-10-06T09:00:00.000Z", reviewedAt: "2026-10-06T09:00:00.000Z" },
  { id: 9, kind: "erasure", status: "completed", source: "account", resolution: "Every resource step recorded", userId: 21, requesterName: "Diya Rao", requesterEmail: "diya@example.com", createdAt: "2026-10-01T09:00:00.000Z", updatedAt: "2026-10-02T09:00:00.000Z", reviewedAt: "2026-10-02T09:00:00.000Z" },
  { id: 10, kind: "erasure", status: "declined", source: "account", resolution: "Lawful basis to retain", userId: 24, requesterName: "Kabir Shah", requesterEmail: "kabir@example.com", createdAt: "2026-10-02T09:00:00.000Z", updatedAt: "2026-10-03T09:00:00.000Z", reviewedAt: "2026-10-03T09:00:00.000Z" },
];

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, json: async () => body });

function stub(overrides: { list?: Reply | (() => Promise<Reply>); review?: (body: unknown) => Reply | Promise<Reply> } = {}) {
  const list = () => (typeof overrides.list === "function" ? overrides.list() : overrides.list ?? reply({ requests: REQUESTS }));
  const review = overrides.review ?? ((body) => reply({ request: { id: 7, status: "in_review", ...(body as object) } }));
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/review")) return review(JSON.parse(String(init?.body)));
    if (String(url).startsWith("/api/admin/privacy-requests")) return list();
    return reply({ error: "unexpected" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const nextStep = () => screen.getByRole("region", { name: "Your next step" });
const row = (who: RegExp) => screen.getByRole("button", { name: who });
const reviewCall = (fetchMock: ReturnType<typeof stub>, index = 0) => {
  const call = fetchMock.mock.calls.filter(([url]) => String(url).includes("/review"))[index] as [string, RequestInit] | undefined;
  return call ? { url: call[0], method: call[1].method, body: JSON.parse(String(call[1].body)) } : null;
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); authState.isSignedIn = true; });

describe("goal /admin/privacy-requests (D-048-p3-admin-people)", () => {
  it("opens with the people goal line and one next step over the queue", async () => {
    stub();
    const { container } = renderPage(<GoalAdminPrivacyRequests />);
    // The queue arrives: the requester line is "Avery Nair · avery@example.com"
    // (the kit page's one line), so it is read off the row rather than as a lone node.
    expect((await screen.findByRole("button", { name: /avery@example.com/ })).textContent).toContain("avery@example.com");
    assertGoalPage(container, GOAL_PAGE);
    expect(GOAL_PAGE.goalLine).toBe("Act on people requests.");
    expect(container.querySelector("[data-goal-page]")).toBeTruthy();
    expect(container.querySelector("[data-skipwait-screen='admin-privacy-requests']")).toBeTruthy();
    expect(within(nextStep()).getByRole("button", { name: "Choose a request" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("shows each request's state as dot + text", async () => {
    stub();
    renderPage(<GoalAdminPrivacyRequests />);
    await screen.findByRole("button", { name: /avery@example.com/ });
    const statuses = (await screen.findAllByTestId("goal-status")).map(node => node.textContent?.trim());
    expect(statuses).toContain("Requested");
    expect(statuses).toContain("In review");
    expect(statuses).toContain("Completed");
    expect(statuses).toContain("Declined");
  });

  it("starts a review on the kit page's exact call, with the typed note", async () => {
    const fetchMock = stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(screen.getByLabelText("Internal resolution note"), { target: { value: "Identity review started" } });
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(reviewCall(fetchMock)).toBeTruthy());
    expect(reviewCall(fetchMock)).toEqual({ url: "/api/admin/privacy-requests/7/review", method: "POST", body: { status: "in_review", resolution: "Identity review started" } });
    expect(await within(row(/avery@example.com/)).findByText("In review")).toBeTruthy();
  });

  it("sends only the status when the note is left blank", async () => {
    const fetchMock = stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(reviewCall(fetchMock)).toBeTruthy());
    expect(reviewCall(fetchMock)!.body).toEqual({ status: "in_review" });
  });

  it("brings a request's recorded note back into the field, as the kit page did", async () => {
    stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    const note = (await screen.findByLabelText("Internal resolution note")) as HTMLTextAreaElement;
    expect(note.value).toBe("Identity review started");
    expect(note.maxLength).toBe(500);
  });

  it("offers no way to record an erasure as complete, and says why", async () => {
    stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    await screen.findByRole("button", { name: "Start review" });
    // Every action control on the page, enumerated: starting a review or
    // declining the request, so nothing here can record an erasure as complete
    // (the server refuses any completion while ERASURE_COMPLETION_ENABLED is off).
    expect(screen.getAllByTestId("goal-button").map(node => node.textContent?.trim())).toEqual(["Start review", "Decline request"]);
    expect(screen.getByText("Completion is blocked until a verified erasure workflow records every resource step and any approved retained-data exception.")).toBeTruthy();
  });

  it("surfaces the server's refusal in its own words", async () => {
    stub({ review: () => reply({ error: "Completion is blocked until a verified erasure workflow records every resource step and retained-data exception. This endpoint can only start review." }, 409) });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This endpoint can only start review.");
  });

  // PR 1205 review finding 2 (P2): a lost response cannot prove the review did
  // not start. The page re-reads the queue and keeps the typed note.
  const lists = (fetchMock: { mock: { calls: unknown[][] } }) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests?")).length;
  const loseResponse = () => Promise.reject(new TypeError("Failed to fetch"));

  it("re-reads the request after a lost response and shows the review the server started", async () => {
    let serverRow: Record<string, unknown> = { ...REQUESTS[0] };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/review")) {
        const body = JSON.parse(String(init?.body)) as { resolution?: string };
        serverRow = { ...serverRow, status: "in_review", resolution: body.resolution ?? null, reviewedAt: "2026-11-16T09:00:00.000Z", updatedAt: "2026-11-16T09:00:00.000Z" };
        return loseResponse();
      }
      return reply({ requests: [serverRow, ...REQUESTS.slice(1)] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(screen.getByLabelText("Internal resolution note"), { target: { value: "Identity check first" } });
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    expect(await within(row(/avery@example.com/)).findByText("In review")).toBeTruthy();
    expect(lists(fetchMock)).toBe(2);
    expect(screen.queryByText(/unchanged/)).toBeNull();
    expect(screen.getByText("The review was started. Its confirmation was lost, so this page re-read the request.")).toBeTruthy();
    expect((screen.getByLabelText("Internal resolution note") as HTMLTextAreaElement).value).toBe("Identity check first");
  });

  it("says the request is unchanged after a lost response only once the re-read confirms it", async () => {
    const fetchMock = stub({ review: () => { throw new TypeError("Failed to fetch"); } });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(screen.getByLabelText("Internal resolution note"), { target: { value: "Identity check first" } });
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This request is unchanged — We could not reach skipwait.me.");
    expect(lists(fetchMock)).toBe(2);
    expect((screen.getByLabelText("Internal resolution note") as HTMLTextAreaElement).value).toBe("Identity check first");
  });

  it("never claims the request is unchanged when the re-read fails too", async () => {
    let listCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/review")) return loseResponse();
      listCalls += 1;
      return listCalls === 1 ? reply({ requests: REQUESTS }) : loseResponse();
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(screen.getByLabelText("Internal resolution note"), { target: { value: "Identity check first" } });
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not confirm whether this review started.");
    expect(alert.textContent).not.toContain("unchanged");
    expect((screen.getByLabelText("Internal resolution note") as HTMLTextAreaElement).value).toBe("Identity check first");
  });

  it("shows a loading state without claiming an empty queue", async () => {
    stub({ list: () => new Promise<Reply>(() => {}) });
    const { container } = renderPage(<GoalAdminPrivacyRequests />);
    await waitFor(() => expect(container.querySelector("[aria-busy='true']")).toBeTruthy());
    expect(screen.queryByText("Nothing is waiting for review.")).toBeNull();
  });

  it("says so honestly when no request is waiting", async () => {
    stub({ list: reply({ requests: [] }) });
    renderPage(<GoalAdminPrivacyRequests />);
    expect(await screen.findByText("Nothing is waiting for review.")).toBeTruthy();
  });

  it("offers a reload, not a disabled 'Choose a request', when the queue is empty", async () => {
    const fetchMock = stub({ list: reply({ requests: [] }) });
    const { container } = renderPage(<GoalAdminPrivacyRequests />);
    await screen.findByText("Nothing is waiting for review.");
    expect(within(nextStep()).getByText("Nothing is waiting for a decision right now. Reload to check again.")).toBeTruthy();
    expect(within(nextStep()).queryByRole("button", { name: "Choose a request" })).toBeNull();
    const before = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests")).length;
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Reload the queue" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests")).length).toBeGreaterThan(before));
    assertGoalPage(container, GOAL_PAGE);
  });

  it("shows a failed load with a retry that runs the request again", async () => {
    const fetchMock = stub({ list: reply({ error: "boom" }, 500) });
    renderPage(<GoalAdminPrivacyRequests />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    const before = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests")).length;
    fireEvent.click(retry);
    await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests")).length).toBeGreaterThan(before));
  });

  it("keeps the requests hidden without administrator access", async () => {
    stub({ list: reply({ error: "Administrator access is required" }, 403) });
    renderPage(<GoalAdminPrivacyRequests />);
    expect(await screen.findByText("Administrator access is required.")).toBeTruthy();
    expect(screen.queryByText(/avery@example.com|diya@example.com/)).toBeNull();
  });

  it("asks a signed-out visitor to sign in and loads nothing", () => {
    authState.isSignedIn = false;
    const fetchMock = stub();
    renderPage(<GoalAdminPrivacyRequests />);
    expect(screen.getByRole("button", { name: /Sign in/ })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// PRIVACY-erasure-workflow (D-436): completion is on in production (wrangler.jsonc:123 and deploy-pages.yml:183).
describe("goal /admin/privacy-requests erasure completion (D-436)", () => {
  const LOG_FAILED = "Identity review started\nerasure-v1:" + JSON.stringify({ v: 1, s: "dddfpppp", f: "documents_deleted", r: "storage_unconfirmed", n: 1, at: "2026-12-02T10:00:00.000Z" });
  const LOG_DONE = "erasure-v1:" + JSON.stringify({ v: 1, s: "dddddddd", n: 2, at: "2026-12-02T11:00:00.000Z" });
  const completeCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/review") && String((init as RequestInit | undefined)?.body).includes("completed"));

  function stubErasure(answer: () => Reply | Promise<Reply>, rows: Array<Record<string, unknown>> = REQUESTS) {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => String(url).includes("/review") ? answer() : reply({ requests: rows }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("keeps the switch off by default: an in-review request offers only the review start and the blocked line", async () => {
    stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    await screen.findByRole("button", { name: "Start review" });
    expect(screen.queryByRole("button", { name: /erasure/i })).toBeNull();
    expect(screen.queryByRole("region", { name: "Erasure steps" })).toBeNull();
    expect(screen.getByText("Completion is blocked until a verified erasure workflow records every resource step and any approved retained-data exception.")).toBeTruthy();
  });

  it("with the switch on, completes an in-review request only after the identity check is confirmed", async () => {
    const fetchMock = stubErasure(() => reply({ request: { id: 8, status: "completed", resolution: LOG_DONE }, erasure: { outcome: "completed", failedStep: null, reason: null } }));
    const { container } = renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    const steps = await screen.findByRole("region", { name: "Erasure steps" });
    expect(within(steps).getAllByTestId("goal-status").map(node => node.textContent?.trim())).toEqual(Array(8).fill("Not started"));
    const commit = within(nextStep()).getByRole("button", { name: "Complete erasure" });
    expect(commit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(commit);
    expect(completeCalls(fetchMock)).toHaveLength(0);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Complete erasure" }));
    await waitFor(() => expect(completeCalls(fetchMock)).toHaveLength(1));
    const [url, init] = completeCalls(fetchMock)[0] as [string, RequestInit];
    expect(url).toBe("/api/admin/privacy-requests/8/review");
    expect(JSON.parse(String(init.body))).toEqual({ status: "completed" });
    expect(await within(row(/User 12/)).findByText("Completed")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Erasure steps" })).getAllByTestId("goal-status").map(node => node.textContent?.trim())).toEqual(Array(8).fill("Done"));
    expect(within(nextStep()).getByRole("button", { name: "Erasure complete" }).getAttribute("aria-disabled")).toBe("true");
    assertGoalPage(container, GOAL_PAGE);
  });

  it("names a failed step in plain words and offers the retry", async () => {
    stubErasure(() => reply({ request: { id: 8, status: "in_review", resolution: LOG_FAILED }, erasure: { outcome: "incomplete", failedStep: "documents_deleted", reason: "storage_unconfirmed" } }));
    renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Complete erasure" }));
    const steps = await screen.findByRole("region", { name: "Erasure steps" });
    await waitFor(() => expect(within(steps).getAllByTestId("goal-status").map(node => node.textContent?.trim())).toEqual(["Done", "Done", "Done", "Failed", "Not started", "Not started", "Not started", "Not started"]));
    expect(within(steps).getByRole("status").textContent).toContain("The storage provider did not confirm that every file is gone.");
    expect(within(nextStep()).getByRole("button", { name: "Retry erasure" })).toBeTruthy();
    expect(screen.getByText("Note: Identity review started")).toBeTruthy();
    expect(within(row(/User 12/)).getByText("In review")).toBeTruthy();
  });

  it("shows the founder refusal in its own words, never as an access problem", async () => {
    stubErasure(() => reply({ error: "The founder's account cannot be erased" }, 403));
    renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Complete erasure" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The founder's account cannot be erased.");
    expect(screen.queryByText("Administrator access is required.")).toBeNull();
  });

  it("re-reads the recorded steps after a lost response instead of guessing", async () => {
    let calls = 0;
    const rows: Array<Record<string, unknown>> = REQUESTS.map(item => ({ ...item }));
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/review")) { rows[1] = { ...rows[1], resolution: LOG_FAILED }; return Promise.reject(new TypeError("Failed to fetch")); }
      calls += 1;
      return reply({ requests: rows.map(item => ({ ...item })) });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Complete erasure" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not reach skipwait.me.");
    expect(alert.textContent).toContain("The steps above are what the server recorded.");
    expect(calls).toBe(2);
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Erasure steps" })).getAllByText("Failed")).toHaveLength(1));
  });

  it("still starts a review for a newly requested deletion when the switch is on", async () => {
    const fetchMock = stub();
    renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(reviewCall(fetchMock)?.body).toEqual({ status: "in_review" }));
  });
});

// PRIVACY-erasure-decline (D-534): an administrator can deliberately decline an account-deletion
// request with a resolution note. The account stays; the request is closed with no erasure
// completion (ERASURE_COMPLETION_ENABLED is "true" in wrangler.jsonc:123).
describe("goal /admin/privacy-requests decline action (D-534)", () => {
  const DECLINE_COPY = "Declining closes the request and leaves the account in place. The person can ask again later.";
  const DECLINE_RECOVERED = "The request was declined. Its confirmation was lost, so this page re-read the request.";
  const noteField = () => screen.getByLabelText("Internal resolution note") as HTMLTextAreaElement;
  const declineCalls = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/review") && String((init as RequestInit | undefined)?.body).includes("declined"));
  const listsOf = (fetchMock: { mock: { calls: unknown[][] } }) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/privacy-requests?")).length;

  it("offers Decline request beside Start review with plain consequence copy, disabled until a note is typed", async () => {
    const fetchMock = stub();
    const { container } = renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    expect(screen.getByRole("button", { name: "Start review" })).toBeTruthy();
    const decline = screen.getByRole("button", { name: "Decline request" });
    expect(decline.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(DECLINE_COPY)).toBeTruthy();
    fireEvent.click(decline);
    expect(declineCalls(fetchMock)).toHaveLength(0);
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    expect(decline.getAttribute("aria-disabled")).toBeNull();
    assertGoalPage(container, GOAL_PAGE);
  });

  it("posts { status: declined, resolution } and shows the server's declined row", async () => {
    const fetchMock = stub({ review: body => reply({ request: { id: 7, status: "declined", resolution: (body as { resolution?: string }).resolution ?? null } }) });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    await waitFor(() => expect(reviewCall(fetchMock)?.body).toEqual({ status: "declined", resolution: "Demo account must survive" }));
    expect(await within(row(/avery@example.com/)).findByText("Declined")).toBeTruthy();
  });

  it("shows loading while the decline is in flight", async () => {
    let release: (value: Reply) => void = () => undefined;
    const fetchMock = stub({ review: () => new Promise<Reply>(resolve => { release = resolve; }) });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    const decline = screen.getByRole("button", { name: "Decline request" });
    fireEvent.click(decline);
    await waitFor(() => expect(decline.getAttribute("aria-busy")).toBe("true"));
    expect(decline.textContent).toContain("Declining…");
    release(reply({ request: { id: 7, status: "declined", resolution: "Demo account must survive" } }));
    await waitFor(() => expect(within(row(/avery@example.com/)).getByText("Declined")).toBeTruthy());
    expect(reviewCall(fetchMock)?.body).toEqual({ status: "declined", resolution: "Demo account must survive" });
  });

  it("re-reads the server row after a lost decline response before claiming success", async () => {
    let serverRow: Record<string, unknown> = { ...REQUESTS[0] };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/review")) {
        const body = JSON.parse(String(init?.body)) as { resolution?: string };
        serverRow = { ...serverRow, status: "declined", resolution: body.resolution ?? null, reviewedAt: "2026-12-16T09:00:00.000Z", updatedAt: "2026-12-16T09:00:00.000Z" };
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return reply({ requests: [serverRow, ...REQUESTS.slice(1)] });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    expect(await within(row(/avery@example.com/)).findByText("Declined")).toBeTruthy();
    expect(listsOf(fetchMock)).toBe(2);
    expect(screen.getByText(DECLINE_RECOVERED)).toBeTruthy();
    expect(screen.queryByText(/unchanged/)).toBeNull();
  });

  it("says the request is unchanged after a lost decline response only once the re-read confirms it", async () => {
    const fetchMock = stub({ review: () => { throw new TypeError("Failed to fetch"); } });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This request is unchanged — We could not reach skipwait.me.");
    expect(listsOf(fetchMock)).toBe(2);
  });

  it("never claims a decline when the re-read fails too", async () => {
    let listCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/review")) return Promise.reject(new TypeError("Failed to fetch"));
      listCalls += 1;
      return listCalls === 1 ? reply({ requests: REQUESTS }) : Promise.reject(new TypeError("Failed to fetch"));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We could not confirm whether this request was declined.");
    expect(alert.textContent).not.toContain("unchanged");
  });

  it("shows the server's conflict message for a closed request", async () => {
    stub({ review: () => reply({ error: "This privacy request is already closed." }, 409) });
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /avery@example.com/ }));
    fireEvent.change(noteField(), { target: { value: "Demo account must survive" } });
    fireEvent.click(screen.getByRole("button", { name: "Decline request" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This privacy request is already closed.");
  });

  it("keeps Decline request closed for a completed or declined request", async () => {
    stub();
    renderPage(<GoalAdminPrivacyRequests />);
    fireEvent.click(await screen.findByRole("button", { name: /diya@example.com/ }));
    expect(screen.getByRole("button", { name: "Decline request" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /kabir@example.com/ }));
    expect(screen.getByRole("button", { name: "Decline request" }).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("goal /admin/privacy-requests recovery view (D-436/D-481)", () => {
  it("shows the fixed recovery action copy for deleted-but-not-notified work, not a false completion", async () => {
    const log = "erasure-v1:" + JSON.stringify({ v: 1, s: "ddddddpd", n: 1, at: "2026-12-02T10:00:00.000Z" });
    const fetchMock = vi.fn(async (url: string) => String(url).includes("/review")
      ? { ok: true, status: 200, json: async () => ({
        request: { id: 8, status: "in_review", resolution: log },
        erasure: { outcome: "incomplete", failedStep: null, reason: null },
        recovery: { requestId: 8, revision: 12, status: "in_review", deletionConfirmed: true, notification: "uncertain", recipient: "encrypted", legacyNotice: "none", action: "reconcile_notice" },
      }) }
      : { ok: true, status: 200, json: async () => ({ requests: REQUESTS }) });
    vi.stubGlobal("fetch", fetchMock);
    renderPage(<GoalAdminPrivacyRequests completionEnabled />);
    fireEvent.click(await screen.findByRole("button", { name: /User 12/ }));
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(within(nextStep()).getByRole("button", { name: "Complete erasure" }));
    expect(await screen.findByText("The provider may have accepted the notice. Reconcile that attempt; do not send it again.")).toBeTruthy();
    expect(within(nextStep()).getByRole("button", { name: "Retry erasure" })).toBeTruthy();
    expect(within(row(/User 12/)).getByText("In review")).toBeTruthy();
  });
});
