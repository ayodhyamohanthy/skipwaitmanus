// @vitest-environment jsdom
// OUTCOME-ui (D-426): the independent private outcome panel is mounted in both
// real conversation pages behind REFERRAL_OUTCOMES_ENABLED, only for an
// accepted request, without adding a second primary commit or disturbing the
// existing milestone controls.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeekerConversation } from "./conversation/SeekerConversation";
import { ReferrerConversation, type ReferrerConversationProps } from "./conversation/ReferrerConversation";
import type { ThreadRequest } from "@/lib/threadApi";
import type * as GoalComponents from "@/components/goal";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true }));
vi.mock("@shared/referralOutcomes", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/referralOutcomes")>();
  return { ...actual, get REFERRAL_OUTCOMES_ENABLED() { return state.enabled; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: "user-1", getToken: async () => "test-token", openSignIn: vi.fn() }),
  useUser: () => ({ user: { fullName: "Ada Byron" } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/goal", async importOriginal => ({
  ...await importOriginal<typeof GoalComponents>(),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main className="g-scope">{children}</main>,
}));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
  useSearch: () => "",
}));
vi.mock("@/pages/explore/CareersPageLink", () => ({ CareersPageLink: () => null }));

const OUTCOME_STATE = { own: null, partner: null, revision: 0, canReport: true };

function fetchStub() {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/company-referrals/601/outcomes") return new Response(JSON.stringify(OUTCOME_STATE), { status: 200, headers: { "content-type": "application/json" } });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

const seekerRequest: ThreadRequest = {
  id: 601, title: "Product Designer", pitch: "I led two redesigns.", candidateName: null,
  targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", companyName: "Acme",
  companyInitials: "A", jobFunction: null, status: "intro_made", referrerId: 77, referrerMessage: null,
  createdAt: "2026-09-01T08:00:00.000Z", attachments: [], attachmentCount: 0, queueStatus: null,
};

const seekerProps = {
  request: seekerRequest, failure: "", loading: false, onReload: vi.fn(), returnPath: "/requests",
  referrerLabel: "Your referrer", referrerName: null, messages: [], messageError: "", referenceId: null,
  canMessage: false, draft: "", setDraft: vi.fn(), sending: false, onSend: vi.fn(),
  onWithdraw: vi.fn().mockResolvedValue(undefined), onProgress: vi.fn().mockResolvedValue(undefined),
  onConfirmReferredEmail: vi.fn().mockResolvedValue(undefined),
};

const referrerRequest: NonNullable<ReferrerConversationProps["request"]> = {
  ...seekerRequest, status: "approved", candidateName: "Avery Lee",
  attachments: [{ id: 9, fileName: "Avery_CV.pdf", url: "/api/documents/9" }], attachmentCount: 1,
};
const referrerProps: ReferrerConversationProps = {
  request: referrerRequest, role: "referrer-claimed", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/queue", passed: false, ownName: "Referrer",
  messages: [], messageError: "", referenceId: null, canMessage: true, draft: "", setDraft: vi.fn(),
  sending: false, onSend: vi.fn(), onAccept: async () => {}, onPass: async () => {},
  onMarkReferred: async () => {}, onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};

function mount(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => { state.enabled = true; state.signedIn = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("outcomes in the real conversation pages", () => {
  it("mounts the seeker outcome panel for an accepted request and keeps the single milestone commit", async () => {
    const fetchMock = fetchStub();
    const { container } = mount(<SeekerConversation {...seekerProps} />);
    expect(await screen.findByRole("button", { name: "Record an outcome" })).toBeTruthy();
    const panel = screen.getByTestId("outcome-panel");
    expect(within(panel).getByRole("heading", { name: "Outcome updates" })).toBeTruthy();
    expect(panel.querySelector("[data-g-primary]")).toBeNull();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Mark Interviewing" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/601/outcomes", expect.objectContaining({ credentials: "include" }));
  });

  it("mounts the referrer outcome panel for an accepted request without adding a commit", async () => {
    fetchStub();
    const { container } = mount(<ReferrerConversation {...referrerProps} />);
    expect(await screen.findByRole("button", { name: "Record an outcome" })).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Mark as referred" })).toBeTruthy();
  });

  it("does not mount or fetch for a pending request", () => {
    const fetchMock = fetchStub();
    mount(<ReferrerConversation {...referrerProps} request={{ ...referrerRequest, status: "pending" }} role="referrer-pending" />);
    expect(screen.queryByTestId("outcome-panel")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders and fetches nothing with the production switch off", () => {
    state.enabled = false;
    const fetchMock = fetchStub();
    mount(<SeekerConversation {...seekerProps} />);
    expect(screen.queryByTestId("outcome-panel")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record an outcome" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
