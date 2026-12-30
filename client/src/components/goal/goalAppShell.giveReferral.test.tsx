// @vitest-environment jsdom
// REFER-goalappshell-give-referral-return (D-1378): the GoalAppShell Refer / Give a referral link
// opens the same door with the same validated return target as the header Sign in, like AppShell
// (D-1340), on every referrer surface; non-referrer pages keep GoalShell's bare /refer default.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalAppShell } from "./GoalAppShell";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { state } = vi.hoisted(() => ({
  state: {
    signedIn: false,
    path: "/queue",
    access: { status: "signed-out" } as ReferrerAccessState,
  },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok", signOut: vi.fn() }),
  useUser: () => ({ user: state.signedIn ? { fullName: "Priya Sharma", primaryEmailAddress: { emailAddress: "priya@gmail.com" } } : null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => [state.path, () => undefined],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => <div data-testid="bell" /> }));

const accessOf = (status: ReferrerAccessState["status"], companyName: string | null = null): ReferrerAccessState => {
  if (status === "error") return { status: "error", error: new Error("x"), retrying: false, retry: () => undefined };
  if (status === "signed-out" || status === "checking") return { status };
  return { status, access: { verified: status !== "unverified", domain: "acme.com", companyName, companyInitials: null, codeRequired: status === "code_required" } } as ReferrerAccessState;
};

function renderShell(props: { active?: "queue" | "find" | "inbox" | "asks"; referrerSurface?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GoalAppShell active={props.active ?? "queue"} pageTitle="Referral queue" referrerSurface={props.referrerSurface}><p>page</p></GoalAppShell>
    </QueryClientProvider>,
  );
}

const giveLinks = () => screen.getAllByTestId("goal-give-referral");
const giveHrefs = () => giveLinks().map(link => link.getAttribute("href"));
const signInHrefs = () => screen.getAllByRole("link", { name: "Sign in" }).map(link => link.getAttribute("href"));

function openAt(path: string) {
  state.path = path.split("?")[0] ?? path;
  window.history.replaceState({}, "", path);
}

beforeEach(() => {
  window.sessionStorage.clear();
  state.signedIn = false;
  state.access = accessOf("signed-out");
  state.path = "/queue";
  window.history.replaceState({}, "", "/");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("GoalAppShell give-referral link keeps the page return target (D-1378)", () => {
  it("signed out on /queue?request=<id>, every give link matches the header Sign in href", () => {
    openAt("/queue?request=7");
    renderShell({ active: "queue" });
    const expected = "/refer?returnTo=%2Fqueue%3Frequest%3D7";
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe(expected);
    const signIns = signInHrefs();
    expect(signIns.length).toBeGreaterThan(0);
    for (const href of signIns) expect(href).toBe(expected);
  });

  it("signed out on /queue, the give links keep the queue (D-1375)", () => {
    openAt("/queue");
    renderShell({ active: "queue" });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer?returnTo=%2Fqueue");
  });

  it("signed out on /post-opportunity, the give links keep the page (D-1375)", () => {
    openAt("/post-opportunity");
    renderShell({ active: "queue" });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer?returnTo=%2Fpost-opportunity");
  });

  it("signed out on the referrer /conversation/:id gate, the give links carry the setup return target", () => {
    openAt("/conversation/12?from=inbox");
    renderShell({ active: "inbox", referrerSurface: true });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer?returnTo=%2Freferrer-setup");
  });

  // REFER-shared-pages-give-referral-return (D-2800000): the real signed-out /conversation/:id gate
  // (ConversationSignInGate) renders GoalAppShell with referrerSurface unset, so onReferrerSurface is false
  // there; the give links must still carry the conversation's own return target like the gate's work-email
  // link (D-716).
  it("signed out on the conversation gate (referrerSurface unset), the give links keep the conversation and from=inbox", () => {
    openAt("/conversation/12?from=inbox");
    renderShell({ active: "inbox" });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer?returnTo=%2Fconversation%2F12%3Ffrom%3Dinbox");
    cleanup();
    openAt("/conversation/12");
    renderShell({ active: "asks" });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer?returnTo=%2Fconversation%2F12");
  });

  it("a non-referrer GoalAppShell surface keeps GoalShell's bare /refer default", () => {
    openAt("/ask");
    renderShell({ active: "find" });
    expect(giveLinks().length).toBeGreaterThan(0);
    for (const href of giveHrefs()) expect(href).toBe("/refer");
  });

  it("a verified referrer keeps today's signed-in Refer link", () => {
    openAt("/queue?request=7");
    state.signedIn = true;
    state.access = accessOf("verified", "Acme");
    renderShell({ active: "queue" });
    expect(screen.queryAllByTestId("goal-give-referral")).toHaveLength(0);
    const refer = screen.getAllByRole("link", { name: "Refer" }).find(link => link.getAttribute("href") === "/referrer-home");
    expect(refer).toBeTruthy();
  });
});
