import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import {
  REFERRAL_OUTCOMES_ENABLED, companyOutcomesSchema, projectReferralOutcomes,
  referralOutcomeErrorSchema, referralOutcomeRecordSchema, referralOutcomeReportSchema,
  referralOutcomeStateSchema, referralOutcomeValueSchema, referralOutcomeWriteResultSchema,
  referralOutcomeWriteSchema, sharedReferralOutcomeSchema, referralOutcomeParamsSchema, referralOutcomeQuerySchema,
} from "./referralOutcomes";

const operationId = "f31f8692-9be2-4a12-b130-d714c62fe798";
const updatedAt = "2026-12-01T12:00:00.000Z";
const values = ["referred", "interview", "offer", "hired", "no_news"] as const;
const input = { operationId, expectedRevision: 0, value: "interview" as const, shareWithPartner: false, includeInCompanyCounts: false };
const report = { value: "interview" as const, revision: 1, updatedAt, shareWithPartner: false, includeInCompanyCounts: false };
const shared = { value: "offer" as const, updatedAt };
const empty = { own: null, partner: null, revision: 0, canReport: false };
const company = { counts: [{ value: "interview" as const, count: 3 }], asOf: "2026-12-01" };
type OutcomeRecord = z.infer<typeof referralOutcomeRecordSchema>;
const record = (patch: Partial<OutcomeRecord> = {}): OutcomeRecord => referralOutcomeRecordSchema.parse({
  id: 1, requestId: 19, acceptEventId: 29, reporterPersonId: 7, actorUserId: 71,
  reporterRole: "seeker", operationId, bodyHash: "a".repeat(64), revision: 1,
  value: "interview", shareWithPartner: false, includeInCompanyCounts: false, createdAt: updatedAt, ...patch,
});
const context = { requestId: 19, acceptEventId: 29, reporterPersonId: 7, partnerPersonId: 8, canReport: true };

