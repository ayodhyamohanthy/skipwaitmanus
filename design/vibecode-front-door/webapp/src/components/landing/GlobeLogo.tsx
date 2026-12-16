import { share, type GlobeCardArt } from "@/lib/globeArt";

/** A company's logo, placed inside its card exactly where the art places it. */
export function GlobeLogo({ card }: { card: GlobeCardArt }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="absolute"
      style={{
        left: share(card.logo.x - card.x, card.width),
        top: share(card.logo.y - card.y, card.height),
        width: share(card.logo.width, card.width),
        height: share(card.logo.height, card.height),
      }}
    >
      <use href={`#sw-logo-${card.slug}`} />
    </svg>
  );
}
