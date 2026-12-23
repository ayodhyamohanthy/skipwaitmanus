// @vitest-environment jsdom
// FEEDBACK-admin-ui (D-472) goal /admin/feedback: opens "Turn feedback into fixes.",
// lists feedback with type and status filter chips, shows one item's details with
// scrubbed diagnostics, contact badge, signed screenshot viewer and triage status/note
// update, and stays off while GIVE_FEEDBACK_ENABLED is false. Fixtures are synthetic.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIVE_FEEDBACK_ENABLED } from "@shared/feedback";
import { assertGoalPage } from "@/test/goalPageContract";
import { GoalAdminFeedback, GOAL_PAGE } from "./GoalAdminFeedback";

const { authState } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, ...authState }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

const ITEMS = [
  {
    id: 12, publicRef: "FB-12", feedbackType: "bug_report",
    description: "Search box jumps on paste.", stepsToReproduce: "1. Paste a job link\n2. Press search",
    contact: { kind: "verified_account", email: "person@example.test" },
    diagnostics: { pathname: "/explore", viewport: { width: 390, height: 844 }, online: true, releaseSha: "abc1234", errors: [] },
    screenshot: { mimeType: "image/png", byteSize: 2048 },
    status: "new", adminNote: null, reviewedAt: null,
    createdAt: "2026-12-15T10:00:00.000Z", updatedAt: "2026-12-15T10:00:00.000Z",
  },
  {
    id: 10, publicRef: "FB-10", feedbackType: "referral_or_company_issue",
    description: "Company page shows the wrong careers link.", stepsToReproduce: null,
    contact: { kind: "unverified_visitor", email: "visitor@example.test" },
    diagnostics: { pathname: "/:redacted", viewport: { width: 1280, height: 800 }, online: false, releaseSha: null, errors: ["TypeError"] },
    screenshot: null,
    status: "planned", adminNote: null, reviewedAt: "2026-12-15T10:30:00.000Z",
    createdAt: "2026-12-15T08:00:00.000Z", updatedAt: "2026-12-15T10:30:00.000Z",
  },
  {
    id: 7, publicRef: "FB-7", feedbackType: "general_feedback",
    description: "Thanks for the clear pages.", stepsToReproduce: null,
    contact: { kind: "anonymous" }, diagnostics: null, screenshot: null,
    status: "triaged", adminNote: "Shared with the team.", reviewedAt: "2026-12-15T11:00:00.000Z",
    createdAt: "2026-12-15T09:00:00.000Z", updatedAt: "2026-12-15T11:00:00.000Z",
  },
];

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });
type Stub = (url: string, init?: RequestInit) => Reply | Promise<Reply>;
type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function stubFetch(overrides: Partial<Record<"session" | "list" | "status" | "screenshot", Stub>> = {}) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) for (const [key, value] of Object.entries(init.headers as Record<string, string>)) headers[key.toLowerCase()] = value;
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) as unknown : init?.body;
    calls.push({ url, method, headers, body });
    if (url === "/api/feedback/session") return overrides.session?.(url, init) ?? reply({ ok: true });
    if (url.startsWith("/api/admin/feedback?")) return overrides.list?.(url, init) ?? reply({ items: ITEMS, nextCursor: null });
    if (/\/api\/admin\/feedback\/\d+\/status$/.test(url)) {
      return overrides.status?.(url, init) ?? reply({ ok: true, status: "triaged", adminNote: null, reviewedAt: "2026-12-16T12:00:00.000Z" });
    }
    if (/\/api\/admin\/feedback\/\d+\/screenshot$/.test(url)) {
      return overrides.screenshot?.(url, init) ?? reply({ url: "https://signed.example.test/feedback/fb-12" });
    }
    return reply({ error: "unexpected" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

function renderPage(props: { feedbackEnabled?: boolean } = { feedbackEnabled: true }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalAdminFeedback {...props} /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  authState.isSignedIn = true;
  vi.unstubAllGlobals();
});

describe("goal /admin/feedback (FEEDBACK-admin-ui)", () => {
  it("ships the switch true and still shows the turned-off state with no request when disabled", () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(true);
    const { fetchMock } = stubFetch();
    renderPage({ feedbackEnabled: false });
    expect(screen.getByRole("heading", { level: 1, name: "Turn feedback into fixes." })).toBeTruthy();
    expect(screen.getByText("Give Feedback is turned off.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens with the goal line, one next step and one black commit after loading", async () => {
    stubFetch();
    const { container } = renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    assertGoalPage(container, GOAL_PAGE);
    expect(GOAL_PAGE.goalLine).toBe("Turn feedback into fixes.");
    expect(within(container).getAllByRole("button", { name: "Save status" })).toHaveLength(1);
  });

  it("acknowledges the feedback session before the admin list and sends the request id header", async () => {
    const { calls } = stubFetch();
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    expect(calls[0]?.url).toBe("/api/feedback/session");
    const listCall = calls.find(call => call.url.startsWith("/api/admin/feedback?"));
    expect(listCall?.url).toBe("/api/admin/feedback?limit=50");
    expect(listCall?.headers["x-feedback-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(listCall?.headers.authorization).toBe("Bearer test-token");
  });

  it("adds the Feedback door to the admin frame with aria-current on this page", async () => {
    stubFetch();
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    const door = screen.getByRole("link", { name: "Feedback" });
    expect(door.getAttribute("href")).toBe("/admin/feedback");
    expect(door.getAttribute("aria-current")).toBe("page");
  });

  it("filters by feedback type and status with goal filter chips", async () => {
    const { calls } = stubFetch();
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    const typeGroup = screen.getByRole("group", { name: "Feedback type" });
    const typeChips = within(typeGroup).getAllByTestId("goal-filter-chip");
    expect(typeChips.map(chip => chip.textContent?.trim())).toEqual(["All", "Bug Report", "Feature Request", "Auth and Billing", "Referral & Company", "General"]);
    expect(typeChips[0]?.getAttribute("aria-pressed")).toBe("true");
    const statusGroup = screen.getByRole("group", { name: "Feedback status" });
    const statusChips = within(statusGroup).getAllByTestId("goal-filter-chip");
    expect(statusChips.map(chip => chip.textContent?.trim())).toEqual(["All", "New", "Triaged", "Planned", "Resolved", "Archived"]);
    fireEvent.click(within(typeGroup).getByRole("button", { name: "Bug Report" }));
    await waitFor(() => expect(calls.some(call => call.url.includes("feedbackType=bug_report"))).toBe(true));
    expect(within(screen.getByRole("group", { name: "Feedback type" })).getByRole("button", { name: "Bug Report" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(screen.getByRole("group", { name: "Feedback status" })).getByRole("button", { name: "Planned" }));
    await waitFor(() => expect(calls.some(call => call.url.includes("status=planned") && call.url.includes("feedbackType=bug_report"))).toBe(true));
  });

  it("shows the selected item's description, steps, scrubbed diagnostics and verified contact", async () => {
    stubFetch();
    renderPage();
    expect((await screen.findAllByText("Search box jumps on paste.")).length).toBeTruthy();
    expect(screen.getByRole("heading", { name: "FB-12" })).toBeTruthy();
    expect(screen.getByText(/1\. Paste a job link/)).toBeTruthy();
    expect(screen.getByText("Steps to Reproduce")).toBeTruthy();
    expect(screen.getByText("/explore")).toBeTruthy();
    expect(screen.getByText("390 × 844")).toBeTruthy();
    expect(screen.getByText("Online")).toBeTruthy();
    expect(screen.getByText("abc1234")).toBeTruthy();
    expect(screen.getByTestId("feedback-contact").textContent).toBe("Verified account · person@example.test");
    expect(screen.getByText("image/png · 2 KB")).toBeTruthy();
  });

  it("switches details to an unverified visitor item and an anonymous item without steps", async () => {
    stubFetch();
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    fireEvent.click(screen.getByRole("button", { name: /FB-10/ }));
    expect(screen.getByTestId("feedback-contact").textContent).toBe("Unverified visitor email · visitor@example.test");
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getByText("TypeError")).toBeTruthy();
    expect(screen.getByText("No screenshot attached.")).toBeTruthy();
    expect(screen.queryByText("Steps to Reproduce")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /FB-7/ }));
    expect(screen.getByTestId("feedback-contact").textContent).toBe("Anonymous — no contact shared");
    expect(screen.getByText("No page diagnostics attached.")).toBeTruthy();
    expect((screen.getByLabelText("Triage note (optional)") as HTMLTextAreaElement).value).toBe("Shared with the team.");
  });

  it("loads the signed screenshot only when asked and shows the image", async () => {
    const { calls } = stubFetch();
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    expect(screen.queryByRole("img", { name: /FB-12/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View screenshot" }));
    const image = await screen.findByRole("img", { name: "Screenshot attached to FB-12" });
    expect(image.getAttribute("src")).toBe("https://signed.example.test/feedback/fb-12");
    const shotCall = calls.find(call => call.url === "/api/admin/feedback/12/screenshot");
    expect(shotCall?.headers["x-feedback-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("saves a status and triage note and reuses the same request id when retrying an unchanged payload", async () => {
    let failures = 1;
    const { calls } = stubFetch({
      status: () => {
        if (failures > 0) { failures -= 1; throw new Error("network down"); }
        return reply({ ok: true, status: "planned", adminNote: "Will fix in the next pass.", reviewedAt: "2026-12-16T12:00:00.000Z" });
      },
    });
    renderPage();
    (await screen.findAllByText("Search box jumps on paste.")).length;
    fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "planned" } });
    fireEvent.change(screen.getByLabelText(/Triage note/), { target: { value: "Will fix in the next pass." } });
    fireEvent.click(screen.getByRole("button", { name: "Save status" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save status" }));
    expect(await screen.findByText("Saved as Planned.")).toBeTruthy();
    const posts = calls.filter(call => call.url === "/api/admin/feedback/12/status");
    expect(posts).toHaveLength(2);
    expect(posts[0]?.method).toBe("POST");
    expect(posts[0]?.headers["x-feedback-request-id"]).toBe((posts[0]?.body as { clientRequestId: string }).clientRequestId);
    expect(posts[0]?.body).toMatchObject({ status: "planned", adminNote: "Will fix in the next pass." });
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    fireEvent.change(screen.getByLabelText(/Triage note/), { target: { value: "A different note." } });
    fireEvent.click(screen.getByRole("button", { name: "Save status" }));
    await waitFor(() => expect(calls.filter(call => call.url === "/api/admin/feedback/12/status")).toHaveLength(3));
    const third = calls.filter(call => call.url === "/api/admin/feedback/12/status")[2]?.body as { clientRequestId: string };
    expect(third.clientRequestId).not.toBe((posts[0]?.body as { clientRequestId: string }).clientRequestId);
  });

  it("loads the next page with the returned cursor", async () => {
    let page = 0;
    const { calls } = stubFetch({
      list: url => {
        page += 1;
        if (!url.includes("cursor=")) return reply({ items: [ITEMS[2]], nextCursor: 7 });
        return reply({ items: [], nextCursor: null });
      },
    });
    renderPage();
    (await screen.findAllByText("Thanks for the clear pages.")).length;
    fireEvent.click(screen.getByRole("button", { name: "Load more feedback" }));
    await waitFor(() => expect(calls.some(call => call.url.includes("cursor=7"))).toBe(true));
    expect(page).toBeGreaterThanOrEqual(2);
  });

  it("asks for sign-in instead of reading feedback when signed out", () => {
    authState.isSignedIn = false;
    const { fetchMock } = stubFetch();
    renderPage();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps feedback hidden without administrator access", async () => {
    stubFetch({ list: () => reply({ error: "Administrator access is required." }, 403) });
    renderPage();
    expect(await screen.findByText("Administrator access is required.")).toBeTruthy();
    expect(screen.queryByText("Search box jumps on paste.")).toBeNull();
  });

  it("shows the server's plain error with a retry when the list fails", async () => {
    let fail = true;
    const { calls } = stubFetch({
      list: () => fail ? reply({ error: "Feedback is unavailable right now." }, 503) : reply({ items: ITEMS, nextCursor: null }),
    });
    renderPage();
    expect(await screen.findByText("Feedback is unavailable right now.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByText("Search box jumps on paste.")).length).toBeTruthy();
    expect(calls.filter(call => call.url.startsWith("/api/admin/feedback?")).length).toBeGreaterThanOrEqual(2);
  });

  it("shows an honest empty state when no feedback matches", async () => {
    stubFetch({ list: () => reply({ items: [], nextCursor: null }) });
    renderPage();
    expect(await screen.findByText("No feedback in this filter yet.")).toBeTruthy();
  });
});
