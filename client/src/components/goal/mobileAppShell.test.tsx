// @vitest-environment jsdom
// MOBILE-app-shell (D-435 (1)): on phones the goal shell behaves like an app:
// tabs switch in place (no page reload, so loaded lists survive), each tab
// keeps its scroll position, detail screens get a back arrow, and a pull at
// the top re-reads the screen's data. Switch off, nothing changes.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMobileAppShellForTests } from "@shared/mobileApp";
import { GoalShell } from "./GoalShell";
import { resetMobileAppShellMemoryForTests } from "./mobileAppShell";

const PROPS = { active: "find" as const, pageTitle: "Find a referral", credits: null, account: { initials: "AB" }, alertsHref: "/alerts", verifiedReferrer: false };

function renderAt(path: string, ui: ReactElement, client = new QueryClient()) {
  window.history.replaceState(null, "", path);
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const here = () => `${window.location.pathname}${window.location.search}`;
const bottomBar = () => document.querySelector("[data-goal-bottom-bar]") as HTMLElement;
function setScroll(y: number) { Object.defineProperty(window, "scrollY", { value: y, configurable: true }); }
function touch(type: string, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientY: y }] });
  window.dispatchEvent(event);
}

afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); setMobileAppShellForTests(null); resetMobileAppShellMemoryForTests(); setScroll(0); vi.restoreAllMocks(); });

