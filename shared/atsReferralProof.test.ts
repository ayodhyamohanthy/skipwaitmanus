import { describe, expect, it } from "vitest";
import {
  ATS_RECEIPT_PROOF_ENABLED, ATS_REFERRAL_PROOF_COPY, ATS_SENDER_DOMAINS,
  assessAtsReferralReceipt, atsDkimResultSchema, atsProviderSchema,
  atsReceiptContextSchema, atsReceiptEvidenceSchema, atsReferralProofDecisionSchema,
  atsReferralProofRecordSchema, atsReferralProofStatusSchema,
  type AtsReceiptContext, type AtsReceiptEvidence,
} from "./atsReferralProof";

const headerTimestamp = "2026-12-06T10:30:00.000Z";
const messageIdDigest = "a1".repeat(32);
const jobUrl = "https://jobs.example.test/jobs/123";
const context: AtsReceiptContext = {
  companyDomains: ["example.test", "example.co.uk"],
  candidateEmails: ["candidate@example.net", "candidate+jobs@example.net"],
  referrerEmails: ["employee@example.test"], jobUrl,
  acceptedAt: "2026-12-06T10:00:00.000Z", now: "2026-12-06T11:00:00.000Z",
};
function receipt(): AtsReceiptEvidence {
  return {
    provider: "greenhouse", senderDomain: "mail.greenhouse.io",
    dkim: {
      status: "pass", signingDomain: "greenhouse.io", algorithm: "rsa-sha256",
      bodyHashVerified: true, bodyLengthLimit: null,
      signedHeaders: ["from", "to", "subject", "date", "message-id"],
      headerCounts: { from: 1, to: 1, subject: 1, date: 1, "message-id": 1 },
    },
    receiptKind: "referral_submitted", companyDomain: "example.test",
    recipientEmail: "candidate@example.net", referrerEmail: "employee@example.test",
    jobUrl, headerTimestamp, messageIdDigest,
  };
}
const confirmed = { verified: true, provider: "greenhouse", headerTimestamp, messageIdDigest };

// These are trusted-verifier contract fixtures, not cryptographic .eml verification.
describe("ATS receipt provenance contracts", () => {
  it("is released (false is the rollback) and distinguishes a report from receipt confirmation", () => {
    expect(ATS_RECEIPT_PROOF_ENABLED).toBe(true);
    expect(ATS_REFERRAL_PROOF_COPY).toEqual({
      reported_by_referrer: "Reported submitted by referrer",
      confirmed_from_ats_receipt: "Confirmed from ATS referral receipt",
    });
    expect(atsReferralProofStatusSchema.parse({ state: "reported_by_referrer" })).toEqual({ state: "reported_by_referrer" });
    expect(atsReferralProofStatusSchema.parse({ state: "confirmed_from_ats_receipt", provider: "lever", headerTimestamp })).toEqual({
      state: "confirmed_from_ats_receipt", provider: "lever", headerTimestamp,
    });
    expect(atsReferralProofStatusSchema.safeParse({ state: "confirmed_from_ats_receipt" }).success).toBe(false);
    expect(atsReferralProofStatusSchema.safeParse({ state: "reported_by_referrer", verified: true }).success).toBe(false);
  });

  it.each(Object.entries(ATS_SENDER_DOMAINS))("accepts matched trusted evidence from %s", (provider, domain) => {
    const evidence = atsReceiptEvidenceSchema.parse({
      ...receipt(), provider, senderDomain: `mail.${domain}`,
      dkim: { ...receipt().dkim, signingDomain: domain },
    });
    const decision = assessAtsReferralReceipt(evidence, atsReceiptContextSchema.parse(context));
    expect(decision).toEqual({ ...confirmed, provider });
    expect(atsReferralProofDecisionSchema.parse(JSON.parse(JSON.stringify(decision)))).toEqual(decision);
  });

  it("retains only the four allowed evidence fields in the durable projection", () => {
    const decision = assessAtsReferralReceipt(atsReceiptEvidenceSchema.parse(receipt()), atsReceiptContextSchema.parse(context));
    expect(atsReferralProofRecordSchema.parse(decision)).toEqual(confirmed);
    expect(JSON.stringify(decision)).not.toMatch(/candidate|employee|example|jobUrl|dkim|signedHeaders/);
  });

  it.each(["rawEmail", "body", "html", "headers", "signature", "recipientEmail", "referrerEmail", "jobUrl", "messageId"])("refuses %s in stored proof", field => {
    expect(atsReferralProofRecordSchema.safeParse({ ...confirmed, [field]: "private data" }).success).toBe(false);
  });

  it("never projects the replay identifier or candidate into the conversation status", () => {
    for (const extra of [{ messageIdDigest }, { recipientEmail: "candidate@example.net" }, { requestId: 12 }]) {
      expect(atsReferralProofStatusSchema.safeParse({
        state: "confirmed_from_ats_receipt", provider: "greenhouse", headerTimestamp, ...extra,
      }).success).toBe(false);
    }
    expect(atsReferralProofRecordSchema.safeParse({ ...confirmed, verified: false }).success).toBe(false);
    expect(atsReferralProofDecisionSchema.safeParse({ verified: false, reason: "candidate@example.net" }).success).toBe(false);
  });
});

