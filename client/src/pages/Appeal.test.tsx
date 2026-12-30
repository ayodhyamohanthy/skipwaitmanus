// @vitest-environment jsdom
// AUDIT-appeal-path (D-490 B9): /appeal/:token — the single-use notice link.
// The page opens without a session (a suspended person cannot sign in), shows
// the decision and its 14-day deadline, takes one short appeal and shows the
// one answer. States pinned: loading, invalid, other-account refusal, open form,
// submitted, answered, expired, and a failed submit that leaves the form open.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let token = "a".repeat(43);
vi.mock("wouter", () => ({ useRoute: () => [true, { token }] }));

import Appeal from "./Appeal";

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, json: async () => body });

const baseAppeal = {
  status: "open", decisionKind: "suspension", reason: "Repeated spam reports",
  issuedAt: "2026-12-16T10:00:00.000Z", deadlineAt: "2026-12-30T10:00:00.000Z", canSubmit: true,
};

function stub(get: Reply, post?: Reply | (() => Reply)) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST" ? (typeof post === "function" ? post() : post ?? reply({ ok: true, appeal: { status: "submitted", submittedAt: "2026-12-16T11:00:00.000Z" } }, 201)) : get);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); token = "a".repeat(43); });

describe("/appeal/:token", () => {
  it("opens without a session and shows the decision, reason and 14-day deadline", async () => {
    stub(reply({ appeal: baseAppeal }));
    render(<Appeal />);
    expect(await screen.findByRole("heading", { level: 1, name: "Appeal this decision." })).toBeTruthy();
    expect(screen.getByText("Account suspension")).toBeTruthy();
    expect(screen.getByText("Repeated spam reports")).toBeTruthy();
    expect(screen.getByText(/Appeal deadline/)).toBeTruthy();
    expect(screen.getByLabelText("Your appeal")).toBeTruthy();
  });

  // PUBLIC-frame-brand-target (D-13000): the frame's 26px brand home link is 44px tall on a phone.
  it("gives the brand home link a 44px phone target with its href and label unchanged", async () => {
    stub(reply({ appeal: baseAppeal }));
    render(<Appeal />);
    await screen.findByLabelText("Your appeal");
    const home = screen.getByRole("link", { name: "skipwait.me home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toContain("g-hit");
  });

  it("refuses a short appeal in the form before any request is sent", async () => {
    const fetchMock = stub(reply({ appeal: baseAppeal }));
    render(<Appeal />);
    await screen.findByLabelText("Your appeal");
    fireEvent.change(screen.getByLabelText("Your appeal"), { target: { value: "too short" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my appeal" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
  });

  it("submits the one appeal and shows the waiting state", async () => {
    const fetchMock = stub(reply({ appeal: baseAppeal }));
    render(<Appeal />);
    await screen.findByLabelText("Your appeal");
    fireEvent.change(screen.getByLabelText("Your appeal"), { target: { value: "I never sent those messages; the thread is in the app." } });
    fireEvent.click(screen.getByRole("button", { name: "Send my appeal" }));
    await waitFor(() => expect(screen.getByText("Your appeal is with the review team")).toBeTruthy());
    const posted = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(String(posted?.[0])).toBe(`/api/appeals/${token}`);
    expect(String((posted?.[1] as RequestInit).body)).toContain("I never sent those messages");
  });

  it("shows the answer and its outcome once answered, with no form", async () => {
    stub(reply({ appeal: { ...baseAppeal, status: "answered", canSubmit: false, outcome: "overturned", answerNote: "Reviewed the thread; the report was mistaken.", answeredAt: "2026-12-17T10:00:00.000Z" } }));
    render(<Appeal />);
    expect(await screen.findByText("Appeal upheld — decision overturned")).toBeTruthy();
    expect(screen.getByText("Reviewed the thread; the report was mistaken.")).toBeTruthy();
    expect(screen.queryByLabelText("Your appeal")).toBeNull();
  });

  it("says plainly when the 14-day window has closed", async () => {
    stub(reply({ appeal: { ...baseAppeal, status: "expired", canSubmit: false } }));
    render(<Appeal />);
    expect(await screen.findByText("The appeal window has closed")).toBeTruthy();
    expect(screen.queryByLabelText("Your appeal")).toBeNull();
  });

  it("shows an invalid link and a different-account refusal without leaking anything", async () => {
    stub(reply({ status: "invalid", error: "This appeal link is not valid." }, 404));
    render(<Appeal />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/not valid/i);
    cleanup(); vi.unstubAllGlobals();
    stub(reply({ error: "This appeal link belongs to a different account." }, 403));
    render(<Appeal />);
    expect(await screen.findByText(/belongs to a different account/)).toBeTruthy();
  });

  it("keeps the draft and explains an uncertain submission when the connection drops, then retries safely", async () => {
    let posts = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return reply({ appeal: baseAppeal });
      posts += 1;
      if (posts === 1) throw new TypeError("Failed to fetch");
      return reply({ ok: true, appeal: { status: "submitted", submittedAt: "2026-12-16T11:00:00.000Z" } }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Appeal />);
    await screen.findByLabelText("Your appeal");
    fireEvent.change(screen.getByLabelText("Your appeal"), { target: { value: "I never sent those messages; the thread is in the app." } });
    fireEvent.click(screen.getByRole("button", { name: "Send my appeal" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("we do not know whether your appeal was sent");
    expect(alert.textContent).toContain("Your draft is still here");
    expect(alert.textContent).toContain("sending again is safe");
    expect(alert.textContent).not.toMatch(/failed to fetch/i);
    expect((screen.getByLabelText("Your appeal") as HTMLTextAreaElement).value).toContain("I never sent those messages");
    fireEvent.click(screen.getByRole("button", { name: "Send my appeal" }));
    await waitFor(() => expect(screen.getByText("Your appeal is with the review team")).toBeTruthy());
    expect(posts).toBe(2);
  });

  it("replaces a raw connection error on load with plain retry guidance", async () => {
    let gets = 0;
    const fetchMock = vi.fn(async () => {
      gets += 1;
      if (gets === 1) throw new TypeError("Failed to fetch");
      return reply({ appeal: baseAppeal });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Appeal />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("We could not reach SkipWait. Check your connection and try again.");
    expect(alert.textContent).not.toMatch(/failed to fetch/i);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Your appeal")).toBeTruthy();
  });

  it("keeps the form open and says so when the submit fails", async () => {
    stub(reply({ appeal: baseAppeal }), reply({ error: "We could not submit this appeal right now." }, 500));
    render(<Appeal />);
    await screen.findByLabelText("Your appeal");
    fireEvent.change(screen.getByLabelText("Your appeal"), { target: { value: "I never sent those messages; the thread is in the app." } });
    fireEvent.click(screen.getByRole("button", { name: "Send my appeal" }));
    expect(await screen.findByText(/could not submit this appeal right now/i)).toBeTruthy();
    expect((screen.getByLabelText("Your appeal") as HTMLTextAreaElement).value).toContain("I never sent those messages");
  });
});
