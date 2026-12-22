// @vitest-environment jsdom
// OUTCOME-capture-wire (D-985): the one-tap "any news?" prompt is mounted in both conversations
// once the request is accepted/referred, and not before acceptance.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeekerConversation } from "./SeekerConversation";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";
import type { ThreadRequest } from "@/lib/threadApi";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 77, getToken: async () => "test-token", openSignIn: vi.fn() }),
  useUser: () => ({ user: { fullName: "Ada Byron", primaryEmailAddress: { emailAddress: "ada@example.com" }, emailAddresses: [] } }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true } }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => ({ state: "ready", count: 3 }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
}));

const base: ThreadRequest = {
  id: 601, title: "Product Designer", pitch: "I have led two end-to-end redesigns.", candidateName: null,
  targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", companyName: "Acme",
  companyInitials: "A", jobFunction: null, status: "pending", referrerId: null, referrerMessage: null,
  createdAt: "2026-09-01T08:00:00.000Z", attachments: [], attachmentCount: 0, queueStatus: null,
};

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/outcomes")) return json({ own: null, partner: null, revision: 0, canReport: true });
  return json({ summary: { totalAvailable: 4 } });
});

beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderSeeker(request: ThreadRequest) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><SeekerConversation
    request={request} failure="" loading={false} onReload={vi.fn()} returnPath="/requests" referrerLabel="Your referrer" referrerName={null}
    messages={[]} messageError="" referenceId={null} canMessage={false} draft="" setDraft={vi.fn()} sending={false} onSend={vi.fn()}
    onWithdraw={vi.fn().mockResolvedValue(undefined)} onProgress={vi.fn().mockResolvedValue(undefined)} onConfirmReferredEmail={vi.fn().mockResolvedValue(undefined)}
  /></QueryClientProvider>);
}

function renderReferrer(request: ThreadRequest) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const props: ReferrerConversationProps = {
    request, role: "referrer-claimed", viewerId: 77, failure: "", loading: false, onReload: vi.fn(), returnPath: "/inbox", passed: false, ownName: null,
    messages: [], messageError: "", referenceId: null, canMessage: true, draft: "", setDraft: vi.fn(), sending: false, onSend: vi.fn(),
    onAccept: async () => {}, onPass: async () => {}, onMarkReferred: async () => {}, onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
  };
  return render(<QueryClientProvider client={client}><ReferrerConversation {...props} /></QueryClientProvider>);
}

describe("outcome capture prompt mount (D-985)", () => {
  it("shows the seeker prompt once the request is accepted and not while pending", async () => {
    const { unmount } = renderSeeker(base);
    await screen.findByTestId("goal-status");
    expect(screen.queryByRole("heading", { name: /Any news on your referral/ })).toBeNull();
    unmount();
    renderSeeker({ ...base, status: "intro_made", referrerId: 77 });
    expect(await screen.findByRole("heading", { name: "Any news on your referral at Acme?" })).toBeTruthy();
  });

  it("shows the referrer prompt once the request is accepted and not while pending", async () => {
    const { unmount } = renderReferrer(base);
    expect(screen.queryByRole("heading", { name: /Any news on the person you referred/ })).toBeNull();
    unmount();
    renderReferrer({ ...base, status: "intro_made", referrerId: 77 });
    expect(await screen.findByRole("heading", { name: "Any news on the person you referred at Acme?" })).toBeTruthy();
  });
});
