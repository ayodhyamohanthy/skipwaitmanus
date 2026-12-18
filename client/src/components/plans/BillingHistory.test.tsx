// @vitest-environment jsdom
// Goal /billing history (FIRSTVISIT-pricing-consistency, packet §2.13): the
// caller's own per-request ledger rows, worded referral-only (D-173, D-180).
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HistorySection, ledgerRowLabel } from "./BillingHistory";
import { TOKEN_LEDGER_KINDS, type CreditLedgerEntry } from "@shared/creditLedger";

const row = (id: number, kind: CreditLedgerEntry["kind"], credits: number, reference: CreditLedgerEntry["reference"] = null, createdAt = "2026-12-01T10:00:00.000Z"): CreditLedgerEntry => ({ id, kind, credits, bucket: null, reference, createdAt });
afterEach(() => { cleanup(); });

describe("goal billing referral request history", () => {
  it("labels every ledger kind in referral words: no credit and no ask", () => {
    for (const kind of TOKEN_LEDGER_KINDS) {
      const label = ledgerRowLabel(kind);
      expect(label.length).toBeGreaterThan(0);
      expect(label).not.toMatch(/\bcredits?\b/i);
      expect(label).not.toMatch(/\basks?\b/i);
    }
  });

  it("lists each row with its date, what happened, the referral request and the signed count", () => {
    render(<HistorySection entries={[row(9, "plan_grant", 3, null, "2026-12-01T10:00:00.000Z"), row(8, "credit_spend", -1, { type: "referral_request", id: "412" }, "2026-11-30T09:00:00.000Z"), row(7, "plan_credit_carryover", 2)]} onRetry={vi.fn()} />);
    const list = within(screen.getByRole("list", { name: "Referral request history" }));
    const items = list.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain("1 Dec 2026");
    expect(items[0].textContent).toContain("From your plan");
    expect(items[0].textContent).toContain("+3");
    expect(items[1].textContent).toContain("Used for a referral request");
    expect(items[1].textContent).toContain("Referral request #412");
    expect(items[1].textContent).toContain("-1");
    expect(items[2].textContent).toContain("+2");
    expect(document.body.textContent).not.toMatch(/\bcredits?\b/i);
    expect(document.body.textContent).not.toMatch(/\basks?\b/i);
  });

  it("says when there are no rows yet and when the history did not load", () => {
    const retry = vi.fn();
    const view = render(<HistorySection entries={[]} onRetry={retry} />);
    expect(screen.getByText("No referral request history yet.")).toBeTruthy();
    view.rerender(<HistorySection entries={null} onRetry={retry} />);
    expect(screen.getByText("We could not load your referral request history.")).toBeTruthy();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
