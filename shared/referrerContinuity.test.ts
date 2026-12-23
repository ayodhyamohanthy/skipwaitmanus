import { describe, expect, it } from "vitest";
import {
  continuityChallengeSchema,
  continuityDigestSchema,
  continuityEmailSchema,
  continuityIntentActionSchema,
  continuityIntentIdSchema,
  continuityIntentSchema,
  continuityOperationIdSchema,
  continuityOperationResponseSchema,
  continuityProofReceiptSchema,
  continuityRefusalHttpStatus,
  continuityRefusalResponseSchema,
  continuityResultSchema,
  continuitySourceBindingSchema,
  continuityStateSchema,
  continuityTargetSchema,
  continuityTimeSchema,
  employmentChangeConfirmSchema,
  employmentChangeStartSchema,
  employmentGapSchema,
  personalLoginStartResponseSchema,
  personalLoginStartSchema,
  personalPasswordConfirmSchema,
  REFERRER_CONTINUITY_BASE_PATH,
  REFERRER_CONTINUITY_PATHS,
  referrerContinuityOperationPath,
} from "./referrerContinuity";

const operationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const intentId = "22222222-2222-4222-8222-222222222222";
const createdAt = "2026-01-01T00:00:00.000Z";
const expiresAt = "2026-01-01T00:10:00.000Z";
const provedAt = "2026-01-01T00:01:00.000Z";
const digest = "a".repeat(64);
const stateDigest = "b".repeat(64);
const challenge = "A".repeat(43);
const source = {
  sourcePersonId: 7,
  sourceUserId: 8,
  sessionKeyDigest: digest,
  sourceRevocationEpoch: Date.parse(createdAt),
  expectedEmploymentVersion: 0,
};

const state = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  personalLogin: "linked",
  employment: "unverified",
  companyDomain: null,
  companyName: null,
  companyInitials: null,
  employmentVersion: 0,
  canChangeEmployment: false,
  history: { acceptedCount: 2, referredCount: 1 },
  ...overrides,
});
const googleProof = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  intentId,
  operationId,
  source,
  stateDigest,
  provedAt,
  kind: "google",
  authenticationMethod: "GoogleOAuth",
  workosUserId: "user_google",
  email: "me@example.com",
  emailVerified: true,
  impersonated: false,
  ...overrides,
});
const googleTarget = { kind: "google", email: "me@example.com", expectedWorkosUserId: "user_google" } as const;
const validIntent = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  operationId,
  intentId,
  expiresAt,
  source,
  target: googleTarget,
  stateDigest,
  createdAt,
  attempts: 0,
  state: "proven",
  proof: googleProof(),
  result: null,
  consumedAt: null,
  cancelledAt: null,
  expiredAt: null,
  ...overrides,
});
const rejects = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(false);


