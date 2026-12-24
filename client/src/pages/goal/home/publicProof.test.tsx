// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { summarizePublicProof, type PublicProofReport } from "@shared/publicProof";
import { PublicProof } from "./PublicProof";
import GoalHowItWorks from "@/pages/goal/how-it-works/GoalHowItWorks";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const decision = (requestId: number, decidingPersonId: number, approved: boolean, visibleHours: number) => ({
  requestId, decidingPersonId, approved,
  decidedAtMs: NOW - 2 * DAY,
  visibleAtMs: NOW - 2 * DAY - visibleHours * HOUR,
});
const shownReport: PublicProofReport = summarizePublicProof({
  decisions: [
    decision(1, 10, true, 1),
    decision(2, 11, true, 2),
    decision(3, 12, true, 9),
    decision(4, 13, false, 4),
  ],
  completedReferralRequestIds: [1, 2, 3],
  sharedOutcomes: [{ slug: "acme", name: "Acme", counts: [{ value: "hired", count: 5 }, { value: "interview", count: 3 }] }],
}, NOW);
const insufficientReport: PublicProofReport = summarizePublicProof({
  decisions: [], completedReferralRequestIds: [], sharedOutcomes: [],
}, NOW);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockFetch(handler: (url: string) => Response | Promise<Response>) {
  const mock = vi.fn(async (input: RequestInfo | URL) => handler(String(input)));
  vi.stubGlobal("fetch", mock);
  return mock;
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setOnline(true);
});

describe("PublicProof landing section (D-088, D-426 floors)", () => {
  it("shows the four real figures, each with its source and date", async () => {
    mockFetch(() => json(shownReport));
    render(<PublicProof />);
    const section = await screen.findByTestId("public-proof");
    const text = section.textContent ?? "";
    expect(text).toContain("Public proof");
    expect(text).toContain("75% of 4 answered referral requests were accepted, last 90 days.");
    expect(text).toContain("3 hours from a request becoming visible to a referrer's first decision, over 4 answered requests in the last 90 days.");
    expect(text).toContain("3 referral requests reached the referred stage.");
    expect(text).toContain("Acme: Interview 3 · Hired 5");
    expect(text).toContain("Self-reported by people using SkipWait, not employer-verified. Counts show only when at least 3 people report the same outcome.");
    expect(text.match(/SkipWait referral records · as of 2026-12-18/g)).toHaveLength(3);
    expect(text).toContain("as of 2026-12-18");
  });

  it("shows honest insufficient lines under the floor, with no zero or made-up number", async () => {
    mockFetch(() => json(insufficientReport));
    render(<PublicProof />);
    const section = await screen.findByTestId("public-proof");
    const text = section.textContent ?? "";
    expect(text).toContain("Shown once at least 3 requests have been answered by 3 different verified employees.");
    expect(text).toContain("Shown once at least 3 referrals have been completed.");
    expect(text).toContain("Counts show only when at least 3 people report the same outcome.");
    expect(text).not.toMatch(/\b0%|\b0 referral|\b0 answered/);
    expect(text.match(/as of 2026-12-18/g)).toHaveLength(4);
    expect(text).toContain("SkipWait referral records");
    expect(text).toContain("Self-reported by people using SkipWait, not employer-verified");
  });

  it("renders nothing when the endpoint answers 404 (rollback switch off)", async () => {
    mockFetch(() => json({ error: "not_available" }, 404));
    const { container } = render(<PublicProof />);
    await waitFor(() => expect(container.querySelector('[data-testid="public-proof"]')).toBeNull());
    expect(container.textContent).toBe("");
  });

  it("shows a truthful error with a working retry when the read fails", async () => {
    let calls = 0;
    mockFetch(() => {
      calls += 1;
      return calls === 1 ? json({ error: "temporarily_unavailable" }, 503) : json(shownReport);
    });
    render(<PublicProof />);
    expect(await screen.findByText(/Real figures are unavailable right now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/75% of 4 answered referral requests were accepted/)).toBeTruthy();
    expect(calls).toBe(2);
  });

  it("says offline without fetching and asks the person to reconnect", async () => {
    setOnline(false);
    const fetchMock = mockFetch(() => json(shownReport));
    render(<PublicProof />);
    expect(await screen.findByText(/You're offline\. Reconnect to see the latest figures\./)).toBeTruthy();
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
    setOnline(true);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/75% of 4 answered referral requests were accepted/)).toBeTruthy();
  });

  it("is mounted on the how-it-works proof page", async () => {
    mockFetch(() => json(shownReport));
    render(<GoalHowItWorks />);
    expect(await screen.findByTestId("public-proof")).toBeTruthy();
  });

  it("shows a loading state before the report arrives", async () => {
    let resolve: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>(done => { resolve = done; });
    mockFetch(() => pending);
    render(<PublicProof />);
    expect(await screen.findByText("Loading real figures…")).toBeTruthy();
    resolve(json(shownReport));
    expect(await screen.findByText(/75% of 4 answered referral requests were accepted/)).toBeTruthy();
  });
});
