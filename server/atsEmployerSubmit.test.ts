// ATS-EMPLOYER-submit (D-179, D-553 (3b); packet §3–§7, §11): orchestration-service proof.
// Runs the real service and the real ATS store against the in-memory drizzle testkit with fake
// provider adapters: employer representative company derivation, connection consent/scopes,
// seeker exact-field consent and withdrawal, referrer truth labels, idempotent send, closed
// failure mapping, reconcile read-back, blocks/own-employer/cross-user/cross-company denial.
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  atsEmployerConnections, atsEmployerSubmissions, companies, companyDomains, employerAccounts, jobs, profiles,
  referralAttachments, referralRequests, userBlocks, users,
} from "../drizzle/schema";
import { atsEmployerConnectionSchema, ATS_EMPLOYER_CAPABILITIES } from "../shared/atsEmployerSubmit";
import type { AshbyClient } from "./atsAshby";
import { createAtsCredentialVault } from "./atsCredentialVault";
import { createAtsEmployerStore, type AtsEmployerStoreDb } from "./atsEmployerStore";
import {
  approvedAtsFields, atsFieldsDigest, AtsSubmitError, contractConnectionView, createAtsEmployerSubmitService,
  extractAtsJobFromUrl, type AtsActor, type AtsProviderFailure, type AtsProviderOps, type AtsProviderResult,
} from "./atsEmployerSubmit";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";

const BASE = new Date("2026-12-18T10:00:00.000Z");
const VERIFIED_AT = new Date("2026-11-01T00:00:00.000Z");
const KEY = Buffer.from("0123456789abcdef".repeat(4), "hex");
const LEASE_OWNER = "11111111-1111-4111-8111-111111111111";
const GH_SCOPES = [...ATS_EMPLOYER_CAPABILITIES.greenhouse.requiredScopes];
const ASHBY_SCOPES = [...ATS_EMPLOYER_CAPABILITIES.ashby.requiredScopes];
const ASHBY_FORM_ID = "5c5d9b9e-5b3a-4f5b-9b7c-7e9c8a2d3e4f";
const ASHBY_REF_USER = "b8c7d6e5-f4a3-4b2c-8d1e-6f5a4b3c2d1e";
const ASHBY_APP_ID = "c04a8ce2-1e0f-4c6d-9b8b-1a2b3c4d5e6f";
const ASHBY_CAND_ID = "d15b9df3-2f10-4d7e-ac9c-2b3c4d5e6f70";
const ASHBY_JOB_ID = "9b2f6f8a-6f4f-4c1e-9c3a-2b8d1e4f5a60";
const ASHBY_REFERRAL_ID = "e26c0ae4-3a21-4e8f-bdad-3c4d5e6f7081";
const GH_CREDENTIAL = JSON.stringify({ clientId: "gh-client", clientSecret: "gh-secret" });

const REP_ACME: AtsActor = { userId: 10, role: "user" };
const REP_BETA: AtsActor = { userId: 11, role: "user" };
const PERSONAL_ONLY: AtsActor = { userId: 12, role: "user" };
const ADMIN: AtsActor = { userId: 13, role: "admin" };
const SEEKER: AtsActor = { userId: 20, role: "user" };
const SEEKER_OWN_EMPLOYER: AtsActor = { userId: 21, role: "user" };
const REFERRER: AtsActor = { userId: 30, role: "user" };
const REFERRER_BETA: AtsActor = { userId: 31, role: "user" };
const OTHER_REFERRER: AtsActor = { userId: 33, role: "user" };

const user = (id: number, email: string, name: string, extra: Row = {}): Row =>
  ({ id, openId: `workemail_${email}`, email, name, role: "user", suspended: false, canonicalPersonId: null, ...extra });
const profile = (id: number, userId: number, accountType: string, workEmailDomain: string | null, verified: Date | null, extra: Row = {}): Row =>
  ({ id, userId, accountType, workEmailDomain, workEmailVerifiedAt: verified, workEmailBouncedAt: null, ...extra });
const request = (id: number, jobId: number, seekerId: number, referrerId: number | null, status: string, extra: Row = {}): Row =>
  ({ id, jobId, jobSeekerId: seekerId, referrerId, status, personalPitch: "I led the checkout redesign.", contactEmail: null, contactPhone: null, ...extra });

type Tables = { users?: Row[]; profiles?: Row[]; employerAccounts?: Row[]; jobs?: Row[]; requests?: Row[]; attachments?: Row[]; blocks?: Row[] };
const employerAccount = (id: number, userId: number, companyName: string, billingEmail: string, approvalStatus: string): Row =>
  ({ id, userId, companyName, billingEmail, credits: 0, budgetMonthlyUsdCents: 0, creditDebt: 0, approvalStatus, approvedAt: approvalStatus === "approved" ? BASE : null, approvedByUserId: approvalStatus === "approved" ? 13 : null, submittedAt: BASE, decidedAt: approvalStatus === "approved" ? BASE : null, decisionNote: null, evidenceVersion: "employer-application-v1", applicationVersion: 1, createdAt: BASE, updatedAt: BASE });

