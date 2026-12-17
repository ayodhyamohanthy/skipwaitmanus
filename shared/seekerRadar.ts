// RADAR-seeker-home (D-552, packet docs/plans/STICKY-homes.md): the signed-in
// seeker's home at /radar, composed from data that already exists (no new
// schema). This module owns the strict wire contract for the read endpoint and
// the pure helpers both sides share.
//
// Wire envelope:
//   GET /api/seeker/radar[?since=<ISO datetime>] -> 200 { generatedAt, since, targets }
// Signed-in seeker only; every target is a company the seeker already asked
// about or chose (saved alert, Open to referrals target, or a company they
// requested at). No counts beyond the seeker's own rows, no ranking, no badge.
import { z } from "zod";
import { companySlugSchema } from "./companies";

export const SEEKER_RADAR_PATH = "/api/seeker/radar";
export const SEEKER_RADAR_DEFAULT_SINCE_DAYS = 7;
export const SEEKER_RADAR_MAX_SINCE_DAYS = 30;
export const SEEKER_RADAR_MAX_TARGETS = 50;
export const SEEKER_RADAR_MAX_ROLES_PER_COMPANY = 5;
export const SEEKER_RADAR_LOAD_ERROR = "We could not load your radar. Try again.";
export const SEEKER_RADAR_SIGN_IN_ERROR = "Sign in to see your radar.";

const DAY_MS = 24 * 60 * 60 * 1000;
const timestampSchema = z.iso.datetime();
const positiveIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Why a company is on the seeker's radar; the union of these sources de-duplicates by company slug. */
export const radarTargetSourceSchema = z.enum(["saved_alert", "open_to_referrals", "requested"]);
export type RadarTargetSource = z.infer<typeof radarTargetSourceSchema>;

/** D-439/D-360: the same two coverage facts the company page shows, never a count. */
export const radarInsiderCoverageSchema = z.enum(["present", "none"]);
export type RadarInsiderCoverage = z.infer<typeof radarInsiderCoverageSchema>;

/** The seeker's own latest request state at this company (status vocabulary from referralRequests). */
export const radarRequestStateSchema = z.enum(["pending", "approved", "intro_made", "interview", "offer", "declined", "withdrawn", "closed"]);
export type RadarRequestState = z.infer<typeof radarRequestStateSchema>;

/** One open matching role from the jobs index, newest first within the target. */
export const radarRoleSchema = z.strictObject({
  id: positiveIdSchema,
  title: z.string().trim().min(1).max(300),
  location: z.string().trim().min(1).max(300).nullable(),
  applyUrl: z.string().url().max(2048),
  publishedAt: timestampSchema.nullable(),
});
export type RadarRole = z.infer<typeof radarRoleSchema>;

export const radarTargetSchema = z.strictObject({
  slug: companySlugSchema,
  name: z.string().trim().min(1).max(255),
  /** Sorted unique sources that put this company on the radar. */
  sources: z.array(radarTargetSourceSchema).min(1).max(3)
    .refine(sources => new Set(sources).size === sources.length, "List each source once"),
  insiderCoverage: radarInsiderCoverageSchema,
  /** true: a circle of the seeker's has a verified insider here; null while circles are switched off. */
  circleCoverage: z.boolean().nullable(),
  requestState: radarRequestStateSchema.nullable(),
  /** Open roles published at or after `newRolesSince`, at most SEEKER_RADAR_MAX_ROLES_PER_COMPANY. */
  newRoles: z.array(radarRoleSchema).max(SEEKER_RADAR_MAX_ROLES_PER_COMPANY),
  newRolesSince: timestampSchema,
});
export type RadarTarget = z.infer<typeof radarTargetSchema>;

export const seekerRadarSchema = z.strictObject({
  generatedAt: timestampSchema,
  /** The seeker's last radar visit the server was given, or the default window when none was sent. */
  since: timestampSchema,
  targets: z.array(radarTargetSchema).max(SEEKER_RADAR_MAX_TARGETS),
});
export type SeekerRadar = z.infer<typeof seekerRadarSchema>;

/** Query accepted on the read route: only `since`; everything else is refused by the strict object. */
export const seekerRadarQuerySchema = z.strictObject({ since: timestampSchema.optional() });
export type SeekerRadarQuery = z.infer<typeof seekerRadarQuerySchema>;

/**
 * The "new roles since the last visit" window, dated in the response. A valid
 * past `since` is kept; a missing, unreadable or future value falls back to now;
 * anything older than SEEKER_RADAR_MAX_SINCE_DAYS is clamped to that horizon.
 */
export function resolveRadarSince(raw: string | null | undefined, nowMs: number): string {
  if (!Number.isFinite(nowMs)) throw new Error("Invalid radar clock");
  const now = Math.trunc(nowMs);
  const floor = now - SEEKER_RADAR_MAX_SINCE_DAYS * DAY_MS;
  const fallback = now - SEEKER_RADAR_DEFAULT_SINCE_DAYS * DAY_MS;
  if (typeof raw !== "string" || raw.trim() === "") return new Date(fallback).toISOString();
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return new Date(fallback).toISOString();
  const at = Math.trunc(parsed);
  if (at >= now) return new Date(now).toISOString();
  if (at <= floor) return new Date(floor).toISOString();
  return new Date(at).toISOString();
}
