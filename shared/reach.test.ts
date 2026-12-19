import { describe, expect, it } from "vitest";
import {
  reachCompanyKeySchema, reachReportQuerySchemaAt, reachReportSchema,
  reachResolutionInputSchemaAt, reachWitnessPayloadSchemaAt,
} from "./reach";

const now = new Date("2026-12-01T12:00:00.000Z");
const action = {
  version: 1, actionId: "7678abc1-49bd-4a13-a719-c79f112c9123",
  actionAt: now.toISOString(), company: { kind: "directory", slug: "acme" },
  distinctAllowed: false,
};
const witness = `${"a".repeat(80)}.${"b".repeat(64)}`;
const proof = {
  version: 1, purpose: "reach/company-resolution", domain: "acme.com",
  expiresAt: "2026-12-01T13:00:00.000Z",
};
const report = {
  version: 1, generatedAt: now.toISOString(), weekStart: "2026-11-30",
  weekEndExclusive: now.toISOString(), collectionStartedAt: "2026-11-30T00:00:00.000Z",
  resolvedSearches: 4, reachableSearches: 2, presentUnavailableSearches: 1,
  noReferrerSearches: 1, unknownSearches: 0,
  reach: 0.5, reachLowerBound: 0.5, reachUpperBound: 0.5,
  dailySignedInSearchers: [{ dayUtc: "2026-11-30", count: 2 }],
  outreachState: "ok", topCompaniesWithoutReferrers: [{
    companyKey: "directory:acme", companyName: "Acme", companySlug: "acme", domain: "acme.com",
    resolvedSearches: 1, noReferrerSearches: 1,
  }],
};

describe("private company resolution admission", () => {
  const schema = reachResolutionInputSchemaAt(now);
  it("round-trips a directory action without adding identity or supply", () => {
    expect(schema.parse(action)).toEqual(action);
  });
  it("accepts only a witnessed discovered company and normalizes its domain", () => {
    const company = { kind: "discovered", domain: "ACME.COM", witness };
    expect(schema.parse({ ...action, company }).company).toEqual({ ...company, domain: "acme.com" });
    expect(schema.safeParse({ ...action, company: { kind: "discovered", domain: "acme.com" } }).success).toBe(false);
  });
  it.each(["query", "userId", "ip", "availability", "title", "url", "dayUtc"])("rejects caller field %s", field => {
    expect(schema.safeParse({ ...action, [field]: "private canary" }).success).toBe(false);
    expect(schema.safeParse({ ...action, company: { ...action.company, [field]: "private canary" } }).success).toBe(false);
  });
  it.each(["bad-id", action.actionId.toUpperCase()])("rejects noncanonical action ID %s", actionId => {
    expect(schema.safeParse({ ...action, actionId }).success).toBe(false);
  });
  it.each(["2026-12-01T12:00:00Z", "2026-12-01T12:00:00.000+00:00", "2026-02-30T12:00:00.000Z"])("rejects non-round-tripping UTC time %s", actionAt => {
    expect(schema.safeParse({ ...action, actionAt }).success).toBe(false);
  });
  it.each([-600_000, 30_000])("admits the exact time boundary %i", offset => {
    expect(schema.safeParse({ ...action, actionAt: new Date(now.getTime() + offset).toISOString() }).success).toBe(true);
  });
  it.each([-600_001, 30_001])("refuses stale/future actions before persistence: %i", offset => {
    expect(schema.safeParse({ ...action, actionAt: new Date(now.getTime() + offset).toISOString() }).success).toBe(false);
  });
  it.each(["gmail.com", "mail.gmail.com", "127.0.0.1", "localhost", "https://acme.com", "acme.com:443", "acme..com", "a@acme.com"])("refuses forbidden discovered domain %s", domain => {
    expect(schema.safeParse({ ...action, company: { kind: "discovered", domain, witness } }).success).toBe(false);
  });
  it.each(["directory:ACME", "directory:acme ", "discovered:ACME.COM", "discovered:gmail.com", "other:acme.com"])("refuses noncanonical stored company key %s", key => {
    expect(reachCompanyKeySchema.safeParse(key).success).toBe(false);
  });
  it("accepts both canonical key kinds", () => {
    expect(reachCompanyKeySchema.parse("directory:acme")).toBe("directory:acme");
    expect(reachCompanyKeySchema.parse("discovered:acme.com")).toBe("discovered:acme.com");
  });
  it("bounds opaque witnesses without treating them as verified signatures", () => {
    for (const invalid of ["", "a".repeat(769), "payload.signature", `${"a".repeat(80)}.${"B".repeat(64)}`]) {
      expect(schema.safeParse({ ...action, company: { kind: "discovered", domain: "acme.com", witness: invalid } }).success).toBe(false);
    }
  });
});

