import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, profiles, referrerContinuityIntents, sessionRevocations, users, verifiedLoginAliases } from "../drizzle/schema";
import {
  CONTINUITY_INTENT_TTL_MS, continuityIntentSchema, continuityOperationResponseSchema, continuityStateSchema,
  employmentChangeConfirmSchema, personalLoginStartResponseSchema, REFERRER_CONTINUITY_PATHS,
  type ContinuityIntent, type ContinuityOperationResponse, type ContinuityState,
} from "../shared/referrerContinuity";
import type { DevIdentity } from "./_core/devAuth";
import { OtpLockedError } from "./otpPolicy";
import { ContinuityOwnershipError } from "./identityEmailOwnership";
import { continuityRefusalBody, continuityStartLimits } from "./referrerContinuityAuth";
import { createContinuityGoogleDispatch, registerReferrerContinuityRoutes, type ReferrerContinuityRouteDeps, type ReferrerEmploymentService, type ReferrerPersonalLoginService } from "./referrerContinuityRoutes";
import { assertContinuitySessionAuthority, createContinuitySourceResolver, type ContinuitySourceOwner } from "./referrerContinuitySource";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { ContinuityRefusalError } from "./referrerContinuityState";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { PersonalLoginRefusalError, createReferrerPersonalLoginService } from "./referrerPersonalLogin";
import type { createReferrerEmploymentService } from "./referrerEmployment";

type EmploymentChangeVerificationInput = Parameters<
  ReturnType<typeof createReferrerEmploymentService>["verifyEmploymentChange"]
>[1];

const workCodeProof: EmploymentChangeVerificationInput = {
  intentId: "bda81db5-53f9-49f7-88d2-f2b8a740e405",
  email: "mira@northstar.example",
  code: "482915",
};

describe("public referrer employment routes", () => {
  it("public employment-confirm accepts the service's work-code proof", () => {
    const parsed = employmentChangeConfirmSchema.safeParse(workCodeProof);

    expect(
      parsed.success,
      parsed.success ? undefined : JSON.stringify(parsed.error.issues, null, 2),
    ).toBe(true);
  });

  it("keeps a leading zero in the six-digit work-code proof", () => {
    const input = { ...workCodeProof, code: "012345" };
    expect(employmentChangeConfirmSchema.parse(input)).toEqual(input);
  });

  it.each(["", "12345", "1234567", "12345a", "１２３４５６", " 482915", "482915 ", "482915\n", 482915])(
    "rejects a malformed work code (%j)",
    code => {
      expect(employmentChangeConfirmSchema.safeParse({ ...workCodeProof, code }).success).toBe(false);
    },
  );

  it("never accepts an enrollment receipt instead of or alongside the public work code", () => {
    const receipt = "A".repeat(43);
    expect(employmentChangeConfirmSchema.safeParse({
      intentId: workCodeProof.intentId, email: workCodeProof.email, receipt,
    }).success).toBe(false);
    expect(employmentChangeConfirmSchema.safeParse({ ...workCodeProof, receipt }).success).toBe(false);
  });
});

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database }));

const SESSION_CHAIN = "11111111-1111-4111-8111-111111111111";
const OTHER_CHAIN = "22222222-2222-4222-8222-222222222222";
const sessionKey = `app:${SESSION_CHAIN}`;
const sessionKeyDigest = createHash("sha256").update(sessionKey).digest("hex");
const revocation = new Date("2026-12-01T00:00:00.000Z");
const now = new Date("2026-12-02T03:04:05.000Z");
const nowSeconds = Math.floor(now.getTime() / 1000);
const email = "person@gmail.com";
const workEmail = "mira@northstar.example";
const operationId = "12345678-1234-4123-8123-123456789abc";
const intentId = "bda81db5-53f9-49f7-88d2-f2b8a740e405";
const operationIdGap = "22345678-1234-4123-8123-123456789abc";
const intentIdGap = "cda81db5-53f9-49f7-88d2-f2b8a740e405";
const resetToken = "reset.token-SECRET-123";
const password = "A long new passphrase 42";
const expiresAt = new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString();
const identity = (overrides: Partial<DevIdentity> = {}): DevIdentity => ({
  account: { id: 21, openId: "canonical_user", role: "user", name: null, email: null, loginMethod: null },
  primaryEmail: null, emailAddresses: [], sessionKey, authTime: nowSeconds - 60,
  ...overrides,
});
const pending = (op = operationId, id = intentId): ContinuityOperationResponse =>
  continuityOperationResponseSchema.parse({ version: 1, operationId: op, intentId: id, expiresAt, state: "pending" });