describe("switch off (the rollback)", () => {
  it("no back arrow, no app-shell marker, and tab links are ordinary links", () => {
    setMobileAppShellForTests(false);
    renderAt("/jobs", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(screen.queryByRole("link", { name: "Back" })).toBeNull();
    expect(document.querySelector("[data-mobile-app-shell]")).toBeNull();
    const tab = bottomBar().querySelector('a[href="/requests"]') as HTMLAnchorElement;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    tab.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });
});

describe("switch on", () => {
  it("marks the shell and a tab switches in place without a page load", () => {
    setMobileAppShellForTests(true);
    renderAt("/explore", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(document.querySelector("[data-mobile-app-shell]")).not.toBeNull();
    const tab = bottomBar().querySelector('a[href="/requests"]') as HTMLAnchorElement;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    act(() => { tab.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    expect(here()).toBe("/requests");
  });

  it("a modified click (new tab) is left to the browser", () => {
    setMobileAppShellForTests(true);
    renderAt("/explore", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    const tab = bottomBar().querySelector('a[href="/requests"]') as HTMLAnchorElement;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true });
    tab.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(here()).toBe("/explore");
  });

  it("each tab keeps its scroll position", () => {
    setMobileAppShellForTests(true);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    setScroll(640);
    renderAt("/explore", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    act(() => { (bottomBar().querySelector('a[href="/requests"]') as HTMLAnchorElement).click(); });
    cleanup();
    setScroll(0);
    renderAt("/explore", <GoalShell {...PROPS}><p>page again</p></GoalShell>);
    // Instant, never the page's smooth scroll: a tab switch is a 100+ a day move, so it does not glide (animation rules).
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, left: 0, behavior: "instant" });
  });

  it("a detail screen gets a back arrow to its tab; a tab does not", () => {
    setMobileAppShellForTests(true);
    renderAt("/jobs", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe("/explore");
    cleanup();
    renderAt("/explore", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(screen.queryByRole("link", { name: "Back" })).toBeNull();
  });

  it("a detail screen's phone top bar trades the Give a referral door for the back arrow, so it fits a 320 px phone", () => {
    setMobileAppShellForTests(true);
    const header = () => document.querySelector("header") as HTMLElement;
    renderAt("/jobs", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(header().querySelector('[data-testid="goal-give-referral"]')).toBeNull();
    // The desktop rail keeps its door; desktop is unchanged.
    expect(screen.getAllByTestId("goal-give-referral")).toHaveLength(1);
    cleanup();
    renderAt("/explore", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(header().querySelector('[data-testid="goal-give-referral"]')).not.toBeNull();
  });

  it("a screen that draws its own back link gets no second arrow", () => {
    setMobileAppShellForTests(true);
    renderAt("/explore/stripe", <GoalShell {...PROPS}><p>page</p></GoalShell>);
    expect(screen.queryByRole("link", { name: "Back" })).toBeNull();
  });

  it("the impact page goes back to the queue", () => {
    setMobileAppShellForTests(true);
    renderAt("/referrer/impact", <GoalShell {...PROPS} active="queue" verifiedReferrer><p>page</p></GoalShell>);
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe("/queue");
  });

  it("a pull at the top re-reads the screen's queries and says so", async () => {
    setMobileAppShellForTests(true);
    const client = new QueryClient();
    vi.spyOn(client.getQueryCache(), "findAll").mockReturnValue([{} as never]);
    const refetch = vi.spyOn(client, "refetchQueries").mockResolvedValue(undefined);
    renderAt("/requests", <GoalShell {...PROPS} active="asks"><p>page</p></GoalShell>, client);
    act(() => { touch("touchstart", 0); touch("touchmove", 300); });
    expect(screen.getByRole("status").textContent).toBe("Release to refresh");
    await act(async () => { touch("touchend", 0); await Promise.resolve(); });
    expect(refetch).toHaveBeenCalledWith({ type: "active" });
  });

  it("a screen with no re-readable data ignores the pull", () => {
    setMobileAppShellForTests(true);
    const client = new QueryClient();
    const refetch = vi.spyOn(client, "refetchQueries");
    renderAt("/queue", <GoalShell {...PROPS} active="queue" verifiedReferrer><p>page</p></GoalShell>, client);
    act(() => { touch("touchstart", 0); touch("touchmove", 300); touch("touchend", 0); });
    expect(screen.queryByRole("status")).toBeNull();
    expect(refetch).not.toHaveBeenCalled();
  });

  it("keeps the bottom bar clear of the home indicator in the phone media query", () => {
    const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");
    expect(css).toMatch(/\[data-mobile-app-shell\] \[data-goal-bottom-bar\]\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom/);
    expect(css).toMatch(/::view-transition-(old|new)\(root\)[^{]*\{[^}]*animation-duration:\s*200ms/);
  });
});

describe("bottom bar layout shift (#5412)", () => {
  it("holds the fifth tab slot while the lazy More chunk loads, so the four tabs never narrow", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    vi.resetModules();
    vi.doMock("./GoalMoreMenu", async () => {
      await gate;
      return vi.importActual<typeof import("./GoalMoreMenu")>("./GoalMoreMenu");
    });
    try {
      const { GoalShell: FreshGoalShell } = await import("./GoalShell");
      (await import("@shared/mobileApp")).setMobileAppShellForTests(true);
      renderAt("/explore", <FreshGoalShell {...PROPS}><p>page</p></FreshGoalShell>);
      const bar = bottomBar();
      const links = Array.from(bar.querySelectorAll("a"));
      expect(links).toHaveLength(4);
      for (const link of links) expect(link.className).toContain("flex-1");
      // From first paint the bar already occupies five equal slots: four tabs and the More placeholder.
      expect(bar.children).toHaveLength(5);
      const placeholder = Array.from(bar.children).find(child => child.tagName !== "A");
      if (!placeholder) throw new Error("the pending More tab slot is missing from the bottom bar");
      expect(placeholder.getAttribute("aria-hidden")).toBe("true");
      expect(placeholder.getAttribute("role")).toBeNull();
      expect(placeholder.textContent).toBe("");
      expect(placeholder.querySelector("a, button, input, select, textarea, [tabindex], [role]")).toBeNull();
      expect(placeholder.className).toContain("flex-1");

      await act(async () => { release(); });
      await waitFor(() => expect(within(bar).queryByRole("button", { name: "More" })).not.toBeNull());
      expect(bar.children).toHaveLength(5);
      expect(Array.from(bar.children).filter(child => child.tagName !== "A")).toHaveLength(1);
      expect(bar.querySelector(":scope > [aria-hidden='true']")).toBeNull();
      const settledLinks = Array.from(bar.querySelectorAll("a"));
      expect(settledLinks).toHaveLength(4);
      for (const link of settledLinks) expect(link.className).toContain("flex-1");
    } finally {
      vi.doUnmock("./GoalMoreMenu");
      vi.resetModules();
    }
  });
});