function seedTables(over: Tables = {}): Seed {
  return [
    [companies, [
      { id: 1, name: "Acme", slug: "acme", initials: "AC", industry: "Tech", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 0 },
      { id: 2, name: "Beta", slug: "beta", initials: "BE", industry: "Tech", location: "Remote", functions: "[]", blurb: "", status: "listed", sortOrder: 1 },
    ]],
    [companyDomains, [
      { id: 1, companyId: 1, domain: "acme.com", isPrimary: true },
      { id: 2, companyId: 2, domain: "beta.com", isPrimary: true },
    ]],
    [users, over.users ?? [
      user(10, "rep@acme.com", "Acme Recruiter"),
      user(11, "rep@beta.com", "Beta Recruiter"),
      user(12, "personal@example.test", "Personal Only", { openId: "personal_12" }),
      user(13, "admin@acme.com", "Acme Admin", { role: "admin" }),
      user(20, "jane@example.test", "Jane Sparrow", { openId: "seeker_20" }),
      user(21, "own@acme.com", "Owen Own", { openId: "seeker_21" }),
      user(30, "ref@acme.com", "Ravi Referrer"),
      user(31, "ref@beta.com", "Bea Referrer"),
      user(32, "stale@acme.com", "Stale Referrer"),
      user(33, "ref2@acme.com", "Rita Referrer"),
    ]],
    [profiles, over.profiles ?? [
      profile(10, 10, "employer", "acme.com", VERIFIED_AT),
      profile(11, 11, "employer", "beta.com", VERIFIED_AT),
      profile(12, 12, "job_seeker", null, null),
      profile(13, 13, "job_seeker", "acme.com", VERIFIED_AT),
      profile(20, 20, "job_seeker", null, null),
      profile(21, 21, "job_seeker", "acme.com", VERIFIED_AT),
      profile(30, 30, "referrer", "acme.com", VERIFIED_AT),
      profile(31, 31, "referrer", "beta.com", VERIFIED_AT),
      profile(32, 32, "referrer", "acme.com", null),
      profile(33, 33, "referrer", "acme.com", VERIFIED_AT),
    ]],
    [employerAccounts, over.employerAccounts ?? [employerAccount(1, 10, "Acme", "rep@acme.com", "approved"), employerAccount(2, 11, "Beta", "rep@beta.com", "approved")]],
    [jobs, over.jobs ?? [
      { id: 101, company: "acme.com", title: "Senior Product Designer", targetRoleUrl: "https://boards.greenhouse.io/acme/jobs/9001" },
      { id: 102, company: "beta.com", title: "Designer", targetRoleUrl: "https://boards.greenhouse.io/beta/jobs/9002" },
      { id: 103, company: "acme.com", title: "Product Designer", targetRoleUrl: `https://jobs.ashbyhq.com/acme/${ASHBY_JOB_ID}` },
      { id: 104, company: "acme.com", title: "Ops", targetRoleUrl: "https://example.com/jobs/1" },
      { id: 105, company: "acme.com", title: "Other Board", targetRoleUrl: "https://boards.greenhouse.io/other/jobs/9001" },
    ]],
    [referralRequests, over.requests ?? [
      request(41, 101, 20, 30, "approved"),
      request(42, 102, 20, 30, "approved"),
      request(43, 101, 20, 30, "pending"),
      request(44, 101, 20, 31, "approved"),
      request(45, 101, 20, 30, "approved", { contactEmail: "jane.contact@example.test", contactPhone: "+1 555 0100" }),
      request(46, 103, 20, 30, "approved", { personalPitch: "Designed onboarding funnels." }),
      request(47, 101, 20, 30, "approved"),
      request(48, 101, 20, 30, "approved"),
      request(50, 101, 21, 30, "approved"),
      request(51, 104, 20, 30, "approved"),
      request(52, 105, 20, 30, "approved"),
    ]],
    [referralAttachments, over.attachments ?? [
      { id: 1, referralRequestId: 41, ownerId: 20, fileName: "jane-sparrow-resume.pdf", fileKey: "files/1", mimeType: "application/pdf", fileSize: 1024 },
    ]],
    [userBlocks, over.blocks ?? []],
  ];
}

type ProviderOverrides = Partial<{
  greenhouseToken: AtsProviderOps["greenhouseToken"];
  greenhouseReferrer: AtsProviderOps["greenhouseReferrer"];
  greenhouseJob: AtsProviderOps["greenhouseJob"];
  greenhouseSourceId: AtsProviderOps["greenhouseSourceId"];
  greenhouseSubmit: AtsProviderOps["greenhouseSubmit"];
  greenhouseReconcile: AtsProviderOps["greenhouseReconcile"];
  ashbyClient: AtsProviderOps["ashbyClient"];
  ashby: Partial<AshbyClient>;
}>;

function fakeProvider(over: ProviderOverrides = {}) {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const record = <T extends unknown[], R>(op: string, run: (...args: T) => Promise<R>) =>
    async (...args: T): Promise<R> => { calls.push({ op, args }); return run(...args); };
  const ok = <T>(value: T): AtsProviderResult<T> => ({ ok: true, value });
  const ashbyImpl: AshbyClient = {
    async getReferralForm() {
      return ok({
        formId: ASHBY_FORM_ID, title: "Default Referral Form", isArchived: false, isDefaultForm: true,
        fields: [
          { path: "_systemfield_name", title: "Name", type: "String", required: true },
          { path: "_systemfield_email", title: "Email", type: "Email", required: true },
          { path: "_systemfield.job", title: "Job", type: "Job", required: true },
          { path: "why_refer", title: "Why refer this person?", type: "LongText", required: false },
        ],
      });
    },
    async findUserIdByEmail() { return ok({ userId: ASHBY_REF_USER }); },
    async createReferral(input) {
      return ok({ applicationId: ASHBY_APP_ID, candidateId: ASHBY_CAND_ID, jobId: input.jobId, creditedToUserId: input.creditedToUserId, createdAt: BASE.toISOString() });
    },
    async reconcileReferral() { return ok(null); },
  };
  const ashby: AshbyClient = {
    getReferralForm: record("ashby.form", () => (over.ashby?.getReferralForm ?? ashbyImpl.getReferralForm)()),
    findUserIdByEmail: record("ashby.user", (email: string) => (over.ashby?.findUserIdByEmail ?? ashbyImpl.findUserIdByEmail)(email)),
    createReferral: record("ashby.create", (input: Parameters<AshbyClient["createReferral"]>[0]) => (over.ashby?.createReferral ?? ashbyImpl.createReferral)(input)),
    reconcileReferral: record("ashby.reconcile", (input: Parameters<AshbyClient["reconcileReferral"]>[0]) => (over.ashby?.reconcileReferral ?? ashbyImpl.reconcileReferral)(input)),
  };
  const ops: AtsProviderOps = {
    greenhouseToken: record("token", over.greenhouseToken ?? (async () => ok({ accessToken: "gh-token" }))),
    greenhouseReferrer: record("referrer", over.greenhouseReferrer ?? (async () => ok({ referrerId: 77 }))),
    greenhouseJob: record("job", over.greenhouseJob ?? (async (_token: string, jobId: number) => ok({ jobId }))),
    greenhouseSourceId: record("source", over.greenhouseSourceId ?? (async () => ok({ sourceId: 5 }))),
    greenhouseSubmit: record("submit", over.greenhouseSubmit ?? (async () => ok({ candidateId: 501, applicationId: 901 }))),
    greenhouseReconcile: record("reconcile", over.greenhouseReconcile ?? (async () => ok(null))),
    ashbyClient(apiKey) { calls.push({ op: "ashby.client", args: [apiKey] }); return ashby; },
  };
  return { ops, calls };
}