const cancelled = (op = operationId, id = intentId): ContinuityOperationResponse =>
  continuityOperationResponseSchema.parse({ version: 1, operationId: op, intentId: id, expiresAt, state: "cancelled" });
const startResult = (authorizationUrl: string | null = null) => personalLoginStartResponseSchema.parse({ response: pending(), authorizationUrl });
const stateAnswer: ContinuityState = continuityStateSchema.parse({
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "old-company.com",
  companyName: "Old Company", companyInitials: "OC", employmentVersion: 0, canChangeEmployment: true,
  history: { acceptedCount: 2, referredCount: 1 },
});
const sourceBinding = {
  sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest, sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0,
};
const retired = { retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
const owner: ContinuitySourceOwner = { userId: 21, personId: 11, revocationEpoch: revocation.getTime() };
const JSON_POST = { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" };
const NOT_AVAILABLE = { version: 1, code: "not_available", retryAfterSeconds: null };

function personalServiceMock() {
  return {
    startPersonalLoginLink: vi.fn<ReferrerPersonalLoginService["startPersonalLoginLink"]>(),
    confirmPersonalPassword: vi.fn<ReferrerPersonalLoginService["confirmPersonalPassword"]>(),
    completeGoogleLinkProof: vi.fn<ReferrerPersonalLoginService["completeGoogleLinkProof"]>(),
    attachPersonalLogin: vi.fn<ReferrerPersonalLoginService["attachPersonalLogin"]>(),
    recoverPersonalLoginLink: vi.fn<ReferrerPersonalLoginService["recoverPersonalLoginLink"]>(),
    cancelPersonalLoginLink: vi.fn<ReferrerPersonalLoginService["cancelPersonalLoginLink"]>(),
  };
}
function employmentServiceMock() {
  return {
    startEmploymentChange: vi.fn<ReferrerEmploymentService["startEmploymentChange"]>(),
    verifyEmploymentChange: vi.fn<ReferrerEmploymentService["verifyEmploymentChange"]>(),
    enterEmploymentGap: vi.fn<ReferrerEmploymentService["enterEmploymentGap"]>(),
    recoverEmploymentOperation: vi.fn<ReferrerEmploymentService["recoverEmploymentOperation"]>(),
    cancelEmploymentOperation: vi.fn<ReferrerEmploymentService["cancelEmploymentOperation"]>(),
  };
}
function intent(overrides: { operationId?: string; intentId?: string; target?: ContinuityIntent["target"]; sessionKeyDigest?: string } = {}): ContinuityIntent {
  return continuityIntentSchema.parse({
    version: 1, operationId: overrides.operationId ?? operationId, intentId: overrides.intentId ?? intentId,
    source: { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: overrides.sessionKeyDigest ?? sessionKeyDigest,
      sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0 },
    target: overrides.target ?? { kind: "password", email, expectedWorkosUserId: null, resetTokenDigest: null },
    stateDigest: "d".repeat(64), createdAt: now.toISOString(), expiresAt, attempts: 0, state: "pending",
    proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null,
  });
}
function refusalCode(work: () => void): string | undefined {
  try { work(); return undefined; }
  catch (error) { return error instanceof ContinuityRefusalError ? error.code : "unexpected"; }
}

let fixture = createContinuityFixture();
let currentIdentity: DevIdentity | undefined;
let resolveIdentity: ReturnType<typeof vi.fn>;
let loadOwner: ReturnType<typeof vi.fn>;
let loadEmploymentVersion: ReturnType<typeof vi.fn>;
let consumeLimits: ReturnType<typeof vi.fn>;
let readState: ReturnType<typeof vi.fn>;
let capture: ReturnType<typeof vi.fn>;
let personal: ReturnType<typeof personalServiceMock>;
let employment: ReturnType<typeof employmentServiceMock>;

beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  fixture.seed(canonicalPeople, [{ id: 11, normalizedVerifiedEmail: "employee@old-company.com", suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
  fixture.seed(users, [{ id: 21, canonicalPersonId: 11, openId: "canonical_user", email: "employee@old-company.com", role: "user", suspended: false, sessionsValidAfter: revocation }]);
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "old-company.com", workEmailVerifiedAt: revocation, headline: "Unchanged" }]);
  fixture.seed(verifiedLoginAliases, [{ id: 3, provider: "work_email_otp", subject: "employee@old-company.com", openId: "work_open_id", canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: "employee@old-company.com", verifiedAt: revocation, ...retired }]);
  fixture.seed(sessionRevocations, []);
  currentIdentity = identity();
  resolveIdentity = vi.fn(async () => currentIdentity);
  loadOwner = vi.fn(async () => owner);
  loadEmploymentVersion = vi.fn(async () => 0);
  consumeLimits = vi.fn(async () => ({ allowed: true }));
  readState = vi.fn(async () => stateAnswer);
  capture = vi.fn();
  personal = personalServiceMock();
  personal.startPersonalLoginLink.mockResolvedValue(startResult());
  personal.confirmPersonalPassword.mockResolvedValue(pending());
  personal.attachPersonalLogin.mockResolvedValue(pending());
  personal.recoverPersonalLoginLink.mockResolvedValue(pending());
  personal.cancelPersonalLoginLink.mockResolvedValue(cancelled());
  employment = employmentServiceMock();
  employment.startEmploymentChange.mockResolvedValue(pending());
  employment.verifyEmploymentChange.mockResolvedValue(pending());
  employment.enterEmploymentGap.mockResolvedValue(pending());
  employment.recoverEmploymentOperation.mockResolvedValue(pending());
  employment.cancelEmploymentOperation.mockResolvedValue(cancelled());
});

