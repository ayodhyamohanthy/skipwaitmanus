// ATS-CONFIRM-backend-ui (D-179, D-475 feature 5): dark, candidate-uploaded ATS referral-receipt proof.
//
// Everything here is behind ATS_RECEIPT_PROOF_ENABLED (off until ATS-CONFIRM-release). The route accepts a
// bounded original .eml in memory, verifies the DKIM signature of the original bytes against the signer's
// DNS key, parses a strict provider-specific referral-submission template from the signed content, binds
// the receipt to the authorized request's directory domains, verified participant aliases, canonical job
// URL and acceptance window through shared/atsReferralProof.ts, and stores ONLY the contract's four-field
// verdict record plus the request key. Raw bytes, addresses, URLs, headers and signatures never persist,
// never reach logs, telemetry or errors, and there are no money/lifecycle/timer side effects.
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { resolveTxt as dnsResolveTxt } from "node:dns/promises";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { atsReferralProofs, companyDomains, jobs, referralRequests, referralTransitionEvents, users, verifiedLoginAliases } from "../drizzle/schema";
import {
  ATS_RECEIPT_PROOF_ENABLED, ATS_SENDER_DOMAINS, assessAtsReferralReceipt, atsDkimResultSchema,
  atsReferralProofStatusSchema, atsReceiptContextSchema, atsReceiptEvidenceSchema, atsReferralProofRecordSchema,
  type AtsDkimResult, type AtsProvider, type AtsReceiptContext, type AtsReceiptEvidence,
  type AtsReferralProofDecision, type AtsReferralProofRecord, type AtsReferralProofStatus,
} from "../shared/atsReferralProof";
import { isPostApprovalReferralStatus } from "../shared/referral";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { getBlockedRequestIds } from "./blocksRoutes";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";

export const MAX_ATS_RECEIPT_BYTES = 1024 * 1024;
export const ATS_DNS_TIMEOUT_MS = 2000;
export const ATS_RECEIPT_SUFFIX = "/ats-proof";
export const atsProofPath = (requestId: number): string => `/api/company-referrals/${requestId}${ATS_RECEIPT_SUFFIX}`;

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Party = { id: number; email: string | null; canonicalPersonId: number | null };
type ProofRow = typeof atsReferralProofs.$inferSelect;
export type DnsTxtResolver = (host: string) => Promise<string[][]>;

/** A closed receipt refusal or the contract's four-field verified record. Never carries parsed identity. */
export type AtsReceiptAssessment =
  | { verified: true; record: AtsReferralProofRecord }
  | { verified: false; reason: string };

// ---------------------------------------------------------------------------
// Message parsing and DKIM verification (original bytes in memory)
// ---------------------------------------------------------------------------

type HeaderField = { name: string; lower: string; raw: string };
type ParsedEmail = { headers: HeaderField[]; bodyLatin1: string };

function toField(text: string): HeaderField {
  const colon = text.indexOf(":");
  const name = text.slice(0, colon);
  return { name, lower: name.toLowerCase(), raw: `${text}\r\n` };
}

function parseHeaders(headerText: string): HeaderField[] | null {
  const lines = headerText.split("\r\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const fields: HeaderField[] = [];
  let current: string | null = null;
  for (const line of lines) {
    if (line.includes("\r") || line.includes("\n")) return null;
    if (line.startsWith(" ") || line.startsWith("\t")) {
      if (current === null) return null;
      current += `\r\n${line}`;
      continue;
    }
    if (current !== null) fields.push(toField(current));
    const colon = line.indexOf(":");
    if (colon <= 0) return null;
    const name = line.slice(0, colon);
    if (!/^[\x21-\x39\x3b-\x7e]+$/.test(name)) return null;
    current = line;
  }
  if (current !== null) fields.push(toField(current));
  return fields;
}

function parseEmail(raw: Buffer): ParsedEmail | null {
  if (raw.length === 0 || raw.includes(0)) return null;
  const text = raw.toString("latin1");
  const separator = text.indexOf("\r\n\r\n");
  if (separator < 0) return null;
  const headers = parseHeaders(`${text.slice(0, separator)}\r\n`);
  if (!headers) return null;
  return { headers, bodyLatin1: text.slice(separator + 4) };
}

function rawValue(field: HeaderField): string {
  return field.raw.slice(field.raw.indexOf(":") + 1, field.raw.length - 2);
}

function unfold(value: string): string {
  return value.replace(/\r\n([ \t]+)/g, " ");
}

function headerValues(email: ParsedEmail, lower: string): string[] {
  return email.headers.filter(field => field.lower === lower).map(field => unfold(rawValue(field)).trim());
}

function singleHeader(email: ParsedEmail, lower: string): string | null {
  const values = headerValues(email, lower);
  return values.length === 1 ? values[0] ?? "" : null;
}

/** Email address with only the domain folded to lowercase; local part (dots, plus tags, case) stays exact. */
function normalizeAddress(value: string): string | null {
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at >= trimmed.length - 1 || /\s/.test(trimmed)) return null;
  return `${trimmed.slice(0, at + 1)}${trimmed.slice(at + 1).toLowerCase()}`;
}

