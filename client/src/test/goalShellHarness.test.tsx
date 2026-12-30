// @vitest-environment jsdom
// The harness proves itself here: a surface renders inside the real
// GoalAppShell with the network impossible (D-048 phase 3, F-harness row).
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  goalHarnessFetch,
  goalHarnessNetwork,
  renderGoalSurface,
  resetGoalHarness,
} from "./goalShellHarness";

beforeEach(() => resetGoalHarness());
afterEach(() => cleanup());

describe("goal shell harness", () => {
  it("renders a surface inside GoalAppShell and fetch is never called", async () => {
    await renderGoalSurface(<p>Surface body</p>, { signedIn: true });
    expect(goalHarnessFetch).not.toHaveBeenCalled();
    const shell = screen.getByTestId("goal-shell");
    expect(within(shell).getByText("Surface body")).toBeTruthy();
  });

  it("shows the persona's remaining-referral count to a seeker", async () => {
    await renderGoalSurface(<p>Body</p>, { signedIn: true, credits: 7 });
    expect(goalHarnessFetch).not.toHaveBeenCalled();
    // The pill renders once in the rail and once in the bar; both carry the count,
    // as referrals left, never credits (D-344).
    for (const pill of screen.getAllByTestId("goal-credits-pill")) {
      expect(pill.getAttribute("aria-label")).toContain("7 referrals left");
      expect(pill.getAttribute("aria-label")).not.toMatch(/credit/i);
    }
  });

  it("shows a verified referrer reviewing the queue their own count, as plain text (D-222)", async () => {
    await renderGoalSurface(<p>Body</p>, { signedIn: true, referrer: "verified", credits: 7, active: "queue", path: "/queue" });
    expect(goalHarnessFetch).not.toHaveBeenCalled();
    const pills = screen.getAllByTestId("goal-credits-pill");
    expect(pills).toHaveLength(2);
    for (const pill of pills) {
      // Only the bar pill carries the aria-label; the rail pill renders the count as visible text.
      expect(`${pill.getAttribute("aria-label") ?? ""} ${pill.textContent ?? ""}`).toContain("7 referrals left");
      expect(pill.tagName).not.toBe("A");
    }
  });

  it.each(["/referrer-home", "/referrer/impact", "/queue"])("keeps the allowance in every state on %s, as plain text", async path => {
    for (const credits of [5, "loading", "error"] as const) {
      await renderGoalSurface(<p>Review requests</p>, { signedIn: true, referrer: "verified", credits, path, active: path === "/queue" ? "queue" : "find" });
      const pills = screen.getAllByTestId("goal-credits-pill");
      expect(pills, `${path} ${credits}`).toHaveLength(2);
      for (const pill of pills) {
        expect(pill.tagName, `${path} ${credits}`).not.toBe("A");
        expect(pill.textContent, `${path} ${credits}`).not.toMatch(/credit/i);
      }
      if (credits === 5) {
        // A ready balance adds nothing to the header; only the loading and error states take the
        // taller phone bar, which D-222 accepts because a person is owed an honest state.
        expect(screen.getByRole("banner").className).not.toContain("88px");
      }
      if (credits === "error") expect(pills[0].textContent).toContain("Retry");
      expect(goalHarnessFetch).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it.each([5, "loading", "error"] as const)("keeps a two-role person's %s allowance on their seeker requests", async credits => {
    await renderGoalSurface(<p>My requests</p>, { signedIn: true, referrer: "verified", credits, active: "asks", path: "/requests" });
    expect(screen.getAllByTestId("goal-credits-pill")).toHaveLength(2);
    expect(goalHarnessFetch).not.toHaveBeenCalled();
  });

  it("surfaces a balance error that says so and never shows 0", async () => {
    await renderGoalSurface(<p>Body</p>, { signedIn: true, credits: "error" });
    for (const pill of screen.getAllByTestId("goal-credits-pill")) {
      expect(pill.textContent).toContain("Retry");
      expect(pill.textContent).not.toMatch(/0/);
    }
  });

  it("makes the network impossible by default and records registered answers", async () => {
    await expect(goalHarnessFetch("/api/anything")).rejects.toThrow("unexpected network call");
    goalHarnessNetwork(url => (url.includes("/api/rows") ? { rows: [] } : { __status: 404, error: "no" }));
    const ok = await goalHarnessFetch("/api/rows");
    expect(await ok.json()).toEqual({ rows: [] });
    const missing = await goalHarnessFetch("/api/missing");
    expect(missing.ok).toBe(false);
    expect(goalHarnessFetch).toHaveBeenCalledTimes(3);
  });
});
