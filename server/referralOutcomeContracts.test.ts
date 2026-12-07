import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  canonicalReferralOutcomeBody, companyOutcomesSchema, projectCompanyOutcomes, companyOutcomeCandidateSchema,
  referralOutcomeRecordSchema, referralOutcomeWriteSchema,
} from "../shared/referralOutcomes";

const operationId = "f31f8692-9be2-4a12-b130-d714c62fe798";
const createdAt = "2026-12-01T12:00:00.000Z";
const asOf = "2026-12-01";
type OutcomeRecord = z.infer<typeof referralOutcomeRecordSchema>;
type Candidate = Parameters<typeof projectCompanyOutcomes>[0][number];
const record = (patch: Partial<OutcomeRecord> = {}): OutcomeRecord => referralOutcomeRecordSchema.parse({
  id: 1, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71,
  reporterRole: "seeker", operationId, bodyHash: "a".repeat(64), revision: 1,
  value: "interview", shareWithPartner: false, includeInCompanyCounts: false, createdAt, ...patch,
});
const candidate = (id: number, personId: number, referrerId: number, patch: Partial<OutcomeRecord> = {}, facts: Partial<Omit<Candidate, "report">> = {}): Candidate => ({
  report: record({ id, requestId: 100 + id, reporterPersonId: personId, actorUserId: 1000 + personId, includeInCompanyCounts: true, ...patch }),
  companyId: 1, acceptedReferrerPersonId: referrerId, currentAcceptEventId: 29, eligible: true, ...facts,
});
const trio = () => [candidate(1, 7, 8), candidate(2, 9, 10), candidate(3, 11, 12)];
const project = (rows: Candidate[]) => projectCompanyOutcomes(rows, { companyId: 1, asOf });
const visible = { counts: [{ value: "interview", count: 3 }], asOf };
const suppressed = { counts: [], asOf };
const input = referralOutcomeWriteSchema.parse({ operationId, expectedRevision: 0, value: "interview", shareWithPartner: false, includeInCompanyCounts: false });
const binding = { requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71, reporterRole: "seeker" as const, input };
const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

