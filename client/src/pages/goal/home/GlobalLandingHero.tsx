import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { Link, useLocation } from "wouter";
import { Pause, Play } from "lucide-react";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { useLandingContent } from "@/lib/landingLocale";
import { HeroLogoSlot } from "./HeroLogoSlot";
import { LandingGlobe } from "./LandingGlobe";

/**
 * The global landing's header and hero, matching the owner's approved concept (Dec 7 2026) element by
 * element: the 101px header with the plain BETA tag, "Give a referral" nav and the outlined Sign in; the
 * two-line h1 with the rotating wordmark slot; the single outlined search bar; Explore left / referrer
 * link right; the decorative globe; and the hero footer with the qualifier line and the motion control.
 * The same pieces render in GoalLandingV9, GoalMobileLanding and the prerendered snapshot, so the three
 * cannot drift. referrerSignInHref keeps the founder-locked work-email referrer sign-in (D-030).
 */

function navLinks(copy: { navHowItGoes: string; navFairRules: string; navGiveReferral: string }): ReadonlyArray<{ href: string; label: string; referrer?: boolean }> {
  return [
    { href: "#how-it-goes", label: copy.navHowItGoes },
    { href: "#fair-rules", label: copy.navFairRules },
    { href: referrerSignInHref(), label: copy.navGiveReferral, referrer: true },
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
        <Link href="/sign-in" className="sw-sign-in">Sign in</Link>
      </div>
    </header>
  );
}

export function LandingReferrerLink({ className = "" }: { className?: string }) {
  const { global: copy } = useLandingContent();
  return (
    <Link href={referrerSignInHref()} data-testid="landing-referrer-link" className={`sw-referrer-link ${className}`}>
      {copy.referrerLink} <span className="sw-arrow" aria-hidden="true">&rarr;</span>
    </Link>
  );
}

function LandingSearchForm() {
  const { global: copy } = useLandingContent();
  const [, setLocation] = useLocation();
  // A visitor can type into the prerendered snapshot's identical form while
  // the bundle is still loading; mounting must not eat that input. The
  // snapshot's inline script mirrors the value and focus into these globals.
  const boot = () => (typeof window === "undefined" ? {} : window) as { __swLandingQuery?: string; __swLandingFocus?: boolean };
  const [q, setQ] = useState(() => boot().__swLandingQuery ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (boot().__swLandingFocus) {
      inputRef.current?.focus();
      boot().__swLandingFocus = false;
    }
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const term = q.trim();
    setLocation(term ? `/explore?q=${encodeURIComponent(term)}` : "/explore");
  };
  // BUG-1989: the same real GET form, search field and marked black commit as the prerendered snapshot, so
  // the page keeps one identifiable next step after mount for people, screen readers and agents.
  return (
    <form className="sw-search-form" role="search" aria-label="Company search" action="/explore" method="get" onSubmit={submit} data-testid="goal-next-step">
      <label className="sw-sr" htmlFor="landing-company-search">{copy.seekerPlaceholder}</label>
      <div className="sw-search-bar">
        <input ref={inputRef} className="sw-search-input" id="landing-company-search" name="q" type="search" placeholder={copy.seekerPlaceholder} maxLength={120} autoComplete="off" value={q} onChange={event => setQ(event.target.value)} />
        <button className="sw-primary" type="submit" data-g-primary="true">{copy.seekerSubmit}</button>
      </div>
    </form>
  );
}

type Connection = { saveData?: boolean };
type MotionState = "pre" | "running" | "paused" | "reduced" | "saver";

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

export function LandingHero() {
  const { global: copy } = useLandingContent();
  return (
    <section className="sw-width sw-hero" aria-labelledby="landing-heading">
      <div className="sw-hero-grid">
        <div className="sw-copy">
          <p className="sw-eyebrow">{copy.eyebrow}</p>
          <h1 className="sw-heading" id="landing-heading">
            <span className="sw-heading-line">{copy.h1Lines[0]} </span>
            <span className="sw-heading-line">{copy.h1Lines[1]} </span>
            <span className="sw-sr">{copy.h1Sr}</span>
          </h1>
          <HeroLogoSlot />
          <p className="sw-support">{copy.support}</p>
          <p className="sw-choice">{copy.choice.map((line, index) => <Fragment key={line}>{index > 0 ? " " : ""}<span>{line}</span></Fragment>)}</p>
          <LandingSearchForm />
          <div className="sw-action-helper">
            <p className="sw-before-signin">{copy.beforeSignin}</p>
            <LandingReferrerLink />
          </div>
        </div>
        <LandingGlobe />
      </div>
      <div className="sw-hero-footer">
        <p className="sw-qualifier">{copy.qualifier.map(line => <span key={line}>{line}</span>)}</p>
        <LandingMotionToggle />
      </div>
    </section>
  );
}
