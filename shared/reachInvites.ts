import { z } from "zod";

/**
 * D-450 (5) / D-532 weekly invitation arrival contracts.
 *
 * Two counts only, aggregate and private: verified referrers who arrived through an invitation and seekers who
 * arrived through one. Authoritative arrival time comes from the application clock at the completing identity or
 * invitation event, never from a reward, claim or current work-email verification date. Events are deduplicated at
 * the canonical person. Incomplete attribution is reported as unavailable with its stated channel coverage, never as
 * zero; an authoritative zero is valid only for a fully covered period.
 *
 * Contracts only. No emitter, storage, UI or switch lives here; collection stays off under REACH_TELEMETRY_ENABLED.
 */

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
// Same strict round-tripping shapes as shared/reach.ts; kept local so shared/reach.ts can embed this contract
// without a module-initialization cycle. shared/reachInvites.test.ts pins the equivalence.
export const reachInviteUtcTimestampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
export const reachInviteUtcDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => reachInviteUtcTimestampSchema.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");
const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const personIdSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const mondaySchema = reachInviteUtcDaySchema.refine(day => new Date(Date.parse(`${day}T00:00:00.000Z`)).getUTCDay() === 1, "Use a UTC Monday");
function clockTime(now: Date): number {
  const time = now.getTime();
  if (!Number.isFinite(time)) throw new Error("Invitation arrivals require a valid application clock");
  return time;
}

/** The only invitation channels that can supply an arrival count, in their canonical report order. */
export const REACH_INVITE_CHANNELS = ["company_coverage_invite", "personal_referral_invite"] as const;
export const reachInviteChannelSchema = z.enum(REACH_INVITE_CHANNELS);
export type ReachInviteChannel = z.infer<typeof reachInviteChannelSchema>;

export const reachInviteRoleSchema = z.enum(["seeker", "referrer"]);
export type ReachInviteRole = z.infer<typeof reachInviteRoleSchema>;

/** Authoritative role proof: a verified work email for referrers, a verified primary email for seekers. */
export const reachInviteRoleEvidenceSchema = z.enum(["verified_work_email", "verified_primary_email"]);
export type ReachInviteRoleEvidence = z.infer<typeof reachInviteRoleEvidenceSchema>;

const arrivalEventShape = {
  canonicalPersonId: personIdSchema,
  channel: reachInviteChannelSchema,
  role: reachInviteRoleSchema,
  roleEvidence: reachInviteRoleEvidenceSchema,
  arrivedAt: reachInviteUtcTimestampSchema,
};

/** Private canonical-person event, only for the backend: no email, hash, query, token, IP or arbitrary metadata. */
export const reachInviteArrivalEventSchema = z.strictObject(arrivalEventShape).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", path: ["role"], message });
  if (value.channel === "company_coverage_invite") {
    if (value.role !== "referrer" || value.roleEvidence !== "verified_work_email") fail("A company coverage invitation brings a verified referrer");
  } else if (value.role !== "seeker" || value.roleEvidence !== "verified_primary_email") fail("A personal referral invitation brings a verified primary-email seeker");
});
export type ReachInviteArrivalEvent = z.infer<typeof reachInviteArrivalEventSchema>;

/** Apply on every recording, before any write: an arrival cannot be meaningfully in the future. */
export function reachInviteArrivalEventSchemaAt(now: Date) {
  const time = clockTime(now);
  return reachInviteArrivalEventSchema.refine(value => Date.parse(value.arrivedAt) <= time + 30_000, {
    message: "Arrival time is ahead of the application clock", path: ["arrivedAt"],
  });
}

/**
 * Whether a channel has attributed arrivals since a stated instant. `coveredFrom` is present exactly when covered;
 * an uncovered channel never claims a coverage start. No per-person or per-invitation fields belong here.
 */
const coverageShape = {
  channel: reachInviteChannelSchema,
  covered: z.boolean(),
  coveredFrom: reachInviteUtcTimestampSchema.nullable(),
};
export const reachInviteChannelCoverageSchema = z.strictObject(coverageShape).refine(value =>
  value.covered === (value.coveredFrom !== null), "State a coverage start exactly when the channel is covered");
export type ReachInviteChannelCoverage = z.infer<typeof reachInviteChannelCoverageSchema>;

