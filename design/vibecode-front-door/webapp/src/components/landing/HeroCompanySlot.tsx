import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { WORDMARK_SLUGS, WORDMARK_SYMBOLS, type WordmarkSlug } from "./wordmarkSymbols";

/** Each wordmark holds for 2.5 s and changes over 220 ms, as on the live site. */
const TURN_MS = 2_720;

const isWordmark = (slug: string | null): slug is WordmarkSlug => slug !== null && (WORDMARK_SLUGS as readonly string[]).includes(slug);

/** A longer name steps down a size rather than being cut off. */
const fit = (name: string) => (name.length <= 14 ? null : name.length <= 20 ? "sw-fit-md" : "sw-fit-sm");

export interface SlotCompany {
  label: string;
  /** The company's logo on this page, when its link has earned one. */
  logo: string | null;
  /** False for a stand-in ("that company"), which is set quieter. */
  known: boolean;
}

/**
 * The slot under the heading that finishes its sentence: "Get referred by
 * people who work at …". With no link it turns through four wordmarks; with a
 * link it holds that link's company, as its wordmark when we have one and in
 * the heading's own type when we do not. The box never changes height.
 *
 * It is a picture of words the heading already says to screen readers, so it
 * is hidden from them. It only turns while the page's motion is running.
 */
export function HeroCompanySlot({ company, running }: { company: SlotCompany | null; running: boolean }) {
  const [turn, setTurn] = useState<number>(0);
  const turning = company === null && running;

  useEffect(() => {
    if (!turning) return;
    const timer = window.setInterval(() => setTurn((value) => (value + 1) % WORDMARK_SLUGS.length), TURN_MS);
    return () => window.clearInterval(timer);
  }, [turning]);

  const shown: WordmarkSlug | null = company === null ? (WORDMARK_SLUGS[turn] ?? null) : isWordmark(company.logo) ? company.logo : null;
  const name = company !== null && shown === null ? company.label : null;

  return (
    <div
      aria-hidden="true"
      data-testid="hero-company-slot"
      data-shown={name ?? shown ?? ""}
      className="sw-company-slot g-delay-1 animate-g-rise text-sw-hero-sm gdesk:text-sw-hero-md glap:text-sw-hero"
    >
      <svg aria-hidden="true" focusable="false" className="absolute size-0 overflow-hidden" dangerouslySetInnerHTML={{ __html: `<defs>${WORDMARK_SYMBOLS}</defs>` }} />
      {WORDMARK_SLUGS.map((slug) => (
        <svg key={slug} focusable="false" data-company={slug} className={cn("sw-company-wordmark", shown === slug ? "sw-active" : null)}>
          <use href={`#sw-mark-${slug}`} />
        </svg>
      ))}
      {name !== null ? (
        <span className="absolute inset-0 flex items-center">
          <span key={name} className={cn("sw-company-name animate-g-settle", company?.known ? "text-g-ink" : "text-g-ink-3", fit(name))}>
            {name}
          </span>
        </span>
      ) : null}
    </div>
  );
}
