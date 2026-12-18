// ATS-EMPLOYER-store (D-179, D-553): employer ATS connections, sealed credential vault, two-sided
// consent, org-scoped submissions, lease serialization, reconcile states and privacy erasure.
// Runs the real store queries and unique keys against the in-memory drizzle testkit.
import { describe, expect, it } from "vitest";
import {
  atsEmployerConnections, atsEmployerSubmissions, companies, companyDomains, jobs, profiles,
  referralRequests, users,
} from "../drizzle/schema";
import { createAtsCredentialVault, type AtsCredentialVault } from "./atsCredentialVault";
import {
  atsEmployerConnectionSchema, atsEmployerSubmissionConsentSchema, atsEmployerSubmissionReceiptSchema,
} from "../shared/atsEmployerSubmit";
import {
  ATS_SUBMISSION_LEASE_MS, AtsEmployerStoreError, atsSubmissionIdempotencyKeyHash,
  createAtsEmployerStore, type AtsEmployerProvider, type AtsEmployerStoreDb,
} from "./atsEmployerStore";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const BASE = new Date("2026-12-18T10:00:00.000Z");
const VERIFIED_AT = new Date("2026-11-01T00:00:00.000Z");
const KEY = Buffer.from("0123456789abcdef".repeat(4), "hex");
const GH_SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
];
const ASHBY_SCOPES = ["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"];
const DIGEST = "a".repeat(64);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const user = (id: number, email: string): Row => ({ id, email, suspended: false, canonicalPersonId: null });
const profile = (id: number, userId: number, workEmailDomain: string, extra: Row = {}): Row =>
  ({ id, userId, workEmailDomain, workEmailVerifiedAt: VERIFIED_AT, ...extra });

type Tables = {
  companies?: Row[]; domains?: Row[]; users?: Row[]; profiles?: Row[]; jobs?: Row[];
  requests?: Row[]; connections?: Row[]; submissions?: Row[];
};
function seedTables(over: Tables = {}): Seed {
  return [
    [companies, over.companies ?? [{ id: 1, name: "Acme", slug: "acme", initials: "AC", industry: "Tech", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 0 }, { id: 2, name: "Beta", slug: "beta", initials: "BE", industry: "Tech", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 1 }]],
    [companyDomains, over.domains ?? [{ id: 1, companyId: 1, domain: "acme.com", isPrimary: true }, { id: 2, companyId: 2, domain: "beta.com", isPrimary: true }]],
    [users, over.users ?? [user(10, "rep@acme.com"), user(11, "rep@beta.com"), user(20, "seeker@example.test"), user(30, "referrer@acme.com"), user(31, "referrer@beta.com")]],
    [profiles, over.profiles ?? [profile(1, 30, "acme.com"), profile(2, 31, "beta.com"), profile(3, 32, "acme.com", { workEmailVerifiedAt: null })]],
    [jobs, over.jobs ?? [{ id: 101, company: "acme.com" }, { id: 102, company: "beta.com" }]],
    [referralRequests, over.requests ?? [
      { id: 41, jobId: 101, jobSeekerId: 20, referrerId: 30, status: "approved" },
      { id: 42, jobId: 102, jobSeekerId: 20, referrerId: 31, status: "approved" },
      { id: 43, jobId: 101, jobSeekerId: 20, referrerId: 30, status: "withdrawn" },
      { id: 44, jobId: 101, jobSeekerId: 20, referrerId: 31, status: "approved" },
      { id: 45, jobId: 101, jobSeekerId: 20, referrerId: 30, status: "approved" },
      { id: 46, jobId: 101, jobSeekerId: 20, referrerId: 32, status: "approved" },
    ]],
    [atsEmployerConnections, over.connections ?? []],
    [atsEmployerSubmissions, over.submissions ?? []],
  ];
}

function fixture(over: Tables = {}, vault: AtsCredentialVault = createAtsCredentialVault({ key: KEY })) {
  const f = createInMemoryDrizzle(seedTables(over));
  const clock = { now: BASE.getTime() };
  const store = createAtsEmployerStore(f.db as unknown as AtsEmployerStoreDb, { clock: () => new Date(clock.now), vault });
  return { ...f, store, clock };
}

async function errorCode(run: Promise<unknown>): Promise<string> {
  try { await run; } catch (error) {
    expect(error).toBeInstanceOf(AtsEmployerStoreError);
    return (error as AtsEmployerStoreError).code;
  }
  throw new Error("expected AtsEmployerStoreError");
}

