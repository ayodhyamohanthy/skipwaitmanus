// @vitest-environment jsdom
// REFER-handoff (D-556): the panel hands one held request to a verified colleague
// with one line; it never promises a referral and retries under one operation id.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { REFER_HANDOFF_COPY, REFER_HANDOFF_NOTE_MAX, REFER_HANDOFF_PATH, handoffOperationKey } from "@shared/referHandoff";
import { Handoff } from "./Handoff";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue("test-token") }),
}));

const NOTE = "Priya owns this team; she can judge the fit in a minute.";
const result = (over: Record<string, unknown> = {}) => ({
  requestId: 601, note: NOTE, handedAt: "2026-12-18T12:00:00.000Z", replayed: false, ...over,
});

function stubFetch(payload: unknown, ok = true, status = 200) {
  const mock = vi.fn(async (_url: string, _init: { body: string; method: string }) => ({ ok, status, json: async () => payload }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

const emailField = () => screen.getByLabelText(REFER_HANDOFF_COPY.colleagueLabel) as HTMLInputElement;
const noteField = () => screen.getByLabelText(REFER_HANDOFF_COPY.noteLabel) as HTMLInputElement;
const submit = () => screen.getByRole("button", { name: REFER_HANDOFF_COPY.submit });

function fillIn(email = "Priya@Lumen.Example", note = NOTE) {
  fireEvent.change(emailField(), { target: { value: email } });
  fireEvent.change(noteField(), { target: { value: note } });
}

beforeEach(() => { Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Handoff panel", () => {
  it("states the action plainly and keeps submit blocked until both fields are usable", () => {
    render(<Handoff requestId={601} />);
    expect(screen.getByText(REFER_HANDOFF_COPY.kicker)).toBeTruthy();
    expect(screen.getByText(REFER_HANDOFF_COPY.title)).toBeTruthy();
    expect(screen.getByText(/decide freely/i)).toBeTruthy();
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    expect(emailField().getAttribute("type")).toBe("email");
    expect(noteField().getAttribute("maxLength")).toBe(String(REFER_HANDOFF_NOTE_MAX));
    fillIn();
    expect(submit().getAttribute("aria-disabled")).toBeNull();
  });

  it("does not enable submit for an over-long or empty note", () => {
    render(<Handoff requestId={601} />);
    fireEvent.change(emailField(), { target: { value: "priya@lumen.example" } });
    fireEvent.change(noteField(), { target: { value: " " } });
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(noteField(), { target: { value: "x".repeat(REFER_HANDOFF_NOTE_MAX + 1) } });
    expect(submit().getAttribute("aria-disabled")).toBe("true");
  });

  it("posts the trimmed work email and the line under one operation id, then confirms honestly", async () => {
    const fetchMock = stubFetch(result());
    const handedOff = vi.fn();
    render(<Handoff requestId={601} onHandedOff={handedOff} />);
    fillIn();
    fireEvent.click(submit());
    expect(await screen.findByText(REFER_HANDOFF_COPY.successTitle)).toBeTruthy();
    expect(screen.getByText(REFER_HANDOFF_COPY.successBody)).toBeTruthy();
    expect(handedOff).toHaveBeenCalledWith(expect.objectContaining({ requestId: 601, replayed: false }));
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string; method: string }];
    expect(url).toBe(REFER_HANDOFF_PATH);
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body) as Record<string, string>;
    expect(body).toMatchObject({ requestId: 601, colleagueWorkEmail: "Priya@Lumen.Example", note: NOTE });
    expect(body.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(handoffOperationKey(601, body.operationId)).not.toBe(handoffOperationKey(601, "9f8e7d6c-5b4a-4938-8271-6a5b4c3d2e1f"));
  });

  it("retries a lost response under the same operation id exactly once", async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (_url: string, _init: { body: string; method: string }) => {
      attempt += 1;
      return attempt === 1
        ? { ok: false, status: 503, json: async () => ({ error: "We could not hand this off. Try again; it will not be sent twice." }) }
        : { ok: true, status: 200, json: async () => result({ replayed: true }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Handoff requestId={601} />);
    fillIn();
    fireEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "We could not hand this off. Try again; it will not be sent twice.");
    fireEvent.click(submit());
    expect(await screen.findByText(REFER_HANDOFF_COPY.successTitle)).toBeTruthy();
    const ids = fetchMock.mock.calls.map(call => (JSON.parse((call[1] as { body: string }).body) as { operationId: string }).operationId);
    expect(ids[0]).toBe(ids[1]);
  });

  it("shows the server's plain refusal and never claims success", async () => {
    stubFetch({ code: "colleague_not_found", error: "We could not find a verified colleague with that work email at your company." }, false, 404);
    render(<Handoff requestId={601} />);
    fillIn();
    fireEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "We could not find a verified colleague with that work email at your company.");
    expect(screen.queryByText(REFER_HANDOFF_COPY.successTitle)).toBeNull();
  });

  it("treats an invalid confirmation payload as unconfirmed, not success", async () => {
    stubFetch({ requestId: 601, done: true });
    render(<Handoff requestId={601} />);
    fillIn();
    fireEvent.click(submit());
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(REFER_HANDOFF_COPY.successTitle)).toBeNull();
  });

  it("blocks sending while offline and re-enables on reconnect", async () => {
    const fetchMock = stubFetch(result());
    render(<Handoff requestId={601} />);
    fillIn();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/offline/i));
    expect(submit().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(submit());
    expect(fetchMock).not.toHaveBeenCalled();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(submit().getAttribute("aria-disabled")).toBeNull());
  });

  it("keeps a pasted multi-line note on one line", () => {
    render(<Handoff requestId={601} />);
    fireEvent.change(emailField(), { target: { value: "priya@lumen.example" } });
    fireEvent.change(noteField(), { target: { value: "First line\r\nsecond line" } });
    // A single-line input sanitizes line breaks itself, so the note can never reach the server as two lines.
    expect(noteField().value).not.toMatch(/[\r\n]/);
    expect(submit().getAttribute("aria-disabled")).toBeNull();
  });

  it("raises the work-email step-up signal when the hand-off is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    stubFetch({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, false, 403);
    render(<Handoff requestId={601} />);
    fillIn();
    fireEvent.click(submit());
    expect(await screen.findByText("Confirm your work email with a code to continue.")).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
