// @vitest-environment jsdom
// D-490 B4-5: the recipient sees "SkipWait referrers never ask for money" with a
// one-tap report under the other person's flagged message, and the sender sees
// the reminder before sending. The report goes through the existing
// POST /api/safety-reports with the message id by reference.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMoneyNotice, ChatMoneyReminder, CHAT_MONEY_NOTICE, CHAT_MONEY_REMINDER } from "./ChatMoneyGuard";

const flag = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/chatMoneyGuard", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/chatMoneyGuard")>(),
  get CHAT_MONEY_GUARD_ENABLED() { return flag.enabled; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: vi.fn().mockResolvedValue("test-token") }) }));

const calls: Array<{ url: string; init?: RequestInit }> = [];
function stubFetch(reply: { ok: boolean; status: number; body: unknown }) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok: reply.ok, status: reply.status, json: async () => reply.body };
  }));
}

beforeEach(() => { calls.length = 0; flag.enabled = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ChatMoneyNotice", () => {
  it("shows the rule and files a one-tap report with the message reference", async () => {
    stubFetch({ ok: true, status: 201, body: { report: { id: 9, reference: "R-1009" } } });
    render(<ChatMoneyNotice messageId={77} referralRequestId={601} />);
    expect(screen.getByText(CHAT_MONEY_NOTICE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Reported"));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/safety-reports");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ reason: "Asked for or offered money", messageId: 77, referralRequestId: 601 });
    expect(calls[0].init?.headers).toMatchObject({ Authorization: "Bearer test-token" });
  });

  it("keeps the report button and shows the server's refusal when the report fails", async () => {
    stubFetch({ ok: false, status: 400, body: { error: "You have filed several reports today." } });
    render(<ChatMoneyNotice messageId={77} />);
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("several reports"));
    expect(screen.getByRole("button", { name: "Report" })).toBeTruthy();
  });

  it("reports a direct message by its id alone", async () => {
    stubFetch({ ok: true, status: 201, body: { report: { reference: "R-1010" } } });
    render(<ChatMoneyNotice messageId={88} reportedUserId={22} />);
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ reason: "Asked for or offered money", messageId: 88, reportedUserId: 22 });
  });
});

describe("ChatMoneyReminder", () => {
  it("reminds the sender only when the draft asks for money and the switch is on", () => {
    const { rerender } = render(<ChatMoneyReminder draft="Please pay me ₹500" />);
    expect(screen.getByTestId("chat-money-reminder").textContent).toBe(CHAT_MONEY_REMINDER);
    rerender(<ChatMoneyReminder draft="What does the role pay?" />);
    expect(screen.queryByTestId("chat-money-reminder")).toBeNull();
    flag.enabled = false;
    rerender(<ChatMoneyReminder draft="Please pay me ₹500" />);
    expect(screen.queryByTestId("chat-money-reminder")).toBeNull();
  });
});