const connectionInput = (over: Partial<Parameters<ReturnType<typeof createAtsEmployerStore>["upsertConnection"]>[0]> = {}) => ({
  companyId: 1, connectedByUserId: 10, provider: "greenhouse" as AtsEmployerProvider, workspaceId: "ws-acme-1",
  companyDomain: "acme.com", scopes: GH_SCOPES,
  consent: { connectedByEmail: "rep@acme.com", agreedAt: BASE.toISOString(), agreementVersion: "employer-ats-v1" },
  credential: "gh-access-token-secret", ...over,
});

const consent = (over: Record<string, unknown> = {}) => ({
  referrerActionAt: BASE.toISOString(), seekerApprovedAt: BASE.toISOString(),
  approvedFields: ["full_name", "email", "resume"], fieldsDigest: DIGEST, seekerWithdrawnAt: null, ...over,
});

const submissionInput = (connectionId: number, over: Record<string, unknown> = {}) => ({
  companyId: 1, requestId: 41, connectionId, atsJobId: "gh-job-9001", fieldsDigest: DIGEST, consent: consent(), ...over,
});

async function withConnection(f: ReturnType<typeof fixture>, over: Parameters<typeof connectionInput>[0] = {}) {
  return f.store.upsertConnection(connectionInput(over));
}

describe("ATS-EMPLOYER-store schema declarations", () => {
  it("declares both tables, their columns, keys and foreign keys for read-only reconciliation", () => {
    expect(DESIRED_TABLES.map(item => item.table)).toEqual(expect.arrayContaining(["atsEmployerConnections", "atsEmployerSubmissions"]));
    for (const table of ["atsEmployerConnections", "atsEmployerSubmissions"]) {
      expect(DESIRED_COLUMNS.some(item => item.table === table && item.column === "id")).toBe(true);
      expect(DESIRED_INDEXES.some(item => item.table === table && item.name === "PRIMARY")).toBe(true);
    }
    expect(DESIRED_INDEXES.map(item => `${item.table}.${item.name}`)).toEqual(expect.arrayContaining([
      "atsEmployerConnections.atsEmployerConnections_scope_uq",
      "atsEmployerConnections.atsEmployerConnections_identity_uq",
      "atsEmployerSubmissions.atsEmployerSubmissions_request_uq",
      "atsEmployerSubmissions.atsEmployerSubmissions_idempotency_uq",
    ]));
    expect(DESIRED_FOREIGN_KEYS).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: "atsEmployerConnections", column: "companyId", referencedTable: "companies", referencedColumn: "id" }),
      expect.objectContaining({ table: "atsEmployerConnections", column: "connectedByUserId", referencedTable: "users", referencedColumn: "id" }),
      expect.objectContaining({ table: "atsEmployerSubmissions", column: "connectionId", referencedTable: "atsEmployerConnections", referencedColumn: "id" }),
      expect.objectContaining({ table: "atsEmployerSubmissions", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" }),
    ]));
  });

  it("keeps store outputs compatible with the shared employer ATS contracts", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    expect(atsEmployerConnectionSchema.safeParse({
      provider: connection.provider, workspaceId: connection.workspaceId, companyDomain: connection.companyDomain,
      scopes: connection.scopes, consent: connection.consent, status: connection.status,
      lastVerifiedAt: connection.lastVerifiedAt, credentialRef: connection.credentialRef,
    }).success).toBe(true);
    const submission = await f.store.createSubmission(submissionInput(connection.id));
    expect(atsEmployerSubmissionConsentSchema.safeParse(submission.consent).success).toBe(true);
    expect(atsEmployerSubmissionReceiptSchema.safeParse({
      requestId: submission.requestId, connectionId: submission.connectionId, provider: submission.provider,
      atsJobId: submission.atsJobId, atsCandidateId: submission.atsCandidateId,
      atsApplicationId: submission.atsApplicationId, atsReferralId: submission.atsReferralId,
      idempotencyKeyHash: submission.idempotencyKeyHash, fieldsDigest: submission.fieldsDigest,
      state: submission.state, errorCode: submission.errorCode, attemptCount: submission.attemptCount,
      createdAt: submission.createdAt, updatedAt: submission.updatedAt, sentAt: submission.sentAt,
    }).success).toBe(true);
  });
});