function fixture(over: Tables = {}, providerOver: ProviderOverrides = {}) {
  const f = createInMemoryDrizzle(seedTables(over));
  let nowMs = BASE.getTime();
  const vault = createAtsCredentialVault({ key: KEY });
  const store = createAtsEmployerStore(f.db as unknown as AtsEmployerStoreDb, { clock: () => new Date(nowMs), vault });
  const provider = fakeProvider(providerOver);
  const service = createAtsEmployerSubmitService({
    database: async () => f.db as unknown as AtsEmployerStoreDb,
    store, provider: provider.ops, now: () => new Date(nowMs), newLeaseOwner: () => LEASE_OWNER,
  });
  return {
    ...f, store, service, provider, vault, now: () => new Date(nowMs),
    advance(ms: number) { nowMs += ms; },
  };
}

async function errorOf(run: Promise<unknown>): Promise<{ code: string; status: number }> {
  try { await run; } catch (error) {
    expect(error).toBeInstanceOf(AtsSubmitError);
    return { code: (error as AtsSubmitError).code, status: (error as AtsSubmitError).status };
  }
  throw new Error("expected AtsSubmitError");
}

const connectGreenhouse = (f: ReturnType<typeof fixture>, actor: AtsActor = REP_ACME, workspaceId = "acme") =>
  f.service.connect(actor, { provider: "greenhouse", workspaceId, scopes: GH_SCOPES, agreementVersion: "employer-ats-v1", credential: GH_CREDENTIAL });
const connectAshby = (f: ReturnType<typeof fixture>) =>
  f.service.connect(REP_ACME, { provider: "ashby", workspaceId: "acme", scopes: ASHBY_SCOPES, agreementVersion: "employer-ats-v1", credential: "ashby-api-key" });
const approve = (f: ReturnType<typeof fixture>, requestId: number, fields: string[] = ["full_name", "email", "resume"]) =>
  f.service.approveSeekerConsent(SEEKER, requestId, { approvedFields: fields });

describe("ATS employer connections", () => {
  it("derives the company from the representative's verified work email and never from the client", async () => {
    const f = fixture();
    const connected = await connectGreenhouse(f);
    expect(connected).toMatchObject({
      companyId: 1, provider: "greenhouse", workspaceId: "acme", companyDomain: "acme.com",
      status: "active", capability: "attributed_referral", missingScopes: [],
      consent: { connectedByEmail: "rep@acme.com", agreementVersion: "employer-ats-v1" },
    });
    expect(connected).not.toHaveProperty("credentialRef");
    expect(JSON.stringify(connected)).not.toContain("gh-secret");
    expect(atsEmployerConnectionSchema.safeParse(contractConnectionView((await f.store.getConnection({ companyId: 1, connectionId: connected.id })))).success).toBe(true);
    const stored = f.rows(atsEmployerConnections)[0];
    expect(stored?.companyId).toBe(1);
    expect(stored?.connectedByEmail).toBe("rep@acme.com");
    expect(String(stored?.credentialCiphertext)).not.toContain("gh-secret");

    const list = await f.service.listConnections(REP_ACME);
    expect(list.map(item => item.id)).toEqual([connected.id]);
    expect(JSON.stringify(list)).not.toContain("credentialCiphertext");

    const beta = await connectGreenhouse(f, REP_BETA, "beta");
    expect(beta.companyDomain).toBe("beta.com");
    expect((await f.service.listConnections(REP_BETA)).map(item => item.id)).toEqual([beta.id]);
    // A Beta representative cannot see or revoke Acme's connection through a forged id.
    expect((await errorOf(f.service.disconnect(REP_BETA, connected.id))).code).toBe("connection_not_found");
    expect((await f.service.listConnections(REP_BETA)).map(item => item.id)).not.toContain(connected.id);
  });

  it("refuses personal-email, unverified-email and non-employer actors and accepts a verified admin", async () => {
    const f = fixture();
    expect((await errorOf(f.service.listConnections(PERSONAL_ONLY))).code).toBe("forbidden");
    const connected = await connectGreenhouse(f, ADMIN);
    expect(connected.companyId).toBe(1);
    expect(connected.consent.connectedByEmail).toBe("admin@acme.com");
    const unverified = fixture({ profiles: [
      profile(10, 10, "employer", null, null),
    ] });
    expect((await errorOf(unverified.service.listConnections(REP_ACME))).code).toBe("forbidden");
  });

  it("admits an approved employer whose profile account type still reads referrer", async () => {
    // A verified employee who opened an employer account keeps profiles.accountType "referrer";
    // the admin's approval on /admin/approvals is what opens employer capability.
    const f = fixture({ profiles: [
      profile(10, 10, "referrer", "acme.com", VERIFIED_AT),
      profile(11, 11, "employer", "beta.com", VERIFIED_AT),
    ] });
    const connected = await connectGreenhouse(f);
    expect(connected).toMatchObject({ companyId: 1, companyDomain: "acme.com", status: "active" });
  });

  it("refuses a representative whose employer application is still pending review", async () => {
    const f = fixture({ employerAccounts: [
      employerAccount(1, 10, "Acme", "rep@acme.com", "pending"),
      employerAccount(2, 11, "Beta", "rep@beta.com", "approved"),
    ] });
    expect((await errorOf(f.service.listConnections(REP_ACME))).code).toBe("forbidden");
    expect((await errorOf(connectGreenhouse(f))).code).toBe("forbidden");
    expect((await connectGreenhouse(f, REP_BETA, "beta")).companyDomain).toBe("beta.com");
  });

  it("refuses foreign, duplicate or missing scopes and validates the body strictly", async () => {
    const f = fixture();
    expect((await errorOf(f.service.connect(REP_ACME, {
      provider: "greenhouse", workspaceId: "acme", scopes: GH_SCOPES.filter(scope => scope !== "harvest:sources:list"),
      agreementVersion: "v1", credential: GH_CREDENTIAL,
    }))).code).toBe("scope_missing");
    expect((await errorOf(f.service.connect(REP_ACME, {
      provider: "greenhouse", workspaceId: "acme", scopes: [...GH_SCOPES, "harvest:candidates:list"],
      agreementVersion: "v1", credential: GH_CREDENTIAL,
    }))).code).toBe("invalid_input");
    expect((await errorOf(f.service.connect(REP_ACME, {
      provider: "greenhouse", workspaceId: "acme", scopes: [...GH_SCOPES, ...GH_SCOPES],
      agreementVersion: "v1", credential: GH_CREDENTIAL,
    }))).code).toBe("invalid_input");
    expect((await errorOf(f.service.connect(REP_ACME, {
      provider: "greenhouse", workspaceId: "acme", scopes: GH_SCOPES, agreementVersion: "v1", credential: GH_CREDENTIAL, companyId: 2,
    }))).code).toBe("invalid_input");
    expect(f.rows(atsEmployerConnections)).toHaveLength(0);
    // Lever/Workable store a source-tag-only connection but can never be a referral target.
    const lever = await f.service.connect(REP_ACME, { provider: "lever", workspaceId: "acme", scopes: [], agreementVersion: "v1", credential: "lever-key" });
    expect(lever.capability).toBe("source_tag_only");
  });

  it("disconnects idempotently: revokes immediately, clears the stored credential and refuses re-use", async () => {
    const f = fixture();
    const connected = await connectGreenhouse(f);
    const revoked = await f.service.disconnect(REP_ACME, connected.id);
    expect(revoked.status).toBe("revoked");
    const stored = f.rows(atsEmployerConnections)[0];
    expect(stored?.credentialRef).toBeNull();
    expect(stored?.credentialCiphertext).toBeNull();
    const again = await f.service.disconnect(REP_ACME, connected.id);
    expect(again.status).toBe("revoked");
    // A revoked connection can no longer receive a submission.
    expect((await errorOf(approve(f, 41))).code).toBe("connection_not_active");
    expect((await errorOf(f.service.disconnect(REP_ACME, 999))).code).toBe("connection_not_found");
  });
});

