// @vitest-environment jsdom
// ADMIN-skippie-goal (D-528, D-150): /admin/skippie moves onto the goal admin
// frame. The goal line and its own browser title replace the legacy AdminNav
// page; the question form is the one "Your next step" block with the one black
// commit, and every load-bearing behaviour of AdminSkippie.tsx stays: the
// /api/admin/skippie/ask POST, the approval-card decision POST, the no-self-change
// wording, the noindex robots meta and every loading, error, denied and approval
// state. Fixtures are synthetic.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalAdminSkippie, { GOAL_PAGE } from "./GoalAdminSkippie";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/admin/skippie", vi.fn()],
  useSearch: () => "",
}));

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, url: "http://localhost/api", json: async () => body });

const CARD = { id: "card-1", will: "Retry the failed review email", affects: "1 referrer", undo: "No change is made", expiresAt: "2026-12-18T12:00:00.000Z" };
const ANSWER = { answer: "The money check passed.", toolsUsed: ["money_check", "jobs"], cards: [CARD] };

type Key = "ask" | "decision";
function stub(overrides: Partial<Record<Key, Reply | (() => Promise<Reply>)>> = {}) {
  const pick = (key: Key, fallback: Reply): Reply | Promise<Reply> => {
    const value = overrides[key];
    return typeof value === "function" ? value() : value ?? fallback;
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/decision")) return pick("decision", reply({ ok: true, message: "Approved and recorded.", state: "done" }));
    if (path.includes("/api/admin/skippie/ask")) return pick("ask", reply(ANSWER));
    return reply({ error: "unexpected" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderPage = () => render(<GoalAdminSkippie />);
const nextStep = () => screen.getByRole("region", { name: "Your next step" });
const callFor = (fetchMock: ReturnType<typeof stub>, part: string) => {
  const found = fetchMock.mock.calls.filter(([url]) => String(url).includes(part)).pop();
  return { url: String(found?.[0]), init: found?.[1] as RequestInit | undefined };
};
const askQuestion = async (question = "Why did the money check fail?") => {
  const input = screen.getByLabelText("Ask Skippy") as HTMLInputElement;
  fireEvent.change(input, { target: { value: question } });
  fireEvent.click(within(nextStep()).getByRole("button", { name: "Ask" }));
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("goal /admin/skippie (ADMIN-skippie-goal)", () => {
  it("opens with the goal line, its own title, one next step and one black commit that focuses the question", () => {
    stub();
    const { container } = renderPage();
    expect(screen.getByRole("heading", { level: 1, name: GOAL_PAGE.goalLine })).toBeTruthy();
    assertGoalPage(container, { ...GOAL_PAGE, title: "Admin Skippy" });
    expect(GOAL_PAGE.goalLine).toBe("Ask Skippy about the platform.");
    expect(Array.from(container.querySelectorAll("[data-g-primary]")).map(node => node.textContent?.trim())).toEqual(["Ask"]);
    expect(within(nextStep()).getByLabelText("Ask Skippy")).toBe(document.activeElement);
    expect(container.querySelector("[data-goal-page='admin']")).toBeTruthy();
    expect(container.textContent).not.toContain("Administrator diagnostics");
  });

  it("keeps the no-self-change wording and the noindex robots meta while mounted", () => {
    stub();
    const { unmount } = renderPage();
    expect(screen.getByText(/It cannot change anything by itself/)).toBeTruthy();
    expect(screen.getByText(/nothing happens until you press Approve/)).toBeTruthy();
    expect(screen.getByText(/Every question, card and result is logged in Activity/)).toBeTruthy();
    expect(document.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("noindex,nofollow");
    unmount();
    expect(document.querySelector("meta[name='robots']")).toBeNull();
  });

  it("posts the question to /api/admin/skippie/ask, shows the turn and clears the input", async () => {
    const fetchMock = stub();
    renderPage();
    await askQuestion();
    await waitFor(() => expect(callFor(fetchMock, "/api/admin/skippie/ask").url).toBe("/api/admin/skippie/ask"));
    const sent = callFor(fetchMock, "/api/admin/skippie/ask");
    expect(sent.init?.method).toBe("POST");
    expect(sent.init?.credentials).toBe("include");
    expect(sent.init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(sent.init?.body))).toEqual({ question: "Why did the money check fail?" });
    expect(await screen.findByText("The money check passed.")).toBeTruthy();
    expect(screen.getByText("Why did the money check fail?")).toBeTruthy();
    expect(screen.getByText("Looked at: money_check, jobs")).toBeTruthy();
    expect((screen.getByLabelText("Ask Skippy") as HTMLInputElement).value).toBe("");
  });

  it("shows Asking while the request is in flight and sends nothing twice", async () => {
    let settle: ((value: Reply) => void) | undefined;
    const fetchMock = stub({ ask: () => new Promise<Reply>(resolve => { settle = resolve; }) });
    renderPage();
    await askQuestion();
    const asking = within(nextStep()).getByRole("button", { name: "Asking" });
    expect(asking.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(asking);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/ask"))).toHaveLength(1);
    settle?.(reply(ANSWER));
    await screen.findByText("The money check passed.");
  });

  it("says Skippy is not turned on for a 404 and keeps the server's denied message for a 403", async () => {
    stub({ ask: reply({ error: "Administrator access is required." }, 403) });
    renderPage();
    await askQuestion();
    expect((await screen.findByRole("alert")).textContent).toBe("Administrator access is required.");
    cleanup();
    stub({ ask: reply({}, 404) });
    renderPage();
    await askQuestion();
    expect((await screen.findByRole("alert")).textContent).toBe("Skippy is not turned on.");
    cleanup();
    stub({ ask: reply({}, 500) });
    renderPage();
    await askQuestion();
    expect((await screen.findByRole("alert")).textContent).toBe("Skippy could not answer.");
  });

  it("keeps the approval card: Approve and Deny post the decision and show the outcome", async () => {
    const fetchMock = stub();
    renderPage();
    await askQuestion();
    const card = await screen.findByRole("region", { name: "Approval card" });
    expect(within(card).getByText("Approval needed")).toBeTruthy();
    expect(within(card).getByText("Retry the failed review email")).toBeTruthy();
    expect(within(card).getByText("1 referrer")).toBeTruthy();
    expect(within(card).getByText("No change is made")).toBeTruthy();
    expect(within(card).getByText(/one use/)).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(callFor(fetchMock, "/decision").url).toBe("/api/admin/skippie/cards/card-1/decision"));
    const sent = callFor(fetchMock, "/decision");
    expect(sent.init?.method).toBe("POST");
    expect(sent.init?.credentials).toBe("include");
    expect(sent.init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(sent.init?.body))).toEqual({ decision: "approve" });
    expect((await screen.findByRole("status")).textContent).toContain("Approved and recorded.");
    expect(within(card).queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("sends deny and shows the fallback message when the decision answer carries none", async () => {
    const fetchMock = stub({ decision: reply({ ok: false, message: "Skippy could not record that.", state: "unknown" }) });
    renderPage();
    await askQuestion();
    const card = await screen.findByRole("region", { name: "Approval card" });
    fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(callFor(fetchMock, "/decision").url).toBe("/api/admin/skippie/cards/card-1/decision"));
    expect(JSON.parse(String(callFor(fetchMock, "/decision").init?.body))).toEqual({ decision: "deny" });
    expect((await screen.findByRole("status")).textContent).toContain("Skippy could not record that.");
  });

  it("shows the decision output when the server returns one", async () => {
    stub({ decision: reply({ ok: true, message: "Done.", output: "1 email resent", state: "done" }) });
    renderPage();
    await askQuestion();
    const card = await screen.findByRole("region", { name: "Approval card" });
    fireEvent.click(within(card).getByRole("button", { name: "Approve" }));
    expect(await screen.findByText("1 email resent")).toBeTruthy();
  });
});
