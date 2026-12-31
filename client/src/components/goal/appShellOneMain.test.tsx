// @vitest-environment jsdom
// A11Y-appshell-one-main: every AppShell-wrapped route renders inside GoalShell, whose
// <main id="main-content"> is the skip-link target and the page's only main landmark.
// Each page's own data-skipwait-screen container must therefore be a non-landmark
// container that keeps its attributes (same fix A11Y-public-one-main made for the
// support pages; supportGoal.test.tsx).
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalShell } from "@/components/goal/GoalShell";

const { authState } = vi.hoisted(() => ({
  authState: {
    isLoaded: true,
    isSignedIn: false,
    userId: null as string | null,
    getToken: vi.fn().mockResolvedValue("test-token"),
    openSignIn: vi.fn(),
    signOut: vi.fn(),
  },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => ({ user: null }),
  // Mirrors client/src/_core/auth.tsx: an element child is adopted (never nested inside another button).
  SignInButton: ({ children }: { children?: React.ReactNode }) =>
    React.isValidElement(children)
      ? React.cloneElement(children as React.ReactElement<{ onClick?: () => void }>, { onClick: () => authState.openSignIn() })
      : <button type="button" data-testid="sign-in-button" onClick={() => authState.openSignIn()}>{children}</button>,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "unverified", access: { verified: false, domain: "", companyName: null, companyInitials: null } }),
}));
vi.mock("@/hooks/useReferrerContinuity", () => ({
  useReferrerContinuityState: () => ({ status: "off" }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/", vi.fn()],
  useSearch: () => "",
  useRoute: () => [false, {}],
  Redirect: () => null,
}));

import GoalVerify from "@/pages/goal/verify/GoalVerify";
import GoalReferrer from "@/pages/goal/referrer/GoalReferrer";
import GoalReferrerHome from "@/pages/goal/referrer-home/GoalReferrerHome";
import GoalReferrerSetup from "@/pages/goal/referrer-home/GoalReferrerSetup";
import GoalReferrerImpact from "@/pages/goal/referrer/GoalReferrerImpact";
import { FindCandidates } from "@/pages/goal/referrer/FindCandidates";
import GoalInbox from "@/pages/goal/inbox/GoalInbox";
import { GoalInboxChunkLoading } from "@/pages/goal/inbox/GoalInboxChunkLoading";
import GoalVerifiedHistory from "@/pages/goal/verified-history/GoalVerifiedHistory";
import GoalSettings from "@/pages/goal/settings/GoalSettings";
import GoalProfile from "@/pages/goal/profile/GoalProfile";
import GoalWork from "@/pages/goal/profile/GoalWork";
import GoalOnboarding from "@/pages/goal/onboarding/GoalOnboarding";
import GoalAlerts from "@/pages/goal/alerts/GoalAlerts";
import GoalInvite from "@/pages/goal/invite/GoalInvite";
import MyRequests from "@/pages/MyRequests";
import GoalBilling from "@/pages/goal/plans/GoalBilling";
import GoalLanded from "@/pages/goal/seeker-small/GoalLanded";
import GoalRadar from "@/pages/goal/radar/GoalRadar";
import GoalSuggestCompany from "@/pages/goal/seeker-small/GoalSuggestCompany";
import GoalReferralProof from "@/pages/goal/referral-proof/GoalReferralProof";
import { AssistantLayout } from "@/pages/goal/assistants/AssistantLayout";
import GoalWarmPaths from "@/pages/goal/warm-paths/GoalWarmPaths";

const shellProps = { active: "find" as const, pageTitle: "Test", credits: null, account: { initials: "AB" }, alertsHref: "/alerts" };
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function inShell(page: React.ReactNode) {
  return render(
    <QueryClientProvider client={client()}>
      <GoalShell {...shellProps} verifiedReferrer={false}>{page}</GoalShell>
    </QueryClientProvider>,
  );
}

type PageCase = {
  route: string;
  render: () => ReturnType<typeof render>;
  screen: string;
  goalPage?: string;
  testId?: string;
  /** GoalInboxChunkLoading is a skeleton with no heading. */
  heading?: boolean;
};

const PAGES: PageCase[] = [
  { route: "/verify", render: () => inShell(<GoalVerify />), screen: "verify-signed-out", goalPage: "verify" },
  { route: "/referrer", render: () => inShell(<GoalReferrer />), screen: "referrer-sign-in" },
  { route: "/referrer-home", render: () => inShell(<GoalReferrerHome />), screen: "referrer-home-sign-in", goalPage: "referrer-home" },
  { route: "/referrer-setup", render: () => inShell(<GoalReferrerSetup />), screen: "referrer-setup-sign-in", goalPage: "referrer-setup" },
  { route: "/referrer/impact", render: () => inShell(<GoalReferrerImpact />), screen: "referrer-impact-sign-in" },
  { route: "/referrer/find-candidates", render: () => inShell(<FindCandidates />), screen: "find-candidates" },
  { route: "/inbox", render: () => inShell(<GoalInbox />), screen: "inbox-sign-in" },
  { route: "/inbox (chunk loading)", render: () => inShell(<GoalInboxChunkLoading />), screen: "inbox", heading: false },
  { route: "/verified-history", render: () => inShell(<GoalVerifiedHistory />), screen: "verified-history", goalPage: "verified-history" },
  { route: "/settings", render: () => inShell(<GoalSettings />), screen: "settings", goalPage: "settings" },
  { route: "/profile", render: () => inShell(<GoalProfile />), screen: "profile-sign-in", goalPage: "profile" },
  { route: "/work", render: () => inShell(<GoalWork />), screen: "work-sign-in", goalPage: "work" },
  { route: "/onboarding", render: () => inShell(<GoalOnboarding />), screen: "onboarding", testId: "goal-onboarding" },
  { route: "/alerts", render: () => inShell(<GoalAlerts />), screen: "alerts-sign-in", testId: "goal-alerts" },
  { route: "/invite", render: () => inShell(<GoalInvite />), screen: "invite-sign-in" },
  // MyRequests renders its own GoalAppShell (which renders GoalShell), so it is mounted bare.
  { route: "/requests", render: () => render(<QueryClientProvider client={client()}><MyRequests /></QueryClientProvider>), screen: "my-requests-sign-in" },
  { route: "/billing", render: () => inShell(<GoalBilling />), screen: "billing", goalPage: "plans" },
  { route: "/landed", render: () => inShell(<GoalLanded />), screen: "landed-sign-in", testId: "goal-landed" },
  { route: "/radar", render: () => inShell(<GoalRadar />), screen: "radar", goalPage: "radar" },
  { route: "/suggest-company", render: () => inShell(<GoalSuggestCompany />), screen: "suggest-company-sign-in", testId: "goal-suggest-company" },
  { route: "/referral-proof", render: () => inShell(<GoalReferralProof />), screen: "referral-proof", goalPage: "referral-proof" },
  { route: "/assistants", render: () => inShell(<AssistantLayout title="Assistants" description="Connect an assistant."><p>Body</p></AssistantLayout>), screen: "assistants" },
  { route: "/warm-paths", render: () => inShell(<GoalWarmPaths />), screen: "warm-paths", testId: "goal-warm-paths" },
];

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = false;
  authState.userId = null;
  authState.openSignIn.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("one main landmark on the 23 AppShell routes (A11Y-appshell-one-main)", () => {
  it.each(PAGES)("$route renders one main holding its h1 and keeps its page container attributes", async page => {
    const { container } = page.render();
    const own = await vi.waitFor(() => {
      const node = container.querySelector(`[data-skipwait-screen="${page.screen}"]`);
      expect(node).toBeTruthy();
      return node as HTMLElement;
    });

    const mains = Array.from(container.querySelectorAll("main"));
    expect(mains).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(mains[0].id).toBe("main-content");

    expect(own.tagName).not.toBe("MAIN");
    expect(own.getAttribute("data-skipwait-screen")).toBe(page.screen);
    if (page.goalPage) expect(own.getAttribute("data-goal-page")).toBe(page.goalPage);
    if (page.testId) expect(own.getAttribute("data-testid")).toBe(page.testId);

    if (page.heading !== false) {
      const h1 = container.querySelector("h1");
      expect(h1).toBeTruthy();
      expect(mains[0].contains(h1)).toBe(true);
      expect(own.contains(h1)).toBe(true);
    }
  });
});
