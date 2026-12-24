// GIVING-card (D-557, packet docs/plans/FEATURE-map-gaps.md): the referrer's opt-in public giving record.
// One strict contract for the owner's settings, the public card and its share line. A card is off by
// default, can be turned off at any time, and never carries a rank, sort key or badge (D-176).
// Every count says what backs it: "verified" only with proof (an ATS receipt, D-179, or reports from
// both sides), otherwise "reported". SkipWait never pays referrers (D-055) and never sells a referral.
import { z } from "zod";
import { referralOutcomeValueSchema } from "./referralOutcomes";

export const GIVING_CARD_ME_PATH = "/api/giving-card/me";
export const GIVING_CARD_DEFAULT_SETTINGS = {
  enabled: false,
  showOnLink: true,
  showOnLinkedIn: true,
  showBesideName: true,
} as const;

export const GIVING_CARD_OPT_IN_LINE = "Off by default. Turn it off at any time.";
export const GIVING_CARD_NEVER_RANKED_LINE = "Shown only because you chose to share it. Never ranked, sorted or badged.";
export const GIVING_CARD_PROOF_LINE = "\u201cVerified\u201d means an ATS referral receipt or both sides reporting the same outcome; otherwise it is reported.";
export const GIVING_CARD_LOAD_ERROR = "We could not load your giving card.";
export const GIVING_CARD_SAVE_ERROR = "We could not save your giving card.";
export const GIVING_CARD_SIGN_IN_ERROR = "Sign in with your work email to manage your giving card.";
export const GIVING_CARD_UNVERIFIED_ERROR = "Verify your company email to share your giving card.";

const signedCountSchema = z.number().int().min(0).max(2147483647);
const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/)
  .refine(value => utcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");

export const givingCardSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  showOnLink: z.boolean(),
  showOnLinkedIn: z.boolean(),
  showBesideName: z.boolean(),
});
export type GivingCardSettings = z.infer<typeof givingCardSettingsSchema>;
export const givingCardWriteSchema = givingCardSettingsSchema;

export const givingCardMetricSchema = z.strictObject({
  total: signedCountSchema,
  verified: signedCountSchema,
  reported: signedCountSchema,
}).refine(metric => metric.verified + metric.reported === metric.total, "Verified and reported must add up to the total");
export type GivingCardMetric = z.infer<typeof givingCardMetricSchema>;

export const givingCardCountsSchema = z.strictObject({
  referred: givingCardMetricSchema,
  interviews: givingCardMetricSchema,
  hired: givingCardMetricSchema,
});
export type GivingCardCounts = z.infer<typeof givingCardCountsSchema>;

export const givingCardSchema = z.strictObject({
  counts: givingCardCountsSchema,
  asOf: utcDaySchema,
});
export type GivingCard = z.infer<typeof givingCardSchema>;

export const givingCardOwnerResponseSchema = z.strictObject({
  settings: givingCardSettingsSchema,
  card: givingCardSchema,
  /** The referrer's own public link for the LinkedIn line, when one exists. */
  shareUrl: z.url().max(2048).nullable(),
});
export type GivingCardOwnerResponse = z.infer<typeof givingCardOwnerResponseSchema>;

export const givingCardPublicResponseSchema = z.strictObject({ card: givingCardSchema });
export type GivingCardPublicResponse = z.infer<typeof givingCardPublicResponseSchema>;

export const givingCardErrorSchema = z.strictObject({ error: z.string().trim().min(1).max(200) });
export type GivingCardError = z.infer<typeof givingCardErrorSchema>;

export const givingCardLinkPath = (linkCode: string): string => `/api/giving-card/link/${encodeURIComponent(linkCode)}`;
export const givingCardVanityPath = (companySlug: string, vanityAlias: string): string =>
  `/api/giving-card/vanity/${encodeURIComponent(companySlug)}/${encodeURIComponent(vanityAlias)}`;
export const givingCardProfilePath = (handle: string): string => `/api/giving-card/profile/${encodeURIComponent(handle)}`;
export const givingCardRequestPath = (requestId: number): string => `/api/giving-card/request/${requestId}`;

/** One referred request's facts as the public card may count them; no person id, role or company. */
export const givingCardReferralFactSchema = z.strictObject({
  requestId: z.number().int().min(1).max(2147483647),
  atsReceiptVerified: z.boolean(),
  referrerReport: z.strictObject({ value: referralOutcomeValueSchema.nullable() }).nullable(),
  /** A seeker report counts only when the seeker chose to share it with the referrer. */
  seekerReport: z.strictObject({ value: referralOutcomeValueSchema.nullable(), shareWithPartner: z.boolean() }).nullable(),
});
export type GivingCardReferralFact = z.infer<typeof givingCardReferralFactSchema>;

const OUTCOME_RANK: Record<z.infer<typeof referralOutcomeValueSchema>, number> = {
  no_news: 0,
  referred: 1,
  interview: 2,
  offer: 3,
  hired: 4,
};

