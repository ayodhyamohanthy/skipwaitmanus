// MOBILE-app-shell (D-435 (1), packet docs/plans/MOBILE-app-experience.md): on
// phones every app screen uses the one goal app shell. These are its route
// rules; GoalShell applies them only while the switch is on and only below the
// desktop breakpoint, so desktop and switch-off output are unchanged.

/** Ships false. Its release row flips it after phone journeys pass at 390 and 320. */
export const MOBILE_APP_SHELL = false;

let testOverride: boolean | null = null;
/** Test seam: production reads the constant above. */
export function setMobileAppShellForTests(value: boolean | null): void { testOverride = value; }
export function mobileAppShellEnabled(): boolean { return testOverride ?? MOBILE_APP_SHELL; }

/** A pull must travel this far (after resistance) to refresh. */
export const PULL_REFRESH_THRESHOLD_PX = 64;

/** Finger travel to indicator travel: half-speed, capped, never negative. */
export function pullDistance(startY: number, currentY: number): number {
  const raw = (currentY - startY) / 2;
  if (raw <= 0) return 0;
  return Math.min(raw, PULL_REFRESH_THRESHOLD_PX * 1.5);
}

const pathOnly = (path: string) => path.split(/[?#]/)[0] ?? "";

/**
 * The tab a detail screen returns to, or null on a tab (or any screen that is
 * not a detail screen). `/conversation/:id?from=inbox` goes back to the inbox.
 */
export function backTargetFor(path: string): string | null {
  const pathname = pathOnly(path);
  if (/^\/explore\/[^/]+$/.test(pathname)) return "/explore";
  if (pathname === "/ask" || pathname === "/jobs" || pathname === "/alerts") return "/explore";
  if (/^\/conversation\/[^/]+$/.test(pathname)) return new URLSearchParams(path.split("?")[1]?.split("#")[0] ?? "").get("from") === "inbox" ? "/inbox" : "/requests";
  if (pathname === "/referrer/impact") return "/queue";
  return null;
}