// Contracts protect either participant's control over what is shared; storage proves authorization.
describe("private outcome wire contracts", () => {
  it("ships enabled after verified acceptance and infers the complete explicit write body (rollback: false)", () => {
    expect(REFERRAL_OUTCOMES_ENABLED).toBe(true);
    expectTypeOf<z.infer<typeof referralOutcomeWriteSchema>>().toEqualTypeOf<{
      operationId: string; expectedRevision: number; value: typeof values[number] | null;
      shareWithPartner: boolean; includeInCompanyCounts: boolean;
    }>();
  });

  it.each(values)("round-trips %s independently of the referral lifecycle", value => {
    expect(referralOutcomeValueSchema.parse(value)).toBe(value);
    expect(referralOutcomeWriteSchema.parse(JSON.parse(JSON.stringify({ ...input, value })))).toEqual({ ...input, value });
    expect(referralOutcomeReportSchema.parse({ ...report, value })).toEqual({ ...report, value });
    expect(sharedReferralOutcomeSchema.parse({ ...shared, value })).toEqual({ ...shared, value });
  });

  it("rejects unexpected route filters and noncanonical or overflowing request IDs", () => {
    expect(referralOutcomeParamsSchema.parse({ id: "19" })).toEqual({ id: 19 });
    expect(referralOutcomeQuerySchema.parse({})).toEqual({});
    for (const id of ["0", "01", "-1", "1.5", "2147483648", "19\n", 19]) {
      expect(referralOutcomeParamsSchema.safeParse({ id }).success).toBe(false);
    }
    expect(referralOutcomeParamsSchema.safeParse({ id: "19", actor: 71 }).success).toBe(false);
    for (const key of ["start", "end", "value", "role", "total"]) {
      expect(referralOutcomeQuerySchema.safeParse({ [key]: "private" }).success).toBe(false);
    }
  });

  it("requires explicit privacy booleans, including on removal", () => {
    expect(referralOutcomeWriteSchema.parse({ ...input, value: null })).toEqual({ ...input, value: null });
    for (const patch of [
      { shareWithPartner: undefined }, { includeInCompanyCounts: undefined },
      { shareWithPartner: "false" }, { includeInCompanyCounts: 0 },
      { value: null, shareWithPartner: true }, { value: null, includeInCompanyCounts: true },
      { value: "no_news", includeInCompanyCounts: true }, { value: "closed" }, { value: "HIRED" },
    ]) expect(referralOutcomeWriteSchema.safeParse({ ...input, ...patch }).success).toBe(false);
    expect(referralOutcomeWriteSchema.safeParse({ operationId, expectedRevision: 0, value: null }).success).toBe(false);
    expect(referralOutcomeReportSchema.safeParse({ ...report, value: null }).success).toBe(false);
    expect(referralOutcomeReportSchema.safeParse({ ...report, value: "no_news", includeInCompanyCounts: true }).success).toBe(false);
    expect(sharedReferralOutcomeSchema.safeParse({ ...shared, value: null }).success).toBe(false);
    expect(referralOutcomeValueSchema.safeParse(null).success).toBe(false);
  });

  it("allows an explicit positive report to be shared or privately consented", () => {
    for (const shareWithPartner of [false, true]) for (const includeInCompanyCounts of [false, true]) {
      const flags = { shareWithPartner, includeInCompanyCounts };
      expect(referralOutcomeWriteSchema.parse({ ...input, ...flags })).toEqual({ ...input, ...flags });
      expect(referralOutcomeReportSchema.parse({ ...report, ...flags })).toEqual({ ...report, ...flags });
    }
  });

  it("distinguishes revision zero from positive persisted and visible revisions", () => {
    for (const revision of [0, 2147483647]) {
      expect(referralOutcomeWriteSchema.parse({ ...input, expectedRevision: revision }).expectedRevision).toBe(revision);
      expect(referralOutcomeStateSchema.parse({ ...empty, revision }).revision).toBe(revision);
    }
    for (const revision of [-1, 0.5, "1", Number.NaN, Infinity, 2147483648]) {
      expect(referralOutcomeWriteSchema.safeParse({ ...input, expectedRevision: revision }).success).toBe(false);
      expect(referralOutcomeStateSchema.safeParse({ ...empty, revision }).success).toBe(false);
    }
    expect(referralOutcomeReportSchema.safeParse({ ...report, revision: 0 }).success).toBe(false);
  });

  it("requires canonical lowercase UUIDs", () => {
    for (const value of ["bad", operationId.toUpperCase(), `${operationId}\n`, ` ${operationId}`, operationId.replaceAll("-", "")]) {
      expect(referralOutcomeWriteSchema.safeParse({ ...input, operationId: value }).success).toBe(false);
    }
  });

  it("uses exact real UTC millisecond timestamps at both report boundaries", () => {
    for (const value of [updatedAt, "2028-02-29T23:59:59.999Z", "1000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"]) {
      expect(referralOutcomeReportSchema.parse({ ...report, updatedAt: value }).updatedAt).toBe(value);
    }
    for (const value of [
      "2026-02-29T12:00:00.000Z", "2026-02-30T12:00:00.000Z", "2026-12-01T24:00:00.000Z",
      "2026-12-01T12:00:00Z", "2026-12-01T12:00:00.000+00:00", "2026-12-01T12:00:00.000",
      "0000-01-01T00:00:00.000Z", "10000-01-01T00:00:00.000Z", `${updatedAt}\n`, "yesterday",
    ]) {
      expect(referralOutcomeReportSchema.safeParse({ ...report, updatedAt: value }).success).toBe(false);
      expect(sharedReferralOutcomeSchema.safeParse({ ...shared, updatedAt: value }).success).toBe(false);
    }
  });

  it("keeps current and immutable replay revisions consistent, retaining tombstone revisions", () => {
    expect(referralOutcomeStateSchema.parse({ own: report, partner: shared, revision: 1, canReport: true }))
      .toEqual({ own: report, partner: shared, revision: 1, canReport: true });
    for (const replayed of [false, true]) for (const visible of [report, null]) {
      const result = { report: visible, revision: 1, replayed };
      expect(referralOutcomeWriteResultSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual(result);
    }
    expect(referralOutcomeStateSchema.parse({ ...empty, revision: 4 })).toEqual({ ...empty, revision: 4 });
    expect(referralOutcomeStateSchema.safeParse({ ...empty, own: report, revision: 2 }).success).toBe(false);
    expect(referralOutcomeWriteResultSchema.safeParse({ report, revision: 2, replayed: false }).success).toBe(false);
    expect(referralOutcomeWriteResultSchema.safeParse({ report: null, revision: 0, replayed: false }).success).toBe(false);
    expect(referralOutcomeWriteResultSchema.safeParse({ report, revision: 1 }).success).toBe(false);
  });

  it("rejects unknown fields at every input, response and nested output boundary", () => {
    for (const key of ["actorUserId", "reporterPersonId", "requestId", "acceptEventId", "companyId", "bodyHash", "metadata"]) {
      for (const [schema, value] of [
        [referralOutcomeWriteSchema, input], [referralOutcomeReportSchema, report],
        [referralOutcomeStateSchema, empty], [referralOutcomeWriteResultSchema, { report, revision: 1, replayed: false }],
      ] as const) expect(schema.safeParse({ ...value, [key]: "private canary" }).success).toBe(false);
    }
    for (const key of ["actorUserId", "reporterPersonId", "requestId", "acceptEventId", "operationId", "companyId", "revision", "shareWithPartner", "includeInCompanyCounts"]) {
      expect(sharedReferralOutcomeSchema.safeParse({ ...shared, [key]: "private canary" }).success).toBe(false);
      expect(companyOutcomesSchema.safeParse({ ...company, [key]: "private canary" }).success).toBe(false);
      expect(companyOutcomesSchema.safeParse({ ...company, counts: [{ ...company.counts[0], [key]: "private canary" }] }).success).toBe(false);
    }
    expect(referralOutcomeReportSchema.safeParse({ ...report, operationId }).success).toBe(false);
    expect(referralOutcomeStateSchema.safeParse({ ...empty, partner: { ...shared, operationId } }).success).toBe(false);
    expect(referralOutcomeWriteResultSchema.safeParse({ report: { ...report, actorUserId: 71 }, revision: 1, replayed: false }).success).toBe(false);
  });

  it("makes conflict metadata exact and never exposes a receipt or partner report", () => {
    expect(referralOutcomeErrorSchema.parse({ error: "operation_conflict" })).toEqual({ error: "operation_conflict" });
    for (const revision of [0, 4]) expect(referralOutcomeErrorSchema.parse({ error: "revision_conflict", revision }))
      .toEqual({ error: "revision_conflict", revision });
    for (const invalid of [
      { error: "operation_conflict", revision: 4 }, { error: "revision_conflict" },
      { error: "revision_conflict", revision: -1 }, { error: "revision_conflict", revision: 0.5 },
      { error: "revision_conflict", revision: "4" }, { error: "made_up" },
    ]) expect(referralOutcomeErrorSchema.safeParse(invalid).success).toBe(false);
    for (const key of ["operationId", "bodyHash", "requestId", "report", "partner", "actorUserId", "metadata"]) {
      expect(referralOutcomeErrorSchema.safeParse({ error: "operation_conflict", [key]: "private" }).success).toBe(false);
      expect(referralOutcomeErrorSchema.safeParse({ error: "revision_conflict", revision: 4, [key]: "private" }).success).toBe(false);
    }
  });
});

describe("public company outcome allowlist", () => {
  it("rejects duplicate buckets and overflowing counts instead of an ambiguous projection", () => {
    expect(companyOutcomesSchema.safeParse({ ...company, counts: [...company.counts, ...company.counts] }).success).toBe(false);
    expect(companyOutcomesSchema.safeParse({ ...company, counts: [{ value: "hired", count: 2147483648 }] }).success).toBe(false);
  });
  it("permits only exact positive buckets, counts at least three, and a real UTC calendar day", () => {
    expect(companyOutcomesSchema.parse(JSON.parse(JSON.stringify(company)))).toEqual(company);
    for (const asOf of ["2028-02-29", "1000-01-01", "9999-12-31"]) {
      expect(companyOutcomesSchema.parse({ counts: [], asOf })).toEqual({ counts: [], asOf });
    }
    for (const asOf of ["2026-02-29", "2026-04-31", "2026-13-01", "2026-1-01", "0000-01-01", updatedAt, "2026-12-01\n"]) {
      expect(companyOutcomesSchema.safeParse({ ...company, asOf }).success).toBe(false);
    }
    for (const count of [0, 1, 2, -1, 3.5, "3", Infinity]) {
      expect(companyOutcomesSchema.safeParse({ ...company, counts: [{ value: "hired", count }] }).success).toBe(false);
    }
    expect(companyOutcomesSchema.safeParse({ ...company, counts: [{ value: "no_news", count: 3 }] }).success).toBe(false);
    for (const key of ["total", "denominator", "rate", "suppressed", "updatedAt", "reporterRole"]) {
      expect(companyOutcomesSchema.safeParse({ ...company, [key]: 3 }).success).toBe(false);
      expect(companyOutcomesSchema.safeParse({ ...company, counts: [{ value: "hired", count: 3, [key]: 3 }] }).success).toBe(false);
    }
  });
});

describe("independent participant projection", () => {
  it("rejects contradictory stored IDs and same-person context, without mutating caller data", () => {
    const row = record();
    const before = JSON.stringify(row);
    expect(projectReferralOutcomes([row, row], context).own).toEqual(report);
    expect(JSON.stringify(row)).toBe(before);
    expect(() => projectReferralOutcomes([row, record({ shareWithPartner: true })], context)).toThrow("outcome_projection_conflict");
    expect(() => projectReferralOutcomes([], { ...context, partnerPersonId: context.reporterPersonId })).toThrow();
  });
  it("represents absent and hidden reports identically", () => {
    expect(projectReferralOutcomes([], { ...context, canReport: false })).toEqual(empty);
    const hidden = record({ reporterPersonId: 8, actorUserId: 81, reporterRole: "referrer" });
    expect(projectReferralOutcomes([hidden], context)).toEqual({ ...empty, canReport: true });
  });

  it("selects greatest server ids per reporter despite input order, clocks and backward corrections", () => {
    const rows = [
      record({ id: 20, revision: 2, value: "referred" }),
      record({ id: 10, value: "hired", createdAt: "2026-12-02T12:00:00.000Z" }),
      record({ id: 21, reporterPersonId: 8, actorUserId: 81, reporterRole: "referrer", value: "offer", shareWithPartner: true }),
    ];
    expect(projectReferralOutcomes(rows, context)).toEqual({
      own: { ...report, value: "referred", revision: 2 }, partner: shared, revision: 2, canReport: true,
    });
    const otherSide = projectReferralOutcomes(rows, { ...context, reporterPersonId: 8, partnerPersonId: 7 });
    expect(otherSide).toEqual({ own: { ...report, value: "offer", shareWithPartner: true }, partner: null, revision: 1, canReport: true });
  });

  it("retains own removal revision while a latest hidden or removed partner never revives old sharing", () => {
    const ownRemoval = record({ id: 30, revision: 4, value: null });
    const oldShared = record({ id: 10, reporterPersonId: 8, actorUserId: 81, reporterRole: "referrer", shareWithPartner: true });
    for (const value of ["no_news", null] as const) {
      const latest = record({ id: 40, revision: 2, reporterPersonId: 8, actorUserId: 81, reporterRole: "referrer", value });
      expect(projectReferralOutcomes([latest, record(), oldShared, ownRemoval, latest], context))
        .toEqual({ own: null, partner: null, revision: 4, canReport: true });
    }
  });

  it("ignores other requests, historical epochs and other people even when their ids are later", () => {
    const noise = [
      record({ id: 100, requestId: 20, shareWithPartner: true }),
      record({ id: 101, acceptEventId: 28, shareWithPartner: true }),
      record({ id: 102, reporterPersonId: 9, shareWithPartner: true }),
      record({ id: 103, reporterPersonId: 8, actorUserId: 81, reporterRole: "referrer", acceptEventId: 28, shareWithPartner: true }),
    ];
    expect(projectReferralOutcomes(noise, context)).toEqual({ ...empty, canReport: true });
    expect(projectReferralOutcomes([...noise, record()], context)).toEqual({ own: report, partner: null, revision: 1, canReport: true });
  });
});
