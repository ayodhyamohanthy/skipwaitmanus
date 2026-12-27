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
import type { ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import type { GoalNavId } from "@/components/goal/nav";

type ShellAuth = { isLoaded?: boolean; isSignedIn?: boolean };
const SIGNED_OUT: ShellAuth = { isLoaded: false, isSignedIn: false };

// Prerender-safe read. useAuth throws outside <AuthProvider>, and a prerendered page (and a page test that
// renders one page on its own) has no provider: there the frame must still draw, so it draws the public one,
// which is exactly what the prerendered HTML already shows. A signed-in person hydrates into the app frame.
// The hook is still called unconditionally on every render, so hook order is stable.
/* eslint-disable react-hooks/rules-of-hooks -- see above: the catch only covers the missing provider */
function useShellAuth(): ShellAuth {
  try {
    return useAuth();
  } catch {
    return SIGNED_OUT;
  }
}
/* eslint-enable react-hooks/rules-of-hooks */

export function StateShell({
  current,
  active,
  pageTitle,
  width = "wide",
  signInHref,
  account,
  drawer,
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
  /** A sheet the page opened (Explore's ask drawer). The page owns it and whichever frame is drawing
   *  places it: docked beside the page from 1024px, a fixed overlay below that. */
  drawer?: ReactNode;
  children: ReactNode;
}) {
  // Prerender-safe read: outside an AuthProvider (the prerender, and most page tests) this answers "signed
  // out, not loaded" instead of throwing, so a prerendered page still draws its chrome and a signed-in person
  // hydrates into the app frame. Tests that replace @/_core/auth with a hand-written mock usually expose only
  // useAuth, so that is the fallback rather than a reason to touch 300 test files.
  const { isLoaded, isSignedIn } = useShellAuth();
  if (isLoaded && isSignedIn) {
    return (
      <GoalAppShell active={active ?? "find"} pageTitle={pageTitle ?? "skipwait.me"} drawer={drawer}>
        {children}
      </GoalAppShell>
    );
  }
  return (
    <GoalStaticFrame current={current} width={width} signInHref={signInHref} account={account} drawer={drawer}>
      {children}
    </GoalStaticFrame>
  );
}
