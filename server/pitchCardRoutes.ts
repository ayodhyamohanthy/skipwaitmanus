// PITCH-card (D-556, packet docs/plans/FEATURE-map-gaps.md): the signed-in seeker's real
// profile facts for prefilling a pitch card.
//   GET /api/pitch-card
// Read-only and private: the user id comes only from the session, never from the request.
// The card itself stays on the seeker's device; this endpoint returns only the existing
// profile facts a card may start from (skills, current company, target roles, location) and
// leaves blanks empty, so nothing is invented (D-086). The same loader and shaped prefill
// serve /api/agent/v1/pitch-card under the person's own grant (D-443, D-49000).
import type { Express, Request } from "express";
import { eq } from "drizzle-orm";
import { profiles } from "../drizzle/schema";
import { PITCH_CARD_LIMITS, PITCH_CARD_PATH, pitchCardPrefillResponseSchema, type PitchCardPrefill } from "../shared/pitchCard";
import { getDb } from "./db";
import { captureServerError } from "./sentry";

export type ProfilePrefillRow = {
  skills?: string | null;
  company?: string | null;
  openTo?: string | null;
  location?: string | null;
  searchCity?: string | null;
};

const CONTROL_OR_HTML_TAG = /<(?:!|\?|\/?[A-Za-z])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const clean = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || CONTROL_OR_HTML_TAG.test(trimmed)) return null;
  return trimmed;
};

function splitSkills(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  const values: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const value = clean(part, PITCH_CARD_LIMITS.skill);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    values.push(value);
    if (values.length >= PITCH_CARD_LIMITS.skills) break;
  }
  return values;
}

function parseTargetRoles(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let items: unknown;
  try { items = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const roles: string[] = [];
  for (const item of items) {
    const value = clean(item, PITCH_CARD_LIMITS.targetRoleItem);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    roles.push(value);
    if (roles.length >= PITCH_CARD_LIMITS.targetRoles) break;
  }
  return roles;
}

/** Pure shaping of one profile row into the strict prefill. Missing or unusable values stay empty. */
export function shapePitchCardPrefill(row: ProfilePrefillRow | undefined): PitchCardPrefill {
  return {
    skills: splitSkills(row?.skills),
    currentCompany: clean(row?.company, PITCH_CARD_LIMITS.currentCompany),
    targetRoles: parseTargetRoles(row?.openTo),
    location: clean(row?.location, PITCH_CARD_LIMITS.location) ?? clean(row?.searchCity, PITCH_CARD_LIMITS.location),
  };
}

export type PitchCardRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  loadPrefill?: (userId: number) => Promise<PitchCardPrefill>;
};

export async function loadPitchCardPrefill(userId: number): Promise<PitchCardPrefill> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const row = (await db.select({
    skills: profiles.skills, company: profiles.company, openTo: profiles.openTo, location: profiles.location, searchCity: profiles.searchCity,
  }).from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
  return shapePitchCardPrefill(row);
}

export function registerPitchCardRoutes(app: Express, deps: PitchCardRouteDeps): void {
  const loadPrefill = deps.loadPrefill ?? loadPitchCardPrefill;
  app.get(PITCH_CARD_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your pitch card details" });
      const prefill = await loadPrefill(identity.account.id);
      return res.json(pitchCardPrefillResponseSchema.parse({ prefill }));
    } catch (error) {
      captureServerError(error, { area: "pitch_card_prefill" });
      return res.status(500).json({ error: "We could not load your profile details. Try again." });
    }
  });
}
