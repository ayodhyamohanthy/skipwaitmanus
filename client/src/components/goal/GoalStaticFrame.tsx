// GoalStaticFrame (D-048-F-static-frame): the goal frame for the twelve
// prerendered public pages. It fetches NOTHING: no useAuth, no useQuery, no
// router state - a header, a footer and children, so a goal page can never
// fetch on /terms or /privacy. Import it by its own path
// ("@/components/goal/GoalStaticFrame"), not via components/goal/index.ts.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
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
  /** The route this frame is drawing, so the header can mark the current link. */
  current?: string;
  /** "reading" is the policy/guide column; "wide" the landing, plans and discovery width. */
  width?: "reading" | "wide";
  /** One honest status line for the page (dot + text), e.g. "Free to read". */
  status?: string;
  children: ReactNode;
  /** Language of the header and footer text (English), set when the page body is in another language. */
  chromeLang?: string;
  /** Where the header's Sign in link goes; defaults to the seeker sign-in (/sign-in). */
  signInHref?: string;
  /** The page's own account control, where it owns the only one (the discovery pages). */
  account?: ReactNode;
  /** A sheet the page opened (Explore's ask drawer). The page owns it; the frame only places it. */
  drawer?: ReactNode;
};

export function GoalStaticFrame({ status, children, chromeLang, signInHref = "/sign-in", current, width = "reading", account, drawer }: GoalStaticFrameProps) {
  // SHELL-by-state (owner ruling, 27 Dec 2026): one public frame, at the page's own width, for every
  // route a signed-out visitor can reach. `width` is the only thing a page may vary, never the header.
  const column = width === "wide" ? "max-w-[1120px] gdesk:px-8" : "max-w-3xl";
  return (
    <div className="min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <PublicHeader current={current} width={width} signInHref={signInHref} lang={chromeLang} account={account} />
      {status ? (
        <p className={cn("mx-auto flex items-center gap-2 px-5 pt-6 text-g-meta text-g-ink-2", column)}>
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-g-ink-3" />
          {status}
        </p>
      ) : null}
      {/* SHELL-by-state (owner ruling, 27 Dec 2026): the sheet belongs to the page that opened it, not to the
          chrome, so both frames place the one the page hands down. This frame has no docked column of its own,
          so with a sheet present it becomes the same two-column grid the app frame uses from 1024px - the
          width DOCKED_DRAWER_QUERY already uses - and below that the sheet renders itself as a fixed overlay.
          The children stay in one <main> at one position whether or not a sheet is open, so opening one never
          remounts the page underneath it. */}
      <div className={cn("mx-auto px-5 py-8", column, drawer ? "min-[1024px]:grid min-[1024px]:grid-cols-[minmax(0,1fr)_480px] min-[1024px]:items-start min-[1024px]:gap-6" : "")}>
        <main id="main-content" tabIndex={-1} className="outline-none">{children}</main>
        {drawer ? <div className="min-[1024px]:sticky min-[1024px]:top-0">{drawer}</div> : null}
      </div>
      <footer lang={chromeLang} className="border-t border-g-hairline">
        <div className={cn("mx-auto px-5 py-8", column)}>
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
