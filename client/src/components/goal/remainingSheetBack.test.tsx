// @vitest-environment jsdom
// MOBILE-remaining-sheet-back (D-49501, docs/MOBILE-PWA-STANDARD.md item 12): the remaining phone
// modal sheets and dialogs own one marked history entry, so the back gesture closes the sheet and
// keeps the page underneath. Source pins cover every remaining sheet and two behaviour tests pin
// the shared contract on the public /jobs filter sheet and a mounted goal dialog.
import { useState } from "react";
import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobsFiltersSheet } from "@/pages/jobs/JobsFiltersSheet";
import { GoalCancelDialog } from "@/pages/goal/plans/GoalCancelDialog";

const REMAINING_SHEETS = [
  "client/src/pages/jobs/JobsFiltersSheet.tsx",
  "client/src/components/requests/AskInviteSheet.tsx",
  "client/src/components/requests/CoverageInviteSheet.tsx",
  "client/src/components/requests/RequestShareSheet.tsx",
  "client/src/components/requests/BothRolesSheet.tsx",
  "client/src/components/requests/OpenToReferralsPrompt.tsx",
  "client/src/components/goal/GoalFeedbackModal.tsx",
  "client/src/pages/goal/plans/GoalCancelDialog.tsx",
  "client/src/pages/goal/admin-people/GoalSuspendConfirm.tsx",
  "client/src/pages/goal/profile/profileParts.tsx",
] as const;

function FiltersHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open filters</button>
      {open ? (
        <JobsFiltersSheet
          open
          onOpenChange={setOpen}
          title="Filter jobs"
          description="Changes update your results immediately."
          footer={<button type="button" onClick={() => setOpen(false)}>Reset filters</button>}
        >
          <p>Filter body</p>
        </JobsFiltersSheet>
      ) : null}
      <p>Job results stay here</p>
    </div>
  );
}

function CancelHarness() {
  const [open, setOpen] = useState(true);
  return open ? (
    <GoalCancelDialog
      planLabel="Early to Mid"
      termEnd={null}
      step="confirm"
      cancelling={false}
      error=""
      onConfirm={() => {}}
      onClose={() => setOpen(false)}
    />
  ) : (
    <p>Billing page stays here</p>
  );
}

beforeEach(() => {
  window.history.replaceState(null, "", "/explore?q=product+manager");
  window.history.pushState(null, "", "/jobs?q=product+manager");
});
afterEach(cleanup);

describe("MOBILE-remaining-sheet-back (D-49501)", () => {
  it("adopts useSheetBackClose in every remaining modal sheet and dialog", () => {
    for (const file of REMAINING_SHEETS) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toMatch(/import\s+\{\s*useSheetBackClose\s*\}\s+from\s+["'][^"']*useSheetBackClose["']/);
      expect(source, file).toMatch(/useSheetBackClose\(/);
    }
  });

  it("Back closes the /jobs filter sheet and keeps /jobs with its result list", async () => {
    render(<FiltersHarness />);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Open filters" }));
    expect(await screen.findByRole("dialog", { name: "Filter jobs" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/jobs");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filter jobs" })).toBeNull());
    expect(window.location.pathname).toBe("/jobs");
    expect(screen.getByText("Job results stay here")).toBeTruthy();
  });

  it("Close filters consumes the filter sheet entry so the next Back leaves the page", async () => {
    render(<FiltersHarness />);
    const base = window.history.length;
    for (let cycle = 0; cycle < 2; cycle += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Open filters" }));
      const dialog = await screen.findByRole("dialog", { name: "Filter jobs" });
      expect(window.history.length).toBe(base + 1);
      fireEvent.click(screen.getByRole("button", { name: "Close filters" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Filter jobs" })).toBeNull());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(window.history.length).toBe(base + 1);
      expect(window.location.pathname).toBe("/jobs");
    }
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/explore"));
  });

  it("Back closes a mounted goal dialog and keeps the page", async () => {
    window.history.replaceState(null, "", "/plans");
    window.history.pushState(null, "", "/billing");
    const base = window.history.length;
    render(<CancelHarness />);
    expect(await screen.findByRole("dialog", { name: "Before you go" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/billing");

    act(() => { window.history.back(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Before you go" })).toBeNull());
    expect(window.location.pathname).toBe("/billing");
    expect(screen.getByText("Billing page stays here")).toBeTruthy();
  });
});
