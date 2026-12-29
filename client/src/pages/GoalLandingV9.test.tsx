// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalLandingV9 from "./GoalLandingV9";
import GoalHowItWorks from "./goal/how-it-works/GoalHowItWorks";
import { resetLandingWordmarksCacheForTests } from "./goal/home/HeroLogoSlot";
import { GLOBAL_LANDING, LANDING_WORDMARKS_PATH } from "@shared/landingContent";

afterEach(() => { cleanup(); resetLandingWordmarksCacheForTests(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

const wordmarksResponse = (present: readonly string[]) =>
  new Response(JSON.stringify({ wordmarks: GLOBAL_LANDING.wordmarks.map(slug => ({ slug, present: present.includes(slug) })) }), { status: 200, headers: { "content-type": "application/json" } });

describe("GoalLandingV9", () => {
  // CONSENT-shell-mount: mounted once in App.tsx, above the router - a page mounting its own would
  // render two notices on one screen.
  it("mounts no cookie notice of its own", () => {
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<GoalLandingV9 />);
    expect(screen.queryByRole("dialog", { name: /cookie choices/i })).toBeNull();
  });

  it("renders the owner-approved globe hero with the unified field and the band in pictures (Dec 7 concept, D-508)", () => {
    const { container } = render(<GoalLandingV9 />);
    expect(container.querySelector("h1")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(screen.getByRole("button", { name: GLOBAL_LANDING.seekerSubmit })).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.storySteps[0])).toBeTruthy();
    expect(screen.getByText(GLOBAL_LANDING.rules[0].label)).toBeTruthy();
  });

  it("holds the neutral slot text and names no company when no wordmark has a verified referrer (LANDING-hero-referrer-presence, D-592)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(LANDING_WORDMARKS_PATH);
      return wordmarksResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<GoalLandingV9 />);
    const slot = () => container.querySelector('[data-testid="hero-logo-slot"]');
    // Before the read answers the slot holds the neutral text, never a company wordmark.
    expect(slot()?.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
    expect(slot()?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe(GLOBAL_LANDING.slotNeutralCompany);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(LANDING_WORDMARKS_PATH, expect.any(Object)));
    await waitFor(() => expect(slot()?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe(GLOBAL_LANDING.slotNeutralCompany));
    expect(slot()?.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
    expect(slot()?.getAttribute("data-shown")).toBe(GLOBAL_LANDING.slotNeutralCompany);
  });

  it("rotates only the wordmarks whose company has a verified referrer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => wordmarksResponse(["openai"])));
    const { container } = render(<GoalLandingV9 />);
    await waitFor(() => expect(container.querySelector('[data-testid="hero-logo-slot"] .sw-company-wordmark.sw-active')?.getAttribute("data-company")).toBe("openai"));
    const slot = container.querySelector('[data-testid="hero-logo-slot"]');
    expect(slot?.querySelector('[data-testid="hero-company-name"]')).toBeNull();
    expect(slot?.getAttribute("data-shown")).toBe("openai");
    expect(slot?.querySelectorAll(".sw-company-wordmark.sw-active")).toHaveLength(1);
  });

  // 23 Dec 2026: the owner moved the approved wording to the conversion claim, so this pins the
  // current approved copy (and the attribution that must travel with it) rather than the old hero.
  it("keeps the owner-approved h1 wording and its attribution", () => {
    expect(GLOBAL_LANDING.h1Lines).toEqual(["Referred applications reach an interview 40% of the time.", "Cold ones, 3%."]);
    expect(GLOBAL_LANDING.h1Sr).toContain("Ashby, 38 million applications across 93,000 jobs");
    expect(GLOBAL_LANDING.h1Sr).toContain("not a promise for any one person");
  });

  it("keeps the Ashby attribution in the heading after a job link completes it (HOME-hero-link-attribution)", () => {
    const { container } = render(<GoalLandingV9 />);
    const input = screen.getByTestId("landing-bar-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "https://www.mongodb.com/careers/jobs/7001" } });
    const h1 = container.querySelector("h1")?.textContent ?? "";
    expect(h1).toContain("MongoDB.");
    expect(h1).toContain(GLOBAL_LANDING.h1Sr);
  });

  it("offers the Try: presets for search terms only (SEARCH-dual-bar-chips, D-477)", () => {
    render(<GoalLandingV9 />);
    const input = screen.getByTestId("landing-bar-input") as HTMLInputElement;
    expect(screen.queryByRole("group", { name: "Try a search" })).toBeNull();
    fireEvent.change(input, { target: { value: "Engineer" } });
    const tries = screen.getByRole("group", { name: "Try a search" });
    expect(tries.textContent).toContain("Try:");
    expect(within(tries).getAllByRole("button").map(button => button.textContent)).toEqual(["Razorpay", "Stripe", "Engineer in Bengaluru", "Remote roles"]);
    fireEvent.click(within(tries).getByRole("button", { name: "Engineer in Bengaluru" }));
    // SEARCH-try-chips (D-758): a preset opens its destination instead of filling the literal label.
    expect(window.location.pathname + window.location.search).toBe("/explore?q=Engineer&location=Bengaluru");
    expect(screen.getByTestId("landing-bar").getAttribute("data-mode")).toBe("search");
    window.history.replaceState(null, "", "/");
    fireEvent.change(input, { target: { value: "https://stripe.com/jobs/listing/12345" } });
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

  // I18N-language-control (D-1300, #5837): the English landing offers the Spanish and Portuguese
  // (Brasil) landings through one route-aware control with endonyms in their own lang.
  it("offers the Spanish and Portuguese (Brasil) landings through the Language control", () => {
    render(<GoalLandingV9 />);
    const nav = screen.getByRole("navigation", { name: "Language" });
    const links = within(nav).getAllByRole("link");
    expect(links.map(link => [(link.textContent ?? "").trim(), link.getAttribute("href"), link.getAttribute("lang")])).toEqual([
      ["español", "/es", "es"],
      ["Português (Brasil)", "/pt-br", "pt-BR"],
    ]);
  });
});
