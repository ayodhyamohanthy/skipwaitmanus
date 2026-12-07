// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "./GoalLandingV9";
import { LANDING_HERO_MIRROR_SCRIPT, landingSnapshot } from "../../../scripts/prerender-public-pages";
import { GLOBAL_LANDING, GOAL_LANDING_H1 } from "@shared/landingContent";
import { SEARCH_QUERY_MAX } from "@shared/search";

const flat = (text: string | null) => (text ?? "").replace(/\s+/g, "");
type LandingHandoff = {
  __swLandingQuery?: string; __swLandingFocus?: boolean; __swLandingScrollY?: number;
  __swLandingSelectionStart?: number; __swLandingSelectionEnd?: number;
};
const boot: Window & LandingHandoff = window;

function createSnapshotMirror(enabled: boolean, configure?: (view: Window) => void) {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  try {
    const doc = iframe.contentDocument;
    const view = doc?.defaultView;
    if (!doc || !view) throw new Error("Snapshot iframe document is missing");
    // innerHTML leaves scripts inert; run only the exact generated mirror in its own realm.
    doc.body.innerHTML = landingSnapshot([], enabled);
    const script = Array.from(doc.scripts).find(entry => entry.outerHTML === LANDING_HERO_MIRROR_SCRIPT);
    if (!script?.textContent) throw new Error("Generated snapshot mirror script is missing");
    configure?.(view);
    view.Function("window", "document", script.textContent).call(view, view, doc);
    const mirror: typeof view & LandingHandoff = view;
    return { window: mirror, remove: () => iframe.remove() };
  } catch (error) {
    iframe.remove();
    throw error;
  }
}

function createScrollMirror(initialY = 0, fallbackY = 0) {
  let scrollY = initialY;
  const readScrollY = vi.fn(() => scrollY);
  const readPageYOffset = vi.fn(() => fallbackY);
  const frames: FrameRequestCallback[] = [];
  const dom = createSnapshotMirror(true, view => {
    Object.defineProperties(view, {
      scrollY: { configurable: true, get: readScrollY },
      pageYOffset: { configurable: true, get: readPageYOffset },
      requestAnimationFrame: { configurable: true, value: (callback: FrameRequestCallback) => frames.push(callback) },
    });
  });
  return { ...dom, frames, readScrollY, readPageYOffset, setScroll: (value: number) => { scrollY = value; } };
}

