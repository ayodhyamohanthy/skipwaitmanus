// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "./GoalLandingV9";
import { LANDING_HERO_MIRROR_SCRIPT, landingSnapshot } from "../../../scripts/prerender-public-pages";
import { LANDING_REFERRAL_COST, REFERRING_FREE_LINE } from "@shared/moneyCopy";
import {
  GOAL_LANDING_BAND_H2,
  GOAL_LANDING_BAND_LEAD,
  GOAL_LANDING_EMPLOYEE_H2,
  GOAL_LANDING_EMPLOYEE_LEAD,
  GOAL_LANDING_H1,
  GOAL_LANDING_HERO_LEAD,
  GOAL_LANDING_QUOTE,
  goalLandingFairRules,
  goalLandingSteps,
  goalLandingTrust,
} from "@shared/landingContent";

const flat = (text: string | null) => (text ?? "").replace(/\s+/g, "");

// The prerendered snapshot is the first paint on a slow or blocked bundle
// (the 2500ms failsafe reveals it): if it shows the pre-goal landing, visitors
// watch the old page swap out - the reported flash bug. These assertions pin
// the snapshot to the copy the released goal landing (GoalLandingV9) renders.
describe("landing first paint matches the goal page (D-048-fix-landing-load-flash)", () => {
  afterEach(() => cleanup());

  it("the snapshot's hero, band, quote and employee copy are the goal landing's", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const page = flat(container.textContent);
    const snap = flat(doc.querySelector("main")?.textContent ?? null);

    expect(flat(doc.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    expect(flat(container.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    for (const copy of [GOAL_LANDING_HERO_LEAD, GOAL_LANDING_BAND_H2, GOAL_LANDING_BAND_LEAD, GOAL_LANDING_QUOTE, GOAL_LANDING_EMPLOYEE_H2, GOAL_LANDING_EMPLOYEE_LEAD]) {
      expect(snap, `snapshot missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
      expect(page, `page missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
    }
  });

  it("the snapshot's band photo loads lazily, like the page's, so every route served this shell skips it on phones (BUG-2077)", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const attributes = (image: Element | null) => ["src", "alt", "width", "height", "loading", "decoding"].map(name => image?.getAttribute(name) ?? null);
    const snapshot = attributes(doc.querySelector('[data-testid="goal-v9-banner"]'));
    expect(snapshot).toEqual(attributes(container.querySelector('[data-testid="goal-v9-banner"]')));
    expect(snapshot.slice(4)).toEqual(["lazy", "async"]);
  });

  it("shows the current cost and allowance restrictions before JavaScript mounts", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const step = doc.querySelector("#how li:nth-child(2)")?.textContent ?? "";
    const rules = doc.querySelector("#rules")?.textContent ?? "";
    expect(step).toMatch(/cost before you send/i);
    expect(step).toMatch(/included.*monthly free.*purchased/i);
    expect(rules).toMatch(/only when a verified employee can see.*nothing while it waits/i);
    expect(rules).toMatch(/outside.*band.*only.*free allowance/i);
    expect(`${step} ${rules}`).not.toMatch(/\basks?\b|\bcredits?\b|costs the same|same amount|from 1 to 10/i);
  });

  it("the snapshot's steps, trust cards and fair rules are the builders the page renders", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const page = flat(container.textContent);
    const snap = flat(doc.querySelector("main")?.textContent ?? null);
    const costCopy = LANDING_REFERRAL_COST;
    for (const step of goalLandingSteps(costCopy)) {
      expect(snap, `snapshot missing step: ${step.title}`).toContain(flat(step.title));
      expect(snap, `snapshot missing step body: ${step.title}`).toContain(flat(step.body));
      expect(page, `page missing step: ${step.title}`).toContain(flat(step.title));
      expect(page, `page missing step body: ${step.title}`).toContain(flat(step.body));
    }
    for (const item of goalLandingTrust(costCopy)) {
      expect(snap, `snapshot missing trust: ${item.title}`).toContain(flat(item.title));
      expect(snap, `snapshot missing trust body: ${item.title}`).toContain(flat(item.body));
      expect(page, `page missing trust: ${item.title}`).toContain(flat(item.title));
      expect(page, `page missing trust body: ${item.title}`).toContain(flat(item.body));
    }
    for (const rule of goalLandingFairRules(costCopy)) {
      expect(snap, `snapshot missing rule: ${rule.slice(0, 40)}`).toContain(flat(rule));
      expect(page, `page missing rule: ${rule.slice(0, 40)}`).toContain(flat(rule));
    }
  });

  it("mounting keeps a query typed into the snapshot's no-JS form, with focus", () => {
    const w = window as { __swLandingQuery?: string; __swLandingFocus?: boolean };
    w.__swLandingQuery = "acme";
    w.__swLandingFocus = true;
    const { container } = render(<GoalLandingV9 />);
    const input = container.querySelector('input[placeholder="Search companies"]') as HTMLInputElement;
    expect(input.value).toBe("acme");
    expect(document.activeElement).toBe(input);
    delete w.__swLandingQuery;
    delete w.__swLandingFocus;
  });

  it("the snapshot's no-JS form is a working GET to /explore and keeps typed input across mount", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const form = doc.querySelector('form[action="/explore"][method="get"]');
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="q"]')).not.toBeNull();
    expect(form?.querySelector('button[type="submit"]')).not.toBeNull();
    // The snapshot mirrors typed input + focus into globals the mounted page reads.
    expect(landingSnapshot([])).toContain("__swLandingQuery");
    expect(landingSnapshot([])).toContain("__swLandingFocus");
  });

  // BUG-1989: on a slow phone the live check found no usable primary action on "/" at all. The mounted page
  // replaced the snapshot's search input (type="search") with an untyped one, and its one black commit carried
  // no data-g-primary mark, so after mount the landing had no next step a person, a screen reader or an agent
  // could identify. Both paints now carry the same marked commit and the same working GET form.
  it("marks the hero's one black commit and search field the same way before and after mount", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    for (const [source, scope] of [["mounted goal landing", container], ["crawler landing snapshot", doc.querySelector("main")]] as const) {
      const primaries = Array.from(scope?.querySelectorAll('[data-g-primary="true"]') ?? []);
      expect(primaries, source).toHaveLength(1);
      expect(primaries[0]?.matches('button[type="submit"]'), source).toBe(true);
      expect(flat(primaries[0]?.textContent ?? null), source).toContain("Search");
      const form = primaries[0]?.closest("form");
      expect(form?.getAttribute("action"), source).toBe("/explore");
      expect(form?.getAttribute("method"), source).toBe("get");
      expect(form?.querySelector('input[type="search"][name="q"]'), source).not.toBeNull();
    }
  });

  it("mounting keeps the scroll position the visitor reached on the snapshot", () => {
    const w = window as { __swLandingScrollY?: number };
    w.__swLandingScrollY = 600;
    const spy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<GoalLandingV9 />);
    expect(spy).toHaveBeenCalledWith(0, 600);
    expect(w.__swLandingScrollY).toBe(0);
    spy.mockRestore();
    delete w.__swLandingScrollY;
  });

  it("the snapshot tracks pre-mount scroll for the mounted page", () => {
    expect(landingSnapshot([])).toContain("__swLandingScrollY");
  });

  // PR #2047 (CodeQL js/bad-code-sanitization): the hero's inline mirror script moved out of the hero markup
  // template into LANDING_HERO_MIRROR_SCRIPT. The generated landing must be unchanged: the exact script, once,
  // in the same place (right after the explore note and the referrer link, before the beta notice), in both layouts.
  it("keeps the hero's mirror script exactly once and in place after it moved into its own constant", () => {
    expect(LANDING_HERO_MIRROR_SCRIPT.startsWith("<script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.endsWith("</script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.match(/<\/script/g)).toHaveLength(1);
    for (const html of [landingSnapshot([]), landingSnapshot([], true)]) {
      expect(html.split(LANDING_HERO_MIRROR_SCRIPT)).toHaveLength(2);
      expect(html).toMatch(/Explore before signing in\.<\/p><a[^>]*data-testid="landing-referrer-link"[\s\S]*?<\/a><\/div><script>\(function\(\)\{var i=document\.querySelector\('\[data-skipwait-snapshot="landing"\] input\[name="q"\]'\)/);
      expect(html).toContain(`${LANDING_HERO_MIRROR_SCRIPT}<div class="mt-3"><p class="mt-3 text-g-meta text-g-ink-3" data-testid="beta-notice-line">`);
    }
  });

  it("prints no definition-list FAQ or pre-goal copy, with one H1 for the whole document", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([], true), "text/html");
    expect(doc.querySelector("dl")).toBeNull();
    expect(doc.querySelector('[data-testid="landing-desktop-snapshot"]')?.querySelectorAll("h1").length).toBe(1);
    expect(doc.querySelector('[data-skipwait-snapshot="landing-mobile"]')?.querySelectorAll("h1").length).toBe(0);
    expect(doc.querySelectorAll("h1").length).toBe(1);
    expect(flat(doc.querySelector("main")?.textContent ?? null)).not.toContain("INTRODUCINGSKIPWAIT.ME");
  });

  it("keeps the mounted landing and crawler snapshot honest without fetching public activity", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(<GoalLandingV9 />);
      const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
      const availability = /open to referral requests?|available referrers?|availability|people at these companies|open doors? at launch/i;
      for (const { source, copy } of [
        { source: "mounted goal landing", copy: container.textContent ?? "" },
        { source: "crawler landing snapshot", copy: doc.querySelector("main")?.textContent ?? "" },
      ]) {
        expect(copy, source).toContain(GOAL_LANDING_H1);
        expect(copy, source).not.toMatch(availability);
        expect(copy, source).not.toMatch(/referral requests accepted/i);
        // D-055 keeps referring free; only the two explicit referrer-qualified
        // phrases are exempt from the ban on unconditional seeker claims.
        expect(copy, source).toContain(REFERRING_FREE_LINE);
        expect(copy, source).not.toMatch(/Referrals are free|free\.\s*Always|(?<!Referring is )always free(?! for referrers)|Free job referrals/i);
        expect(copy, source).not.toMatch(/candidates placed|hires|success stories|testimonials/i);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
