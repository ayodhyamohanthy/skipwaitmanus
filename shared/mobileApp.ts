// MOBILE-app-shell (D-435 (1), packet docs/plans/MOBILE-app-experience.md): on
// phones every app screen uses the one goal app shell. These are its route
// rules; GoalShell applies them only while the switch is on and only below the
// desktop breakpoint, so desktop output is unchanged.

/**
 * On since MOBILE-app-shell-release (D-459), after the seeker and referrer phone
 * journeys passed at 390 and 320 with 1280 unchanged. Rollback: set it to false.
 */
export const MOBILE_APP_SHELL = true;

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
 * The tab a detail screen returns to, or null. Null on a tab, on any screen that
 * is not a detail screen, and on detail screens that already draw their own back
 * link (the company page's "All companies", the composer and conversations), so
 * a phone never shows two back controls on one screen.
 */
export function backTargetFor(path: string): string | null {
  const pathname = pathOnly(path);
  if (pathname === "/jobs" || pathname === "/alerts") return "/explore";
  if (pathname === "/referrer/impact") return "/queue";
  return null;
}
