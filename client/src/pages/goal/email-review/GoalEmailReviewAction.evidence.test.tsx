// @vitest-environment jsdom
// REFER-email-review-evidence (D-908, D-572): a pending request opened from the review email
// shows the same shared VouchEvidence section as the queue detail — pinned work, verified past
// employer domains with the honest note and the AI brief — only when the payload carries a
// requestId and only while VOUCH_EVIDENCE_ENABLED is on.
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as VouchModule from "@shared/vouchEvidence";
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
const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof VouchModule>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});

import { VOUCH_AI_BRIEF_NOTE, VOUCH_AI_BRIEF_TITLE, VOUCH_PAST_EMPLOYER_NOTE } from "@shared/vouchEvidence";

const EVIDENCE = {
  requestId: 601,
  pinnedWork: [{ title: "Billing reconciliation service", kind: "project", source: "GitHub", url: "https://example.test/work/1" }],
  pastEmployers: [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }],
  aiBrief: { state: "ready", brief: { matched: [{ requirement: "Payments API experience", evidence: "Built a reconciliation service in the last role" }], gaps: ["No Kubernetes evidence"] } },
};

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
let evidenceCalls = 0;
beforeEach(() => {
  feature.enabled = true;
  evidenceCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/evidence")) { evidenceCalls += 1; return ok(EVIDENCE); }
    return ok({ review: { ready: true, requestId: 601 } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); getToken.mockClear(); });

describe("REFER-email-review-evidence (D-908): the shared evidence section on the review email page", () => {
  it("shows pinned work, verified past employers and the AI brief when the payload carries requestId", async () => {
    render(<EmailReviewAction />);
    expect(await screen.findByText("Billing reconciliation service")).toBeTruthy();
    expect(evidenceCalls).toBe(1);
    expect(screen.getByRole("region", { name: "Evidence" })).toBeTruthy();
    expect(screen.getByText("Work the seeker chose to show with this request, from their own portfolio. It is what they sent — a later edit never rewrites it.")).toBeTruthy();
    expect(screen.getByText(/Acme Corp · acme\.example/)).toBeTruthy();
    expect(screen.getByText(VOUCH_PAST_EMPLOYER_NOTE)).toBeTruthy();
    expect(screen.getByText(VOUCH_AI_BRIEF_TITLE)).toBeTruthy();
    expect(screen.getByText(VOUCH_AI_BRIEF_NOTE)).toBeTruthy();
    expect(screen.getByText("Payments API experience")).toBeTruthy();
    expect(screen.getByText("Built a reconciliation service in the last role")).toBeTruthy();
    expect(screen.getByText("No Kubernetes evidence")).toBeTruthy();
    // D-700000000000 (REFER-email-review-phone-decision): the decision block comes first; the evidence sits below it.
    const accept = screen.getByRole("button", { name: "Accept & connect" });
    const evidence = screen.getByRole("region", { name: "Evidence" });
    expect(accept.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders no evidence block and makes no /evidence request when the payload has no requestId", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull());
    expect(evidenceCalls).toBe(0);
  });

  it("renders no evidence block and makes no request while VOUCH_EVIDENCE_ENABLED is off", async () => {
    feature.enabled = false;
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull();
    expect(evidenceCalls).toBe(0);
  });
});