describe("ATS-EMPLOYER-store connections and credential vault", () => {
  it("rejects malformed and cross-company connection inputs before any write", async () => {
    const f = fixture();
    expect(await errorCode(f.store.upsertConnection(connectionInput({ provider: "invented" as never })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ workspaceId: "" })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ companyId: 0 })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ companyDomain: "beta.com", consent: { connectedByEmail: "rep@beta.com", agreedAt: BASE.toISOString(), agreementVersion: "employer-ats-v1" } })))).toBe("company_domain_mismatch");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ companyId: 999 })))).toBe("company_domain_mismatch");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ consent: { connectedByEmail: "rep@beta.com", agreedAt: BASE.toISOString(), agreementVersion: "v1" } })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ consent: { connectedByEmail: "rep@gmail.com", agreedAt: BASE.toISOString(), agreementVersion: "v1" } })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ credential: "" })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ scopes: ["candidatesWrite"] })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ scopes: GH_SCOPES.slice(0, 3) })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ scopes: [...GH_SCOPES, GH_SCOPES[0]] })))).toBe("invalid_input");
    expect(await errorCode(f.store.upsertConnection(connectionInput({ extra: true } as never)))).toBe("invalid_input");
    expect(f.rows(atsEmployerConnections)).toEqual([]);
    const noVault = fixture({}, createAtsCredentialVault({ env: {} }));
    expect(await errorCode(noVault.store.upsertConnection(connectionInput()))).toBe("credential_vault_unavailable");
    expect(noVault.rows(atsEmployerConnections)).toEqual([]);
  });

  it("stores only sealed credentials, rotates on reconnect and exposes masked company-scoped views", async () => {
    const f = fixture();
    const created = await withConnection(f);
    expect(created).toMatchObject({
      companyId: 1, provider: "greenhouse", workspaceId: "ws-acme-1", companyDomain: "acme.com", scopes: GH_SCOPES,
      consent: { connectedByEmail: "rep@acme.com", agreedAt: BASE.toISOString(), agreementVersion: "employer-ats-v1" },
      status: "active", lastVerifiedAt: BASE.toISOString(), createdAt: BASE.toISOString(), updatedAt: BASE.toISOString(),
    });
    expect(created.credentialRef).toMatch(UUID);
    expect(JSON.stringify(created)).not.toContain("gh-access-token-secret");
    expect(JSON.stringify(created)).not.toContain("credentialCiphertext");
    const row = f.rows(atsEmployerConnections)[0];
    expect(row?.credentialCiphertext).toMatch(/^v1:/);
    expect(String(row?.credentialCiphertext)).not.toContain("gh-access-token-secret");
    expect(row?.connectedByUserId).toBe(10);
    const opened = await f.store.readConnectionCredential({ companyId: 1, connectionId: created.id });
    expect(opened).toEqual({ credentialRef: created.credentialRef, credential: "gh-access-token-secret" });
    expect(await errorCode(f.store.readConnectionCredential({ companyId: 2, connectionId: created.id }))).toBe("connection_not_found");
    expect(await errorCode(f.store.getConnection({ companyId: 2, connectionId: created.id }))).toBe("connection_not_found");
    expect(await f.store.listConnections({ companyId: 2 })).toEqual([]);
    expect((await f.store.listConnections({ companyId: 1 })).map(item => item.id)).toEqual([created.id]);

    f.clock.now += 5000;
    const reconnected = await f.store.upsertConnection(connectionInput({ provider: "greenhouse", credential: "gh-access-token-rotated", scopes: [...GH_SCOPES, "harvest:referrers:create"], status: "active" }));
    expect(reconnected.id).toBe(created.id);
    expect(reconnected.credentialRef).not.toBe(created.credentialRef);
    expect(reconnected.scopes).toContain("harvest:referrers:create");
    expect(f.rows(atsEmployerConnections)).toHaveLength(1);
    expect(await f.store.readConnectionCredential({ companyId: 1, connectionId: created.id })).toEqual({ credentialRef: reconnected.credentialRef, credential: "gh-access-token-rotated" });

    f.clock.now += 1000;
    const badStatus = await f.store.updateConnectionStatus({ companyId: 1, connectionId: created.id, status: "needs_reauth" });
    expect(badStatus.status).toBe("needs_reauth");
    expect(await errorCode(f.store.updateConnectionStatus({ companyId: 2, connectionId: created.id, status: "active" }))).toBe("connection_not_found");
    const active = await f.store.updateConnectionStatus({ companyId: 1, connectionId: created.id, status: "active", lastVerifiedAt: new Date(f.clock.now).toISOString() });
    expect(active.status).toBe("active");

    const revoked = await f.store.revokeConnection({ companyId: 1, connectionId: created.id });
    expect(revoked).toMatchObject({ status: "revoked", credentialRef: null });
    expect(f.rows(atsEmployerConnections)[0]).toMatchObject({ status: "revoked", credentialRef: null, credentialCiphertext: null });
    expect(await errorCode(f.store.readConnectionCredential({ companyId: 1, connectionId: created.id }))).toBe("credential_unavailable");
    expect((await f.store.revokeConnection({ companyId: 1, connectionId: created.id })).status).toBe("revoked");
    expect(await errorCode(f.store.revokeConnection({ companyId: 2, connectionId: created.id }))).toBe("connection_not_found");
  });

  it("fails closed on a wrong vault key without exposing stored ciphertext", async () => {
    const f = fixture();
    const created = await withConnection(f);
    const wrongKey = createAtsCredentialVault({ key: Buffer.from("fedcba9876543210".repeat(4), "hex") });
    const wrongStore = createAtsEmployerStore(f.db as unknown as AtsEmployerStoreDb, { clock: () => new Date(f.clock.now), vault: wrongKey });
    const error = await wrongStore.readConnectionCredential({ companyId: 1, connectionId: created.id }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "credential_unavailable", status: 409 });
    expect(JSON.stringify((error as Error).message)).not.toContain("gh-access-token-secret");
    expect((error as Error).message).not.toContain("v1:");
  });

  it("allows Lever/Workable connections with no scopes but never attests them as attributed referrals", async () => {
    const f = fixture();
    const lever = await withConnection(f, { provider: "lever", workspaceId: "lever-ws", scopes: [] });
    expect(lever).toMatchObject({ provider: "lever", scopes: [], status: "active" });
    expect(await errorCode(f.store.upsertConnection(connectionInput({ provider: "lever", workspaceId: "lever-ws-2", scopes: ["harvest:jobs:list"] })))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission(submissionInput(lever.id, { requestId: 41 })))).toBe("provider_unsupported");
    const ashby = await withConnection(f, { provider: "ashby", workspaceId: "ashby-ws", scopes: ASHBY_SCOPES });
    expect(ashby.scopes).toEqual(ASHBY_SCOPES);
  });
});

