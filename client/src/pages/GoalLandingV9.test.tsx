// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalLandingV9 from "./GoalLandingV9";
import GoalHowItWorks from "./goal/how-it-works/GoalHowItWorks";
import { GLOBAL_LANDING } from "@shared/landingContent";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.resetModules(); });

describe("GoalLandingV9", () => {
  it("mounts the cookie consent banner when no choice is stored", () => {
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<GoalLandingV9 />);
    expect(screen.getByRole("dialog", { name: /cookie choices/i })).toBeTruthy();
  });

  it("renders the owner-approved globe hero with the link-first bar and the band in pictures (Dec 7 concept, D-508)", () => {
    const { container } = render(<GoalLandingV9 />);
    expect(container.querySelector("h1")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(screen.getByRole("button", { name: GLOBAL_LANDING.barCommitLink })).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.storySteps[0])).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.rules[0].label)).toBeTruthy();
  });

  it("offers the Try: presets under the link-first bar only while Search is chosen (SEARCH-dual-bar-chips, D-477)", () => {
    render(<GoalLandingV9 />);
    const input = screen.getByTestId("landing-bar-input") as HTMLInputElement;
    // D-508: the bar opens on Job link; the presets belong to the Beta search, never to a pasted link.
    expect(screen.queryByRole("group", { name: "Try a search" })).toBeNull();
    fireEvent.click(screen.getByTestId("landing-bar-tab-search"));
    const tries = screen.getByRole("group", { name: "Try a search" });
    expect(tries.textContent).toContain("Try:");
    expect(within(tries).getAllByRole("button").map(button => button.textContent)).toEqual(["Wipro", "Stripe", "Engineer in Bengaluru", "Remote roles"]);
    fireEvent.click(within(tries).getByRole("button", { name: "Engineer in Bengaluru" }));
    expect(input.value).toBe("Engineer in Bengaluru");
    expect(screen.getByTestId("landing-bar").getAttribute("data-mode")).toBe("search");
    fireEvent.click(screen.getByTestId("landing-bar-tab-link"));
    expect(screen.queryByRole("group", { name: "Try a search" })).toBeNull();
  });

  it.each(["", "false", "true"])("explains current referral allowances on /how-it-works regardless of the retired level switch (%s)", async flag => {
    vi.stubEnv("VITE_ASK_LEVEL_COST", flag);
    vi.resetModules();
    // Reload after the stub: the regression is the old module-time flag selection.
    const { default: HowItWorks } = await import("./goal/how-it-works/GoalHowItWorks");
    const { container } = render(<HowItWorks />);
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
