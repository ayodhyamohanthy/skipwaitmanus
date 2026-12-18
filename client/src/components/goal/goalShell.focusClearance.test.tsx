// @vitest-environment jsdom
// Packet SHELL-focus-clearance (#642): a focused field on a phone is never hidden
// behind the sticky bottom bar. The shell marks the bar with data-goal-bottom-bar
// and index.css adds scroll-padding-bottom scoped to html:has([data-goal-bottom-bar]).
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, describe, expect, it } from "vitest";
import { GoalShell } from "./GoalShell";

afterEach(cleanup);

const SHELL_PROPS = {
  active: "queue" as const,
  pageTitle: "Referral queue",
  credits: null,
  account: { initials: "AB" },
  alertsHref: "/alerts",
};

function renderInRouter(ui: ReactElement) {
  const location = memoryLocation({ path: "/queue", record: true });
  render(<Router hook={location.hook} searchHook={location.searchHook}>{ui}</Router>);
  return location;
}

describe("GoalShell focus clearance (#642)", () => {
  it("marks the phone bottom bar with data-goal-bottom-bar", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    const primaryNavs = screen.getAllByRole("navigation", { name: /primary/i });
    expect(primaryNavs.some(nav => nav.hasAttribute("data-goal-bottom-bar"))).toBe(true);
  });

  it("marks nothing when the bottom bar is hidden", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer hideBottomBar><p>content</p></GoalShell>);
    expect(document.querySelector("[data-goal-bottom-bar]")).toBeNull();
  });

  it("scopes a scroll-padding-bottom rule to html:has([data-goal-bottom-bar]) in the phone media query", () => {
    const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");
    const media = css.match(/@media\s*\(width\s*<\s*40\.0625rem\)\s*\{([\s\S]*?)\n\}/);
    expect(media, "a (width < 40.0625rem) media query").toBeTruthy();
    expect(media![1]).toMatch(/html:has\(\[data-goal-bottom-bar\]\)\s*\{[^}]*scroll-padding-bottom:/);
  });
});

// P0-seeker-optin-sticky-header (D-599): on a 390 phone, keyboard focus and scrollIntoView
// stop with the find-me switch under the sticky top bar; mark the bar and its real height
// and add scroll-padding-top scoped to the shell that renders it.
describe("GoalShell top-bar focus clearance (D-599)", () => {
  const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");

  it("marks the sticky top bar, at its normal height, without the balance-error marker", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer credits={{ state: "ready", count: 2 }}><p>content</p></GoalShell>);
    const header = document.querySelector<HTMLElement>("header[data-goal-topbar]");
    expect(header).toBeTruthy();
    expect(header?.hasAttribute("data-goal-topbar-tall")).toBe(false);
  });

  it("marks the taller 88px phone top bar while the credits balance shows an error", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} active="find" referralCountLinked verifiedReferrer credits={{ state: "error", onRetry: () => {} }}><p>content</p></GoalShell>);
    expect(document.querySelector("header[data-goal-topbar][data-goal-topbar-tall]")).toBeTruthy();
  });

  it("scopes scroll-padding-top to the shell's top bar at its 56px height plus the top safe area", () => {
    expect(css).toMatch(/html:has\(\[data-goal-topbar\]\)\s*\{[^}]*scroll-padding-top:\s*calc\(var\(--g-topbar-h\)\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/);
  });

  it("uses the 88px balance-error height for scroll-padding-top on a phone", () => {
    expect(css).toMatch(/@media\s*\(width\s*<\s*40\.0625rem\)\s*\{[\s\S]*?html:has\(\[data-goal-topbar\]\[data-goal-topbar-tall\]\)\s*\{[^}]*scroll-padding-top:\s*calc\(5\.5rem\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)[\s\S]*?\n\}/);
  });

  it("applies scroll-padding-top only through the shell top-bar marker and keeps the bottom-bar rule", () => {
    const declarations = Array.from(css.matchAll(/([^{}]*)\{[^{}]*scroll-padding-top:/g));
    expect(declarations.length).toBeGreaterThanOrEqual(2);
    for (const declaration of declarations) expect(declaration[1]).toMatch(/html:has\(\[data-goal-topbar\]/);
    expect(css).toMatch(/html:has\(\[data-goal-bottom-bar\]\)\s*\{[^}]*scroll-padding-bottom:\s*calc\(3\.5rem\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/);
  });
});