describe("DKIM verifier boundary", () => {
  it("admits only strong verifier-produced results, including explicit temporary failure", () => {
    expect(atsDkimResultSchema.parse(receipt().dkim)).toEqual(receipt().dkim);
    expect(atsDkimResultSchema.parse({ ...receipt().dkim, algorithm: "ed25519-sha256" }).status).toBe("pass");
    expect(assessAtsReferralReceipt({ ...receipt(), dkim: { status: "fail" } }, context)).toEqual({ verified: false, reason: "dkim_failed" });
    expect(assessAtsReferralReceipt({ ...receipt(), dkim: { status: "unavailable" } }, context)).toEqual({ verified: false, reason: "verification_unavailable" });
    for (const status of ["none", "temperror", "verified", true]) expect(atsDkimResultSchema.safeParse({ status }).success).toBe(false);
  });

  it("rejects weak, partial-body, unverified-body and invented Authentication-Results proofs", () => {
    for (const extra of [
      { algorithm: "rsa-sha1" }, { bodyLengthLimit: 123 }, { bodyHashVerified: false },
      { authenticationResults: "dkim=pass" }, { rawSignature: "b=forged" },
    ]) expect(atsDkimResultSchema.safeParse({ ...receipt().dkim, ...extra }).success).toBe(false);
  });

  it.each(["from", "to", "subject", "date", "message-id"])("requires the %s header to be signed and singular", header => {
    const dkim = receipt().dkim;
    if (dkim.status !== "pass") throw new Error("Invalid fixture");
    expect(atsDkimResultSchema.safeParse({ ...dkim, signedHeaders: dkim.signedHeaders.filter(name => name !== header) }).success).toBe(false);
    expect(atsDkimResultSchema.safeParse({ ...dkim, headerCounts: { ...dkim.headerCounts, [header]: 2 } }).success).toBe(false);
    expect(atsDkimResultSchema.safeParse({ ...dkim, headerCounts: { ...dkim.headerCounts, [header]: 0 } }).success).toBe(false);
  });

  it("accepts case-insensitive header names and safe oversigning without accepting duplicate actual headers", () => {
    const dkim = receipt().dkim;
    if (dkim.status !== "pass") throw new Error("Invalid fixture");
    expect(atsDkimResultSchema.parse({ ...dkim, signedHeaders: ["From", "To", "Subject", "Date", "Message-ID", "From"] })).toEqual({
      ...dkim, signedHeaders: ["from", "to", "subject", "date", "message-id", "from"],
    });
  });

  it.each([
    ["greenhouse.io.attacker.test", "greenhouse.io"],
    ["evilgreenhouse.io", "greenhouse.io"],
    ["greenhouse.io", "attacker.test"],
    ["hire.lever.co", "hire.lever.co"],
    ["greenhouse.io", "mail.greenhouse.io"],
  ])("refuses unrelated sender/signing domains %s / %s", (senderDomain, signingDomain) => {
    const evidence = atsReceiptEvidenceSchema.parse({ ...receipt(), senderDomain, dkim: { ...receipt().dkim, signingDomain } });
    expect(assessAtsReferralReceipt(evidence, context)).toEqual({ verified: false, reason: "sender_mismatch" });
  });
});

