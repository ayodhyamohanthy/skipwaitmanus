import { GoalBrandMark } from "@/components/goal";
import { copy } from "@/lib/copy";
import { skipwaitLinks } from "@/lib/skipwait";

const LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: skipwaitLinks.howItWorks, label: copy.footer.links.howItWorks },
  { href: skipwaitLinks.pricing, label: copy.footer.links.pricing },
  { href: skipwaitLinks.help, label: copy.footer.links.help },
  { href: skipwaitLinks.terms, label: copy.footer.links.terms },
  { href: skipwaitLinks.privacy, label: copy.footer.links.privacy },
];

/** One quiet line to close: the lockup and the live site's own pages, where the detail lives. */
export function LandingFooter() {
  return (
    <footer className="border-t border-g-hairline" data-testid="landing-footer">
      <div className="sw-width flex flex-col gap-3 py-7 gdesk:flex-row gdesk:items-center gdesk:justify-between gdesk:gap-8">
        <GoalBrandMark className="w-32 gdesk:w-32" />
        <nav aria-label={copy.brand.name} className="flex flex-wrap gap-x-6">
          {LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center rounded-g-keycap text-g-label font-normal text-g-ink-2 underline-offset-4 hover:text-g-ink hover:underline"
            >
              {link.label}
              <span className="sr-only">{copy.nav.newTab}</span>
            </a>
          ))}
        </nav>
        <p className="text-g-meta font-normal text-g-ink-3">{copy.footer.madeWithCare}</p>
      </div>
    </footer>
  );
}
