// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { renderToStaticMarkup } from "react-dom/server";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";
import { HOME_FAQ } from "./LandingFaq";
import { LandingGlobe, applyGlobePresence, linkGlobeCards } from "./LandingGlobe";
import { LandingHero, LandingMotionToggle } from "./GlobalLandingHero";
import { landingIsland, landingSnapshot } from "../../../../../scripts/prerender-public-pages";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { GLOBAL_LANDING, LANDING_GLOBE_COMPANIES } from "@shared/landingContent";

// PERF-hero-static-island: what the browser is served is the island (header and hero, outside #root)
// followed by the snapshot React may replace (everything below the hero).
const servedLanding = () => new DOMParser().parseFromString(`${landingIsland()}${landingSnapshot([])}`, "text/html");

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.landingMotion;
  delete document.documentElement.dataset.landingAway;
  delete document.documentElement.dataset.landingIntro;
  delete (document as unknown as { getAnimations?: unknown }).getAnimations;
});

describe("global landing hero", () => {
  it("shows both actions on the mounted page: one primary search action and the work-email referrer link", () => {
    const { container } = render(<GoalLandingV9 />);
    const primaries = container.querySelectorAll('[data-g-primary="true"]');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent).toBe(GLOBAL_LANDING.seekerSubmit);
    const link = container.querySelector('[data-testid="landing-referrer-link"]');
    // REFER-door (D-511): "Give a referral" now meets the policy question and the five
    // employer-rules points before the work email; /refer keeps the sign-in itself unchanged.
    expect(link?.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    expect(link?.textContent).toContain(GLOBAL_LANDING.referrerLink);
    expect(container.querySelector("form[action='/explore'][method='get'] input[name='q']")).not.toBeNull();
  });

  // SCORECARD-a11y (21 Dec 2026): the skip link in index.html points at #main-content, which the landing
  // did not have, so "Skip to main content" moved the keyboard nowhere.
  it("is the skip link's target", () => {
    const { container } = render(<GoalLandingV9 />);
    const main = container.querySelector("#main-content");
    expect(main?.tagName).toBe("MAIN");
    expect(main?.getAttribute("tabindex")).toBe("-1");
    // The old anchor stays, so anything linking to the top of the page still lands there.
    expect(container.querySelector("#landing-top")).toBeTruthy();
  });

  // SCORECARD-nav-shell (21 Dec 2026): the landing header itself carries Pricing and Plans, so the
  // price is reachable on a phone without the footer. Red on the base: neither link existed.
  it("keeps Pricing and Plans in the landing header", () => {
    const { container } = render(<GoalLandingV9 />);
    const header = container.querySelector("header.sw-header");
    expect(header?.querySelector('a[href="/pricing"]')?.textContent).toBe(GLOBAL_LANDING.navPricing);
    expect(header?.querySelector('a[href="/plans"]')?.textContent).toBe(GLOBAL_LANDING.navPlans);
  });

  // D-709 (REGISTRATION-door): a new visitor sees an account door beside the referrer door.
  it("gives a new visitor an account door beside the referrer door, pointing at the one sign-in flow", () => {
    const { container } = render(<GoalLandingV9 />);
    const link = container.querySelector('[data-testid="landing-create-account"]');
    expect(link?.getAttribute("href")).toBe("/sign-in");
    expect(link?.textContent).toContain(GLOBAL_LANDING.createAccountLink);
  });

  // Owner review of the public landing, 2 Jan 2027 (phonemsg-01MBAAK1E1KAM67JGV1RWW2AM5): "I had to read below the
  // search box to understand what skipwait actually does", and "Beside 'Create a free account,' explain which step
  // needs an account and what I'll see after signing up". One line above the field, one under the door row.
  it("says what the product does above the field, and what the account is for under the door row", () => {
    const { container } = render(<GoalLandingV9 />);
    const bar = container.querySelector('[data-testid="landing-bar"]') as HTMLElement;
    const lead = container.querySelector('[data-testid="landing-bar-lead"]') as HTMLElement;
    expect(lead.textContent).toBe(GLOBAL_LANDING.barLead);
    // Above the field: the lead is the bar's first element, and it precedes the input in document order.
    expect(bar.firstElementChild).toBe(lead);
    const input = bar.querySelector("input[data-sw-bar-input]") as HTMLElement;
    expect(lead.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Beside the door: the note follows the create-account link, inside the same bar.
    const door = container.querySelector('[data-testid="landing-create-account"]') as HTMLElement;
    const note = container.querySelector('[data-testid="landing-account-note"]') as HTMLElement;
    expect(note.textContent).toBe(GLOBAL_LANDING.createAccountNote);
    expect(door.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.closest('[data-testid="landing-bar"]')).toBe(bar);
    // It names the step the account is for, and what comes after it.
    expect(GLOBAL_LANDING.createAccountNote).toMatch(/no account needed to search/i);
    expect(GLOBAL_LANDING.createAccountNote).toMatch(/sign in to send/i);
  });

  // LANDING-after-you-ask (owner, 2 Jan 2027): three reviews asked how a referrer is verified, how long it takes and
  // what happens after a request is sent. The section answers all three on the page, in the served HTML too.
  it("answers what happens after you ask, how a referrer is verified and how long it takes", () => {
    const { container } = render(<GoalLandingV9 />);
    const section = container.querySelector('[data-testid="landing-what-happens"]');
    expect(section?.querySelector("h2")?.textContent).toBe(GLOBAL_LANDING.afterH2);
    expect(section?.querySelectorAll("li")).toHaveLength(GLOBAL_LANDING.afterSteps.length);
    for (const step of GLOBAL_LANDING.afterSteps) expect(section?.textContent).toContain(step);
    expect(section?.textContent).toContain(GLOBAL_LANDING.afterWaiting);
    // Owner, 2 Jan 2027: the section says what a visitor can see before an account exists, not only the landing's
    // own "Explore before signing in".
    expect(section?.textContent).toContain(GLOBAL_LANDING.afterBrowse);
    for (const fact of [GLOBAL_LANDING.afterVerify, GLOBAL_LANDING.afterTiming, GLOBAL_LANDING.afterWhere, GLOBAL_LANDING.afterCost]) {
      expect(section?.textContent).toContain(fact);
    }
    // The privacy page is linked, never restated.
    expect(section?.querySelector('a[href="/privacy"]')).not.toBeNull();
    expect(section?.querySelector('a[href="/pricing"]')).not.toBeNull();
    // The two claims the reviews got wrong are named, not implied.
    expect(GLOBAL_LANDING.afterTiming).toMatch(/no matching queue/i);
    expect(GLOBAL_LANDING.afterVerify).toMatch(/not a job title, a team or seniority/i);
    // Nothing promises a reply time or an outcome.
    expect(`${GLOBAL_LANDING.afterTiming} ${GLOBAL_LANDING.afterWhere}`).not.toMatch(/\b(usually|typically|within \d+ (hours|days))\b/i);
  });

  it("serves the after-you-ask section in the initial HTML, not only after the bundle runs", () => {
    const doc = servedLanding();
    const section = doc.querySelector('[data-testid="landing-what-happens"]');
    expect(section?.querySelector("h2")?.textContent).toBe(GLOBAL_LANDING.afterH2);
    expect(section?.textContent).toContain(GLOBAL_LANDING.afterWaiting);
    expect(section?.textContent).toContain(GLOBAL_LANDING.afterVerify);
  });

  it("serves the lead and the account note in the initial HTML, not only after the bundle runs", () => {
    const doc = servedLanding();
    expect(doc.querySelector('[data-testid="landing-bar-lead"]')?.textContent).toBe(GLOBAL_LANDING.barLead);
    expect(doc.querySelector('[data-testid="landing-account-note"]')?.textContent).toBe(GLOBAL_LANDING.createAccountNote);
  });

  it("serves the same referrer destination, globe and trust block in the initial HTML", () => {
    const doc = servedLanding();
    expect(doc.querySelector('[data-testid="landing-referrer-link"]')?.getAttribute("href")).toBe(REFER_DOOR_ROUTE);
    // The globe's art is never in the initial HTML: the box is there, empty, and nothing in it can be pressed yet.
    expect(doc.querySelector('[data-testid="landing-globe"] .sw-globe-art')?.childElementCount).toBe(0);
    const trust = doc.querySelector('[data-testid="global-landing-trust"]');
    for (const caption of GLOBAL_LANDING.storySteps) expect(trust?.textContent).toContain(caption);
    // Every mark's line is in the HTML, closed, for people and agents who never press it (D-443).
    for (const rule of GLOBAL_LANDING.rules) expect(trust?.querySelector(`[data-testid="landing-fair-rule-${rule.id}"]:not([open])`)?.textContent).toContain(rule.line);
    // No running animation and no motion control at all until the page can honour it.
    expect(doc.documentElement.dataset.landingMotion).toBeUndefined();
    expect(doc.querySelector('[data-testid="landing-motion-toggle"]')).toBeNull();
    // The wordmark slot holds its neutral text in the snapshot: no company is named without a verified referrer.
    const slot = doc.querySelector('[data-testid="hero-logo-slot"]');
    expect(slot?.querySelectorAll(".sw-company-wordmark")).toHaveLength(GLOBAL_LANDING.wordmarks.length);
    expect(slot?.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
    expect(slot?.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe(GLOBAL_LANDING.slotNeutralCompany);
  });

  it("draws nothing that reads as a claim before the art loads: no links, no text", () => {
    const html = renderToStaticMarkup(<LandingGlobe />);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const stage = doc.querySelector("[data-testid=landing-globe]");
    expect(stage).not.toBeNull();
    expect(stage?.querySelector("a, button, input")).toBeNull();
    expect((stage?.textContent ?? "").trim()).toBe("");
    expect(Array.from(stage?.querySelectorAll("img") ?? []).every(img => img.getAttribute("alt") === "")).toBe(true);
  });

  // LANDING-link-first (D-508 (3)): each drawn card becomes a real link to that company's page, named
  // "<Company> jobs"; a card whose company has no directory page stays decoration.
  describe("the globe's company cards", () => {
    const card = (slug: string) => `<g class="sw-orbit-label"><rect x="1" y="1" width="10" height="5" rx="1" fill="#fff" stroke="#e6e6e6"/><use href="#sw-logo-${slug}" x="2" y="2" width="8" height="3" /></g>`;
    const drawing = () => {
      const host = document.createElement("div");
      host.innerHTML = `<svg class="sw-globe-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 660" aria-hidden="true"><g class="sw-earth"></g><g class="sw-orbits"></g>${[...LANDING_GLOBE_COMPANIES.map(company => company.slug), "acme"].map(card).join("")}</svg>`;
      return host.querySelector("svg") as SVGSVGElement;
    };
    const labels = { companies: GLOBAL_LANDING.globeCompaniesLabel, jobsAt: GLOBAL_LANDING.globeJobsAt };

    it("links each of the six to /explore/<slug> with the company in its name", () => {
      const svg = drawing();
      linkGlobeCards(svg, labels, () => {});
      const links = Array.from(svg.querySelectorAll("a.sw-globe-link"));
      expect(links.map(link => link.getAttribute("href"))).toEqual(LANDING_GLOBE_COMPANIES.map(company => `/explore/${company.slug}`));
      expect(links.map(link => link.getAttribute("aria-label"))).toEqual(LANDING_GLOBE_COMPANIES.map(company => `${company.name} jobs`));
      for (const link of links) expect(link.querySelector(".sw-orbit-label use")).not.toBeNull();
    });

    it("keeps the picture itself out of the screen reader's way and leaves an unknown card as decoration", () => {
      const svg = drawing();
      linkGlobeCards(svg, labels, () => {});
      expect(svg.hasAttribute("aria-hidden")).toBe(false);
      expect(svg.getAttribute("role")).toBe("group");
      expect(svg.getAttribute("aria-label")).toBe(GLOBAL_LANDING.globeCompaniesLabel);
      expect(svg.querySelector(".sw-earth")?.getAttribute("aria-hidden")).toBe("true");
      expect(svg.querySelector(".sw-orbits")?.getAttribute("aria-hidden")).toBe("true");
      const unknown = Array.from(svg.querySelectorAll(".sw-orbit-label")).find(node => node.querySelector("use")?.getAttribute("href") === "#sw-logo-acme");
      expect(unknown?.closest("a")).toBeNull();
      expect(unknown?.getAttribute("aria-hidden")).toBe("true");
      // Asked twice (a remount), a card is still wrapped once.
      linkGlobeCards(svg, labels, () => {});
      expect(svg.querySelectorAll("a.sw-globe-link")).toHaveLength(LANDING_GLOBE_COMPANIES.length);
    });

    it("moves inside the app on a plain press and leaves a new-tab press to the browser", () => {
      const svg = drawing();
      const visited: string[] = [];
      linkGlobeCards(svg, labels, href => visited.push(href));
      const stripe = svg.querySelector('a[data-company="stripe"]') as SVGAElement;
      expect(fireEvent.click(stripe)).toBe(false);
      expect(visited).toEqual(["/explore/stripe"]);
      expect(fireEvent.click(stripe, { ctrlKey: true })).toBe(true);
      expect(fireEvent.click(stripe, { metaKey: true })).toBe(true);
      expect(visited).toEqual(["/explore/stripe"]);
    });

    // LANDING-hero-referrer-presence (D-592, widened 23 Dec 2026): the art names only companies with a
    // verified employee today. A company whose employee has not joined is neither drawn nor linked.
    it("draws and links only the companies the presence read answers present for", () => {
      const svg = drawing();
      applyGlobePresence(svg, ["stripe"]);
      linkGlobeCards(svg, labels, () => {}, ["stripe"]);
      const drawn = Array.from(svg.querySelectorAll(".sw-orbit-label")).filter(node => (node as SVGElement).style.display !== "none");
      expect(drawn).toHaveLength(1);
      expect(drawn[0]?.querySelector("use")?.getAttribute("href")).toBe("#sw-logo-stripe");
      const links = Array.from(svg.querySelectorAll("a.sw-globe-link"));
      expect(links.map(link => link.getAttribute("href"))).toEqual(["/explore/stripe"]);
      const ibm = Array.from(svg.querySelectorAll(".sw-orbit-label")).find(node => node.querySelector("use")?.getAttribute("href") === "#sw-logo-ibm");
      expect((ibm as SVGElement).style.display).toBe("none");
      expect(ibm?.closest("a")).toBeNull();
      expect(ibm?.getAttribute("aria-hidden")).toBe("true");
    });

    it("says the names in the page's language", () => {
      const svg = drawing();
      linkGlobeCards(svg, { companies: "Empresas", jobsAt: "Empleos en {company}" }, () => {});
      expect(svg.getAttribute("aria-label")).toBe("Empresas");
      expect(svg.querySelector('a[data-company="ibm"]')?.getAttribute("aria-label")).toBe("Empleos en IBM");
    });
  });

  it("starts the motion after mount, pauses and resumes on the button, and cleans up", () => {
    const { getByTestId, unmount } = render(<Router><LandingMotionToggle /></Router>);
    const root = document.documentElement;
    expect(root.dataset.landingMotion).toBe("running");
    const button = getByTestId("landing-motion-toggle");
    expect(button.hasAttribute("hidden")).toBe(false);
    expect(button.textContent).toContain(GLOBAL_LANDING.pauseLabel);
    act(() => { fireEvent.click(button); });
    expect(root.dataset.landingMotion).toBe("paused");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.textContent).toContain(GLOBAL_LANDING.resumeLabel);
    act(() => { fireEvent.click(button); });
    expect(root.dataset.landingMotion).toBe("running");
    unmount();
    expect(root.dataset.landingMotion).toBeUndefined();
  });

  it("keeps every visible word of the header's home link in its name: BETA sits beside the link (BUG-2328)", () => {
    const { container } = render(<GoalLandingV9 />);
    const home = container.querySelector('.sw-header a[href="/"]');
    expect(home?.getAttribute("aria-label")).toBe("skipwait.me home");
    expect((home?.textContent ?? "").trim()).toBe("");
    expect(home?.querySelector("img")?.getAttribute("alt")).toBe("skipwait.me");
    const beta = container.querySelector(".sw-header .sw-beta");
    expect(beta?.textContent).toBe("BETA");
    expect(beta?.closest("a")).toBeNull();
    expect(beta?.parentElement?.classList.contains("sw-identity")).toBe(true);
  });

  it("names the motion control by exactly its visible words: the icon is an image, never a text glyph (BUG-2328)", () => {
    // axe label-content-name-mismatch: a Unicode glyph counts as visible text, so the visible label read
    // "\u2161 Pause motion" while the accessible name said "Pause motion". The icon must carry no text.
    const { getByTestId } = render(<Router><LandingMotionToggle /></Router>);
    const button = getByTestId("landing-motion-toggle");
    for (const expected of [GLOBAL_LANDING.pauseLabel, GLOBAL_LANDING.resumeLabel]) {
      expect(button.getAttribute("aria-label")).toBe(expected);
      expect((button.textContent ?? "").trim()).toBe(expected);
      expect(button.textContent).not.toMatch(/[\u2161\u25B7\u25B6\u23F8]/);
      const icon = button.querySelector(".sw-motion-glyph");
      expect(icon?.tagName.toLowerCase()).toBe("svg");
      expect(icon?.getAttribute("aria-hidden")).toBe("true");
      act(() => { fireEvent.click(button); });
    }
  });

  it("does not start motion when the visitor prefers reduced motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as typeof window.matchMedia;
    try {
      const { getByTestId } = render(<Router><LandingMotionToggle /></Router>);
      expect(document.documentElement.dataset.landingMotion).toBeUndefined();
      const control = getByTestId("landing-motion-toggle");
      expect(control).toHaveProperty("disabled", true);
      expect(control.textContent).toContain(GLOBAL_LANDING.reducedLabel);
    } finally {
      window.matchMedia = original;
    }
  });
});

// LANDING-link-first (D-508 (4)): "How it goes" in three drawings and the fair rules as five marks; the FAQ
// stays under the band as closed questions, so every answer is still in the page for people and agents (D-443).
describe("the band in pictures and the closed questions", () => {
  it("draws three steps with one caption each, the drawings hidden from screen readers", () => {
    const { container } = render(<GoalLandingV9 />);
    const steps = Array.from(container.querySelectorAll('[data-testid="global-landing-trust"] ol.sw-steps > li'));
    expect(steps.map(step => step.querySelector(".sw-step-caption")?.textContent)).toEqual([...GLOBAL_LANDING.storySteps]);
    for (const step of steps) expect(step.querySelector(".sw-step-art")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector('[data-testid="landing-step-art-decide"]')?.textContent).toBe(`${GLOBAL_LANDING.storyAccept}${GLOBAL_LANDING.storyPass}`);
  });

  it("opens one mark's line at a time", () => {
    const { container } = render(<GoalLandingV9 />);
    const group = container.querySelector('[data-testid="landing-fair-rules"]');
    expect(group?.getAttribute("role")).toBe("group");
    expect(group?.getAttribute("aria-label")).toBe(GLOBAL_LANDING.rulesLabel);
    expect(container.querySelector("#fair-rules")?.contains(group ?? null)).toBe(true);
    const mark = (id: string) => container.querySelector(`[data-testid="landing-fair-rule-${id}"]`) as HTMLDetailsElement;
    const press = (id: string) => act(() => { mark(id).open = true; fireEvent(mark(id), new Event("toggle")); });
    expect(GLOBAL_LANDING.rules.every(rule => !mark(rule.id).open && mark(rule.id).getAttribute("name") === "landing-fair-rules")).toBe(true);
    press("private");
    expect(mark("private").open).toBe(true);
    expect(mark("private").querySelector(".sw-mark-line")?.textContent).toBe(GLOBAL_LANDING.rules[1].line);
    press("unpaid");
    expect(mark("unpaid").open).toBe(true);
    expect(mark("private").open).toBe(false);
  });

  it("keeps every question on the page, closed, with its answer inside", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = servedLanding();
    for (const [source, scope] of [["mounted goal landing", container], ["crawler landing snapshot", doc.querySelector('[data-skipwait-snapshot="landing"]')]] as const) {
      const items = Array.from(scope?.querySelectorAll<HTMLDetailsElement>('details[data-testid="landing-faq-item"]') ?? []);
      expect(items.map(item => item.querySelector("summary h3")?.textContent), source).toEqual(HOME_FAQ.map(item => item.question));
      expect(items.map(item => item.querySelector(":scope > p")?.textContent), source).toEqual(HOME_FAQ.map(item => item.answer));
      expect(items.every(item => !item.hasAttribute("open")), source).toBe(true);
    }
  });
});

