import { useCallback, useEffect, useState } from "react";

/**
 * "off": this person asked for less motion or less data, so nothing moves and
 * there is nothing to control. Otherwise the page's slow motion (the globe's
 * drift, the changing wordmark) is running or paused by the person.
 */
export type MotionState = "off" | "running" | "paused";

export interface LandingMotion {
  state: MotionState;
  /** True only while things should really be moving: running, on screen, in a visible tab. */
  moving: boolean;
  toggle(): void;
}

type Connection = { saveData?: boolean };

/**
 * The landing's motion, in one place, as the live site does it: the state is
 * written on the document so the art's CSS can follow it, and motion stops
 * while the tab is hidden or the globe has scrolled away.
 */
export function useLandingMotion(): LandingMotion {
  const [state, setState] = useState<MotionState>("off");
  const [away, setAway] = useState<boolean>(false);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const saveData = (navigator as Navigator & { connection?: Connection }).connection?.saveData === true;
    if (reduced || saveData) return;
    setState("running");

    const reasons = new Set<string>();
    const sync = () => setAway(reasons.size > 0);
    const mark = (reason: string, gone: boolean) => {
      if (gone) reasons.add(reason);
      else reasons.delete(reason);
      sync();
    };

    const onVisibility = () => mark("tab", document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();

    const stage = document.querySelector("[data-landing-stage]");
    const observer =
      stage && "IntersectionObserver" in window
        ? new IntersectionObserver((entries) => mark("view", !entries.some((entry) => entry.isIntersecting)))
        : null;
    if (stage) observer?.observe(stage);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (state === "off") delete root.dataset.landingMotion;
    else root.dataset.landingMotion = state;
    if (away) root.dataset.landingAway = "true";
    else delete root.dataset.landingAway;
    return () => {
      delete root.dataset.landingMotion;
      delete root.dataset.landingAway;
    };
  }, [state, away]);

  const toggle = useCallback(() => setState((value) => (value === "running" ? "paused" : value === "paused" ? "running" : value)), []);

  return { state, moving: state === "running" && !away, toggle };
}