describe("append-only outcome record boundary", () => {
  it("round-trips five report values and a removal without changing persisted columns", () => {
    for (const value of ["referred", "interview", "offer", "hired", "no_news", null] as const) {
      const row = record({ value });
      expect(referralOutcomeRecordSchema.parse(JSON.parse(JSON.stringify(row)))).toEqual(row);
    }
  });

  it("accepts positive signed INT bounds and rejects coercion, overflow and revision zero", () => {
    const row = record();
    for (const key of ["id", "requestId", "acceptEventId", "reporterPersonId", "actorUserId", "revision"] as const) {
      for (const value of [1, 2147483647]) expect(referralOutcomeRecordSchema.parse({ ...row, [key]: value })[key]).toBe(value);
      for (const value of [0, -1, 1.5, 2147483648, "7", Number.NaN, Infinity, null]) {
        expect(referralOutcomeRecordSchema.safeParse({ ...row, [key]: value }).success).toBe(false);
      }
    }
  });

  it("requires every stored column and rejects unknown or publication-only data", () => {
    const row = record();
    for (const key of Object.keys(row)) {
      expect(referralOutcomeRecordSchema.safeParse({ ...row, [key]: undefined }).success).toBe(false);
    }
    for (const key of ["companyId", "acceptedReferrerPersonId", "currentAcceptEventId", "eligible", "updatedAt", "expectedRevision", "note", "email", "metadata"]) {
      expect(referralOutcomeRecordSchema.safeParse({ ...row, [key]: "private canary" }).success).toBe(false);
    }
  });

  it("rejects noncanonical receipt UUIDs and SHA-256 encodings", () => {
    const row = record();
    for (const value of ["bad", operationId.toUpperCase(), `${operationId}\n`]) {
      expect(referralOutcomeRecordSchema.safeParse({ ...row, operationId: value }).success).toBe(false);
    }
    for (const value of ["a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${"a".repeat(64)}\n`]) {
      expect(referralOutcomeRecordSchema.safeParse({ ...row, bodyHash: value }).success).toBe(false);
    }
    expect(referralOutcomeRecordSchema.parse({ ...row, bodyHash: "0123456789abcdef".repeat(4) }).bodyHash).toHaveLength(64);
  });

  it("enforces removal, role and no-news public-consent constraints on stored rows", () => {
    const row = record();
    for (const patch of [
      { value: null, shareWithPartner: true }, { value: null, includeInCompanyCounts: true },
      { value: "no_news", includeInCompanyCounts: true }, { reporterRole: "referrer", includeInCompanyCounts: true },
      { reporterRole: "admin" }, { value: "closed" }, { shareWithPartner: 1 }, { includeInCompanyCounts: "false" },
    ]) expect(referralOutcomeRecordSchema.safeParse({ ...row, ...patch }).success).toBe(false);
    expect(record({ reporterRole: "referrer", value: "no_news", shareWithPartner: true }).shareWithPartner).toBe(true);
  });

  it("uses app-supplied real UTC DATETIME(3), not a local date or normalized impossible day", () => {
    const row = record();
    expect(record({ createdAt: "2028-02-29T23:59:59.999Z" }).createdAt).toBe("2028-02-29T23:59:59.999Z");
    for (const value of [
      "2026-02-29T12:00:00.000Z", "2026-04-31T12:00:00.000Z", "2026-12-01T24:00:00.000Z",
      "2026-12-01T12:00:00Z", "2026-12-01T12:00:00.000+00:00", `${createdAt}\n`, new Date(createdAt),
    ]) expect(referralOutcomeRecordSchema.safeParse({ ...row, createdAt: value }).success).toBe(false);
  });
});

describe("whole-body operation binding without browser crypto", () => {
  it("locks exact canonical JSON order and identical SHA-256 bytes regardless of caller key order", () => {
    const expected = '{"requestId":19,"acceptEventId":29,"reporterPersonId":7,"actorUserId":71,"reporterRole":"seeker","input":{"operationId":"f31f8692-9be2-4a12-b130-d714c62fe798","expectedRevision":0,"value":"interview","shareWithPartner":false,"includeInCompanyCounts":false}}';
    const reordered = {
      input: { includeInCompanyCounts: false, shareWithPartner: false, value: input.value, expectedRevision: 0, operationId },
      reporterRole: binding.reporterRole, actorUserId: 71, reporterPersonId: 7, acceptEventId: 29, requestId: 19,
    };
    const bytes = canonicalReferralOutcomeBody(binding);
    expect(bytes).toBe(expected);
    expect(canonicalReferralOutcomeBody(reordered)).toBe(expected);
    expect(digest(bytes)).toMatch(/^[a-f0-9]{64}$/);
    expect(digest(canonicalReferralOutcomeBody(reordered))).toBe(digest(bytes));
  });

  it("binds every body field and the account, person, request, epoch and reporter role", () => {
    const original = digest(canonicalReferralOutcomeBody(binding));
    for (const changed of [
      { ...binding, requestId: 20 }, { ...binding, acceptEventId: 30 },
      { ...binding, reporterPersonId: 8 }, { ...binding, actorUserId: 72 },
      { ...binding, reporterRole: "referrer" as const },
      ...[
        { operationId: "a31f8692-9be2-4a12-b130-d714c62fe798" }, { expectedRevision: 1 },
        { value: "hired" as const }, { value: null }, { shareWithPartner: true }, { includeInCompanyCounts: true },
      ].map(patch => ({ ...binding, input: { ...input, ...patch } })),
    ]) expect(digest(canonicalReferralOutcomeBody(changed))).not.toBe(original);
  });

  it("validates the complete binding before serialization, including referrer/public consent guards", () => {
    for (const patch of [
      { requestId: 0 }, { acceptEventId: 2147483648 }, { reporterPersonId: -1 }, { actorUserId: 0.5 },
      { input: { ...input, value: null, shareWithPartner: true } },
      { input: { ...input, value: "no_news" as const, includeInCompanyCounts: true } },
      { reporterRole: "referrer" as const, input: { ...input, includeInCompanyCounts: true } },
    ]) expect(() => canonicalReferralOutcomeBody({ ...binding, ...patch })).toThrow();
    const extraOuter = { ...binding, metadata: "private" };
    const extraInput = { ...binding, input: { ...input, companyId: 1 } };
    expect(() => canonicalReferralOutcomeBody(extraOuter)).toThrow();
    expect(() => canonicalReferralOutcomeBody(extraInput)).toThrow();
  });
});

// Candidates carry authoritative storage facts; this helper never establishes permission.
describe("company projection of latest consenting seeker reports", () => {
  it("documents the default-off source flag without a Worker or client environment bypass", () => {
    const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    expect(example.match(/^REFERRAL_OUTCOMES_ENABLED=false$/gm)).toHaveLength(1);
    for (const path of ["../src/worker.ts", "../wrangler.jsonc", "../wrangler.toml"]) {
      expect(readFileSync(new URL(path, import.meta.url), "utf8")).not.toContain("REFERRAL_OUTCOMES_ENABLED");
    }
  });

  it("fails closed on malformed or contradictory facts rather than inventing counts", () => {
    const row = trio()[0];
    for (const facts of [{ eligible: undefined }, { acceptedReferrerPersonId: 0 }, { companyId: "1" }]) {
      expect(companyOutcomeCandidateSchema.safeParse({ ...row, ...facts }).success).toBe(false);
    }
    expect(() => project([row, { ...row, eligible: false }])).toThrow("outcome_projection_conflict");
    expect(() => projectCompanyOutcomes([], { companyId: 0, asOf })).toThrow();
    expect(() => projectCompanyOutcomes([], { companyId: 1, asOf: "2026-02-29" })).toThrow();
    for (const facts of [{ acceptedReferrerPersonId: null }, { acceptedReferrerPersonId: row.report.reporterPersonId }]) {
      expect(project([trio()[1], trio()[2], { ...row, ...facts }])).toEqual(suppressed);
    }
  });

  it("is input-order-independent and never mutates candidates", () => {
    const rows = trio();
    const before = JSON.stringify(rows);
    expect(project(rows)).toEqual(project([...rows].reverse()));
    expect(JSON.stringify(rows)).toBe(before);
  });
  it.each([0, 1, 2])("withholds a %i-seeker cohort without a hidden-bucket marker", count => {
    expect(project(trio().slice(0, count))).toEqual(suppressed);
  });

  it("publishes only after three canonical seekers AND three actual accepted referrers", () => {
    expect(project(trio())).toEqual(visible);
    const repeatedReferrer = trio().map(row => ({ ...row, acceptedReferrerPersonId: 8 }));
    expect(project(repeatedReferrer)).toEqual(suppressed);
    expect(project([candidate(1, 7, 8), candidate(2, 7, 10), candidate(3, 7, 12)])).toEqual(suppressed);
    expect(projectCompanyOutcomes(trio(), { companyId: 1, asOf: "2028-02-29" })).toEqual({ ...visible, asOf: "2028-02-29" });
  });

  it("deduplicates aliases, multiple requests and repeated identical rows", () => {
    const rows = trio();
    const alias = candidate(10, 7, 18, { actorUserId: 72 });
    expect(project([...rows, alias, alias, ...rows])).toEqual(visible);
    expect(project([rows[0], alias, alias])).toEqual(suppressed);
  });

  it("ignores both referrer reports and unconsented/no-news seeker reports", () => {
    const referrers = trio().map(row => ({ ...row, report: record({
      ...row.report, id: row.report.id + 20, reporterRole: "referrer",
      reporterPersonId: row.acceptedReferrerPersonId, includeInCompanyCounts: false, shareWithPartner: true, value: "hired",
    }) }));
    expect(project([...trio(), ...referrers])).toEqual(visible);
    expect(project([trio()[0], trio()[1], ...referrers])).toEqual(suppressed);
    expect(project(referrers)).toEqual(suppressed);
    for (const value of ["interview", "no_news"] as const) {
      const privateRows = trio().map(row => ({ ...row, report: record({ ...row.report, value, includeInCompanyCounts: false }) }));
      expect(project(privateRows)).toEqual(suppressed);
    }
  });

  it.each(["referred", "interview", "offer", "hired"] as const)("counts %s exactly, without inferring other milestones", value => {
    const rows = trio().map(row => ({ ...row, report: record({ ...row.report, value }) }));
    expect(project(rows)).toEqual({ counts: [{ value, count: 3 }], asOf });
  });

  it("applies both floors within each exact bucket, never borrowing people from other values", () => {
    const rows = [candidate(1, 7, 8), candidate(2, 9, 10), candidate(3, 11, 12, { value: "hired" })];
    expect(project(rows)).toEqual(suppressed);
    const offers = [candidate(4, 13, 8, { value: "offer" }), candidate(5, 14, 8, { value: "offer" }), candidate(6, 15, 8, { value: "offer" })];
    expect(project([...trio(), ...offers])).toEqual(visible);
  });

  it.each([
    { value: null, includeInCompanyCounts: false },
    { value: "interview" as const, includeInCompanyCounts: false },
    { value: "no_news" as const, includeInCompanyCounts: false },
  ])("selects a later removal/nonconsent/no-news before either reduction's consent filtering: %j", patch => {
    const oldOtherRequest = candidate(10, 7, 18, { actorUserId: 72 });
    const latest = candidate(20, 7, 8, { requestId: 101, revision: 2, createdAt: "2026-11-30T12:00:00.000Z", ...patch });
    expect(project([latest, ...trio(), oldOtherRequest])).toEqual(suppressed);
    expect(project([...trio(), oldOtherRequest, latest].reverse())).toEqual(suppressed);
  });

  it("does not revive another request's old consent when the newest report is now ineligible", () => {
    const latest = candidate(20, 7, 8, { requestId: 101, revision: 2 }, { eligible: false });
    expect(project([latest, candidate(10, 7, 18), ...trio()])).toEqual(suppressed);
    const latestOtherRequest = candidate(30, 7, 18, {}, { eligible: false });
    expect(project([...trio(), latestOtherRequest])).toEqual(suppressed);
  });

  it("suppresses three-to-two on revocation and requires a later explicit consent to restore", () => {
    expect(project(trio())).toEqual(visible);
    const revoked = candidate(20, 7, 8, { requestId: 101, revision: 2, includeInCompanyCounts: false });
    expect(project([...trio(), revoked])).toEqual(suppressed);
    const restored = candidate(30, 7, 8, { requestId: 101, revision: 3 });
    expect(project([restored, ...trio(), revoked])).toEqual(visible);
  });

  it("keeps a newer removal or nonconsent suppressing older consent after its request ends or changes epoch", () => {
    for (const value of [null, "interview"] as const) for (const facts of [
      { currentAcceptEventId: 30, eligible: true }, { currentAcceptEventId: null, eligible: false },
    ]) {
      const latestOtherRequest = candidate(20, 7, 18, { value, includeInCompanyCounts: false }, facts);
      expect(project([...trio(), latestOtherRequest])).toEqual(suppressed);
    }
  });

  it("excludes other or ambiguous companies and never contributes a noncurrent epoch", () => {
    const oldEpoch = candidate(100, 99, 18, { acceptEventId: 28, includeInCompanyCounts: false }, { currentAcceptEventId: 29 });
    const otherCompany = candidate(101, 7, 18, { includeInCompanyCounts: false }, { companyId: 2 });
    const ambiguous = candidate(102, 7, 18, {}, { companyId: null });
    expect(project([oldEpoch, otherCompany, ambiguous, ...trio()])).toEqual(visible);
    expect(project([oldEpoch, otherCompany, ambiguous])).toEqual(suppressed);
    const changedEpoch = trio().map(row => ({ ...row, currentAcceptEventId: 30 }));
    expect(project(changedEpoch)).toEqual(suppressed);
  });

  it("keeps only the latest backward correction across a seeker's requests", () => {
    const corrected = candidate(20, 7, 8, { value: "referred" });
    expect(project([...trio(), corrected])).toEqual(suppressed);
    const referred = [candidate(21, 13, 14, { value: "referred" }), candidate(22, 15, 16, { value: "referred" })];
    expect(project([...trio(), corrected, ...referred])).toEqual({ counts: [{ value: "referred", count: 3 }], asOf });
  });

  it("returns only parsed counts and a date, never internal bindings or precise timestamps", () => {
    const result = project(trio());
    expect(result).toEqual(visible);
    expect(companyOutcomesSchema.parse(result)).toEqual(result);
    expect(Object.keys(result).sort()).toEqual(["asOf", "counts"]);
    expect(Object.keys(result.counts[0]).sort()).toEqual(["count", "value"]);
  });
});
