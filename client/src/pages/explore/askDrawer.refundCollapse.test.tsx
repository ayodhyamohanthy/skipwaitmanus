// @vitest-environment jsdom
// SPEC-first-ask C: the paragraph that used to collapse on phones (FIRSTVISIT-drafts-keep, packet §2.26)
// is gone. Above Send there is now one block about price and one link to /help#charging, the same at
// both widths, and the four conditionals it carried live on that help section instead.
// ASK-copy-merge (owner, 23 Dec 2026): that block is the cost line plus the refund clause, because the cost
// line and the old charge sentence said the charge condition twice and took five lines at 390. The price
// clause is pinned below so a later trim cannot push "Uses 1" behind the link.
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

describe("charge sentence above Send (SPEC-first-ask C)", () => {
  it("shows one sentence and one link at both widths, and not the old conditional paragraph", () => {
    const { container } = renderDrawer();
    const drawer = screen.getByTestId("goal-drawer");
    const charge = screen.getByTestId("goal-ask-charge");
    // No count: the allowance is a monthly figure and would be false past the first ask of the month.
    expect(charge.textContent).not.toMatch(/of your \d+ free asks/);
    // The price is in the block itself, not only behind the link.
    expect(charge.textContent).toContain("Uses 1 from your balance of 3");
    expect(charge.textContent).toContain("You get it back if you withdraw before someone picks it up.");
    // One paragraph for every width: the phone-only and desktop-only pair is what this test used to pin.
    expect(charge.className).not.toContain("hidden");
    expect(charge.className).not.toContain("gdesk:hidden");
    expect(charge.className).not.toContain("gdesk:block");
    const link = within(charge).getByRole("link", { name: "How charging works" });
    expect(link.getAttribute("href")).toBe("/help#charging");
    // EXPLORE-results-touch-targets: the charging link is an inline anchor; it carries the phone 44px
    // hit expansion so the target is not the 16px text line, with the label and desktop box unchanged.
    expect(link.className.split(/\s+/)).toContain("g-hit");
    // The four-conditional paragraph is gone, and with it the Refund policy link the sheet used to carry.
    expect(within(drawer).queryByText(COST_DETAIL)).toBeNull();
    expect(container.querySelectorAll('a[href="/refunds"]')).toHaveLength(0);
    expect(container.querySelectorAll('a[href="/help#charging"]')).toHaveLength(1);
  });
});
