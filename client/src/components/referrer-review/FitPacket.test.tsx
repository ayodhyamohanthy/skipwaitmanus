// @vitest-environment jsdom
// FIT-packet (D-553): the review card's verified/claimed facts and deterministic field match.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FitPacket } from "./FitPacket";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

const auth = vi.hoisted(() => ({ getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken: auth.getToken }),
}));

const packet = (over: Record<string, unknown> = {}) => ({
  requestId: 9,
  roleTitle: "Senior Backend Engineer",
  companyDomain: "acme.com",
  verified: [
    { key: "email", label: "Account email verified" },
    { key: "official_link", label: "Official role link checked" },
    { key: "resume_file", label: "Resume attached (PDF, 240 KB)" },
    { key: "note", label: "Request note included (42 words)" },
  ],
  claimed: [
    { key: "note", label: "The note is the seeker's own words" },
    { key: "resume", label: "What the resume says is the seeker's claim; SkipWait does not verify it" },
    { key: "profile", label: "Stated profile field: Engineering (self-reported)" },
  ],
  match: { state: "same", roleFunction: "Engineering", profileFunctions: ["Engineering"], label: "Same field: Engineering", detail: "The role and the seeker's stated profile are both Engineering. This compares the field only, not seniority or skills." },
  noScoreNote: "No score, no ranking. SkipWait shows only what it checked and what the seeker stated.",
  ...over,
});

function stubFetch(payload: unknown, ok = true, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, status, json: async () => payload })));
}

beforeEach(() => { Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("FitPacket", () => {
  it("shows a loading state before the packet arrives", async () => {
    let resolve: (value: unknown) => void = () => {};
    const fetchMock = vi.fn(() => new Promise(r => { resolve = r; }));
    vi.stubGlobal("fetch", fetchMock);
    render(<FitPacket requestId={9} />);
    expect(screen.getByText("FIT PACKET")).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    resolve({ ok: true, status: 200, json: async () => packet() });
    expect(await screen.findByText("Same field: Engineering")).toBeTruthy();
  });

  it("renders what SkipWait checked, what the seeker stated and the deterministic match", async () => {
    stubFetch(packet());
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("What SkipWait checked")).toBeTruthy();
    expect(screen.getByText("Account email verified")).toBeTruthy();
    expect(screen.getByText("Resume attached (PDF, 240 KB)")).toBeTruthy();
    expect(screen.getByText("What the seeker stated")).toBeTruthy();
    expect(screen.getByText("What the resume says is the seeker's claim; SkipWait does not verify it")).toBeTruthy();
    expect(screen.getByText("Same field: Engineering")).toBeTruthy();
    expect(screen.getByText(/compares the field only, not seniority or skills/)).toBeTruthy();
    expect(screen.getByText(/No score, no ranking/)).toBeTruthy();
    expect(screen.getByText(/Your honest vouch answer is recorded with your decision/)).toBeTruthy();
    expect(screen.queryByText(/strong/i)).toBeNull();
  });

  it("shows Different field and the unknown state without inventing a score", async () => {
    stubFetch(packet({ match: { state: "different", roleFunction: "Sales", profileFunctions: ["Engineering"], label: "Different field", detail: "The role is Sales; the seeker's stated profile is Engineering. This compares the field only." } }));
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("Different field")).toBeTruthy();
    cleanup();
    stubFetch(packet({ match: { state: "unknown", roleFunction: null, profileFunctions: [], label: "Not enough information to compare the field", detail: "The role or the seeker's stated profile does not name a field. SkipWait does not guess." } }));
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("Not enough information to compare the field")).toBeTruthy();
    expect(screen.queryByText(/strong/i)).toBeNull();
  });

  it("shows a retryable error and never renders stale data when the packet fails", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => fail
      ? { ok: false, status: 500, json: async () => ({ error: "We could not load the fit packet" }) }
      : { ok: true, status: 200, json: async () => packet() }));
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("We could not load the fit packet.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Same field: Engineering")).toBeTruthy();
  });

  it("shows an offline state without stale facts and reloads on reconnect", async () => {
    stubFetch(packet());
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("Same field: Engineering")).toBeTruthy();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: false });
    fireEvent(window, new Event("offline"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/offline/i));
    expect(screen.queryByText("Same field: Engineering")).toBeNull();
    Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true });
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("Same field: Engineering")).toBeTruthy();
  });

  it("treats an invalid payload as an error instead of rendering invented fields", async () => {
    stubFetch({ requestId: 9, verified: [{ key: "score", label: "Strong fit" }] });
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("We could not load the fit packet.")).toBeTruthy();
  });

  it("raises the work-email step-up signal when the fit packet read is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    stubFetch({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, false, 403);
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText("Confirm your work email with a code to continue.")).toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
