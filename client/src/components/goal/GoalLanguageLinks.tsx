// I18N-language-control (D-1300, issue 5837): one route-aware language control on the landings and the guides.
// Every link is a plain anchor to a page that exists in that language today (its twin from the one
// cluster table, or the language's landing), so the reader keeps the URL they asked for (no IP redirect).
// Endonyms carry their own lang and hrefLang, no flags (D-093), and nothing to choose renders nothing.
import { useLocation } from "wouter";
import { languageLinksFor, type LanguageLink } from "@shared/hreflang";

type Props = {
  /** The route the links are computed from; defaults to the router's current location. */
  path?: string;
  /** Precomputed links; when absent they come from `languageLinksFor(path)`. */
  links?: readonly LanguageLink[];
  className?: string;
};

export function GoalLanguageLinks({ path, links, className = "" }: Props) {
  const [location] = useLocation();
  const options = links ?? languageLinksFor(path ?? location);
  if (options.length < 2) return null;
  return (
    <nav aria-label="Language" data-testid="goal-language-links" className={`flex flex-wrap items-center gap-x-4 ${className}`}>
      <ul className="flex flex-wrap items-center gap-x-4">
        {options.map(link => (
          <li key={link.path}>
            <a
              href={link.path}
              hrefLang={link.hreflang}
              lang={link.hreflang}
              className="g-hit inline-flex min-h-11 items-center text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink"
            >
              {link.endonym}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