describe("ATS job link parsing", () => {
  it("reads the job id only from the connected workspace and never guesses", () => {
    expect(extractAtsJobFromUrl("https://boards.greenhouse.io/acme/jobs/9001", "greenhouse", "acme")).toEqual({ provider: "greenhouse", jobId: 9001, boardToken: "acme" });
    expect(extractAtsJobFromUrl(`https://jobs.ashbyhq.com/acme/${ASHBY_JOB_ID}`, "ashby", "acme")).toMatchObject({ provider: "ashby", jobId: ASHBY_JOB_ID });
    expect(() => extractAtsJobFromUrl("https://boards.greenhouse.io/other/jobs/9001", "greenhouse", "acme")).toThrow(AtsSubmitError);
    expect(() => extractAtsJobFromUrl("https://example.com/jobs/1", "greenhouse", "acme")).toThrow(AtsSubmitError);
    expect(() => extractAtsJobFromUrl(null, "greenhouse", "acme")).toThrow(AtsSubmitError);
    expect(() => extractAtsJobFromUrl("https://boards.greenhouse.io/acme/jobs/abc", "greenhouse", "acme")).toThrow(AtsSubmitError);
    expect(() => extractAtsJobFromUrl("https://boards.greenhouse.io/acme/jobs/9001", "lever", "acme")).toThrow(AtsSubmitError);
  });

  it("digests only the approved exact fields in a fixed canonical order", () => {
    const fields = { fullName: "Jane Sparrow", email: "jane@example.test", phone: "+1 555", resumeFileName: "cv.pdf", note: "hi" };
    const minimal = approvedAtsFields(fields, ["full_name", "email"]);
    expect(minimal).toEqual({ fullName: "Jane Sparrow", email: "jane@example.test", phone: null, resumeFileName: null, note: null });
    expect(atsFieldsDigest(41, minimal)).toMatch(/^[a-f0-9]{64}$/);
    expect(atsFieldsDigest(41, minimal)).toBe(atsFieldsDigest(41, { ...minimal }));
    expect(atsFieldsDigest(41, minimal)).not.toBe(atsFieldsDigest(41, fields));
    expect(atsFieldsDigest(41, minimal)).not.toBe(atsFieldsDigest(42, minimal));
  });
});

