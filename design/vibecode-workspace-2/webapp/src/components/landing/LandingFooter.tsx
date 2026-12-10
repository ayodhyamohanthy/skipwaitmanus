import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { copy } from "@/lib/copy";
import { skipwaitLinks } from "@/lib/skipwait";

const text = copy.footer;

const LINKS: ReadonlyArray<readonly [label: string, href: string]> = [
  [text.links.howItWorks, skipwaitLinks.howItWorks],
  [text.links.pricing, skipwaitLinks.pricing],
  [text.links.help, skipwaitLinks.help],
  [text.links.terms, skipwaitLinks.terms],
  [text.links.privacy, skipwaitLinks.privacy],
  [text.links.refunds, skipwaitLinks.refunds],
];

/** The foot of the page: the mark, two true lines, and the live site's own pages. */
export function LandingFooter() {
  return (
    <footer className="border-t border-g-hairline">
      <div className="sw-width flex flex-col gap-8 py-10 glap:flex-row glap:items-end glap:justify-between">
        <div>
          <GoalBrandMark className="w-32 gdesk:w-36" />
          <p className="mt-4 text-g-meta text-g-ink-3">
            {text.madeWithCare} {text.qualifier}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          {LINKS.map(([label, href]) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center text-g-meta text-g-ink-2 transition-colors duration-g-hover ease-g-out hover:text-g-ink">
                {label}
                <span className="sr-only">{copy.nav.newTab}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
