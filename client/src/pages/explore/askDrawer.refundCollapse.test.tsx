// @vitest-environment jsdom
// FIRSTVISIT-drafts-keep (packet §2.26): on the phone request sheet the long refund paragraph collapses
// to one line plus a link to the refund policy, leaving the form more room; desktop keeps the full copy.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDrawer, type AskDrawerProps } from "./AskDrawer";

// SEEKER-wait-expectation (D-438) ships the answer-time switch on; this sheet test isolates the refund paragraph from its optional read.
vi.mock("@shared/companyResponseTime", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/companyResponseTime")>(),
  COMPANY_RESPONSE_TIME_ENABLED: false,
}));

const COST_DETAIL = "The charge is refunded if you withdraw before anyone picks it up, only if its original balance or allowance has not expired, ended or been revoked and has room for the refund. Once picked up, it stays charged, even if they pass.";
const props: AskDrawerProps = {
  open: true, onOpenChange: vi.fn(), company: null, context: null, signedIn: true, url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null,
  resume: null, onPickResume: vi.fn(), resumeError: "", reasons: ["", "", ""], onReasonChange: vi.fn(), reasonsError: "",
  work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() }, watch: null,
  cost: { line: "Uses 1 from your balance of 3", detail: COST_DETAIL, blockedReason: null }, topUp: null,
  sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false, onSend: vi.fn(),
  onSaveDraft: vi.fn(), draftState: "idle", error: null, sent: null, onAnother: vi.fn(),
};
function renderDrawer() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AskDrawer {...props} /></QueryClientProvider>);
}

afterEach(() => cleanup());

describe("phone request sheet refund paragraph (Refs #2.26)", () => {
  it("shows the whole refund rule on phones beside a Refund policy link while desktop keeps the full paragraph", () => {
    const { container } = renderDrawer();
    const drawer = screen.getByTestId("goal-drawer");
    const link = within(drawer).getByRole("link", { name: "Refund policy" });
    expect(link.getAttribute("href")).toBe("/refunds");
    const phoneLine = link.parentElement as HTMLElement;
    expect(phoneLine.className).toContain("gdesk:hidden");
    expect(phoneLine.className).toMatch(/flex/);
    const sentence = phoneLine.querySelector("span") as HTMLElement;
    expect(sentence.textContent).toContain("Refunded if you withdraw before pickup; after pickup it stays charged.");
    expect(sentence.className).not.toContain("truncate");
    expect(link.className).toContain("shrink-0");
    const full = within(drawer).getByText(COST_DETAIL);
    expect(full.className).toContain("hidden");
    expect(full.className).toContain("gdesk:block");
    expect(phoneLine.querySelector(".truncate")).toBeNull();
    expect(container.querySelectorAll('a[href="/refunds"]')).toHaveLength(1);
  });
});
