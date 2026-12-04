// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalLandingV9 from "./GoalLandingV9";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.resetModules(); });

describe("GoalLandingV9", () => {
  it("mounts the cookie consent banner when no choice is stored", () => {
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<GoalLandingV9 />);
    expect(screen.getByRole("dialog", { name: /cookie choices/i })).toBeTruthy();
  });

  it("loads the band photo lazily with its size reserved, so phones and deep-linked pages never download it up front (BUG-2077)", () => {
    render(<GoalLandingV9 />);
    const banner = screen.getByTestId("goal-v9-banner");
    expect(banner.getAttribute("loading")).toBe("lazy");
    expect(banner.getAttribute("decoding")).toBe("async");
    expect([banner.getAttribute("width"), banner.getAttribute("height")]).toEqual(["1600", "1067"]);
  });

  it("renders the kicker, both new fair rules and the new employee lead (D-323)", () => {
    render(<GoalLandingV9 />);
    expect(screen.getByText("Verified referral matching")).toBeTruthy();
    expect(screen.getByText(/Nobody can buy a referral/)).toBeTruthy();
    expect(screen.getByText(/The employer's process, every time/)).toBeTruthy();
    expect(screen.getByText(/Review requests when it feels right, and refer only people you believe in, through your company's own referral process/)).toBeTruthy();
  });

  it.each(["", "false", "true"])("explains current referral allowances regardless of the retired level switch (%s)", async flag => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", flag);
    vi.resetModules();
    // Reload after the stub: the regression is the old module-time flag selection.
    const { default: Landing } = await import("./GoalLandingV9");
    const { container } = render(<Landing />);
    const step = container.querySelector("#how li:nth-child(2)")?.textContent ?? "";
    const rules = container.querySelector("#rules")?.textContent ?? "";
    expect(step).toMatch(/cost before you send/i);
    expect(step).toMatch(/role.s level/i);
    expect(step).toMatch(/included.*monthly free.*purchased/i);
    expect(rules).toMatch(/only when a verified employee can see.*nothing while it waits/i);
    expect(rules).toMatch(/outside.*band.*only.*free allowance/i);
    expect(`${step} ${rules}`).not.toMatch(/\basks?\b|\bcredits?\b|costs the same|same amount|from 1 to 10/i);
    expect(rules).toMatch(/not an interview or a job/i);
    expect(screen.getByText(/charge is refunded if you withdraw before pickup/i).textContent).toMatch(/only if its original balance or allowance has not expired, ended or been revoked and has room for the refund/);
  });

  it("guards against forbidden marketing phrases in goal-landing content (D-323)", async () => {
    const landing = await import("@shared/landingContent");
    const forbidden = /(?<!nobody can )buy a referral|paid referral|compliant|approved by/i;
    for (const [key, value] of Object.entries(landing)) {
      if (key.startsWith("GOAL_") || key === "LANDING_TITLE") {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        expect(text).not.toMatch(forbidden);
      }
    }
  });
});
