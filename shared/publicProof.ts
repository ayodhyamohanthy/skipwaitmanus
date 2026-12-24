import { z } from "zod";
import { companySlugSchema } from "./companies";
import { roundCompanyResponseTimeHours } from "./companyResponseTime";

/**
 * PROOF-public (D-088, D-426 floors): the public proof figures on skipwait.me.
 * Accept rate, response time, referrals completed and consented shared outcomes are
 * computed from real rows on every read and each names its source and UTC date (D-088).
 * A block below its k-anonymity floor answers `insufficient`, never a zero or a small count
 * (D-086/D-104; D-438 adds the three-distinct-referrers floor). No person, request, email
 * or other identity field exists in the payload.
 *
 * Setting PUBLIC_PROOF_ENABLED to false is the one-line rollback: `GET /api/public-proof`
 * answers 404 and the landing section renders nothing.
 */
export const PUBLIC_PROOF_ENABLED = true;
export const PUBLIC_PROOF_VERSION = 1 as const;
export const PUBLIC_PROOF_WINDOW_DAYS = 90;
/** Distinct answered requests needed before accept rate, response time or completed referrals show (D-086/D-104). */
export const PUBLIC_PROOF_MIN_ANSWERED = 3;
/** Distinct canonical deciding referrers needed before a rate or median shows (D-438). */
export const PUBLIC_PROOF_MIN_REFERRERS = 3;
/** Distinct completed referrals needed before the count shows. */
export const PUBLIC_PROOF_MIN_REFERRALS = 3;
/** At most this many consented company outcome buckets are listed on the public proof section. */
export const PUBLIC_PROOF_MAX_SHARED_COMPANIES = 6;

export const PUBLIC_PROOF_DECISION_ACTIONS = ["approve", "review", "pass"] as const;
/** Statuses that mean the referral actually happened. */
export const PUBLIC_PROOF_REFERRED_STATUSES = ["intro_made", "interview", "offer"] as const;
/** The public outcome values the existing D-426 projection may publish (`no_news` stays private). */
export const PUBLIC_PROOF_PUBLIC_OUTCOMES = ["referred", "interview", "offer", "hired"] as const;
export type PublicProofOutcomeValue = (typeof PUBLIC_PROOF_PUBLIC_OUTCOMES)[number];

/** D-088: every figure names its live source. These exact labels are printed beside each block. */
export const PUBLIC_PROOF_SOURCES = {
  referrals: "SkipWait referral records",
  outcomes: "Self-reported by people using SkipWait, not employer-verified",
} as const;
export type PublicProofSource = keyof typeof PUBLIC_PROOF_SOURCES;

export const PUBLIC_PROOF_OUTCOME_LABELS: Record<PublicProofOutcomeValue, string> = {
  referred: "Referred",
  interview: "Interview",
  offer: "Offer",
  hired: "Hired",
};

const utcDaySchema = z.string().length(10).regex(/^[1-9]\d{3}-\d{2}-\d{2}$/).refine(
  value => Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value,
  "Use a real UTC day",
);
const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const floorCountSchema = z.number().int().min(PUBLIC_PROOF_MIN_ANSWERED).max(Number.MAX_SAFE_INTEGER);
const sharedOutcomeValueSchema = z.enum(PUBLIC_PROOF_PUBLIC_OUTCOMES);
export const publicProofSharedCompanySchema = z.strictObject({
  slug: companySlugSchema,
  name: z.string().min(1).max(120),
  counts: z.array(z.strictObject({ value: sharedOutcomeValueSchema, count: z.number().int().min(3).max(Number.MAX_SAFE_INTEGER) }))
    .min(1).max(PUBLIC_PROOF_PUBLIC_OUTCOMES.length)
    .refine(rows => new Set(rows.map(row => row.value)).size === rows.length, "Use distinct outcome buckets"),
});
export type PublicProofSharedCompany = z.infer<typeof publicProofSharedCompanySchema>;

const referralsBase = { source: z.literal("referrals"), asOf: utcDaySchema };
const outcomesBase = { source: z.literal("outcomes"), asOf: utcDaySchema };

