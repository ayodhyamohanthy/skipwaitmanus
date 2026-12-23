import { createHash, generateKeyPairSync, sign as signData, type KeyObject } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  atsReferralProofs, companyDomains, companies, jobs, referralRequests, referralTransitionEvents, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { ATS_SENDER_DOMAINS, type AtsProvider, type AtsReceiptContext } from "../shared/atsReferralProof";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  ATS_DNS_TIMEOUT_MS, assessUploadedAtsReceipt, atsProofPath, registerAtsReferralProofRoutes, verifyAtsDkimBytes,
} from "./atsReferralProof";

const dbMocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: dbMocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: dbMocks.createPool }));

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rsaPublic = rsa.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const ed = generateKeyPairSync("ed25519");
const edPublicRaw = ed.publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");

const ACCEPTED = new Date("2026-12-06T10:00:00.000Z");
const RECEIPT_TIME = new Date("2026-12-06T10:30:00.000Z");
const NOW = new Date("2026-12-06T11:00:00.000Z");
const JOB_URL = "https://jobs.acme.test/roles/42";
const CONTEXT: AtsReceiptContext = {
  companyDomains: ["acme.test", "acme.co.test"],
  candidateEmails: ["candidate@example.net", "candidate+jobs@example.net"],
  referrerEmails: ["employee@acme.test"], jobUrl: JOB_URL,
  acceptedAt: ACCEPTED.toISOString(), now: NOW.toISOString(),
};

type Template = { subject: string; lines: string[] };
function templateFor(provider: AtsProvider, values: { companyDomain?: string; jobUrl?: string; referrerEmail?: string } = {}): Template {
  const companyDomain = values.companyDomain ?? "acme.test";
  const jobUrl = values.jobUrl ?? JOB_URL;
  const referrerEmail = values.referrerEmail ?? "employee@acme.test";
  switch (provider) {
    case "greenhouse": return { subject: "Referral submitted: Product Designer at Acme", lines: ["Greenhouse referral receipt", `Company domain: ${companyDomain}`, `Job URL: ${jobUrl}`, `Referrer: ${referrerEmail}`] };
    case "lever": return { subject: "Lever referral confirmation", lines: ["Lever referral receipt", `Employer domain: ${companyDomain}`, `Job posting URL: ${jobUrl}`, `Credited referrer: ${referrerEmail}`] };
    case "ashby": return { subject: "Ashby referral confirmation", lines: ["Ashby referral receipt", `Company domain: ${companyDomain}`, `Job posting: ${jobUrl}`, `Referrer email: ${referrerEmail}`] };
    case "workday": return { subject: "Workday referral confirmation", lines: ["Workday referral receipt", `Company domain: ${companyDomain}`, `Requisition URL: ${jobUrl}`, `Referrer email: ${referrerEmail}`] };
    case "smartrecruiters": return { subject: "SmartRecruiters referral confirmation", lines: ["SmartRecruiters referral receipt", `Company domain: ${companyDomain}`, `Job URL: ${jobUrl}`, `Referrer email: ${referrerEmail}`] };
  }
}

