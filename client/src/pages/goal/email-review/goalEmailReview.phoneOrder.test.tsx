// @vitest-environment jsdom
// REFER-email-review-phone-decision (D-700000000000, D-585, D-1027): the private review email
// page puts the unchanged decision block directly under the goal heading and deadline, before
// the request summary, rules and evidence, so a phone shows Accept & connect and the first
// decline in the first screen. Pins the review-state document order plus the gating, failure
// and step-up resume behaviour that must stay unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoShowBanContext } from "@/lib/noShowBan";
import { NO_SHOW_CONSEQUENCE_REFERRER } from "@shared/noShowPolicy";
import { VOUCH_QUESTION } from "@shared/referralVouch";
import EmailReviewAction from "../../EmailReviewAction";

const { authState, go } = vi.hoisted(() => ({ authState: { isSignedIn: true, isLoaded: true }, go: vi.fn() }));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("@/lib/sentry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sentry")>("@/lib/sentry");
  return { ...actual, captureClientError: vi.fn() };
});
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/email-review/tok-1", go],
  useRoute: () => [true, { linkToken: "tok-1" }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const ASK = {
  roleTitle: "Product Designer",
  companyDomain: "acme.com",
  note: "I led two launches.",
  lockedFileCount: 2,
  targetRoleUrl: "https://careers.acme.com/jobs/design",
};
const RULES = {
  rules: [{ kind: "check", text: "Meet every must-have in the job post" }],
  ruleAnswers: [{ kind: "check", met: true }],
  rulesStillMatch: true,
};
const EVIDENCE = {
  requestId: 601,
  pinnedWork: [{ title: "Billing reconciliation service", kind: "project", source: "GitHub", url: "https://example.test/work/1" }],
  pastEmployers: [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }],
  aiBrief: { state: "ready", brief: { matched: [{ requirement: "Payments API experience", evidence: "Built a reconciliation service in the last role" }], gaps: [] } },
};

/** True when `later` follows `earlier` in document order. */
function follows(earlier: Node, later: Node): boolean {
  return Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
}

const renderWithNoShow = () => render(
  <NoShowBanContext.Provider value={true}>
    <EmailReviewAction />
  </NoShowBanContext.Provider>,
);

beforeEach(() => {
  authState.isSignedIn = true;
  authState.isLoaded = true;
  go.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getToken.mockClear();
  go.mockClear();
});

describe("REFER-email-review-phone-decision: the decision block comes before the evidence", () => {
  it("puts the vouch, ethics, no-show and Accept controls before the summary, rules and evidence, with the declines after Accept", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/evidence")) return ok(EVIDENCE);
      return ok({ review: { ready: true, requestId: 601, ask: ASK, rules: RULES } });
    }));
    renderWithNoShow();
    const accept = await screen.findByRole("button", { name: "Accept & connect" });

    // Everything the Referrer answers before accepting sits above the primary button.
    const vouchGroup = screen.getByRole("group", { name: VOUCH_QUESTION });
    expect(follows(vouchGroup, accept)).toBe(true);
    expect(screen.getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    const ethics = screen.getByRole("checkbox");
    expect(follows(ethics, accept)).toBe(true);
    const noShow = screen.getByTestId("no-show-consequence-referrer");
    expect(noShow.textContent).toBe(NO_SHOW_CONSEQUENCE_REFERRER);
    expect(follows(noShow, accept)).toBe(true);

    // The decision sits directly under the heading/deadline, before summary, rules and evidence.
    const summary = screen.getByRole("region", { name: "Referral request summary" });
    expect(follows(accept, summary)).toBe(true);
    const rules = screen.getByTestId("post-rules-review");
    expect(follows(accept, rules)).toBe(true);
    const evidence = await screen.findByRole("region", { name: "Evidence" });
    expect(follows(accept, evidence)).toBe(true);
    await waitFor(() => expect(screen.getByText("Billing reconciliation service")).toBeTruthy());

    // Both declines stay after Accept and the acceptance sentence keeps every word.
    for (const name of ["Decline - role not a fit", "Decline - can’t support", "Decline - not now"]) {
      expect(follows(accept, screen.getByRole("button", { name }))).toBe(true);
    }
    expect(screen.getByText("Accepting shares names both ways and the job seeker’s resume. Referring comes later, through your company’s own process.")).toBeTruthy();
  });

  it("keeps the vouch and ethics gating and saves the chosen answer on accept", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "approved", vouchBasis: "profile_match", replayed: false });
      return ok({ review: { ready: true, ask: ASK } });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithNoShow();
    const accept = await screen.findByRole("button", { name: "Accept & connect" });
    fireEvent.click(accept);
    expect(fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/decision"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Accept & connect" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    expect(await screen.findByText("Request accepted.")).toBeTruthy();
    expect(screen.getByText("Profile match: I haven’t worked with them")).toBeTruthy();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }));
  });

  it("recovers from a failed decision and keeps the chosen answer for the retry", async () => {
    let decisions = 0;
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/decision")) {
        decisions += 1;
        return { ok: false, status: 409, json: async () => ({ error: "You already accepted this request with a different answer", code: "vouch_conflict" }) };
      }
      return ok({ review: { ready: true, ask: ASK } });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithNoShow();
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You already accepted this request with a different answer");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect((screen.getByRole("radio", { name: "I know their work" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Accept & connect" })).toBeTruthy();
    expect(decisions).toBe(1);
  });

  it("retries the same review link after a verified work-email step-up into the reordered review state", async () => {
    const LINK = "/api/referrer-review-links/tok-1";
    const ACCESS = "/api/company-referrals/access";
    const CODE_REQUIRED = { ok: false, status: 403, json: async () => ({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }) };
    const ACCESS_REQUIRED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true };
    const ACCESS_VERIFIED = { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" };
    let accessCodeRequired = true;
    let linkReads = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === ACCESS) return { ok: true, status: 200, json: async () => (accessCodeRequired ? ACCESS_REQUIRED : ACCESS_VERIFIED) };
      if (url === LINK) {
        linkReads += 1;
        return linkReads === 1 ? CODE_REQUIRED : ok({ review: { ready: true, ask: ASK } });
      }
      if (url.endsWith("/api/referrer/step-up/send")) return ok({ sent: true, challengeId: "c".repeat(43), expiresAt: "2026-11-09T10:10:00.000Z" });
      if (url.endsWith("/api/referrer/step-up/verify")) {
        accessCodeRequired = false;
        return ok({ verified: true, expiresAt: "2026-11-09T22:00:00.000Z" });
      }
      return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><NoShowBanContext.Provider value={true}><EmailReviewAction /></NoShowBanContext.Provider></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    const accept = await screen.findByRole("button", { name: "Accept & connect" });
    expect(linkReads).toBe(2);
    const summary = screen.getByRole("region", { name: "Referral request summary" });
    expect(follows(accept, summary)).toBe(true);
  });
});
