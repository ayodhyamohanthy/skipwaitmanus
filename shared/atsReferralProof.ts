import { z } from "zod";

/**
 * Candidate-uploaded ATS receipt proof (D-179/D-475) is released since ATS-CONFIRM-release (Dec 17 2026):
 * false is the one-line rollback that makes the routes answer 404 and hides the badge.
 */
export const ATS_RECEIPT_PROOF_ENABLED = true;
export const ATS_SENDER_DOMAINS = {
  greenhouse: "greenhouse.io", lever: "hire.lever.co", ashby: "ashbyhq.com",
  workday: "myworkday.com", smartrecruiters: "smartrecruiters.com",
} as const;
export const atsProviderSchema = z.enum(["greenhouse", "lever", "ashby", "workday", "smartrecruiters"]);
export type AtsProvider = z.infer<typeof atsProviderSchema>;
export const ATS_REFERRAL_PROOF_COPY = {
  reported_by_referrer: "Reported submitted by referrer",
  confirmed_from_ats_receipt: "Confirmed from ATS referral receipt",
} as const;

const domainSchema = z.string().min(3).max(253).toLowerCase()
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
// Preserve the local part: plus/dot removal or case folding could match another mailbox.
const emailSchema = z.email().max(254).transform(value => {
  const at = value.lastIndexOf("@");
  return value.slice(0, at + 1) + value.slice(at + 1).toLowerCase();
});
const timestampSchema = z.iso.datetime({ offset: false });
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const jobUrlSchema = z.url().max(2048).refine(value => {
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && url.username === "" && url.password === "" && url.hash === "";
}).transform(value => new URL(value).href);

const PROTECTED_HEADERS = ["from", "to", "subject", "date", "message-id"] as const;
const signedHeadersSchema = z.array(z.string().min(1).max(78).toLowerCase().regex(/^[a-z0-9-]+$/))
  .min(PROTECTED_HEADERS.length).max(100)
  .refine(headers => PROTECTED_HEADERS.every(header => headers.includes(header)));

/**
 * Server-internal verifier output, NEVER an upload JSON body or trusted Authentication-Results header.
 * The backend must cryptographically verify the original bytes/DNS key and bind these exact headers
 * and the complete body to that SAME signature. Schema validation alone verifies no signature.
 * RFC 6376 §§8.2/8.15: refuse l= and ambiguous repeated protected headers; h= oversigning is safe.
 */
export const atsDkimResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("pass"), signingDomain: domainSchema,
    algorithm: z.enum(["rsa-sha256", "ed25519-sha256"]),
    bodyHashVerified: z.literal(true), bodyLengthLimit: z.null(), signedHeaders: signedHeadersSchema,
    headerCounts: z.strictObject({ from: z.literal(1), to: z.literal(1), subject: z.literal(1), date: z.literal(1), "message-id": z.literal(1) }),
  }),
  z.strictObject({ status: z.literal("fail") }),
  z.strictObject({ status: z.literal("unavailable") }),
]);
export type AtsDkimResult = z.infer<typeof atsDkimResultSchema>;

/**
 * Transient, recognized-template facts from the protected message, not arbitrary body keywords.
 * A generic application acknowledgement is not a referral receipt. Missing attribution stays unknown.
 * messageIdDigest is SHA-256 of the signed Message-ID after unfolding and outer whitespace removal.
 * Never persist/log this object: candidate/referrer addresses and job URLs exist only in memory.
 */
export const atsReceiptEvidenceSchema = z.strictObject({
  provider: atsProviderSchema, senderDomain: domainSchema, dkim: atsDkimResultSchema,
  receiptKind: z.enum(["referral_submitted", "application_received", "unknown"]),
  companyDomain: domainSchema, recipientEmail: emailSchema, referrerEmail: emailSchema,
  jobUrl: jobUrlSchema, headerTimestamp: timestampSchema, messageIdDigest: digestSchema,
});
export type AtsReceiptEvidence = z.infer<typeof atsReceiptEvidenceSchema>;

