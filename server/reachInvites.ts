// REACH-invite-backend (D-450 (5), D-532): pure invitation-arrival evidence and weekly report rules.
//
// The two weekly counts come from authoritative invitation-completion events recorded at the canonical person;
// nothing here reads a reward, claim, verification or account-creation date. An uncovered channel is reported as
// null with its coverage state, never zero: only a channel whose stated coverage began by the end of the reported
// week may report a count (zero included). No person, email, hash, query or per-person field leaves here.
import {
  REACH_INVITE_CHANNELS, reachInviteArrivalEventSchemaAt, reachInviteChannelSchema, reachInviteUtcDaySchema,
  reachInviteUtcTimestampSchema, reachInviteWeeklyReportSchema,
  type ReachInviteArrivalEvent, type ReachInviteChannel, type ReachInviteRole, type ReachInviteRoleEvidence,
  type ReachInviteWeeklyReport,
} from "../shared/reachInvites";

const INVITE_CHANNEL_IDENTITY: Readonly<Record<ReachInviteChannel, { role: ReachInviteRole; roleEvidence: ReachInviteRoleEvidence }>> = {
  company_coverage_invite: { role: "referrer", roleEvidence: "verified_work_email" },
  personal_referral_invite: { role: "seeker", roleEvidence: "verified_primary_email" },
};

/** One canonical-person arrival event from the application clock at the completing invitation event. */
export function reachInviteArrivalEventFor(input: { canonicalPersonId: number; channel: ReachInviteChannel; now: Date }): ReachInviteArrivalEvent {
  const channel = reachInviteChannelSchema.parse(input.channel);
  return reachInviteArrivalEventSchemaAt(input.now).parse({
    canonicalPersonId: input.canonicalPersonId, channel, ...INVITE_CHANNEL_IDENTITY[channel],
    arrivedAt: input.now.toISOString(),
  });
}

export type ReachInviteCoverageSource = { channel: string; coveredFrom: string | null };
export type ReachInviteCountSource = { channel: string; count: number };

function parseUtcTimestamp(value: string): string {
  const parsed = reachInviteUtcTimestampSchema.safeParse(value);
  if (!parsed.success || new Date(value).toISOString() !== value) throw new Error("reach_invite_timestamp_invalid");
  return parsed.data;
}

/**
 * The strict weekly invitation block from stored coverage and distinct-arrival counts. Coverage counts only when
 * its stated start falls inside or before the reported week; every uncovered channel keeps a null count. A positive
 * arrival count without coverage for that week is impossible durable state and is rejected rather than hidden.
 */
export function buildReachInviteWeeklyReport(input: {
  weekStart: string; weekEndExclusive: string;
  coverage: readonly ReachInviteCoverageSource[]; counts: readonly ReachInviteCountSource[];
}): ReachInviteWeeklyReport {
  if (!reachInviteUtcDaySchema.safeParse(input.weekStart).success) throw new Error("reach_invite_week_invalid");
  const weekEndExclusive = parseUtcTimestamp(input.weekEndExclusive);
  const endMs = Date.parse(weekEndExclusive);

  const coverage = new Map<ReachInviteChannel, string | null>();
  for (const row of input.coverage) {
    const channel = reachInviteChannelSchema.safeParse(row.channel);
    if (!channel.success || coverage.has(channel.data)) throw new Error("reach_invite_coverage_invalid");
    coverage.set(channel.data, row.coveredFrom === null ? null : parseUtcTimestamp(row.coveredFrom));
  }
  const counts = new Map<ReachInviteChannel, number>();
  for (const row of input.counts) {
    const channel = reachInviteChannelSchema.safeParse(row.channel);
    if (!channel.success || counts.has(channel.data) || !Number.isSafeInteger(row.count) || row.count < 0) {
      throw new Error("reach_invite_counts_invalid");
    }
    counts.set(channel.data, row.count);
  }

  const channels = REACH_INVITE_CHANNELS.map(channel => {
    const coveredFrom = coverage.get(channel) ?? null;
    // A coverage start exactly at the half-open week's end covers none of that week.
    const covered = coveredFrom !== null && Date.parse(coveredFrom) < endMs;
    return { channel, covered, coveredFrom: covered ? coveredFrom : null };
  });
  const covered = channels.filter(entry => entry.covered).length;
  const state: ReachInviteWeeklyReport["state"] = covered === REACH_INVITE_CHANNELS.length ? "ok" : covered === 0 ? "unavailable" : "partial";
  const countFor = (channel: ReachInviteChannel): number | null => {
    const entry = channels.find(row => row.channel === channel);
    if (!entry?.covered) {
      if ((counts.get(channel) ?? 0) > 0) throw new Error("reach_invite_counts_invalid");
      return null;
    }
    return counts.get(channel) ?? 0;
  };
  return reachInviteWeeklyReportSchema.parse({
    weekStart: input.weekStart, weekEndExclusive, state, channels,
    verifiedReferrersArrivedThroughInvite: countFor("company_coverage_invite"),
    seekersArrivedThroughInvite: countFor("personal_referral_invite"),
  });
}
