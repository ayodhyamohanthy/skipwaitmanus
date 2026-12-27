// @vitest-environment jsdom
// NO-SHOW-ban (issue #5322): the warning at the sheet's commit surface.
//
// /explore's sheet composer sends from the same AskDrawer as the company door, and neither showed the
// consequence that /ask shows, so a seeker on a phone could commit to an ask - and later be suspended
// for missing an agreed call - without ever having been told. These tests pin the three things that
// made the device run fail: it renders at all, it renders in the footer rather than the scrolling body
// (where Send can be reached without passing it), and it says exactly the sentence /ask says.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NoShowBanContext } from "@/lib/noShowBan";
import { AskDrawer, type AskDrawerProps } from "./AskDrawer";

const props: AskDrawerProps = {
  open: true, onOpenChange: vi.fn(), company: null, context: null, signedIn: true, url: "", onUrlChange: vi.fn(), onUrlBlur: vi.fn(), hint: null,
  resume: null, onPickResume: vi.fn(), resumeError: "", reasons: ["", "", ""], onReasonChange: vi.fn(), reasonsError: "",
  work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() }, watch: null,
  cost: { line: "Uses 1 from your balance of 3", detail: "The charge is refunded if you withdraw before anyone picks it up.", blockedReason: null }, topUp: null,
  sendLabel: "Send referral request", sendBusyLabel: "Sending your referral request…", sending: false, onSend: vi.fn(),
  onSaveDraft: vi.fn(), draftState: "idle", error: null, sent: null, onAnother: vi.fn(),
};

function renderDrawer(banOn: boolean) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NoShowBanContext.Provider value={banOn}>
        <AskDrawer {...props} />
      </NoShowBanContext.Provider>
    </QueryClientProvider>,
  );
}

afterEach(() => cleanup());

describe("the no-show consequence in the ask sheet (issue #5322)", () => {
  it("says nothing when the server says the ladder is off", () => {
    renderDrawer(false);
    expect(screen.queryByTestId("no-show-consequence-seeker")).toBeNull();
  });

  it("says the consequence, in /ask's words, above the Send control", () => {
    renderDrawer(true);
    const warning = screen.getByTestId("no-show-consequence-seeker");
    // The sentence a person reviewed, written out here rather than compared to the constant the component
    // reads: a pin that compares the copy to itself cannot notice a missing word (NO-SHOW-ban, 27 Dec 2026,
    // where "a call you both agreed" shipped because this assertion moved with the constant).
    expect(warning.textContent).toBe(
      "If you get a referral and miss a call you both agreed to, your account is suspended while we check, "
      + "and banned for good if the report holds. Both sides can report a missed call.",
    );
    const send = screen.getByRole("button", { name: "Send referral request" });
    // Above it, in document order: a warning under the button is one a thumb taps past.
    expect(warning.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sits in the sheet's footer, not in the scrolling body", () => {
    renderDrawer(true);
    const warning = screen.getByTestId("no-show-consequence-seeker");
    const drawer = screen.getByTestId("goal-drawer");
    const scrollArea = drawer.querySelector(".overflow-y-auto");
    expect(scrollArea).not.toBeNull();
    // The body scrolls; anything in it can be sent past without being read. The footer is always on screen.
    expect(scrollArea!.contains(warning)).toBe(false);
    // And it is the footer's own child, beside the row that holds Send - not a sibling section.
    const send = screen.getByRole("button", { name: "Send referral request" });
    expect(warning.parentElement).toBe(send.parentElement!.parentElement);
  });
});
