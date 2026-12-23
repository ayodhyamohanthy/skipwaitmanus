// @vitest-environment jsdom
// REFER-conversation-evidence (D-899, D-572): a pending request opened on the conversation page
// shows the same shared VouchEvidence section as the queue detail — pinned work, verified past
// employer domains with the honest note and the AI brief — only while deciding and only while the
// switch is on.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as VouchModule from "@shared/vouchEvidence";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";

function renderPage(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof VouchModule>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});
vi.mock("@/components/goal", async () => ({
  ...await vi.importActual<typeof import("@/components/goal")>("@/components/goal"),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main className="g-scope">{children}</main>,
  useOnlineStatus: () => true,
}));
const { getToken } = vi.hoisted(() => ({ getToken: vi.fn().mockResolvedValue(null) }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 77, getToken, openSignIn: vi.fn() }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/pages/explore/CareersPageLink", () => ({ CareersPageLink: () => null }));

import { VOUCH_AI_BRIEF_NOTE, VOUCH_AI_BRIEF_TITLE, VOUCH_PAST_EMPLOYER_NOTE } from "@shared/vouchEvidence";

const pending: NonNullable<ReferrerConversationProps["request"]> = {
  id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: null,
  targetRoleUrl: null, companyDomain: "example.com", companyName: "Example Works",
  companyInitials: "EW", jobFunction: "Engineering", status: "pending", referrerId: null,
  referrerMessage: null, createdAt: null, attachments: [], attachmentCount: 0,
};
const accepted: NonNullable<ReferrerConversationProps["request"]> = { ...pending, status: "approved", referrerId: 77, candidateName: "Avery Lee" };
const props: ReferrerConversationProps = {
  request: pending, role: "referrer-pending", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/inbox", passed: false, ownName: null,
  messages: [], messageError: "", referenceId: null, canMessage: false, draft: "", setDraft: vi.fn(),
  sending: false, onSend: vi.fn(), onAccept: async () => {}, onPass: async () => {},
  onMarkReferred: async () => {}, onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};

const EVIDENCE = {
  requestId: 601,
  pinnedWork: [{ title: "Billing reconciliation service", kind: "project", source: "GitHub", url: "https://example.test/work/1" }],
  pastEmployers: [{ companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" }],
  aiBrief: { state: "ready", brief: { matched: [{ requirement: "Payments API experience", evidence: "Built a reconciliation service in the last role" }], gaps: ["No Kubernetes evidence"] } },
};

let evidenceCalls = 0;
beforeEach(() => {
  feature.enabled = true;
  evidenceCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/pre-accept-question")) return { ok: true, json: async () => ({ state: "unavailable" }) };
    if (url.includes("/evidence")) { evidenceCalls += 1; return { ok: true, status: 200, json: async () => EVIDENCE }; }
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REFER-conversation-evidence (D-899): the shared evidence section on the deciding conversation page", () => {
  it("shows pinned work, verified past employers and the AI brief on a deciding pending request", async () => {
    renderPage(<ReferrerConversation {...props} />);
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
  });

  it("renders no evidence block for an accepted, passed or colleague-held request", async () => {
    renderPage(<ReferrerConversation {...props} request={accepted} role="referrer-claimed" />);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull());
    expect(evidenceCalls).toBe(0);
    cleanup();

    renderPage(<ReferrerConversation {...props} passed />);
    expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull();
    expect(evidenceCalls).toBe(0);
    cleanup();

    renderPage(<ReferrerConversation {...props} request={{ ...pending, referrerId: 78 }} />);
    expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull();
    expect(evidenceCalls).toBe(0);
  });

  it("renders no evidence block and makes no request while VOUCH_EVIDENCE_ENABLED is off", async () => {
    feature.enabled = false;
    renderPage(<ReferrerConversation {...props} />);
    expect(screen.getByRole("button", { name: "Accept & connect" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull();
    expect(evidenceCalls).toBe(0);
  });
});
