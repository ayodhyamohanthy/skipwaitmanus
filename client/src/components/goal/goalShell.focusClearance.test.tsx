// @vitest-environment jsdom
// Packet SHELL-focus-clearance (#642): a focused field on a phone is never hidden
// behind the sticky bottom bar. The shell marks the bar with data-goal-bottom-bar
// and index.css adds scroll-padding-bottom scoped to html:has([data-goal-bottom-bar]).
import { act, cleanup, render, screen } from "@testing-library/react";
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

  it("marks the sticky top bar with data-goal-topbar, and its tall state only while the credits balance error shows", () => {
    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
    const header = document.querySelector("[data-goal-topbar]");
    expect(header?.tagName).toBe("HEADER");
    expect(header?.hasAttribute("data-goal-topbar-tall")).toBe(false);
    cleanup();

    renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer={false} active="find" credits={{ state: "error", onRetry: () => {} }}><p>content</p></GoalShell>);
    const tall = document.querySelector("[data-goal-topbar]");
    expect(tall?.tagName).toBe("HEADER");
    expect(tall?.hasAttribute("data-goal-topbar-tall")).toBe(true);
  });

  it("scopes scroll-padding-top to the shell top bar under keyboard focus and uses its height, including the phone balance-error height", () => {
    const css = readFileSync(join(__dirname, "..", "..", "index.css"), "utf8");
    // Base rule: the 56px (3.5rem) top bar plus any safe-area inset, scoped to the shell header and keyboard focus.
    expect(css).toMatch(/html:has\(\[data-goal-topbar\]\):has\(:focus-visible\)\s*\{[^}]*scroll-padding-top:\s*calc\(3\.5rem \+ env\(safe-area-inset-top,\s*0px\)\)/);
    // Phone balance-error state: the 88px (5.5rem) bar plus any safe-area inset.
    const media = css.match(/@media\s*\(width\s*<\s*40\.0625rem\)\s*\{([\s\S]*?)\n\}/);
    expect(media, "a (width < 40.0625rem) media query").toBeTruthy();
    expect(media![1]).toMatch(/html:has\(\[data-goal-topbar-tall\]\):has\(:focus-visible\)\s*\{[^}]*scroll-padding-top:\s*calc\(5\.5rem \+ env\(safe-area-inset-top,\s*0px\)\)/);
    // Bottom-bar clearance (SHELL-focus-clearance) stays exactly as it was.
    expect(media![1]).toMatch(/html:has\(\[data-goal-bottom-bar\]\)\s*\{[^}]*scroll-padding-bottom:\s*calc\(3\.5rem \+ env\(safe-area-inset-bottom,\s*0px\)\)/);
    // Nothing applies scroll-padding-top without the shell top-bar selector and keyboard-focus gate.
    const blocks = Array.from(css.matchAll(/([^{}\n][^{}]*)\{([^{}]*scroll-padding-top:[^{}]*)\}/g));
    expect(blocks.length).toBeGreaterThan(0);
    for (const [, selector] of blocks) expect(selector).toMatch(/html:has\(\[data-goal-topbar(?:-tall)?\]\):has\(:focus-visible\)/);
  });

  it("hides the phone bottom bar while the soft keyboard is open and shows it again when the keyboard closes (issue #5219)", () => {
    const keyboard = stubPhoneKeyboard();
    try {
      renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
      expect(document.querySelector("[data-goal-bottom-bar]")).not.toBeNull();
      act(() => keyboard.open());
      expect(document.querySelector("[data-goal-bottom-bar]")).toBeNull();
      expect(document.querySelector("[data-goal-keyboard-open]")).not.toBeNull();
      act(() => keyboard.close());
      expect(document.querySelector("[data-goal-bottom-bar]")).not.toBeNull();
      expect(document.querySelector("[data-goal-keyboard-open]")).toBeNull();
    } finally {
      keyboard.restore();
    }
  });

  it("keeps the phone bottom bar when the visual viewport is only slightly shorter (browser chrome, not a keyboard)", () => {
    const keyboard = stubPhoneKeyboard();
    try {
      renderInRouter(<GoalShell {...SHELL_PROPS} verifiedReferrer><p>content</p></GoalShell>);
      act(() => keyboard.open(640));
      expect(document.querySelector("[data-goal-bottom-bar]")).not.toBeNull();
      expect(document.querySelector("[data-goal-keyboard-open]")).toBeNull();
    } finally {
      keyboard.restore();
    }
  });
});

type KeyboardStub = { open(height?: number): void; close(): void; restore(): void };

/** A phone viewport whose visual viewport shrinks when the soft keyboard opens (issue #5219). */
function stubPhoneKeyboard(layoutHeight = 692): KeyboardStub {
  const listeners = new Map<string, Set<() => void>>();
  const viewport = {
    height: layoutHeight,
    width: 384,
    offsetTop: 0,
    addEventListener(type: string, listener: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: () => void) { listeners.get(type)?.delete(listener); },
  };
  const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
  const originalClientHeight = Object.getOwnPropertyDescriptor(document.documentElement, "clientHeight");
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: layoutHeight });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: layoutHeight });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, media: "(max-width: 640px)", addEventListener: () => {}, removeEventListener: () => {} }) });
  const setHeight = (height: number) => {
    viewport.height = height;
    for (const listener of Array.from(listeners.get("resize") ?? [])) listener();
  };
  return {
    open: (height = 382) => setHeight(height),
    close: () => setHeight(layoutHeight),
    restore() {
      delete (window as { visualViewport?: unknown }).visualViewport;
      delete (window as { matchMedia?: unknown }).matchMedia;
      if (originalInnerHeight) Object.defineProperty(window, "innerHeight", originalInnerHeight);
      if (originalClientHeight) Object.defineProperty(document.documentElement, "clientHeight", originalClientHeight);
    },
  };
}
