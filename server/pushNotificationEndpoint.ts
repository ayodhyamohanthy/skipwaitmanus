// PUSH-backend (D-427/D-435, §4.1–§4.2): zero-body VAPID transport, endpoint
// validation, envelope encryption and response classification. No payload
// encryption, no p256dh/auth storage, no new package: ES256 uses installed
// `jose`, the public-DNS pin reuses `jobLinkPreview.pinnedDispatcher`, and
// endpoint material is sealed with native AES-256-GCM.
import { createCipheriv, createDecipheriv, createECDH, createHash, randomBytes } from "node:crypto";
import { fetch as undiciFetch } from "undici";
import { importJWK, SignJWT, type JWK } from "jose";
import {
  PUSH_ENDPOINT_ORIGINS, pushStateSchema, WEB_PUSH_ENABLED, MAX_PUSH_GENERATION,
  type PushState,
} from "../shared/pushNotifications";
import { pinnedDispatcher } from "./jobLinkPreview";

export const PUSH_VAPID_CONTACT = "https://skipwait.me/contact";
export const PUSH_VAPID_MAX_TTL_SECONDS = 12 * 60 * 60;
export const PUSH_HTTP_TIMEOUT_MS = 5_000;
export const PUSH_TTL_SECONDS = 60;
export const PUSH_ENDPOINT_ENVELOPE_VERSION = 1;
export const PUSH_ENCRYPTION_KEY_BYTES = 32;
export const PUSH_ENDPOINT_ENVELOPE_MAX_BYTES = 4096;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const b64urlPattern = /^[A-Za-z0-9_-]+$/;

export type PushUnavailableReason = "disabled" | "configuration_unavailable";

export type PushReadyConfig = {
  state: "ready";
  publicKey: string;
  vapidKeyId: string;
  signingKey: Awaited<ReturnType<typeof importJWK>>;
  encryptionKey: Buffer;
  encryptionKeyFingerprint: string;
};
export type PushRuntimeConfig = { state: "unavailable"; reason: PushUnavailableReason } | PushReadyConfig;

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function decodeBase64Url(value: string): Buffer | null {
  if (!value || !b64urlPattern.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  try {
    const bytes = Buffer.from(padded, "base64");
    return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === value ? bytes : null;
  } catch {
    return null;
  }
}

function decodeEncryptionKey(value: string): Buffer | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  const bytes = decodeBase64Url(trimmed);
  if (bytes) return bytes.length === PUSH_ENCRYPTION_KEY_BYTES ? bytes : null;
  try {
    const standard = Buffer.from(trimmed, "base64");
    return standard.length === PUSH_ENCRYPTION_KEY_BYTES ? standard : null;
  } catch {
    return null;
  }
}

/** Deterministic public key identifier: SHA-256 of the canonical 65-octet point. */
export function vapidKeyIdOf(publicKey: string): string {
  const bytes = decodeBase64Url(publicKey);
  if (!bytes) throw new Error("Invalid VAPID public key");
  return sha256Hex(bytes);
}

/** W3C Push API §§7.1/7.2, RFC 8292 §3.2: canonical 65-octet uncompressed P-256 point. */
export function validateVapidPublicKey(publicKey: string): boolean {
  if (publicKey.length !== 87) return false;
  try {
    return pushStateSchema.safeParse({ version: 1, state: "available", publicKey, vapidKeyId: vapidKeyIdOf(publicKey) }).success;
  } catch {
    return false;
  }
}

function publicKeyCoordinates(publicKey: string): { x: string; y: string } | null {
  const bytes = decodeBase64Url(publicKey);
  if (!bytes || bytes.length !== 65 || bytes[0] !== 4) return null;
  const b64 = (part: Buffer) => part.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { x: b64(bytes.subarray(1, 33)), y: b64(bytes.subarray(33, 65)) };
}

/**
 * Reads the declared push configuration. Missing or malformed keys fail closed
 * for enabled push only (`configuration_unavailable`); the off baseline always
 * reports `disabled` and never touches secrets.
 */
