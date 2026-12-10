import { useGlobeArt } from "@/hooks/useGlobeArt";
import { copy } from "@/lib/copy";
import type { LinkPick } from "@/lib/jobLink/pickForLink";
import { GlobeCard } from "./GlobeCard";
import { GlobePick } from "./GlobePick";

/**
 * The hero's globe: the product's own dotted earth, orbits and six company
 * logos. The art loads after first paint into a box already its size; until
 * then the earth's outline holds the place. The earth and the orbits are drawn
 * as two flat layers so their slow drift costs nothing, and each logo card is
 * a real link to that company's jobs. When a job link is in, its company
 * comes to the middle and the six step back.
 *
 * No pins, pulses, people or counts: the globe never says where referrers are.
 */
export function LandingGlobe({ pick }: { pick: LinkPick | null }) {
  const art = useGlobeArt();

  return (
    <div className="sw-globe-stage" data-testid="landing-globe" data-landing-stage="true" data-ready={art ? "true" : "false"}>
      <span aria-hidden="true" className="sw-globe-ring" />
      {art ? (
        <>
          {/* The logo symbols the cards point at. Zero-sized, not hidden, so every browser can still draw from them. */}
          <svg aria-hidden="true" focusable="false" className="absolute size-0 overflow-hidden" dangerouslySetInnerHTML={{ __html: `<defs>${art.symbols}</defs>` }} />
          <div aria-hidden="true" className="absolute inset-0 animate-sw-globe-in">
            <div className="sw-globe-layer sw-globe-earth" dangerouslySetInnerHTML={{ __html: art.earth }} />
            <div className="sw-globe-layer sw-globe-orbits" dangerouslySetInnerHTML={{ __html: art.orbits }} />
          </div>
          <ul aria-label={copy.globe.companies} className="absolute inset-0">
            {art.cards.map((card, order) => (
              <li key={card.slug}>
                <GlobeCard art={art} card={card} order={order} dimmed={pick !== null} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {pick ? <GlobePick art={art} pick={pick} /> : null}
    </div>
  );
}