describe("ATS-EMPLOYER-store submissions", () => {
  it("creates one queued submission with the two-sided consent record and deterministic idempotency", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    const input = submissionInput(connection.id);
    const created = await f.store.createSubmission(input);
    expect(created).toMatchObject({
      companyId: 1, requestId: 41, connectionId: connection.id, provider: "greenhouse", atsJobId: "gh-job-9001",
      atsCandidateId: null, atsApplicationId: null, atsReferralId: null, fieldsDigest: DIGEST,
      state: "queued", errorCode: null, attemptCount: 0, sentAt: null,
      consent: { referrerActionAt: BASE.toISOString(), seekerApprovedAt: BASE.toISOString(), approvedFields: ["full_name", "email", "resume"], fieldsDigest: DIGEST, seekerWithdrawnAt: null },
      leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: null, createdAt: BASE.toISOString(), updatedAt: BASE.toISOString(),
    });
    expect(created.idempotencyKeyHash).toBe(atsSubmissionIdempotencyKeyHash({ requestId: 41, provider: "greenhouse", connectionId: connection.id, atsJobId: "gh-job-9001" }));
    expect(created.idempotencyKeyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(atsSubmissionIdempotencyKeyHash({ requestId: 41, provider: "greenhouse", connectionId: connection.id, atsJobId: "other" })).not.toBe(created.idempotencyKeyHash);
    expect(f.rows(atsEmployerSubmissions)).toHaveLength(1);
    const replay = await f.store.createSubmission(input);
    expect(replay).toEqual(created);
    expect(f.rows(atsEmployerSubmissions)).toHaveLength(1);
    expect(await errorCode(f.store.createSubmission(submissionInput(connection.id, { atsJobId: "gh-job-other" })))).toBe("submission_exists");
    expect(await errorCode(f.store.createSubmission(submissionInput(connection.id, { fieldsDigest: "b".repeat(64), consent: consent({ fieldsDigest: "b".repeat(64) }) })))).toBe("submission_exists");
    expect(await f.store.getSubmissionByRequest({ companyId: 1, requestId: 41 })).toEqual(created);
    expect(await errorCode(f.store.getSubmissionByRequest({ companyId: 2, requestId: 41 }))).toBe("submission_not_found");
    expect(await f.store.listSubmissions({ companyId: 1 })).toEqual([created]);
    expect(await f.store.listSubmissions({ companyId: 2 })).toEqual([]);
  });

  it("rejects invalid preconditions before any write: consent, status, company, referrer and provider", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    const base = submissionInput(connection.id);
    expect(await errorCode(f.store.createSubmission({ ...base, companyId: 2 }))).toBe("connection_not_found");
    expect(await errorCode(f.store.createSubmission({ ...base, requestId: 999 }))).toBe("request_not_found");
    expect(await errorCode(f.store.createSubmission({ ...base, requestId: 43 }))).toBe("request_not_accepted");
    expect(await errorCode(f.store.createSubmission({ ...base, requestId: 42 }))).toBe("job_company_mismatch");
    expect(await errorCode(f.store.createSubmission({ ...base, requestId: 44 }))).toBe("referrer_not_matched");
    expect(await errorCode(f.store.createSubmission({ ...base, requestId: 46 }))).toBe("referrer_not_matched");
    expect(await errorCode(f.store.createSubmission({ ...base, consent: consent({ approvedFields: ["full_name"] }) }))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission({ ...base, consent: consent({ approvedFields: ["full_name", "email", "full_name"] }) }))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission({ ...base, consent: consent({ approvedFields: ["full_name", "email", "salary"] }) }))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission({ ...base, fieldsDigest: "b".repeat(64) }))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission({ ...base, consent: consent({ seekerWithdrawnAt: BASE.toISOString() }) }))).toBe("seeker_consent_missing");
    expect(await errorCode(f.store.createSubmission({ ...base, consent: consent({ seekerWithdrawnAt: "2026-12-17T00:00:00.000Z" }) }))).toBe("invalid_input");
    expect(await errorCode(f.store.createSubmission({ ...base, extra: true } as never))).toBe("invalid_input");
    await f.store.updateConnectionStatus({ companyId: 1, connectionId: connection.id, status: "needs_reauth" });
    expect(await errorCode(f.store.createSubmission(base))).toBe("connection_not_active");
    await f.store.revokeConnection({ companyId: 1, connectionId: connection.id });
    expect(await errorCode(f.store.createSubmission(base))).toBe("connection_not_active");
    const beta = await withConnection(f, { companyId: 2, connectedByUserId: 11, workspaceId: "ws-beta", companyDomain: "beta.com", consent: { connectedByEmail: "rep@beta.com", agreedAt: BASE.toISOString(), agreementVersion: "v1" } });
    expect(await errorCode(f.store.createSubmission(submissionInput(beta.id, { companyId: 2, requestId: 41 })))).toBe("job_company_mismatch");
    expect(f.rows(atsEmployerSubmissions)).toEqual([]);
  });

  it("serializes claims per connection, recovers stale leases and enforces closed finish states", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    const first = await f.store.createSubmission(submissionInput(connection.id));
    const second = await f.store.createSubmission(submissionInput(connection.id, { requestId: 45 }));
    const owner1 = "11111111-1111-4111-8111-111111111111";
    const owner2 = "22222222-2222-4222-8222-222222222222";

    const claimed = await f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner1 });
    expect(claimed).toMatchObject({ state: "sending", attemptCount: 1, leaseOwner: owner1, leaseExpiresAt: new Date(BASE.getTime() + ATS_SUBMISSION_LEASE_MS).toISOString(), updatedAt: BASE.toISOString() });
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2 }))).toBe("lease_active");
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner2 }))).toBe("connection_busy");
    expect(await errorCode(f.store.claimSubmission({ companyId: 2, submissionId: first.id, leaseOwner: owner2 }))).toBe("submission_not_found");
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: "bad owner" }))).toBe("invalid_input");
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner1, leaseMs: 0 }))).toBe("invalid_input");

    f.clock.now += ATS_SUBMISSION_LEASE_MS + 1;
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner1, state: "sent", atsApplicationId: "app-expired" }))).toBe("lease_lost");
    const recovered = await f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2 });
    expect(recovered).toMatchObject({ state: "sending", attemptCount: 2, leaseOwner: owner2 });
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner1, state: "sent", atsApplicationId: "app-1" }))).toBe("lease_lost");

    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "sent" }))).toBe("invalid_input");
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "sent", atsApplicationId: "app-1", errorCode: "job_closed" }))).toBe("invalid_input");
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "failed" }))).toBe("invalid_input");
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "failed", errorCode: "invented" as never }))).toBe("invalid_input");
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "sending" as never }))).toBe("invalid_input");
    f.clock.now += 5000;
    const sent = await f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "sent", atsApplicationId: "app-1", atsCandidateId: "cand-1" });
    expect(sent).toMatchObject({ state: "sent", errorCode: null, sentAt: new Date(f.clock.now).toISOString(), atsApplicationId: "app-1", atsCandidateId: "cand-1", leaseOwner: null, leaseExpiresAt: null });
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner2, state: "sent", atsApplicationId: "app-2" }))).toBe("lease_lost");
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: first.id, leaseOwner: owner1 }))).toBe("submission_not_claimable");

    const claimedSecond = await f.store.claimSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner1 });
    expect(claimedSecond.state).toBe("sending");
    const failed = await f.store.finishSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner1, state: "failed", errorCode: "job_closed" });
    expect(failed).toMatchObject({ state: "failed", errorCode: "job_closed", sentAt: null, leaseOwner: null, leaseExpiresAt: null });
    expect(await errorCode(f.store.finishSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner1, state: "reconcile_pending", errorCode: "provider_unavailable" }))).toBe("lease_lost");
  });

  it("keeps reconcile_pending, needs_reauth and duplicate_application receipts closed and retryable", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    const input = submissionInput(connection.id);
    const created = await f.store.createSubmission(input);
    const owner = "33333333-3333-4333-8333-333333333333";
    await f.store.claimSubmission({ companyId: 1, submissionId: created.id, leaseOwner: owner });
    f.clock.now += 3000;
    const reconcile = await f.store.finishSubmission({ companyId: 1, submissionId: created.id, leaseOwner: owner, state: "reconcile_pending", errorCode: "provider_unavailable", nextAttemptAt: new Date(f.clock.now + 60_000).toISOString() });
    expect(reconcile).toMatchObject({ state: "reconcile_pending", errorCode: "provider_unavailable", nextAttemptAt: new Date(f.clock.now + 60_000).toISOString(), leaseOwner: null });
    const retry = await f.store.claimSubmission({ companyId: 1, submissionId: created.id, leaseOwner: owner });
    expect(retry).toMatchObject({ state: "sending", attemptCount: 2 });
    f.clock.now += 3000;
    const duplicate = await f.store.finishSubmission({ companyId: 1, submissionId: created.id, leaseOwner: owner, state: "failed", errorCode: "duplicate_application" });
    expect(duplicate).toMatchObject({ state: "failed", errorCode: "duplicate_application" });
    const third = await f.store.createSubmission(submissionInput(connection.id, { requestId: 45 }));
    await f.store.claimSubmission({ companyId: 1, submissionId: third.id, leaseOwner: owner });
    const reauth = await f.store.finishSubmission({ companyId: 1, submissionId: third.id, leaseOwner: owner, state: "needs_reauth", errorCode: "auth_expired" });
    expect(reauth).toMatchObject({ state: "needs_reauth", errorCode: "auth_expired" });
  });

  it("records seeker consent withdrawal idempotently, blocks a queued claim and refuses after sending", async () => {
    const f = fixture();
    const connection = await withConnection(f);
    const created = await f.store.createSubmission(submissionInput(connection.id));
    f.clock.now += 1000;
    const withdrawn = await f.store.withdrawSubmissionConsent({ requestId: 41 });
    expect(withdrawn.consent.seekerWithdrawnAt).toBe(new Date(f.clock.now).toISOString());
    expect(await f.store.withdrawSubmissionConsent({ requestId: 41 })).toEqual(withdrawn);
    const owner = "44444444-4444-4444-8444-444444444444";
    expect(await errorCode(f.store.claimSubmission({ companyId: 1, submissionId: created.id, leaseOwner: owner }))).toBe("seeker_consent_missing");
    expect(await errorCode(f.store.withdrawSubmissionConsent({ requestId: 999 }))).toBe("submission_not_found");

    const second = await f.store.createSubmission(submissionInput(connection.id, { requestId: 45 }));
    await f.store.claimSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner });
    await f.store.finishSubmission({ companyId: 1, submissionId: second.id, leaseOwner: owner, state: "sent", atsReferralId: "ref-1" });
    expect(await errorCode(f.store.withdrawSubmissionConsent({ requestId: 45 }))).toBe("already_sent");
  });

  it("sanitizes unexpected database failures and never exposes credentials", async () => {
    const f = fixture();
    f.failReads(atsEmployerConnections);
    const error = await f.store.listConnections({ companyId: 1 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AtsEmployerStoreError);
    expect(error).toMatchObject({ code: "temporarily_unavailable", status: 503 });
    expect((error as Error).message).toBe("temporarily_unavailable");
  });
});