function addressFromHeader(value: string): string | null {
  const trimmed = unfold(value).trim();
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/.exec(trimmed);
  const plain = bracketed ? bracketed[1] : /([^\s<>",;]+@[^\s<>",;]+)/.exec(trimmed)?.[1];
  return plain ? normalizeAddress(plain) : null;
}

function domainOfAddress(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase();
}

function parseTagList(value: string): Map<string, string> | null {
  const unfolded = value.replace(/\r\n([ \t]+)/g, " ");
  const tags = new Map<string, string>();
  for (const part of unfolded.split(";")) {
    if (!part.trim()) continue;
    const equals = part.indexOf("=");
    if (equals <= 0) return null;
    const name = part.slice(0, equals).trim().toLowerCase();
    const tagValue = part.slice(equals + 1).trim();
    if (!/^[a-z][a-z0-9_]*$/.test(name) || tags.has(name)) return null;
    tags.set(name, tagValue);
  }
  return tags;
}

function canonicalHeader(field: HeaderField, mode: "simple" | "relaxed"): string {
  if (mode === "simple") return field.raw;
  const colon = field.raw.indexOf(":");
  const name = field.raw.slice(0, colon).toLowerCase();
  const value = rawValue(field).replace(/\r\n([ \t]+)/g, " ").replace(/[ \t]+/g, " ").trim();
  return `${name}:${value}\r\n`;
}

function canonicalBody(bodyLatin1: string, mode: "simple" | "relaxed"): string {
  const lines = bodyLatin1.split("\r\n");
  if (mode === "simple") {
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    return lines.length === 0 ? "" : `${lines.join("\r\n")}\r\n`;
  }
  const relaxed = lines.map(line => line.replace(/[ \t]+$/, "").replace(/[ \t]+/g, " "));
  while (relaxed.length > 0 && relaxed[relaxed.length - 1] === "") relaxed.pop();
  return relaxed.length === 0 ? "" : `${relaxed.join("\r\n")}\r\n`;
}

function stripSignatureValue(field: HeaderField): HeaderField {
  const withoutCrlf = field.raw.slice(0, -2);
  const cleared = withoutCrlf.replace(/(^|;)([ \t\r\n]*b[ \t\r\n]*=[ \t\r\n]*)[^;]*/i, "$1$2");
  return { ...field, raw: `${cleared}\r\n` };
}

function dnsTags(record: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  for (const part of record.split(";")) {
    if (!part.trim()) continue;
    const equals = part.indexOf("=");
    if (equals <= 0) continue;
    tags.set(part.slice(0, equals).trim().toLowerCase(), part.slice(equals + 1).trim());
  }
  return tags;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("DNS timeout"), { code: "ETIMEOUT" })), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function publicKeyFromDns(keyType: string, base64: string): ReturnType<typeof createPublicKey> | null {
  try {
    const der = Buffer.from(base64.replace(/\s+/g, ""), "base64");
    if (keyType === "rsa") return createPublicKey({ key: der, format: "der", type: "spki" });
    if (keyType === "ed25519") {
      if (der.length !== 32) return null;
      const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), der]);
      return createPublicKey({ key: spki, format: "der", type: "spki" });
    }
    return null;
  } catch {
    return null;
  }
}