describe("global landing header section links (BUG-2381)", () => {
  // A same-page section link works only when the browser itself performs the navigation: it scrolls to the
  // section, moves the keyboard and screen-reader position there and records one Back step. A router link
  // answers the click with history.pushState, which changes the address and leaves the visitor where they were.
  const SECTION_LINKS = [
    { label: GLOBAL_LANDING.navHowItGoes, id: "how-it-goes" },
    { label: GLOBAL_LANDING.navFairRules, id: "fair-rules" },
  ] as const;
  const headerLink = (root: ParentNode, nav: string, label: string) => {
    const link = Array.from(root.querySelectorAll<HTMLAnchorElement>(`nav[aria-label="${nav}"] a`)).find(a => a.textContent === label);
    if (!link) throw new Error(`no "${label}" link in ${nav}`);
    return link;
  };

  // An unprevented click on a fragment link moves jsdom's own address; put it back for the next test.
  afterEach(() => { window.history.replaceState(null, "", "/"); });

  it.each(SECTION_LINKS)("leaves the desktop header's $label link to the browser, with its section on the page", ({ label, id }) => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalLandingV9 /></Router>);
    const link = headerLink(container, "Main navigation", label);
    expect(link.getAttribute("href")).toBe(`#${id}`);
    expect(container.querySelector(`#${id}`)).not.toBeNull();
    // fireEvent returns false when a handler cancelled the click; a cancelled click never scrolls.
    expect(fireEvent.click(link)).toBe(true);
    expect(memory.history).toEqual(["/"]);
  });

  it.each(SECTION_LINKS)("closes the phone menu on $label and still leaves the link to the browser", ({ label, id }) => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
    const menu = container.querySelector<HTMLDetailsElement>("details.sw-mobile-nav");
    if (!menu) throw new Error("no phone menu");
    menu.open = true;
    const link = headerLink(container, "Mobile navigation", label);
    expect(link.getAttribute("href")).toBe(`#${id}`);
    expect(container.querySelector(`#${id}`)).not.toBeNull();
    expect(fireEvent.click(link)).toBe(true);
    expect(menu.open).toBe(false);
    expect(memory.history).toEqual(["/"]);
  });

  it("keeps Give a referral an in-app move to the referrer's door", () => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalLandingV9 /></Router>);
    expect(fireEvent.click(headerLink(container, "Main navigation", GLOBAL_LANDING.navGiveReferral))).toBe(false);
    expect(memory.history?.at(-1)).toBe(REFER_DOOR_ROUTE);
  });

  it("serves the same section links and their sections in the initial HTML", () => {
    const doc = servedLanding();
    for (const { label, id } of SECTION_LINKS) {
      for (const nav of ["Main navigation", "Mobile navigation"]) expect(headerLink(doc, nav, label).getAttribute("href")).toBe(`#${id}`);
      expect(doc.getElementById(id)).not.toBeNull();
    }
  });
});

