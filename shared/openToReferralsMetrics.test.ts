import { describe, expect, it } from "vitest";
import { openReferralMetricsQuerySchema, openReferralMetricsReportSchema, openReferralMetricsSnapshotSchema } from "./openToReferralsMetrics";

const query = { startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-30T00:00:00.000Z", companyIds: [1] };

describe("OPEN metrics contracts", () => {
  it("requires an explicit two-week UTC period and unique directory companies", () => {
    expect(openReferralMetricsQuerySchema.safeParse(query).success).toBe(true);
    for (const invalid of [
      { ...query, startAt: "2026-11-16T00:00:00+00:00" },
      { ...query, startAt: "2026-11-16T00:00:00.000Z", endExclusive: "2026-11-29T00:00:00.000Z" },
      { ...query, companyIds: [1, 1] }, { ...query, deploymentDate: query.startAt },
    ]) expect(openReferralMetricsQuerySchema.safeParse(invalid).success).toBe(false);
  });

  it("requires explicit missing sources and rejects arbitrary metadata", () => {
    const empty = { people: [], consents: null, targets: null, interests: null, requests: null, transitions: null, prompts: null, privacyComplaints: null, pilot: null };
    expect(openReferralMetricsSnapshotSchema.safeParse(empty).success).toBe(true);
    expect(openReferralMetricsSnapshotSchema.safeParse({ ...empty, complete: true }).success).toBe(false);
    expect(openReferralMetricsSnapshotSchema.safeParse({ ...empty, outbox: [{ eventName: "cards_viewed", personId: 1 }] }).success).toBe(false);
    expect(openReferralMetricsSnapshotSchema.safeParse({ ...empty, people: [{ personId: 1 }] }).success).toBe(false);
  });

  it("cannot accept a purported production pass", () => {
    expect(openReferralMetricsReportSchema.safeParse({ verdict: "pass", productionVerified: true }).success).toBe(false);
  });
});
