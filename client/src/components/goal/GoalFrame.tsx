// GoalFrame (SHELL-by-state, owner ruling 27 Dec 2026): one frame component, one stable <main>, and the
// chrome switched by who is looking.
//
// The defect this exists to end: StateShell used to render GoalAppShell or GoalStaticFrame at the same
// position, and two different component types at one position are two different trees to React, so a
// sign-in unmounted the page subtree. Typed text survived through shellDraft, which is why nobody noticed,
// but focus, scroll position and node identity were lost at exactly the moment a person commits.
//
// The shape: the frame owns the grid, the <main> and the sign-in read. The chrome (public header or app
// rail + top bar), the main and the tail (public footer or phone bar) are three keyed children of that
// grid, so React reconciles them by key and the main keeps its node when the chrome changes type.
//
// Why the app chrome can compute its data here but must not do it in the prerender: everything the app
// chrome needs (the account, the referrer verdict, the credits) comes from <AuthProvider> and a QueryClient,
// and neither exists in the prerender harness. So those hooks live in GoalAppChrome, which mounts only when
// there is an app frame - a signed-in session, or an app-only page. The prerendered public routes mount
// none of them. What remains here is one defensive read of useAuth, because a prerendered page (and a page
// test that renders one page on its own) has no AuthProvider at all.
import { Fragment, createContext, useContext, useMemo, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { cn } from "@/lib/utils";
import { PublicHeader } from "@/components/nav/PublicNav";
import { GoalStaticFooter } from "./GoalStaticFrame";
import { PublicFrameDrawerContext } from "./GoalDrawer";
import { GoalAppChrome, GoalAppExtras } from "./GoalAppChrome";
import { usePhoneKeyboardOpen } from "./GoalShell";
import { useMobileAppShell } from "./mobileAppShell";
import type { GoalNavId } from "./nav";

type ShellAuth = { isLoaded?: boolean; isSignedIn?: boolean };
const SIGNED_OUT: ShellAuth = { isLoaded: false, isSignedIn: false };

// Prerender-safe read. useAuth throws outside <AuthProvider>, and the prerender (and a page test that
// renders one page on its own) has no provider: there the frame must still draw, so it draws the public
// one, which is exactly what the prerendered HTML already shows. A signed-in person hydrates into the app
// frame. This is the only guarded read left in the frame, and it is guarded because there is no way to ask
// "is there a provider" without one; the query hooks it used to stand in for no longer run here at all.
/* eslint-disable react-hooks/rules-of-hooks -- see above: the catch only covers the missing provider */
function useShellAuth(): ShellAuth {
  try {
    return useAuth();
  } catch {
    return SIGNED_OUT;
  }
}
/* eslint-enable react-hooks/rules-of-hooks */

/** The route the frame is drawing. Prerender-safe for the same reason as useShellAuth. */
function useShellPath(): string {
  try {
    const [path] = useLocation();
    return path;
  } catch {
    return typeof window === "undefined" ? "" : window.location.pathname;
  }
}

export type GoalFrameState = {
  /** False until the session read settles; the public chrome is what a first paint shows. */
  isLoaded: boolean;
  isSignedIn: boolean;
  /** Which chrome is on screen, which is not the same thing as being signed in (see `chrome`). */
  appChrome: boolean;
  active: GoalNavId;
  path: string;
};

const GoalFrameContext = createContext<GoalFrameState>({ isLoaded: false, isSignedIn: false, appChrome: false, active: "find", path: "" });

/** What the page can read about the frame around it, without being inside the chrome. */
export function useGoalFrame(): GoalFrameState {
  return useContext(GoalFrameContext);
}

export type GoalFrameProps = {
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
  drawer?: ReactNode;
  referrerSurface?: boolean;
  /**
   * "auto" (the default) follows sign-in state: public chrome for a visitor, the app frame for a
   * signed-in person. "app" keeps the app chrome whatever the session says, for a page that only exists
   * signed in and whose tests pin the app frame.
   */
  chrome?: "auto" | "app";
  children: ReactNode;
};

const PUBLIC_ROOT = "min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink";
const APP_MAIN = "max-gdesk:col-start-1 max-gdesk:row-start-2 gdesk:col-start-2 gdesk:row-start-2 min-w-0 outline-none";

function appRootClass(drawer: ReactNode | undefined, bottomBarHidden: boolean): string {
  return cn(
    "g-scope grid min-h-screen max-gdesk:grid-cols-[minmax(0,1fr)]",
    drawer ? "gdesk:grid-cols-[240px_minmax(0,1fr)] min-[1024px]:grid-cols-[240px_minmax(0,1fr)_var(--g-drawer-w)]" : "gdesk:grid-cols-[240px_minmax(0,1fr)]",
    "gdesk:grid-rows-[var(--g-topbar-h)_minmax(0,1fr)]",
    // The phone rows size to their content, so the top bar's own 88px balance-error height (D-599) and the
    // 56px bar are read from the bar itself instead of being restated here - which is also why the frame
    // does not need the credits state that only the chrome has.
    bottomBarHidden ? "max-gdesk:grid-rows-[auto_minmax(0,1fr)]" : "max-gdesk:grid-rows-[auto_minmax(0,1fr)_56px]",
  );
}

/**
 * One frame, one main, chrome by sign-in state. The three children are keyed so React keeps the main -
 * and everything a person has focused, scrolled or typed into - when the chrome changes type around it.
 */
export function GoalFrame({
  current,
  active = "find",
  pageTitle = "skipwait.me",
  width = "wide",
  signInHref = "/sign-in",
  account,
  drawer,
  referrerSurface,
  chrome = "auto",
  children,
}: GoalFrameProps) {
  const auth = useShellAuth();
  const path = useShellPath();
  const isLoaded = Boolean(auth.isLoaded);
  const isSignedIn = isLoaded && Boolean(auth.isSignedIn);
  const appChrome = isSignedIn || chrome === "app";
  // The root is the only element the app frame's CSS can hang `> main` off (index.css §MOBILE-app-shell),
  // so the phone-app-shell and keyboard-open markers stay on it. Both are window reads, not session reads.
  const app = useMobileAppShell();
  const keyboardOpen = usePhoneKeyboardOpen();
  const state = useMemo<GoalFrameState>(() => ({ isLoaded, isSignedIn, appChrome, active, path }), [isLoaded, isSignedIn, appChrome, active, path]);
  const column = width === "wide" ? "max-w-[1120px] gdesk:px-8" : "max-w-3xl";
  return (
    <GoalFrameContext.Provider value={state}>
      <div
        data-testid={appChrome ? "goal-shell" : "goal-frame"}
        data-goal-frame={appChrome ? "app" : "public"}
        data-mobile-app-shell={appChrome && app.enabled ? "" : undefined}
        data-goal-keyboard-open={appChrome && keyboardOpen ? "" : undefined}
        className={appChrome ? appRootClass(drawer, keyboardOpen) : PUBLIC_ROOT}
      >
        <Fragment key="chrome">
          {appChrome ? (
            <GoalAppChrome active={active} pageTitle={pageTitle} drawer={drawer} referrerSurface={referrerSurface} path={path} />
          ) : (
            <PublicHeader current={current ?? path} width={width} signInHref={signInHref} account={account} />
          )}
        </Fragment>
        <main key="main" id="main-content" tabIndex={-1} className={appChrome ? APP_MAIN : cn("mx-auto px-5 py-8 outline-none", column)}>
          {appChrome ? <GoalAppExtras active={active} path={path} /> : null}
          {children}
        </main>
        <Fragment key="tail">
          {appChrome ? null : (
            <>
              {/* A visitor can open the ask sheet on a public page too (/explore's "Request a referral"), and
                  the public frame has no drawer column to dock it in, so on a desktop it sits over the page at
                  the right edge; on a phone GoalDrawer portals its own sheet to the body and this renders
                  nothing. Removing the slot instead is what made a signed-out /explore lose the sheet. */}
              {drawer ? <PublicFrameDrawerContext.Provider value={true}><div data-goal-public-drawer="" className="fixed inset-y-0 right-0 z-30 flex items-start">{drawer}</div></PublicFrameDrawerContext.Provider> : null}
              <GoalStaticFooter width={width} />
            </>
          )}
        </Fragment>
      </div>
    </GoalFrameContext.Provider>
  );
}

export default GoalFrame;
