// PRIVACY-erasure-recovery: the temporary recipient envelope, fixed notice template and scoped delivery adapter.
//
// The completion address is the last verified email captured before identity removal. It lives only in the
// receipt as a short-lived AES-256-GCM envelope (24 h, never extended), is never stored in the resolution,
// activities or admin projections, and is purged before the workflow can report completion. Only the fixed
// completion notice is sent through this adapter; other transactional email paths are unchanged.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { ERASURE_COMPLETE_EMAIL } from "../shared/privacyErasure";
import type { ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";
import { createResendSender, createZeptoMailSender, type TransactionalEmailResult } from "./emailDelivery";

export const ERASURE_RECIPIENT_MAX_CHARACTERS = 320;
export const ERASURE_RECIPIENT_MAX_BYTES = 1_280;
export const ERASURE_NOTICE_TEMPLATE_VERSION = "erasure-complete-v1";
export const ERASURE_RECIPIENT_ALGORITHM = "A256GCM";
/** The dedicated key ring (never derived from session or OTP secrets). Blank fails closed. */
export const ERASURE_RECOVERY_KEY_RING_ENV = "ERASURE_RECOVERY_KEY_RING";

export class ErasureRecoveryKeyRingError extends Error {
  constructor(message: string) { super(message); this.name = "ErasureRecoveryKeyRingError"; }
}
export class ErasureRecipientEnvelopeError extends Error {
  constructor() { super("The temporary recipient envelope could not be authenticated"); this.name = "ErasureRecipientEnvelopeError"; }
}

export type ErasureRecoveryKeyRing = {
  readonly activeKeyId: string;
  readonly keys: ReadonlyMap<string, Buffer>;
};

const base64Key = z.string().regex(/^[A-Za-z0-9+/]{43}=$/, "Use a base64-encoded 32-byte key").refine(value => {
  const bytes = Buffer.from(value, "base64");
  return bytes.length === 32 && bytes.toString("base64") === value;
}, "Use a canonical base64-encoded 32-byte key");
const keyRingSchema = z.strictObject({ active: base64Key, retained: z.array(base64Key).max(32).default([]) });

const sha256Hex = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const keyIdOf = (key: Buffer) => sha256Hex(key);

/** Parses the explicit active key plus retained decrypt-only keys, indexed by SHA-256 fingerprint. */
export function parseErasureRecoveryKeyRing(raw: string | undefined): ErasureRecoveryKeyRing {
  if (!raw || !raw.trim()) throw new ErasureRecoveryKeyRingError("The erasure recovery key ring is not configured");
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new ErasureRecoveryKeyRingError("The erasure recovery key ring is not valid JSON"); }
  const parsed = keyRingSchema.safeParse(json);
  if (!parsed.success) throw new ErasureRecoveryKeyRingError("The erasure recovery key ring is invalid");
  const keys = new Map<string, Buffer>();
  for (const encoded of [parsed.data.active, ...parsed.data.retained]) {
    const bytes = Buffer.from(encoded, "base64");
    const id = keyIdOf(bytes);
    if (!keys.has(id)) keys.set(id, bytes);
  }
  return { activeKeyId: keyIdOf(Buffer.from(parsed.data.active, "base64")), keys };
}

export function erasureRecoveryKeyRingFromEnv(): ErasureRecoveryKeyRing {
  return parseErasureRecoveryKeyRing(process.env.ERASURE_RECOVERY_KEY_RING);
}

/** Test-only helper: builds a ring from explicit 32-byte keys (the active one first). */
export function createErasureRecoveryKeyRing(active: Buffer, retained: readonly Buffer[] = []): ErasureRecoveryKeyRing {
  if (active.length !== 32 || retained.some(key => key.length !== 32)) throw new ErasureRecoveryKeyRingError("Every key must be exactly 32 bytes");
  const keys = new Map<string, Buffer>();
  for (const key of [active, ...retained]) if (!keys.has(keyIdOf(key))) keys.set(keyIdOf(key), key);
  return { activeKeyId: keyIdOf(active), keys };
}