function relaxedHeaderLine(name: string, value: string): string {
  return `${name.toLowerCase()}:${value.replace(/\r\n([ \t]+)/g, " ").replace(/[ \t]+/g, " ").trim()}\r\n`;
}
function relaxedBody(body: string): string {
  const lines = body.split("\r\n").map(line => line.replace(/[ \t]+$/, "").replace(/[ \t]+/g, " "));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length === 0 ? "" : `${lines.join("\r\n")}\r\n`;
}
function signedEml(options: {
  provider: AtsProvider;
  algorithm?: "rsa-sha256" | "ed25519-sha256";
  selector?: string;
  signingDomain?: string;
  fromDomain?: string;
  to?: string;
  template?: Template;
  messageId?: string;
  date?: Date;
  extraHeaders?: string[];
  extraDkimTags?: string;
  bodySuffix?: string;
  tamperBody?: boolean;
  duplicateFrom?: boolean;
}): { raw: Buffer; messageId: string; provider: AtsProvider } {
  const provider = options.provider;
  const algorithm = options.algorithm ?? "rsa-sha256";
  const selector = options.selector ?? "s1";
  const signingDomain = options.signingDomain ?? ATS_SENDER_DOMAINS[provider];
  const fromDomain = options.fromDomain ?? signingDomain;
  const to = options.to ?? "Candidate <candidate@example.net>";
  const template = options.template ?? templateFor(provider);
  const messageId = options.messageId ?? `<ats-${provider}-${algorithm}@${signingDomain}>`;
  const date = options.date ?? RECEIPT_TIME;
  const headers = [
    ...(options.duplicateFrom ? [`From: "Other" <other@${fromDomain}>`] : []),
    `From: ATS <no-reply@${fromDomain}>`,
    `To: ${to}`,
    `Subject: ${template.subject}`,
    `Date: ${date.toUTCString()}`,
    `Message-ID: ${messageId}`,
    ...(options.extraHeaders ?? []),
  ];
  const body = `${template.lines.join("\r\n")}${options.bodySuffix ? `\r\n${options.bodySuffix}` : ""}\r\n`;
  const bodyHash = createHash("sha256").update(relaxedBody(body), "utf8").digest("base64");
  const h = "from:to:subject:date:message-id";
  const dkimBase = (signature: string) => `DKIM-Signature: v=1; a=${algorithm}; c=relaxed/relaxed; d=${signingDomain}; s=${selector}; ${options.extraDkimTags ?? ""}h=${h}; bh=${bodyHash}; b=${signature}`;
  const dummy = dkimBase("");
  const signedData = relaxedHeaderLine("DKIM-Signature", dummy.slice(dummy.indexOf(":") + 1)) + headers.map(line => {
    const colon = line.indexOf(":");
    return relaxedHeaderLine(line.slice(0, colon), line.slice(colon + 1));
  }).join("");
  const key: KeyObject = algorithm === "rsa-sha256" ? rsa.privateKey : ed.privateKey;
  const signature = algorithm === "rsa-sha256"
    ? signData("RSA-SHA256", Buffer.from(signedData, "utf8"), key).toString("base64")
    : signData(null, Buffer.from(signedData, "utf8"), key).toString("base64");
  let rawBody = body;
  if (options.tamperBody) rawBody = body.replace("referral receipt", "referral receipts");
  const raw = `${[...headers, dkimBase(signature)].join("\r\n")}\r\n\r\n${rawBody}`;
  return { raw: Buffer.from(raw, "utf8"), messageId, provider };
}

const rsaRecord = `v=DKIM1; k=rsa; p=${rsaPublic}`;
const edRecord = `v=DKIM1; k=ed25519; p=${edPublicRaw}`;
const roots = Object.values(ATS_SENDER_DOMAINS);
const resolveTxt = async (host: string): Promise<string[][]> => {
  for (const root of roots) {
    if (host === `s1._domainkey.${root}`) return [[host.includes("ed25519") ? edRecord : rsaRecord]];
  }
  if (host.startsWith("s1._domainkey.")) {
    return [[host.includes("ed") && host.includes("eddomain") ? edRecord : rsaRecord]];
  }
  return [];
};

const acceptedAtIso = ACCEPTED.toISOString();
const nowIso = NOW.toISOString();
const digestOf = (messageId: string) => createHash("sha256").update(messageId, "utf8").digest("hex");

