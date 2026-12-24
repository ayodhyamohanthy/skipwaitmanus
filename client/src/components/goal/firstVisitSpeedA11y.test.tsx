// @vitest-environment jsdom
// FIRSTVISIT-speed-a11y (§2.28): main landmarks and the narrow-desktop drawer breakpoint.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoalDrawer } from "./GoalDrawer";
import { GoalShell } from "./GoalShell";
import { GoalStaticFrame } from "./GoalStaticFrame";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("main landmarks and narrow-desktop drawer", () => {
  const shellProps = { active: "find" as const, pageTitle: "Find a referral", credits: null, account: { initials: "AB" }, alertsHref: "/alerts" };

  it("gives both goal frames a focusable main-content skip-link target", () => {
    render(<GoalShell {...shellProps} verifiedReferrer={false}><p>content</p></GoalShell>);
    const main = screen.getByRole("main");
    expect(main.id).toBe("main-content");
    expect(main.getAttribute("tabindex")).toBe("-1");
    cleanup();
    render(<GoalStaticFrame><h1>Terms</h1></GoalStaticFrame>);
    expect(screen.getByRole("main").id).toBe("main-content");
    expect(screen.getByRole("main").getAttribute("tabindex")).toBe("-1");
  });

  it("docks the drawer column only from 1024px and keeps the shell column out of 680px layouts", () => {
    render(<GoalShell {...shellProps} verifiedReferrer={false} drawer={<p>drawer body</p>}><p>content</p></GoalShell>);
    const shell = screen.getByTestId("goal-shell").className;
    expect(shell).toContain("min-[1024px]:grid-cols-[240px_minmax(0,1fr)_var(--g-drawer-w)]");
    expect(shell).not.toContain("gdesk:grid-cols-[240px_minmax(0,1fr)_var(--g-drawer-w)]");
    const wrapper = screen.getByText("drawer body").parentElement;
    expect(wrapper?.className).toContain("max-[1023px]:hidden");
  });

  function stubMatchMedia(width: number) {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("1024px") ? width >= 1024 : query.includes("641px") ? width >= 641 : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));
  }

  it.each([
    [680, "rounded-t-[12px]"],
    [1024, "w-[480px]"],
  ] as const)("at %ipx the drawer uses its %s layout", (width, expectedClass) => {
    stubMatchMedia(width);
    render(<GoalDrawer open onOpenChange={() => {}} title="Request a referral" closeLabel="Close" footer={<p>footer</p>}><p>body</p></GoalDrawer>);
    expect(screen.getByTestId("goal-drawer").className).toContain(expectedClass);
  });
});