/** Only the authorized request's server-owned directory domains and verified participant aliases. */
export const atsReceiptContextSchema = z.strictObject({
  companyDomains: z.array(domainSchema).min(1).max(100),
  candidateEmails: z.array(emailSchema).min(1).max(100),
  referrerEmails: z.array(emailSchema).min(1).max(100),
  jobUrl: jobUrlSchema, acceptedAt: timestampSchema, now: timestampSchema,
}).refine(context => Date.parse(context.acceptedAt) <= Date.parse(context.now));
export type AtsReceiptContext = z.infer<typeof atsReceiptContextSchema>;

/** The ONLY durable receipt payload, attached to the authorized request by the backend transaction. */
export const atsReferralProofRecordSchema = z.strictObject({
  verified: z.literal(true), provider: atsProviderSchema,
  headerTimestamp: timestampSchema, messageIdDigest: digestSchema,
});
export type AtsReferralProofRecord = z.infer<typeof atsReferralProofRecordSchema>;

export const atsReferralProofRefusalSchema = z.enum([
  "dkim_failed", "verification_unavailable", "not_referral_receipt", "sender_mismatch",
  "company_mismatch", "candidate_mismatch", "job_mismatch", "referrer_mismatch", "receipt_time_mismatch",
]);
export const atsReferralProofDecisionSchema = z.discriminatedUnion("verified", [
  atsReferralProofRecordSchema,
  z.strictObject({ verified: z.literal(false), reason: atsReferralProofRefusalSchema }),
]);
export type AtsReferralProofDecision = z.infer<typeof atsReferralProofDecisionSchema>;
type Refusal = z.infer<typeof atsReferralProofRefusalSchema>;
const refuse = (reason: Refusal): AtsReferralProofDecision => ({ verified: false, reason });

/** Conversation provenance only, AFTER reported submission and the existing participant access gate. */
export const atsReferralProofStatusSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("reported_by_referrer") }),
  z.strictObject({ state: z.literal("confirmed_from_ats_receipt"), provider: atsProviderSchema, headerTimestamp: timestampSchema }),
]);
export type AtsReferralProofStatus = z.infer<typeof atsReferralProofStatusSchema>;

const withinDomain = (domain: string, parent: string): boolean => domain === parent || domain.endsWith(`.${parent}`);

/**
 * Pure policy/projection for already-parsed TRUSTED evidence; not a DKIM verifier or write authority.
 * The backend separately owns authenticated access, current acceptance, template/job/referrer proof,
 * canonical job-URL resolution, one globally unique replay digest, transaction/retry and erasure.
 */
export function assessAtsReferralReceipt(evidence: AtsReceiptEvidence, context: AtsReceiptContext): AtsReferralProofDecision {
  if (evidence.dkim.status === "fail") return refuse("dkim_failed");
  if (evidence.dkim.status === "unavailable") return refuse("verification_unavailable");
  if (evidence.receiptKind !== "referral_submitted") return refuse("not_referral_receipt");
  const root = ATS_SENDER_DOMAINS[evidence.provider];
  if (!withinDomain(evidence.dkim.signingDomain, root) || !withinDomain(evidence.senderDomain, evidence.dkim.signingDomain)) {
    return refuse("sender_mismatch");
  }
  if (!context.companyDomains.includes(evidence.companyDomain)) return refuse("company_mismatch");
  if (!context.candidateEmails.includes(evidence.recipientEmail)) return refuse("candidate_mismatch");
  if (evidence.jobUrl !== context.jobUrl) return refuse("job_mismatch");
  if (!context.referrerEmails.includes(evidence.referrerEmail)) return refuse("referrer_mismatch");
  const sentAt = Date.parse(evidence.headerTimestamp);
  if (sentAt < Date.parse(context.acceptedAt) || sentAt > Date.parse(context.now)) return refuse("receipt_time_mismatch");
  return {
    verified: true, provider: evidence.provider, headerTimestamp: evidence.headerTimestamp,
    messageIdDigest: evidence.messageIdDigest,
  };
}
