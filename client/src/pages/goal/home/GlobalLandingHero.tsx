import { useEffect, useState } from "react";
import { Link } from "wouter";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GLOBAL_LANDING } from "@shared/landingContent";

/**
 * Shared pieces of the global landing hero (LANDING-global-trust): the "I can refer at my company" link and the
 * motion control that drives the logo rotator and the globe. Initial HTML has no running animation (the rotator
 * shows its first logo, the globe stands still) and the pause button stays hidden until the page can honour it, so
 * a visitor never meets an unpausable loop. After mount the page animates unless the visitor asked for reduced
 * motion or data saving; hidden tabs and an off-screen globe pause the animation.
 */
export function LandingReferrerLink({ className = "" }: { className?: string }) {
  return (
    <Link href={referrerSignInHref()} data-testid="landing-referrer-link" className={`font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink ${className}`}>
      {GLOBAL_LANDING.referrerLink} <span aria-hidden="true">&rarr;</span>
    </Link>
  );
}

type Connection = { saveData?: boolean };

export function LandingMotionToggle({ className = "" }: { className?: string }) {
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const saveData = (navigator as Navigator & { connection?: Connection }).connection?.saveData === true;
    if (reduced || saveData) return undefined;
    root.dataset.landingMotion = "running";
    setReady(true);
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
    if (!ready) return;
    document.documentElement.dataset.landingMotion = paused ? "paused" : "running";
  }, [ready, paused]);
  return (
    <button type="button" hidden={!ready} aria-pressed={paused} data-testid="landing-motion-toggle" onClick={() => setPaused(value => !value)} className={`text-g-meta text-g-ink-3 underline decoration-g-control-edge underline-offset-[3px] hover:text-g-ink ${className}`}>
      {paused ? GLOBAL_LANDING.playLabel : GLOBAL_LANDING.pauseLabel}
    </button>
  );
}
