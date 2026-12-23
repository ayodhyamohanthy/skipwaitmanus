// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QuietBoundary } from "./QuietBoundary";

const boom = () => { throw new Error("Failed to fetch dynamically imported module: /assets/InstallPrompt-abc.js"); };

describe("QuietBoundary", () => {
  it("renders its children while they work", () => {
    render(<QuietBoundary name="install-and-push-offers"><span>install prompt</span></QuietBoundary>);
    expect(screen.getByText("install prompt")).toBeTruthy();
  });

  it("renders nothing when a child throws, so an optional prompt cannot take the page down", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<QuietBoundary name="install-and-push-offers"><Boom /></QuietBoundary>);
    expect(view.container.innerHTML).toBe("");
    quiet.mockRestore();
  });

  it("keeps the rest of the app mounted around a failing optional prompt", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<div><span>the page</span><QuietBoundary name="install-and-push-offers"><Boom /></QuietBoundary></div>);
    expect(screen.getByText("the page")).toBeTruthy();
    quiet.mockRestore();
  });

  it("loads the four optional components through lazyWithReload, never a bare lazy", () => {
    // BUG-stale-chunk: a bare lazy() here is the regression that made a stale install prompt unmount the tree.
    const main = readFileSync(resolve(process.cwd(), "client/src/main.tsx"), "utf8");
    for (const name of ["InstallPrompt", "InstallBar", "WebPushOffer", "InstalledAppBadge"]) {
      expect(main).toContain(`const ${name} = lazyWithReload(`);
    }
    expect(main).not.toMatch(/const (InstallPrompt|InstallBar|WebPushOffer|InstalledAppBadge) = lazy\(/);
    // SKIPWAIT-WEBAPP-4S: the auto-prompt was the same defect one file over.
    const auth = readFileSync(resolve(process.cwd(), "client/src/_core/auth.tsx"), "utf8");
    expect(auth).toContain("const DeviceAutoPrompt = lazyWithReload(");
    expect(auth).not.toMatch(/const DeviceAutoPrompt = lazy\(/);
  });
});

function Boom(): never {
  boom();
  throw new Error("unreachable");
}
