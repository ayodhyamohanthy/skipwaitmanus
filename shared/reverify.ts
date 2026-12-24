// Work-email freshness policy (D-494, D-724, queue task 6). One 30-day rule shared by the routing checks, the
// sweep job, coverage counts and the client copy. A bounced work email is stale at once; existing verified
// referrers are grandfathered from REVERIFY_EPOCH_MS so nobody is due before epoch + 30 days.
export const REVERIFY_DAYS = 30;
/** Existing verified referrers are grandfathered: nobody expires before this date plus REVERIFY_DAYS. */
export const REVERIFY_EPOCH_MS = Date.parse("2026-10-16T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
export const REVERIFY_WINDOW_MS = REVERIFY_DAYS * DAY_MS;

/** The date the 30-day window counts from: the real verification, but never earlier than the epoch. */
export function effectiveVerifiedMs(verifiedAt: Date | string | number | null | undefined): number | null {
  if (verifiedAt === null || verifiedAt === undefined) return null;
  const ms = verifiedAt instanceof Date ? verifiedAt.getTime() : typeof verifiedAt === "number" ? verifiedAt : Date.parse(verifiedAt);
  return Number.isNaN(ms) ? null : Math.max(ms, REVERIFY_EPOCH_MS);
}

/** Whole days left before the badge needs re-verifying (0 or less means due); null when not verified. */
export function reverifyDaysLeft(verifiedAt: Date | string | number | null | undefined, nowMs: number): number | null {
  const effective = effectiveVerifiedMs(verifiedAt);
  if (effective === null) return null;
  return Math.ceil((effective + REVERIFY_WINDOW_MS - nowMs) / DAY_MS);
}

/** Latest `workEmailVerifiedAt` that is due at `nowMs` (used by the sweep query). */
export function reverifyDueCutoff(nowMs: number): Date {
  return new Date(nowMs - REVERIFY_WINDOW_MS);
}

/** FIRSTVISIT-reverify-enforce (D-724): only REVERIFY_ENFORCE="true" enforces the D-494 stop; off keeps the dry run. */
export function reverifyEnforceEnabled(env: Record<string, string | undefined> | undefined = typeof process !== "undefined" ? process.env : undefined): boolean {
  return env?.REVERIFY_ENFORCE === "true";
}

/** D-494 freshness without the switch: verified inside 30 days (grandfathered to the epoch) and not bounced. */
export function isReferrerWorkEmailFresh(
  verifiedAt: Date | string | number | null | undefined,
  nowMs: number,
  workEmailBouncedAt: Date | string | number | null | undefined = null,
): boolean {
  if (workEmailBouncedAt !== null && workEmailBouncedAt !== undefined && workEmailBouncedAt !== "") return false;
  const effective = effectiveVerifiedMs(verifiedAt);
  if (effective === null || !Number.isFinite(nowMs)) return false;
  return nowMs - effective < REVERIFY_WINDOW_MS;
}

/** Routing freshness: every verified referrer counts while REVERIFY_ENFORCE is off; on, the 30-day/bounce rule applies. */
export function isReferrerReverifyCurrent(
  verifiedAt: Date | string | number | null | undefined,
  nowMs: number,
  workEmailBouncedAt: Date | string | number | null | undefined = null,
  enforce: boolean = reverifyEnforceEnabled(),
): boolean {
  return !enforce || isReferrerWorkEmailFresh(verifiedAt, nowMs, workEmailBouncedAt);
}
