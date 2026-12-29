// @vitest-environment jsdom
// D-1121: class contracts only; actual 320/390 hit rectangles and desktop parity need browser proof.
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicHeader } from "./PublicNav";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { LandingFooter, LandingProofSections } from "@/pages/goal/how-it-works/LandingProofSections";
import { GoalBreadcrumbs } from "@/pages/goal/policy/GoalPolicyPage";
import { GoalGuidePage } from "@/pages/goal/policy/GoalGuidePage";
import CompanyClaim from "@/pages/CompanyClaim";
import Status from "@/pages/Status";
import CookieConsent from "@/components/CookieConsent";
import { GUIDES, relatedGuides } from "@/content/guides";
import { GOAL_FOOTER_COLS, GOAL_LANDING_FIGURES_HREF } from "@shared/landingContent";
import { publicRoute } from "@shared/publicRoutes";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: false, isLoaded: true }) }));

vi.mock("@microsoft/clarity", () => ({ default: { consentV2: vi.fn() } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => false }));
vi.mock("@/lib/mixpanel", () => ({ initMixpanel: vi.fn(), optOutMixpanel: vi.fn() }));
// D-715: accepting all now also records the arrival, through journeyEvents -> trackMixpanel. This test is
// about hit targets and the stored choice, so the journey event is mocked rather than exercised: without
// this the consent click throws on the missing mock before it can store anything, which is a test-support
// gap rather than a product failure.
vi.mock("@/lib/journeyEvents", () => ({ trackLandingView: vi.fn() }));

const FRAME_LINKS = [
  ["/terms", "Terms"], ["/privacy", "Privacy"], ["/refunds", "Refunds"],
  ["/cancellations", "Cancellations"], ["/shipping", "Shipping"], ["/about", "About"],
  ["/contact", "Contact"], ["/support", "Support"], ["/guidelines", "Guidelines"],
] as const;

function expectMinimumBox(link: HTMLElement) {
  const classes = link.className.split(/\s+/);
  for (const token of ["inline-flex", "min-h-11", "min-w-11", "items-center"]) {
    expect(classes).toContain(`max-gdesk:${token}`);
    expect(classes).not.toContain(token);
  }
}

function expectBarTarget(button: HTMLElement) {
  expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(["g-hit", "h-8"]));
  // The 44px hit area extends 6px beyond each edge of a 32px choice, even when the row wraps.
  expect(button.parentElement?.className.split(/\s+/)).toEqual(expect.arrayContaining([
    "mt-3.5", "flex-wrap", "gap-x-2", "gap-y-5",
  ]));
  expect(screen.getByTestId("cookie-consent-bar").className.split(/\s+/)).toContain("pb-[calc(0.5rem+env(safe-area-inset-bottom))]");
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("VITE_CLARITY_PROJECT_ID", "test-project");
  vi.stubEnv("VITE_MIXPANEL_TOKEN", "");
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllEnvs();
});