describe("ATS receipt DKIM verifier and strict provider templates", () => {
  it.each(Object.keys(ATS_SENDER_DOMAINS) as AtsProvider[])("verifies a real signed %s referral receipt and projects only the four durable fields", async provider => {
    const fixture = signedEml({ provider });
    const result = await assessUploadedAtsReceipt(fixture.raw, CONTEXT, { resolveTxt });
    expect(result).toMatchObject({
      verified: true,
      record: { verified: true, provider, headerTimestamp: RECEIPT_TIME.toISOString(), messageIdDigest: digestOf(fixture.messageId) },
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/candidate|employee|jobs\.acme|dkim|signedHeaders|no-reply/);
  });

  it("verifies an Ed25519-SHA256 signature over the same original bytes", async () => {
    const fixture = signedEml({ provider: "lever", algorithm: "ed25519-sha256", fromDomain: "hire.lever.co", signingDomain: "hire.lever.co" });
    // The test resolver returns the Ed25519 key for the lever selector only in this explicit case.
    const resolver = async (host: string) => host === "s1._domainkey.hire.lever.co" ? [[edRecord]] : [];
    const dkim = await verifyAtsDkimBytes(fixture.raw, { resolveTxt: resolver });
    expect(dkim).toMatchObject({ status: "pass", algorithm: "ed25519-sha256", signingDomain: "hire.lever.co" });
  });

  it("refuses tampered original bytes, forged headers and partial-body signatures", async () => {
    const tampered = signedEml({ provider: "greenhouse", tamperBody: true });
    expect(await assessUploadedAtsReceipt(tampered.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "dkim_failed" });

    const duplicate = signedEml({ provider: "greenhouse", duplicateFrom: true });
    expect(await assessUploadedAtsReceipt(duplicate.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "dkim_failed" });

    const partial = signedEml({ provider: "greenhouse", extraDkimTags: "l=10; " });
    expect(await assessUploadedAtsReceipt(partial.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "dkim_failed" });

    const wrongKey = signedEml({ provider: "greenhouse", signingDomain: "greenhouse.io", fromDomain: "us.greenhouse.io" });
    expect(await assessUploadedAtsReceipt(wrongKey.raw, CONTEXT, { resolveTxt: async () => [] })).toEqual({ verified: false, reason: "dkim_failed" });
  });

  it("enforces DNS and crypto deadlines and reports temporary failure as verification_unavailable", async () => {
    const fixture = signedEml({ provider: "ashby" });
    expect(await assessUploadedAtsReceipt(fixture.raw, CONTEXT, { resolveTxt: () => new Promise(() => undefined), timeoutMs: 10 })).toEqual({ verified: false, reason: "verification_unavailable" });
    expect(await assessUploadedAtsReceipt(fixture.raw, CONTEXT, { resolveTxt: async () => { throw Object.assign(new Error("network"), { code: "ESERVFAIL" }); } })).toEqual({ verified: false, reason: "verification_unavailable" });
    expect(await assessUploadedAtsReceipt(fixture.raw, CONTEXT, { resolveTxt: async () => { throw Object.assign(new Error("missing"), { code: "ENOTFOUND" }); } })).toEqual({ verified: false, reason: "dkim_failed" });
    expect(ATS_DNS_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it("refuses an application acknowledgement, wrong company, candidate, referrer, job and receipt time", async () => {
    const application = signedEml({ provider: "greenhouse", template: { subject: "Application received: Product Designer at Acme", lines: ["Greenhouse application receipt", "Company domain: acme.test", `Job URL: ${JOB_URL}`, "Referrer: employee@acme.test"] } });
    expect(await assessUploadedAtsReceipt(application.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "not_referral_receipt" });

    const wrongCompany = signedEml({ provider: "greenhouse", template: templateFor("greenhouse", { companyDomain: "other.test" }) });
    expect(await assessUploadedAtsReceipt(wrongCompany.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "company_mismatch" });

    const wrongCandidate = signedEml({ provider: "lever", to: "Other <other@example.net>" });
    expect(await assessUploadedAtsReceipt(wrongCandidate.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "candidate_mismatch" });

    const wrongReferrer = signedEml({ provider: "ashby", template: templateFor("ashby", { referrerEmail: "other@acme.test" }) });
    expect(await assessUploadedAtsReceipt(wrongReferrer.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "referrer_mismatch" });

    const wrongJob = signedEml({ provider: "workday", template: templateFor("workday", { jobUrl: "https://jobs.acme.test/roles/99" }) });
    expect(await assessUploadedAtsReceipt(wrongJob.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "job_mismatch" });

    const beforeAcceptance = signedEml({ provider: "smartrecruiters", date: new Date("2026-12-06T09:59:59.999Z") });
    expect(await assessUploadedAtsReceipt(beforeAcceptance.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "receipt_time_mismatch" });

    const afterNow = signedEml({ provider: "smartrecruiters", date: new Date(nowIso) });
    expect(await assessUploadedAtsReceipt(afterNow.raw, CONTEXT, { resolveTxt })).toMatchObject({ verified: true });
    const tooLate = signedEml({ provider: "smartrecruiters", date: new Date("2026-12-06T11:00:01.000Z") });
    expect(await assessUploadedAtsReceipt(tooLate.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "receipt_time_mismatch" });
  });

  it("binds exact participant aliases and refuses a sender/signing domain outside the trusted roots", async () => {
    const aliasReceipt = signedEml({ provider: "greenhouse", to: "Candidate <candidate+jobs@EXAMPLE.NET>", template: templateFor("greenhouse", { companyDomain: "ACME.CO.TEST" }) });
    expect(await assessUploadedAtsReceipt(aliasReceipt.raw, CONTEXT, { resolveTxt })).toMatchObject({ verified: true });

    const forgedDomain = signedEml({ provider: "greenhouse", signingDomain: "greenhouse.io.evil.test", fromDomain: "greenhouse.io.evil.test" });
    expect(await assessUploadedAtsReceipt(forgedDomain.raw, { ...CONTEXT }, { resolveTxt: async () => [[rsaRecord]] })).toEqual({ verified: false, reason: "sender_mismatch" });

    const spoofedSender = signedEml({ provider: "greenhouse", signingDomain: "greenhouse.io", fromDomain: "attacker.test" });
    expect(await assessUploadedAtsReceipt(spoofedSender.raw, CONTEXT, { resolveTxt })).toEqual({ verified: false, reason: "sender_mismatch" });
    void acceptedAtIso;
  });
});

// ---------------------------------------------------------------------------
// Route tests over the in-memory drizzle store
// ---------------------------------------------------------------------------

const store = createInMemoryDrizzle();
const SEEKER = 7;
const REFERRER = 8;
const STRANGER = 9;
const REQUEST_ID = 501;
const OTHER_REQUEST = 502;

function seed(extra: Record<string, Row[]> = {}) {
  store.reset([
    [users, extra.users ?? [
      { id: SEEKER, email: "candidate@example.net", canonicalPersonId: 70, suspended: false },
      { id: REFERRER, email: "employee@acme.test", canonicalPersonId: 80, suspended: false },
      { id: STRANGER, email: "stranger@example.net", canonicalPersonId: 90, suspended: false },
    ]],
    [verifiedLoginAliases, extra.verifiedLoginAliases ?? [{ id: 1, canonicalPersonId: 70, normalizedVerifiedEmail: "candidate+jobs@example.net" }]],
    [companies, extra.companies ?? [{ id: 1, slug: "acme", name: "Acme", status: "listed" }]],
    [companyDomains, extra.companyDomains ?? [{ id: 1, companyId: 1, domain: "acme.test", isPrimary: true }]],
    [jobs, extra.jobs ?? [{ id: 11, company: "acme.test", targetRoleUrl: JOB_URL }]],
    [referralRequests, extra.referralRequests ?? [
      { id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, status: "intro_made", revision: 3 },
      { id: OTHER_REQUEST, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, status: "intro_made", revision: 3 },
      { id: 503, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, status: "approved", revision: 2 },
      { id: 504, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, status: "pending", revision: 1 },
    ]],
    [referralTransitionEvents, extra.referralTransitionEvents ?? [
      { id: 1, referralRequestId: REQUEST_ID, operationKey: "one-click:8:approved", actorUserId: REFERRER, action: "approve", resultingStatus: "approved", createdAt: ACCEPTED },
      { id: 2, referralRequestId: OTHER_REQUEST, operationKey: "one-click:8:approved", actorUserId: REFERRER, action: "approve", resultingStatus: "approved", createdAt: ACCEPTED },
      { id: 3, referralRequestId: 503, operationKey: "one-click:8:approved", actorUserId: REFERRER, action: "approve", resultingStatus: "approved", createdAt: ACCEPTED },
    ]],
    [userBlocks, extra.userBlocks ?? []],
    [atsReferralProofs, extra.atsReferralProofs ?? []],
  ]);
}

function appWith(options: { enabled?: boolean; userId?: number; identityCalls?: { count: number }; now?: Date } = {}) {
  const app = express();
  const identity = options.userId === undefined ? SEEKER : options.userId;
  registerAtsReferralProofRoutes(app, {
    resolveIdentity: async () => { if (options.identityCalls) options.identityCalls.count += 1; return identity > 0 ? { account: { id: identity } } : undefined; },
    enabled: () => options.enabled ?? true,
    resolveTxt,
    now: () => options.now ?? NOW,
  });
  return app;
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  dbMocks.createPool.mockResolvedValue({});
  dbMocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("ATS receipt routes", () => {
  it("answers 404 before identity or any read while the switch is off", async () => {
    const calls = { count: 0 };
    const app = appWith({ enabled: false, identityCalls: calls });
    const get = await request(app).get(atsProofPath(REQUEST_ID));
    expect(get.status).toBe(404);
    expect(get.headers["cache-control"]).toBe("private, no-store");
    const post = await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "greenhouse" }).raw);
    expect(post.status).toBe(404);
    expect(calls.count).toBe(0);
  });

  it("shows reported provenance only after actual reported submission and for a participant", async () => {
    const app = appWith();
    const reported = await request(app).get(atsProofPath(REQUEST_ID));
    expect(reported.status).toBe(200);
    expect(reported.body).toEqual({ state: "reported_by_referrer" });
    expect(reported.headers["cache-control"]).toBe("private, no-store");

    const notYetReported = await request(app).get(atsProofPath(503));
    expect(notYetReported.status).toBe(404);
    const notAccepted = await request(app).get(atsProofPath(504));
    expect(notAccepted.status).toBe(404);
    const stranger = await request(appWith({ userId: STRANGER })).get(atsProofPath(REQUEST_ID));
    expect(stranger.status).toBe(404);
    const signedOut = await request(appWith({ userId: 0 })).get(atsProofPath(REQUEST_ID));
    expect(signedOut.status).toBe(401);
  });

  it("verifies the seeker's original .eml, stores only the durable record and returns the digest-free status on retry", async () => {
    const fixture = signedEml({ provider: "greenhouse" });
    const app = appWith();
    const uploaded = await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(fixture.raw);
    expect(uploaded.status).toBe(200);
    expect(uploaded.body).toEqual({ state: "confirmed_from_ats_receipt", provider: "greenhouse", headerTimestamp: RECEIPT_TIME.toISOString() });
    expect(JSON.stringify(uploaded.body)).not.toContain(digestOf(fixture.messageId));
    expect(store.rows(atsReferralProofs)).toEqual([expect.objectContaining({
      referralRequestId: REQUEST_ID, verified: true, provider: "greenhouse", headerTimestamp: RECEIPT_TIME, messageIdDigest: digestOf(fixture.messageId),
    })]);
    expect(JSON.stringify(store.rows(atsReferralProofs))).not.toMatch(/candidate|employee|jobs\.acme|no-reply|Referral submitted/);

    const get = await request(app).get(atsProofPath(REQUEST_ID));
    expect(get.status).toBe(200);
    expect(get.body).toEqual({ state: "confirmed_from_ats_receipt", provider: "greenhouse", headerTimestamp: RECEIPT_TIME.toISOString() });

    const retry = await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "greenhouse", messageId: "<another@greenhouse.io>" }).raw);
    expect(retry.status).toBe(200);
    expect(store.rows(atsReferralProofs)).toHaveLength(1);
  });

  it("refuses another request reusing the same receipt digest and leaves the original proof intact", async () => {
    const fixture = signedEml({ provider: "lever" });
    const app = appWith();
    expect((await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(fixture.raw)).status).toBe(200);
    const reused = await request(app).post(atsProofPath(OTHER_REQUEST)).set("Content-Type", "message/rfc822").send(fixture.raw);
    expect(reused.status).toBe(409);
    expect(JSON.stringify(reused.body)).not.toMatch(/candidate|employee|jobs\.acme|ats-lever/);
    expect(store.rows(atsReferralProofs)).toHaveLength(1);
    expect(store.rows(atsReferralProofs)[0]?.referralRequestId).toBe(REQUEST_ID);
  });

  it("returns closed refusals without storing anything, and allows only the seeker of an accepted request", async () => {
    const app = appWith();
    const wrongCompany = signedEml({ provider: "ashby", template: templateFor("ashby", { companyDomain: "other.test" }) });
    const refused = await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(wrongCompany.raw);
    expect(refused.status).toBe(422);
    expect(refused.body).toEqual({ verified: false, reason: "company_mismatch" });
    expect(store.rows(atsReferralProofs)).toEqual([]);

    const referrerUpload = await request(appWith({ userId: REFERRER })).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "ashby" }).raw);
    expect(referrerUpload.status).toBe(404);
    const strangerUpload = await request(appWith({ userId: STRANGER })).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "ashby" }).raw);
    expect(strangerUpload.status).toBe(404);
    const beforeReported = await request(app).post(atsProofPath(503)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "ashby" }).raw);
    expect(beforeReported.status).toBe(200);
    expect(store.rows(atsReferralProofs)[0]?.referralRequestId).toBe(503);
    const pendingUpload = await request(app).post(atsProofPath(504)).set("Content-Type", "message/rfc822").send(signedEml({ provider: "ashby" }).raw);
    expect(pendingUpload.status).toBe(404);
  });

  it("refuses an over-limit upload before parsing", async () => {
    const app = appWith();
    const huge = Buffer.alloc(1024 * 1024 + 10, 65);
    const response = await request(app).post(atsProofPath(REQUEST_ID)).set("Content-Type", "message/rfc822").send(huge);
    expect(response.status).toBe(413);
    expect(store.rows(atsReferralProofs)).toEqual([]);
  });
});