describe("ATS seeker consent over the exact fields", () => {
  it("reports not connected, then awaiting consent with the available fields", async () => {
    const f = fixture();
    expect((await f.service.getSeekerConsent(SEEKER, 41)).state).toBe("not_connected");
    await connectGreenhouse(f);
    const view = await f.service.getSeekerConsent(SEEKER, 41);
    expect(view).toMatchObject({ state: "awaiting_seeker_consent", companyName: "Acme", provider: "greenhouse", approvedFields: [] });
    expect(view.fields.map(field => [field.key, field.available])).toEqual([
      ["full_name", true], ["email", true], ["phone", false], ["resume", true], ["note", true],
    ]);
  });

  it("records the seeker's exact-field approval once, replays idempotently and refuses a different field set", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    const approved = await approve(f, 41, ["full_name", "email", "resume"]);
    expect(approved.state).toBe("consented");
    expect(approved.approvedFields).toEqual(["full_name", "email", "resume"]);
    expect(approved.seekerApprovedAt).toBe(BASE.toISOString());
    const rows = f.rows(atsEmployerSubmissions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "queued", referralRequestId: 41, provider: "greenhouse", atsJobId: "9001", errorCode: null });
    const expected = atsFieldsDigest(41, { fullName: "Jane Sparrow", email: "jane@example.test", phone: null, resumeFileName: "jane-sparrow-resume.pdf", note: null });
    expect(rows[0]?.fieldsDigest).toBe(expected);
    const replay = await approve(f, 41, ["full_name", "email", "resume"]);
    expect(replay.seekerApprovedAt).toBe(approved.seekerApprovedAt);
    expect(f.rows(atsEmployerSubmissions)).toHaveLength(1);
    expect((await errorOf(approve(f, 41, ["full_name", "email"]))).code).toBe("consent_conflict");
    // A field the seeker does not have (no phone on request 41) cannot be approved.
    expect((await errorOf(approve(f, 45, ["full_name", "email", "resume", "resume"]))).code).toBe("invalid_input");
    expect((await errorOf(approve(f, 41, ["email"]))).code).toBe("invalid_input");
    expect((await errorOf(approve(f, 41, ["full_name", "email", "phone"]))).code).toBe("validation_failed");
  });

  it("binds phone and note only when they exist and are approved", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    const approved = await approve(f, 45, ["full_name", "email", "phone", "note"]);
    expect(approved.state).toBe("consented");
    expect(approved.approvedFields).toEqual(["full_name", "email", "phone", "note"]);
    const digest = atsFieldsDigest(45, {
      fullName: "Jane Sparrow", email: "jane.contact@example.test", phone: "+1 555 0100", resumeFileName: null, note: "I led the checkout redesign.",
    });
    expect(f.rows(atsEmployerSubmissions)[0]?.fieldsDigest).toBe(digest);
  });

  it("lets only the request's own seeker read, approve or withdraw consent", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    expect((await errorOf(f.service.getSeekerConsent(REFERRER, 41))).code).toBe("not_found");
    expect((await errorOf(f.service.approveSeekerConsent(OTHER_REFERRER, 41, { approvedFields: ["full_name", "email"] }))).code).toBe("not_found");
    expect((await errorOf(f.service.approveSeekerConsent(SEEKER, 50, { approvedFields: ["full_name", "email"] }))).code).toBe("not_found");
    expect((await errorOf(f.service.withdrawSeekerConsent(OTHER_REFERRER, 41))).code).toBe("not_found");
    expect(f.rows(atsEmployerSubmissions)).toHaveLength(0);
  });

  it("refuses consent before acceptance, across a block, for an own-employer request and for an unsupported provider", async () => {
    const f = fixture({ blocks: [{ id: 1, blockerUserId: 30, blockedUserId: 20 }] });
    await connectGreenhouse(f);
    expect((await errorOf(approve(f, 43))).code).toBe("request_not_accepted");
    expect((await errorOf(approve(f, 47))).code).toBe("not_found");
    expect((await errorOf(f.service.approveSeekerConsent(SEEKER_OWN_EMPLOYER, 50, { approvedFields: ["full_name", "email"] }))).code).toBe("forbidden");
    const clean = fixture();
    await connectGreenhouse(clean);
    expect((await errorOf(approve(clean, 51))).code).toBe("job_not_found");
    expect((await errorOf(approve(clean, 52))).code).toBe("job_company_mismatch");
    const lever = fixture();
    await lever.service.connect(REP_ACME, { provider: "lever", workspaceId: "acme", scopes: [], agreementVersion: "v1", credential: "lever-key" });
    expect((await errorOf(approve(lever, 41))).code).toBe("provider_unsupported");
  });

  it("withdraws consent idempotently, blocks the queued send and refuses withdrawal after sending", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    await approve(f, 48, ["full_name", "email"]);
    const withdrawn = await f.service.withdrawSeekerConsent(SEEKER, 48);
    expect(withdrawn.state).toBe("withdrawn");
    expect(withdrawn.seekerWithdrawnAt).toBe(BASE.toISOString());
    const again = await f.service.withdrawSeekerConsent(SEEKER, 48);
    expect(again.seekerWithdrawnAt).toBe(withdrawn.seekerWithdrawnAt);
    expect((await errorOf(f.service.sendReferral(REFERRER, 48))).code).toBe("seeker_consent_missing");
    expect(f.provider.calls.some(call => call.op === "submit")).toBe(false);
    // After a successful send, consent can no longer be withdrawn.
    await approve(f, 41);
    await f.service.sendReferral(REFERRER, 41);
    expect((await errorOf(f.service.withdrawSeekerConsent(SEEKER, 41))).code).toBe("already_sent");
  });
});

