// Synthetic WorkOS and mail doubles, simulated SQL unique keys and rollback. No real network, mail, provider,
// session or MySQL lock scheduling is exercised here.
import { createHash } from "node:crypto";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents, users, verifiedLoginAliases } from "../drizzle/schema";
import { CONTINUITY_INTENT_TTL_MS, continuityOperationResponseSchema } from "../shared/referrerContinuity";
import { FOUNDER_SUPER_ADMIN_EMAIL } from "./_core/adminIdentity";
import { sdk } from "./_core/sdk";
import { CONTINUITY_LINK_STATE_PREFIX, type LinkGoogleAuthentication, type LinkGoogleClient, type LinkPasswordClient } from "./_core/workosLinkProof";
import { createContinuityFixture, type ContinuityFixtureRow } from "./referrerContinuityStore.testkit";
import { createReferrerPersonalLoginService, type PersonalLoginDependencies, type PersonalLoginSource } from "./referrerPersonalLogin";

const mocked = vi.hoisted(() => ({ database: vi.fn(), resolveLoginIdentity: vi.fn(), completeWorkosLogin: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocked.database, resolveLoginIdentity: mocked.resolveLoginIdentity }));
vi.mock("./_core/workosSession", async original => ({ ...(await original<typeof import("./_core/workosSession")>()), completeWorkosLogin: mocked.completeWorkosLogin }));

