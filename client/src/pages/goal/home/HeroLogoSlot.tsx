import { HERO_LOGO_SECONDS, LANDING_COMPANIES } from "@shared/landingContent";

/**
 * One company logo at a time, crossfading in the h1 where the word "there" was (owner, Dec 7 2026). Decorative only:
 * aria-hidden, the heading's own visually hidden text names the companies. The slot has a fixed size so nothing shifts;
 * the animation is pure CSS (index.css .sw-logo-slot), so the static snapshot animates before the bundle loads, and
 * reduced motion shows the first logo only.
 */
export function HeroLogoSlot() {
  return (
    <span aria-hidden="true" data-testid="hero-logo-slot" className="sw-logo-slot">
      {LANDING_COMPANIES.map((company, index) => (
        <img key={company.slug} src={`/brand/companies/${company.slug}.svg`} alt="" decoding="async" style={{ animationDelay: `${index * HERO_LOGO_SECONDS}s` }} />
      ))}
    </span>
  );
}