/** Verifies one original message's DKIM-Signature over its original bytes and DNS public key. */
export async function verifyAtsDkimBytes(raw: Buffer, options: { resolveTxt?: DnsTxtResolver; timeoutMs?: number } = {}): Promise<AtsDkimResult> {
  const email = parseEmail(raw);
  if (!email) return { status: "fail" };
  const protectedHeaders = ["from", "to", "subject", "date", "message-id"] as const;
  for (const header of protectedHeaders) {
    if (email.headers.filter(field => field.lower === header).length !== 1) return { status: "fail" };
  }
  const dkimFields = email.headers.filter(field => field.lower === "dkim-signature");
  if (dkimFields.length !== 1) return { status: "fail" };
  const dkimField = dkimFields[0]!;
  const tags = parseTagList(rawValue(dkimField));
  if (!tags) return { status: "fail" };
  if (tags.has("l")) return { status: "fail" };
  const version = tags.get("v");
  const algorithm = tags.get("a");
  const signingDomain = tags.get("d")?.toLowerCase();
  const selector = tags.get("s");
  const signedHeaderList = tags.get("h");
  const bodyHashTag = tags.get("bh");
  const signatureTag = tags.get("b");
  if (version !== "1" || !signingDomain || !selector || !signedHeaderList || !bodyHashTag || !signatureTag) return { status: "fail" };
  if (algorithm !== "rsa-sha256" && algorithm !== "ed25519-sha256") return { status: "fail" };
  const signing = tags.get("c")?.toLowerCase() ?? "simple/simple";
  const [headerCanonRaw, bodyCanonRaw] = signing.split("/");
  const headerCanon = headerCanonRaw === "relaxed" ? "relaxed" : headerCanonRaw === "simple" ? "simple" : null;
  const bodyCanon = (bodyCanonRaw ?? "simple") === "relaxed" ? "relaxed" : (bodyCanonRaw ?? "simple") === "simple" ? "simple" : null;
  if (!headerCanon || !bodyCanon) return { status: "fail" };
  if (!/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(selector) || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(signingDomain)) return { status: "fail" };
  const hList = signedHeaderList.split(":").map(name => name.trim().toLowerCase()).filter(Boolean);
  if (hList.length < protectedHeaders.length || hList.length > 100) return { status: "fail" };
  if (!protectedHeaders.every(header => hList.includes(header))) return { status: "fail" };
  if (hList.some(name => !/^[a-z0-9-]{1,78}$/.test(name))) return { status: "fail" };

  const expectedBodyHash = Buffer.from(bodyHashTag.replace(/\s+/g, ""), "base64");
  if (expectedBodyHash.length !== 32) return { status: "fail" };
  const actualBodyHash = createHash("sha256").update(Buffer.from(canonicalBody(email.bodyLatin1, bodyCanon), "latin1")).digest();
  if (!actualBodyHash.equals(expectedBodyHash)) return { status: "fail" };

  let signedData = canonicalHeader(stripSignatureValue(dkimField), headerCanon);
  const seenOccurrences = new Map<string, number>();
  for (const name of hList) {
    const index = seenOccurrences.get(name) ?? 0;
    seenOccurrences.set(name, index + 1);
    const matching = email.headers.filter(field => field.lower === name);
    const field = matching[index];
    // Oversigning an absent occurrence contributes the null string, per RFC 6376 §5.4.
    if (field) signedData += canonicalHeader(field, headerCanon);
  }
  const signature = Buffer.from(signatureTag.replace(/\s+/g, ""), "base64");
  if (signature.length === 0) return { status: "fail" };

  const host = `${selector}._domainkey.${signingDomain}`;
  const resolveTxt = options.resolveTxt ?? ((label: string) => dnsResolveTxt(label));
  let records: string[][];
  try {
    records = await withTimeout(resolveTxt(host), options.timeoutMs ?? ATS_DNS_TIMEOUT_MS);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    return code === "ENOTFOUND" || code === "ENODATA" ? { status: "fail" } : { status: "unavailable" };
  }
  const record = records.map(chunks => chunks.join("")).find(value => /(^|;)\s*p\s*=/i.test(value));
  if (!record) return { status: "fail" };
  const keyTags = dnsTags(record);
  if (!keyTags) return { status: "fail" };
  const keyVersion = keyTags.get("v");
  if (keyVersion && keyVersion.toUpperCase() !== "DKIM1") return { status: "fail" };
  const keyType = (keyTags.get("k") ?? "rsa").toLowerCase();
  const keyBase64 = keyTags.get("p") ?? "";
  if (!keyBase64) return { status: "fail" };
  if ((algorithm === "rsa-sha256" && keyType !== "rsa") || (algorithm === "ed25519-sha256" && keyType !== "ed25519")) return { status: "fail" };
  const publicKey = publicKeyFromDns(keyType, keyBase64);
  if (!publicKey) return { status: "fail" };
  let verified = false;
  try {
    verified = algorithm === "rsa-sha256"
      ? verifySignature("RSA-SHA256", Buffer.from(signedData, "latin1"), publicKey, signature)
      : verifySignature(null, Buffer.from(signedData, "latin1"), publicKey, signature);
  } catch {
    verified = false;
  }
  if (!verified) return { status: "fail" };
  const parsed = atsDkimResultSchema.safeParse({
    status: "pass", signingDomain, algorithm, bodyHashVerified: true, bodyLengthLimit: null,
    signedHeaders: hList, headerCounts: { from: 1, to: 1, subject: 1, date: 1, "message-id": 1 },
  });
  return parsed.success ? parsed.data : { status: "fail" };
}

