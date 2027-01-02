// @vitest-environment jsdom
// W0 (D-048 phase 3): the app frame renders inside GoalShell - one navigation
// (Find, My referrals, Inbox, + Referral queue for a verified referrer), the person's
// allowance on every signed-in surface (D-222 over D-467), the account menu carried over unchanged.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { AppShell } from "./AppShell";
import { signInRedirectTarget } from "@/lib/signInRedirect";

const { state } = vi.hoisted(() => ({
  state: {
    path: "/requests",
    signedIn: true,
    loaded: true,
    referrer: "unverified" as "unverified" | "verified" | "code_required" | "checking",
    credits: { state: "ready", count: 9 } as { state: "ready"; count: number } | { state: "error"; onRetry: () => void } | { state: "loading" } | null,
  },
}));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: state.loaded, isSignedIn: state.loaded && state.signedIn, getToken: async () => "tok" }),
  useUser: () => ({ user: state.signedIn ? { fullName: "Ada Lovelace", firstName: "Ada", primaryEmailAddress: { emailAddress: "ada@example.com" } } : null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: state.referrer, access: { verified: state.referrer === "verified" || state.referrer === "code_required" } }),
}));
// AppShell no longer queries inline (F-credits): the one balance query is the
// hook; the mock honours its enabled contract (disabled -> null, no fetch).
vi.mock("@/hooks/useCreditBalance", () => ({
  useCreditBalance: (enabled: boolean) => (enabled ? state.credits : null),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div data-testid="account-menu">account menu</div> }));
