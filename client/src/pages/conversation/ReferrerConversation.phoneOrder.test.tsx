// @vitest-environment jsdom
// REFER-conversation-phone-decision (D-2000000000000000000000000000000000, D-414): on the deciding
// /conversation/:id the pending opener row (Accept & connect, Pass privately) sits directly under the
// heading, deadline and status, above PostRulesReview and VouchEvidence, so on a phone the controls that
// start the decision are in the first screen while the rules, evidence and pre-accept question stay below.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 77, getToken: async () => null, openSignIn: vi.fn() }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/pages/explore/CareersPageLink", () => ({ CareersPageLink: () => null }));

const rules = [
  { kind: "check" as const, text: "Meet every must-have in the job post" },
  { kind: "ask" as const, text: "Tell me in one line why this role" },
];
const answers = [
  { kind: "check" as const, met: true as const },
  { kind: "ask" as const, answer: "I have shipped two payments platforms." },
];
const pending: NonNullable<ReferrerConversationProps["request"]> = {
  id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: null,
  targetRoleUrl: null, companyDomain: "example.com", companyName: "Example Works",
  companyInitials: "EW", jobFunction: "Engineering", status: "pending", referrerId: null,
  referrerMessage: null, createdAt: null, attachments: [], attachmentCount: 0,
};
const rulesRequest: NonNullable<ReferrerConversationProps["request"]> = { ...pending, rules, ruleAnswers: answers, rulesStillMatch: true };
const props: ReferrerConversationProps = {
  request: rulesRequest, role: "referrer-pending", viewerId: 77, failure: "", loading: false,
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

function stubPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 640px)", media: query, addEventListener() {}, removeEventListener() {},
  }));
}

const precedes = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  feature.enabled = true;
  stubPhone(true);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/pre-accept-question")) return { ok: true, json: async () => ({ state: "unavailable" }) };
    if (url.includes("/evidence")) return { ok: true, status: 200, json: async () => EVIDENCE };
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REFER-conversation-phone-decision: the deciding conversation opens with the decision row under the heading", () => {
  it("puts Accept & connect and Pass privately before PostRulesReview and the Evidence region", async () => {
    renderPage(<ReferrerConversation {...props} />);
    const accept = screen.getByRole("button", { name: /Accept & connect/ });
    const pass = screen.getByRole("button", { name: /Pass privately/ });
    expect(accept.parentElement).toBe(pass.parentElement);
    const row = accept.parentElement as HTMLElement;
    expect(within(row).getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
    expect(within(row).getByRole("button", { name: /Pass privately/ })).toBeTruthy();

    const rulesBlock = screen.getByTestId("post-rules-review");
    expect(within(rulesBlock).getByText("2 rules before asking")).toBeTruthy();
    await screen.findByText("Billing reconciliation service");
    const evidence = screen.getByRole("region", { name: "Evidence" });

    expect(precedes(accept, rulesBlock)).toBe(true);
    expect(precedes(accept, evidence)).toBe(true);
    expect(precedes(pass, rulesBlock)).toBe(true);
    expect(precedes(pass, evidence)).toBe(true);
  });

  it("keeps the heading, deadline and status above the decision row", async () => {
    const deadline = new Date(Date.now() + 30 * 3_600_000).toISOString();
    renderPage(<ReferrerConversation {...props} request={{ ...rulesRequest, referrerId: 77, decisionDueAt: deadline }} />);
    const heading = screen.getByRole("heading", { name: "Would you refer this person?" });
    const due = screen.getByTestId("conversation-decision-due");
    const accept = screen.getByRole("button", { name: /Accept & connect/ });
    expect(precedes(heading, due)).toBe(true);
    expect(precedes(due, accept)).toBe(true);
    expect(within(due).getByText("Decide within 30 hours")).toBeTruthy();
    await screen.findByText("Billing reconciliation service");
  });

  it("keeps the accept step's vouch and official-process gating unchanged", async () => {
    renderPage(<ReferrerConversation {...props} />);
    const accept = screen.getByRole("button", { name: /Accept & connect/ });
    fireEvent.click(accept);
    expect(accept.getAttribute("aria-expanded")).toBe("true");
    const step = screen.getByRole("group", { name: "Accept this request" });
    expect(step.id).toBe("conversation-accept-step");
    const submit = within(step).getByRole("button", { name: /^Accept$/ });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(step).getByRole("radio", { name: "I know their work" }));
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(step).getByRole("checkbox", { name: /official process/i }));
    expect(submit.getAttribute("aria-disabled")).toBeNull();
  });

  it("still opens the pass sheet with its pass reasons on a phone", async () => {
    renderPage(<ReferrerConversation {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    expect(await screen.findByTestId("post-rules-decline")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole("radio")).toHaveLength(7));
    expect(screen.getByRole("button", { name: /^Pass$/ }).getAttribute("aria-disabled")).toBe("true");
  });
});
