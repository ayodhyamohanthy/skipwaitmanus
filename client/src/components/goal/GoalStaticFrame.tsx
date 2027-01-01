// GoalStaticFrame (D-048-F-static-frame): the goal frame for the twelve
// prerendered public pages. It fetches NOTHING: no useAuth, no useQuery, no
// router state - a header, a footer and children, so a goal page can never
// fetch on /terms or /privacy. Import it by its own path
// ("@/components/goal/GoalStaticFrame"), not via components/goal/index.ts.
import type { ReactNode } from "react";
import { PublicHeader } from "@/components/nav/PublicNav";

const FRAME_FOOTER = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/refunds", label: "Refunds" },
  { href: "/cancellations", label: "Cancellations" },
  { href: "/shipping", label: "Shipping" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
  { href: "/support", label: "Support" },
  { href: "/guidelines", label: "Guidelines" },
] as const;

export type GoalStaticFrameProps = {
  /** One honest status line for the page (dot + text), e.g. "Free to read". */
  status?: string;
  children: ReactNode;
  /** Language of the header and footer text (English), set when the page body is in another language. */
  chromeLang?: string;
  /** Where the header's Sign in link goes; defaults to the seeker sign-in (/sign-in). */
  signInHref?: string;
  /** Opt in to rendering no header Sign in link at all (for example /refer after a No answer, D-1131). */
  hideSignIn?: boolean;
};

export function GoalStaticFrame({ status, children, chromeLang, signInHref = "/sign-in", hideSignIn = false }: GoalStaticFrameProps) {
  return (
    <div className="min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <PublicHeader width="reading" signInHref={signInHref} hideSignIn={hideSignIn} lang={chromeLang} />
      {status ? (
        <p className="mx-auto flex max-w-3xl items-center gap-2 px-5 pt-6 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-g-ink-3" />
          {status}
        </p>
      ) : null}
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl px-5 py-8 outline-none">{children}</main>
      <footer lang={chromeLang} className="border-t border-g-hairline">
        <div className="mx-auto max-w-3xl px-5 py-8">
          <nav aria-label="Policies" className="flex flex-wrap gap-x-4 gap-y-2 text-g-meta text-g-ink-2">
            {FRAME_FOOTER.map(item => (
              <a key={item.href} href={item.href} className="max-gdesk:inline-flex max-gdesk:min-w-11 max-gdesk:min-h-11 max-gdesk:items-center transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink">
                {item.label}
              </a>
            ))}
          </nav>
          <p className="mt-6 text-g-meta text-g-ink-3">skipwait.me</p>
        </div>
      </footer>
    </div>
  );
}

export default GoalStaticFrame;
