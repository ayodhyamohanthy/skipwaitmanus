import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { MouseEvent } from "react";
import { Link, useLocation } from "wouter";
import { Pause, Play } from "lucide-react";
import { isDeliberateLink } from "@/lib/jobLink/readJobLink";
import { saveAskPrefill } from "@/lib/askPrefill";
import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { SEARCH_TRY_CHIPS, SEARCH_TRY_LABEL } from "@shared/landingContent";
import { useLandingContent } from "@/lib/landingLocale";
import { HeroLogoSlot, useLandingWordmarks } from "./HeroLogoSlot";
import { LandingBar } from "./LandingBar";
import { LandingGlobe } from "./LandingGlobe";
import { pickForLink } from "./linkPick";
import { useGlobalPaste } from "./useGlobalPaste";
import { requestFormHref, searchHref, useLandingBar } from "./useLandingBar";

/**
 * The global landing's header and hero, matching the owner's approved concept (Dec 7 2026): the 101px
 * header with the plain BETA tag, "Give a referral" nav and the outlined Sign in; the two-line h1 with the
 * wordmark slot; the globe; and the hero footer with the qualifier line and the motion control.
 * Since LANDING-link-first (D-508, owner, Dec 10 2026: "prioritize url pasting for referral", "i want next
 * to 0 text and visual") the hero holds one field for titles and direct job links, a pasted
 * link's company finishes the heading, and the eyebrow and the two support lines are gone.
 * The same pieces render in GoalLandingV9, GoalMobileLanding and the prerendered snapshot, so the three
 * cannot drift. Both referral actions point at /refer (REFER-door, D-508 (2), D-511): the referrer meets the
 * policy question and the five employer-rules points before any work email, and /refer opens the unchanged
 * work-email sign-in through referrerSignInHref() (D-030, founder-locked).
 */

function navLinks(copy: { navHowItGoes: string; navFairRules: string; navPricing: string; navPlans: string; navGiveReferral: string }): ReadonlyArray<{ href: string; label: string; referrer?: boolean }> {
  return [
    { href: "#how-it-goes", label: copy.navHowItGoes },
    { href: "#fair-rules", label: copy.navFairRules },
    // SCORECARD-nav-shell (21 Dec 2026): Pricing and Plans were footer-only, so a phone visitor on
    // the landing could not reach the price at all. They are the page's own words in each locale.
    { href: "/pricing", label: copy.navPricing },
    { href: "/plans", label: copy.navPlans },
    { href: REFER_DOOR_ROUTE, label: copy.navGiveReferral, referrer: true },
  ];
}

/**
 * BUG-2381: "How it goes" and "Fair rules" are sections of this same page. A router Link answers the click
 * with history.pushState, which changes the hash and never runs the browser's own fragment navigation, so
 * the page stayed where it was. A plain anchor leaves the click to the browser: it scrolls to the section
 * (smoothly, or at once under reduced motion, per index.css), moves the keyboard and screen-reader position
 * there and records one Back step. The markup is the same as the snapshot's, which already worked.
 */
function navLink(link: { href: string; label: string; referrer?: boolean }, onClick?: (event: MouseEvent<HTMLAnchorElement>) => void) {
  if (link.href.startsWith("#")) {
    return (
      <a key={link.label} href={link.href} onClick={onClick}>
        {link.label}
      </a>
    );
  }
  return (
    <Link key={link.label} href={link.href} onClick={onClick}>
      {link.label}
    </Link>
  );
}

