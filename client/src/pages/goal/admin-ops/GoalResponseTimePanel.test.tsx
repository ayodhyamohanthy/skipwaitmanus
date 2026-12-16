// @vitest-environment jsdom
// SEEKER-wait-ui (D-438): the administrator's "First answers after delivery"
// section. Two cohorts that must never be read as one: the answered cohort
// (median first answer) and the matured cohort (share answered within 72 hours,
// unanswered requests included). Empty is not unknown, and unknown is never zero.
// Fixtures are synthetic.
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { companyResponseTimeAdminResponseSchema, type CompanyResponseTimeAdminResponse } from "@shared/companyResponseTime";
import { GoalResponseTimePanel } from "./GoalResponseTimePanel";

const REPORT: CompanyResponseTimeAdminResponse = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 12, medianHours: 30 },
  matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 3, invalidClock: 1, unresolvedActor: 2 },
};
const EMPTY: CompanyResponseTimeAdminResponse = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 0, medianHours: null },
  matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
  excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
};

afterEach(cleanup);
const section = () => screen.getByRole("region", { name: "First answers after delivery — last 90 days" });
const metric = (label: string) => within(section()).getByText(label).parentElement as HTMLElement;

describe("First answers after delivery — last 90 days", () => {
  it("uses fixtures the shared contract accepts", () => {
    expect(companyResponseTimeAdminResponseSchema.safeParse(REPORT).success).toBe(true);
    expect(companyResponseTimeAdminResponseSchema.safeParse(EMPTY).success).toBe(true);
  });

  it("shows the answered cohort's median and says which requests it covers", () => {
    render(<GoalResponseTimePanel status="ready" report={REPORT} />);
    expect(screen.getByRole("heading", { level: 2, name: "First answers after delivery — last 90 days" })).toBeTruthy();
    const median = metric("Median first answer");
    expect(within(median).getByText("30 h")).toBeTruthy();
    expect(median.textContent).toContain("Answered cohort: 12 requests whose first accept or decline came in the last 90 days.");
  });

  it("shows the matured cohort's share over every request visible long enough, unanswered ones included", () => {
    render(<GoalResponseTimePanel status="ready" report={REPORT} />);
    const share = metric("Answered within 72 hours");
    expect(within(share).getByText("25%")).toBeTruthy();
    expect(share.textContent).toContain("Matured cohort: 10 of 40 requests that first reached employees 72 hours to 90 days ago. Unanswered requests are counted.");
    expect(section().textContent).toContain("The two figures use different requests, so neither can be derived from the other.");
  });

  it("says what was left out of both cohorts, as counts only", () => {
    render(<GoalResponseTimePanel status="ready" report={REPORT} />);
    const quality = within(section()).getByText(/^Left out of both cohorts/);
    expect(quality.textContent).toBe("Left out of both cohorts: 3 with no delivery time, 1 with an impossible clock, 2 whose deciding person could not be resolved.");
  });

  it("reads an empty window as empty: dashes and plain words, never zero hours or 0%", () => {
    render(<GoalResponseTimePanel status="ready" report={EMPTY} />);
    expect(within(metric("Median first answer")).getByText("—")).toBeTruthy();
    expect(metric("Median first answer").textContent).toContain("No first answer in the last 90 days yet.");
    expect(within(metric("Answered within 72 hours")).getByText("—")).toBeTruthy();
    expect(metric("Answered within 72 hours").textContent).toContain("No request has been with employees for 72 hours in this window yet.");
    expect(section().textContent).not.toMatch(/\b0 h\b|\b0%/);
    expect(within(section()).getByText("Nothing was left out of either cohort.")).toBeTruthy();
  });

  it("keeps a slow median in days and a full share at 100%", () => {
    render(<GoalResponseTimePanel status="ready" report={{ ...REPORT, answered: { sampleSize: 2, medianHours: 120 }, matured: { visibleRequests: 1, answeredWithin72Hours: 1, shareWithin72Hours: 1 } }} />);
    expect(within(metric("Median first answer")).getByText("5 d")).toBeTruthy();
    expect(within(metric("Answered within 72 hours")).getByText("100%")).toBeTruthy();
    expect(metric("Answered within 72 hours").textContent).toContain("1 of 1 request that");
  });

  it("says unknown, not zero, when the read failed, and points at the page's Re-check", () => {
    render(<GoalResponseTimePanel status="error" report={null} />);
    const note = within(section()).getByRole("status");
    expect(note.textContent).toBe("First-answer figures are unavailable. Nothing is shown as zero. Use Re-check the flow to try again.");
    expect(within(section()).queryByText("Median first answer")).toBeNull();
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(section().textContent).not.toMatch(/\d+ h\b|%/);
  });

  it("never keeps old figures beside a failed refresh", () => {
    render(<GoalResponseTimePanel status="error" report={REPORT} />);
    expect(section().textContent).not.toContain("30 h");
    expect(section().textContent).not.toContain("25%");
  });

  it("shows a quiet loading line with no figures", () => {
    render(<GoalResponseTimePanel status="loading" report={null} />);
    expect(section().getAttribute("aria-busy")).toBe("true");
    expect(within(section()).getByText("Loading first-answer figures…")).toBeTruthy();
    expect(within(section()).queryByText("Median first answer")).toBeNull();
  });

  it("carries no person, company or request in the section", () => {
    const { container } = render(<GoalResponseTimePanel status="ready" report={REPORT} />);
    expect(container.querySelector("table,a,button,input")).toBeNull();
    expect(container.textContent).not.toMatch(/@|\.com\b/);
  });
});