const revocation = new Date("2026-12-01T00:00:00.000Z");
const now = new Date("2026-12-02T03:04:05.000Z");
const workEmail = "employee@old-company.com", personal = "person@gmail.com", subject = "user_01PERSONAL";
const operationId = "12345678-1234-4123-8123-123456789abc", resetToken = "reset.token-SECRET-123", password = "A long new passphrase 42";
const retired = { retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
const workAlias = { id: 3, provider: "work_email_otp", subject: workEmail, openId: "work_open_id", canonicalPersonId: 11, canonicalUserId: 21, normalizedVerifiedEmail: workEmail, verifiedAt: revocation, ...retired };
const personRow = { id: 11, normalizedVerifiedEmail: workEmail, suspended: false, reviewReason: null, sessionsValidAfter: revocation };
const userRow = { id: 21, canonicalPersonId: 11, openId: "canonical_user", email: workEmail, role: "user", suspended: false, sessionsValidAfter: revocation };

function strictFixture() {
  const fixture = createContinuityFixture();
  type Api = Parameters<Parameters<typeof fixture.db.transaction>[0]>[0];
  const failOnce = new Set<MySqlTable>();
  const duplicate = () => Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
  const unique = (tx: Api): Api => ({ ...tx, insert: (table: MySqlTable) => ({ values: async (value: ContinuityFixtureRow) => {
    if (failOnce.delete(table)) throw new Error("Simulated write failure");
    const rows = fixture.rows(table);
    if (table === identityEmailOwners && rows.some(row => row.normalizedVerifiedEmail === value.normalizedVerifiedEmail)) throw duplicate();
    if (table === verifiedLoginAliases && rows.some(row => (row.provider === value.provider && row.subject === value.subject) || row.openId === value.openId)) throw duplicate();
    return tx.insert(table).values(value);
  } }) });
  let queue: Promise<void> = Promise.resolve();
  const transaction = <T>(work: (tx: Api) => Promise<T>): Promise<T> => {
    const run = queue.then(() => fixture.db.transaction(tx => work(unique(tx))));
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  return { ...fixture, db: { ...fixture.db, transaction }, failNextInsert: (table: MySqlTable) => { failOnce.add(table); } };
}

let fixture = strictFixture();
let source: PersonalLoginSource;
let clock: Date;
let deps: PersonalLoginDependencies;
let password$: LinkPasswordClient;
let google: LinkGoogleClient;
let googleResult: LinkGoogleAuthentication | Error;
const sent: { to: string; subject: string; text: string }[] = [];
const sessionToken = vi.spyOn(sdk, "createSessionToken");

function seed() {
  fixture.seed(canonicalPeople, [personRow, { id: 12, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, sessionsValidAfter: revocation }]);
  fixture.seed(users, [userRow, { id: 22, canonicalPersonId: 12, openId: "empty_user", email: null, role: "user", suspended: false, sessionsValidAfter: revocation }]);
  fixture.seed(profiles, [{ id: 31, userId: 21, accountType: "referrer", workEmailDomain: "old-company.com", workEmailVerifiedAt: revocation, headline: "Unchanged" }]);
  fixture.seed(verifiedLoginAliases, [workAlias]);
}
beforeEach(() => {
  fixture = strictFixture();
  mocked.database.mockResolvedValue(fixture.db);
  mocked.resolveLoginIdentity.mockReset();
  mocked.completeWorkosLogin.mockReset();
  sessionToken.mockClear();
  sent.length = 0;
  seed();
  clock = now;
  source = { source: { sourcePersonId: 11, sourceUserId: 21, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: revocation.getTime(), expectedEmploymentVersion: 0 }, assertSessionTx: vi.fn(async () => {}) };
  password$ = {
    listUsers: vi.fn(async () => ({ data: [] })),
    createUser: vi.fn(async () => ({ id: subject, email: personal, emailVerified: false })),
    createPasswordReset: vi.fn(async () => ({ userId: subject, email: personal, passwordResetToken: resetToken })),
    resetPassword: vi.fn(async () => ({ user: { id: subject, email: personal, emailVerified: true } })),
  };
  googleResult = { user: { id: subject, email: personal, emailVerified: true }, authenticationMethod: "GoogleOAuth", accessToken: "oauth-SECRET", refreshToken: "refresh-SECRET" };
  google = {
    getAuthorizationUrl: vi.fn(options => `https://api.workos.test/user_management/authorize?state=${encodeURIComponent(options.state)}`),
    authenticateWithCode: vi.fn(async () => { if (googleResult instanceof Error) throw googleResult; return googleResult; }),
  };
  deps = {
    enabled: () => true, now: () => clock,
    emailStanding: vi.fn(async () => "unknown" as const),
    password: password$,
    google: { client: google, clientId: "client_123", redirectUri: "https://skipwait.me/api/auth/workos/callback" },
    origin: () => "https://skipwait.me",
    sendEmail: vi.fn(async (input: { to: string; subject: string; text: string }) => { sent.push(input); return { sent: true, reason: "sent" as const }; }),
  };
});

const service = () => createReferrerPersonalLoginService(deps);
const tokenFromEmail = () => {
  const link = /https:\/\/\S+/.exec(sent[0]?.text ?? "")?.[0] ?? "";
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  return { intentId: fragment.get("intent") ?? "", token: fragment.get("token") ?? "", purpose: fragment.get("purpose") };
};
async function startPassword() {
  const started = await service().startPersonalLoginLink(source, { operationId, method: "password", email: personal });
  return started.response;
}
async function startGoogle(from = source, operation = operationId) {
  const started = await service().startPersonalLoginLink(from, { operationId: operation, method: "google", email: personal });
  const state = new URL(started.authorizationUrl ?? "https://invalid.test").searchParams.get("state") ?? "";
  return { response: started.response, state };
}
const identityRows = () => [users, canonicalPeople, profiles, verifiedLoginAliases, identityEmailOwners, identityLinkAudits].map(table => fixture.rows(table));
const callerRows = () => [fixture.rows(users), fixture.rows(canonicalPeople), fixture.rows(profiles)];
function assertNoLoginCompletion() {
  expect(mocked.completeWorkosLogin).not.toHaveBeenCalled();
  expect(mocked.resolveLoginIdentity).not.toHaveBeenCalled();
  expect(sessionToken).not.toHaveBeenCalled();
}

describe("password linking", () => {
  it("proves the inbox, sets the password once and attaches it to the caller without a session or merge", async () => {
    const before = callerRows();
    const pending = await startPassword();
    expect(pending.state).toBe("pending");
    expect(password$.createUser).toHaveBeenCalledWith({ email: personal });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(personal);
    const link = tokenFromEmail();
    expect(link).toEqual({ intentId: pending.intentId, token: resetToken, purpose: "continuity-link" });
    const committed = await service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password });
    expect(continuityOperationResponseSchema.parse(committed)).toEqual(committed);
    expect(committed).toMatchObject({ state: "committed", result: { kind: "personal_linked", state: { personalLogin: "linked", employmentVersion: 0 } } });
    expect(password$.resetPassword).toHaveBeenCalledTimes(1);
    expect(callerRows()).toEqual(before);
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === subject).map(alias => [alias.provider, alias.canonicalUserId])).toEqual([["workos", 21], ["workos_password", 21]]);
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
    assertNoLoginCompletion();
    const everything = JSON.stringify([...identityRows(), fixture.rows(referrerContinuityIntents)], (_key, value) => typeof value === "bigint" ? value.toString() : value);
    expect(everything).not.toContain(resetToken);
    expect(everything).not.toContain(password);
    expect(everything).toContain(createHash("sha256").update(resetToken).digest("hex"));
  });

  it("reuses a pending operation without a second email, and refuses rebinding it to another address", async () => {
    const first = await startPassword();
    expect(await startPassword()).toEqual(first);
    expect(sent).toHaveLength(1);
    expect(password$.createPasswordReset).toHaveBeenCalledTimes(1);
    await expect(service().startPersonalLoginLink(source, { operationId, method: "password", email: "other@gmail.com" })).rejects.toMatchObject({ code: "proof_invalid" });
    await expect(service().startPersonalLoginLink(source, { operationId, method: "google", email: personal })).rejects.toMatchObject({ code: "proof_invalid" });
  });

  it("refuses a wrong reset token before spending anything with the provider", async () => {
    const pending = await startPassword();
    await expect(service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken: "reset.token-OTHER-999", password })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(password$.resetPassword).not.toHaveBeenCalled();
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", attempts: 1 });
  });

  it.each([
    ["a different subject", { id: "user_01OTHER", email: personal, emailVerified: true }],
    ["a different address", { id: subject, email: "other@gmail.com", emailVerified: true }],
    ["an unverified address", { id: subject, email: personal, emailVerified: false }],
  ])("refuses a reset that returns %s", async (_label, user) => {
    password$.resetPassword = vi.fn(async () => ({ user }));
    const pending = await startPassword();
    const before = identityRows();
    await expect(service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(identityRows()).toEqual(before);
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("pending");
  });

  it("refuses a planted-password subject held by someone else before any email is sent", async () => {
    password$.listUsers = vi.fn(async () => ({ data: [{ id: subject, email: personal, emailVerified: false }] }));
    fixture.seed(verifiedLoginAliases, [workAlias, { ...workAlias, id: 9, provider: "workos_password", subject, openId: `workospw_${subject}`, canonicalPersonId: 12, canonicalUserId: 22, normalizedVerifiedEmail: null }]);
    await expect(startPassword()).rejects.toMatchObject({ code: "alias_conflict" });
    expect(sent).toHaveLength(0);
    expect(password$.createUser).not.toHaveBeenCalled();
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", expectedWorkosUserId: null, resetTokenDigest: null });
  });

  it("requires the original selected session and an unexpired intent before spending the token", async () => {
    const pending = await startPassword();
    const other = { ...source, source: { ...source.source, sessionKeyDigest: "f".repeat(64) } };
    await expect(service().confirmPersonalPassword(other, { intentId: pending.intentId, resetToken, password })).rejects.toMatchObject({ code: "proof_invalid" });
    const otherUser = { ...source, source: { ...source.source, sourcePersonId: 12, sourceUserId: 22 } };
    await expect(service().confirmPersonalPassword(otherUser, { intentId: pending.intentId, resetToken, password })).rejects.toMatchObject({ code: "proof_invalid" });
    clock = new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS);
    await expect(service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })).rejects.toMatchObject({ code: "proof_expired" });
    expect(password$.resetPassword).not.toHaveBeenCalled();
  });

  it("accepts a renewed session that keeps the same binding", async () => {
    const pending = await startPassword();
    const renewed: PersonalLoginSource = { source: { ...source.source }, assertSessionTx: vi.fn(async () => {}) };
    expect(await service().confirmPersonalPassword(renewed, { intentId: pending.intentId, resetToken, password })).toMatchObject({ state: "committed" });
  });

  it.each(["logout", "suspension"] as const)("records nothing when %s happens during the provider exchange", async kind => {
    const pending = await startPassword();
    password$.resetPassword = vi.fn(async () => {
      if (kind === "logout") source.assertSessionTx = async () => { throw new Error("Signed out"); };
      else fixture.seed(users, [{ ...userRow, suspended: true }, { id: 22, canonicalPersonId: 12, openId: "empty_user", email: null, role: "user", suspended: false, sessionsValidAfter: revocation }]);
      return { user: { id: subject, email: personal, emailVerified: true } };
    });
    await expect(service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })).rejects.toThrow();
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null });
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
  });

  it("rolls back alias and ownership when the audit write fails, then resumes without spending the token again", async () => {
    const pending = await startPassword();
    fixture.failNextInsert(identityLinkAudits);
    await expect(service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })).rejects.toThrow("Simulated write failure");
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
    expect(fixture.rows(referrerContinuityIntents)[0]?.state).toBe("proven");
    const resumed = await service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password });
    expect(resumed.state).toBe("committed");
    expect(password$.resetPassword).toHaveBeenCalledTimes(1);
  });

  it("returns the same owner-bound success after a lost response, even with the switch off", async () => {
    const pending = await startPassword();
    const committed = await service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password });
    deps.enabled = () => false;
    clock = new Date(now.getTime() + 2 * CONTINUITY_INTENT_TTL_MS);
    expect(await service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })).toEqual(committed);
    expect(await service().recoverPersonalLoginLink(source, { operationId })).toEqual(committed);
    await expect(service().recoverPersonalLoginLink({ ...source, source: { ...source.source, sessionKeyDigest: "f".repeat(64) } }, { operationId })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(password$.resetPassword).toHaveBeenCalledTimes(1);
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
  });

  it("settles concurrent confirmations into one alias, audit and result", async () => {
    const pending = await startPassword();
    let spent = false;
    password$.resetPassword = vi.fn(async () => {
      if (spent) throw Object.assign(new Error("token used"), { name: "BadRequestException", status: 400, code: "password_reset_token_expired" });
      spent = true;
      return { user: { id: subject, email: personal, emailVerified: true } };
    });
    const outcomes = await Promise.allSettled([1, 2].map(() => service().confirmPersonalPassword(source, { intentId: pending.intentId, resetToken, password })));
    const fulfilled = outcomes.flatMap(outcome => outcome.status === "fulfilled" ? [outcome.value] : []);
    expect(fulfilled.length).toBeGreaterThan(0);
    for (const value of fulfilled) expect(value).toEqual(fulfilled[0]);
    for (const outcome of outcomes) if (outcome.status === "rejected") expect(outcome.reason).toMatchObject({ code: "proof_expired" });
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.provider === "workos")).toHaveLength(1);
    expect(fixture.rows(identityLinkAudits)).toHaveLength(1);
    expect(fixture.rows(referrerContinuityIntents).filter(row => row.state === "committed")).toHaveLength(1);
  });

  it("keeps the intent pending and sends nothing more when the provider or mail fails", async () => {
    password$.createPasswordReset = vi.fn(async () => { throw Object.assign(new Error("down"), { name: "GenericServerException", status: 503 }); });
    await expect(startPassword()).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(sent).toHaveLength(0);
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", resetTokenDigest: null });
    password$.createPasswordReset = vi.fn(async () => ({ userId: subject, email: personal, passwordResetToken: resetToken }));
    deps.sendEmail = vi.fn(async () => ({ sent: false, reason: "delivery_failed" as const }));
    await expect(service().startPersonalLoginLink(source, { operationId: "32345678-1234-4123-8123-123456789abc", method: "password", email: personal })).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
  });
});