describe("ATS referrer truth label and idempotent send", () => {
  it("walks not_connected → awaiting_seeker_consent → ready_to_send with the exact preview → sent_to_ats", async () => {
    const f = fixture();
    expect((await f.service.getReferrerSubmitState(REFERRER, 41)).label).toEqual({ state: "not_connected", companyName: "Acme" });
    await connectGreenhouse(f);
    const awaiting = await f.service.getReferrerSubmitState(REFERRER, 41);
    expect(awaiting.label).toEqual({ state: "awaiting_seeker_consent", companyName: "Acme", provider: "greenhouse" });
    expect(awaiting.copy.seeker).toContain("Your referrer can send your application into Acme's Greenhouse as their referral.");
    expect(awaiting.preview).toBeNull();

    await approve(f, 41, ["full_name", "email", "resume"]);
    const ready = await f.service.getReferrerSubmitState(REFERRER, 41);
    expect(ready.label).toEqual({ state: "ready_to_send", companyName: "Acme", provider: "greenhouse", seekerFirstName: "Jane" });
    expect(ready.copy.referrer).toBe("Send Jane to Acme's Greenhouse as your referral");
    expect(ready.preview).toEqual({
      fullName: "Jane Sparrow", email: "jane@example.test", phone: null, resumeFileName: "jane-sparrow-resume.pdf", note: "I led the checkout redesign.",
    });

    const receipt = await f.service.sendReferral(REFERRER, 41);
    expect(receipt).toEqual({ state: "sent", errorCode: null, sentAt: BASE.toISOString(), provider: "greenhouse", providerReference: "901" });
    expect(f.provider.calls.map(call => call.op)).toEqual(["token", "job", "referrer", "source", "submit"]);
    expect(f.provider.calls.find(call => call.op === "referrer")?.args[1]).toBe("ref@acme.com");
    expect(f.provider.calls.find(call => call.op === "submit")?.args[1]).toMatchObject({
      jobId: 9001, referrerId: 77, sourceId: 5, candidateId: null,
      candidate: { firstName: "Jane", lastName: "Sparrow", email: "jane@example.test", phone: null },
    });
    const row = f.rows(atsEmployerSubmissions)[0];
    expect(row).toMatchObject({
      state: "sent", errorCode: null, atsCandidateId: "501", atsApplicationId: "901", atsReferralId: null,
      leaseOwner: null, attemptCount: 1, sentAt: BASE,
    });
    const sentState = await f.service.getReferrerSubmitState(REFERRER, 41);
    expect(sentState.label).toEqual({
      state: "sent_to_ats", companyName: "Acme", provider: "greenhouse", sentAt: BASE.toISOString(), providerReference: "901",
    });
    expect(sentState.copy.referrer).toBe("Sent to Acme's Greenhouse as your referral (reference 901)");
    expect(sentState.copy.seeker).toBe("Your referrer sent your application to Acme's Greenhouse as their referral");

    // Second press: same receipt, zero provider calls, no duplicate.
    const replay = await f.service.sendReferral(REFERRER, 41);
    expect(replay).toEqual(receipt);
    expect(f.provider.calls.filter(call => call.op === "submit")).toHaveLength(1);
  });

  it("never sends a field the seeker did not approve and carries the approved phone", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    await approve(f, 45, ["full_name", "email", "phone", "note"]);
    await f.service.sendReferral(REFERRER, 45);
    expect(f.provider.calls.find(call => call.op === "submit")?.args[1]).toMatchObject({
      candidate: { firstName: "Jane", lastName: "Sparrow", email: "jane.contact@example.test", phone: "+1 555 0100" },
    });
  });

  it("refuses unsupported providers and unmatched referrers with truthful labels", async () => {
    const lever = fixture();
    await lever.service.connect(REP_ACME, { provider: "lever", workspaceId: "acme", scopes: [], agreementVersion: "v1", credential: "lever-key" });
    expect((await lever.service.getReferrerSubmitState(REFERRER, 41)).label).toEqual({ state: "unsupported_provider", companyName: "Acme", provider: "lever" });
    expect((await errorOf(lever.service.sendReferral(REFERRER, 41))).code).toBe("provider_unsupported");

    const f = fixture();
    await connectGreenhouse(f);
    expect((await f.service.getReferrerSubmitState(REFERRER_BETA, 44)).label).toEqual({ state: "referrer_not_matched", companyName: "Acme", provider: "greenhouse" });
    expect((await errorOf(f.service.sendReferral(REFERRER_BETA, 44))).code).toBe("referrer_not_matched");
    // A referrer without a verified work email at the job's company is not matched either.
    const stale = fixture({ requests: [
      request(60, 101, 20, 32, "approved"),
      request(61, 102, 20, 30, "approved"),
    ] });
    await connectGreenhouse(stale);
    expect((await stale.service.getReferrerSubmitState({ userId: 32, role: "user" }, 60)).label.state).toBe("referrer_not_matched");
    expect((await stale.service.getReferrerSubmitState(REFERRER, 61)).label.state).toBe("not_connected");
  });

  it("refuses send outside the referrer role, for an unaccepted request, without consent, or with changed fields", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    expect((await errorOf(f.service.sendReferral(SEEKER, 41))).code).toBe("not_found");
    expect((await errorOf(f.service.sendReferral(OTHER_REFERRER, 41))).code).toBe("not_found");
    expect((await errorOf(f.service.sendReferral(REFERRER, 43))).code).toBe("request_not_accepted");
    expect((await errorOf(f.service.sendReferral(REFERRER, 41))).code).toBe("seeker_consent_missing");
    await approve(f, 41);
    // The seeker's name changes after approval: the consent no longer matches the exact fields, so no provider call.
    await f.db.update(users).set({ name: "Jane Renamed" }).where(eq(users.id, 20));
    expect((await errorOf(f.service.sendReferral(REFERRER, 41))).code).toBe("seeker_consent_missing");
    expect(f.provider.calls.some(call => call.op === "submit")).toBe(false);
  });

  it("refuses a job link outside the connected workspace and refuses a blocked pair", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    expect((await errorOf(approve(f, 52))).code).toBe("job_company_mismatch");
    const blocked = fixture({ blocks: [{ id: 1, blockerUserId: 20, blockedUserId: 30 }] });
    await connectGreenhouse(blocked);
    await approve(blocked, 47).catch(() => undefined);
    expect((await errorOf(blocked.service.getReferrerSubmitState(REFERRER, 47))).code).toBe("not_found");
    expect((await errorOf(blocked.service.sendReferral(REFERRER, 47))).code).toBe("not_found");
  });

  it("keeps a live lease in flight and never calls the provider twice", async () => {
    const f = fixture();
    await connectGreenhouse(f);
    await approve(f, 41);
    const row = f.rows(atsEmployerSubmissions)[0]!;
    await f.store.claimSubmission({ companyId: 1, submissionId: Number(row.id), leaseOwner: LEASE_OWNER });
    const view = await f.service.sendReferral(REFERRER, 41);
    expect(view.state).toBe("sending");
    expect(f.provider.calls.filter(call => call.op === "submit")).toHaveLength(0);
    expect((await f.service.getReferrerSubmitState(REFERRER, 41)).label.state).toBe("sending");
  });

  it("maps provider failures to closed codes, marks reauth/scope on the connection and retries safely", async () => {
    const auth = fixture({}, { greenhouseToken: async () => ({ ok: false, code: "auth_expired" }) });
    await connectGreenhouse(auth);
    await approve(auth, 41);
    const reauth = await auth.service.sendReferral(REFERRER, 41);
    expect(reauth).toMatchObject({ state: "needs_reauth", errorCode: "auth_expired" });
    expect((await auth.store.listConnections({ companyId: 1 }))[0]?.status).toBe("needs_reauth");
    expect((await auth.service.getReferrerSubmitState(REFERRER, 41)).label).toMatchObject({ state: "failed", errorCode: "auth_expired" });

    const scope = fixture({}, { greenhouseSubmit: async () => ({ ok: false, code: "permission_denied" }) });
    await connectGreenhouse(scope);
    await approve(scope, 41);
    expect(await scope.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "failed", errorCode: "permission_denied" });
    expect((await scope.store.listConnections({ companyId: 1 }))[0]?.status).toBe("scope_missing");

    const closedJob = fixture({}, { greenhouseJob: async () => ({ ok: false, code: "job_closed" }) });
    await connectGreenhouse(closedJob);
    await approve(closedJob, 41);
    expect(await closedJob.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "failed", errorCode: "job_closed" });
    expect((await closedJob.service.getReferrerSubmitState(REFERRER, 41)).label).toMatchObject({ state: "failed", errorCode: "job_closed" });

    const duplicate = fixture({}, { greenhouseSubmit: async () => ({ ok: false, code: "duplicate_application" }) });
    await connectGreenhouse(duplicate);
    await approve(duplicate, 41);
    expect(await duplicate.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "failed", errorCode: "duplicate_application" });
    expect((await duplicate.service.getReferrerSubmitState(REFERRER, 41)).copy.referrer).toContain("already has an application for this job");
  });

  it("answers an ambiguous write with reconcile_pending and never creates a second record; reads back before retrying", async () => {
    let submits = 0;
    const ambiguous = fixture({}, {
      greenhouseSubmit: async () => {
        submits += 1;
        const failure: AtsProviderFailure = { ok: false, code: "provider_unavailable", ambiguous: true };
        return failure;
      },
    });
    await connectGreenhouse(ambiguous);
    await approve(ambiguous, 41);
    expect(await ambiguous.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "reconcile_pending", errorCode: "provider_unavailable" });
    expect(submits).toBe(1);
    expect((await ambiguous.service.getReferrerSubmitState(REFERRER, 41)).label).toEqual({ state: "reconcile_pending", companyName: "Acme", provider: "greenhouse" });
    // Without a stored candidate id a second press must not create blindly.
    expect(await ambiguous.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "reconcile_pending" });
    expect(submits).toBe(1);

    // With a stored candidate id the next press reads back first: a found application settles as sent.
    const recovered = fixture({}, {
      greenhouseReconcile: async () => ({ ok: true, value: { candidateId: 501, applicationId: 901 } }),
    });
    await connectGreenhouse(recovered);
    await approve(recovered, 41);
    const [row] = recovered.rows(atsEmployerSubmissions);
    const connection = (await recovered.store.listConnections({ companyId: 1 }))[0]!;
    // Simulate the earlier ambiguous write: same consent row, reconcile_pending with the candidate id kept.
    await recovered.store.createSubmission({
      companyId: 1, requestId: 41, connectionId: connection.id, atsJobId: "9001", fieldsDigest: String(row?.fieldsDigest),
      consent: {
        referrerActionAt: String(row?.referrerActionAt), seekerApprovedAt: String(row?.seekerApprovedAt),
        approvedFields: ["full_name", "email", "resume"], fieldsDigest: String(row?.fieldsDigest), seekerWithdrawnAt: null,
      },
    }).catch(() => undefined);
    const claimed = await recovered.store.claimSubmission({ companyId: 1, submissionId: Number(row!.id), leaseOwner: LEASE_OWNER });
    await recovered.store.finishSubmission({
      companyId: 1, submissionId: claimed.id, leaseOwner: LEASE_OWNER, state: "reconcile_pending",
      errorCode: "provider_unavailable", atsCandidateId: "501", nextAttemptAt: BASE.toISOString(),
    });
    recovered.advance(120_000);
    const settled = await recovered.service.sendReferral(REFERRER, 41);
    expect(settled).toMatchObject({ state: "sent", providerReference: "901" });
    expect(recovered.provider.calls.some(call => call.op === "submit")).toBe(false);
    expect(recovered.provider.calls.some(call => call.op === "reconcile")).toBe(true);

    // Reconcile finds nothing: the same stored candidate is reused, never a second candidate.
    const retried = fixture({});
    await connectGreenhouse(retried);
    await approve(retried, 41);
    const [retryRow] = retried.rows(atsEmployerSubmissions);
    const retryConnection = (await retried.store.listConnections({ companyId: 1 }))[0]!;
    void retryConnection;
    const retryClaim = await retried.store.claimSubmission({ companyId: 1, submissionId: Number(retryRow!.id), leaseOwner: LEASE_OWNER });
    await retried.store.finishSubmission({
      companyId: 1, submissionId: retryClaim.id, leaseOwner: LEASE_OWNER, state: "reconcile_pending",
      errorCode: "provider_unavailable", atsCandidateId: "501", nextAttemptAt: BASE.toISOString(),
    });
    retried.advance(120_000);
    expect(await retried.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "sent" });
    expect(retried.provider.calls.find(call => call.op === "submit")?.args[1]).toMatchObject({ candidateId: 501 });
  });

  it("retries a Greenhouse 429 before any write and settles sent with one candidate create", async () => {
    let attempts = 0;
    let created = 0;
    const limited = fixture({}, {
      greenhouseSubmit: async () => {
        attempts += 1;
        if (attempts === 1) {
          const failure: AtsProviderFailure = { ok: false, code: "rate_limited", retryable: true, retryAfterSeconds: 30 };
          return failure;
        }
        created += 1;
        return { ok: true, value: { candidateId: 501, applicationId: 901 } };
      },
    });
    await connectGreenhouse(limited);
    await approve(limited, 41);
    expect(await limited.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "reconcile_pending", errorCode: "rate_limited" });
    expect(attempts).toBe(1);
    expect(created).toBe(0);
    expect((await limited.service.getReferrerSubmitState(REFERRER, 41)).label).toEqual({ state: "reconcile_pending", companyName: "Acme", provider: "greenhouse" });

    limited.advance(31_000);
    expect(await limited.service.sendReferral(REFERRER, 41)).toMatchObject({ state: "sent", errorCode: null, providerReference: "901" });
    expect(attempts).toBe(2);
    expect(created).toBe(1);
    expect(limited.provider.calls.some(call => call.op === "reconcile")).toBe(false);
    expect((await limited.service.getReferrerSubmitState(REFERRER, 41)).label).toMatchObject({ state: "sent_to_ats", providerReference: "901" });
  });
});