export function LandingHeader() {
  const { global: copy } = useLandingContent();
  const links = navLinks(copy);
  const closeMenu = (event: MouseEvent<HTMLAnchorElement>) => {
    const menu = event.currentTarget.closest("details");
    if (menu) menu.open = false;
  };
  return (
    <header className="sw-width sw-header">
      {/* BETA sits beside the home link, not inside it: inside, it was visible text missing from the link's
          name "skipwait.me home" (axe label-content-name-mismatch, BUG-2328), unlike every other logo link. */}
      <div className="sw-identity">
        <Link href="/" className="sw-identity-link" aria-label="skipwait.me home">
          <img className="sw-brand" src="/brand/lockup.svg" alt="skipwait.me" width="204" height="34" />
        </Link>
        <span className="sw-beta">BETA</span>
      </div>
      <div className="sw-header-actions">
        <nav className="sw-navigation" aria-label="Main navigation">{links.map(link => navLink(link))}</nav>
        <details className="sw-mobile-nav">
          <summary>{copy.menuLabel}</summary>
          <nav className="sw-mobile-links" aria-label="Mobile navigation">{links.map(link => navLink(link, closeMenu))}</nav>
        </details>
        <Link href="/sign-in" className="sw-sign-in">{copy.signIn}</Link>
      </div>
    </header>
  );
}

/**
 * REGISTRATION-door (D-709): the landing had no account door for a new visitor — the header's only
 * account control is "Sign in", which reads as a door for people who already have an account. This
 * is that door, in the hero's own action-helper row, pointing at the same seeker side of /sign-in
 * so there is one signup flow, not a second one.
 */
export function LandingCreateAccountLink({ className = "" }: { className?: string }) {
  const { global: copy } = useLandingContent();
  return (
    <Link href="/sign-in" data-testid="landing-create-account" className={`sw-referrer-link ${className}`}>
      {copy.createAccountLink}
    </Link>
  );
}

export function LandingReferrerLink({ className = "" }: { className?: string }) {
  const { global: copy } = useLandingContent();
  return (
    <Link href={REFER_DOOR_ROUTE} data-testid="landing-referrer-link" className={`sw-referrer-link ${className}`}>
      {copy.referrerLink} <span className="sw-arrow" aria-hidden="true">&rarr;</span>
    </Link>
  );
}

/** What the prerendered snapshot's inline script recorded before the bundle mounted (scripts/prerender-public-pages.tsx). */
type BootWindow = { __swLandingQuery?: string; __swLandingFocus?: boolean };
const boot = () => (typeof window === "undefined" ? {} : window) as BootWindow;

type Connection = { saveData?: boolean };
type MotionState = "pre" | "running" | "paused" | "reduced" | "saver";

/**
 * LANDING-intro-state (owner, 23 Dec 2026): `data-landing-motion` is the ambient motion STATE - "running" or
 * "paused", which the footer's pause control and index.css both depend on - so it stays "running" for as long as
 * the globe's drift loops run, and that is forever by design. Anything that needs "the intro has finished" must
 * read a signal that means exactly that, so this sets `data-landing-intro="running"` while the hero's finite
 * intro animations (sw-globe-in, sw-settle) are still playing and removes it when the last of them finishes.
 *
 * QA measured the difference on live 23 Dec: at 27.7s `sw-settle` and `sw-globe-in` were finished while
 * `sw-earth-drift` and `sw-orbit-drift` were still going, so a reader of `data-landing-motion` waits forever on
 * a page that is fully usable. The cap is a floor, not a deadline: if `getAnimations` is missing or an animation
 * never reports finished, the attribute still clears, because a state that can stick is the bug this exists for.
 */
const INTRO_CLEAR_CAP_MS = 4_000;
function useLandingIntroState() {
  useEffect(() => {
    const root = document.documentElement;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false) return undefined;
    root.dataset.landingIntro = "running";
    const clear = () => { delete root.dataset.landingIntro; };
    const finite = (document.getAnimations?.() ?? []).filter(animation => {
      const timing = animation.effect?.getComputedTiming?.();
      return timing ? timing.iterations !== Infinity : false;
    });
    let live = finite.length;
    if (!live) clear();
    for (const animation of finite) animation.finished.then(() => { live -= 1; if (live <= 0) clear(); }, () => { live -= 1; if (live <= 0) clear(); });
    const cap = window.setTimeout(clear, INTRO_CLEAR_CAP_MS);
    return () => { window.clearTimeout(cap); clear(); };
  }, []);
}