describe("Google linking", () => {
  it("proves exact GoogleOAuth on the existing callback, then attaches by a same-session POST without logging in", async () => {
    const before = callerRows();
    const { response, state } = await startGoogle();
    expect(state.startsWith(CONTINUITY_LINK_STATE_PREFIX)).toBe(true);
    expect(google.getAuthorizationUrl).toHaveBeenCalledWith(expect.objectContaining({ provider: "GoogleOAuth", redirectUri: "https://skipwait.me/api/auth/workos/callback", loginHint: personal }));
    const proven = await service().completeGoogleLinkProof(source, { state, code: "code_1" });
    expect(proven).toMatchObject({ intentId: response.intentId, state: "proven" });
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
    const committed = await service().attachPersonalLogin(source, { intentId: response.intentId });
    expect(committed).toMatchObject({ state: "committed", result: { kind: "personal_linked" } });
    expect(callerRows()).toEqual(before);
    expect(fixture.rows(verifiedLoginAliases).filter(alias => alias.subject === subject)).toEqual([expect.objectContaining({ provider: "workos", canonicalUserId: 21, normalizedVerifiedEmail: personal })]);
    assertNoLoginCompletion();
    expect(JSON.stringify(fixture.rows(referrerContinuityIntents), (_key, value) => typeof value === "bigint" ? value.toString() : value)).not.toMatch(/SECRET|code_1/);
    expect(await service().completeGoogleLinkProof(source, { state, code: "code_1" })).toEqual(committed);
    expect(google.authenticateWithCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a missing method", (): LinkGoogleAuthentication | Error => ({ user: { id: subject, email: personal, emailVerified: true } })],
    ["another provider", () => ({ user: { id: subject, email: personal, emailVerified: true }, authenticationMethod: "MicrosoftOAuth" })],
    ["impersonation", () => ({ user: { id: subject, email: personal, emailVerified: true }, authenticationMethod: "GoogleOAuth", impersonator: { email: "support@workos.test", reason: null } })],
    ["an unverified email", () => ({ user: { id: subject, email: personal, emailVerified: false }, authenticationMethod: "GoogleOAuth" })],
    ["a mismatched email", () => ({ user: { id: subject, email: "someone.else@gmail.com", emailVerified: true }, authenticationMethod: "GoogleOAuth" })],
  ])("refuses %s and keeps the intent pending", async (_label, make) => {
    googleResult = make();
    const { state } = await startGoogle();
    await expect(service().completeGoogleLinkProof(source, { state, code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null });
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
  });

  it.each([
    ["cancellation", { error: "access_denied" }, "proof_invalid", 0],
    ["provider failure", { code: "code_1" }, "provider_unavailable", 1],
    ["timeout", { code: "code_1" }, "provider_unavailable", 1],
  ] as const)("handles provider %s without recording proof", async (label, extra, code, exchanges) => {
    if (label === "provider failure") googleResult = Object.assign(new Error("down"), { name: "GenericServerException", status: 500 });
    if (label === "timeout") googleResult = Object.assign(new Error("timed out"), { name: "OauthException", status: 408 });
    const { state } = await startGoogle();
    await expect(service().completeGoogleLinkProof(source, { state, ...extra })).rejects.toMatchObject({ code });
    expect(google.authenticateWithCode).toHaveBeenCalledTimes(exchanges);
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null });
  });

  it("refuses swapped state, sessions and accounts before exchanging the code", async () => {
    const { state } = await startGoogle();
    const otherSession = { ...source, source: { ...source.source, sessionKeyDigest: "f".repeat(64) } };
    await expect(service().completeGoogleLinkProof(otherSession, { state, code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
    await expect(service().completeGoogleLinkProof(null, { state, code: "code_1" })).rejects.toMatchObject({ code: "reauth_required" });
    const forged = `${CONTINUITY_LINK_STATE_PREFIX}${"B".repeat(43)}`;
    await expect(service().completeGoogleLinkProof(source, { state: forged, code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
    await expect(service().completeGoogleLinkProof(source, { state: "skipwait-admin", code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
    const second = await startGoogle(otherSession, "32345678-1234-4123-8123-123456789abc");
    await expect(service().completeGoogleLinkProof(source, { state: second.state, code: "code_1" })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(google.authenticateWithCode).not.toHaveBeenCalled();
  });

  it.each(["logout", "suspension"] as const)("records nothing when %s happens during the exchange, and nothing attaches after a later logout", async kind => {
    const { state, response } = await startGoogle();
    google.authenticateWithCode = vi.fn(async () => {
      if (kind === "logout") source.assertSessionTx = async () => { throw new Error("Signed out"); };
      else fixture.seed(canonicalPeople, [{ ...personRow, suspended: true }]);
      return { user: { id: subject, email: personal, emailVerified: true }, authenticationMethod: "GoogleOAuth" };
    });
    await expect(service().completeGoogleLinkProof(source, { state, code: "code_1" })).rejects.toThrow();
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null });
    await expect(service().attachPersonalLogin(source, { intentId: response.intentId })).rejects.toThrow();
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
  });

  it("refuses attach after a logout that follows proof", async () => {
    const { state, response } = await startGoogle();
    await service().completeGoogleLinkProof(source, { state, code: "code_1" });
    source.assertSessionTx = async () => { throw new Error("Signed out"); };
    await expect(service().attachPersonalLogin(source, { intentId: response.intentId })).rejects.toThrow("Signed out");
    expect(fixture.rows(verifiedLoginAliases)).toEqual([workAlias]);
    expect(fixture.rows(identityEmailOwners)).toEqual([]);
  });
});

describe("authority, conflicts and switch", () => {
  it("does nothing with the switch off", async () => {
    deps.enabled = () => false;
    await expect(startPassword()).rejects.toMatchObject({ code: "not_available" });
    expect(password$.createPasswordReset).not.toHaveBeenCalled();
    expect(fixture.rows(referrerContinuityIntents)).toEqual([]);
  });

  it.each([
    ["another person owns the address", () => fixture.seed(identityEmailOwners, [{ normalizedVerifiedEmail: personal, canonicalPersonId: 12, canonicalUserId: 22, createdAt: revocation }]), "alias_conflict"],
    ["the address is a referrer work email", () => { deps.emailStanding = vi.fn(async () => "referrer_work_email" as const); }, "proof_invalid"],
    ["the caller is the founder", () => fixture.seed(users, [{ ...userRow, email: FOUNDER_SUPER_ADMIN_EMAIL, role: "admin" }]), "identity_review_required"],
  ])("refuses before any provider call when %s", async (_label, arrange, code) => {
    arrange();
    const before = identityRows();
    await expect(startPassword()).rejects.toMatchObject({ code });
    expect(password$.listUsers).not.toHaveBeenCalled();
    expect(password$.createPasswordReset).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    expect(identityRows()).toEqual(before);
  });

  it("authorizes the selected session before reading the address's standing", async () => {
    source.assertSessionTx = async () => { throw new Error("Signed out"); };
    await expect(startPassword()).rejects.toThrow("Signed out");
    expect(deps.emailStanding).not.toHaveBeenCalled();
    expect(password$.listUsers).not.toHaveBeenCalled();
  });

  it("refuses the founder address as a target", async () => {
    await expect(service().startPersonalLoginLink(source, { operationId, method: "google", email: FOUNDER_SUPER_ADMIN_EMAIL })).rejects.toMatchObject({ code: "identity_review_required" });
    expect(google.getAuthorizationUrl).not.toHaveBeenCalled();
  });

  it("leaves an apparently empty account unchanged when it claims the address after proof", async () => {
    const { state, response } = await startGoogle();
    await service().completeGoogleLinkProof(source, { state, code: "code_1" });
    fixture.seed(identityEmailOwners, [{ normalizedVerifiedEmail: personal, canonicalPersonId: 12, canonicalUserId: 22, createdAt: revocation }]);
    const before = identityRows();
    await expect(service().attachPersonalLogin(source, { intentId: response.intentId })).rejects.toMatchObject({ code: "alias_conflict" });
    expect(identityRows()).toEqual(before);
  });

  it("limits starts per person before any provider call", async () => {
    for (let index = 0; index < 5; index += 1) await startGoogle(source, `4234567${index}-1234-4123-8123-123456789abc`);
    await expect(startGoogle(source, "52345678-1234-4123-8123-123456789abc")).rejects.toMatchObject({ code: "rate_limited" });
    expect(google.getAuthorizationUrl).toHaveBeenCalledTimes(5);
  });

  it("cancels only the caller's own intent", async () => {
    const { response } = await startGoogle();
    await expect(service().cancelPersonalLoginLink({ ...source, source: { ...source.source, sessionKeyDigest: "f".repeat(64) } }, { intentId: response.intentId })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(await service().cancelPersonalLoginLink(source, { intentId: response.intentId })).toMatchObject({ state: "cancelled" });
    await expect(service().attachPersonalLogin(source, { intentId: response.intentId })).rejects.toMatchObject({ code: "proof_invalid" });
  });
});