/** The single public response contract. Every shown number is >= its floor; insufficient blocks carry no number. */
export const publicProofReportSchema = z.strictObject({
  version: z.literal(PUBLIC_PROOF_VERSION),
  windowDays: z.literal(PUBLIC_PROOF_WINDOW_DAYS),
  asOf: utcDaySchema,
  blocks: z.strictObject({
    acceptRate: z.union([
      z.strictObject({ ...referralsBase, state: z.literal("shown"), percent: z.number().int().min(0).max(100), answeredRequests: floorCountSchema }),
      z.strictObject({ ...referralsBase, state: z.literal("insufficient") }),
    ]),
    responseTime: z.union([
      z.strictObject({ ...referralsBase, state: z.literal("shown"), medianHoursRoundedUp: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), answeredRequests: floorCountSchema }),
      z.strictObject({ ...referralsBase, state: z.literal("insufficient") }),
    ]),
    referralsCompleted: z.union([
      z.strictObject({ ...referralsBase, state: z.literal("shown"), count: z.number().int().min(PUBLIC_PROOF_MIN_REFERRALS).max(Number.MAX_SAFE_INTEGER) }),
      z.strictObject({ ...referralsBase, state: z.literal("insufficient") }),
    ]),
    consentedStories: z.union([
      z.strictObject({ ...outcomesBase, state: z.literal("shown"), companies: z.array(publicProofSharedCompanySchema).min(1).max(PUBLIC_PROOF_MAX_SHARED_COMPANIES) }),
      z.strictObject({ ...outcomesBase, state: z.literal("insufficient") }),
    ]),
  }),
});
export type PublicProofReport = z.infer<typeof publicProofReportSchema>;

/** One real request's first referrer decision. Built only from rows of non-sandbox, non-operator accounts. */
export type PublicProofDecision = {
  requestId: number;
  /** Epoch ms of the request's first referrer decision (approve, review or pass). */
  decidedAtMs: number;
  /** Epoch ms the request first became visible to a referrer, or null when it never became visible. */
  visibleAtMs: number | null;
  /** True when that first decision accepted the request. */
  approved: boolean;
  /** Canonical person id of the deciding referrer (aliases count once). */
  decidingPersonId: number;
};
export type PublicProofSharedOutcome = {
  slug: string;
  name: string;
  counts: readonly { value: PublicProofOutcomeValue; count: number }[];
};
export type PublicProofFacts = {
  decisions: readonly PublicProofDecision[];
  completedReferralRequestIds: readonly number[];
  sharedOutcomes: readonly PublicProofSharedOutcome[];
};

const isId = (value: number): boolean => Number.isSafeInteger(value) && value > 0;
const isClock = (value: number | null): boolean => value === null || (Number.isSafeInteger(value) && value >= 0);
const HOUR_MS = 3_600_000;

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Pure builder: applies the 90-day window, k-anonymity floors, source and UTC date to real facts. */
export function summarizePublicProof(facts: PublicProofFacts, nowMs: number): PublicProofReport {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new Error("public_proof_invalid_clock");
  const now = new Date(nowMs);
  const asOf = now.toISOString().slice(0, 10);
  const cutoff = nowMs - PUBLIC_PROOF_WINDOW_DAYS * 24 * HOUR_MS;

  // Distinct requests by their earliest decision, whatever order the rows arrived in.
  const first = new Map<number, PublicProofDecision>();
  for (const decision of facts.decisions) {
    if (!isId(decision.requestId) || !isId(decision.decidingPersonId) || !Number.isSafeInteger(decision.decidedAtMs) || decision.decidedAtMs < 0
      || !isClock(decision.visibleAtMs) || typeof decision.approved !== "boolean") {
      throw new Error("public_proof_invalid_facts");
    }
    const prior = first.get(decision.requestId);
    if (!prior || decision.decidedAtMs < prior.decidedAtMs) first.set(decision.requestId, decision);
  }
  const inWindow = Array.from(first.values()).filter(decision => decision.decidedAtMs >= cutoff && decision.decidedAtMs <= nowMs);
  const answeredRequests = inWindow.length;
  const decidingPeople = new Set(inWindow.map(decision => decision.decidingPersonId));
  const rateReady = answeredRequests >= PUBLIC_PROOF_MIN_ANSWERED && decidingPeople.size >= PUBLIC_PROOF_MIN_REFERRERS;
  const accepted = inWindow.filter(decision => decision.approved).length;
  const acceptRate = rateReady
    ? { state: "shown" as const, source: "referrals" as const, asOf, percent: Math.round((accepted / answeredRequests) * 100), answeredRequests }
    : { state: "insufficient" as const, source: "referrals" as const, asOf };

  // Median first answer: visible requests with an answer at or after visibility, inside the window.
  const timed = inWindow.filter(decision => decision.visibleAtMs !== null && decision.visibleAtMs >= 0 && decision.visibleAtMs <= decision.decidedAtMs);
  const durations = timed.map(decision => decision.decidedAtMs - (decision.visibleAtMs as number));
  const timedPeople = new Set(timed.map(decision => decision.decidingPersonId));
  const medianMs = median(durations);
  const responseTime = medianMs !== null && durations.length >= PUBLIC_PROOF_MIN_ANSWERED && timedPeople.size >= PUBLIC_PROOF_MIN_REFERRERS
    ? { state: "shown" as const, source: "referrals" as const, asOf, medianHoursRoundedUp: roundCompanyResponseTimeHours(medianMs), answeredRequests: durations.length }
    : { state: "insufficient" as const, source: "referrals" as const, asOf };

  const completedIds = new Set<number>();
  for (const requestId of facts.completedReferralRequestIds) {
    if (!isId(requestId)) throw new Error("public_proof_invalid_facts");
    completedIds.add(requestId);
  }
  const referralsCompleted = completedIds.size >= PUBLIC_PROOF_MIN_REFERRALS
    ? { state: "shown" as const, source: "referrals" as const, asOf, count: completedIds.size }
    : { state: "insufficient" as const, source: "referrals" as const, asOf };

  // Consented shared outcomes: only buckets that already clear the D-426 three-person floor, fixed order, bounded.
  const companies = facts.sharedOutcomes.flatMap(company => {
    const counts = PUBLIC_PROOF_PUBLIC_OUTCOMES.flatMap(value => {
      const found = company.counts.find(row => row.value === value);
      return found && Number.isSafeInteger(found.count) && found.count >= 3 ? [{ value, count: found.count }] : [];
    });
    const total = counts.reduce((sum, row) => sum + row.count, 0);
    return counts.length > 0 ? [{ slug: company.slug, name: company.name, counts, total }] : [];
  }).sort((left, right) => right.total - left.total || left.name.localeCompare(right.name) || left.slug.localeCompare(right.slug))
    .slice(0, PUBLIC_PROOF_MAX_SHARED_COMPANIES)
    .map(({ slug, name, counts }) => ({ slug, name, counts }));
  const consentedStories = companies.length > 0
    ? { state: "shown" as const, source: "outcomes" as const, asOf, companies }
    : { state: "insufficient" as const, source: "outcomes" as const, asOf };

  return publicProofReportSchema.parse({
    version: PUBLIC_PROOF_VERSION,
    windowDays: PUBLIC_PROOF_WINDOW_DAYS,
    asOf,
    blocks: { acceptRate, responseTime, referralsCompleted, consentedStories },
  });
}