/**
 * The hero footer's motion control (concept: glyph Ⅱ/▷ + a label that says the state). Hidden until the
 * page can honour it, so the static snapshot has no dead button and no unpausable loop: initial HTML shows
 * the first wordmark and a still globe. Reduced motion and data saver pin the control disabled with the
 * reason as its label. Hidden tabs and an off-screen stage pause the animation via data-landing-away.
 */
export function LandingMotionToggle() {
  const { global: copy } = useLandingContent();
  const [state, setState] = useState<MotionState>("pre");
  useEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const saveData = (navigator as Navigator & { connection?: Connection }).connection?.saveData === true;
    if (reduced) { setState("reduced"); return undefined; }
    if (saveData) { setState("saver"); return undefined; }
    root.dataset.landingMotion = "running";
    setState("running");
    const away = new Set<string>();
    const sync = () => {
      if (away.size) root.dataset.landingAway = "true";
      else delete root.dataset.landingAway;
    };
    const onVisibility = () => {
      if (document.hidden) away.add("tab");
      else away.delete("tab");
      sync();
    };
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
    let observer: IntersectionObserver | undefined;
    const stages = Array.from(document.querySelectorAll("[data-landing-stage]")).filter(node => node.getClientRects().length > 0);
    if (typeof IntersectionObserver !== "undefined" && stages.length) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) away.delete("view");
        else away.add("view");
        sync();
      });
      stages.forEach(stage => observer?.observe(stage));
    }
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
      delete root.dataset.landingMotion;
      delete root.dataset.landingAway;
    };
  }, []);
  useEffect(() => {
    if (state === "running" || state === "paused") document.documentElement.dataset.landingMotion = state;
  }, [state]);
  if (state === "pre") return null;
  const constrained = state === "reduced" || state === "saver";
  const label =
    state === "reduced" ? copy.reducedLabel
    : state === "saver" ? copy.saveDataLabel
    : state === "paused" ? copy.resumeLabel
    : copy.pauseLabel;
  // An icon, never a Unicode glyph: a glyph reads as visible text, so the visible label and the
  // accessible name would differ (axe label-content-name-mismatch, BUG-2328).
  // Pause is drawn as two solid bars: lucide's outlined bars run together at 12px.
  const icon = state === "paused"
    ? <Play className="sw-motion-glyph" width={12} height={12} aria-hidden="true" focusable="false" />
    : <Pause className="sw-motion-glyph" width={12} height={12} fill="currentColor" strokeWidth={0} aria-hidden="true" focusable="false" />;
  return (
    <button type="button" className="sw-motion-control" disabled={constrained} aria-pressed={state !== "running"} aria-label={label} data-testid="landing-motion-toggle" onClick={() => setState(value => (value === "running" ? "paused" : "running"))}>
      {icon}
      <span className="sw-motion-label">{label}</span>
    </button>
  );
}