describe("the hero says when its intro has finished", () => {
  // LANDING-intro-state (owner, 23 Dec 2026): `data-landing-motion` is the ambient motion state and stays
  // "running" for as long as the globe's infinite drift loops run - QA measured it still running at 27.7s with
  // the page fully usable. Anything that needs "the intro is over" reads `data-landing-intro`, which clears when
  // the finite intro animations finish.
  it("is running while a finite intro animation plays, and clears when it finishes", async () => {
    let finish: () => void = () => {};
    const finished = new Promise<void>(resolve => { finish = resolve; });
    (document as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [{
      effect: { getComputedTiming: () => ({ iterations: 1 }) },
      finished,
    }];
    render(<Router><LandingHero /></Router>);
    const root = document.documentElement;
    expect(root.dataset.landingIntro).toBe("running");
    await act(async () => { finish(); await finished; await Promise.resolve(); });
    expect(root.dataset.landingIntro).toBeUndefined();
  });

  it("ignores the infinite ambient loops, so it does not wait on them", () => {
    (document as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [{
      effect: { getComputedTiming: () => ({ iterations: Infinity }) },
      finished: new Promise<void>(() => {}),
    }];
    render(<Router><LandingHero /></Router>);
    expect(document.documentElement.dataset.landingIntro).toBeUndefined();
  });

  it("clears on its cap even when an animation never reports finished", async () => {
    (document as unknown as { getAnimations: () => unknown[] }).getAnimations = () => [{
      effect: { getComputedTiming: () => ({ iterations: 1 }) },
      finished: new Promise<void>(() => {}),
    }];
    render(<Router><LandingHero /></Router>);
    const root = document.documentElement;
    expect(root.dataset.landingIntro).toBe("running");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4_100)); });
    expect(root.dataset.landingIntro).toBeUndefined();
  }, 10_000);
});

describe("the served landings carry the Language control (I18N-language-control, D-1300)", () => {
  const linksIn = (html: string) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const nav = doc.querySelector('nav[aria-label="Language"]');
    return nav ? Array.from(nav.querySelectorAll("a")).map(a => [(a.textContent ?? "").trim(), a.getAttribute("href"), a.getAttribute("lang")]) : [];
  };

  it("serves the English landing with links to /es and /pt-br", () => {
    expect(linksIn(landingIsland())).toEqual([
      ["español", "/es", "es"],
      ["Português (Brasil)", "/pt-br", "pt-BR"],
    ]);
  });

  it("serves the Spanish landing with links to / and /pt-br", () => {
    expect(linksIn(landingIsland("es"))).toEqual([
      ["English", "/", "en"],
      ["Português (Brasil)", "/pt-br", "pt-BR"],
    ]);
  });

  it("serves the Portuguese landing with links to / and /es", () => {
    expect(linksIn(landingIsland("pt-BR"))).toEqual([
      ["English", "/", "en"],
      ["español", "/es", "es"],
    ]);
  });
});