function makeApp(overrides: Partial<ReferrerContinuityRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  registerReferrerContinuityRoutes(app, {
    resolveIdentity,
    enabledPersonal: () => true,
    enabledEmployment: () => true,
    now: () => now,
    source: { loadOwner, loadEmploymentVersion },
    consumeLimits,
    readState,
    personalService: async () => personal,
    employmentService: async () => employment,
    captureError: capture,
    ...overrides,
  });
  return app;
}
const post = (app: express.Express, path: string, body: object, headers: Record<string, string> = JSON_POST) =>
  request(app).post(path).set(headers).send(body);

const POST_PATHS: [string, object][] = [
  [REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email }],
  [REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, { intentId, resetToken, password }],
  [REFERRER_CONTINUITY_PATHS.personalGoogleStart, { operationId, method: "google", email }],
  [REFERRER_CONTINUITY_PATHS.personalConfirm, { intentId }],
  [REFERRER_CONTINUITY_PATHS.employmentStart, { operationId, email: workEmail, expectedEmploymentVersion: 0 }],
  [REFERRER_CONTINUITY_PATHS.employmentConfirm, { intentId, email: workEmail, code: "012345" }],
  [REFERRER_CONTINUITY_PATHS.gap, { operationId, expectedEmploymentVersion: 0 }],
];

