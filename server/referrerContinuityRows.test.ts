import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type { referrerContinuityIntents } from "../drizzle/schema";
import {
  continuityIntentSchema, type ContinuityIntent, type ContinuityProofReceipt,
  type ContinuityResult, type ContinuityTarget,
} from "../shared/referrerContinuity";
import { ContinuityStorageError, decodeContinuityIntent, encodeContinuityIntent } from "./referrerContinuityRows";

type Row = typeof referrerContinuityIntents.$inferSelect;
const kinds = ["google", "password", "work_email_otp", "gap"] as const;
const createdAt = "2026-12-02T03:04:05.123Z", expiresAt = "2026-12-02T03:14:05.123Z";
const provedAt = "2026-12-02T03:04:05.124Z", consumedAt = "2026-12-02T03:04:05.125Z";
const digest = "a".repeat(64), stateDigest = "b".repeat(64), otherDigest = "c".repeat(64);
const intentId = "12345678-1234-4123-8123-123456789abc", operationId = "22345678-1234-4123-8123-123456789abc";
const source = { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: digest,
  sourceRevocationEpoch: Date.parse(createdAt), expectedEmploymentVersion: 7 };

// Simulated receipts/driver rows only: no provider, selected-session or live MySQL proof.
function receipt(kind: ContinuityTarget["kind"], state: "pending" | "proven" | "committed" = "committed"): ContinuityIntent {
  const pinned = state !== "pending", email = "person@example.test", workosUserId = "user_fixture";
  const target: ContinuityTarget = kind === "google"
    ? { kind, email, expectedWorkosUserId: pinned ? workosUserId : null }
    : kind === "password" ? { kind, email, expectedWorkosUserId: pinned ? workosUserId : null, resetTokenDigest: pinned ? digest : null }
      : kind === "work_email_otp" ? { kind, workEmailDomain: "acme.test", workEmailFingerprint: `h:${digest}`, receiptDigest: pinned ? digest : null }
        : { kind };
  const common = { version: 1, intentId, operationId, source, stateDigest, provedAt } as const;
  const proof: ContinuityProofReceipt = kind === "google"
    ? { ...common, kind, authenticationMethod: "GoogleOAuth", workosUserId, email, emailVerified: true, impersonated: false }
    : kind === "password" ? { ...common, kind, workosUserId, email, emailVerified: true, resetTokenDigest: digest,
      setterWitness: { provider: "workos_password", workosUserId, email, resetTokenDigest: digest,
        inboxDelivered: true, passwordSet: true, setAt: createdAt } }
      : kind === "work_email_otp" ? { ...common, kind, purpose: "work_email_enrollment", workEmailDomain: "acme.test",
        workEmailFingerprint: `h:${digest}`, receiptDigest: digest }
        : { ...common, kind, personalLoginUsable: true };
  const personal = kind === "google" || kind === "password";
  const result: ContinuityResult = { version: 1,
    kind: personal ? "personal_linked" : kind === "gap" ? "employment_gap" : "employment_verified",
    state: { version: 1, personalLogin: "linked", employment: personal ? "unverified" : kind === "gap" ? "gap" : "verified",
      companyDomain: kind === "work_email_otp" ? "acme.test" : null, companyName: null, companyInitials: null,
      employmentVersion: personal ? 7 : 8, canChangeEmployment: true, history: { acceptedCount: 3, referredCount: 2 } } };
  return continuityIntentSchema.parse({ version: 1, intentId, operationId, source, target, stateDigest, createdAt, expiresAt,
    attempts: 0, state, proof: state === "pending" ? null : proof, result: state === "committed" ? result : null,
    consumedAt: state === "committed" ? consumedAt : null, cancelledAt: null, expiredAt: null });
}

