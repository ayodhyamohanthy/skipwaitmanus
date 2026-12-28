/**
 * PERF-hero-static-island: the hero island paints from the prerendered HTML and React never re-renders
 * it, so the interactive pieces that need JavaScript are attached to it afterwards, in place, instead of
 * replacing it: the globe art (idle-fetched, as before), the rotating wordmarks (only companies with a
 * verified referrer today, D-592) and the motion control that drives both. The heading and the search
 * field are never touched, so exactly one h1 and one search input stay on the page, and the hero works
 * with JavaScript off through the island's own GET form.
 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Router } from "wouter";
import { LANDING_GLOBE_COMPANIES, LANDING_WORDMARKS_PATH, SEARCH_TRY_CHIPS, SEARCH_TRY_LABEL, landingWordmarksResponseSchema } from "@shared/landingContent";
import { landingContentFor } from "@shared/landingLocales";
import { LandingContentProvider, useLandingContent } from "@/lib/landingLocale";
import { readJobLink } from "@/lib/jobLink/readJobLink";
import type { LandingLocaleCode } from "@shared/landingContent";
import { LandingMotionToggle } from "./GlobalLandingHero";
import { applyGlobePresence, linkGlobeCards } from "./LandingGlobe";
import { modeOfText } from "./useLandingBar";

const HOLD_MS = 2500;
const TRANSITION_MS = 220;

function islandLocale(path: string): LandingLocaleCode {
  if (path === "/es") return "es";
  if (path === "/pt-br") return "pt-BR";
  return "en";
}

/** Move inside the app without a page load; the globe's cards are real links, so a new-tab press is left alone. */
function navigate(href: string): void {
  try {
    window.history.pushState(null, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  } catch {
    window.location.assign(href);
  }
}

/** Only the companies the public presence read answers `present` for are drawn (D-592). */
async function readPresentWordmarks(): Promise<readonly string[] | null> {
  try {
    const response = await fetch(LANDING_WORDMARKS_PATH, { method: "GET", credentials: "omit", headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const parsed = landingWordmarksResponseSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return parsed.data.wordmarks.filter(item => item.present).map(item => item.slug);
  } catch {
    return null;
  }
}

function fillGlobe(art: HTMLElement, present: readonly string[], labels: { companies: string; jobsAt: string }): void {
  const draw = () => {
    fetch("/brand/landing/globe.svg")
      .then(response => (response.ok ? response.text() : ""))
      .then(markup => {
        if (!markup) return;
        art.innerHTML = markup;
        const svg = art.querySelector("svg");
        if (!svg) return;
        applyGlobePresence(svg, present);
        linkGlobeCards(svg, labels, navigate, present);
        art.parentElement?.setAttribute("data-art", "true");
      })
      .catch(() => {});
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number }).requestIdleCallback;
  if (typeof idle === "function") idle(draw, { timeout: 1500 });
  else window.setTimeout(draw, 1);
}

/** Rotate the wordmarks the slot already holds; the neutral text goes once a company with a referrer is known. */
function rotateWordmarks(slot: HTMLElement, present: readonly string[]): void {
  const marks = Array.from(slot.querySelectorAll<SVGElement>(".sw-company-wordmark"));
  const rotating = present.filter(slug => marks.some(mark => mark.dataset.company === slug));
  if (rotating.length === 0) return;
  slot.querySelector(".sw-company-name")?.remove();
  let turn = 0;
  const show = () => {
    const active = rotating[turn % rotating.length];
    for (const mark of marks) mark.classList.toggle("sw-active", mark.dataset.company === active);
  };
  show();
  window.setInterval(() => {
    const root = document.documentElement;
    if (root.dataset.landingMotion !== "running" || root.dataset.landingAway) return;
    turn += 1;
    show();
  }, HOLD_MS + TRANSITION_MS);
}

/** The search words the island bar holds, or "" when the field is empty or holds a job link. */
function islandSearchQuery(input: HTMLInputElement): string {
  const value = input.value;
  return modeOfText(value, readJobLink(value)) === "search" ? value.trim() : "";
}

/**
 * SEARCH-try-chips (D-758): the prerendered island's bar is a plain GET form, so the Try: presets are
 * attached to it here from the same SEARCH_TRY_CHIPS list the mounted landing uses. They appear only
 * while the field holds search words (never a job link) and open each preset's destination.
 */
export function IslandTryChips({ input }: { input: HTMLInputElement }) {
  const { global: copy } = useLandingContent();
  const [query, setQuery] = useState(() => islandSearchQuery(input));
  useEffect(() => {
    const sync = () => setQuery(islandSearchQuery(input));
    input.addEventListener("input", sync);
    input.addEventListener("change", sync);
    sync();
    return () => {
      input.removeEventListener("input", sync);
      input.removeEventListener("change", sync);
    };
  }, [input]);
  if (!query || !copy.tryChips) return null;
  return (
    <div role="group" aria-label={copy.tryLabel ?? "Try a search"} data-testid="landing-try-chips" className="mt-3 flex flex-wrap items-center gap-2">
      <span aria-hidden="true" className="text-g-meta text-g-ink-3">{SEARCH_TRY_LABEL}</span>
      {copy.tryChips.map((label, index) => {
        const chip = SEARCH_TRY_CHIPS.find(item => item.label === label) ?? SEARCH_TRY_CHIPS[index];
        return chip ? (
          <button key={label} type="button" className="g-hit inline-flex h-8 items-center rounded-g-control border border-g-hairline bg-g-surface px-3 text-g-label font-medium text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover" onClick={() => navigate(chip.href)}>{label}</button>
        ) : null;
      })}
    </div>
  );
}

export function mountHeroIslandWidgets(): void {
  if (typeof document === "undefined") return;
  const island = document.getElementById("sw-hero-island");
  if (!island) return;
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const content = landingContentFor(islandLocale(path));
  const motion = document.getElementById("sw-island-motion");
  if (motion) {
    // The motion control is the only piece with no static markup of its own: it is hidden until the page
    // can honour it, and it owns the state the globe's drift and the wordmark rotation both read.
    createRoot(motion).render(
      <Router ssrPath={path}>
        <LandingContentProvider value={content}>
          <LandingMotionToggle />
        </LandingContentProvider>
      </Router>,
    );
  }
  const chips = document.getElementById("sw-island-try-chips");
  const input = island.querySelector<HTMLInputElement>("[data-sw-bar-input]");
  if (chips && input) {
    createRoot(chips).render(
      <LandingContentProvider value={content}>
        <IslandTryChips input={input} />
      </LandingContentProvider>,
    );
  }
  const art = document.getElementById("sw-island-globe-art");
  const slot = document.getElementById("sw-island-wordmarks");
  if (!art && !slot) return;
  const labels = { companies: content.global.globeCompaniesLabel, jobsAt: content.global.globeJobsAt };
  void readPresentWordmarks().then(present => {
    const slugs = present ?? [];
    if (art) fillGlobe(art, slugs, labels);
    if (slot) rotateWordmarks(slot, slugs);
  });
}