/** Public copy shared by the landing section and its tests; no figure is promised or invented. */
export const PUBLIC_PROOF_COPY = {
  kicker: "Public proof",
  heading: "Real numbers, with their source and date.",
  lead: "Shown only when enough real referrals back each figure.",
  acceptRateLabel: "Accept rate",
  responseTimeLabel: "Median first answer",
  referralsLabel: "Referrals completed",
  outcomesLabel: "Stories people chose to share",
  acceptRateLine: (percent: number, answeredRequests: number) =>
    `${percent}% of ${answeredRequests} answered referral requests were accepted, last ${PUBLIC_PROOF_WINDOW_DAYS} days.`,
  responseTimeLine: (duration: string, answeredRequests: number) =>
    `${duration} from a request becoming visible to a referrer's first decision, over ${answeredRequests} answered requests in the last ${PUBLIC_PROOF_WINDOW_DAYS} days.`,
  referralsLine: (count: number) => `${count} referral requests reached the referred stage.`,
  outcomesLine: (companyName: string, counts: ReadonlyArray<{ value: PublicProofOutcomeValue; count: number }>) =>
    `${companyName}: ${counts.map(row => `${PUBLIC_PROOF_OUTCOME_LABELS[row.value]} ${row.count}`).join(" · ")}`,
  insufficient: {
    acceptRate: "Shown once at least 3 requests have been answered by 3 different verified employees.",
    responseTime: "Shown once at least 3 requests have been answered by 3 different verified employees.",
    referralsCompleted: "Shown once at least 3 referrals have been completed.",
    consentedStories: "People choose whether to share an outcome in public company counts. Counts show only when at least 3 people report the same outcome.",
  },
  outcomesQualification: "Self-reported by people using SkipWait, not employer-verified. Counts show only when at least 3 people report the same outcome.",
  sourceLine: (source: PublicProofSource, asOf: string) => `${PUBLIC_PROOF_SOURCES[source]} · as of ${asOf}`,
  loading: "Loading real figures…",
  error: "Real figures are unavailable right now.",
  offline: "You're offline. Reconnect to see the latest figures.",
  retry: "Try again",
} as const;
