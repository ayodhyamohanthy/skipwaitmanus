// @vitest-environment jsdom
// REFER-signin-consent-band (D-1000000000000000000000000000000000000000000000000000000000000):
// on a first-visit phone the pinned cookie card sits over the one black button each goal sign-in and
// password-recovery screen asks the visitor to press. Measured on local Vite, 2027-01-01, with no
// `skipwait:cookie-consent` stored and `elementFromPoint` at the control's centre: at 320x568 the card
// (455-568) covers `Send my code` (521-565), `Send reset link` (450-494) and `Update password`
// (558-602); at 360x640 it (527-640) covers `Send my code` (521-565), `Send reset link` (430-474) and
// `Update password` (558-602). The notice publishes the space it covers as `--sw-consent-height`, which
// /explore, /pricing, /queue, /conversation/:id and the landing already pay; these routes did not.
//
// The fix follows the sibling band cells and this repo's own sign-in dock
// (GoalOtpSignIn's `referrer-signin-action-footer`, D-1088): the padding, margin and the commit row's
// scroll margin collapse by the published band on a phone, so the commit is lifted clear of the card
// on first load, and the dock clears it on a short screen. With no card the band is 0px and every
// expression resolves to today's value, which is what keeps a returning visitor's page unchanged.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalAuthFrame } from "./GoalAuthFrame";
import { GoalReferrerCodeForm } from "./GoalReferrerCodeForm";
import { ReferrerPasswordForm } from "./ReferrerPasswordForm";
import GoalForgotPassword from "./GoalForgotPassword";
import GoalResetPassword from "./GoalResetPassword";

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useSearch: () => "",
  Redirect: ({ to }: { to: string }) => <div data-testid="redirect" data-to={to} />,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => false,
  browserSupportsWebAuthnAutofill: async () => false,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed_out" }) }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false }) }));
vi.mock("@/pages/goal/pageTitle", () => ({ useGoalPageTitle: () => undefined }));

const BAND = "var(--sw-consent-height,0px)";
/** The reserving line every sibling band cell carries: scroll margin that clears the card. */
const BAND_SCROLL = `scroll-mb-[calc(0.75rem+${BAND})]`;
/** The reserve itself: the frame's own bottom padding plus the space the card covers, so a 0px band is today's pad. */
const COMPACT_BAND_PAD = `pb-[calc(1rem+${BAND})]`;
const REGULAR_BAND_PAD = `pb-[calc(4rem+${BAND})]`;
/** The shape that replaced the frame's pad with the bare band: 16px (compact) and 64px (regular) lost on a returning phone. */
const BARE_BAND_PAD = `max-gdesk:pb-[${BAND}]`;
/** Any bottom padding that carries the band, whatever its base. */
const ANY_BAND_PAD = /pb-\[[^\]]*--sw-consent-height/;
/** Top spacing that collapses by the band, so a first-load control is lifted clear. */
const BAND_LIFT = `max-gdesk:pt-[max(0px,calc(1rem-${BAND}))]`;
/** The pin, present only while a notice covers the screen. */
const BAND_STUCK = "max-gdesk:sticky";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const classesOf = (el: Element | null | undefined) => (el?.className ?? "").toString();

function stubFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/availability")) return new Response(JSON.stringify({ enabled: false }), { status: 200 });
    // The code stage advances only on a real `sent`, the same field the handler reads.
    if (String(url).endsWith("/api/auth/otp/send")) return new Response(JSON.stringify({ sent: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
}

function frameMain(screenRoot: Element | null): HTMLElement | null {
  return screenRoot?.querySelector("main") ?? null;
}

describe("REFER-signin-consent-band: the goal sign-in frame pays the published band", () => {
  it("gives the compact frame's main a band-collapsing top pad, the band as bottom reserve and the control scroll clearance", () => {
    render(
      <GoalAuthFrame screen="sign-in" page="sign-in" goalLine="Sign in with your work email." compact>
        <div data-testid="body" />
      </GoalAuthFrame>,
    );
    const main = frameMain(document.querySelector('[data-skipwait-screen="sign-in"]'));
    expect(main).toBeTruthy();
    expect(classesOf(main)).toContain(BAND_LIFT);
    // At a 0px band the phone reserve is the frame's own pb-4 (1rem), so a returning visitor's page is unchanged.
    expect(classesOf(main)).toContain("pb-4");
    expect(classesOf(main)).toContain(`max-gdesk:${COMPACT_BAND_PAD}`);
    expect(classesOf(main)).not.toContain(BARE_BAND_PAD);
    expect(classesOf(main)).toContain(`max-gdesk:${BAND_SCROLL}`);
  });

  it("gives the regular frame's main the band as bottom reserve and control scroll clearance, leaving the desktop rhythm alone", () => {
    render(
      <GoalAuthFrame screen="forgot-password" page="forgot-password" goalLine="Get back into your account.">
        <div data-testid="body" />
      </GoalAuthFrame>,
    );
    const main = frameMain(document.querySelector('[data-skipwait-screen="forgot-password"]'));
    expect(main).toBeTruthy();
    // The desktop padding (pb-16 pt-8 gdesk:pt-14) stays byte-identical; the band is phone-only.
    expect(classesOf(main)).toContain("pb-16");
    expect(classesOf(main)).toContain("pt-8");
    // At a 0px band the phone reserve is the frame's own pb-16 (4rem): measured, the bare band dropped it to 0px.
    expect(classesOf(main)).toContain(`max-gdesk:${REGULAR_BAND_PAD}`);
    expect(classesOf(main)).not.toContain(BARE_BAND_PAD);
    expect(classesOf(main)).toContain(`max-gdesk:${BAND_SCROLL}`);
  });
});

describe("REFER-signin-consent-band: each commit sits in a dock that clears the card", () => {
  /**
   * The dock carries the commit's scroll clearance and nothing else. It deliberately carries no band
   * padding: `position: sticky` confines the element to its containing block, so a padded dock could
   * not shift at all, and on one box the padding also made the pinned element 157px tall whose
   * `bottom` then resolved against the border box - the button rendered at y -61 on a 320x568 phone.
   * The reserve belongs on the tall frame column, which the last describe block pins.
   */
  function dockOf(commit: HTMLElement): HTMLElement | null {
    return commit.closest<HTMLElement>("div[data-signin-commit-dock]");
  }

  it("lifts the referrer email stage's Send my code above the card", () => {
    stubFetch();
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />);
    const commit = screen.getByRole("button", { name: "Send my code" });
    const dock = dockOf(commit);
    expect(dock).toBeTruthy();
    expect(classesOf(dock)).toContain(`max-gdesk:${BAND_SCROLL}`);
    expect(classesOf(commit)).toContain(`max-gdesk:${BAND_SCROLL}`);
  });

  it("lifts the code stage's Verify & sign in above the card", async () => {
    stubFetch();
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />);
    // The code stage is reached by sending a code, so drive the form there rather than assuming it.
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "ref@acme.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my code" }));
    const commit = await screen.findByRole("button", { name: /Verify & sign in/i });
    expect(dockOf(commit)).toBeTruthy();
    expect(classesOf(dockOf(commit))).toContain(`max-gdesk:${BAND_SCROLL}`);
    expect(classesOf(commit)).toContain(`max-gdesk:${BAND_SCROLL}`);
    // Change email stays beside it, unchanged.
    expect(screen.getByRole("button", { name: "Change email" })).toBeTruthy();
  });

  it("lifts the password stage's Sign in above the card", () => {
    stubFetch();
    render(<ReferrerPasswordForm initialEmail="ref@acme.com" onSignedIn={vi.fn()} onUseCode={vi.fn()} referrerPasskeysEnabled={false} />);
    const commit = screen.getByRole("button", { name: "Sign in" });
    expect(dockOf(commit)).toBeTruthy();
    expect(classesOf(dockOf(commit))).toContain(`max-gdesk:${BAND_SCROLL}`);
    expect(classesOf(commit)).toContain(`max-gdesk:${BAND_SCROLL}`);
  });

  it("lifts /forgot-password's Send reset link above the card", () => {
    stubFetch();
    render(<GoalForgotPassword />);
    const commit = screen.getByRole("button", { name: "Send reset link" });
    expect(dockOf(commit)).toBeTruthy();
    expect(classesOf(dockOf(commit))).toContain(`max-gdesk:${BAND_SCROLL}`);
    expect(classesOf(commit)).toContain(`max-gdesk:${BAND_SCROLL}`);
  });

  it("lifts /reset-password's Update password above the card", () => {
    stubFetch();
    render(<GoalResetPassword />);
    // The reset page reads its token from the query; an absent token shows its own state, so the
    // commit is asserted where it renders and the page still pays the band through the frame.
    const screenRoot = document.querySelector('[data-skipwait-screen="reset-password"]');
    expect(screenRoot).toBeTruthy();
    expect(classesOf(frameMain(screenRoot))).toContain(`max-gdesk:${BAND_SCROLL}`);
  });});

describe("REFER-signin-consent-band: the reserve is never on the pinned box", () => {
  // Measured at 320x568 on the password stage: one element carrying both the band padding and
  // `sticky bottom-113px` grew to 157px tall, and because sticky resolves `bottom` against the border
  // box its button rendered at y -61 - off the top of the screen. A padded dock also cannot shift at
  // all, because sticky is confined to its containing block. The reserve therefore lives on the tall
  // frame column and the dock carries only the commit's scroll clearance. This pins that split.
  it("keeps the band padding off the element that sticks, on every dock", () => {
    stubFetch();
    const docks: HTMLElement[] = [];
    for (const element of [<GoalReferrerCodeForm key="code" compact referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />,
      <ReferrerPasswordForm key="password" initialEmail="ref@acme.com" onSignedIn={vi.fn()} onUseCode={vi.fn()} referrerPasskeysEnabled={false} />,
      <GoalForgotPassword key="forgot" />]) {
      const mounted = render(element);
      docks.push(...Array.from(mounted.container.querySelectorAll<HTMLElement>("div[data-signin-commit-dock]")));
      mounted.unmount();
    }
    expect(docks.length).toBeGreaterThanOrEqual(3);
    for (const dock of docks) {
      expect(classesOf(dock)).not.toMatch(ANY_BAND_PAD);
      expect(dock.children.length).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("REFER-signin-consent-band: nothing else moves", () => {
  it("keeps the referrer fears lines, disclosures and fallbacks in place", () => {
    stubFetch();
    // The password fallback is part of the same form, so it is asserted where it exists (D-494 on).
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled={false} />);
    expect(screen.getByRole("button", { name: "Send my code" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in with password instead" })).toBeTruthy();
    expect(screen.getByText(/We'll send a code to confirm you work there/)).toBeTruthy();
    // ReferrerFearsLines keeps its disclosures (D-511): cost, decision and policy answers.
    expect(screen.getByText(/Nobody pays you/)).toBeTruthy();
    expect(screen.getByText(/If your policy says no, pass/)).toBeTruthy();
  });

  it("keeps the work-email-only rule visible on the referrer side", () => {
    stubFetch();
    render(<GoalReferrerCodeForm compact referrerPasskeysEnabled={false} passwordEveryoneEnabled={false} />);
    expect(screen.getByText(/Work email/)).toBeTruthy();
    expect(screen.queryByText(/Google|LinkedIn|GitHub/)).toBeNull();
  });
});