export function LandingHero({ island = false }: { island?: boolean } = {}) {
  const { global: copy } = useLandingContent();
  const [, setLocation] = useLocation();
  useLandingIntroState();
  // LANDING-hero-referrer-presence (D-592): only wordmarks whose company has a verified referrer rotate;
  // null while the public read is unanswered, so the slot holds its neutral text rather than guessing.
  const presentWordmarks = useLandingWordmarks();
  // Recover the snapshot's text and focus. The value alone determines the action.
  const bar = useLandingBar({
    copy,
    initialValue: boot().__swLandingQuery ?? "",
    onSearch: query => setLocation(searchHref(query)),
    // The commit hands over and sends nothing: the request form opens with the link filled in.
    // ASK-fresh-link-wins: save this link as the prefill so an older saved ask cannot win on /ask.
    onRequest: url => {
      saveAskPrefill({ companySlug: null, targetRoleUrl: url, note: "" });
      setLocation(requestFormHref(url));
    },
  });
  const { accept, inputRef } = bar;
  // BUG-5169: the snapshot's mirror script writes window.__swLandingQuery on every input event, so a
  // keystroke can land after this render read the initial value but before React commits the landing
  // over the snapshot DOM. Re-read it once after mount while the field is still untouched, so the
  // words the visitor typed are not dropped at the hand-over.
  useLayoutEffect(() => {
    const typed = boot().__swLandingQuery;
    if (typeof typed === "string" && typed !== bar.value) bar.change(typed);
    // Only at mount: once the snapshot DOM is gone, the field's own state is the truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (boot().__swLandingFocus) {
      inputRef.current?.focus();
      boot().__swLandingFocus = false;
    }
  }, [inputRef]);
  // Paste anywhere on the page: a job link lands in the bar. Anything else is left alone.
  useGlobalPaste(pasted => {
    if (!isDeliberateLink(pasted)) return false;
    accept(pasted);
    inputRef.current?.focus({ preventScroll: true });
    return true;
  });
  const pick = useMemo(() => (bar.link ? pickForLink(bar.link, copy.globeJobOn) : null), [bar.link, copy.globeJobOn]);
  const company = pick ? { label: pick.company ?? copy.slotUnknownCompany, logo: pick.logo, known: pick.company !== null } : null;
  return (
    <section className="sw-width sw-hero" aria-labelledby="landing-heading">
      <div className="sw-hero-grid">
        <div className="sw-copy">
          <h1 className="sw-heading" id="landing-heading">
            <span className="sw-heading-line">{copy.h1Lines[0]} </span>
            <span className="sw-heading-line">{copy.h1Lines[1]} </span>
            {/* What the slot shows, in words: a pasted link's company finishes the sentence (D-508 (2));
                the attribution stays beside it so the 40%/3% figures never lose their source (D-088, HOME-hero-link-attribution). */}
            <span className="sw-sr" data-testid="landing-heading-company">{company ? `${company.label}. ${copy.h1Sr}` : copy.h1Sr}</span>
          </h1>
          <LandingBar bar={bar} linkLabel={pick?.company ?? null} aside={<><LandingCreateAccountLink /><LandingReferrerLink /></>} />
          {/* 23 Dec 2026: the wordmarks leave the hero and sit in the search section, under a line that
              is true whether or not any of them has a verified referrer today. */}
          <p className="mt-4 text-g-meta text-g-ink-3" data-testid="landing-search-wordmark-lead">
            {copy.wordmarkLead}
          </p>
          <HeroLogoSlot company={company} present={presentWordmarks} islandId={island ? "sw-island-wordmarks" : undefined} />
          {/* Offer search presets only once there are words, never alongside a posting. The static island
              renders the slot only: its widget (heroIslandWidgets) fills it from the bar's live value. */}
          {island ? (
            <div id="sw-island-try-chips" />
          ) : bar.query && copy.tryChips ? (
            <div role="group" aria-label={copy.tryLabel ?? "Try a search"} data-testid="landing-try-chips" className="mt-3 flex flex-wrap items-center gap-2">
              <span aria-hidden="true" className="text-g-meta text-g-ink-3">{SEARCH_TRY_LABEL}</span>
              {copy.tryChips.map((label, index) => {
                // SEARCH-try-chips (D-758): a preset opens its destination; it never fills the literal label.
                const chip = SEARCH_TRY_CHIPS.find(item => item.label === label) ?? SEARCH_TRY_CHIPS[index];
                return chip ? (
                  <button key={label} type="button" className="g-hit inline-flex h-8 items-center rounded-g-control border border-g-hairline bg-g-surface px-3 text-g-label font-medium text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover" onClick={() => setLocation(chip.href)}>{label}</button>
                ) : null;
              })}
            </div>
          ) : null}
        </div>
        <LandingGlobe pick={pick} island={island} />
      </div>
      <div className="sw-hero-footer">
        <p className="sw-qualifier">{copy.qualifier.map(line => <span key={line}>{line}</span>)}</p>
        {island ? <div id="sw-island-motion" /> : <LandingMotionToggle />}
      </div>
    </section>
  );
}
