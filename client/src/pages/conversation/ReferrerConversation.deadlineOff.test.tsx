// @vitest-environment jsdom
// D-038-reconcile R-2, ported by D-048-K-kit from the deleted kit
// ThreadDecisionPanels test to the released goal referrer conversation: while
// REFERRED_DEADLINE_ENABLED is false the referrer is offered no part B control
// (no deadline line, no extension, no step-back) even when a stale response
// still carries the deadline fields; the base "Mark as referred" action stays.
// The seeker half ("cannot confirm receipt") lives in SeekerConversation.goal.test.tsx.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReferralConversation from "../ReferralConversation";

const { authState, userState, meState } = vi.hoisted(() => ({
  authState: { isSignedIn: true, getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: { fullName: "Rahul K." as string | null } },
  meState: { data: { id: 9 } as { id: number } | undefined },
}));

vi.mock("@/_core/auth", () => ({ useAuth: () => authState, useUser: () => userState, SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock("@/lib/trpc", () => ({ trpc: { profile: { mine: { useQuery: () => ({ data: undefined }) } }, auth: { me: { useQuery: () => meState } } } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/conversation/601", vi.fn()],
  useRoute: () => [true, { requestId: "601" }],
}));
// Pin the off state: these cases prove what the off state offers, and stay
// honest on the day the lander flips the real constant (D-038-reconcile R-2).
vi.mock("@shared/referral", async () => {
  const actual = await vi.importActual<typeof import("@shared/referral")>("@shared/referral");
  return { ...actual, REFERRED_DEADLINE_ENABLED: false };
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ok = (json: unknown) => ({ ok: true, json: async () => json });
const fail = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });
const accepted = {
  id: 601, title: "Product Designer", targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com",
  candidateName: "Asha R.", candidateMessage: "I have led two end-to-end redesigns.", status: "approved", referrerId: 9,
  attachments: [], referredDueAt: "2026-11-01T12:00:00.000Z", extensionUsed: false,
};

describe("part B controls while the switch is off (D-038-reconcile R-2)", () => {
  it("the referrer sees Mark as referred but no deadline, extension or step-back", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/mine")) return ok({ requests: [] });
      if (url.endsWith("/preview")) return fail(404, "claimed");
      return ok({ request: accepted, messages: [] });
    }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferralConversation /></QueryClientProvider>);

    expect(await screen.findByText("Submit through your company.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Mark as referred/ })).toBeTruthy();
    expect(screen.queryByText(/Referred by/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Need 3 more days" })).toBeNull();
    expect(screen.queryByRole("button", { name: /can.t refer this/ })).toBeNull();
  });
});