describe("switch-off and signed-out boundaries (cutover step 8)", () => {
  it("every new creation route refuses not_available before body, origin, auth or provider work", async () => {
    const app = makeApp({ enabledPersonal: () => false, enabledEmployment: () => false });
    for (const [path, body] of POST_PATHS) {
      const res = await post(app, path, body);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_AVAILABLE);
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    const state = await request(app).get(REFERRER_CONTINUITY_PATHS.state);
    expect(state.status).toBe(404);
    expect(state.body).toEqual(NOT_AVAILABLE);
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(consumeLimits).not.toHaveBeenCalled();
    expect(personal.startPersonalLoginLink).not.toHaveBeenCalled();
    expect(employment.startEmploymentChange).not.toHaveBeenCalled();
  });

  it("switch-off still answers a forged non-JSON post as not_available", async () => {
    const app = makeApp({ enabledPersonal: () => false });
    const res = await request(app).post(REFERRER_CONTINUITY_PATHS.personalPasswordStart).type("form").send("operationId=x");
    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_AVAILABLE);
  });

  it("owner-bound recovery and cancellation remain reachable with switches off, but require sign-in", async () => {
    currentIdentity = undefined;
    const app = makeApp({ enabledPersonal: () => false, enabledEmployment: () => false });
    const operation = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationId}`);
    expect(operation.status).toBe(401);
    const cancel = await post(app, REFERRER_CONTINUITY_PATHS.cancel, { intentId });
    expect(cancel.status).toBe(401);
    expect(personal.recoverPersonalLoginLink).not.toHaveBeenCalled();
    expect(personal.cancelPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("signed-out requests on switched-on routes answer 401 without calling a service", async () => {
    currentIdentity = undefined;
    const app = makeApp();
    const started = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(started.status).toBe(401);
    expect(started.body).toEqual({ error: "Sign in to continue" });
    const state = await request(app).get(REFERRER_CONTINUITY_PATHS.state);
    expect(state.status).toBe(401);
    expect(personal.startPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin or non-JSON post before identity resolution or provider work", async () => {
    const app = makeApp();
    const crossOrigin = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart,
      { operationId, method: "password", email }, { "Content-Type": "application/json", Origin: "https://evil.example" });
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body).toEqual({ version: 1, code: "session_mismatch", retryAfterSeconds: null });
    const form = await request(app).post(REFERRER_CONTINUITY_PATHS.personalPasswordStart)
      .set("Sec-Fetch-Site", "same-origin").type("form").send(`email=${encodeURIComponent(email)}`);
    expect(form.status).toBe(403);
    expect(form.body).toEqual({ version: 1, code: "session_mismatch", retryAfterSeconds: null });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(consumeLimits).not.toHaveBeenCalled();
  });
});

describe("private continuity route group", () => {
  it("rejects a stale interactive sign-in before any service work", async () => {
    currentIdentity = identity({ authTime: nowSeconds - 901 });
    const app = makeApp();
    const res = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ version: 1, code: "reauth_required", retryAfterSeconds: null });
    expect(personal.startPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("personal password start passes only the server-selected source binding and the closed body", async () => {
    const app = makeApp();
    const res = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(startResult());
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(personal.startPersonalLoginLink).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding, assertSessionTx: expect.any(Function) }),
      { operationId, method: "password", email },
    );
    expect(consumeLimits).toHaveBeenCalledWith(expect.objectContaining({ scope: "personal", personId: 11, email, now: now.getTime() }));
  });

  it("personal google start returns the authorization URL and refuses a method mismatch or an owner field", async () => {
    personal.startPersonalLoginLink.mockResolvedValueOnce(startResult("https://auth.example/start"));
    const app = makeApp();
    const google = await post(app, REFERRER_CONTINUITY_PATHS.personalGoogleStart, { operationId, method: "google", email });
    expect(google.status).toBe(200);
    expect(google.body).toEqual(startResult("https://auth.example/start"));
    const wrongMethod = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "google", email });
    expect(wrongMethod.status).toBe(403);
    expect(wrongMethod.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
    const ownerField = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email, sourceUserId: 99 });
    expect(ownerField.status).toBe(403);
    expect(ownerField.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
    expect(personal.startPersonalLoginLink).toHaveBeenCalledTimes(1);
  });

  it("answers a durable admission limit with 429 and Retry-After before mail or provider work", async () => {
    consumeLimits.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 123 });
    const app = makeApp();
    const res = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("123");
    expect(res.body).toEqual({ version: 1, code: "rate_limited", retryAfterSeconds: 123 });
    expect(personal.startPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("personal password confirm and personal confirm stay on the service contract", async () => {
    const app = makeApp();
    const confirmed = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, { intentId, resetToken, password });
    expect(confirmed.status).toBe(200);
    expect(personal.confirmPersonalPassword).toHaveBeenCalledWith(expect.objectContaining({ source: sourceBinding }), { intentId, resetToken, password });
    const attached = await post(app, REFERRER_CONTINUITY_PATHS.personalConfirm, { intentId });
    expect(attached.status).toBe(200);
    expect(personal.attachPersonalLogin).toHaveBeenCalledWith(expect.objectContaining({ source: sourceBinding }), { intentId });
    const malformed = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, { intentId, resetToken: "short", password });
    expect(malformed.status).toBe(403);
    expect(malformed.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
  });

  it("employment start, confirm and gap wire the source, IP and exact work-code contract", async () => {
    const app = makeApp();
    const started = await post(app, REFERRER_CONTINUITY_PATHS.employmentStart, { operationId, email: workEmail, expectedEmploymentVersion: 0 });
    expect(started.status).toBe(200);
    expect(employment.startEmploymentChange).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding, assertSessionTx: expect.any(Function), ip: expect.any(String) }),
      { operationId, email: workEmail, expectedEmploymentVersion: 0 },
    );
    expect(consumeLimits).toHaveBeenCalledWith(expect.objectContaining({ scope: "employment", personId: 11, email: workEmail }));
    const confirmed = await post(app, REFERRER_CONTINUITY_PATHS.employmentConfirm, { intentId, email: workEmail, code: "012345" });
    expect(confirmed.status).toBe(200);
    expect(employment.verifyEmploymentChange).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding, ip: expect.any(String) }),
      { intentId, email: workEmail, code: "012345" },
    );
    const gap = await post(app, REFERRER_CONTINUITY_PATHS.gap, { operationId, expectedEmploymentVersion: 0 });
    expect(gap.status).toBe(200);
    expect(employment.enterEmploymentGap).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding, ip: expect.any(String) }),
      { operationId, expectedEmploymentVersion: 0 },
    );
    expect(consumeLimits.mock.calls[1]?.[0]).toMatchObject({ scope: "gap", personId: 11, now: now.getTime() });
    expect(consumeLimits.mock.calls[1]?.[0]).not.toHaveProperty("email");
  });

  it("rate-limits transport requests per client before the handler, including under the production trust-proxy setting", async () => {
    const app = makeApp();
    app.set("trust proxy", true);
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ok = await request(app).get(REFERRER_CONTINUITY_PATHS.state);
      expect(ok.status).toBe(200);
    }
    const limited = await request(app).get(REFERRER_CONTINUITY_PATHS.state);
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(limited.body).toEqual({ version: 1, code: "rate_limited", retryAfterSeconds: 60 });
    expect(readState).toHaveBeenCalledTimes(60);
  });

  it("GET state returns the owner's private state with no-store and does not need body/origin guards", async () => {
    const app = makeApp();
    const res = await request(app).get(REFERRER_CONTINUITY_PATHS.state);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(stateAnswer);
    expect(readState).toHaveBeenCalledWith(21, now);
  });

  it("drives the real linking service end to end through the mounted HTTP group", async () => {
    const sent: { to: string; subject: string }[] = [];
    const service = createReferrerPersonalLoginService({
      enabled: () => true, now: () => now,
      emailStanding: async () => "unknown" as const,
      password: {
        listUsers: async () => ({ data: [] }),
        createUser: async () => ({ id: "user_personal", email, emailVerified: false }),
        createPasswordReset: async () => ({ userId: "user_personal", email, passwordResetToken: resetToken }),
        resetPassword: async () => ({ user: { id: "user_personal", email, emailVerified: true } }),
      },
      google: {
        client: {
          getAuthorizationUrl: () => "https://auth.example/start",
          authenticateWithCode: async () => ({ user: { id: "user_personal", email, emailVerified: true }, authenticationMethod: "GoogleOAuth" }),
        },
        clientId: "client_123", redirectUri: "https://skipwait.me/api/auth/workos/callback",
      },
      origin: () => "https://skipwait.me",
      sendEmail: async input => { sent.push({ to: input.to, subject: input.subject }); return { sent: true, reason: "sent" as const }; },
    });
    const app = makeApp({ personalService: async () => service });
    const started = await post(app, REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ response: { state: "pending", operationId }, authorizationUrl: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(email);
    const rows = fixture.rows(referrerContinuityIntents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest, state: "pending", targetKind: "password" });
    const recovered = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationId}`);
    expect(recovered.status).toBe(200);
    expect(recovered.body).toEqual(started.body.response);
  });
});