const emptyMetric = (): GivingCardMetric => ({ total: 0, verified: 0, reported: 0 });
const addCount = (metric: GivingCardMetric, verified: boolean): void => {
  metric.total += 1;
  if (verified) metric.verified += 1;
  else metric.reported += 1;
};

/**
 * Pure card projection from referred requests only. Every request counts as one referral; an
 * interview or hire counts only when at least one side reports it, and is verified only when both
 * sides report at least that outcome. A referral is verified by an ATS receipt (D-179) or by both
 * sides reporting it. The projection has no sorting or ranking field at all (D-176).
 */
export function buildGivingCard(facts: readonly GivingCardReferralFact[], now: Date): GivingCard {
  const parsedFacts = z.array(givingCardReferralFactSchema).parse(facts);
  const counts: GivingCardCounts = { referred: emptyMetric(), interviews: emptyMetric(), hired: emptyMetric() };
  for (const fact of parsedFacts) {
    const seekerRank = fact.seekerReport?.shareWithPartner && fact.seekerReport.value
      ? OUTCOME_RANK[fact.seekerReport.value] : 0;
    const referrerRank = fact.referrerReport?.value ? OUTCOME_RANK[fact.referrerReport.value] : 0;
    const bothSides = (threshold: number) => seekerRank >= threshold && referrerRank >= threshold;
    addCount(counts.referred, fact.atsReceiptVerified || bothSides(1));
    if (Math.max(seekerRank, referrerRank) >= 2) addCount(counts.interviews, bothSides(2));
    if (Math.max(seekerRank, referrerRank) >= 4) addCount(counts.hired, bothSides(4));
  }
  return givingCardSchema.parse({ counts, asOf: now.toISOString().slice(0, 10) });
}

/** The truthful backing label for one count: verified only when proof backs every counted unit. */
export function givingCardBackingText(metric: GivingCardMetric): string {
  if (metric.total === 0) return "reported";
  if (metric.reported === 0) return "verified";
  if (metric.verified === 0) return "reported";
  return `${metric.verified} verified, ${metric.reported} reported`;
}

export function givingCardCountLabel(key: "referred" | "interviews" | "hired"): string {
  return key === "referred" ? "Referred" : key === "interviews" ? "Interviews" : "Hired";
}

export function givingCardMetricDisplay(key: "referred" | "interviews" | "hired", metric: GivingCardMetric): string {
  if (key === "referred") return `Referred ${metric.total}`;
  if (key === "interviews") return `${metric.total} ${metric.total === 1 ? "interview" : "interviews"}`;
  return `${metric.total} hired`;
}

/** The headline example from D-557: "Referred 30 · 12 interviews · 5 hired". */
export function givingCardHeadline(card: GivingCard): string {
  return [
    givingCardMetricDisplay("referred", card.counts.referred),
    givingCardMetricDisplay("interviews", card.counts.interviews),
    givingCardMetricDisplay("hired", card.counts.hired),
  ].join(" \u00b7 ");
}

/** The same counts with each one's backing, for a share line or accessible summary. */
export function givingCardSummaryText(card: GivingCard): string {
  return [
    `Referred ${card.counts.referred.total} (${givingCardBackingText(card.counts.referred)})`,
    `${card.counts.interviews.total} ${card.counts.interviews.total === 1 ? "interview" : "interviews"} (${givingCardBackingText(card.counts.interviews)})`,
    `${card.counts.hired.total} hired (${givingCardBackingText(card.counts.hired)})`,
  ].join(" \u00b7 ");
}

/** A ready-to-paste LinkedIn line. Every count keeps its backing; nothing promises an outcome. */
export function givingCardShareLine(card: GivingCard, url: string): string {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Share URL must be an absolute http(s) URL"); }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) {
    throw new Error("Share URL must be an absolute http(s) URL");
  }
  const safeCard = givingCardSchema.parse(card);
  return `My SkipWait giving record: ${givingCardSummaryText(safeCard)}. ${url}`;
}

/** LinkedIn's own compose intent, used by the copy/share action without calling any API. */
export function givingCardLinkedInShareHref(line: string): string {
  return `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(line)}`;
}

/** Owner can preview the exact public card regardless of the switches; public reads check placement. */
export function givingCardVisibleAt(settings: GivingCardSettings, placement: "link" | "linkedin" | "besideName"): boolean {
  if (!settings.enabled) return false;
  if (placement === "link") return settings.showOnLink;
  if (placement === "linkedin") return settings.showOnLinkedIn;
  return settings.showBesideName;
}

/** The path a public reader calls for one placement; returns null where that placement is off. */
export function givingCardPlacementVisible(settings: GivingCardSettings, placement: "link" | "besideName"): boolean {
  return placement === "link"
    ? givingCardSettingsSchema.parse(settings).enabled && settings.showOnLink
    : givingCardSettingsSchema.parse(settings).enabled && settings.showBesideName;
}
