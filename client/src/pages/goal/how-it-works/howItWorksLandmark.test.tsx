// @vitest-environment jsdom
// A11Y-public-one-main: /how-it-works is a standalone public page (no shell), so the
// page itself must render the single main landmark that the skip link targets
// (#main-content), holding the page h1. Before the fix it rendered no <main>, so
// "Skip to main content" was the first Tab stop and did nothing (WCAG 2.4.1).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalHowItWorks from "./GoalHowItWorks";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/how-it-works main landmark (A11Y-public-one-main)", () => {
  it("renders exactly one main landmark, holding the page h1, as the skip-link target", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    const { container } = render(<GoalHowItWorks />);
    const h1 = await screen.findByRole("heading", { level: 1 });
    const mains = Array.from(container.querySelectorAll("main"));
    expect(mains).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    const main = mains[0];
    expect(main.id).toBe("main-content");
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(main.contains(h1)).toBe(true);
  });

  it("offers Explore, Jobs, Pricing, Plans and Sign in from the header (D-973)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    render(<GoalHowItWorks />);
    await screen.findByRole("heading", { level: 1 });
    for (const name of ["Explore", "Jobs", "Pricing", "Plans", "Sign in"]) {
      expect(screen.getAllByRole("link", { name }).length, name).toBeGreaterThan(0);
    }
  });
});