describe("purpose-separated discovery proof contract", () => {
  const schema = reachWitnessPayloadSchemaAt(now);
  it("round-trips the minimal payload", () => expect(schema.parse(proof)).toEqual(proof));
  it.each([
    { purpose: "login" }, { version: 2 }, { query: "private canary" },
    { expiresAt: now.toISOString() }, { expiresAt: "2026-12-01T13:00:00.001Z" },
  ])("refuses wrong purpose, private data or invalid lifetime: %j", patch => {
    expect(schema.safeParse({ ...proof, ...patch }).success).toBe(false);
  });
});

describe("weekly administrator report contract", () => {
  it("round-trips exact integer counts and an unrounded ratio", () => {
    expect(reachReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
  });
  it("represents unknown supply as bounds, never exact reach", () => {
    const partial = { ...report, presentUnavailableSearches: 0, unknownSearches: 1, reach: null, reachUpperBound: 0.75 };
    expect(reachReportSchema.parse(partial)).toEqual(partial);
    expect(reachReportSchema.safeParse({ ...partial, reach: 0.5 }).success).toBe(false);
  });
  it("represents no collection without a manufactured baseline", () => {
    const empty = { ...report, collectionStartedAt: null, resolvedSearches: 0, reachableSearches: 0,
      presentUnavailableSearches: 0, noReferrerSearches: 0, unknownSearches: 0,
      reach: null, reachLowerBound: null, reachUpperBound: null,
      dailySignedInSearchers: [], topCompaniesWithoutReferrers: [] };
    expect(reachReportSchema.parse(empty)).toEqual(empty);
    expect(reachReportSchema.safeParse({ ...empty, reach: 0 }).success).toBe(false);
    expect(reachReportSchema.safeParse({ ...empty, dailySignedInSearchers: [{ dayUtc: "2026-11-30", count: 0 }] }).success).toBe(false);
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])("refuses impossible stored/API counter %s", resolvedSearches => {
    expect(reachReportSchema.safeParse({ ...report, resolvedSearches }).success).toBe(false);
  });
  it.each([
    { resolvedSearches: 5 }, { reach: 1 }, { reachLowerBound: 0.4 }, { reachUpperBound: 0.6 },
    { weekStart: "2026-12-01" }, { weekStart: "2026-12-07" },
    { weekEndExclusive: "2026-12-07T00:00:00.000Z" }, { collectionStartedAt: "2026-12-02T00:00:00.000Z" },
    { weeklyUniqueUsers: 2 }, { searcherHash: "private canary" },
    { outreachState: "unavailable" },
    { dailySignedInSearchers: [{ dayUtc: "2026-11-29", count: 1 }] },
    { dailySignedInSearchers: [{ dayUtc: "2026-12-02", count: 1 }] },
    { dailySignedInSearchers: [{ dayUtc: "2026-11-30", count: 1 }, { dayUtc: "2026-11-30", count: 1 }] },
    { dailySignedInSearchers: [{ dayUtc: "2026-11-30", count: 5 }] },
  ])("rejects inconsistent or identity-bearing report: %j", patch => {
    expect(reachReportSchema.safeParse({ ...report, ...patch }).success).toBe(false);
  });
  it("allows explicitly unavailable outreach and expired/key-incompatible daily distinctness", () => {
    const unavailable = { ...report, outreachState: "unavailable", topCompaniesWithoutReferrers: [], dailySignedInSearchers: [{ dayUtc: "2026-11-30", count: null }] };
    expect(reachReportSchema.parse(unavailable)).toEqual(unavailable);
  });
  it("rejects duplicate, mismatched and overcounted outreach groups", () => {
    const row = report.topCompaniesWithoutReferrers[0];
    for (const rows of [[row, row], [{ ...row, companySlug: "other" }], [{ ...row, noReferrerSearches: 2 }], [{ ...row, resolvedSearches: 5 }]]) {
      expect(reachReportSchema.safeParse({ ...report, topCompaniesWithoutReferrers: rows }).success).toBe(false);
    }
  });
  it("accepts a historical full ISO week and rejects invalid report queries", () => {
    const query = reachReportQuerySchemaAt(now);
    expect(query.parse({})).toEqual({});
    expect(query.parse({ weekStart: "2026-11-23" })).toEqual({ weekStart: "2026-11-23" });
    expect(reachReportSchema.safeParse({ ...report, weekStart: "2026-11-23", weekEndExclusive: "2026-11-30T00:00:00.000Z", dailySignedInSearchers: [] }).success).toBe(true);
    for (const input of [{ weekStart: "2026-12-01" }, { weekStart: "2026-12-07" }, { weekStart: "2026-06-01" }, { weekStart: "2026-02-30" }, { userId: 1 }]) {
      expect(query.safeParse(input).success).toBe(false);
    }
  });
});