export async function readPushConfig(
  source: Record<string, string | undefined> = process.env,
  switchOn: boolean = WEB_PUSH_ENABLED,
): Promise<PushRuntimeConfig> {
  if (!switchOn) return { state: "unavailable", reason: "disabled" };
  const publicKey = source.PUSH_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = source.PUSH_VAPID_PRIVATE_KEY?.trim() ?? "";
  const encryptionRaw = source.PUSH_ENDPOINT_ENCRYPTION_KEY?.trim() ?? "";
  if (!publicKey || !privateKey || !encryptionRaw) return { state: "unavailable", reason: "configuration_unavailable" };
  if (!validateVapidPublicKey(publicKey)) return { state: "unavailable", reason: "configuration_unavailable" };
  const coordinates = publicKeyCoordinates(publicKey);
  const d = decodeBase64Url(privateKey);
  if (!coordinates || !d || d.length !== 32) return { state: "unavailable", reason: "configuration_unavailable" };
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(d);
    const derived = ecdh.getPublicKey();
    const declared = decodeBase64Url(publicKey);
    if (!declared || !derived.equals(declared)) return { state: "unavailable", reason: "configuration_unavailable" };
  } catch {
    return { state: "unavailable", reason: "configuration_unavailable" };
  }
  const encryptionKey = decodeEncryptionKey(encryptionRaw);
  if (!encryptionKey) return { state: "unavailable", reason: "configuration_unavailable" };
  try {
    const jwk: JWK = { kty: "EC", crv: "P-256", x: coordinates.x, y: coordinates.y, d: privateKey, ext: true };
    const signingKey = await importJWK(jwk, "ES256");
    const unknown = signingKey as unknown;
    if (!unknown || typeof unknown !== "object" || !("type" in unknown) || (unknown as { type?: unknown }).type !== "private") {
      return { state: "unavailable", reason: "configuration_unavailable" };
    }
    return {
      state: "ready",
      publicKey,
      vapidKeyId: vapidKeyIdOf(publicKey),
      signingKey,
      encryptionKey,
      encryptionKeyFingerprint: sha256Hex(encryptionKey),
    };
  } catch {
    return { state: "unavailable", reason: "configuration_unavailable" };
  }
}

export function pushStateOf(config: PushRuntimeConfig): PushState {
  return config.state === "ready"
    ? { version: 1, state: "available", publicKey: config.publicKey, vapidKeyId: config.vapidKeyId }
    : { version: 1, state: "unavailable", reason: config.reason };
}

/**
 * Re-validates an endpoint at the send boundary. Mirrors the shared contract
 * plus the approved-origin check; no DNS or provider call happens here.
 */
export function isApprovedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length > 2048 || endpoint.trim() !== endpoint || !/^[\x21-\x7e]+$/.test(endpoint)) return false;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== ""
      || url.search !== "" || url.hash !== "" || url.pathname.length <= 1 || url.pathname.length > 1800) return false;
    return PUSH_ENDPOINT_ORIGINS.some(origin => origin === `https://${url.hostname}`);
  } catch {
    return false;
  }
}

export function pushEndpointDigest(endpoint: string): string {
  return sha256Hex(endpoint);
}

function envelopeAad(subscriptionId: string, generation: number): Buffer {
  return Buffer.from(`push-endpoint-v1|${subscriptionId}|${generation}`, "utf8");
}

export type PushEndpointEnvelopeInput = { subscriptionId: string; generation: number };

/** Seals an approved endpoint; the AAD binds subscription id and generation. */
export function sealPushEndpoint(endpoint: string, input: PushEndpointEnvelopeInput, encryptionKey: Buffer): Buffer {
  if (!isApprovedPushEndpoint(endpoint)) throw new Error("PUSH_ENDPOINT_INVALID");
  if (!uuidPattern.test(input.subscriptionId)) throw new Error("PUSH_SUBSCRIPTION_INVALID");
  if (!Number.isSafeInteger(input.generation) || input.generation < 1 || input.generation > MAX_PUSH_GENERATION) throw new Error("PUSH_GENERATION_INVALID");
  if (encryptionKey.length !== PUSH_ENCRYPTION_KEY_BYTES) throw new Error("PUSH_ENCRYPTION_KEY_INVALID");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, nonce);
  cipher.setAAD(envelopeAad(input.subscriptionId, input.generation));
  const ciphertext = Buffer.concat([cipher.update(endpoint, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope = Buffer.concat([Buffer.from([PUSH_ENDPOINT_ENVELOPE_VERSION]), nonce, tag, ciphertext]);
  if (envelope.length > PUSH_ENDPOINT_ENVELOPE_MAX_BYTES) throw new Error("PUSH_ENDPOINT_ENVELOPE_TOO_LARGE");
  return envelope;
}

/** Opens a sealed endpoint; null on any malformed, tampered or misbound input. */
export function openPushEndpoint(envelope: Buffer | Uint8Array | null, input: PushEndpointEnvelopeInput, encryptionKey: Buffer): string | null {
  if (!envelope || encryptionKey.length !== PUSH_ENCRYPTION_KEY_BYTES) return null;
  const bytes = Buffer.from(envelope);
  if (bytes.length < 1 + 12 + 16 + 1 || bytes[0] !== PUSH_ENDPOINT_ENVELOPE_VERSION) return null;
  if (!uuidPattern.test(input.subscriptionId) || !Number.isSafeInteger(input.generation) || input.generation < 1) return null;
  try {
    const nonce = bytes.subarray(1, 13);
    const tag = bytes.subarray(13, 29);
    const ciphertext = bytes.subarray(29);
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, nonce);
    decipher.setAAD(envelopeAad(input.subscriptionId, input.generation));
    decipher.setAuthTag(tag);
    const endpoint = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    return isApprovedPushEndpoint(endpoint) ? endpoint : null;
  } catch {
    return null;
  }
}

/** RFC 8292 §2–3: ES256 JWT whose audience is the exact push endpoint origin. */
export async function createVapidAuthorization(input: {
  endpoint: string;
  config: PushReadyConfig;
  nowMs: number;
}): Promise<{ authorization: string; token: string; audience: string; expiresAtSeconds: number }> {
  if (!isApprovedPushEndpoint(input.endpoint)) throw new Error("PUSH_ENDPOINT_INVALID");
  const audience = new URL(input.endpoint).origin;
  const issuedAt = Math.floor(input.nowMs / 1000);
  const expiresAtSeconds = issuedAt + PUSH_VAPID_MAX_TTL_SECONDS;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setAudience(audience)
    .setSubject(PUSH_VAPID_CONTACT)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAtSeconds)
    .sign(input.config.signingKey);
  return { authorization: `vapid t=${token}, k=${input.config.publicKey}`, token, audience, expiresAtSeconds };
}

