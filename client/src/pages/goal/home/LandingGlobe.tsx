import { useEffect, useRef } from "react";
import { LANDING_COMPANIES } from "@shared/landingContent";

/**
 * Decorative dotted globe with six company tiles (LANDING-global-trust). aria-hidden and not interactive: no pins,
 * pulses, people or counts, so it implies no coverage, partnership or live activity. The stage reserves its
 * 680:660 box, so nothing moves when the art arrives. The art itself loads after first paint (idle fetch) and is
 * injected as inline vector shapes, so it is never a largest-contentful-paint candidate and never sits in the
 * critical path; initial HTML carries no art bytes. Motion is CSS transform only (index.css .sw-globe-*) and is
 * driven by the page's motion state (GlobalLandingHero).
 */
const TILES: ReadonlyArray<{ slug: string; x: number; y: number; w: number; h: number }> = [
  { slug: "mongodb", x: 209, y: 36, w: 155, h: 60 },
  { slug: "openai", x: 427, y: 122, w: 168, h: 66 },
  { slug: "coinbase", x: 27, y: 233, w: 178, h: 64 },
  { slug: "stripe", x: 497, y: 337, w: 130, h: 70 },
  { slug: "ibm", x: 93, y: 451, w: 116, h: 66 },
  { slug: "pinterest", x: 368, y: 535, w: 162, h: 62 },
];
const KNOWN: ReadonlySet<string> = new Set(LANDING_COMPANIES.map(company => company.slug));

export function LandingGlobe({ className = "" }: { className?: string }) {
  const artRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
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
    <div aria-hidden="true" data-testid="landing-globe" data-landing-stage ref={stageRef} className={`sw-globe-stage ${className}`}>
      <div className="sw-globe-drift">
        <div className="sw-globe-art" ref={artRef} />
        {TILES.filter(tile => KNOWN.has(tile.slug)).map(tile => (
          <span key={tile.slug} className="sw-globe-tile" style={{ left: `${(tile.x / 680) * 100}%`, top: `${(tile.y / 660) * 100}%`, width: `${(tile.w / 680) * 100}%`, height: `${(tile.h / 660) * 100}%` }}>
            <img src={`/brand/companies/${tile.slug}.svg`} alt="" loading="lazy" decoding="async" fetchPriority="low" />
          </span>
        ))}
      </div>
    </div>
  );
}
