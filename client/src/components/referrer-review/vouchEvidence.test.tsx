// @vitest-environment jsdom
// VOUCH-ui (D-572 §3.3, §3.4, §3.6): the shared referrer evidence section renders
// pinned work, verified past employer domains with the honest note, and the AI
// brief states, with loading, empty, error, offline and retry. No score or verdict.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as VouchModule from "@shared/vouchEvidence";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof VouchModule>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken }),
}));

import { VOUCH_AI_BRIEF_NOTE, VOUCH_AI_BRIEF_TITLE, VOUCH_AI_BRIEF_UNAVAILABLE, VOUCH_PAST_EMPLOYER_NOTE } from "@shared/vouchEvidence";
import { VouchEvidence } from "./VouchEvidence";

const PINNED = [{ title: "Billing reconciliation service", kind: "project", source: "GitHub", url: "https://example.test/work/1" }];
const PAST = [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }];
const READY = {
  requestId: 9,
  pinnedWork: PINNED,
  pastEmployers: PAST,
  aiBrief: { state: "ready", brief: { matched: [{ requirement: "Payments API experience", evidence: "Built a reconciliation service in the last role" }], gaps: ["No Kubernetes evidence"] } },
};
const payload = (over: Record<string, unknown> = {}) => ({ ...READY, ...over });

function stubFetch(body: unknown, ok = true, status = 200) {
  const fetchMock = vi.fn(async () => ({ ok, status, json: async () => body }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  feature.enabled = true;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("VouchEvidence (D-572)", () => {
  it("renders nothing and fetches nothing while the switch is off", () => {
    feature.enabled = false;
    const fetchMock = stubFetch(payload());
    const { container } = render(<VouchEvidence requestId={9} />);
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders pinned work, past employer domains and the AI brief with honest labels and no score words", async () => {
    const fetchMock = stubFetch(payload());
    const { container } = render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/9/evidence", expect.objectContaining({ credentials: "include", cache: "no-store" }));
    expect(screen.getByText("Work the seeker chose to show with this request, from their own portfolio. It is what they sent — a later edit never rewrites it.")).toBeTruthy();
    expect(screen.getByText(/Acme Corp · acme\.example/)).toBeTruthy();
    expect(screen.getByText(VOUCH_PAST_EMPLOYER_NOTE)).toBeTruthy();
    expect(screen.getByText(VOUCH_AI_BRIEF_TITLE)).toBeTruthy();
    expect(screen.getByText(VOUCH_AI_BRIEF_NOTE)).toBeTruthy();
    expect(screen.getByText("Payments API experience")).toBeTruthy();
    expect(screen.getByText("Built a reconciliation service in the last role")).toBeTruthy();
    expect(screen.getByText("No Kubernetes evidence")).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(/score|rank|verdict|recommendation|guarantee|promise|worked at|verified employment|strong/i);
  });

  it("shows only the requested sections and the brief states honestly", async () => {
    stubFetch(payload({ pinnedWork: [], pastEmployers: [], aiBrief: { state: "pending" } }));
    render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText(/Being prepared/)).toBeTruthy();
    expect(screen.queryByText("Billing reconciliation service")).toBeNull();
    expect(screen.queryByText("Verified past employer emails")).toBeNull();
    cleanup();

    stubFetch(payload({ aiBrief: { state: "unavailable" } }));
    render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText(VOUCH_AI_BRIEF_UNAVAILABLE)).toBeTruthy();
    cleanup();

    stubFetch(payload({ pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } }));
    render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText("No evidence was shared with this request.")).toBeTruthy();
    expect(screen.queryByText(VOUCH_AI_BRIEF_TITLE)).toBeNull();
  });

  it("shows loading, a retryable error and an invalid-payload error instead of invented fields", async () => {
    let resolve: (value: unknown) => void = () => {};
    const pending = vi.fn(() => new Promise(r => { resolve = r; }));
    vi.stubGlobal("fetch", pending);
    render(<VouchEvidence requestId={9} />);
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await waitFor(() => expect(pending).toHaveBeenCalled());
    resolve({ ok: true, status: 200, json: async () => payload() });
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    cleanup();

    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail
      ? { ok: false, status: 500, json: async () => ({ error: "We could not load the evidence" }) }
      : { ok: true, status: 200, json: async () => payload() }));
    render(<VouchEvidence requestId={9} />);
    expect((await screen.findAllByText("We could not load the evidence.")).length).toBeGreaterThan(0);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    cleanup();

    stubFetch({ requestId: 9, pinnedWork: [], pastEmployers: [], aiBrief: { state: "ready", brief: { matched: [], gaps: [] } } });
    render(<VouchEvidence requestId={9} />);
    expect((await screen.findAllByText("We could not load the evidence.")).length).toBeGreaterThan(0);
    expect(screen.queryByText(VOUCH_AI_BRIEF_TITLE)).toBeNull();
  });

  it("shows offline without stale evidence and reloads when back online", async () => {
    const fetchMock = stubFetch(payload());
    render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/offline/i));
    expect(screen.queryByText("Billing reconciliation service")).toBeNull();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // REFER-conversation-touch-targets (D-1311, DEVICE_PRINCIPLES §1 rule 2): a pinned-work title link is a 20px
  // line on a phone; it gets a 44px phone box (max-gdesk:py-3: 20px line + 24px padding) while keeping its
  // truncation and desktop layout unchanged.
  it("gives the pinned-work title link a 44px phone target and keeps truncation", async () => {
    stubFetch(payload());
    render(<VouchEvidence requestId={9} />);
    const link = await screen.findByRole("link", { name: "Billing reconciliation service" });
    expect(link.className).toContain("max-gdesk:py-3");
    expect(link.className).toContain("truncate");
  });
});