describe("public chrome phone touch targets (D-1121)", () => {
  it("gives the logo a 44px phone height without changing its desktop size or accessible home link", () => {
    render(<PublicHeader />);
    const logo = screen.getByRole("link", { name: "skipwait.me home" });
    expect(logo.getAttribute("href")).toBe("/");
    const image = within(logo).getByRole("img", { name: "skipwait.me" });
    expect(image.className).toBe("h-4 w-auto gdesk:h-5");
    expect(logo.className.split(/\s+/)).toEqual(expect.arrayContaining([
      "inline-flex", "min-h-11", "items-center", "gdesk:min-h-0",
    ]));
  });

  it("fits the phone header's 44px controls and 8px gaps at 320, with wrapping for larger text", () => {
    render(<PublicHeader />);
    const site = screen.getByRole("navigation", { name: "Site" });
    const pricing = within(site).getByRole("link", { name: "Pricing" });
    const plans = within(site).getByRole("link", { name: "Plans" });
    const menu = within(site).getByText("Menu", { selector: "summary" });
    const signIn = within(site).getByRole("link", { name: "Sign in" });
    for (const control of [pricing, plans, menu, signIn]) {
      expect(control.className.split(/\s+/)).toEqual(expect.arrayContaining([
        "min-h-11", "max-gdesk:min-w-11", "max-gdesk:justify-center",
      ]));
    }
    for (const row of [site.parentElement, site, pricing.parentElement]) {
      expect(row?.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-wrap", "max-gdesk:gap-2"]));
    }
    expect(site.parentElement?.className.split(/\s+/)).toEqual(expect.arrayContaining(["px-5", "max-[22.5rem]:px-1"]));
    expect(signIn.className.split(/\s+/)).toContain("max-[22.5rem]:text-g-meta");
  });

  it("keeps the phone disclosure and full-height links through 640px", () => {
    render(<PublicHeader />);
    const site = screen.getByRole("navigation", { name: "Site" });
    expect(site.querySelector("details")?.classList).toContain("gdesk:hidden");
    expect(site.querySelector('a[href="/jobs"]')?.classList).toContain("max-gdesk:hidden");
    for (const name of ["Pricing", "Plans", "Sign in"]) {
      expect(within(site).getByRole("link", { name }).classList).toContain("gdesk:min-h-0");
    }
  });

  it("fits keyboard focus inside the 4px phone gutter, including the Menu trigger", () => {
    render(<PublicHeader />);
    const header = screen.getByRole("banner");
    expect(header.classList).toContain("max-gdesk:[&_a:focus-visible]:outline-offset-1!");
    const menu = within(header).getByText("Menu", { selector: "summary" });
    expect(menu.className.split(/\s+/)).toEqual(expect.arrayContaining([
      "focus-visible:outline-3", "focus-visible:outline-g-ink", "focus-visible:outline-offset-1",
    ]));
  });

  it("gives all policy footer links both minimum dimensions, including narrow Terms and About", () => {
    render(<GoalStaticFrame><p>Page content</p></GoalStaticFrame>);
    const nav = within(screen.getByRole("navigation", { name: "Policies" }));
    expect(nav.getAllByRole("link").map(link => [link.getAttribute("href"), link.textContent])).toEqual(FRAME_LINKS);
    for (const [, label] of FRAME_LINKS) expectMinimumBox(nav.getByRole("link", { name: label }));
  });

  it("gives every landing footer column link both minimum dimensions without changing its name, href or order", () => {
    // Use real wouter links so className cannot disappear through a test-only Link mock.
    render(<LandingFooter />);
    for (const column of GOAL_FOOTER_COLS) {
      const nav = within(screen.getByRole("navigation", { name: column.title }));
      expect(nav.getAllByRole("link").map(link => [link.getAttribute("href"), link.textContent])).toEqual(column.links);
      for (const [, label] of column.links) expectMinimumBox(nav.getByRole("link", { name: label }));
    }
  });

  it("expands only the breadcrumb Home hit area without turning the current page into a link", () => {
    render(<GoalBreadcrumbs path="/privacy" />);
    const trail = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(trail.getAllByRole("link")).toHaveLength(1);
    const home = trail.getByRole("link", { name: "Home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(trail.getByText("Privacy & trust").closest("li")?.getAttribute("aria-current")).toBe("page");
    expect(home.className.split(/\s+/)).toEqual(expect.arrayContaining(["g-hit", "gdesk:after:hidden"]));
  });

  it("expands every related-reading link while preserving its accessible title, href and sibling summary", () => {
    const guide = GUIDES.find(candidate => candidate.route === "/what-is-skipwait");
    const route = publicRoute("/what-is-skipwait");
    if (!guide || !route) throw new Error("Missing registered what-is-skipwait guide");
    render(<GoalGuidePage guide={guide} route={route} />);
    const nav = within(screen.getByRole("navigation", { name: "Other guides" }));
    const related = relatedGuides(guide);
    expect(related.length).toBeGreaterThan(0);
    expect(nav.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual(related.map(sibling => sibling.route));
    for (const sibling of related) {
      const siblingRoute = publicRoute(sibling.route);
      if (!siblingRoute) throw new Error(`Missing registered guide ${sibling.route}`);
      const link = nav.getByRole("link", { name: siblingRoute.title });
      expect(link.nextElementSibling?.textContent).toBe(sibling.summary);
      // A wrapped inline anchor would give ::after a fragmented containing block at 320px.
      expect(link.className.split(/\s+/)).toEqual(expect.arrayContaining([
        "g-hit", "max-gdesk:inline-block", "max-gdesk:max-w-full", "gdesk:after:hidden",
      ]));
    }
  });

  // D-9990 (GUIDES-inline-links-target): guide prose inline links and the employee-guide callout get a 44px phone hit area.
  it("gives the guide prose inline links and the employee-guide callout a 44px phone hit area", () => {
    const renderGuide = (routePath: string) => {
      const guide = GUIDES.find(candidate => candidate.route === routePath);
      const route = publicRoute(routePath);
      if (!guide || !route) throw new Error(`Missing registered guide ${routePath}`);
      return render(<GoalGuidePage guide={guide} route={route} />);
    };
    renderGuide("/for-employees");
    const policy = screen.getByTestId("goal-policy");
    const join = within(policy).getAllByRole("link", { name: "Join as a referrer" });
    expect(join.length).toBeGreaterThan(0);
    for (const link of join) expect(link.className.split(/\s+/)).toContain("g-hit");
    const callout = within(screen.getByTestId("guide-refer-callout")).getByRole("link", { name: "See the door before the work email" });
    expect(callout.className.split(/\s+/)).toContain("g-hit");
    cleanup();
    renderGuide("/referral-request-message-template");
    const messageGuide = screen.getByTestId("goal-policy");
    const works = within(messageGuide).getAllByRole("link", { name: "How SkipWait works" });
    expect(works.length).toBeGreaterThan(0);
    for (const link of works) expect(link.className.split(/\s+/)).toContain("g-hit");
  });

  // D-9996 (PUBLIC-reading-targets): /how-it-works' Jobvite figures source link is inline in LandingProofSections prose.
  it("gives the /how-it-works Jobvite figures link a 44px phone hit box without changing its destination", () => {
    render(<LandingProofSections />);
    const link = screen.getByRole("link", { name: "jobvite.com" });
    expect(link.getAttribute("href")).toBe(GOAL_LANDING_FIGURES_HREF);
    expect(link.className.split(/\s+/)).toEqual(expect.arrayContaining(["g-hit", "gdesk:after:hidden"]));
  });

  // D-9996 (PUBLIC-reading-targets): the phone-only prose hit rule and the remaining public reading links.
  it("defines a phone-only 44px hit box for anchors inside policy reading prose", () => {
    const css = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");
    expect(css).toMatch(/@media \(width < 40\.0625rem\) \{\s*\.g-prose-hit a \{ position: relative; \}\s*\.g-prose-hit a::after \{ content: ""; position: absolute; left: 50%; top: 50%; width: max\(100%, var\(--g-touch\)\); height: max\(100%, var\(--g-touch\)\); transform: translate\(-50%, -50%\); \}\s*\}/);
  });

  it("gives the Status view's breadcrumb Home and footer links the 44px phone hit box without changing hrefs", () => {
    const { container } = render(<Status />);
    const home = within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Home" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.className.split(/\s+/)).toContain("g-hit");
    const footerLinks = Array.from(container.querySelectorAll("footer a"));
    expect(footerLinks.map(link => link.getAttribute("href"))).toEqual(["/status", "/llms.txt", "/sitemap.xml", "/support"]);
    for (const link of footerLinks) expect(link.className.split(/\s+/)).toContain("g-hit");
  });

  it("gives CompanyClaim's referrer-verification link a 44px phone hit box without changing its destination", () => {
    vi.stubEnv("VITE_COMPANY_CLAIM", "true");
    render(<CompanyClaim />);
    const link = screen.getByRole("link", { name: "Verify your work email" });
    expect(link.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer-setup");
    expect(link.className.split(/\s+/)).toContain("g-hit");
  });

  it.each([
    ["Essential only", "essential"],
    ["Accept all", "all"],
  ] as const)("keeps both slim bar choices equal 44px hit targets and saves %s unchanged", (label, choice) => {
    render(<CookieConsent variant="bar" />);
    const notice = within(screen.getByRole("dialog", { name: "Cookie choices" }));
    const buttons = notice.getAllByRole("button");
    expect(buttons.map(button => button.textContent)).toEqual(["Essential only", "Accept all"]);
    expect(new Set(buttons.map(button => button.className)).size).toBe(1);
    expect(notice.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
      expectBarTarget(button);
    }
    fireEvent.click(notice.getByRole("button", { name: label }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe(choice);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    render(<CookieConsent variant="bar" />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the unconfigured bar's sole acknowledgement slim and enlarged, saving only essential consent", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    render(<CookieConsent variant="bar" />);
    const notice = within(screen.getByRole("dialog", { name: "Cookie notice" }));
    expect(notice.getAllByRole("button")).toHaveLength(1);
    const button = notice.getByRole("button", { name: "Got it" });
    expect(notice.queryByRole("button", { name: "Accept all" })).toBeNull();
    expectBarTarget(button);
    fireEvent.click(button);
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
