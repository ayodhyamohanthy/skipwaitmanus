// @vitest-environment jsdom
// SCORECARD-nav-shell (owner, 21 Dec 2026: "Fix everything until everything is 10/10"): the 19 Dec
// persona scorecard scored navigation consistency 5.7 - the worst dimension - because the site ran
// three shells and Pricing and Plans were footer-only, so a phone visitor inside the app or on the
// landing could not reach the price. These pin the one public header and the two doors.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { LANDING_ES } from "@shared/landingContentEs";
import { LANDING_PT_BR } from "@shared/landingContentPtBr";
import { PublicHeader, PUBLIC_NAV_LINKS } from "./PublicNav";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GoalMoreMenu } from "@/components/goal/GoalMoreMenu";
import GoalLandingV9 from "@/pages/GoalLandingV9";

afterEach(() => cleanup());

describe("the one public header", () => {
  it("carries Pricing and Plans, and one Sign in", () => {
    const html = renderToStaticMarkup(<PublicHeader />);
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('href="/plans"');
    expect(html.match(/>Sign in</g)).toHaveLength(1);
    // The two doors the scorecard found missing are in the link set itself, not only in a footer.
    expect(PUBLIC_NAV_LINKS.map(link => link.href)).toEqual(expect.arrayContaining(["/pricing", "/plans"]));
    // Both stay on a phone; the wider doors may hide there.
    expect(PUBLIC_NAV_LINKS.filter(link => link.phoneRow).map(link => link.href)).toEqual(expect.arrayContaining(["/pricing", "/plans"]));
  });

  it("marks the page the person is on, and keeps the header fetch-free", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const html = renderToStaticMarkup(<PublicHeader current="/pricing" />);
    expect(html).toContain('href="/pricing" aria-current="page"');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps the caller's own sign-in destination (the referrer door uses the work-email one)", () => {
    const html = renderToStaticMarkup(<PublicHeader signInHref="/referrer-signin" />);
    expect(html).toContain('href="/referrer-signin"');
    expect(html).not.toContain('href="/sign-in"');
  });
});

describe("the phone Menu disclosure", () => {
  it("has a scrim over the page and a bounded panel, so it reads as a menu instead of text floating on the page", () => {
    // SCORECARD-phone-menu: the panel used to sit over the page with nothing behind it and no height bound.
    const { container } = render(<PublicHeader />);
    const scrim = container.querySelector("details .bg-g-scrim");
    expect(scrim, "the menu has a scrim").not.toBeNull();
    expect(scrim?.className).toContain("fixed");
    expect(scrim?.className).toContain("inset-0");
    const panel = container.querySelector("details .shadow-g-popover");
    expect(panel, "the menu has its own panel").not.toBeNull();
    expect(panel?.className).toContain("max-h-[70vh]");
    expect(panel?.className).toContain("overflow-y-auto");
    expect(panel?.className).toContain("bg-g-surface");
  });

  it("closes when the scrim is tapped", () => {
    const { container } = render(<PublicHeader />);
    const details = container.querySelector("details");
    if (!details) throw new Error("no menu disclosure");
    details.open = true;
    fireEvent.click(container.querySelector("details .bg-g-scrim") as Element);
    expect(details.open).toBe(false);
  });
});

describe("every public frame renders it", () => {
  it("the reading frame (policies, guides, /refer, /pricing) has Pricing and Plans", () => {
    const html = renderToStaticMarkup(<GoalStaticFrame status="Free to read"><p>body</p></GoalStaticFrame>);
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('href="/plans"');
    expect(html).toContain("Explore companies");
    expect(html).toContain("Sign in");
  });

  it("the landing header has Pricing and Plans", () => {
    render(<GoalLandingV9 />);
    const header = document.querySelector("header.sw-header") as HTMLElement;
    expect(header).toBeTruthy();
    expect(header.querySelector('a[href="/pricing"]')).toBeTruthy();
    expect(header.querySelector('a[href="/plans"]')).toBeTruthy();
  });

  it("the landing speaks its own language in the header: Spanish and Portuguese, not English", () => {
    // The scorecard's language-leak item: chrome that stays English on /es and /pt-br.
    // The landing's chrome copy lives under `global` (useLandingContent().global), which is what
    // LandingHeader reads; the keys are added to the same object in every locale.
    expect(LANDING_ES.global.navPricing).toBe("Precios");
    expect(LANDING_ES.global.navPlans).toBe("Planes");
    expect(LANDING_PT_BR.global.navPricing).toBe("Preços");
    expect(LANDING_PT_BR.global.navPlans).toBe("Planos");
  });
});

describe("the app shell on a phone can reach the price", () => {
  it("More carries Pricing and Plans in the bottom-bar variant", () => {
    render(<GoalMoreMenu variant="bar" />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(screen.getByRole("menuitem", { name: "Pricing" }).getAttribute("href")).toBe("/pricing");
    expect(screen.getByRole("menuitem", { name: "Plans" }).getAttribute("href")).toBe("/plans");
  });
});

describe("the phone Menu panel cannot hang off a narrow screen", () => {
  it("anchors the panel to the viewport with an inset on both sides", () => {
    // SCORECARD-phone-menu-360 (owner, 21 Dec 2026): anchored to the trigger, the panel's left edge fell outside a
    // 360-wide screen and its rows were cut. A viewport anchor with inset-x holds at 320, 360 and 390 alike, so the
    // guard is on the class the panel carries rather than on a measured pixel.
    const { container } = render(<PublicHeader current="/what-is-skipwait" />);
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    const panel = Array.from(details!.querySelectorAll("div")).find(node => node.className.includes("max-h-[70vh]"));
    expect(panel).toBeDefined();
    expect(panel!.className).toContain("fixed");
    expect(panel!.className).toContain("inset-x-4");
    expect(panel!.className).not.toContain("absolute right-0");
  });
});
