import { describe, expect, it } from "vitest";
import {
  REACH_INVITE_CHANNELS, reachInviteArrivalEventSchema, reachInviteArrivalEventSchemaAt,
  reachInviteChannelCoverageSchema, reachInviteWeeklyReportSchema, reachInviteWeeklyReportUnavailable,
} from "./reachInvites";
import { reachReportSchema } from "./reach";

const now = new Date("2026-12-17T12:00:00.000Z");
const arrivedAt = "2026-12-15T09:30:00.000Z";
const referrerArrival = {
  canonicalPersonId: 42, channel: "company_coverage_invite" as const,
  role: "referrer" as const, roleEvidence: "verified_work_email" as const, arrivedAt,
};
const seekerArrival = {
  canonicalPersonId: 43, channel: "personal_referral_invite" as const,
  role: "seeker" as const, roleEvidence: "verified_primary_email" as const, arrivedAt,
};
const coveredReferrer = { channel: "company_coverage_invite" as const, covered: true, coveredFrom: "2026-11-30T00:00:00.000Z" };
const coveredSeeker = { channel: "personal_referral_invite" as const, covered: true, coveredFrom: "2026-11-30T00:00:00.000Z" };
const uncoveredReferrer = { channel: "company_coverage_invite" as const, covered: false, coveredFrom: null };
const uncoveredSeeker = { channel: "personal_referral_invite" as const, covered: false, coveredFrom: null };
const weekStart = "2026-12-14";
const weekEndExclusive = "2026-12-17T12:00:00.000Z";
const available = {
  weekStart, weekEndExclusive, state: "ok" as const,
  channels: [coveredReferrer, coveredSeeker],
  verifiedReferrersArrivedThroughInvite: 2, seekersArrivedThroughInvite: 3,
};
const unavailable = {
  weekStart, weekEndExclusive, state: "unavailable" as const,
  channels: [uncoveredReferrer, uncoveredSeeker],
  verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
};

describe("canonical-person invitation arrival event", () => {
  it.each([referrerArrival, seekerArrival])("round-trips a verified arrival without adding contact or hash fields: %s", arrival => {
    expect(reachInviteArrivalEventSchema.parse(arrival)).toEqual(arrival);
  });
  it.each(["userId", "email", "emailHash", "personalReferralEmailHash", "query", "ip", "userAgent", "hash", "token", "inviteCode", "sessionId", "metadata", "witness"])("rejects extra private or identity field %s", field => {
    for (const arrival of [referrerArrival, seekerArrival]) {
      expect(reachInviteArrivalEventSchema.safeParse({ ...arrival, [field]: "private canary" }).success).toBe(false);
    }
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN])("rejects an impossible canonical person id %s", canonicalPersonId => {
    expect(reachInviteArrivalEventSchema.safeParse({ ...referrerArrival, canonicalPersonId }).success).toBe(false);
  });
  it.each([
    { ...referrerArrival, role: "seeker" }, { ...referrerArrival, roleEvidence: "verified_primary_email" },
    { ...seekerArrival, role: "referrer" }, { ...seekerArrival, roleEvidence: "verified_work_email" },
    { ...referrerArrival, channel: "colleague_invite" }, { ...referrerArrival, roleEvidence: "current_work_email" },
  ])("refuses mismatched channel, role and role evidence: %j", patch => {
    expect(reachInviteArrivalEventSchema.safeParse(patch).success).toBe(false);
  });
  it.each(["2026-12-15T09:30:00Z", "2026-12-15T09:30:00.000+00:00", "2026-02-30T09:30:00.000Z", "2026-12-15"])("refuses a non-authoritative arrival time %s", arrivedAt => {
    expect(reachInviteArrivalEventSchema.safeParse({ ...referrerArrival, arrivedAt }).success).toBe(false);
  });
  it("admits only an app-supplied arrival time inside the app clock skew", () => {
    const schema = reachInviteArrivalEventSchemaAt(now);
    expect(schema.parse({ ...seekerArrival, arrivedAt: now.toISOString() }).arrivedAt).toBe(now.toISOString());
    expect(schema.safeParse({ ...seekerArrival, arrivedAt: new Date(now.getTime() + 30_001).toISOString() }).success).toBe(false);
    expect(schema.safeParse({ ...seekerArrival, arrivedAt: new Date(now.getTime() - 30_000).toISOString() }).success).toBe(true);
  });
});