/** Canonical scope digest binding the envelope to the authoritative subject captured at creation. */
export function erasureRecoveryScopeDigest(subject: ErasureRecoveryReceipt["subject"]): string {
  return sha256Hex(JSON.stringify({ accountIds: [...subject.accountIds], personId: subject.personId, userId: subject.userId }));
}

/** AAD binds the version, request, canonical scope, notice key, key fingerprint and capture/expiry window. */
export function erasureRecipientAad(input: {
  requestId: number; subject: ErasureRecoveryReceipt["subject"]; noticeKey: string; keyId: string; capturedAt: string; expiresAt: string;
}): Buffer {
  return Buffer.from(JSON.stringify({
    capturedAt: input.capturedAt, expiresAt: input.expiresAt, keyId: input.keyId, noticeKey: input.noticeKey,
    requestId: input.requestId, scopeDigest: erasureRecoveryScopeDigest(input.subject), v: 2,
  }), "utf8");
}

function assertRecipientLength(address: string): void {
  if (address.length === 0) throw new ErasureRecipientEnvelopeError();
  if (Array.from(address).length > ERASURE_RECIPIENT_MAX_CHARACTERS || Buffer.byteLength(address, "utf8") > ERASURE_RECIPIENT_MAX_BYTES) {
    throw new ErasureRecipientEnvelopeError();
  }
}

export function encryptErasureRecipient(input: {
  address: string; requestId: number; subject: ErasureRecoveryReceipt["subject"]; noticeKey: string;
  capturedAt: string; expiresAt: string; keyRing: ErasureRecoveryKeyRing;
}): Extract<ErasureRecoveryReceipt["recipient"], { state: "encrypted" }> {
  assertRecipientLength(input.address);
  const keyId = input.keyRing.activeKeyId;
  const key = input.keyRing.keys.get(keyId);
  if (!key) throw new ErasureRecoveryKeyRingError("The active erasure recovery key is missing");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(erasureRecipientAad({ ...input, keyId }));
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(input.address, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  if (ciphertext.length > ERASURE_RECIPIENT_MAX_BYTES) throw new ErasureRecipientEnvelopeError();
  return {
    state: "encrypted", capturedAt: input.capturedAt, expiresAt: input.expiresAt, algorithm: ERASURE_RECIPIENT_ALGORITHM,
    keyId, iv: iv.toString("hex"), tag: tag.toString("hex"), ciphertext: ciphertext.toString("hex"),
  };
}

/** Authenticates the envelope and returns the last verified address. Never logs envelope values or the address. */
export function decryptErasureRecipient(receipt: Pick<ErasureRecoveryReceipt, "requestId" | "subject" | "notice" | "recipient">, keyRing: ErasureRecoveryKeyRing): string {
  const recipient = receipt.recipient;
  if (recipient.state !== "encrypted" || recipient.algorithm !== ERASURE_RECIPIENT_ALGORITHM) throw new ErasureRecipientEnvelopeError();
  const key = keyRing.keys.get(recipient.keyId);
  if (!key) throw new ErasureRecipientEnvelopeError();
  try {
    const iv = Buffer.from(recipient.iv, "hex");
    const tag = Buffer.from(recipient.tag, "hex");
    const ciphertext = Buffer.from(recipient.ciphertext, "hex");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) throw new ErasureRecipientEnvelopeError();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(erasureRecipientAad({ requestId: receipt.requestId, subject: receipt.subject, noticeKey: receipt.notice.key, keyId: recipient.keyId, capturedAt: recipient.capturedAt, expiresAt: recipient.expiresAt }));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const address = plaintext.toString("utf8");
    assertRecipientLength(address);
    return address;
  } catch (error) {
    if (error instanceof ErasureRecipientEnvelopeError) throw error;
    throw new ErasureRecipientEnvelopeError();
  }
}