describe("referrer continuity consumer contracts", () => {
  it("round-trips normalized requests for both personal methods and employment actions", () => {
    const google = personalLoginStartSchema.parse({ operationId, method: "google", email: "  Me@Example.COM " });
    expect(google.email).toBe("me@example.com");
    expect(personalLoginStartSchema.parse({ operationId, method: "password", email: "me@example.com" }).method).toBe("password");
    expect(personalPasswordConfirmSchema.parse({ intentId, resetToken: "reset-token_123", password: "long enough1!" }).password).toBe("long enough1!");
    expect(employmentChangeStartSchema.parse({ operationId, email: "owner@acme.com", expectedEmploymentVersion: 0 }).email).toBe("owner@acme.com");
    expect(employmentChangeConfirmSchema.parse({ intentId, email: "owner@acme.com", code: "012345" }).code).toBe("012345");
    expect(employmentGapSchema.parse({ operationId, expectedEmploymentVersion: 0 })).toEqual({ operationId, expectedEmploymentVersion: 0 });
    expect(continuityIntentActionSchema.parse({ intentId })).toEqual({ intentId });
  });

  it("rejects authority injection, unknown properties, malformed IDs and unsafe bounds recursively", () => {
    rejects(personalLoginStartSchema, { operationId, method: "google", email: "me@example.com", sourceUserId: 8 });
    rejects(personalLoginStartSchema, { operationId, method: "google", email: "me@example.com", target: {} });
    rejects(continuityIntentActionSchema, { intentId, source: source });
    rejects(continuitySourceBindingSchema, { ...source, sessionKey: "raw-session" });
    rejects(continuityStateSchema, { ...state(), history: { acceptedCount: 1, referredCount: 0, secret: "x" } });
    rejects(continuityOperationIdSchema, operationId.toUpperCase());
    rejects(continuityOperationIdSchema, "not-a-uuid");
    rejects(continuityIntentIdSchema, operationId.replace(/^./, "z"));
    rejects(continuityDigestSchema, "A".repeat(64));
    rejects(continuityChallengeSchema, "A".repeat(42));
    rejects(continuityChallengeSchema, "A".repeat(172));
    rejects(continuityChallengeSchema, "A".repeat(42) + "B");
    rejects(continuityChallengeSchema, "A".repeat(43) + "=");
    expect(continuityEmailSchema.parse("  User@Example.COM ")).toBe("user@example.com");
    rejects(continuityEmailSchema, "not-an-email");
    expect(continuityEmailSchema.parse("  Ｍe@Example.com ")).toBe("me@example.com");
    rejects(personalPasswordConfirmSchema, { intentId, resetToken: "short", password: "weak" });
    rejects(employmentChangeStartSchema, { operationId, email: "person@gmail.com", expectedEmploymentVersion: 0 });
    rejects(employmentGapSchema, { operationId, expectedEmploymentVersion: -1 });
    rejects(employmentGapSchema, { operationId, expectedEmploymentVersion: 4_294_967_296 });
    rejects(continuityStateSchema, state({ history: { acceptedCount: Number.MAX_SAFE_INTEGER + 1, referredCount: 0 } }));
    rejects(continuityIntentSchema, validIntent({ attempts: -1 }));
    rejects(continuityIntentSchema, validIntent({ attempts: 65_536 }));
    rejects(continuitySourceBindingSchema, { ...source, sourcePersonId: 0 });
    rejects(continuitySourceBindingSchema, { ...source, sourceUserId: Number.MAX_SAFE_INTEGER + 1 });
    rejects(continuitySourceBindingSchema, { ...source, sourceRevocationEpoch: -1 });
    expect(continuityTimeSchema.parse("1000-01-01T00:00:00.000Z")).toBe("1000-01-01T00:00:00.000Z");
    expect(continuityTimeSchema.parse("9999-12-31T23:59:59.999Z")).toBe("9999-12-31T23:59:59.999Z");
    rejects(continuityTimeSchema, "0999-12-31T23:59:59.999Z");
    rejects(continuityTimeSchema, "10000-01-01T00:00:00.000Z");
    rejects(continuityTimeSchema, "2026-01-01T00:00:00Z");
    rejects(continuityTimeSchema, "2026-01-01T00:00:00.001+00:00");
    rejects(continuityTimeSchema, "2026-02-30T00:00:00.000Z");
  });

  it("keeps linked personal login separate from truthful employment states", () => {
    expect(continuityStateSchema.parse(state())).toEqual(state());
    expect(continuityStateSchema.parse(state({ employment: "verified", companyDomain: "acme.com", companyName: "Acme", companyInitials: "A" })).employment).toBe("verified");
    expect(continuityStateSchema.parse(state({ employment: "gap", employmentVersion: 1, canChangeEmployment: true })).employment).toBe("gap");
    expect(continuityStateSchema.parse(state({ personalLogin: "absent", employment: "verified", companyDomain: "acme.com" })).employment).toBe("verified");
    rejects(continuityStateSchema, state({ employment: "unverified", companyDomain: "acme.com" }));
    rejects(continuityStateSchema, state({ employment: "verified", companyDomain: null }));
    rejects(continuityStateSchema, state({ personalLogin: "absent", employment: "gap" }));
    rejects(continuityStateSchema, state({ personalLogin: "absent", canChangeEmployment: true }));
    rejects(continuityStateSchema, state({ history: { acceptedCount: 1, referredCount: 2 } }));
    expect(continuityResultSchema.parse({ version: 1, kind: "personal_linked", state: state() }).kind).toBe("personal_linked");
    rejects(continuityResultSchema, { version: 1, kind: "employment_verified", state: state() });
    rejects(continuityResultSchema, { version: 1, kind: "employment_gap", state: state({ employment: "verified", companyDomain: "acme.com" }) });
  });

  it("keeps public operation responses closed and free of provider/credential secrets", () => {
    for (const stateName of ["pending", "proven", "cancelled", "expired"] as const) {
      expect(continuityOperationResponseSchema.parse({ version: 1, operationId, intentId, expiresAt, state: stateName }).state).toBe(stateName);
    }
    const committed = { version: 1, operationId, intentId, expiresAt, state: "committed", result: { version: 1, kind: "personal_linked", state: state() } };
    expect(continuityOperationResponseSchema.parse(committed).state).toBe("committed");
    for (const secret of ["source", "proof", "target", "provider", "credential", "workEmail", "challenge", "workosUserId"]) {
      rejects(continuityOperationResponseSchema, { ...committed, [secret]: "private" });
    }
    rejects(continuityOperationResponseSchema, { ...committed, state: "pending", result: committed.result });
    rejects(continuityOperationResponseSchema, { ...committed, state: "proven", result: committed.result });
    rejects(continuityOperationResponseSchema, { ...committed, version: 2 });
  });

  it("requires exact GoogleOAuth verification and rejects missing, wrong, impersonated or unverified proof", () => {
    expect(continuityProofReceiptSchema.parse(googleProof())).toMatchObject({ kind: "google", authenticationMethod: "GoogleOAuth" });
    for (const change of [
      { authenticationMethod: undefined },
      { authenticationMethod: "google" },
      { impersonated: true },
      { emailVerified: false },
    ]) rejects(continuityProofReceiptSchema, googleProof(change));
    rejects(continuityProofReceiptSchema, { ...googleProof(), provider: "oauthTokens" });
    rejects(continuityIntentSchema, validIntent({ proof: googleProof({ workosUserId: "other" }) }));
    rejects(continuityProofReceiptSchema, googleProof({ source: { ...source, administrator: true } }));
  });

  it("requires the exact password setter witness and reusable password policy", () => {
    const proof = {
      version: 1, intentId, operationId, source, stateDigest, provedAt,
      kind: "password", workosUserId: "user_password", email: "me@example.com", emailVerified: true, resetTokenDigest: digest,
      setterWitness: { provider: "workos_password", workosUserId: "user_password", email: "me@example.com", resetTokenDigest: digest, inboxDelivered: true, passwordSet: true, setAt: "2026-01-01T00:00:30.000Z" },
    };
    expect(continuityProofReceiptSchema.parse(proof).kind).toBe("password");
    expect(continuityIntentSchema.parse(validIntent({ target: { kind: "password", email: "me@example.com", expectedWorkosUserId: "user_password", resetTokenDigest: digest }, proof })).state).toBe("proven");
    const passwordTarget = { kind: "password", email: "me@example.com", expectedWorkosUserId: "user_password", resetTokenDigest: digest };
    for (const [target, receipt] of [[googleTarget, googleProof()], [passwordTarget, proof]] as const) {
      for (const transition of [
        {}, { state: "proven", proof: receipt },
        { state: "committed", proof: receipt, result: { version: 1, kind: "personal_linked", state: state() }, consumedAt: "2026-01-01T00:02:00.000Z" },
        { state: "cancelled", cancelledAt: provedAt }, { state: "cancelled", proof: receipt, cancelledAt: provedAt },
        { state: "expired", expiredAt: expiresAt }, { state: "expired", proof: receipt, expiredAt: expiresAt },
      ]) {
        const value = validIntent({ target, state: "pending", proof: null, ...transition });
        expect(continuityIntentSchema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
      }
    }
    for (const change of [
      { setterWitness: { ...proof.setterWitness, inboxDelivered: false } },
      { setterWitness: { ...proof.setterWitness, passwordSet: false } },
      { setterWitness: { ...proof.setterWitness, email: "other@example.com" } },
      { setterWitness: { ...proof.setterWitness, resetTokenDigest: "c".repeat(64) } },
      { setterWitness: { ...proof.setterWitness, setAt: expiresAt } },
      { setterWitness: undefined },
    ]) rejects(continuityProofReceiptSchema, { ...proof, ...change });
  });

  it("binds proof to every source, ceremony and target pin", () => {
    expect(continuityIntentSchema.parse(validIntent()).state).toBe("proven");
    for (const change of [
      { sourcePersonId: 9 }, { sourceUserId: 10 }, { sessionKeyDigest: "c".repeat(64) },
      { sourceRevocationEpoch: source.sourceRevocationEpoch - 1 }, { expectedEmploymentVersion: 1 },
    ]) rejects(continuityIntentSchema, validIntent({ proof: googleProof({ source: { ...source, ...change } }) }));
    for (const field of ["intentId", "operationId", "stateDigest"]) {
      rejects(continuityIntentSchema, validIntent({ proof: googleProof({ [field]: field === "stateDigest" ? "c".repeat(64) : "33333333-3333-4333-8333-333333333333" }) }));
    }
    rejects(continuityIntentSchema, validIntent({ target: { ...googleTarget, email: "other@example.com" } }));
    rejects(continuityIntentSchema, validIntent({ target: { ...googleTarget, expectedWorkosUserId: "other" } }));
    rejects(continuityIntentSchema, validIntent({ source: { ...source, sourceRevocationEpoch: Date.parse(createdAt) + 1 } }));
  });

  it("enforces exact ten-minute expiry, temporal boundaries and millisecond epochs", () => {
    expect(continuityIntentSchema.parse(validIntent({ proof: googleProof({ provedAt: createdAt }) })).state).toBe("proven");
    rejects(continuityIntentSchema, validIntent({ expiresAt: "2026-01-01T00:10:00.001Z" }));
    rejects(continuityIntentSchema, validIntent({ proof: googleProof({ provedAt: expiresAt }) }));
    rejects(continuityIntentSchema, validIntent({ consumedAt: expiresAt, state: "committed", result: { version: 1, kind: "personal_linked", state: state() } }));
    rejects(continuityIntentSchema, validIntent({ proof: googleProof({ provedAt: "2026-01-01T00:02:00.001Z" }), consumedAt: "2026-01-01T00:02:00.000Z", state: "committed", result: { version: 1, kind: "personal_linked", state: state() } }));
    rejects(continuityIntentSchema, validIntent({ state: "pending", proof: null, source: { ...source, sourceRevocationEpoch: Date.parse(createdAt) + 1 } }));
  });

  it("allows cancelled/expired intents to retain prior proof, but not contradictory receipts", () => {
    expect(continuityIntentSchema.parse(validIntent({ state: "cancelled", cancelledAt: "2026-01-01T00:02:00.000Z" })).proof).not.toBeNull();
    expect(continuityIntentSchema.parse(validIntent({ state: "expired", expiredAt: expiresAt })).proof).not.toBeNull();
    rejects(continuityIntentSchema, validIntent({ state: "pending", proof: googleProof() }));
    rejects(continuityIntentSchema, validIntent({ state: "cancelled", cancelledAt: null }));
    rejects(continuityIntentSchema, validIntent({ state: "expired", expiredAt: "2026-01-01T00:09:59.999Z" }));
    rejects(continuityIntentSchema, validIntent({ state: "committed", result: null, consumedAt: null }));
    rejects(continuityIntentSchema, validIntent({ state: "proven", proof: null }));
  });

  it("binds employment receipt proofs, result kind/version/domain and the personal-login gap", () => {
    const target = { kind: "work_email_otp", workEmailDomain: "acme.com", workEmailFingerprint: "h:" + digest, receiptDigest: digest };
    const proof = { version: 1, intentId, operationId, source, stateDigest, provedAt, kind: "work_email_otp", purpose: "work_email_enrollment", workEmailDomain: "acme.com", workEmailFingerprint: "h:" + digest, receiptDigest: digest };
    expect(continuityTargetSchema.parse(target).kind).toBe("work_email_otp");
    rejects(continuityTargetSchema, { kind: "password", email: "me@example.com", expectedWorkosUserId: null, resetTokenDigest: digest });
    rejects(continuityTargetSchema, { kind: "password", email: "me@example.com", expectedWorkosUserId: "user_password", resetTokenDigest: null });
    expect(continuityIntentSchema.parse(validIntent({ target, proof, state: "proven" })).state).toBe("proven");
    const committedResult = { version: 1, kind: "employment_verified", state: state({ employment: "verified", companyDomain: "acme.com", companyName: "Acme", companyInitials: "A", employmentVersion: 1, canChangeEmployment: true }) };
    const committed = validIntent({ target, proof, state: "committed", consumedAt: "2026-01-01T00:02:00.000Z", result: committedResult });
    expect(continuityIntentSchema.parse(committed).result?.kind).toBe("employment_verified");
    rejects(continuityIntentSchema, { ...committed, result: { ...committedResult, kind: "employment_gap" } });
    rejects(continuityIntentSchema, { ...committed, result: { ...committedResult, state: state({ employment: "verified", companyDomain: "other.com", companyName: "Other", companyInitials: "O", employmentVersion: 1 }) } });
    rejects(continuityIntentSchema, { ...committed, target: { ...target, receiptDigest: "c".repeat(64) } });
    rejects(continuityIntentSchema, { ...committed, result: { ...committedResult, state: state({ employment: "verified", companyDomain: "acme.com", companyName: "Acme", companyInitials: "A", employmentVersion: 0 }) } });
    rejects(continuityIntentSchema, { ...committed, proof: { ...proof, kind: "gap", personalLoginUsable: true } });
    const gapProof = { version: 1, intentId, operationId, source, stateDigest, provedAt, kind: "gap", personalLoginUsable: true };
    const gapResult = { version: 1, kind: "employment_gap", state: state({ employment: "gap", employmentVersion: 1, canChangeEmployment: true }) };
    const gap = validIntent({ target: { kind: "gap" }, proof: gapProof, state: "committed", consumedAt: "2026-01-01T00:02:00.000Z", result: gapResult });
    expect(continuityIntentSchema.parse(gap).result?.kind).toBe("employment_gap");
    rejects(continuityIntentSchema, { ...gap, result: { ...gapResult, state: state({ personalLogin: "absent", employment: "gap", employmentVersion: 1 }) } });
    rejects(employmentChangeConfirmSchema, { intentId, email: "owner@acme.com", code: "not-a-code" });
  });

  it("requires the exact work email for confirmation and accepts only count-only employment disposition", () => {
    rejects(employmentChangeConfirmSchema, { intentId, code: "012345" });
    const disposition = { releasedUnaccepted: 1, reopenedAccepted: 2, retainedReferred: 3, revokedGrants: 3, closedPosts: 0, releasedAllocations: 1, cancelledDispatches: 2 };
    const result = { version: 1, kind: "employment_gap", state: state({ employment: "gap", employmentVersion: 1, canChangeEmployment: true }), disposition };
    expect(continuityResultSchema.parse(result)).toEqual(result);
    rejects(continuityResultSchema, { ...result, disposition: { ...disposition, requestIds: [1] } });
    rejects(continuityResultSchema, { ...result, disposition: { ...disposition, cancelledDispatches: -1 } });
    rejects(continuityResultSchema, { ...result, kind: "personal_linked" });
  });

  it("keeps the refusal vocabulary and HTTP behavior closed", () => {
    const expected = { not_available: 404, reauth_required: 403, session_mismatch: 403, proof_invalid: 403, proof_expired: 403, alias_conflict: 409, identity_review_required: 409, stale_employment: 409, personal_login_required: 409, active_referrals_require_policy: 409, rate_limited: 429, provider_unavailable: 503 } as const;
    expect(continuityRefusalHttpStatus).toEqual(expected);
    for (const code of Object.keys(expected)) {
      const retryAfterSeconds = code === "rate_limited" ? 30 : null;
      expect(continuityRefusalResponseSchema.parse({ version: 1, code, retryAfterSeconds }).code).toBe(code);
    }
    rejects(continuityRefusalResponseSchema, { version: 1, code: "rate_limited", retryAfterSeconds: null });
    rejects(continuityRefusalResponseSchema, { version: 1, code: "proof_invalid", retryAfterSeconds: 30 });
    rejects(continuityRefusalResponseSchema, { version: 1, code: "provider_unavailable", retryAfterSeconds: 0 });
    rejects(continuityRefusalResponseSchema, { version: 1, code: "not_available", retryAfterSeconds: null, detail: "other account" });
  });

  it("exposes the exact account route paths and a closed personal-start response", () => {
    expect(REFERRER_CONTINUITY_BASE_PATH).toBe("/api/account/referrer-continuity");
    expect(REFERRER_CONTINUITY_PATHS).toEqual({
      state: "/api/account/referrer-continuity",
      personalPasswordStart: "/api/account/referrer-continuity/personal/password/start",
      personalPasswordConfirm: "/api/account/referrer-continuity/personal/password/confirm",
      personalGoogleStart: "/api/account/referrer-continuity/personal/google/start",
      personalConfirm: "/api/account/referrer-continuity/personal/confirm",
      employmentStart: "/api/account/referrer-continuity/employment/start",
      employmentConfirm: "/api/account/referrer-continuity/employment/confirm",
      gap: "/api/account/referrer-continuity/gap",
      cancel: "/api/account/referrer-continuity/cancel",
      operation: "/api/account/referrer-continuity/operations/:operationId",
    });
    expect(referrerContinuityOperationPath(operationId)).toBe(`/api/account/referrer-continuity/operations/${operationId}`);
    const response = { version: 1, operationId, intentId, expiresAt, state: "pending" };
    expect(personalLoginStartResponseSchema.parse({ response, authorizationUrl: null }).authorizationUrl).toBeNull();
    expect(personalLoginStartResponseSchema.parse({ response, authorizationUrl: "https://auth.example/start" }).response.state).toBe("pending");
    rejects(personalLoginStartResponseSchema, { response, authorizationUrl: "not a url" });
    rejects(personalLoginStartResponseSchema, { response, authorizationUrl: null, email: "me@example.com" });
    rejects(personalLoginStartResponseSchema, { response: { ...response, proof: "private" }, authorizationUrl: null });
  });
});