describe("ATS Ashby attributed referral", () => {
  it("maps the referral form fields, attributes the verified referrer and settles sent", async () => {
    const f = fixture();
    await connectAshby(f);
    expect((await f.service.getSeekerConsent(SEEKER, 46)).state).toBe("awaiting_seeker_consent");
    await approve(f, 46, ["full_name", "email", "note"]);
    const receipt = await f.service.sendReferral(REFERRER, 46);
    expect(receipt).toEqual({ state: "sent", errorCode: null, sentAt: BASE.toISOString(), provider: "ashby", providerReference: ASHBY_APP_ID });
    expect(f.provider.calls.find(call => call.op === "ashby.user")?.args[0]).toBe("ref@acme.com");
    expect(f.provider.calls.find(call => call.op === "ashby.create")?.args[0]).toEqual({
      formId: ASHBY_FORM_ID, creditedToUserId: ASHBY_REF_USER, jobId: ASHBY_JOB_ID,
      fieldSubmissions: [
        { path: "_systemfield_name", value: "Jane Sparrow" },
        { path: "_systemfield_email", value: "jane@example.test" },
        { path: "_systemfield.job", value: ASHBY_JOB_ID },
        { path: "why_refer", value: "Designed onboarding funnels." },
      ],
      createdAt: BASE.toISOString(),
    });
    expect(f.rows(atsEmployerSubmissions)[0]).toMatchObject({
      state: "sent", provider: "ashby", atsCandidateId: ASHBY_CAND_ID, atsApplicationId: ASHBY_APP_ID, atsReferralId: null,
    });
    // Replay never creates a duplicate referral.
    await f.service.sendReferral(REFERRER, 46);
    expect(f.provider.calls.filter(call => call.op === "ashby.create")).toHaveLength(1);
    expect((await f.service.getReferrerSubmitState(REFERRER, 46)).label).toEqual({
      state: "sent_to_ats", companyName: "Acme", provider: "ashby", sentAt: BASE.toISOString(), providerReference: ASHBY_APP_ID,
    });
  });

  it("refuses a required form field it cannot fill without creating anything", async () => {
    const f = fixture({}, {
      ashby: {
        async getReferralForm() {
          return {
            ok: true,
            value: {
              formId: ASHBY_FORM_ID, title: "Default Referral Form", isArchived: false, isDefaultForm: true,
              fields: [
                { path: "_systemfield_name", title: "Name", type: "String", required: true },
                { path: "_systemfield_email", title: "Email", type: "Email", required: true },
                { path: "_systemfield.job", title: "Job", type: "Job", required: true },
                { path: "portfolio", title: "Portfolio link", type: "Url", required: true },
              ],
            },
          };
        },
      },
    });
    await connectAshby(f);
    await approve(f, 46, ["full_name", "email", "note"]);
    expect(await f.service.sendReferral(REFERRER, 46)).toMatchObject({ state: "failed", errorCode: "form_field_missing" });
    expect(f.provider.calls.some(call => call.op === "ashby.create")).toBe(false);
    expect((await f.service.getReferrerSubmitState(REFERRER, 46)).label).toMatchObject({ state: "failed", errorCode: "form_field_missing" });
  });

  it("marks scope_missing on the connection and reconciles an ambiguous create through referral.list", async () => {
    const scope = fixture({}, {
      ashby: {
        async createReferral() {
          return { ok: false, errorCode: "scope_missing", retryable: false, uncertain: false, retryAfterSeconds: null, fieldPath: null };
        },
      },
    });
    await connectAshby(scope);
    await approve(scope, 46, ["full_name", "email"]);
    expect(await scope.service.sendReferral(REFERRER, 46)).toMatchObject({ state: "failed", errorCode: "scope_missing" });
    expect((await scope.store.listConnections({ companyId: 1 }))[0]?.status).toBe("scope_missing");

    // An ambiguous create keeps reconcile_pending; the next press reads referral.list first.
    let creates = 0;
    let reconciled = false;
    const f = fixture({}, {
      ashby: {
        async createReferral(input) {
          creates += 1;
          if (creates === 1) return { ok: false, errorCode: "provider_unavailable", retryable: true, uncertain: true, retryAfterSeconds: 60, fieldPath: null };
          return { ok: true, value: { applicationId: ASHBY_APP_ID, candidateId: ASHBY_CAND_ID, jobId: input.jobId, creditedToUserId: input.creditedToUserId, createdAt: BASE.toISOString() } };
        },
        async reconcileReferral() {
          reconciled = true;
          return {
            ok: true,
            value: { referralId: ASHBY_REFERRAL_ID, applicationId: ASHBY_APP_ID, candidateId: ASHBY_CAND_ID, jobId: ASHBY_JOB_ID, referrerId: ASHBY_REF_USER, referralType: "Direct", createdAt: BASE.toISOString() },
          };
        },
      },
    });
    await connectAshby(f);
    await approve(f, 46, ["full_name", "email", "note"]);
    expect(await f.service.sendReferral(REFERRER, 46)).toMatchObject({ state: "reconcile_pending", errorCode: "provider_unavailable" });
    expect(creates).toBe(1);
    f.advance(120_000);
    expect(await f.service.sendReferral(REFERRER, 46)).toMatchObject({ state: "sent", providerReference: ASHBY_APP_ID });
    expect(reconciled).toBe(true);
    expect(creates).toBe(1);
    expect(f.rows(atsEmployerSubmissions)[0]).toMatchObject({ state: "sent", atsReferralId: ASHBY_REFERRAL_ID, atsApplicationId: ASHBY_APP_ID, atsCandidateId: ASHBY_CAND_ID });
  });
});
