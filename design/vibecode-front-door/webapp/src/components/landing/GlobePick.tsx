import { CompanyTile } from "@/components/goal";
import { share, type GlobeArt } from "@/lib/globeArt";
import type { LinkPick } from "@/lib/jobLink/pickForLink";
import { GlobeLogo } from "./GlobeLogo";

/** The link's card is drawn a third larger than the cards around it. */
const SCALE = 1.35;

/**
 * The pasted link's own company, at the middle of the globe: its logo when the
 * link has earned one, otherwise its initial and name, with the role under it
 * once the posting has been read. A picture of what the bar holds, so it is
 * hidden from screen readers, which hear the same from the bar.
 */
export function GlobePick({ art, pick }: { art: GlobeArt | null; pick: LinkPick }) {
  const card = art?.cards.find((item) => item.slug === pick.logo) ?? null;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center" data-testid="globe-pick" data-logo={card?.slug}>
      {/* Keyed on the link: a new link settles in; details arriving for the same link do not replay it. */}
      <div key={pick.url} className="flex w-full animate-sw-card-in flex-col items-center gap-2">
        {card && art ? (
          <span
            className="relative block rounded-sw-card border border-g-ink bg-g-surface"
            style={{ width: share(card.width * SCALE, art.width), aspectRatio: `${card.width} / ${card.height}` }}
          >
            <GlobeLogo card={card} />
          </span>
        ) : (
          <span className="flex max-w-sw-pick items-center gap-3 rounded-sw-card border border-g-ink bg-g-surface py-2 pl-2 pr-4">
            <CompanyTile initial={pick.initial} className="size-10" />
            <span className="truncate text-g-body font-semibold text-g-ink gdesk:text-g-heading" data-testid="globe-pick-label">
              {pick.company ?? pick.fallback}
            </span>
          </span>
        )}
        {pick.role ? (
          <span className="max-w-sw-pick animate-g-settle truncate rounded-full border border-g-hairline bg-g-surface px-3 py-1 text-g-meta text-g-ink-2" data-testid="globe-pick-role">
            {pick.role}
          </span>
        ) : null}
      </div>
    </div>
  );
}
