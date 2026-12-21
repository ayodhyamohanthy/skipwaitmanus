// PITCH-card (D-556, packet docs/plans/FEATURE-map-gaps.md): the seeker's referral-ready
// pitch card, one card per target role. The card lives on the seeker's own device (never
// uploaded); the server only returns the seeker's real profile facts to prefill it
// (GET /api/pitch-card). Every field is the seeker's own words or an existing profile fact:
// blanks stay blank and nothing is invented (D-086). The 3-part factual brief builds on the
// PITCH-contracts slots (shared/pitchBuilder.ts) and is composed from the seeker's words only.
import { z } from "zod";
import { composePeerPitch } from "./pitchBuilder";
import { WHY_ME_MAX, type WhyMeReasons } from "./whyMe";

/** The one read endpoint: the signed-in seeker's real profile facts for prefilling a card. */
export const PITCH_CARD_PATH = "/api/pitch-card";
/** Device-local storage key for the seeker's own cards (versioned strict store). */
export const PITCH_CARD_STORAGE_KEY = "skipwait:pitch-cards:v1";

export const PITCH_CARD_LIMITS = Object.freeze({
  cards: 10,
  targetRole: 120,
  currentCompany: 120,
  skill: 60,
  skills: 20,
  targetRoleItem: 80,
  targetRoles: 5,
  location: 120,
  noticePeriodDays: 365,
  briefSlot: 300,
});

const CONTROL_OR_HTML_TAG = /<(?:!|\?|\/?[A-Za-z])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const plain = (max: number) => z.string().trim().max(max)
  .refine(value => !CONTROL_OR_HTML_TAG.test(value), "Use plain text without HTML tags or control characters");
const requiredText = (max: number) => plain(max).min(1, "Fill this in");
const nullableText = (max: number) => requiredText(max).nullable();
const uniqueList = (max: number, length: number) => z.array(requiredText(length)).max(max)
  .refine(values => new Set(values.map(value => value.toLowerCase())).size === values.length, "List each value once");

/** The PITCH-contracts 3-slot brief, every slot required so no fallback sentence is invented. */
export const pitchCardBriefSchema = z.strictObject({
  shippedWork: requiredText(PITCH_CARD_LIMITS.briefSlot),
  measurableImpact: requiredText(PITCH_CARD_LIMITS.briefSlot),
  whyThisTeam: requiredText(PITCH_CARD_LIMITS.briefSlot),
});
export type PitchCardBrief = z.infer<typeof pitchCardBriefSchema>;

export const pitchCardDraftSchema = z.strictObject({
  targetRole: requiredText(PITCH_CARD_LIMITS.targetRole),
  skills: uniqueList(PITCH_CARD_LIMITS.skills, PITCH_CARD_LIMITS.skill),
  currentCompany: nullableText(PITCH_CARD_LIMITS.currentCompany),
  targetRoles: uniqueList(PITCH_CARD_LIMITS.targetRoles, PITCH_CARD_LIMITS.targetRoleItem),
  location: nullableText(PITCH_CARD_LIMITS.location),
  noticePeriodDays: z.number().int().min(0).max(PITCH_CARD_LIMITS.noticePeriodDays).nullable(),
  brief: pitchCardBriefSchema,
});
export type PitchCardDraft = z.infer<typeof pitchCardDraftSchema>;

const MAX_COMPOSED_BRIEF = PITCH_CARD_LIMITS.briefSlot * 3 + 120;

const pitchCardBaseSchema = pitchCardDraftSchema.extend({
  composedBrief: requiredText(MAX_COMPOSED_BRIEF),
  savedAt: z.iso.datetime(),
});

/** A built card: the draft plus its deterministic composed brief and when it was saved. */
export const pitchCardSchema = pitchCardBaseSchema.refine(
  card => card.composedBrief === composePeerPitch(card.brief),
  "The brief must be the deterministic composition of its three facts",
);
export type PitchCard = z.infer<typeof pitchCardSchema>;

/** Builds the built card from a draft; the brief is composed from the seeker's own words only. */
export function buildPitchCard(raw: unknown, savedAt: string | Date = new Date()): PitchCard {
  const draft = pitchCardDraftSchema.parse(raw);
  const iso = savedAt instanceof Date ? savedAt.toISOString() : new Date(savedAt).toISOString();
  return pitchCardSchema.parse({ ...draft, composedBrief: composePeerPitch(draft.brief), savedAt: iso });
}

