import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { Pause, Play } from "lucide-react";
import { Link, useLocation } from "wouter";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { useLandingContent } from "@/lib/landingLocale";
import { GLOBAL_LANDING } from "@shared/landingContent";
import { SEARCH_QUERY_MAX } from "@shared/search";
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

function navLink(link: { href: string; label: string; referrer?: boolean }, onClick?: (event: MouseEvent<HTMLAnchorElement>) => void) {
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
      <Link href="/" className="sw-identity">
        <img className="sw-brand" src="/brand/lockup.svg" alt="skipwait.me" width="204" height="34" />{" "}
        <span className="sw-beta">BETA</span>
      </Link>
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

interface LandingBootWindow extends Window {
  __swLandingQuery?: string;
  __swLandingFocus?: boolean;
  __swLandingSelectionStart?: number;
  __swLandingSelectionEnd?: number;
}

function LandingSearchForm() {
  const { global: copy } = useLandingContent();
  const searchLabel = copy === GLOBAL_LANDING ? "Search by company, job title or job link" : copy.seekerPlaceholder;
  const [, setLocation] = useLocation();
  // A visitor can type into the prerendered snapshot's identical form while
  // the bundle is still loading; mounting must not eat that input. The
  // snapshot's inline script mirrors the value and focus into these globals.
  const boot = (): LandingBootWindow | undefined => typeof window === "undefined" ? undefined : window;
  const [q, setQ] = useState(() => boot()?.__swLandingQuery ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const snapshot = boot();
    if (!snapshot) return;
    if (snapshot.__swLandingFocus) {
      inputRef.current?.focus({ preventScroll: true });
      const start = snapshot.__swLandingSelectionStart;
      const end = snapshot.__swLandingSelectionEnd;
      if (typeof start === "number" && Number.isFinite(start) && typeof end === "number" && Number.isFinite(end)) {
        inputRef.current?.setSelectionRange(start, end);
      }
      snapshot.__swLandingFocus = false;
    }
    delete snapshot.__swLandingSelectionStart;
    delete snapshot.__swLandingSelectionEnd;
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
      <label className="sw-sr" htmlFor="landing-company-search">{searchLabel}</label>
      <div className="sw-search-bar">
        <input ref={inputRef} className="sw-search-input" id="landing-company-search" name="q" type="search" placeholder={copy.seekerPlaceholder} maxLength={SEARCH_QUERY_MAX} autoComplete="off" value={q} onChange={event => setQ(event.target.value)} />
        <button className="sw-primary" type="submit" data-g-primary="true">{copy.seekerSubmit}</button>
      </div>
    </form>
  );
}

type MotionConstraint = "pre" | "reduced" | "saver" | null;

/**
 * The hero footer's motion control (an icon + a label that says the state). Hidden until the
 * page can honour it, so the static snapshot has no dead button and no unpausable loop: initial HTML shows
 * the first wordmark and a still globe. Reduced motion and data saver pin the control disabled with the
 * reason as its label. Hidden tabs and an off-screen stage pause the animation via data-landing-away.
 */
export function LandingMotionToggle() {
  const { global: copy } = useLandingContent();
  const [constraint, setConstraint] = useState<MotionConstraint>("pre");
  const [manualPaused, setManualPaused] = useState(false);
  const state = constraint ?? (manualPaused ? "paused" : "running");
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const connection = "connection" in navigator && typeof navigator.connection === "object" && navigator.connection !== null ? navigator.connection : undefined;
    const onPreference = () => setConstraint(media?.matches ? "reduced" : connection && "saveData" in connection && connection.saveData === true ? "saver" : null);
    media?.addEventListener("change", onPreference);
    if (connection && "addEventListener" in connection && typeof connection.addEventListener === "function") {
      connection.addEventListener("change", onPreference);
    }
    onPreference();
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
    const stages = document.querySelectorAll("[data-landing-stage]");
    if (typeof IntersectionObserver !== "undefined" && stages.length) {
      const visible = new Set<Element>();
      away.add("view");
      sync();
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target);
          else visible.delete(entry.target);
        }
        if (visible.size) away.delete("view");
        else away.add("view");
        sync();
      });
      stages.forEach(stage => observer?.observe(stage));
    }
    return () => {
      media?.removeEventListener("change", onPreference);
      if (connection && "removeEventListener" in connection && typeof connection.removeEventListener === "function") {
        connection.removeEventListener("change", onPreference);
      }
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
      delete root.dataset.landingMotion;
      delete root.dataset.landingAway;
    };
  }, []);
  useEffect(() => {
    if (state === "running" || state === "paused") document.documentElement.dataset.landingMotion = state;
    else delete document.documentElement.dataset.landingMotion;
  }, [state]);
  if (state === "pre") return null;
  const constrained = state === "reduced" || state === "saver";
  const label =
    state === "reduced" ? copy.reducedLabel
    : state === "saver" ? copy.saveDataLabel
    : state === "paused" ? copy.resumeLabel
    : copy.pauseLabel;
  const Icon = state === "paused" ? Play : Pause;
  return (
    <button type="button" className="sw-motion-control" disabled={constrained} aria-pressed={state !== "running"} aria-label={label} data-testid="landing-motion-toggle" onClick={() => setManualPaused(value => !value)}>
      <Icon className="sw-motion-glyph" width={12} height={12} aria-hidden="true" focusable="false" />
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