describe("invitation channel coverage", () => {
  it("states when a covered channel began attributing and requires it only when covered", () => {
    expect(reachInviteChannelCoverageSchema.parse(coveredReferrer)).toEqual(coveredReferrer);
    expect(reachInviteChannelCoverageSchema.parse(uncoveredSeeker)).toEqual(uncoveredSeeker);
    expect(reachInviteChannelCoverageSchema.safeParse({ ...coveredReferrer, coveredFrom: null }).success).toBe(false);
    expect(reachInviteChannelCoverageSchema.safeParse({ ...uncoveredSeeker, coveredFrom: "2026-11-30T00:00:00.000Z" }).success).toBe(false);
    expect(reachInviteChannelCoverageSchema.safeParse({ ...coveredReferrer, coveredFrom: "2026-11-30T00:00:00Z" }).success).toBe(false);
    for (const field of ["userId", "email", "canonicalPersonId", "hash", "query", "ip"]) {
      expect(reachInviteChannelCoverageSchema.safeParse({ ...coveredReferrer, [field]: "private canary" }).success).toBe(false);
    }
  });
});

describe("weekly invitation arrival counts", () => {
  it("canonical channel order is the only accepted one", () => {
    expect(REACH_INVITE_CHANNELS).toEqual(["company_coverage_invite", "personal_referral_invite"]);
  });
  it("round-trips a fully covered week with authoritative zero counts", () => {
    const zero = { ...available, verifiedReferrersArrivedThroughInvite: 0, seekersArrivedThroughInvite: 0 };
    expect(reachInviteWeeklyReportSchema.parse(zero)).toEqual(zero);
  });
  it("round-trips partial coverage with only the covered channel's count known", () => {
    const partial = {
      ...available, state: "partial" as const, channels: [coveredReferrer, uncoveredSeeker],
      verifiedReferrersArrivedThroughInvite: 2, seekersArrivedThroughInvite: null,
    };
    expect(reachInviteWeeklyReportSchema.parse(partial)).toEqual(partial);
    const other = {
      ...available, state: "partial" as const, channels: [uncoveredReferrer, coveredSeeker],
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: 0,
    };
    expect(reachInviteWeeklyReportSchema.parse(other)).toEqual(other);
  });
  it("round-trips the honest unavailable state and builds the release placeholder", () => {
    expect(reachInviteWeeklyReportSchema.parse(unavailable)).toEqual(unavailable);
    expect(reachInviteWeeklyReportUnavailable({ weekStart, weekEndExclusive })).toEqual(unavailable);
  });
  it.each([
    { channels: [coveredReferrer, uncoveredSeeker] },
    { channels: [uncoveredReferrer, coveredSeeker] },
    { channels: [uncoveredReferrer, uncoveredSeeker] },
    { channels: [coveredReferrer, coveredSeeker], verifiedReferrersArrivedThroughInvite: null },
    { channels: [coveredReferrer, uncoveredSeeker], seekersArrivedThroughInvite: null },
  ])("never lets an incomplete or mismatched coverage look like a zero: %j", patch => {
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, ...patch }).success).toBe(false);
  });
  it("rejects unmatching state labels against channel coverage", () => {
    for (const state of ["partial", "unavailable"] as const) {
      expect(reachInviteWeeklyReportSchema.safeParse({ ...available, state }).success).toBe(false);
    }
    expect(reachInviteWeeklyReportSchema.safeParse({ ...unavailable, state: "ok" }).success).toBe(false);
    expect(reachInviteWeeklyReportSchema.safeParse({ ...unavailable, state: "unknown" }).success).toBe(false);
  });
  it.each([
    { channels: [coveredReferrer] },
    { channels: [coveredReferrer, coveredReferrer] },
    { channels: [coveredSeeker, coveredReferrer] },
    { channels: [coveredReferrer, coveredSeeker, coveredSeeker] },
    { channels: [{ ...coveredReferrer, channel: "colleague_invite" }, coveredSeeker] },
  ])("rejects missing, duplicate, reordered or unknown channels: %j", patch => {
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, ...patch }).success).toBe(false);
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])("refuses unsafe count %s", count => {
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, verifiedReferrersArrivedThroughInvite: count }).success).toBe(false);
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, seekersArrivedThroughInvite: count }).success).toBe(false);
  });
  it.each([
    { weekStart: "2026-12-15" }, { weekStart: "2026-12-20" }, { weekStart: "2026-02-30" },
    { weekEndExclusive: "2026-12-14T00:00:00.000Z" }, { weekEndExclusive: "2026-12-13T23:59:59.999Z" },
    { weekEndExclusive: "2026-12-21T00:00:00.001Z" }, { weekEndExclusive: "2026-12-17T12:00:00Z" },
  ])("refuses an invalid week boundary: %j", patch => {
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, ...patch }).success).toBe(false);
  });
  it("accepts a full completed week ending at the next UTC Monday", () => {
    const full = { ...available, weekEndExclusive: "2026-12-21T00:00:00.000Z" };
    expect(reachInviteWeeklyReportSchema.parse(full)).toEqual(full);
  });
  it("allows the empty half-week at the very first instant of the week, matching the parent report", () => {
    const empty = reachInviteWeeklyReportUnavailable({ weekStart, weekEndExclusive: "2026-12-14T00:00:00.000Z" });
    expect(reachInviteWeeklyReportSchema.parse(empty)).toEqual(empty);
  });
  it.each(["query", "email", "userId", "canonicalPersonId", "ip", "hash", "searcherHash", "arrivalEvents", "metadata"])("rejects aggregate-only extra field %s", field => {
    expect(reachInviteWeeklyReportSchema.safeParse({ ...available, [field]: "private canary" }).success).toBe(false);
  });
});