// ---------------------------------------------------------------------------
// Signed body text extraction and strict provider referral templates
// ---------------------------------------------------------------------------

function headerValueFromEmail(email: ParsedEmail, name: string): string | null {
  return singleHeader(email, name);
}

function decodeQuotedPrintable(latin1: string): string {
  return latin1.replace(/=\r\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

const HTML_ENTITIES: Readonly<Record<string, string>> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    // One pass only: sequential replacements would double-unescape "&amp;lt;" into "<".
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => HTML_ENTITIES[name] ?? "");
}

function partText(headers: HeaderField[], contentLatin1: string): string {
  const lesserHeaders: ParsedEmail = { headers, bodyLatin1: contentLatin1 };
  const contentType = (headerValueFromEmail(lesserHeaders, "content-type") ?? "text/plain").toLowerCase();
  const encoding = (headerValueFromEmail(lesserHeaders, "content-transfer-encoding") ?? "").trim().toLowerCase();
  let decoded: string;
  if (encoding === "base64") decoded = Buffer.from(contentLatin1.replace(/[^A-Za-z0-9+/=]/g, ""), "base64").toString("utf8");
  else if (encoding === "quoted-printable") decoded = Buffer.from(decodeQuotedPrintable(contentLatin1), "latin1").toString("utf8");
  else decoded = Buffer.from(contentLatin1, "latin1").toString("utf8");
  if (contentType.startsWith("text/html")) return htmlToText(decoded);
  return decoded;
}

function bodyText(email: ParsedEmail): string {
  const contentTypeRaw = headerValueFromEmail(email, "content-type") ?? "text/plain";
  const boundaryMatch = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeRaw);
  if (/^multipart\//i.test(contentTypeRaw) && boundaryMatch) {
    const boundary = boundaryMatch[1] ?? boundaryMatch[2];
    if (!boundary) return partText(email.headers, email.bodyLatin1);
    const parts = email.bodyLatin1.split(`--${boundary}`);
    const texts: string[] = [];
    for (const part of parts.slice(1)) {
      if (part.startsWith("--")) break;
      const trimmedStart = part.startsWith("\r\n") ? part.slice(2) : part;
      const separator = trimmedStart.indexOf("\r\n\r\n");
      if (separator < 0) continue;
      const partHeaders = parseHeaders(`${trimmedStart.slice(0, separator)}\r\n`);
      if (!partHeaders) continue;
      const content = trimmedStart.slice(separator + 4);
      const contentType = (headerValueFromEmail({ headers: partHeaders, bodyLatin1: "" }, "content-type") ?? "text/plain").toLowerCase();
      if (contentType.startsWith("multipart/")) {
        const nested = partText(partHeaders, content);
        if (nested.trim()) texts.push(nested);
      } else if (contentType.startsWith("text/")) {
        texts.push(partText(partHeaders, content));
      }
    }
    return texts.join("\n");
  }
  return partText(email.headers, email.bodyLatin1);
}

type ProviderTemplate = {
  subject: RegExp;
  marker: string;
  domainLabel: string;
  jobLabel: string;
  referrerLabel: string;
};
const PROVIDER_TEMPLATES: Record<AtsProvider, ProviderTemplate> = {
  greenhouse: { subject: /^Referral submitted:/i, marker: "Greenhouse referral receipt", domainLabel: "Company domain", jobLabel: "Job URL", referrerLabel: "Referrer" },
  lever: { subject: /^Lever referral confirmation$/i, marker: "Lever referral receipt", domainLabel: "Employer domain", jobLabel: "Job posting URL", referrerLabel: "Credited referrer" },
  ashby: { subject: /^Ashby referral confirmation$/i, marker: "Ashby referral receipt", domainLabel: "Company domain", jobLabel: "Job posting", referrerLabel: "Referrer email" },
  workday: { subject: /^Workday referral confirmation$/i, marker: "Workday referral receipt", domainLabel: "Company domain", jobLabel: "Requisition URL", referrerLabel: "Referrer email" },
  smartrecruiters: { subject: /^SmartRecruiters referral confirmation$/i, marker: "SmartRecruiters referral receipt", domainLabel: "Company domain", jobLabel: "Job URL", referrerLabel: "Referrer email" },
};

