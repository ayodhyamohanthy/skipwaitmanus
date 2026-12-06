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
  it("keeps GIVE_FEEDBACK_ENABLED false by default", () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(false);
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

  it("submits anonymously when signed-in user unchecks Send feedback as email, redacting tokens in path diagnostics", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ ok: true, publicRef: "FB-1042" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Search filter did not reset." } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Send feedback as maya@example.com/i }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(payload.sendAsUser).toBe(false);
    expect(payload.contactEmail).toBeNull();
    expect(payload.diagnostics?.pathname).toBe("/fast/:redacted");
    expect(await screen.findByText(/FB-1042/)).toBeTruthy();
  });

  it("preserves text and clientRequestId when submission fails on network uncertainty", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ ok: true, publicRef: "FB-1099" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GoalFeedbackModal open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Retry preserves request ID." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    const firstId = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).clientRequestId;

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const secondId = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)).clientRequestId;
    expect(secondId).toBe(firstId);
    expect(await screen.findByText(/FB-1099/)).toBeTruthy();
  });

  it("offers Support & Legal Help link and signed-out optional reply email", () => {
    authState.isSignedIn = false;
    render(<GoalFeedbackModal open onOpenChange={() => {}} />);

    expect(screen.getByRole("link", { name: "Support & Legal Help" }).getAttribute("href")).toBe("/support");
    fireEvent.click(screen.getByRole("checkbox", { name: /Include my email so SkipWait can reply/i }));
    expect(screen.getByLabelText("Reply email")).toBeTruthy();
  });
});
