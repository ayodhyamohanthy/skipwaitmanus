// @vitest-environment jsdom
// PULL-standing-ask: when no verified employee has joined, the ask card says what the wait means for the
// person's privacy, directly above the charge sentence. The two are read together at the moment of sending,
// so this pins their order and pins that the charge sentence is not trimmed to make room.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDrawer, type AskDrawerProps } from "./AskDrawer";
import { ASK_CHARGE_SENTENCE } from "@shared/moneyCopy";
import { askCardPrivacySentence } from "@shared/referrerPresenceCopy";

const props: AskDrawerProps = {
  open: true, onOpenChange: vi.fn(), company: null, context: null, signedIn: true, url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null,
  resume: null, onPickResume: vi.fn(), resumeError: "", reasons: ["", "", ""], onReasonChange: vi.fn(), reasonsError: "",
  work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() }, watch: null,
  cost: { line: "Uses 1 from your balance of 3", detail: "The charge is refunded if you withdraw before anyone picks it up.", blockedReason: null }, topUp: null,
  sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false, onSend: vi.fn(),
  onSaveDraft: vi.fn(), draftState: "idle", error: null, sent: null, onAnother: vi.fn(),
};
const renderDrawer = (presence: "present" | "none" | null) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AskDrawer {...props} presence={presence} />
  </QueryClientProvider>,
);

afterEach(() => cleanup());

describe("ask card presence sentence (PULL-standing-ask)", () => {
  it("says what the wait means for privacy when nobody has joined, above the charge sentence", () => {
    renderDrawer("none");
    const privacy = screen.getByTestId("goal-ask-privacy");
    expect(privacy.textContent).toBe(askCardPrivacySentence());
    expect(privacy.textContent).toBe("Your request stays private while it waits for a verified employee to join.");
    // It does not repeat the money half: the charge sentence below carries that, untrimmed.
    expect(privacy.textContent).not.toContain("spent");
    const charge = screen.getByTestId("goal-ask-charge");
    expect(charge.textContent).toContain(ASK_CHARGE_SENTENCE);
    expect(charge.textContent).toContain("you get it back if you withdraw before someone picks it up");
    expect(privacy.compareDocumentPosition(charge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says nothing extra when a referrer is already there", () => {
    renderDrawer("present");
    expect(screen.queryByTestId("goal-ask-privacy")).toBeNull();
    expect(screen.getByTestId("goal-ask-charge")).toBeTruthy();
  });

  it("says nothing extra when presence is unknown", () => {
    renderDrawer(null);
    expect(screen.queryByTestId("goal-ask-privacy")).toBeNull();
  });
});
