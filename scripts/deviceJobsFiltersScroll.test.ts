// QA-device-filters-scroll-probe (D-260000): the iOS real-device journey failed every run at the jobs-filters
// step with "the page could not scroll after the sheet closed, so the lock was not released" because the probe
// read `window.scrollY` synchronously right after `window.scrollTo(0, 600)` while the app's
// `html { scroll-behavior: smooth }` (client/src/index.css:30) animated the scroll, and the same programmatic
// scroll could not test the open-sheet lock either way (`overflow: hidden` does not block a programmatic scroll).
// ASK-assertion-method (31 Dec 2026, amends D-260000 section 2): the after-close scroll was kept as a failing
// condition then, and it is a reading now. D-260000's own live probe is why: with the sheet open and the lock on, an
// instant `window.scrollTo` moved scrollY to 600, so "did not move" says nothing about the lock, and an unlocked
// page with nothing to scroll does not move either. The release is asserted on the lock's own write: the marker the
// dialog's scroll lock sets on the body (`data-scroll-locked`, react-remove-scroll-bar) and the overflow hidden that
// marker applies. The product's CSS is untouched. These tests read the journey and the stylesheet from source, red
// first.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
const indexCss = readFileSync(path.join(root, "client/src/index.css"), "utf8");

/** The jobs-filters scroll block: the open-sheet lock read, the after-close probe and the problems it raises. */
function jobsFiltersBlock(source: string): string {
  const start = source.indexOf("// The scroll lock, read at the two points");
  const end = source.indexOf("if (problems.length) throw new Error(`jobs filters sheet:", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

/** The while-open lock reading, between its `lockedState` evaluate and the keyboard traversal that follows. */
function openLockBlock(block: string): string {
  const start = block.indexOf("const lockedState = await page.evaluate");
  const end = block.indexOf("// Keyboard traversal", start);
  return start >= 0 && end > start ? block.slice(start, end) : "";
}

const block = jobsFiltersBlock(journeys);
const openBlock = openLockBlock(block);

describe("the device journey's jobs-filters scroll probe (QA-device-filters-scroll-probe)", () => {
  it("reads the open-sheet lock directly instead of scrolling the background", () => {
    expect(block).not.toBe("");
    expect(openBlock).not.toBe("");
    expect(openBlock).not.toContain("window.scrollTo");
    expect(openBlock).not.toContain("window.scrollBy");
    expect(openBlock).not.toContain("afterScrollBy");
    expect(openBlock).toContain("getComputedStyle(document.body).overflow");
    expect(openBlock).toContain("getComputedStyle(document.documentElement).overflow");
    expect(openBlock).toContain("data-scroll-locked");
    expect(openBlock).toContain("lockApplied");
    expect(block).not.toContain("lockedState.after > 0");
    expect(block).not.toContain("jobs-filters.scroll_open_after_attempt");
    expect(block).not.toContain("jobs-filters.scroll_open_after_scroll_by");
    expect(block).toMatch(/if \(!lockedState\.lockApplied\)[\s\S]*?throw new Error\(`the background was not scroll-locked while the sheet was open/);
  });

  it("records the lock applied and lock released readings beside the scroll restore", () => {
    expect(block).toContain('{ name: "jobs-filters.scroll_lock_applied", value: lockedState.lockApplied ? "yes" : "no" }');
    expect(block).toContain('{ name: "jobs-filters.scroll_lock_released", value: closedAfter.lockReleased ? "yes" : "no" }');
    expect(block).toContain('{ name: "jobs-filters.scroll_restored", value: closedAfter.scrollMoved ? "yes" : "no" }');
    expect(block).toContain('{ name: "jobs-filters.scroll_lock_body_overflow", value: lockedState.bodyOverflow }');
    expect(block).toContain('{ name: "jobs-filters.scroll_lock_flag", value: lockedState.locked ?? "none" }');
  });

  it("asserts the open-sheet lock on the marker the dialog writes and the overflow it applies", () => {
    // The marker is written by the dialog's scroll lock (react-remove-scroll-bar sets `data-scroll-locked` on body and
    // injects `body[data-scroll-locked] { overflow: hidden }`), so both halves of this are readings of a real signal and
    // both can fail. The `||` that preceded them read as two signals when they are one mechanism, and let a missing
    // marker pass on the overflow alone.
    expect(openBlock).toContain('document.body.getAttribute("data-scroll-locked")');
    expect(openBlock).not.toContain('documentElement.getAttribute("data-scroll-locked")');
    expect(openBlock).toContain('lockApplied: Boolean(locked) && bodyOverflow === "hidden"');
    expect(openBlock).not.toMatch(/lockApplied:[^\n]*\|\|/);
  });

  it("fails the after-close check on the released lock, and records the scroll instead of asserting it", () => {
    expect(block).toMatch(/const lockReleased = bodyScrollLocked === "none" && body\.overflow !== "hidden";/);
    expect(block).toMatch(/if \(!closedAfter\.lockReleased\) \{/);
    // The scroll is a reading: a programmatic one moves a locked page (D-260000's live probe: scrollY 600 with the
    // lock on) and fails to move an unlocked page with nothing to scroll, so it cannot be a failing condition either way.
    expect(block).not.toMatch(/scrollMoved \|\|/);
    expect(block).not.toContain("the page could not scroll after the sheet closed");
    expect(block).toContain('{ name: "jobs-filters.scroll_restored", value: closedAfter.scrollMoved ? "yes" : "no" }');
  });

  it("has no two-argument window.scrollTo call and every window.scrollTo uses behavior instant", () => {
    expect(block).not.toMatch(/window\.scrollTo\(\s*[^{]/);
    const instantCalls = block.match(/window\.scrollTo\(\{[^}]*behavior: "instant"[^}]*\}\)/g) ?? [];
    const allCalls = block.match(/window\.scrollTo\(/g) ?? [];
    expect(allCalls.length).toBeGreaterThan(0);
    expect(instantCalls.length).toBe(allCalls.length);
  });

  it("leaves the product's smooth scroll and reduced-motion override untouched", () => {
    expect(indexCss).toContain("html { scroll-behavior: smooth;");
    expect(indexCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*scroll-behavior: auto !important/);
  });
});
