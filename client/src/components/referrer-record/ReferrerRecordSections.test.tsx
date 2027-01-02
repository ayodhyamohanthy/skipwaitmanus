// @vitest-environment jsdom
// RECORD-referrer-home (D-552): the record sections' loading, empty, error, offline and data states.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { ReferrerRecordSections } from "./ReferrerRecordSections";

const { getToken } = vi.hoisted(() => ({ getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken }),
}));

const NOW = "2026-12-17T12:00:00.000Z";
const person = (over: Record<string, unknown> = {}) => ({
  requestId: 9, roleTitle: "Senior Backend Engineer", companyDomain: "acme.com", companyName: "Acme",
  referredAt: "2026-12-09T12:00:00.000Z", state: "referred", outcome: null, bonus: null, ...over,
});
const bonus = {
  companyName: "Acme", companySlug: "acme", amountMinor: 5_000_000, currency: "INR", upTo: false,
  scopeNote: null, sourceUrl: "https://www.acme.com/careers/referrals", sourceHost: "www.acme.com",
  checkedAt: "2026-12-15T12:00:00.000Z", payoutPeriodDays: null, payableBy: null,
};
const record = (over: Record<string, unknown> = {}) => ({
  generatedAt: NOW, company: { domain: "acme.com", name: "Acme", slug: "acme" },
  waiting: { state: "count", people: 4 }, people: [person()], outcomesEnabled: false, bonusEnabled: true, ...over,
});

function stubFetch(payload: unknown, ok = true, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, status, json: async () => payload })));
}

beforeEach(() => { Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("ReferrerRecordSections", () => {
  it("shows a loading state before the record arrives", async () => {
    let resolve: (value: unknown) => void = () => {};
    const fetchMock = vi.fn(() => new Promise(r => { resolve = r; }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReferrerRecordSections />);
    expect(screen.getByText("MY REFERRAL RECORD")).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    resolve({ ok: true, status: 200, json: async () => record() });
    expect(await screen.findByText("4 people are asking for a referral at Acme.")).toBeTruthy();
  });

  it("shows an honest empty state for a verified referrer with no referrals yet", async () => {
    stubFetch(record({ waiting: { state: "none" }, people: [] }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("No one is waiting for a referral at Acme right now.")).toBeTruthy();
    expect(screen.getByText("No one yet.")).toBeTruthy();
    expect(screen.getByText("No published employer programme yet.")).toBeTruthy();
    expect(screen.queryByText(/credit/i)).toBeNull();
  });

  it("renders people referred, their state and a shared outcome", async () => {
    stubFetch(record({ outcomesEnabled: true, people: [person({ state: "hired", outcome: { value: "hired", updatedAt: "2026-12-16T12:00:00.000Z" } })] }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("Senior Backend Engineer")).toBeTruthy();
    expect(screen.getByTestId("goal-status").textContent).toBe("Hired");
    expect(screen.getByText(/Outcome shared by the seeker:/)).toBeTruthy();
    expect(screen.getByText("Acme · Referred")).toBeTruthy();
  });

  it("shows the employer programme line and the check link when no payout period is stated", async () => {
    stubFetch(record({ people: [person({ bonus })] }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText(/Acme's own referral programme:/)).toBeTruthy();
    expect(screen.getByText(/never pays referrers/)).toBeTruthy();
    const check = screen.getByRole("link", { name: "Check your employer's referral programme" });
    expect(check.getAttribute("href")).toBe("https://www.acme.com/careers/referrals");
    expect(check.classList.contains("g-hit")).toBe(true);
    expect(screen.getByRole("link", { name: "www.acme.com" }).classList.contains("g-hit")).toBe(true);
    expect(screen.queryByText(/Usually payable by/)).toBeNull();
  });

  it("shows the payable day only when the sourced fact states a payout period", async () => {
    stubFetch(record({ people: [person({ bonus: { ...bonus, payoutPeriodDays: 30, payableBy: "2027-01-08" } })] }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText(/Usually payable by/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Check your employer's referral programme" })).toBeNull();
  });

  it("shows a retryable error and never renders stale data when the record fails", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail
      ? { ok: false, status: 500, json: async () => ({ error: "We could not load your referral record" }) }
      : { ok: true, status: 200, json: async () => record() }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("We could not load your referral record.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("4 people are asking for a referral at Acme.")).toBeTruthy();
  });

  it("shows an offline state without stale figures and reloads on reconnect", async () => {
    stubFetch(record());
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("4 people are asking for a referral at Acme.")).toBeTruthy();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/offline/i));
    expect(screen.queryByText("4 people are asking for a referral at Acme.")).toBeNull();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("4 people are asking for a referral at Acme.")).toBeTruthy();
  });

  it("names a dropped connection in plain words, never the browser's raw text", async () => {
    // REFER-inbox-impact-net (red first).
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("We could not load your referral record.")).toBeTruthy();
    expect(screen.getByText("Unable to reach the server. Please check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it("names Safari's dropped connection in the same plain words and recovers on Try again", async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError("Load failed"); });
    vi.stubGlobal("fetch", fetchMock);
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("Unable to reach the server. Please check your connection and try again.")).toBeTruthy();
    expect(screen.queryByText(/Load failed/)).toBeNull();
    stubFetch(record());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("4 people are asking for a referral at Acme.")).toBeTruthy();
  });

  it("keeps a server refusal's own message", async () => {
    stubFetch({ error: "Referral record is paused for maintenance" }, false, 503);
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("Referral record is paused for maintenance")).toBeTruthy();
  });

  it("treats an invalid payload as an error instead of rendering invented fields", async () => {
    stubFetch({ generatedAt: NOW, people: [{ requestId: 1 }] });
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("We could not load your referral record.")).toBeTruthy();
  });

  it("raises the work-email step-up signal when the record read is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    stubFetch({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, false, 403);
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("Confirm your work email with a code to continue.")).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("keeps the retryable error and raises no step-up signal for a server failure", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    stubFetch({ error: "We could not load your referral record" }, false, 500);
    render(<ReferrerRecordSections />);
    expect(await screen.findByText("We could not load your referral record.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});