describe("additive weekly report field", () => {
  it("reports the honest unavailable placeholder with the exact reported week", () => {
    const report = {
      version: 1, generatedAt: "2026-12-17T12:00:00.000Z", weekStart,
      weekEndExclusive, collectionStartedAt: "2026-12-14T00:00:00.000Z",
      resolvedSearches: 0, reachableSearches: 0, presentUnavailableSearches: 0,
      noReferrerSearches: 0, unknownSearches: 0, reach: null, reachLowerBound: null,
      reachUpperBound: null, dailySignedInSearchers: [], outreachState: "ok" as const,
      topCompaniesWithoutReferrers: [],
    };
    expect(reachReportSchema.safeParse(report).success).toBe(true);
    const withInvites = { ...report, invitationArrivals: reachInviteWeeklyReportUnavailable({ weekStart, weekEndExclusive }) };
    expect(reachReportSchema.parse(withInvites)).toEqual(withInvites);
  });
  it("refuses invitation counts for another week than the report's", () => {
    const report = {
      version: 1, generatedAt: "2026-12-17T12:00:00.000Z", weekStart,
      weekEndExclusive, collectionStartedAt: "2026-12-14T00:00:00.000Z",
      resolvedSearches: 0, reachableSearches: 0, presentUnavailableSearches: 0,
      noReferrerSearches: 0, unknownSearches: 0, reach: null, reachLowerBound: null,
      reachUpperBound: null, dailySignedInSearchers: [], outreachState: "ok" as const,
      topCompaniesWithoutReferrers: [],
      invitationArrivals: { ...available, weekStart: "2026-12-07" },
    };
    expect(reachReportSchema.safeParse(report).success).toBe(false);
    expect(reachReportSchema.safeParse({ ...report, invitationArrivals: { ...available, weekEndExclusive: "2026-12-20T00:00:00.000Z" } }).success).toBe(false);
  });
});

describe("shared UTC validator equivalence", () => {
  it("keeps the local strict UTC day and timestamp validators identical to shared/reach.ts", async () => {
    const reach = await import("./reach");
    const { reachInviteUtcDaySchema, reachInviteUtcTimestampSchema } = await import("./reachInvites");
    const validDays = ["2026-12-14", "2026-02-28", "2024-02-29", "2026-12-31"];
    const invalidDays = ["2026-02-30", "2026-12-1", "2026-12-14T00:00:00.000Z", "2026-13-01", ""];
    for (const day of validDays) {
      expect(reachInviteUtcDaySchema.safeParse(day).success).toBe(true);
      expect(reachInviteUtcDaySchema.safeParse(day).success).toBe(reach.reachUtcDaySchema.safeParse(day).success);
    }
    for (const day of invalidDays) {
      expect(reachInviteUtcDaySchema.safeParse(day).success).toBe(false);
      expect(reachInviteUtcDaySchema.safeParse(day).success).toBe(reach.reachUtcDaySchema.safeParse(day).success);
    }
    const validStamps = ["2026-12-15T09:30:00.000Z", "2026-12-31T23:59:59.999Z", "2024-02-29T00:00:00.000Z"];
    const invalidStamps = ["2026-12-15T09:30:00Z", "2026-12-15T09:30:00.000+00:00", "2026-02-30T09:30:00.000Z", "2026-12-15", "2026-12-15T24:00:00.000Z", ""];
    for (const stamp of validStamps) {
      expect(reachInviteUtcTimestampSchema.safeParse(stamp).success).toBe(true);
      expect(reachInviteUtcTimestampSchema.safeParse(stamp).success).toBe(reach.reachUtcTimestampSchema.safeParse(stamp).success);
    }
    for (const stamp of invalidStamps) {
      expect(reachInviteUtcTimestampSchema.safeParse(stamp).success).toBe(false);
      expect(reachInviteUtcTimestampSchema.safeParse(stamp).success).toBe(reach.reachUtcTimestampSchema.safeParse(stamp).success);
    }
  });
});