vi.mock("wouter", () => ({
  useLocation: () => [state.path],
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

describe("AppShell on GoalShell (W0)", () => {
  afterEach(() => { cleanup(); state.path = "/requests"; state.signedIn = true; state.referrer = "unverified"; state.credits = { state: "ready", count: 9 }; window.history.replaceState(null, "", "/"); });

  it("renders the 240px labeled desktop sidebar for a seeker: Find, Ask, Refer, My referrals, Inbox - no Queue", () => {
    render(<AppShell><p>page</p></AppShell>);
    const rail = screen.getAllByRole("navigation", { name: "Primary" })[0];
    for (const [name, href] of [["Find", "/explore"], ["Ask", "/ask"], ["My referrals", "/requests"], ["Inbox", "/inbox"]]) {
      expect(within(rail).getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
    expect(within(rail).getByRole("link", { name: "Refer" }).getAttribute("href")).toBe("/refer");
    expect(within(rail).queryByRole("link", { name: /Queue/ })).toBeNull();
    // A non-referrer gets the quiet Refer / Give a referral door (D-070, D-477, D-948).
    expect(screen.getAllByTestId("goal-give-referral")[0].getAttribute("href")).toBe("/refer");
    // D-477: the 240px desktop sidebar hosts wordmark + Beta badge at the top-left (no clipping).
    expect(within(rail).getAllByTestId("beta-badge").length).toBe(1);
    expect(within(screen.getByRole("banner")).queryByTestId("beta-badge")).toBeNull();
  });

  it("keeps Queue, the seeker count and no Give a referral for verified and code-required sessions on My referrals", () => {
    for (const referrer of ["verified", "code_required"] as const) {
      state.path = "/requests"; state.referrer = referrer;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const rail = screen.getAllByRole("navigation", { name: "Primary" })[0];
      expect(within(rail).getByRole("link", { name: "Queue" }).getAttribute("href")).toBe("/queue");
      expect(screen.queryByTestId("goal-give-referral")).toBeNull();
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills[0].textContent).toBe("9 referrals left");
      expect(pills.every(pill => pill.tagName === "A")).toBe(true);
      unmount();
    }
  });

  it("marks the current route active with aria-current", () => {
    render(<AppShell><p>page</p></AppShell>);
    const rail = screen.getAllByRole("navigation", { name: "Primary" })[0];
    expect(within(rail).getByRole("link", { name: "My referrals" }).getAttribute("aria-current")).toBe("page");
    expect(within(rail).getByRole("link", { name: "Find" }).getAttribute("aria-current")).toBeNull();
  });

  it("shows the live referrals-left count on seeker pages and never 0 on a failed load", () => {
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toContain("9 referrals left");
    cleanup();
    state.credits = { state: "error", onRetry: vi.fn() };
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByText("Balance didn't load").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\b0 referrals?\b/)).toBeNull();
    expect(screen.queryByText(/0 credits/)).toBeNull();
  });

  it.each(["/referrer-home", "/queue", "/referrer/impact", "/drives/new", "/verified-history"])("shows the allowance as plain text on %s for every verification state", path => {
    for (const referrer of ["verified", "code_required", "checking", "unverified"] as const) {
      state.path = path; state.referrer = referrer;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      // D-222 over D-467: the count follows the person onto a referrer surface, as plain text.
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills.length, `${path} ${referrer}`).toBeGreaterThan(0);
      for (const pill of pills) expect(pill.tagName, `${path} ${referrer}`).not.toBe("A");
      // One Alerts item per layout: the desktop rail and the phone bar. jsdom applies no CSS, so both
      // layouts are in the DOM and the first one is the rail.
      expect(screen.getAllByRole("link", { name: "Alerts" })[0]).toBeTruthy();
      unmount();
    }
  });

  it("shows the count as plain text on referrer surfaces (D-222)", () => {
    state.path = "/queue"; state.referrer = "verified";
    render(<AppShell><p>page</p></AppShell>);
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills.length).toBeGreaterThan(0);
    for (const pill of pills) expect(pill.tagName).not.toBe("A");
    expect(screen.queryByRole("link", { name: /Open plan details/ })).toBeNull();
  });

  it("shows the count as plain text on referrer setup routes and keeps it a link on a seeker route (D-222)", () => {
    for (const route of ["/referrer-home", "/referrer-setup", "/verify", "/post-opportunity", "/drives/new", "/verified-history"]) {
      state.path = route;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills.length, route).toBeGreaterThan(0);
      for (const pill of pills) expect(pill.tagName, route).not.toBe("A");
      unmount();
    }
    // And on a seeker route the same number is the plan link, not plain text.
    state.path = "/requests";
    render(<AppShell><p>page</p></AppShell>);
    const seekerPills = screen.getAllByTestId("goal-credits-pill");
    expect(seekerPills.length).toBeGreaterThan(0);
    for (const pill of seekerPills) expect(pill.tagName).toBe("A");
  });

  // AUTH-session-read-transient-503 (#7693): while auth has not answered (first load, or a session check the API
  // could not complete and is retrying) the shell offers no Sign in, the same rule GoalAppShell carries; a signed-in
  // person whose check failed is not told they are signed out.
  it("offers no Sign in control until auth has answered", () => {
    state.loaded = false;
    try {
      window.history.replaceState(null, "", "/requests");
      render(<AppShell><p>page</p></AppShell>);
      expect(screen.queryAllByRole("link", { name: "Sign in" })).toEqual([]);
      expect(screen.queryAllByTestId("account-menu")).toEqual([]);
    } finally {
      state.loaded = true;
    }
  });

  // BUG-8243: while auth had not answered AppShell still passed the placeholder initials "·", and GoalShell draws
  // initials as a handlerless <button aria-label="Account menu"> when there is no menu. Live QA's account-menu
  // click landed on that dead control whenever the session read was slow, so Sign out never became visible in
  // 15 s (seeker /plans @320, run 53266558209). No account control may exist until auth has answered; the real
  // AccountMenu takes the slot once it has, the rule GoalAppShell carries.
  it("renders no inert Account menu button while auth has not answered", () => {
    state.loaded = false;
    state.path = "/plans";
    try {
      window.history.replaceState(null, "", "/plans");
      render(<AppShell><p>page</p></AppShell>);
      expect(screen.queryAllByRole("button", { name: "Account menu" })).toEqual([]);
      expect(screen.queryAllByTestId("goal-avatar")).toEqual([]);
    } finally {
      state.loaded = true;
      window.history.replaceState(null, "", "/");
    }
  });

  it("carries the account menu unchanged for a signed-in user and offers Sign in when signed out", async () => {
    render(<AppShell><p>page</p></AppShell>);
    // PERF-phone-budget-2500-next: the menu chunk mounts a moment after first paint so it does not take
    // bandwidth from the route graph; the avatar slot fills in as soon as that deferred mount runs.
    await waitFor(() => expect(screen.getAllByTestId("account-menu").length).toBeGreaterThan(0), { timeout: 4000 });
    cleanup();
    state.signedIn = false;
    window.history.replaceState(null, "", "/requests");
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toBe("/sign-in?returnTo=%2Frequests");
  });

  it("signed out, referrer routes link Sign in to the employer-policy door and keep the page, while seeker routes keep /sign-in (D-030, D-508 (5), D-721, D-1375)", () => {
    state.signedIn = false;
    const kept = new Set(["/queue", "/referrer-home", "/referrer/impact", "/referrer/find-candidates", "/post-opportunity", "/drives/new", "/verified-history"]);
    for (const route of ["/queue", "/referrer-home", "/referrer-setup", "/referrer/impact", "/referrer/find-candidates", "/verify", "/post-opportunity", "/drives/new", "/verified-history"]) {
      state.path = route;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const expected = `/refer?${new URLSearchParams({ returnTo: kept.has(route) ? route : "/referrer-setup" })}`;
      const links = screen.getAllByRole("link", { name: "Sign in" });
      expect(links.length, route).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href"), route).toBe(expected);
      const giveReferral = screen.getAllByTestId("goal-give-referral");
      expect(giveReferral.length, route).toBeGreaterThan(0);
      for (const link of giveReferral) expect(link.getAttribute("href"), route).toBe(expected);
      unmount();
    }
    state.path = "/requests";
    window.history.replaceState(null, "", "/requests");
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toBe("/sign-in?returnTo=%2Frequests");
  });

  // REFER-request-verify-return (D-1281): /referrer renders inside AppShell (client/src/App.tsx:346-349). A signed-out
  // visitor who opens the referral-request email link on /referrer?request=123 and taps the header Sign in used to
  // lose the request at the door (returnTo=/referrer-setup). The header Sign in now carries the safe request returnTo.
  it("signed out on /referrer?request=<id>, the header Sign in keeps the waiting request through the door", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer?request=123");
    try {
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const links = screen.getAllByRole("link", { name: "Sign in" });
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer%3Frequest%3D123");
      unmount();
      window.history.replaceState({}, "", "/referrer");
      render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  // REFER-coverage-invite-header-return (D-1340): a colleague's coverage invite link keeps its company
  // and invite code through the header Sign in and the shell's Refer / Give a referral link.
  it("signed out on a coverage invite link, the header Sign in and the refer links keep the invite through the door", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer?company=acme.com&source=coverage&invite=abc_123");
    try {
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const expected = "/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc_123";
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe(expected);
      const giveReferral = screen.getAllByTestId("goal-give-referral");
      expect(giveReferral.length).toBeGreaterThan(0);
      for (const link of giveReferral) expect(link.getAttribute("href")).toBe(expected);
      unmount();
      window.history.replaceState({}, "", "/referrer");
      render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
      for (const link of screen.getAllByTestId("goal-give-referral")) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  // REFER-colleague-invite-header-return (D-2201): the colleague invite link carries only a company
  // (/referrer?company=acme.com, no invite code) and keeps it through the header Sign in and the
  // shell's Refer / Give a referral link.
  it("signed out on a colleague invite link, the header Sign in and the refer links keep the company through the door", () => {
    state.signedIn = false;
    state.path = "/referrer";
    window.history.replaceState({}, "", "/referrer?company=acme.com");
    try {
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const expected = "/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com";
      const signIn = screen.getAllByRole("link", { name: "Sign in" });
      expect(signIn.length).toBeGreaterThan(0);
      for (const link of signIn) expect(link.getAttribute("href")).toBe(expected);
      const giveReferral = screen.getAllByTestId("goal-give-referral");
      expect(giveReferral.length).toBeGreaterThan(0);
      for (const link of giveReferral) expect(link.getAttribute("href")).toBe(expected);
      unmount();
      window.history.replaceState({}, "", "/referrer");
      render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
      for (const link of screen.getAllByTestId("goal-give-referral")) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  // REFER-invite-mode-shell-entry (D-1391): /invite?mode=invite is the referrer-network "Invite someone
  // inside." panel, so the shell around it is a referrer surface there (header Sign in and the give links
  // open the work-email door with the invite page as the return target; the seeker claim offer is off);
  // /invite with no query stays the shared seeker demand panel.
  it("signed out on /invite?mode=invite, the header Sign in and give links open the door with the page kept", () => {
    state.signedIn = false;
    state.path = "/invite";
    window.history.replaceState({}, "", "/invite?mode=invite");
    try {
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const expected = "/refer?returnTo=%2Finvite%3Fmode%3Dinvite";
      const signIn = screen.getAllByRole("link", { name: "Sign in" });
      expect(signIn.length).toBeGreaterThan(0);
      for (const link of signIn) expect(link.getAttribute("href")).toBe(expected);
      const giveReferral = screen.getAllByTestId("goal-give-referral");
      expect(giveReferral.length).toBeGreaterThan(0);
      for (const link of giveReferral) expect(link.getAttribute("href")).toBe(expected);
      expect(screen.queryByRole("link", { name: /Claim offer/i })).toBeNull();
      expect(document.querySelector('a[href^="/plans?offer=early-bird"]')).toBeNull();
      unmount();
      window.history.replaceState({}, "", "/invite");
      render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe("/sign-in?returnTo=%2Finvite");
      for (const link of screen.getAllByTestId("goal-give-referral")) expect(link.getAttribute("href")).toBe("/refer");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  // REFER-verify-invite-header-return (D-1362): a personal invite link (/verify?invite=<code>) and a
  // GoalVerifyGate link keep their valid query through the header Sign in.
  it("signed out on /verify?invite=<code>, the header Sign in keeps the invite through the door", () => {
    state.signedIn = false;
    state.path = "/verify";
    window.history.replaceState({}, "", "/verify?invite=r7-abcd1234");
    try {
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const links = screen.getAllByRole("link", { name: "Sign in" });
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Fverify%3Finvite%3Dr7-abcd1234");
      unmount();
      window.history.replaceState({}, "", "/verify");
      render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("signed out on /verify?company=<domain>&returnTo=<request>, the header Sign in keeps both", () => {
    state.signedIn = false;
    state.path = "/verify";
    window.history.replaceState({}, "", "/verify?company=acme.com&returnTo=%2Freferrer%3Frequest%3D901");
    try {
      render(<AppShell><p>page</p></AppShell>);
      const links = screen.getAllByRole("link", { name: "Sign in" });
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Fverify%3Fcompany%3Dacme.com%26returnTo%3D%252Freferrer%253Frequest%253D901");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("signed out, renders Sign in as one interactive element - no button nested in the link and no link nested in a button", () => {
    state.signedIn = false;
    for (const route of ["/referrer", "/referrer-home", "/referrer-setup", "/referrer/impact", "/verify", "/settings"]) {
      state.path = route;
      const { container, unmount } = render(<AppShell><p>page</p></AppShell>);
      // The production bug: <Link><GoalButton>Sign in</GoalButton></Link> renders a
      // <button> inside an <a href> - invalid HTML and two Tab stops for one action.
      expect(container.querySelectorAll("a[href] button"), route).toHaveLength(0);
      expect(container.querySelectorAll("button a[href]"), route).toHaveLength(0);
      const signInLinks = screen.getAllByRole("link", { name: "Sign in" });
      expect(signInLinks.length, route).toBeGreaterThan(0);
      for (const link of signInLinks) {
        expect(link.querySelector("button, a"), route).toBeNull();
        expect(link.querySelectorAll("[tabindex], input, select, textarea"), route).toHaveLength(0);
        expect(link.getAttribute("data-testid"), route).toBe("goal-button");
        expect(link.tabIndex, route).toBe(0);
      }
      // One focusable control per layout: no separate Sign in button remains.
      expect(screen.queryAllByRole("button", { name: "Sign in" }), route).toHaveLength(0);
      unmount();
    }
  });

  it("pins the phone bottom bar sticky in view, and drops bar plus track on an opened request", () => {
    state.path = "/explore"; state.referrer = "unverified"; state.signedIn = true;
    const { container } = render(<AppShell><p>page</p></AppShell>);
    const bars = screen.getAllByRole("navigation", { name: "Primary" });
    expect(bars.some(bar => bar.className.includes("sticky") && bar.className.includes("bottom-0"))).toBe(true);
    // The desktop rail stays in view too, so the account/More group is reachable
    // without scrolling to the end of a long directory.
    const rail = bars[0];
    expect(rail.className).toContain("gdesk:sticky");
    expect(rail.className).toContain("gdesk:h-screen");
    // The sticky bar spans rows 2..-1; main must claim phone row 2 explicitly or
    // auto-placement drops it into an implicit fourth row below a blank screen.
    expect(container.querySelector("main")?.className).toContain("max-gdesk:row-start-2");
    cleanup();
    for (const hidden of ["/conversation/req-1", "/thread/req-1", "/messages"]) {
      state.path = hidden;
      const { container, unmount } = render(<AppShell><p>page</p></AppShell>);
      // Only the desktop rail remains (its gdesk:sticky is desktop-only); the
      // phone bar and its third track are gone.
      const navs = screen.getAllByRole("navigation", { name: "Primary" });
      expect(navs.some(bar => bar.className.includes("max-gdesk:sticky"))).toBe(false);
      expect(container.querySelector('[data-testid="goal-shell"]')?.className ?? "").not.toContain("_56px]");
      unmount();
    }
  });

  // DAILY-RETURN-alerts-centre (23 Dec 2026) supersedes the old pin here: Alerts is a nav tab for everyone,
  // so a signed-out person sees it and lands on the sign-in door. What must never come back is a second
  // Alerts control in the top bar next to the tab: on a phone that was two bells, one above the other.
  it("keeps exactly one Alerts control per layout, signed in or out", () => {
    state.path = "/requests"; state.signedIn = true;
    const signedIn = render(<AppShell><p>page</p></AppShell>);
    const signedInAlerts = screen.getAllByRole("link", { name: "Alerts" });
    // One per layout (desktop rail, phone bar); jsdom applies no CSS, so both layouts are in the DOM.
    expect(signedInAlerts.length).toBe(2);
    expect(signedInAlerts.every(link => link.getAttribute("href") === "/alerts")).toBe(true);
    expect(screen.getByRole("banner").querySelector('a[aria-label="Alerts"]')).toBeNull();
    for (const nav of screen.getAllByRole("navigation")) {
      expect(nav.querySelectorAll('a[href="/alerts"]').length).toBeLessThanOrEqual(1);
    }
    signedIn.unmount();
    state.signedIn = false;
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByRole("link", { name: "Alerts" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("banner").querySelector('a[aria-label="Alerts"]')).toBeNull();
  });

  it("sets only the count numeral in mono, the referral unit in sans", () => {
    state.path = "/requests"; state.signedIn = true;
    state.credits = { state: "ready", count: 9 };
    render(<AppShell><p>page</p></AppShell>);
    const pills = screen.getAllByTestId("goal-credits-pill");
    for (const pill of pills) {
      expect(pill.className).toContain("g-hit");
      // Only the numeral is mono; the unit stays sans (comp: button.credits).
      expect(pill.querySelector(".g-num")?.textContent).toBe("9");
    }
    expect(pills.map(pill => pill.textContent)).toEqual(expect.arrayContaining(["9 referrals left", "9 referrals"]));
    // The phone pill keeps its unit: never a bare number (D-344).
    expect(pills.map(pill => pill.textContent)).not.toContain("9");
  });
});

// SHELL-appshell-signin-return: the signed-out header Sign in keeps the page the person is on, the same
// rule GoalAppShell already carries (signInRedirectTarget, D-1281).
describe("SHELL-appshell-signin-return: the signed-out Sign in keeps the current page", () => {
  afterEach(() => { cleanup(); state.path = "/requests"; state.signedIn = true; state.referrer = "unverified"; state.credits = { state: "ready", count: 9 }; window.history.replaceState(null, "", "/"); });

  it.each(["/alerts", "/plans?offer=early-bird", "/help"])("a signed-out seeker on %s gets an encoded same-origin returnTo", route => {
    state.signedIn = false;
    state.path = route.split("?")[0] ?? route;
    window.history.replaceState(null, "", route);
    render(<AppShell><p>page</p></AppShell>);
    const href = screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href");
    expect(href).toBe(`/sign-in?${new URLSearchParams({ returnTo: route }).toString()}`);
  });

  it.each(["/", "/pricing"])("keeps the bare /sign-in on %s", route => {
    state.signedIn = false;
    state.path = route;
    window.history.replaceState(null, "", route);
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toBe("/sign-in");
  });

  it("keeps the employer-policy door on referrer routes", () => {
    state.signedIn = false;
    for (const route of ["/queue", "/referrer-home", "/verify"]) {
      state.path = route;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByRole("link", { name: "Sign in" })) expect(link.getAttribute("href")?.startsWith("/refer?returnTo="), route).toBe(true);
      unmount();
    }
  });

  it("reduces an unsafe location to the bare /sign-in", () => {
    expect(signInRedirectTarget({ pathname: "//evil.example/steal", search: "?next=//evil.example", hash: "", origin: window.location.origin })).toBe("/sign-in");
  });
});

// REFER-shared-pages-give-referral-return (D-2800000): signed out on the shared /inbox and /conversation/<n>
// pages, the shell's Refer / Give a referral link opens the door with the page's own return target, matching
// the inline work-email link; seeker routes keep the bare /refer (D-1340).
describe("REFER-shared-pages-give-referral-return: the give-referral link on shared pages keeps the page", () => {
  afterEach(() => { cleanup(); state.path = "/requests"; state.signedIn = true; state.referrer = "unverified"; state.credits = { state: "ready", count: 9 }; window.history.replaceState(null, "", "/"); });

  it.each([
    ["/inbox", "/inbox", "/refer?returnTo=%2Finbox"],
    ["/conversation/12", "/conversation/12", "/refer?returnTo=%2Fconversation%2F12"],
    ["/conversation/12?from=inbox", "/conversation/12", "/refer?returnTo=%2Fconversation%2F12%3Ffrom%3Dinbox"],
    ["/conversation/12?from=other&x=1", "/conversation/12", "/refer?returnTo=%2Fconversation%2F12"],
  ])("signed out on %s, the goal-give-referral links open the door with the page kept", (route, path, expected) => {
    state.signedIn = false;
    state.path = path;
    window.history.replaceState({}, "", route);
    render(<AppShell><p>page</p></AppShell>);
    const giveReferral = screen.getAllByTestId("goal-give-referral");
    expect(giveReferral.length).toBeGreaterThan(0);
    for (const link of giveReferral) expect(link.getAttribute("href")).toBe(expected);
  });

  it("keeps the header Sign in on /inbox on the seeker sign-in (D-1322) and leaves /requests and seeker routes on bare /refer", () => {
    state.signedIn = false;
    state.path = "/inbox";
    window.history.replaceState({}, "", "/inbox");
    const { unmount } = render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByRole("link", { name: "Sign in" })[0].getAttribute("href")).toBe("/sign-in?returnTo=%2Finbox");
    unmount();
    for (const route of ["/requests", "/explore"]) {
      state.path = route;
      window.history.replaceState({}, "", route);
      const rendered = render(<AppShell><p>page</p></AppShell>);
      for (const link of screen.getAllByTestId("goal-give-referral")) expect(link.getAttribute("href"), route).toBe("/refer");
      rendered.unmount();
    }
  });

  it("leaves the referrer surfaces' give-referral return unchanged (D-1340/D-1378)", () => {
    state.signedIn = false;
    for (const [route, path, expected] of [
      ["/queue?request=7", "/queue", "/refer?returnTo=%2Fqueue%3Frequest%3D7"],
      ["/referrer?request=901", "/referrer", "/refer?returnTo=%2Freferrer%3Frequest%3D901"],
    ] as const) {
      state.path = path;
      window.history.replaceState({}, "", route);
      const rendered = render(<AppShell><p>page</p></AppShell>);
      const giveReferral = screen.getAllByTestId("goal-give-referral");
      expect(giveReferral.length).toBeGreaterThan(0);
      for (const link of giveReferral) expect(link.getAttribute("href"), route).toBe(expected);
      rendered.unmount();
    }
  });
});

// D-222 over D-467: the allowance is the person's, not the surface's, so it shows on every
// signed-in route and keeps truthful ready/loading/error states wherever it appears. What a
// referrer must never see is the purchase affordance, and that is what these tests pin.
describe("D-222: the person's allowance follows the person", () => {
  const REFERRER_ROUTES = ["/queue", "/referrer", "/referrer/impact", "/referrer-home", "/referrer-setup", "/verify", "/post-opportunity", "/drives/new", "/verified-history"];
  afterEach(() => { cleanup(); state.path = "/requests"; state.signedIn = true; state.referrer = "unverified"; state.credits = { state: "ready", count: 9 }; });
  it("on every referrer route the allowance shows as plain text and its purchase affordance is absent", () => {
    state.referrer = "verified"; state.signedIn = true; state.credits = { state: "ready", count: 9 };
    for (const route of REFERRER_ROUTES) {
      state.path = route;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      // Presence per route is proved by the three tests around this one, which between them cover
      // every route in REFERRER_ROUTES. This sweep owns the affordance invariants, and it applies them
      // to whatever the route renders rather than re-proving presence a fourth time.
      const pills = screen.queryAllByTestId("goal-credits-pill");
      for (const pill of pills) expect(pill.tagName, route).not.toBe("A");
      expect(screen.queryByRole("link", { name: /Open plan details/ }), route).toBeNull();
      // The count text is not always one text node, so read it off the pills themselves.
      expect(
        pills.some(pill => `${pill.getAttribute("aria-label") ?? ""} ${pill.textContent ?? ""}`.includes("9 referrals left")),
        route,
      ).toBe(true);
      expect(screen.queryByRole("button", { name: "Retry" }), route).toBeNull();
      expect(screen.getByRole("banner").textContent, route).not.toMatch(/plans|pricing|premium|upgrade|buy/i);
      expect(screen.getAllByRole("link", { name: "Alerts" })[0].getAttribute("href"), route).toBe("/alerts");
      unmount();
    }
  });
  it("a pending verification shows the same allowance on a referrer route", () => {
    for (const referrer of ["checking", "unverified"] as const) {
      state.referrer = referrer; state.path = "/verify";
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills.length, referrer).toBeGreaterThan(0);
      for (const pill of pills) expect(pill.tagName, referrer).not.toBe("A");
      unmount();
    }
  });
  it("the phone form keeps its unit and accessible text for a two-role seeker", () => {
    state.referrer = "verified"; state.path = "/requests";
    render(<AppShell><p>page</p></AppShell>);
    const plain = screen.getAllByTestId("goal-credits-pill");
    // Desktop and phone pills: both read the full words to assistive tech.
    expect(plain.map(pill => pill.textContent)).toEqual(["9 referrals left", "9 referrals"]);
    const compactVisible = plain[1].querySelector("[aria-hidden='true']");
    expect(compactVisible).toBeNull();
    expect(plain[1].getAttribute("aria-label")).toBe("9 referrals left. Open plan details");
    cleanup();
    state.referrer = "unverified"; state.path = "/requests";
    render(<AppShell><p>page</p></AppShell>);
    const linked = screen.getAllByTestId("goal-credits-pill");
    for (const pill of linked) expect(pill.getAttribute("aria-label")).toBe("9 referrals left. Open plan details");
  });

  it("says 1 referral left in the singular on seeker surfaces", () => {
    state.credits = { state: "ready", count: 1 };
    for (const path of ["/requests", "/explore"]) {
      state.path = path; state.referrer = "verified";
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      expect(screen.getAllByTestId("goal-credits-pill")[0].textContent).toBe("1 referral left");
      unmount();
    }
  });

  it("shows an honest 0 referrals left on seeker routes for either role, never a bare numeral", () => {
    state.credits = { state: "ready", count: 0 };
    for (const path of ["/requests", "/explore"]) {
      state.path = path; state.referrer = "verified";
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills[0].textContent, path).toBe("0 referrals left");
      for (const pill of pills) expect(pill.textContent, path).not.toBe("0");
      unmount();
    }
  });

  it("shows Balance didn't load with Retry on a seeker route, never a false zero", () => {
    const onRetry = vi.fn();
    state.credits = { state: "error", onRetry };
    state.path = "/requests"; state.referrer = "verified";
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.getAllByText("Balance didn't load").length).toBeGreaterThan(0);
    screen.getAllByRole("button", { name: "Retry" })[0].click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/\b0 referrals?\b/)).toBeNull();
  });

  it("shows loading as a busy placeholder with no numeral on seeker routes for either role", () => {
    state.credits = { state: "loading" };
    for (const path of ["/requests", "/explore"]) {
      state.path = path; state.referrer = "verified";
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      const pills = screen.getAllByTestId("goal-credits-pill");
      for (const pill of pills) {
        expect(pill.getAttribute("aria-busy"), path).toBe("true");
        expect(pill.textContent, path).not.toMatch(/\d/);
      }
      unmount();
    }
  });

  it("renders no count signed out, on a seeker or a referrer route", () => {
    state.signedIn = false;
    for (const path of ["/requests", "/queue", "/verify"]) {
      state.path = path;
      const { unmount } = render(<AppShell><p>page</p></AppShell>);
      expect(screen.queryByTestId("goal-credits-pill"), path).toBeNull();
      unmount();
    }
  });

  it("keeps the count's header pinned at the top while the page scrolls", () => {
    state.credits = { state: "error", onRetry: vi.fn() };
    render(<AppShell><p>page</p></AppShell>);
    const header = screen.getByRole("banner");
    for (const token of ["sticky", "top-0", "self-start", "max-gdesk:h-[88px]"]) expect(header.className).toContain(token);
  });

  it("never says credit and carries no icon or money glyph, in any state, on either route kind", () => {
    const states = [{ state: "ready", count: 9 }, { state: "ready", count: 0 }, { state: "loading" }, { state: "error", onRetry: vi.fn() }] as const;
    for (const credits of states) {
      for (const path of ["/requests", "/queue"]) {
        state.credits = credits; state.path = path; state.referrer = path === "/queue" ? "verified" : "unverified";
        const { unmount } = render(<AppShell><p>page</p></AppShell>);
        const pills = screen.queryAllByTestId("goal-credits-pill");
        // D-222: the count is on both route kinds now; what must never appear is a credit word,
        // an icon or a currency glyph.
        expect(pills, `${credits.state} ${path}`).toHaveLength(2);
        for (const pill of pills) {
          expect(`${pill.textContent} ${pill.getAttribute("aria-label") ?? ""}`, `${credits.state} ${path}`).not.toMatch(/credit/i);
          expect(pill.querySelector("svg"), `${credits.state} ${path}`).toBeNull();
          expect(pill.textContent ?? "", `${credits.state} ${path}`).not.toMatch(/[$₹€£¥]/);
        }
        unmount();
      }
    }
  });
});
