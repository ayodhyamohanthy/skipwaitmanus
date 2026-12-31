// @vitest-environment jsdom
// FIRSTVISIT-seeker-email-steps (packet §2.4): the email-review page shows the allow-listed
// pre-acceptance request summary (role, company, note, locked file count) only when the API sends it.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { GOAL_PAGE } from "./GoalEmailReviewAction";
import EmailReviewAction from "../../EmailReviewAction";

const { authState } = vi.hoisted(() => ({ authState: { isSignedIn: true, isLoaded: true } }));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("@/lib/sentry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sentry")>("@/lib/sentry");
  return { ...actual, captureClientError: vi.fn() };
});
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/email-review/tok-1", vi.fn()],
  useRoute: () => [true, { linkToken: "tok-1" }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); getToken.mockClear(); authState.isSignedIn = true; authState.isLoaded = true; });

describe("Goal /email-review pre-acceptance request summary", () => {
  it("shows role, company, note and locked file count below the decision controls", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
      roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2, targetRoleUrl: null,
    } } })));
    const { container } = render(<EmailReviewAction />);
    const summary = await screen.findByRole("region", { name: "Referral request summary" });
    expect(summary.textContent).toContain("Product Designer");
    expect(summary.textContent).toContain("acme.com");
    expect(summary.textContent).toContain("I led two launches.");
    expect(summary.textContent).toContain("2 files stay locked until you accept");
    // D-700000000000 (REFER-email-review-phone-decision): the decision block comes first; the summary follows it.
    expect(screen.getByRole("button", { name: "Decline - not now" }).compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(() => assertGoalPage(container, GOAL_PAGE)).not.toThrow();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
  });

  it("uses singular and zero file wording without inventing files", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
      roleTitle: "Data Analyst", companyDomain: "acme.com", note: "I built reporting.", lockedFileCount: 1, targetRoleUrl: null,
    } } })));
    render(<EmailReviewAction />);
    expect((await screen.findByRole("region", { name: "Referral request summary" })).textContent).toContain("1 file stays locked until you accept");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
      roleTitle: "Data Analyst", companyDomain: "acme.com", note: "I built reporting.", lockedFileCount: 0, targetRoleUrl: null,
    } } })));
    render(<EmailReviewAction />);
    expect((await screen.findByRole("region", { name: "Referral request summary" })).textContent).toContain("No files attached");
  });

  // REFER-email-review-job-link (D-5700): the review page links the seeker's job posting beside the role.
  it("links the job posting beside the role when the summary carries a safe targetRoleUrl", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
      roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2,
      targetRoleUrl: "https://careers.acme.com/jobs/design",
    } } })));
    const { container } = render(<EmailReviewAction />);
    const summary = await screen.findByRole("region", { name: "Referral request summary" });
    const link = screen.getByRole("link", { name: "View job posting" });
    expect(link.getAttribute("href")).toBe("https://careers.acme.com/jobs/design");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(link.className).toContain("g-hit");
    expect(summary.contains(link)).toBe(true);
    expect(container.querySelector('a[href*="careers.acme.com"]')).toBe(link);
  });

  it("renders no job posting link when targetRoleUrl is null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
      roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2, targetRoleUrl: null,
    } } })));
    const { container } = render(<EmailReviewAction />);
    const summary = await screen.findByRole("region", { name: "Referral request summary" });
    expect(screen.queryByRole("link", { name: "View job posting" })).toBeNull();
    expect(summary.querySelectorAll("a")).toHaveLength(0);
    expect(container.querySelector('a[href*="careers.acme.com"]')).toBeNull();
  });

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://careers.acme.com/jobs/design", "not a link", "", "   "])(
    "renders no job posting link for an invalid targetRoleUrl (%s)",
    async targetRoleUrl => {
      vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ask: {
        roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2, targetRoleUrl,
      } } })));
      render(<EmailReviewAction />);
      const summary = await screen.findByRole("region", { name: "Referral request summary" });
      expect(screen.queryByRole("link", { name: "View job posting" })).toBeNull();
      expect(summary.querySelectorAll("a")).toHaveLength(0);
    },
  );

  it("keeps the existing ready card unchanged when the switch-off API sends no summary", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Referral request summary" })).toBeNull();
    expect(screen.getByRole("button", { name: "Accept & connect" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline - not now" })).toBeTruthy();
  });
});