// Independent full SQL fixture: every nullable column is present, never undefined.
function sqlRow(value: ContinuityIntent): Row {
  const target = value.target;
  return {
    intentId: value.intentId, operationId: value.operationId, version: value.version,
    sourcePersonId: value.source.sourcePersonId, sourceUserId: value.source.sourceUserId,
    sessionKeyDigest: value.source.sessionKeyDigest, sourceRevocationEpoch: BigInt(value.source.sourceRevocationEpoch),
    expectedEmploymentVersion: value.source.expectedEmploymentVersion,
    purpose: target.kind === "gap" ? "employment_gap" : target.kind === "work_email_otp" ? "employment_change" : "personal_login",
    targetKind: target.kind, targetEmail: "email" in target ? target.email : null,
    expectedWorkosUserId: "expectedWorkosUserId" in target ? target.expectedWorkosUserId : null,
    resetTokenDigest: "resetTokenDigest" in target ? target.resetTokenDigest : null,
    workEmailDomain: "workEmailDomain" in target ? target.workEmailDomain : null,
    workEmailFingerprint: "workEmailFingerprint" in target ? target.workEmailFingerprint : null,
    receiptDigest: "receiptDigest" in target ? target.receiptDigest : null,
    stateDigest: value.stateDigest, state: value.state, attempts: value.attempts,
    proof: structuredClone(value.proof), result: structuredClone(value.result),
    createdAt: new Date(value.createdAt), expiresAt: new Date(value.expiresAt),
    consumedAt: value.consumedAt === null ? null : new Date(value.consumedAt),
    cancelledAt: value.cancelledAt === null ? null : new Date(value.cancelledAt),
    expiredAt: value.expiredAt === null ? null : new Date(value.expiredAt),
  };
}
const rejects = (row: Row) => expect(() => decodeContinuityIntent(row)).toThrow(ContinuityStorageError);

