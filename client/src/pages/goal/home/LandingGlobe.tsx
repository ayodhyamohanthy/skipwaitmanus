import { useEffect, useRef } from "react";

/**
 * The hero's decorative dotted globe (owner concept, Dec 7 2026): one self-contained SVG with the earth,
 * the orbit and the six illustrative company cards baked in (client/public/brand/landing/globe.svg, land
 * from Natural Earth 1:110m public domain). aria-hidden and not interactive: no pins, pulses, people or
 * counts, so it implies no coverage, partnership or live activity. The art loads after first paint (idle
 * fetch) and is injected inline, so it is never an LCP candidate and never sits in the critical path;
 * initial HTML carries no art bytes. The earth/orbit drift is CSS transform only (index.css .sw-earth /
 * .sw-orbits, 22s/29s) driven by the page's motion state (LandingMotionToggle).
 */
export function LandingGlobe({ className = "" }: { className?: string }) {
  const artRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let cancelled = false;
    const fill = () => {
      fetch("/brand/landing/globe.svg")
        .then(response => (response.ok ? response.text() : ""))
        .then(markup => { if (!cancelled && markup && artRef.current && stageRef.current) { artRef.current.innerHTML = markup; stageRef.current.dataset.art = "true"; } })
        .catch(() => {});
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback && w.cancelIdleCallback) {
      const id = w.requestIdleCallback(fill, { timeout: 1500 });
      return () => { cancelled = true; w.cancelIdleCallback?.(id); };
    }
    const timer = setTimeout(fill, 1);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  return (
    <figure aria-hidden="true" data-testid="landing-globe" data-landing-stage ref={stageRef} className={`sw-globe-stage ${className}`}>
      <div className="sw-globe-art" ref={artRef} />
    </figure>
  );
}
