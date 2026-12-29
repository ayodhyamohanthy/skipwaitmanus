// SHELL-by-state (owner ruling, 27 Dec 2026, relayed by main): the frame follows who is looking,
// not which URL they are on. Two shells, not six:
//   signed out -> the one public frame (PublicHeader: brand, the site links, Pricing and Plans, one Sign in)
//   signed in  -> the one app frame (GoalAppShell: Find / My referrals / Alerts / Inbox, plus Pricing and Plans)
// The route only decides which tab the app frame marks as current. /jobs is the case that forced this:
// it used to be the public header at 1280 and the phone app frame at 390, which is a shell that changes
// with the window rather than with the person.
//
// While sign-in state loads, the public frame is what renders: that is what the prerendered HTML already
// shows, so a visitor never sees one frame replaced by another on first paint.
//
// FRAME-merge (this row): the swap used to render two different component types at the same position, so
// React unmounted the page body at sign-in - focus, scroll and node identity went with it, and only the
// typed text survived, through shellDraft. GoalFrame now owns the grid, the <main> and the sign-in read,
// and switches only the chrome, so this file is the name pages use for "the frame that follows the session".
import type { ReactNode } from "react";
import { GoalFrame } from "@/components/goal/GoalFrame";
import type { GoalNavId } from "@/components/goal/nav";

export function StateShell({
  current,
  active,
  pageTitle,
  width = "wide",
  signInHref,
  account,
  children,
}: {
  /** Route path, for the public header's current-link mark. */
  current?: string;
  /** The app tab a signed-in person sees marked; defaults to Find. */
  active?: GoalNavId;
  /** The app frame's page title (its top bar) when signed in. */
  pageTitle?: string;
  width?: "reading" | "wide";
  signInHref?: string;
  /** The page's own account control, where it owns the only one (discovery pages). */
  account?: ReactNode;
  children: ReactNode;
}) {
  return (
    <GoalFrame current={current} active={active} pageTitle={pageTitle} width={width} signInHref={signInHref} account={account}>
      {children}
    </GoalFrame>
  );
}