function withinDomain(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

function providerForSender(senderDomain: string): AtsProvider | null {
  for (const [provider, root] of Object.entries(ATS_SENDER_DOMAINS) as Array<[AtsProvider, string]>) {
    if (withinDomain(senderDomain, root)) return provider;
  }
  return null;
}

function labeledLine(text: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^[ \\t]*${escaped}:[ \\t]*(.+?)[ \\t]*$`, "mi").exec(text);
  return match?.[1]?.trim() ?? null;
}

function canonicalJobUrl(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

type TemplateResult = { ok: true; evidence: AtsReceiptEvidence } | { ok: false; reason: string };

function parseReceiptTemplate(email: ParsedEmail, dkim: Extract<AtsDkimResult, { status: "pass" }>): TemplateResult {
  const fromRaw = headerValueFromEmail(email, "from") ?? "";
  const fromEmail = addressFromHeader(fromRaw);
  if (!fromEmail) return { ok: false, reason: "sender_mismatch" };
  const senderDomain = domainOfAddress(fromEmail);
  const provider = providerForSender(senderDomain);
  if (!provider) return { ok: false, reason: "sender_mismatch" };
  const template = PROVIDER_TEMPLATES[provider];
  const subject = headerValueFromEmail(email, "subject")?.trim() ?? "";
  if (!template.subject.test(subject)) return { ok: false, reason: "not_referral_receipt" };
  const text = bodyText(email);
  const lines = text.split(/\r?\n/).map(line => line.trim());
  if (!lines.includes(template.marker)) return { ok: false, reason: "not_referral_receipt" };
  const companyDomain = labeledLine(text, template.domainLabel)?.toLowerCase() ?? null;
  const jobRaw = labeledLine(text, template.jobLabel);
  const referrerRaw = labeledLine(text, template.referrerLabel);
  const referrerEmail = referrerRaw ? addressFromHeader(referrerRaw) : null;
  const jobUrl = jobRaw ? canonicalJobUrl(jobRaw) : null;
  const recipientEmail = addressFromHeader(headerValueFromEmail(email, "to") ?? "");
  const dateRaw = headerValueFromEmail(email, "date");
  const messageIdRaw = headerValueFromEmail(email, "message-id");
  if (!companyDomain || !jobUrl || !referrerEmail || !recipientEmail || !dateRaw || !messageIdRaw) return { ok: false, reason: "not_referral_receipt" };
  const sentAt = new Date(dateRaw);
  if (!Number.isFinite(sentAt.getTime())) return { ok: false, reason: "not_referral_receipt" };
  const parsed = atsReceiptEvidenceSchema.safeParse({
    provider, senderDomain, dkim,
    receiptKind: "referral_submitted",
    companyDomain, recipientEmail, referrerEmail, jobUrl,
    headerTimestamp: sentAt.toISOString(),
    // SHA-256 of the signed Message-ID after unfolding and outer whitespace removal (never an arbitrary header).
    messageIdDigest: sha256Hex(messageIdRaw),
  });
  return parsed.success ? { ok: true, evidence: parsed.data } : { ok: false, reason: "not_referral_receipt" };
}

/**
 * Verifies original bytes in memory (DNS + crypto deadlines enforced) and assesses the strict provider
 * template against the server-owned request context. The pure shared assessor decides policy; this
 * function never trusts an upload's JSON, Authentication-Results header or parsed claim.
 */
export async function assessUploadedAtsReceipt(
  raw: Buffer,
  context: AtsReceiptContext,
  options: { resolveTxt?: DnsTxtResolver; timeoutMs?: number } = {},
): Promise<AtsReceiptAssessment> {
  if (raw.length === 0 || raw.length > MAX_ATS_RECEIPT_BYTES) return { verified: false, reason: "not_referral_receipt" };
  const email = parseEmail(raw);
  if (!email) return { verified: false, reason: "not_referral_receipt" };
  const dkim = await verifyAtsDkimBytes(raw, options);
  if (dkim.status !== "pass") return { verified: false, reason: dkim.status === "fail" ? "dkim_failed" : "verification_unavailable" };
  const template = parseReceiptTemplate(email, dkim);
  if (!template.ok) return { verified: false, reason: template.reason };
  const decision: AtsReferralProofDecision = assessAtsReferralReceipt(template.evidence, atsReceiptContextSchema.parse(context));
  return decision.verified ? { verified: true, record: atsReferralProofRecordSchema.parse(decision) } : { verified: false, reason: decision.reason };
}

// ---------------------------------------------------------------------------
// Request authorization, context binding and durable receipt row
// ---------------------------------------------------------------------------

const REPORTED_SUBMITTED_STATUSES: ReadonlySet<string> = new Set(["intro_made", "interview", "offer", "closed"]);

type RequestFacts = {
  id: number; jobSeekerId: number; referrerId: number | null; status: string;
  company: string; targetRoleUrl: string | null;
};

async function loadRequestFacts(db: Db, requestId: number): Promise<RequestFacts | undefined> {
  const row = (await db.select({
    id: referralRequests.id, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
    status: referralRequests.status, company: jobs.company, targetRoleUrl: jobs.targetRoleUrl,
  }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(eq(referralRequests.id, requestId)).limit(1))[0];
  return row ? { ...row, status: String(row.status) } : undefined;
}

async function participantVerifiedEmails(db: Db, userId: number): Promise<string[]> {
  const party = (await db.select({ id: users.id, email: users.email, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.id, userId)).limit(1))[0] as Party | undefined;
  if (!party) return [];
  const emails = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (!value) return;
    const normalized = normalizeAddress(value);
    if (normalized) emails.add(normalized);
  };
  add(party.email);
  if (party.canonicalPersonId !== null) {
    const accounts = await db.select({ email: users.email }).from(users).where(eq(users.canonicalPersonId, party.canonicalPersonId));
    for (const account of accounts) add(account.email);
    const aliases = await db.select({ email: verifiedLoginAliases.normalizedVerifiedEmail }).from(verifiedLoginAliases)
      .where(and(eq(verifiedLoginAliases.canonicalPersonId, party.canonicalPersonId), isNotNull(verifiedLoginAliases.normalizedVerifiedEmail)));
    for (const alias of aliases) add(alias.email);
  }
  return Array.from(emails);
}

async function latestAcceptanceAt(db: Db, facts: RequestFacts): Promise<Date | null> {
  const rows = await db.select({ createdAt: referralTransitionEvents.createdAt, actorUserId: referralTransitionEvents.actorUserId })
    .from(referralTransitionEvents)
    .where(and(
      eq(referralTransitionEvents.referralRequestId, facts.id),
      inArray(referralTransitionEvents.action, ["approve", "review"]),
      eq(referralTransitionEvents.resultingStatus, "approved"),
    )).orderBy(desc(referralTransitionEvents.id)).limit(5);
  const chosen = facts.referrerId === null ? rows[0] : rows.find(row => row.actorUserId === facts.referrerId) ?? rows[0];
  const createdAt = chosen?.createdAt;
  return createdAt instanceof Date && Number.isFinite(createdAt.getTime()) ? createdAt : null;
}

async function buildReceiptContext(db: Db, facts: RequestFacts, acceptedAt: Date, now: Date): Promise<AtsReceiptContext | null> {
  const jobUrl = facts.targetRoleUrl ? canonicalJobUrl(facts.targetRoleUrl) : null;
  if (!jobUrl || facts.referrerId === null) return null;
  const family = await resolveListedCompanyDomainFamily(db, facts.company);
  const companyDomainsList = Array.from(new Set([facts.company.trim().toLowerCase(), ...family.domains.map(domain => domain.trim().toLowerCase())]))
    .filter(domain => /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain));
  const candidateEmails = await participantVerifiedEmails(db, facts.jobSeekerId);
  const referrerEmails = await participantVerifiedEmails(db, facts.referrerId);
  if (!companyDomainsList.length || !candidateEmails.length || !referrerEmails.length) return null;
  const parsed = atsReceiptContextSchema.safeParse({
    companyDomains: companyDomainsList.slice(0, 100),
    candidateEmails: candidateEmails.slice(0, 100),
    referrerEmails: referrerEmails.slice(0, 100),
    jobUrl,
    acceptedAt: acceptedAt.toISOString(),
    now: now.toISOString(),
  });
  return parsed.success ? parsed.data : null;
}

function recordFromRow(row: ProofRow): AtsReferralProofRecord {
  return atsReferralProofRecordSchema.parse({
    verified: true, provider: row.provider, headerTimestamp: row.headerTimestamp.toISOString(), messageIdDigest: row.messageIdDigest,
  });
}

function statusFromRecord(record: AtsReferralProofRecord): AtsReferralProofStatus {
  return atsReferralProofStatusSchema.parse({ state: "confirmed_from_ats_receipt", provider: record.provider, headerTimestamp: record.headerTimestamp });
}

async function readProofForRequest(db: Db, requestId: number): Promise<AtsReferralProofRecord | null> {
  const row = (await db.select().from(atsReferralProofs).where(eq(atsReferralProofs.referralRequestId, requestId)).limit(1))[0];
  return row ? recordFromRow(row) : null;
}

type PersistOutcome = { outcome: "stored" | "existing" | "digest_used" | "not_accepted"; record?: AtsReferralProofRecord };

async function persistProof(db: Db, requestId: number, record: AtsReferralProofRecord, now: Date): Promise<PersistOutcome> {
  try {
    return await db.transaction(async tx => {
      const locked = (await tx.select({ id: referralRequests.id, status: referralRequests.status, jobSeekerId: referralRequests.jobSeekerId })
        .from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1).for("update"))[0];
      if (!locked || !isPostApprovalReferralStatus(String(locked.status))) return { outcome: "not_accepted" as const };
      const current = (await tx.select().from(atsReferralProofs).where(eq(atsReferralProofs.referralRequestId, requestId)).limit(1))[0];
      if (current) return { outcome: "existing" as const, record: recordFromRow(current) };
      const digestOwner = (await tx.select({ id: atsReferralProofs.id }).from(atsReferralProofs)
        .where(eq(atsReferralProofs.messageIdDigest, record.messageIdDigest)).limit(1))[0];
      if (digestOwner) return { outcome: "digest_used" as const };
      await tx.insert(atsReferralProofs).values({
        referralRequestId: requestId, verified: true, provider: record.provider,
        headerTimestamp: new Date(record.headerTimestamp), messageIdDigest: record.messageIdDigest, createdAt: now,
      });
      return { outcome: "stored" as const, record };
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const existing = await readProofForRequest(db, requestId);
    return existing ? { outcome: "existing", record: existing } : { outcome: "digest_used" };
  }
}

// ---------------------------------------------------------------------------
// Shared receipt service: the person's routes and the agent routes
// (AGENT-ACT-ats-proof, D-443 (2)) call the same owner scope, block check,
// accepted-request rule, verifier, digest uniqueness and four-field record.
// ---------------------------------------------------------------------------

/** A closed HTTP-level failure with the person's plain message and status. */
export class AtsProofServiceError extends Error {
  constructor(readonly status: 404 | 503, message: string) {
    super(message);
    this.name = "AtsProofServiceError";
  }
}

export type AtsProofServiceOptions = {
  resolveTxt?: DnsTxtResolver;
  timeoutMs?: number;
  now?: () => Date;
};

/** Closed upload result: the verified status view, a closed refusal, or a typed HTTP error. */
export type AtsProofUploadResult =
  | { outcome: "verified"; status: AtsReferralProofStatus }
  | { outcome: "refusal"; reason: string; status: 422 | 503 }
  | { outcome: "error"; status: 400 | 404 | 409 | 413 | 503; error: string };

async function requireAtsProofDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}

/** Reads the status view for the grant owner's own (or the referrer's) accepted, reported request. */
export async function readAtsProofStatus(userId: number, requestId: number): Promise<AtsReferralProofStatus> {
  let blocked = false;
  try { blocked = await isBlocked(userId, requestId); }
  catch { throw new AtsProofServiceError(503, "This referral request is unavailable right now"); }
  if (blocked) throw new AtsProofServiceError(404, "This referral request is not available");
  const db = await requireAtsProofDb();
  const facts = await loadRequestFacts(db, requestId);
  const participant = facts && (facts.jobSeekerId === userId || facts.referrerId === userId);
  if (!facts || !participant || !isPostApprovalReferralStatus(facts.status) || !REPORTED_SUBMITTED_STATUSES.has(facts.status)) {
    throw new AtsProofServiceError(404, "This receipt status is not available");
  }
  const proof = await readProofForRequest(db, requestId);
  return proof ? statusFromRecord(proof) : atsReferralProofStatusSchema.parse({ state: "reported_by_referrer" });
}

/** Verifies and stores the seeker's original .eml receipt on the grant owner's own accepted request. */
export async function uploadAtsProofReceipt(
  userId: number,
  requestId: number,
  bytes: Uint8Array,
  options: AtsProofServiceOptions = {},
): Promise<AtsProofUploadResult> {
  if (bytes.length === 0) return { outcome: "error", status: 400, error: "Upload an ATS email receipt (.eml)" };
  if (bytes.length > MAX_ATS_RECEIPT_BYTES) return { outcome: "error", status: 413, error: "That email is too large" };
  let blocked = false;
  try { blocked = await isBlocked(userId, requestId); }
  catch { return { outcome: "error", status: 503, error: "This referral request is unavailable right now" }; }
  if (blocked) return { outcome: "error", status: 404, error: "This referral request is not available" };
  const db = await requireAtsProofDb();
  const facts = await loadRequestFacts(db, requestId);
  // Only the request's own seeker (the candidate who received the ATS email) may upload, on an accepted request.
  if (!facts || facts.jobSeekerId !== userId || facts.referrerId === null || !isPostApprovalReferralStatus(facts.status)) {
    return { outcome: "error", status: 404, error: "This referral request is not available" };
  }
  const acceptedAt = await latestAcceptanceAt(db, facts);
  if (!acceptedAt) return { outcome: "error", status: 409, error: "This referral has not been accepted yet" };
  const at = (options.now ?? (() => new Date()))();
  const context = await buildReceiptContext(db, facts, acceptedAt, at);
  if (!context) return { outcome: "error", status: 400, error: "We could not check a receipt for this referral request" };
  const assessment = await assessUploadedAtsReceipt(Buffer.from(bytes), context, { resolveTxt: options.resolveTxt, timeoutMs: options.timeoutMs });
  if (!assessment.verified) {
    return { outcome: "refusal", reason: assessment.reason, status: assessment.reason === "verification_unavailable" ? 503 : 422 };
  }
  const persisted = await persistProof(db, requestId, assessment.record, at);
  if (persisted.outcome === "digest_used" || persisted.outcome === "not_accepted" || !persisted.record) {
    return { outcome: "error", status: 409, error: "This receipt cannot be used for this referral" };
  }
  return { outcome: "verified", status: statusFromRecord(persisted.record) };
}

/** The seeker-scoped receipt service both the person's routes and the agent routes share. */
export function createAtsProofService(options: AtsProofServiceOptions = {}): {
  status: (userId: number, requestId: number) => Promise<AtsReferralProofStatus>;
  upload: (userId: number, requestId: number, bytes: Uint8Array) => Promise<AtsProofUploadResult>;
} {
  return {
    status: (userId, requestId) => readAtsProofStatus(userId, requestId),
    upload: (userId, requestId, bytes) => uploadAtsProofReceipt(userId, requestId, bytes, options),
  };
}

// ---------------------------------------------------------------------------
// Routes: GET status / POST bounded .eml upload
// ---------------------------------------------------------------------------

export type AtsProofRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  enabled?: () => boolean;
  resolveTxt?: DnsTxtResolver;
  timeoutMs?: number;
  now?: () => Date;
};

function isBlocked(userId: number, requestId: number): Promise<boolean> {
  return getBlockedRequestIds(userId, [requestId]).then(ids => ids.has(requestId));
}

function invalidRequestId(req: Request): number | null {
  const id = Number(req.params.requestId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function registerAtsReferralProofRoutes(app: Express, deps: AtsProofRouteDeps): void {
  const enabled = deps.enabled ?? (() => ATS_RECEIPT_PROOF_ENABLED);
  const now = deps.now ?? (() => new Date());
  const service = createAtsProofService({ resolveTxt: deps.resolveTxt, timeoutMs: deps.timeoutMs, now });
  // Bounded raw bytes only; the entity-too-large error becomes a closed 413 before any identity or DB read.
  const parser = express.raw({ type: () => true, limit: MAX_ATS_RECEIPT_BYTES });
  const rawBody = (req: Request, res: Response, next: NextFunction) => {
    parser(req, res, error => {
      if (error) {
        const tooLarge = typeof error === "object" && error !== null && "type" in error && (error as { type?: unknown }).type === "entity.too.large";
        return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "That email is too large" : "Upload an ATS email receipt (.eml)" });
      }
      next();
    });
  };
  app.get(atsProofPathPattern(), async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view this receipt status" });
      const requestId = invalidRequestId(req);
      if (requestId === null) return res.status(400).json({ error: "Invalid referral request" });
      return res.json(await service.status(identity.account.id, requestId));
    } catch (error) {
      if (error instanceof AtsProofServiceError) return res.status(error.status).json({ error: error.message });
      console.error("[ats-proof] status failed", { reason: "status_failed" });
      return res.status(500).json({ error: "We could not load the ATS receipt status" });
    }
  });
  app.post(atsProofPathPattern(), rawBody, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to check an ATS receipt" });
      const requestId = invalidRequestId(req);
      if (requestId === null) return res.status(400).json({ error: "Invalid referral request" });
      const body: unknown = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) return res.status(400).json({ error: "Upload an ATS email receipt (.eml)" });
      if (body.length > MAX_ATS_RECEIPT_BYTES) return res.status(413).json({ error: "That email is too large" });
      const result = await service.upload(identity.account.id, requestId, body);
      if (result.outcome === "verified") return res.json(result.status);
      if (result.outcome === "refusal") return res.status(result.status).json({ verified: false, reason: result.reason });
      return res.status(result.status).json({ error: result.error });
    } catch {
      // Fixed metadata only: raw email bytes, addresses and driver errors never reach logs or responses.
      console.error("[ats-proof] upload failed", { reason: "upload_failed" });
      return res.status(500).json({ error: "We could not check this ATS receipt. Try again." });
    }
  });
}

function atsProofPathPattern(): string {
  return `/api/company-referrals/:requestId${ATS_RECEIPT_SUFFIX}`;
}