describe("receipt-to-request binding", () => {
  it.each([
    { field: "companyDomain", value: "other.test", reason: "company_mismatch" },
    { field: "recipientEmail", value: "other@example.net", reason: "candidate_mismatch" },
    { field: "recipientEmail", value: "candidate+different@example.net", reason: "candidate_mismatch" },
    { field: "jobUrl", value: "https://jobs.example.test/jobs/124", reason: "job_mismatch" },
    { field: "referrerEmail", value: "other@example.test", reason: "referrer_mismatch" },
    { field: "receiptKind", value: "application_received", reason: "not_referral_receipt" },
    { field: "receiptKind", value: "unknown", reason: "not_referral_receipt" },
  ])("refuses a receipt with $field=$value", ({ field, value, reason }) => {
    const evidence = atsReceiptEvidenceSchema.parse({ ...receipt(), [field]: value });
    expect(assessAtsReferralReceipt(evidence, context)).toEqual({ verified: false, reason });
  });

  it("accepts only explicitly verified aliases and exact directory domains, never fuzzy names", () => {
    const evidence = atsReceiptEvidenceSchema.parse({ ...receipt(), recipientEmail: "candidate+jobs@EXAMPLE.NET", companyDomain: "EXAMPLE.CO.UK" });
    expect(assessAtsReferralReceipt(evidence, context)).toEqual(confirmed);
    expect(assessAtsReferralReceipt({ ...receipt(), recipientEmail: "Candidate@example.net" }, context)).toEqual({ verified: false, reason: "candidate_mismatch" });
    expect(assessAtsReferralReceipt({ ...receipt(), companyDomain: "jobs.example.test" }, context)).toEqual({ verified: false, reason: "company_mismatch" });
  });

  it.each(["2026-12-06T09:59:59.999Z", "2026-12-06T11:00:00.001Z"])("refuses a receipt outside this acceptance window: %s", timestamp => {
    expect(assessAtsReferralReceipt({ ...receipt(), headerTimestamp: timestamp }, context)).toEqual({ verified: false, reason: "receipt_time_mismatch" });
  });

  it.each([context.acceptedAt, context.now])("includes the exact acceptance-window boundary %s", timestamp => {
    expect(assessAtsReferralReceipt({ ...receipt(), headerTimestamp: timestamp }, context)).toEqual({ ...confirmed, headerTimestamp: timestamp });
  });

  it("rejects invalid dates, raw message IDs, unsafe URLs and unexpected fields before assessment", () => {
    for (const extra of [
      { headerTimestamp: "not a date" }, { headerTimestamp: "2026-02-30T10:00:00Z" },
      { headerTimestamp: "2026-12-06T10:30:00+05:30" },
      { messageIdDigest: "<private-id@ats.example>" }, { messageIdDigest: "a".repeat(63) },
      { jobUrl: "javascript:alert(1)" }, { jobUrl: "https://secret@jobs.example.test/jobs/123" },
      { jobUrl: `${jobUrl}#token` }, { companyDomain: "https://example.test" },
      { recipientEmail: "Name <candidate@example.net>" }, { rawBody: "private receipt" },
    ]) expect(atsReceiptEvidenceSchema.safeParse({ ...receipt(), ...extra }).success).toBe(false);
    expect(atsReceiptContextSchema.safeParse({ ...context, candidateEmails: [] }).success).toBe(false);
    expect(atsReceiptContextSchema.safeParse({ ...context, acceptedAt: "2026-12-07T10:00:00Z" }).success).toBe(false);
    expect(atsReceiptContextSchema.safeParse({ ...context, userId: 99 }).success).toBe(false);
    expect(atsProviderSchema.safeParse("custom_ats").success).toBe(false);
  });
});