export const REACH_INVITE_PLACEHOLDER_COVERAGE: readonly ReachInviteChannelCoverage[] = Object.freeze(
  REACH_INVITE_CHANNELS.map(channel => Object.freeze({ channel, covered: false, coveredFrom: null })),
);

const inviteCountsShape = {
  verifiedReferrersArrivedThroughInvite: countSchema.nullable(),
  seekersArrivedThroughInvite: countSchema.nullable(),
};

/**
 * Weekly aggregate invitation-arrival block. `ok` needs both channels covered and both counts known; `partial` needs at
 * least one uncovered channel, a null count for every uncovered channel and a known count for every covered one;
 * `unavailable` has no usable attribution and no counts at all.
 */
export const reachInviteWeeklyReportSchema = z.strictObject({
  weekStart: mondaySchema, weekEndExclusive: reachInviteUtcTimestampSchema,
  state: z.enum(["ok", "partial", "unavailable"]),
  channels: z.array(reachInviteChannelCoverageSchema).length(REACH_INVITE_CHANNELS.length),
  ...inviteCountsShape,
}).superRefine((value, ctx) => {
  const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  const start = Date.parse(`${value.weekStart}T00:00:00.000Z`);
  const end = Date.parse(value.weekEndExclusive);
  // An empty half-week at the exact first instant of the week (end == start) matches the parent report contract:
  // allowed, but it cannot contain arrivals.
  if (end < start || end > start + WEEK_MS) {
    fail("weekEndExclusive", "Use the exact half-open UTC week, ending inside its seven days");
  }
  if (end === start && ((value.verifiedReferrersArrivedThroughInvite ?? 0) > 0 || (value.seekersArrivedThroughInvite ?? 0) > 0)) {
    fail("weekEndExclusive", "A week that has not started cannot contain invitation arrivals");
  }
  if (value.channels.some((entry, index) => entry.channel !== REACH_INVITE_CHANNELS[index])) {
    fail("channels", "List every invitation channel once, in canonical order");
  }
  const byChannel = new Map(value.channels.map(entry => [entry.channel, entry]));
  const covered = REACH_INVITE_CHANNELS.filter(channel => byChannel.get(channel)?.covered);
  const countFor = (channel: ReachInviteChannel): number | null => channel === "company_coverage_invite"
    ? value.verifiedReferrersArrivedThroughInvite : value.seekersArrivedThroughInvite;
  for (const channel of REACH_INVITE_CHANNELS) {
    const known = countFor(channel) !== null;
    if (known !== (byChannel.get(channel)?.covered === true)) {
      fail(channel === "company_coverage_invite" ? "verifiedReferrersArrivedThroughInvite" : "seekersArrivedThroughInvite",
        "A count is known exactly when its channel is covered");
    }
  }
  if (value.state === "ok" && covered.length !== REACH_INVITE_CHANNELS.length) fail("state", "An ok week needs every channel covered");
  if (value.state === "partial" && (covered.length === 0 || covered.length === REACH_INVITE_CHANNELS.length)) {
    fail("state", "A partial week needs at least one covered and one uncovered channel");
  }
  if (value.state === "unavailable" && (covered.length !== 0 || value.verifiedReferrersArrivedThroughInvite !== null || value.seekersArrivedThroughInvite !== null)) {
    fail("state", "An unavailable week carries no covered channel and no counts");
  }
  const coveredFrom = value.channels.flatMap(entry => entry.coveredFrom === null ? [] : [Date.parse(entry.coveredFrom)]);
  if (coveredFrom.some(time => time > end)) {
    fail("channels", "Coverage must have started by the end of the reported week");
  }
});
export type ReachInviteWeeklyReport = z.infer<typeof reachInviteWeeklyReportSchema>;

/** The honest default the report shows until invitation evidence exists: unavailable, with every channel stated. */
export function reachInviteWeeklyReportUnavailable(input: { weekStart: string; weekEndExclusive: string }): ReachInviteWeeklyReport {
  return reachInviteWeeklyReportSchema.parse({
    weekStart: input.weekStart, weekEndExclusive: input.weekEndExclusive,
    state: "unavailable", channels: REACH_INVITE_PLACEHOLDER_COVERAGE,
    verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
  });
}