/** Digest binds the notice key, template version and exact fixed body, never the address. */
export function erasureNoticeMessageDigest(key: string): string {
  return sha256Hex(JSON.stringify({
    key, lines: [...ERASURE_COMPLETE_EMAIL.lines], subject: ERASURE_COMPLETE_EMAIL.subject,
    template: ERASURE_NOTICE_TEMPLATE_VERSION, v: 2,
  }));
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);
export function erasureNoticeHtml(): string {
  return ERASURE_COMPLETE_EMAIL.lines.map(line => `<p>${escapeHtml(line)}</p>`).join("");
}
export function erasureNoticeContent() {
  return { subject: ERASURE_COMPLETE_EMAIL.subject, html: erasureNoticeHtml(), text: ERASURE_COMPLETE_EMAIL.lines.join("\n") };
}

export type ErasureNoticeProvider = "zeptomail" | "resend";
export type ErasureNoticeObservation = {
  readonly outcome: "accepted" | "not_accepted" | "uncertain";
  /** Canonical ISO-8601 millisecond timestamp. */
  readonly observedAt: string;
  /** Required for conclusive answers; absent for `uncertain`. */
  readonly evidenceDigest?: string;
};
export type ErasureNoticeDispatchInput = {
  readonly key: string; readonly provider: ErasureNoticeProvider; readonly to: string;
  readonly subject: string; readonly html: string; readonly text: string; readonly messageDigest: string;
};
export type ErasureNoticeAdapter = {
  readonly provider: ErasureNoticeProvider;
  dispatch(input: ErasureNoticeDispatchInput): Promise<ErasureNoticeObservation>;
  reconcile(input: { readonly key: string; readonly messageDigest: string; readonly observedAt: Date }): Promise<ErasureNoticeObservation>;
};
export type ErasureNoticeDelivery = {
  chooseProvider(): ErasureNoticeProvider;
  adapter(provider: ErasureNoticeProvider): ErasureNoticeAdapter;
};

/** Evidence digest bound to the provider, notice key and conclusive outcome only (never the address). */
export function erasureNoticeEvidenceDigest(input: {
  provider: ErasureNoticeProvider; key: string; outcome: "accepted" | "not_accepted";
  providerStatus?: number | null; providerRequestId?: string | null; reason?: string | null;
}): string {
  return sha256Hex(JSON.stringify({
    key: input.key, kind: "erasure-notice-evidence", outcome: input.outcome, provider: input.provider,
    providerRequestId: input.providerRequestId ?? null, providerStatus: input.providerStatus ?? null, reason: input.reason ?? null,
  }));
}

const observedNow = (at: Date = new Date()) => at.toISOString();

type DeliveryClassificationInput = { sent: boolean; reason?: string; providerStatus?: number; requestId?: string };

/** Conclusive only on explicit provider rejection; timeouts, 408/429, 5xx and unknown answers stay uncertain. */
function classifyDelivery(provider: ErasureNoticeProvider, key: string, result: DeliveryClassificationInput, at: Date): ErasureNoticeObservation {
  const status = result.providerStatus;
  if (result.sent) return { outcome: "accepted", observedAt: observedNow(at), evidenceDigest: erasureNoticeEvidenceDigest({ provider, key, outcome: "accepted", providerStatus: status, providerRequestId: result.requestId }) };
  if (result.reason === "not_configured" || result.reason === "suppressed") {
    return { outcome: "not_accepted", observedAt: observedNow(at), evidenceDigest: erasureNoticeEvidenceDigest({ provider, key, outcome: "not_accepted", reason: result.reason }) };
  }
  if (result.reason === "delivery_failed" && status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { outcome: "not_accepted", observedAt: observedNow(at), evidenceDigest: erasureNoticeEvidenceDigest({ provider, key, outcome: "not_accepted", providerStatus: status, reason: result.reason }) };
  }
  return { outcome: "uncertain", observedAt: observedNow(at) };
}

export type ErasureNoticeDeliveryOptions = {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  /** Optional provider-documented reconciliation lookup; without one every unknown outcome stays uncertain. */
  reconcile?: (provider: ErasureNoticeProvider, input: { key: string; messageDigest: string }) => Promise<{ outcome: ErasureNoticeObservation["outcome"]; evidenceDigest?: string }>;
  now?: () => Date;
};

