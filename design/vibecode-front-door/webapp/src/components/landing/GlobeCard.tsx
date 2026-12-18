import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { copy } from "@/lib/copy";
import { share, type GlobeArt, type GlobeCardArt } from "@/lib/globeArt";
import { GLOBE_COMPANIES } from "@/lib/globeCompanies";
import { cn } from "@/lib/utils";
import { GlobeLogo } from "./GlobeLogo";

const ENTRANCE_START_MS = 180;
const ENTRANCE_STEP_MS = 70;

/**
 * One company's card on the globe, where the art puts it. It is a real link:
 * pressing it shows that company's open jobs. The cards arrive one after
 * another, lift a little under the pointer, and step back while a link is in.
 */
export function GlobeCard({ art, card, order, dimmed }: { art: GlobeArt; card: GlobeCardArt; order: number; dimmed: boolean }) {
  const company = GLOBE_COMPANIES[card.slug];
  const style: CSSProperties = {
    left: share(card.x, art.width),
    top: share(card.y, art.height),
    width: share(card.width, art.width),
    aspectRatio: `${card.width} / ${card.height}`,
    animationDelay: `${ENTRANCE_START_MS + order * ENTRANCE_STEP_MS}ms`,
  };
  const frame = cn(
    "absolute block animate-sw-card-in rounded-sw-card border border-g-hairline bg-g-surface transition-sw-card duration-g-drawer ease-sw-settle",
    dimmed ? "opacity-25" : null,
  );

  // A logo the page has no company for is still part of the picture, but goes nowhere.
  if (!company) {
    return (
      <span aria-hidden="true" className={frame} style={style}>
        <GlobeLogo card={card} />
      </span>
    );
  }

  return (
    <Link
      to={`/search?${new URLSearchParams({ q: company.name }).toString()}`}
      aria-label={copy.globe.jobsAt(company.name)}
      data-testid="globe-card"
      data-company={card.slug}
      className={cn(frame, "hover:-translate-y-0.5 hover:border-g-ink hover:opacity-100 focus-visible:opacity-100 active:translate-y-0")}
      style={style}
    >
      <GlobeLogo card={card} />
    </Link>
  );
}