// The prerendered snapshot is the first paint on a slow or blocked bundle
// (the 2500ms failsafe reveals it): if it shows the pre-goal landing, visitors
// watch the old page swap out - the reported flash bug. These assertions pin
// the snapshot to the copy the released goal landing (GoalLandingV9) renders.
describe("landing first paint matches the goal page (D-048-fix-landing-load-flash)", () => {
  afterEach(() => {
    cleanup();
    delete boot.__swLandingQuery;
    delete boot.__swLandingFocus;
    delete boot.__swLandingScrollY;
    delete boot.__swLandingSelectionStart;
    delete boot.__swLandingSelectionEnd;
  });

  it("the snapshot's header, hero, story band, FAQ and footer copy are the goal landing's", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    const page = flat(container.textContent);
    const snap = flat(doc.querySelector('[data-skipwait-snapshot="landing"]')?.textContent ?? null);

    expect(flat(doc.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    expect(flat(container.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    for (const copy of [
      GLOBAL_LANDING.eyebrow,
      GLOBAL_LANDING.support,
      ...GLOBAL_LANDING.choice,
      GLOBAL_LANDING.beforeSignin,
      ...GLOBAL_LANDING.qualifier,
      GLOBAL_LANDING.storyEyebrow,
      ...GLOBAL_LANDING.storyH2,
      ...GLOBAL_LANDING.steps.flatMap(step => [step.title, step.body]),
      GLOBAL_LANDING.fairH3,
      ...GLOBAL_LANDING.fairParagraphs,
      ...GLOBAL_LANDING.faq.flatMap(entry => [entry.question, entry.answer]),
    ]) {
      expect(snap, `snapshot missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
      expect(page, `page missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
    }
    // The concept header: plain BETA tag, the three nav entries, the outlined Sign in.
    for (const label of ["How it goes", "Fair rules", "Give a referral", "Sign in", "BETA"]) {
      expect(snap, `snapshot header missing: ${label}`).toContain(flat(label));
      expect(page, `page header missing: ${label}`).toContain(flat(label));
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

  it.each([true, false])("hands a 200-character query, focus and numeric selection from the snapshot to React (switch %s)", enabled => {
    const dom = createSnapshotMirror(enabled);
    try {
      const input = dom.window.document.querySelector('input[name="q"]');
      if (!(input instanceof dom.window.HTMLInputElement)) throw new Error("Snapshot search input is missing");
      const mirror: typeof dom.window & LandingHandoff = dom.window;
      expect(mirror.__swLandingSelectionStart).toBeUndefined();
      expect(mirror.__swLandingSelectionEnd).toBeUndefined();
      const query = "https://careers.example/".padEnd(SEARCH_QUERY_MAX, "a");
      expect(query).toHaveLength(200);
      expect(input.maxLength).toBe(SEARCH_QUERY_MAX);
      input.value = query;
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      input.focus();
      input.setSelectionRange(6, 17);
      input.dispatchEvent(new dom.window.Event("select"));
      expect([mirror.__swLandingSelectionStart, mirror.__swLandingSelectionEnd]).toEqual([6, 17]);
      Object.assign(boot, { __swLandingQuery: mirror.__swLandingQuery, __swLandingFocus: mirror.__swLandingFocus,
        __swLandingSelectionStart: mirror.__swLandingSelectionStart, __swLandingSelectionEnd: mirror.__swLandingSelectionEnd });
      const { getByRole } = render(<GoalLandingV9 phoneLanding={enabled} />);
      const mounted = getByRole("searchbox", { name: "Search by company, job title or job link" });
      if (!(mounted instanceof HTMLInputElement)) throw new Error("Mounted search input is missing");
      expect(mounted.value).toBe(query);
      expect(document.activeElement).toBe(mounted);
      expect([mounted.selectionStart, mounted.selectionEnd]).toEqual([6, 17]);
      expect(boot.__swLandingFocus).toBe(false);
      expect(boot.__swLandingSelectionStart).toBeUndefined();
      expect(boot.__swLandingSelectionEnd).toBeUndefined();
    } finally { dom.remove(); }
  });

  it.each([true, false])("tracks selection-only changes from focus, arrows, pointer and selection events (switch %s)", enabled => {
    const dom = createSnapshotMirror(enabled);
    try {
      const input = dom.window.document.querySelector('input[name="q"]');
      if (!(input instanceof dom.window.HTMLInputElement)) throw new Error("Snapshot search input is missing");
      const mirror: typeof dom.window & LandingHandoff = dom.window;
      input.value = "Stripe product engineer";
      input.dispatchEvent(new dom.window.Event("input"));
      input.focus();
      ["focus", "select", "keyup", "pointerup", "click", "selectionchange"].forEach((event, index) => {
        input.setSelectionRange(index, index + 3);
        if (event === "selectionchange") dom.window.document.dispatchEvent(new dom.window.Event(event));
        else if (event === "keyup") input.dispatchEvent(new dom.window.KeyboardEvent(event, { key: "ArrowLeft" }));
        else input.dispatchEvent(new dom.window.Event(event));
        expect([mirror.__swLandingSelectionStart, mirror.__swLandingSelectionEnd], event).toEqual([index, index + 3]);
        expect(mirror.__swLandingQuery).toBe(input.value);
      });
      Object.defineProperty(input, "selectionStart", { get: () => null });
      Object.defineProperty(input, "selectionEnd", { get: () => null });
      input.dispatchEvent(new dom.window.Event("input"));
      expect(mirror.__swLandingSelectionStart).toBeUndefined();
      expect(mirror.__swLandingSelectionEnd).toBeUndefined();
    } finally { dom.remove(); }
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

  // BUG-1989: on a slow phone the live check found no usable primary action on "/" at all. Both paints carry
  // the same marked commit and the same working GET form.
  it("marks the hero's one black commit and search field the same way before and after mount", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    for (const [source, scope] of [["mounted goal landing", container], ["crawler landing snapshot", doc.querySelector('[data-skipwait-snapshot="landing"]')]] as const) {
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

  it.each([[600, 0], [0, 420]])("captures parser-restored scroll without scheduling a frame (%i, %i)", (initialY, fallbackY) => {
    const dom = createScrollMirror(initialY, fallbackY);
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      expect(dom.readScrollY).not.toHaveBeenCalled();
      expect(dom.readPageYOffset).not.toHaveBeenCalled();
      expect(dom.window.__swLandingScrollY).toBeUndefined();
      expect(dom.frames).toHaveLength(0);
      dom.window.document.dispatchEvent(new dom.window.Event("readystatechange"));
      expect(dom.window.__swLandingScrollY).toBe(initialY || fallbackY);
      boot.__swLandingScrollY = dom.window.__swLandingScrollY;
      render(<GoalLandingV9 />);
      expect(scrollTo).toHaveBeenCalledWith(0, initialY || fallbackY);
      expect(boot.__swLandingScrollY).toBe(0);
    } finally { scrollTo.mockRestore(); dom.remove(); }
  });

  it("captures actual scroll events without scheduling an initial frame", () => {
    const dom = createScrollMirror();
    try {
      expect(dom.frames).toHaveLength(0);
      dom.setScroll(360);
      dom.window.dispatchEvent(new dom.window.Event("scroll"));
      expect(dom.window.__swLandingScrollY).toBe(360);
      dom.setScroll(720);
      dom.window.dispatchEvent(new dom.window.Event("scroll"));
      expect(dom.window.__swLandingScrollY).toBe(720);
      dom.setScroll(0);
      dom.window.dispatchEvent(new dom.window.Event("scroll"));
      expect(dom.window.__swLandingScrollY).toBe(0);
    } finally { dom.remove(); }
  });

  it("captures existing restoration at parser completion without scheduling a frame", () => {
    const dom = createScrollMirror(480);
    try {
      expect(dom.frames).toHaveLength(0);
      dom.window.document.dispatchEvent(new dom.window.Event("readystatechange"));
      expect(dom.readScrollY).toHaveBeenCalledOnce();
      expect(dom.window.__swLandingScrollY).toBe(480);
      expect(dom.frames).toHaveLength(0);
    } finally { dom.remove(); }
  });

  it("captures later pageshow restoration without needing a scroll event", () => {
    const dom = createScrollMirror();
    try {
      expect(dom.frames).toHaveLength(0);
      expect(dom.window.__swLandingScrollY).toBeUndefined();
      dom.setScroll(540);
      dom.window.dispatchEvent(new dom.window.Event("pageshow"));
      expect(dom.window.__swLandingScrollY).toBe(540);
    } finally { dom.remove(); }
  });

  it("leaves consumed scroll state untouched when lifecycle callbacks outlive the snapshot", () => {
    const dom = createScrollMirror(600);
    try {
      dom.window.dispatchEvent(new dom.window.Event("scroll"));
      expect(dom.window.__swLandingScrollY).toBe(600);
      dom.window.document.body.replaceChildren();
      dom.window.__swLandingScrollY = 0;
      const reads = dom.readScrollY.mock.calls.length;
      dom.setScroll(900);
      dom.window.dispatchEvent(new dom.window.Event("scroll"));
      dom.window.dispatchEvent(new dom.window.Event("pageshow"));
      dom.window.document.dispatchEvent(new dom.window.Event("readystatechange"));
      expect(dom.readScrollY).toHaveBeenCalledTimes(reads);
      expect(dom.window.__swLandingScrollY).toBe(0);
    } finally { dom.remove(); }
  });

  // PR #2047 (CodeQL js/bad-code-sanitization): the hero's inline mirror script lives in
  // LANDING_HERO_MIRROR_SCRIPT. The generated landing must carry the exact script, once.
  it("keeps the hero's mirror script exactly once", () => {
    expect(LANDING_HERO_MIRROR_SCRIPT.startsWith("<script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.endsWith("</script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.match(/<\/script/g)).toHaveLength(1);
    for (const html of [landingSnapshot([], false), landingSnapshot([], true)]) {
      expect(html.split(LANDING_HERO_MIRROR_SCRIPT)).toHaveLength(2);
    }
  });

  it.each([true, false])("prints one responsive tree with unique IDs and one labelled native search (switch %s)", enabled => {
    const doc = new DOMParser().parseFromString(landingSnapshot([], enabled), "text/html");
    expect(doc.querySelector("dl")).toBeNull();
    expect(doc.querySelector('[data-testid="landing-desktop-snapshot"]')).toBeNull();
    expect(doc.querySelector('[data-skipwait-snapshot="landing-mobile"]')).toBeNull();
    expect(doc.querySelectorAll('[data-skipwait-snapshot="landing"]')).toHaveLength(1);
    expect(doc.querySelectorAll(".sw-landing")).toHaveLength(1);
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelectorAll('form[action="/explore"][method="get"]')).toHaveLength(1);
    expect(doc.querySelectorAll('input[type="search"][name="q"]')).toHaveLength(1);
    expect(doc.querySelectorAll('label[for="landing-company-search"]')).toHaveLength(1);
    expect(doc.querySelector('label[for="landing-company-search"]')?.textContent).toBe("Search by company, job title or job link");
    const ids = Array.from(doc.querySelectorAll("[id]"), element => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    const slot = doc.querySelector('[data-testid="hero-logo-slot"]');
    for (const symbol of Array.from(slot?.querySelectorAll("symbol") ?? [])) expect(symbol.id).toMatch(/^sw-hero-/);
    for (const use of Array.from(slot?.querySelectorAll("use") ?? [])) {
      expect(slot?.querySelectorAll(`[id="${use.getAttribute("href")?.slice(1)}"]`)).toHaveLength(1);
    }
    expect(flat(doc.querySelector('[data-skipwait-snapshot="landing"]')?.textContent ?? null)).not.toContain("INTRODUCINGSKIPWAIT.ME");
  });

  it("keeps the mounted landing and crawler snapshot honest without fetching public activity", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(<GoalLandingV9 />);
      const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
      const availability = /open to referral requests?|available referrers?|people at these companies|open doors? at launch/i;
      for (const { source, copy } of [
        { source: "mounted goal landing", copy: container.textContent ?? "" },
        { source: "crawler landing snapshot", copy: doc.querySelector('[data-skipwait-snapshot="landing"]')?.textContent ?? "" },
      ]) {
        expect(copy, source).toContain(GLOBAL_LANDING.h1Lines[0]);
        expect(copy, source).not.toMatch(availability);
        expect(copy, source).not.toMatch(/referral requests accepted/i);
        expect(copy, source).not.toMatch(/Referrals are free|free\.\s*Always|(?<!Referring is )always free(?! for referrers)|Free job referrals/i);
        expect(copy, source).not.toMatch(/candidates placed|hires|success stories|testimonials/i);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