/** Picks one provider from configuration before first dispatch and never falls back to the other provider. */
export function createErasureNoticeDelivery(options: ErasureNoticeDeliveryOptions = {}): ErasureNoticeDelivery {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const zeptoConfigured = Boolean(env.ZEPTOMAIL_API_KEY && (env.ZEPTOMAIL_FROM_EMAIL || env.ERROR_ALERT_FROM_EMAIL));
  const resendConfigured = Boolean(env.RESEND_API_KEY && env.ERROR_ALERT_FROM_EMAIL);
  const chosen: ErasureNoticeProvider = zeptoConfigured ? "zeptomail" : resendConfigured ? "resend" : "zeptomail";
  const senders: Record<ErasureNoticeProvider, (input: { to: string; subject: string; html?: string; text: string }) => Promise<TransactionalEmailResult>> = {
    zeptomail: createZeptoMailSender({ fetchImpl, env }), resend: createResendSender({ fetchImpl, env }),
  };
  const adapterFor = (provider: ErasureNoticeProvider): ErasureNoticeAdapter => ({
    provider,
    async dispatch(input) {
      let result: TransactionalEmailResult;
      try { result = await senders[provider]({ to: input.to, subject: input.subject, html: input.html, text: input.text }); }
      catch { return { outcome: "uncertain", observedAt: observedNow(now()) }; }
      return classifyDelivery(provider, input.key, result, now());
    },
    async reconcile(input) {
      if (!options.reconcile) return { outcome: "uncertain", observedAt: observedNow(now()) };
      try {
        const result = await options.reconcile(provider, { key: input.key, messageDigest: input.messageDigest });
        const at = observedNow(now());
        if (result.outcome === "uncertain") return { outcome: "uncertain", observedAt: at };
        if (result.outcome === "accepted") {
          return { outcome: "accepted", observedAt: at, evidenceDigest: result.evidenceDigest ?? erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "accepted" }) };
        }
        return { outcome: "not_accepted", observedAt: at, evidenceDigest: result.evidenceDigest ?? erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "not_accepted" }) };
      } catch { return { outcome: "uncertain", observedAt: observedNow(now()) }; }
    },
  });
  const adapters = new Map<ErasureNoticeProvider, ErasureNoticeAdapter>();
  return {
    chooseProvider: () => chosen,
    adapter(provider) {
      const existing = adapters.get(provider);
      if (existing) return existing;
      const created = adapterFor(provider);
      adapters.set(provider, created);
      return created;
    },
  };
}

/** Test/route-injected sender adapter. Maps a boolean sender to the same conclusive rules. */
export function createInjectedSendEmailDelivery(
  sendEmail: (input: { to: string; subject: string; html: string }) => Promise<{ sent: boolean; reason?: string; providerStatus?: number; requestId?: string }>,
  provider: ErasureNoticeProvider = "zeptomail",
): ErasureNoticeDelivery {
  const adapter: ErasureNoticeAdapter = {
    provider,
    async dispatch(input) {
      try {
        const result = await sendEmail({ to: input.to, subject: input.subject, html: input.html });
        const at = new Date();
        if (result.sent) return { outcome: "accepted", observedAt: observedNow(at), evidenceDigest: erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "accepted", providerStatus: result.providerStatus, providerRequestId: result.requestId }) };
        if (result.reason === undefined) {
          return { outcome: "not_accepted", observedAt: observedNow(at), evidenceDigest: erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "not_accepted", providerStatus: result.providerStatus, reason: "not_accepted" }) };
        }
        return classifyDelivery(provider, input.key, { sent: false, reason: result.reason, providerStatus: result.providerStatus, requestId: result.requestId }, at);
      } catch { return { outcome: "uncertain", observedAt: observedNow() }; }
    },
    async reconcile() { return { outcome: "uncertain", observedAt: observedNow() }; },
  };
  return { chooseProvider: () => provider, adapter: () => adapter };
}