describe("continuity receipt ↔ SQL rows (simulated)", () => {
  it.each(kinds)("round-trips %s pending, proven and committed with exact SQL nulls", kind => {
    for (const state of ["pending", "proven", "committed"] as const) {
      const value = receipt(kind, state), row = sqlRow(value);
      expect(decodeContinuityIntent(row)).toEqual(value);
      expect(encodeContinuityIntent(value)).toEqual(row);
      expect(Object.values(row)).not.toContain(undefined);
      expect(decodeContinuityIntent(encodeContinuityIntent(value)).target).toEqual(value.target);
    }
    expectTypeOf(encodeContinuityIntent(receipt(kind))).toEqualTypeOf<Row>();
  });

  it.each(kinds)("refuses every incompatible %s target column, including undefined", kind => {
    const forbidden = {
      google: ["resetTokenDigest", "workEmailDomain", "workEmailFingerprint", "receiptDigest"],
      password: ["workEmailDomain", "workEmailFingerprint", "receiptDigest"],
      work_email_otp: ["targetEmail", "expectedWorkosUserId", "resetTokenDigest"],
      gap: ["targetEmail", "expectedWorkosUserId", "resetTokenDigest", "workEmailDomain", "workEmailFingerprint", "receiptDigest"],
    } as const;
    for (const column of forbidden[kind]) for (const value of ["forbidden", undefined]) {
      rejects(Object.assign(sqlRow(receipt(kind, "pending")), { [column]: value }));
    }
    rejects({ ...sqlRow(receipt(kind)), purpose: kind === "gap" ? "personal_login" : "employment_gap" });
  });

  it("requires target fields, exact discriminator and paired password pins", () => {
    for (const kind of ["google", "password"] as const) rejects({ ...sqlRow(receipt(kind)), targetEmail: null });
    for (const column of ["workEmailDomain", "workEmailFingerprint"]) rejects(Object.assign(sqlRow(receipt("work_email_otp")), { [column]: null }));
    rejects({ ...sqlRow(receipt("password")), expectedWorkosUserId: null });
    rejects({ ...sqlRow(receipt("password")), resetTokenDigest: null });
    rejects({ ...sqlRow(receipt("google")), expectedWorkosUserId: null });
    rejects({ ...sqlRow(receipt("work_email_otp")), receiptDigest: null });
    rejects(Object.assign(sqlRow(receipt("gap")), { targetKind: "unsupported" }));
  });

  it.each([
    { version: 2 }, { version: "1" }, { sourcePersonId: 0 }, { sourcePersonId: 2_147_483_648 },
    { sourceUserId: -1 }, { sourceUserId: Number.MAX_SAFE_INTEGER + 1 }, { sessionKeyDigest: "bad" },
    { expectedEmploymentVersion: -1 }, { expectedEmploymentVersion: 4_294_967_296 }, { expectedEmploymentVersion: 1.5 },
    { attempts: -1 }, { attempts: 65_536 }, { attempts: 0.5 }, { attempts: "0" }, { attempts: NaN },
    { intentId: "not-a-uuid" }, { operationId: operationId.toUpperCase() }, { stateDigest: "A".repeat(64) },
    { state: "unsupported" }, { proof: undefined }, { result: undefined },
  ])("refuses malformed SQL scalars %#", change => rejects(Object.assign(sqlRow(receipt("google")), change)));

  it("preserves maximum uint16/uint32 values without wrapping", () => {
    const value = receipt("google", "pending");
    value.attempts = 65_535; value.source.expectedEmploymentVersion = 4_294_967_295;
    expect(decodeContinuityIntent(encodeContinuityIntent(value))).toEqual(value);
    expect(() => encodeContinuityIntent({ ...value, attempts: 65_536 })).toThrow(ContinuityStorageError);
  });

  it.each([-1n, 9_007_199_254_740_992n, 9_007_199_254_740_993n, 18_446_744_073_709_551_615n])(
    "rejects unsafe BIGINT %s before numeric conversion", epoch => {
      const row = { ...sqlRow(receipt("google", "pending")), sourceRevocationEpoch: epoch };
      const number = vi.spyOn(globalThis, "Number");
      try { rejects(row); expect(number).not.toHaveBeenCalledWith(epoch); } finally { number.mockRestore(); }
    });

  it("requires bigint driver mode and retains exact millisecond revocation", () => {
    rejects(Object.assign(sqlRow(receipt("gap", "pending")), { sourceRevocationEpoch: source.sourceRevocationEpoch }));
    const row = sqlRow(receipt("gap", "pending"));
    expect(decodeContinuityIntent(row).source.sourceRevocationEpoch).toBe(Date.parse(createdAt));
    rejects({ ...row, sourceRevocationEpoch: row.sourceRevocationEpoch + 1n });
  });

  it.each(["{}", [], {}, { kind: "google" }, { ...receipt("google").proof, token: "never-store" }])(
    "parses driver JSON instead of trusting its declared type %#", proof => {
      rejects(Object.assign(sqlRow(receipt("google")), { proof }));
      rejects(Object.assign(sqlRow(receipt("google")), { result: proof }));
    });

  it("binds every proof source, operation, challenge and target pin", () => {
    const row = sqlRow(receipt("google")), proof = row.proof;
    if (proof?.kind !== "google") throw new Error("Invalid simulated fixture");
    for (const change of [{ sourcePersonId: 12 }, { sourceUserId: 22 }, { sessionKeyDigest: otherDigest },
      { sourceRevocationEpoch: source.sourceRevocationEpoch - 1 }, { expectedEmploymentVersion: 8 }]) {
      rejects({ ...row, proof: { ...proof, source: { ...proof.source, ...change } } });
    }
    for (const change of [{ intentId: operationId }, { operationId: intentId }, { stateDigest: otherDigest },
      { workosUserId: "user_other" }, { email: "other@example.test" }, { authenticationMethod: "Password" },
      { impersonated: true }, { emailVerified: false }, { provedAt: expiresAt }]) {
      rejects(Object.assign(structuredClone(row), { proof: { ...proof, ...change } }));
    }
  });

  it("validates password witness, OTP purpose/pins and safe-gap validation", () => {
    const password = sqlRow(receipt("password")), otp = sqlRow(receipt("work_email_otp")), gap = sqlRow(receipt("gap"));
    if (password.proof?.kind !== "password" || otp.proof?.kind !== "work_email_otp" || gap.proof?.kind !== "gap") throw new Error("Invalid simulated fixture");
    for (const change of [{ inboxDelivered: false }, { passwordSet: false }, { workosUserId: "other" },
      { email: "other@example.test" }, { resetTokenDigest: otherDigest }, { setAt: consumedAt }]) {
      rejects(Object.assign(structuredClone(password), { proof: { ...password.proof, setterWitness: { ...password.proof.setterWitness, ...change } } }));
    }
    for (const change of [{ purpose: "login" }, { workEmailDomain: "other.test" }, { workEmailFingerprint: `h:${otherDigest}` }, { receiptDigest: otherDigest }]) {
      rejects(Object.assign(structuredClone(otp), { proof: { ...otp.proof, ...change } }));
    }
    rejects(Object.assign(gap, { proof: { ...gap.proof, personalLoginUsable: false } }));
  });

  it("validates committed result kind, target, version and private count bounds", () => {
    const row = sqlRow(receipt("work_email_otp")), result = row.result;
    if (result === null) throw new Error("Invalid simulated fixture");
    for (const change of [{ kind: "employment_gap" }, { version: 2 }, { state: { ...result.state, employmentVersion: 7 } },
      { state: { ...result.state, companyDomain: "other.test" } }, { state: { ...result.state, personalLogin: "absent" } },
      { state: { ...result.state, history: { acceptedCount: 1, referredCount: 2 } } },
      { state: { ...result.state, history: { acceptedCount: Number.MAX_SAFE_INTEGER + 1, referredCount: 0 } } }]) {
      rejects(Object.assign(structuredClone(row), { result: { ...result, ...change } }));
    }
  });

  it("round-trips UTC milliseconds and refuses unsupported Date driver values/years", () => {
    const row = sqlRow(receipt("google"));
    row.createdAt = new Date("2026-12-02T08:34:05.123+05:30");
    expect(decodeContinuityIntent(row)).toEqual(receipt("google"));
    for (const date of [new Date(NaN), new Date("0999-12-31T23:59:59.999Z"), new Date("+010000-01-01T00:00:00.000Z"), createdAt]) {
      rejects(Object.assign(structuredClone(row), { createdAt: date }));
    }
    rejects({ ...row, expiresAt: new Date(Date.parse(expiresAt) + 1) });
    rejects({ ...row, consumedAt: row.expiresAt });
    rejects({ ...row, consumedAt: row.createdAt });
    rejects({ ...row, proof: row.proof === null ? null : { ...row.proof, provedAt: "2026-12-02T03:04:05Z" } });
  });

  it.each(kinds)("preserves %s terminal evidence, never accepting a contradictory revival shape", kind => {
    for (const retained of [false, true]) for (const state of ["cancelled", "expired"] as const) {
      const row = { ...sqlRow(receipt(kind, "proven")), state, proof: retained ? receipt(kind).proof : null,
        cancelledAt: state === "cancelled" ? new Date(consumedAt) : null, expiredAt: state === "expired" ? new Date(expiresAt) : null };
      expect(encodeContinuityIntent(decodeContinuityIntent(row))).toEqual(row);
      rejects({ ...row, state: "pending" });
      rejects({ ...row, state: "committed" });
      rejects({ ...row, cancelledAt: null, expiredAt: null });
      if (state === "expired") rejects({ ...row, expiredAt: new Date(Date.parse(expiresAt) - 1) });
    }
    const pending = sqlRow(receipt(kind, "pending"));
    rejects({ ...pending, proof: receipt(kind).proof });
    rejects({ ...pending, state: "proven" });
    rejects({ ...sqlRow(receipt(kind)), result: null });
  });

  it("rejects unnormalized persisted authority but normalizes writes through shared schemas", () => {
    const row = sqlRow(receipt("password")), proof = row.proof;
    if (proof?.kind !== "password") throw new Error("Invalid simulated fixture");
    for (const email of [" Person@Example.TEST ", "ｐerson@example.test"]) {
      rejects({ ...row, targetEmail: email });
      rejects({ ...row, proof: { ...proof, email } });
      rejects({ ...row, proof: { ...proof, setterWitness: { ...proof.setterWitness, email } } });
      const value = receipt("password");
      if (value.target.kind !== "password") throw new Error("Invalid simulated fixture");
      value.target.email = email;
      expect(encodeContinuityIntent(value)).toEqual(row);
    }
    rejects({ ...sqlRow(receipt("work_email_otp")), workEmailDomain: " ACME.TEST " });
    expect(decodeContinuityIntent({ ...row, proof: { ...proof, source: { ...proof.source } } })).toEqual(receipt("password"));
  });

  it("exposes only the fixed sanitized storage error on reads and writes", () => {
    const value = receipt("google"), row = { ...sqlRow(value), targetEmail: "sensitive malformed payload" };
    for (const action of [() => decodeContinuityIntent(row), () => encodeContinuityIntent({ ...value, attempts: -1 })]) {
      try { action(); expect.fail("Expected storage refusal"); } catch (error) {
        expect(error).toBeInstanceOf(ContinuityStorageError);
        if (!(error instanceof ContinuityStorageError)) throw new Error("Unexpected error type");
        expect(error.code).toBe("continuity_storage_invalid");
        expect(error.message).toBe("Continuity storage is invalid");
        expect(error.cause).toBeUndefined();
      }
    }
  });
});
