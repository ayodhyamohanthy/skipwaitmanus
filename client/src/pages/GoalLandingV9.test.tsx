// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalLandingV9 from "./GoalLandingV9";
import GoalHowItWorks from "./goal/how-it-works/GoalHowItWorks";
import { GLOBAL_LANDING } from "@shared/landingContent";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.resetModules(); });

describe("GoalLandingV9", () => {
  it("mounts the cookie consent banner when no choice is stored", () => {
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<GoalLandingV9 />);
    expect(screen.getByRole("dialog", { name: /cookie choices/i })).toBeTruthy();
  });

  it("renders the owner-approved concept copy (Dec 7 2026)", () => {
    render(<GoalLandingV9 />);
    expect(screen.getByText(GLOBAL_LANDING.eyebrow)).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.support)).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.fairH3)).toBeTruthy();
  });

  it("renders one landing FAQ with the full current qualifications", () => {
    render(<GoalLandingV9 />);
    const faq = screen.getByRole("region", { name: "Common questions" });
    expect(faq.querySelectorAll("details")).toHaveLength(GLOBAL_LANDING.faq.length);
    for (const item of GLOBAL_LANDING.faq) expect(faq.textContent).toContain(item.answer);
  });

  it.each([true, false])("restores delayed input, focus, selection and scroll on mount (phone %s)", phoneLanding => {
    const boot = window as { __swLandingQuery?: string; __swLandingFocus?: boolean; __swLandingSelectionStart?: number; __swLandingSelectionEnd?: number; __swLandingScrollY?: number };
    Object.assign(boot, { __swLandingQuery: "Stripe analyst", __swLandingFocus: true, __swLandingSelectionStart: 7, __swLandingSelectionEnd: 14, __swLandingScrollY: 280 });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      render(<GoalLandingV9 phoneLanding={phoneLanding} />);
      const input = screen.getByPlaceholderText<HTMLInputElement>("Search companies");
      expect(input.value).toBe("Stripe analyst");
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([7, 14]);
      expect(boot.__swLandingSelectionStart).toBeUndefined();
      expect(boot.__swLandingSelectionEnd).toBeUndefined();
      expect(scrollTo).toHaveBeenCalledWith(0, 280);
      expect(boot.__swLandingFocus).toBe(false);
      expect(boot.__swLandingScrollY).toBe(0);
      expect(Boolean(screen.queryByTestId("cookie-consent-bar"))).toBe(phoneLanding);
    } finally {
      delete boot.__swLandingQuery;
      delete boot.__swLandingFocus;
      delete boot.__swLandingSelectionStart;
      delete boot.__swLandingSelectionEnd;
      delete boot.__swLandingScrollY;
    }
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