describe("owner-bound recovery and cancellation", () => {
  it("recovers a personal operation by its owned intent with the personal switch off", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent())]);
    const app = makeApp({ enabledPersonal: () => false, enabledEmployment: () => false });
    const res = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationId}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(pending());
    expect(personal.recoverPersonalLoginLink).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding }),
      { operationId },
    );
    expect(employment.recoverEmploymentOperation).not.toHaveBeenCalled();
  });

  it("recovers an employment gap operation through the employment service only", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent({ operationId: operationIdGap, intentId: intentIdGap, target: { kind: "gap" } }))]);
    const app = makeApp({ enabledPersonal: () => false, enabledEmployment: () => false });
    const res = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationIdGap}`);
    expect(res.status).toBe(200);
    expect(employment.recoverEmploymentOperation).toHaveBeenCalledWith(expect.objectContaining({ source: sourceBinding }), { operationId: operationIdGap });
    expect(personal.recoverPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("never recovers another session's operation and rejects a malformed operation id", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent())]);
    const app = makeApp();
    const malformed = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/not-a-uuid`);
    expect(malformed.status).toBe(403);
    expect(malformed.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
    currentIdentity = identity({ sessionKey: `app:${OTHER_CHAIN}` });
    const foreign = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationId}`);
    expect(foreign.status).toBe(403);
    expect(foreign.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
    expect(personal.recoverPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("refuses recovery when the selected session chain was logged out", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent())]);
    fixture.seed(sessionRevocations, [{ sessionChainId: SESSION_CHAIN, userId: 21, revokedAt: now, reason: "logout" }]);
    const app = makeApp();
    const res = await request(app).get(`${REFERRER_CONTINUITY_PATHS.state}/operations/${operationId}`);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ version: 1, code: "reauth_required", retryAfterSeconds: null });
    expect(personal.recoverPersonalLoginLink).not.toHaveBeenCalled();
  });

  it("cancels the caller's own personal or gap intent with switches off and no other service", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent())]);
    const app = makeApp({ enabledPersonal: () => false, enabledEmployment: () => false });
    const personalCancel = await post(app, REFERRER_CONTINUITY_PATHS.cancel, { intentId });
    expect(personalCancel.status).toBe(200);
    expect(personal.cancelPersonalLoginLink).toHaveBeenCalledWith(expect.objectContaining({ source: sourceBinding }), { intentId });
    expect(employment.cancelEmploymentOperation).not.toHaveBeenCalled();

    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent({ operationId: operationIdGap, intentId: intentIdGap, target: { kind: "gap" } }))]);
    const gapCancel = await post(app, REFERRER_CONTINUITY_PATHS.cancel, { intentId: intentIdGap });
    expect(gapCancel.status).toBe(200);
    expect(employment.cancelEmploymentOperation).toHaveBeenCalledWith(expect.objectContaining({ source: sourceBinding }), { intentId: intentIdGap });
  });

  it("refuses cancelling an intent owned by another session without touching either service", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(intent())]);
    currentIdentity = identity({ sessionKey: `app:${OTHER_CHAIN}` });
    const app = makeApp();
    const res = await post(app, REFERRER_CONTINUITY_PATHS.cancel, { intentId });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ version: 1, code: "proof_invalid", retryAfterSeconds: null });
    expect(personal.cancelPersonalLoginLink).not.toHaveBeenCalled();
    expect(employment.cancelEmploymentOperation).not.toHaveBeenCalled();
  });
});

describe("closed refusal and sanitized failure mapping", () => {
  it.each([
    ["stale_employment", 409],
    ["personal_login_required", 409],
    ["alias_conflict", 409],
    ["proof_expired", 403],
  ] as const)("maps a %s refusal to its shared status and closed body", async (code, status) => {
    personal.startPersonalLoginLink.mockRejectedValueOnce(new ContinuityRefusalError(code));
    const res = await post(makeApp(), REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ version: 1, code, retryAfterSeconds: null });
  });

  it("maps rate limits with their retry seconds and gives a bounded default when the service omits one", async () => {
    personal.startPersonalLoginLink.mockRejectedValueOnce(new PersonalLoginRefusalError("rate_limited", 77));
    const first = await post(makeApp(), REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(first.status).toBe(429);
    expect(first.headers["retry-after"]).toBe("77");
    expect(first.body).toEqual({ version: 1, code: "rate_limited", retryAfterSeconds: 77 });
    personal.startPersonalLoginLink.mockRejectedValueOnce(new ContinuityRefusalError("rate_limited"));
    const second = await post(makeApp(), REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(second.status).toBe(429);
    expect(second.body).toEqual({ version: 1, code: "rate_limited", retryAfterSeconds: 3600 });
  });

  it("maps an OTP lockout and an ownership refusal to their closed statuses", async () => {
    employment.startEmploymentChange.mockRejectedValueOnce(new OtpLockedError(new Date(now.getTime() + 60_000), 60));
    const locked = await post(makeApp(), REFERRER_CONTINUITY_PATHS.employmentStart, { operationId, email: workEmail, expectedEmploymentVersion: 0 });
    expect(locked.status).toBe(429);
    expect(locked.headers["retry-after"]).toBe("60");
    expect(locked.body).toEqual({ version: 1, code: "rate_limited", retryAfterSeconds: 60 });
    personal.attachPersonalLogin.mockRejectedValueOnce(new ContinuityOwnershipError("identity_review_required"));
    const conflict = await post(makeApp(), REFERRER_CONTINUITY_PATHS.personalConfirm, { intentId });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ version: 1, code: "identity_review_required", retryAfterSeconds: null });
  });

  it("sanitizes an unexpected provider or storage failure and logs only safe context", async () => {
    personal.startPersonalLoginLink.mockRejectedValueOnce(new Error("token=SECRET-TOKEN me@example.com"));
    const res = await post(makeApp(), REFERRER_CONTINUITY_PATHS.personalPasswordStart, { operationId, method: "password", email });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ version: 1, code: "provider_unavailable", retryAfterSeconds: null });
    expect(capture).toHaveBeenCalledTimes(1);
    const [captured, context] = capture.mock.calls[0] ?? [];
    expect(captured instanceof Error ? captured.message : undefined).toBe("REFERRER_CONTINUITY_FAILURE");
    expect(context).toMatchObject({ area: "referrer_continuity", route: `POST ${REFERRER_CONTINUITY_PATHS.personalPasswordStart}`, stage: "request", errorType: "Error" });
    expect(JSON.stringify([captured instanceof Error ? captured.message : captured, context])).not.toContain("SECRET-TOKEN");
    expect(JSON.stringify(context)).not.toContain("example.com");
  });
});

describe("continuity source and selected-session authority", () => {
  const resolveApp = (source = createContinuitySourceResolver({ resolveIdentity, now: () => now, loadOwner, loadEmploymentVersion })) => {
    const app = express();
    app.get("/resolve", async (req, res) => {
      try { res.json(await source.resolveSource(req)); }
      catch (error) { res.status(400).json({ code: error instanceof ContinuityRefusalError ? error.code : "unexpected" }); }
    });
    return app;
  };

  it("derives the source binding only from the verified credential and locked owner facts", async () => {
    const res = await request(resolveApp()).get("/resolve");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: sourceBinding });
    expect(loadEmploymentVersion).toHaveBeenCalledWith({ personId: 11, userId: 21, now });
  });

  it("treats signed-out or inactive owners as no source", async () => {
    currentIdentity = undefined;
    expect((await request(resolveApp()).get("/resolve")).body).toBeNull();
    currentIdentity = identity();
    loadOwner.mockResolvedValueOnce(null);
    expect((await request(resolveApp()).get("/resolve")).body).toBeNull();
  });

  it.each([
    ["missing session key", identity({ sessionKey: undefined }), "reauth_required"],
    ["stale interactive sign-in", identity({ authTime: nowSeconds - 901 }), "reauth_required"],
    ["future sign-in time", identity({ authTime: nowSeconds + 61 }), "reauth_required"],
  ] as const)("refuses %s without guessing a session digest", async (_name, current, code) => {
    currentIdentity = current;
    const res = await request(resolveApp()).get("/resolve");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code });
    expect(loadOwner).not.toHaveBeenCalled();
  });

  it("refuses a resolved owner that no longer matches the authenticated account", async () => {
    loadOwner.mockResolvedValueOnce({ ...owner, userId: 22 });
    const res = await request(resolveApp()).get("/resolve");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: "session_mismatch" });
  });

  it("rechecks digest, account, interactive freshness and session-chain revocation inside a transaction", () => {
    const valid = identity();
    expect(refusalCode(() => assertContinuitySessionAuthority({
      identity: valid, expected: { userId: 21, sessionKeyDigest }, now, chainRevoked: false,
    }))).toBeUndefined();
    expect(refusalCode(() => assertContinuitySessionAuthority({
      identity: valid, expected: { userId: 21, sessionKeyDigest: "b".repeat(64) }, now, chainRevoked: false,
    }))).toBe("session_mismatch");
    expect(refusalCode(() => assertContinuitySessionAuthority({
      identity: valid, expected: { userId: 22, sessionKeyDigest }, now, chainRevoked: false,
    }))).toBe("session_mismatch");
    expect(refusalCode(() => assertContinuitySessionAuthority({
      identity: identity({ authTime: nowSeconds - 901 }), expected: { userId: 21, sessionKeyDigest }, now, chainRevoked: false,
    }))).toBe("reauth_required");
    expect(refusalCode(() => assertContinuitySessionAuthority({
      identity: valid, expected: { userId: 21, sessionKeyDigest }, now, chainRevoked: true,
    }))).toBe("reauth_required");
  });

  it("passes the linking dispatch the same source and delegates proof completion to the linking service", async () => {
    personal.completeGoogleLinkProof.mockResolvedValue(pending());
    const dispatch = createContinuityGoogleDispatch({
      resolveIdentity, now: () => now, source: { loadOwner, loadEmploymentVersion }, personalService: async () => personal,
    });
    const app = express();
    app.get("/complete", async (req, res) => {
      const from = await dispatch.resolveSource(req);
      res.json(await dispatch.completeGoogleLinkProof(from, { state: "continuity-link.abc" }));
    });
    app.get("/source", async (req, res) => { res.json({ hasSource: (await dispatch.resolveSource(req)) !== null }); });
    const res = await request(app).get("/complete");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(pending());
    expect(personal.completeGoogleLinkProof).toHaveBeenCalledWith(
      expect.objectContaining({ source: sourceBinding, assertSessionTx: expect.any(Function) }),
      { state: "continuity-link.abc" },
    );
    currentIdentity = undefined;
    expect((await request(app).get("/source")).body).toEqual({ hasSource: false });
  });
});

describe("durable admission limit buckets", () => {
  it("uses namespaced per-person, per-address and per-IP buckets, omitting unknown IPs", () => {
    const limits = continuityStartLimits({ scope: "personal", personId: 11, ip: "203.0.113.9", email });
    expect(limits.map(limit => [limit.windowMs, limit.limit])).toEqual([[3_600_000, 20], [3_600_000, 10], [3_600_000, 5]]);
    expect(new Set(limits.map(limit => limit.key)).size).toBe(3);
    expect(limits.every(limit => limit.key.startsWith("cl-p-"))).toBe(true);
    const unknown = continuityStartLimits({ scope: "gap", personId: 11, ip: "unknown" });
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ windowMs: 3_600_000, limit: 10 });
    expect(continuityRefusalBody("rate_limited").retryAfterSeconds).toBe(3600);
    expect(continuityRefusalBody("proof_invalid", 10).retryAfterSeconds).toBeNull();
  });

describe("default employment service hand-back wiring (D-433, D-057 employment-access)", () => {
  it("uses the real transaction-local hand-back adapter and post-commit notice email, not the unavailable stub", () => {
    const source = readFileSync(new URL("./referrerContinuityRoutes.ts", import.meta.url), "utf8");
    expect(source).toContain("handBackOldWorkTx,");
    expect(source).toContain("deliverEmploymentHandBackEmails(");
    expect(source).not.toContain("handBackUnavailable");
  });
});
});