export const PUSH_MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
export const PUSH_DEFAULT_RETRY_AFTER_MS = 60_000;

/** Parses Retry-After (seconds or HTTP date), bounded to 24 hours. */
export function parseRetryAfterMs(header: string | null | undefined, nowMs: number): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isSafeInteger(seconds) || seconds < 0) return undefined;
    return Math.min(Math.max(seconds * 1000, 1000), PUSH_MAX_RETRY_AFTER_MS);
  }
  const at = Date.parse(trimmed);
  if (!Number.isFinite(at)) return undefined;
  return Math.min(Math.max(at - nowMs, 1000), PUSH_MAX_RETRY_AFTER_MS);
}

export type PushSendResult =
  | { kind: "accepted" }
  | { kind: "endpoint_gone" }
  | { kind: "retryable_rejection"; retryAfterMs: number }
  | { kind: "rejected" }
  | { kind: "configuration_error"; status: number }
  | { kind: "unknown" };

/** Pure response classification; provider bodies are never read or logged. */
export function classifyPushResponse(status: number, retryAfter: string | null | undefined, nowMs: number): PushSendResult {
  if (status === 201) return { kind: "accepted" };
  if (status === 404 || status === 410) return { kind: "endpoint_gone" };
  if (status === 429) return { kind: "retryable_rejection", retryAfterMs: parseRetryAfterMs(retryAfter, nowMs) ?? PUSH_DEFAULT_RETRY_AFTER_MS };
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    const delay = parseRetryAfterMs(retryAfter, nowMs);
    return delay === undefined ? { kind: "unknown" } : { kind: "retryable_rejection", retryAfterMs: delay };
  }
  if (status === 401 || status === 403) return { kind: "configuration_error", status };
  if (status >= 200 && status < 300) return { kind: "unknown" };
  return { kind: "rejected" };
}

export type PushSendOptions = {
  endpoint: string;
  authorization: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
};

/**
 * Sends the empty-body push. Only an allowlisted HTTPS origin is contacted, the
 * public-DNS pin is used for real sends, redirects are never followed, and the
 * provider body is cancelled unread. A thrown network/timeout failure is an
 * ambiguous submission (`unknown`), never a silent retry.
 */
export async function sendZeroBodyPush(options: PushSendOptions): Promise<PushSendResult> {
  if (!isApprovedPushEndpoint(options.endpoint)) return { kind: "rejected" };
  const url = new URL(options.endpoint);
  let dispatcher: Awaited<ReturnType<typeof pinnedDispatcher>> | undefined;
  if (!options.fetchImpl) {
    try {
      dispatcher = await pinnedDispatcher(url.hostname);
    } catch {
      return { kind: "unknown" };
    }
  }
  const doFetch = options.fetchImpl ?? (undiciFetch as unknown as typeof fetch);
  const nowMs = options.nowMs ?? Date.now();
  const timeoutMs = options.timeoutMs ?? PUSH_HTTP_TIMEOUT_MS;
  try {
    const response = await doFetch(options.endpoint, {
      method: "POST",
      redirect: "manual",
      dispatcher,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: options.authorization,
        TTL: String(PUSH_TTL_SECONDS),
        Urgency: "normal",
      },
    } as RequestInit & { dispatcher?: unknown });
    const retryAfter = response.headers?.get?.("retry-after") ?? null;
    void response.body?.cancel?.().catch?.(() => undefined);
    return classifyPushResponse(response.status, retryAfter, nowMs);
  } catch {
    return { kind: "unknown" };
  }
}
