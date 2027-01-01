// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "77", getToken: async () => null }),
  useUser: () => ({ user: { fullName: "Asha Rao", primaryEmailAddress: { emailAddress: "asha@example.com" } } }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true } }) }));
// Deliberately return cached seeker data even when the hook is disabled: the shell must hide it.
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => ({ state: "ready", count: 3 }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("wouter", () => ({
  useLocation: () => ["/conversation/601"],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const props: ReferrerConversationProps = {
  request: { id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: null, targetRoleUrl: null, companyDomain: "example.com", companyName: "Example Works", companyInitials: "EW", jobFunction: "Engineering", status: "pending", referrerId: null, referrerMessage: null, createdAt: null, attachments: [], attachmentCount: 0 },
  role: "referrer-pending", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/inbox", passed: false, ownName: null,
  messages: [], messageError: "", referenceId: null, canMessage: false,
  draft: "", setDraft: vi.fn(), sending: false, onSend: vi.fn(),
  onAccept: async () => {}, onPass: async () => {}, onMarkReferred: async () => {},
  onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};
afterEach(cleanup);

describe("D-222 referrer conversation allowance", () => {
  it.each(["/inbox", "/queue"])("shows the allowance as plain text on loaded and loading conversations from %s", returnPath => {
    for (const loading of [false, true]) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={client}><ReferrerConversation {...props} returnPath={returnPath} request={loading ? null : props.request} loading={loading} /></QueryClientProvider>);
      const shell = screen.getByTestId("goal-shell");
      // D-222 over D-467: a referrer sees their own count here too, and it is plain text - the plan link is the
      // seeker's purchase affordance, not something to offer someone who came to accept a request.
      const pills = within(shell).getAllByTestId("goal-credits-pill");
      expect(pills.length).toBeGreaterThan(0);
      for (const pill of pills) expect(pill.tagName).not.toBe("A");
      expect(within(shell).queryByRole("link", { name: /Open plan details/ })).toBeNull();
      // One Alerts item per layout (desktop rail, phone bar); jsdom applies no CSS, so both are here.
      expect(within(shell).getAllByRole("link", { name: "Alerts" })[0]).toBeTruthy();
      if (loading) expect(screen.getByRole("status").textContent).toContain("Opening this private thread");
      else expect(screen.getByRole("button", { name: "Accept & connect" })).toBeTruthy();
      cleanup();
    }
  });
});
