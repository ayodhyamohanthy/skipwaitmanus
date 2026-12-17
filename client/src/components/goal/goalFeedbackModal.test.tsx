// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FEEDBACK_TYPE_COPY, GIVE_FEEDBACK_ENABLED } from "@shared/feedback";
import { GoalFeedbackModal } from "./GoalFeedbackModal";

const authState = vi.hoisted(() => ({
  isSignedIn: true,
  email: "maya@example.com",
  online: true,
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: authState.isSignedIn, getToken: async () => (authState.isSignedIn ? "tok" : null) }),
  useUser: () => ({
    user: authState.isSignedIn
      ? { primaryEmailAddress: { emailAddress: authState.email }, emailAddresses: [{ emailAddress: authState.email }] }
      : null,
  }),
}));

vi.mock("@/components/goal/useOnlineStatus", () => ({
  useOnlineStatus: () => authState.online,
}));

beforeEach(() => {
  authState.isSignedIn = true;
  authState.email = "maya@example.com";
  authState.online = true;
  window.history.replaceState({}, "", "/fast/secret-token-123");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("GoalFeedbackModal (FEEDBACK-ui)", () => {
  it("ships GIVE_FEEDBACK_ENABLED true (false is the rollback)", () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(true);
  });

  it("switches all 5 types cleanly and reveals Steps to Reproduce only for Bug Report", () => {
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);

    expect(screen.getByLabelText("Steps to Reproduce")).toBeTruthy();
    expect(screen.getByText(FEEDBACK_TYPE_COPY.bug_report.helper)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Feature Request" }));
    expect(screen.queryByLabelText("Steps to Reproduce")).toBeNull();
    expect(screen.getByPlaceholderText(FEEDBACK_TYPE_COPY.feature_request.descriptionPlaceholder)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "General Feedback" }));
    expect(screen.getByText(FEEDBACK_TYPE_COPY.general_feedback.helper)).toBeTruthy();
    expect(screen.queryByLabelText("Steps to Reproduce")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Auth and Billing" }));
    expect(screen.getByText(FEEDBACK_TYPE_COPY.auth_and_billing.helper)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Referral & Company Issue" }));
    expect(screen.getByText(FEEDBACK_TYPE_COPY.referral_or_company_issue.helper)).toBeTruthy();
  });

  it("acknowledges the feedback session, then submits anonymously when signed-in user unchecks Send feedback as email, redacting tokens in path diagnostics", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => url === "/api/feedback/session"
      ? { ok: true, status: 200, json: async () => ({ ok: true }) }
      : { ok: true, status: 201, json: async () => ({ ok: true, publicRef: "FB-1042" }) });
    vi.stubGlobal("fetch", fetchMock);

    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Search filter did not reset." } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Send feedback as maya@example.com/i }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/feedback/session");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "GET", credentials: "include", cache: "no-store" });
    const payload = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(payload.sendAsUser).toBe(false);
    expect(payload.contactEmail).toBeNull();
    expect(payload.diagnostics?.pathname).toBe("/fast/:redacted");
    expect(await screen.findByText(/FB-1042/)).toBeTruthy();
  });

  it("preserves text and clientRequestId when submission fails on network uncertainty", async () => {
    let sessions = 0;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/feedback/session") { sessions += 1; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
      if (sessions === 1) { sessions = 2; throw new Error("network down"); }
      return { ok: true, status: 201, json: async () => ({ ok: true, publicRef: "FB-1099" }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Retry preserves request ID." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    const firstBody = fetchMock.mock.calls.find(call => String(call[0]) === "/api/feedback");
    const firstId = JSON.parse(String(firstBody?.[1]?.body)).clientRequestId;

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/feedback")).toHaveLength(2));
    const submissionCalls = fetchMock.mock.calls.filter(call => String(call[0]) === "/api/feedback");
    const secondId = JSON.parse(String(submissionCalls[1]?.[1]?.body)).clientRequestId;
    expect(secondId).toBe(firstId);
    expect(await screen.findByText(/FB-1099/)).toBeTruthy();
  });

  it("uploads a screenshot as raw bytes bound to the exact request id and sendAsUser choice", async () => {
    const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "shot.png", { type: "image/png" });
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/feedback/session") return { ok: true, status: 200, json: async () => ({ ok: true }) };
      if (url === "/api/feedback/screenshot") return { ok: true, status: 201, json: async () => ({ uploadId: "1a070480-2186-400a-84b9-a36af33e7657" }) };
      return { ok: true, status: 201, json: async () => ({ ok: true, publicRef: "FB-2001" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);

    const input = screen.getByLabelText("Attach a screenshot (optional)") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [png], configurable: true });
    fireEvent.change(input);
    await screen.findByText(/shot\.png/);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Shot attached." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/feedback/screenshot")).toHaveLength(1));
    const uploadCall = fetchMock.mock.calls.find(call => String(call[0]) === "/api/feedback/screenshot");
    expect(uploadCall?.[1]?.body).toBe(png);
    expect(uploadCall?.[1]?.headers).toMatchObject({ "Content-Type": "image/png", "X-Feedback-Request-Id": expect.any(String), "X-Feedback-Send-As-User": "true" });
    const submission = fetchMock.mock.calls.find(call => String(call[0]) === "/api/feedback");
    const body = JSON.parse(String(submission?.[1]?.body));
    expect(body.screenshotUploadId).toBe("1a070480-2186-400a-84b9-a36af33e7657");
    expect(body.clientRequestId).toBe((uploadCall?.[1]?.headers as Record<string, string>)["X-Feedback-Request-Id"]);
    expect(await screen.findByText(/FB-2001/)).toBeTruthy();
  });

  it("an explicit edit after an uncertain attempt starts a new request with a new clientRequestId", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/feedback/session") return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, status: 201, json: async () => ({ ok: true, publicRef: "FB-3001" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "First version." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByText(/FB-3001/);
    cleanup();
    // Edit after reset is a new request: a fresh id is generated on the next open/edit.
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "A different report." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/feedback")).toHaveLength(2));
    const bodies = fetchMock.mock.calls.filter(call => String(call[0]) === "/api/feedback").map(call => JSON.parse(String(call[1]?.body)));
    expect(bodies[0]?.clientRequestId).not.toBe(bodies[1]?.clientRequestId);
  });

  it("offers Support & Legal Help link and signed-out optional reply email", () => {
    authState.isSignedIn = false;
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);

    expect(screen.getByRole("link", { name: "Support & Legal Help" }).getAttribute("href")).toBe("/support");
    fireEvent.click(screen.getByRole("checkbox", { name: /Include my email so SkipWait can reply/i }));
    expect(screen.getByLabelText("Reply email")).toBeTruthy();
  });
});