function noticePeriodLine(days: number): string {
  if (days === 0) return "Notice period: Immediate";
  return `Notice period: ${days} ${days === 1 ? "day" : "days"}`;
}

/** Plain text the seeker can copy and a referrer can forward. Missing facts are left out, never filled in. */
export function composePitchCardText(card: PitchCard): string {
  const parsed = pitchCardSchema.parse(card);
  const lines = [`Referral card: ${parsed.targetRole}`];
  if (parsed.skills.length > 0) lines.push(`Skills: ${parsed.skills.join(", ")}`);
  if (parsed.currentCompany !== null) lines.push(`Current company: ${parsed.currentCompany}`);
  if (parsed.targetRoles.length > 0) lines.push(`Target roles: ${parsed.targetRoles.join(", ")}`);
  if (parsed.location !== null) lines.push(`Location: ${parsed.location}`);
  if (parsed.noticePeriodDays !== null) lines.push(noticePeriodLine(parsed.noticePeriodDays));
  lines.push(`Brief: ${parsed.composedBrief}`);
  return lines.join("\n");
}

function clipReason(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= WHY_ME_MAX) return clean;
  return clean.slice(0, WHY_ME_MAX).trimEnd();
}

/** The three brief slots for the request form's "Why me" reasons, clipped to WHY_ME_MAX with no added words. */
export function pitchCardToReasons(card: Pick<PitchCard, "brief">): WhyMeReasons {
  const brief = pitchCardBriefSchema.parse(card.brief);
  return [clipReason(brief.shippedWork), clipReason(brief.measurableImpact), clipReason(brief.whyThisTeam)];
}

/** Real profile facts a signed-in seeker's card may start from; empty fields stay empty, never invented. */
export const pitchCardPrefillSchema = z.strictObject({
  skills: uniqueList(PITCH_CARD_LIMITS.skills, PITCH_CARD_LIMITS.skill),
  currentCompany: nullableText(PITCH_CARD_LIMITS.currentCompany),
  targetRoles: uniqueList(PITCH_CARD_LIMITS.targetRoles, PITCH_CARD_LIMITS.targetRoleItem),
  location: nullableText(PITCH_CARD_LIMITS.location),
});
export type PitchCardPrefill = z.infer<typeof pitchCardPrefillSchema>;

export const pitchCardPrefillResponseSchema = z.strictObject({
  prefill: pitchCardPrefillSchema,
});
export type PitchCardPrefillResponse = z.infer<typeof pitchCardPrefillResponseSchema>;

/** Versioned strict store on the seeker's device: at most one card per target role (case-insensitive). */
export const pitchCardStoreSchema = z.strictObject({
  version: z.literal(1),
  cards: z.array(pitchCardSchema).max(PITCH_CARD_LIMITS.cards)
    .refine(cards => new Set(cards.map(card => card.targetRole.toLowerCase())).size === cards.length, "One card per target role"),
});
export type PitchCardStore = z.infer<typeof pitchCardStoreSchema>;

/** Any unreadable, old-version or tampered store reads as empty: a bad entry is never shown as a card. */
export function parsePitchCardStore(raw: string | null | undefined): PitchCard[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return []; }
  const parsed = pitchCardStoreSchema.safeParse(json);
  if (!parsed.success) return [];
  return [...parsed.data.cards].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt) || a.targetRole.localeCompare(b.targetRole));
}

export function serializePitchCardStore(cards: readonly PitchCard[]): string {
  return JSON.stringify(pitchCardStoreSchema.parse({ version: 1, cards }));
}

/** Saves one card per target role (replacing the older card for that role) and keeps the newest cards only. */
export function upsertPitchCard(cards: readonly PitchCard[], card: PitchCard): PitchCard[] {
  const next = pitchCardSchema.parse(card);
  const kept = cards.filter(existing => existing.targetRole.toLowerCase() !== next.targetRole.toLowerCase());
  return [next, ...kept]
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt) || a.targetRole.localeCompare(b.targetRole))
    .slice(0, PITCH_CARD_LIMITS.cards);
}

export function removePitchCard(cards: readonly PitchCard[], targetRole: string): PitchCard[] {
  const key = targetRole.trim().toLowerCase();
  return cards.filter(card => card.targetRole.toLowerCase() !== key);
}
