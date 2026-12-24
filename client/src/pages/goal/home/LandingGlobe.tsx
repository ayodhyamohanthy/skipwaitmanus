import { useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { LANDING_GLOBE_COMPANIES } from "@shared/landingContent";
import { useLandingWordmarks } from "./HeroLogoSlot";
import { useLandingContent } from "@/lib/landingLocale";
import type { LinkPick } from "./linkPick";

const SVG_NS = "http://www.w3.org/2000/svg";
const LOGO_PREFIX = "#sw-logo-";

/**
 * Makes each drawn company card a real link to that company's page (LANDING-link-first, D-508 (3)).
 * The card is wrapped where it is drawn, so the link is exactly the card at every size and nothing
 * is retyped from the art. A card whose company has no directory page stays decoration. Everything
 * else in the drawing stays hidden from screen readers; the links are named "<Company> jobs".
 */
/**
 * Names only companies that have a verified employee today (LANDING-hero-referrer-presence, D-592,
 * widened 23 Dec 2026 to the globe). A card whose company the public presence read does not answer
 * `present` for is not drawn, so the art never implies a referrer who has not joined yet.
 */
export function applyGlobePresence(svg: SVGSVGElement, present: readonly string[]): void {
  svg.querySelectorAll(".sw-orbit-label").forEach(card => {
    const symbol = card.querySelector("use")?.getAttribute("href") ?? "";
    const company = symbol.startsWith(LOGO_PREFIX) ? LANDING_GLOBE_COMPANIES.find(item => item.slug === symbol.slice(LOGO_PREFIX.length)) : undefined;
    const shown = company !== undefined && present.includes(company.slug);
    card.setAttribute("aria-hidden", shown ? "false" : "true");
    (card as SVGElement).style.display = shown ? "" : "none";
  });
}

export function linkGlobeCards(svg: SVGSVGElement, labels: { companies: string; jobsAt: string }, navigate: (href: string) => void, present: readonly string[] = LANDING_GLOBE_COMPANIES.map(item => item.slug)): void {
  svg.removeAttribute("aria-hidden");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", labels.companies);
  svg.querySelectorAll(".sw-earth, .sw-orbits").forEach(part => part.setAttribute("aria-hidden", "true"));
  svg.querySelectorAll(".sw-orbit-label").forEach(card => {
    const symbol = card.querySelector("use")?.getAttribute("href") ?? "";
    const company = symbol.startsWith(LOGO_PREFIX) ? LANDING_GLOBE_COMPANIES.find(item => item.slug === symbol.slice(LOGO_PREFIX.length)) : undefined;
    if (!company || !present.includes(company.slug)) { card.setAttribute("aria-hidden", "true"); return; }
    if (card.parentElement?.tagName.toLowerCase() === "a") return;
    const href = `/explore/${company.slug}`;
    const link = document.createElementNS(SVG_NS, "a");
    link.setAttribute("href", href);
    link.setAttribute("aria-label", labels.jobsAt.replace("{company}", company.name));
    link.setAttribute("class", "sw-globe-link");
    link.setAttribute("data-testid", "landing-globe-card");
    link.setAttribute("data-company", company.slug);
    link.addEventListener("click", event => {
      // A plain press moves inside the app; a new-tab press is left to the browser.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(href);
    });
    card.parentNode?.insertBefore(link, card);
    link.appendChild(card);
  });
}

/**
 * The hero's dotted globe (owner concept, Dec 7 2026): one self-contained SVG with the earth, the orbit
 * and the six illustrative company cards (client/public/brand/landing/globe.svg, land from Natural Earth
 * 1:110m public domain). No pins, pulses, people or counts, so it implies no coverage, partnership or
 * live activity. Since LANDING-link-first (D-508) each card is a link to that company's page, and a
 * pasted job link's company comes to the middle while the six step back: a picture of what the bar
 * holds, hidden from screen readers, which hear the same from the heading.
 * The art loads after first paint (idle fetch) and is injected inline, so it is never an LCP candidate
 * and never sits in the critical path; initial HTML carries no art bytes. The earth/orbit drift is CSS
 * transform only (index.css .sw-earth / .sw-orbits, 22s/29s) driven by the page's motion state
 * (LandingMotionToggle).
 */
export function LandingGlobe({ className = "", pick = null, island = false }: { className?: string; pick?: LinkPick | null; island?: boolean }) {
  const { global: copy } = useLandingContent();
  const [, setLocation] = useLocation();
  const artRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const navigate = useRef(setLocation);
  navigate.current = setLocation;
  const present = useLandingWordmarks();
  const presentRef = useRef<readonly string[]>(present ?? []);
  presentRef.current = present ?? [];
  const labels = useRef({ companies: copy.globeCompaniesLabel, jobsAt: copy.globeJobsAt });
  labels.current = { companies: copy.globeCompaniesLabel, jobsAt: copy.globeJobsAt };
  useEffect(() => {
    let cancelled = false;
    const fill = () => {
      fetch("/brand/landing/globe.svg")
        .then(response => (response.ok ? response.text() : ""))
        .then(markup => {
          if (cancelled || !markup || !artRef.current || !stageRef.current) return;
          artRef.current.innerHTML = markup;
          const svg = artRef.current.querySelector("svg");
          if (svg) {
            applyGlobePresence(svg, presentRef.current);
            linkGlobeCards(svg, labels.current, href => navigate.current(href), presentRef.current);
          }
          stageRef.current.dataset.art = "true";
        })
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
  // The presence read can answer after the art lands: re-apply it so a company that has an employee
  // today appears and one that does not stays out.
  useEffect(() => {
    const svg = artRef.current?.querySelector("svg");
    if (!svg) return;
    applyGlobePresence(svg, present ?? []);
    linkGlobeCards(svg, labels.current, href => navigate.current(href), present ?? []);
  }, [present]);
  return (
    <div data-testid="landing-globe" data-landing-stage data-pick={pick ? "true" : undefined} ref={stageRef} className={`sw-globe-stage ${className}`}>
      <div className="sw-globe-art" id={island ? "sw-island-globe-art" : undefined} ref={artRef} />
      {pick ? (
        <div aria-hidden="true" className="sw-globe-pick" data-testid="landing-globe-pick" data-logo={pick.logo ?? undefined}>
          {/* Keyed on the link: a new link settles in again. */}
          <span key={pick.url} className="sw-globe-pick-card">
            {pick.logo ? (
              <svg className="sw-globe-pick-logo" focusable="false"><use href={`${LOGO_PREFIX}${pick.logo}`} /></svg>
            ) : (
              <>
                {pick.initial ? <span className="sw-globe-pick-initial">{pick.initial}</span> : null}
                <span className="sw-globe-pick-name">{pick.company ?? pick.fallback}</span>
              </>
            )}
          </span>
        </div>
      ) : null}
    </div>
  );
}
