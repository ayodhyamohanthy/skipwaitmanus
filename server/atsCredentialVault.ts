// ATS-EMPLOYER-store (D-179, D-553): AES-256-GCM vault for employer ATS credentials. The
// server-only ATS_CREDENTIALS_KEY is a 32-byte key (64 hex or base64/base64url); every seal uses
// a fresh 12-byte nonce and optional associated data, and every failure is a closed error code
// that never echoes the secret, ciphertext or key.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const ATS_CREDENTIALS_KEY_ENV = "ATS_CREDENTIALS_KEY";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export type AtsCredentialVaultErrorCode = "not_configured" | "invalid_key" | "seal_failed" | "open_failed";

export class AtsCredentialVaultError extends Error {
  readonly code: AtsCredentialVaultErrorCode;
  constructor(code: AtsCredentialVaultErrorCode) {
    super(code);
    this.name = "AtsCredentialVaultError";
    this.code = code;
  }
}

function decodeBase64(value: string): Buffer | null {
  if (!value || !BASE64.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.toString("base64") === value ? bytes : null;
}

function decodeBase64Url(value: string): Buffer | null {
  if (!value || !BASE64URL.test(value)) return null;
  const normal = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normal + "=".repeat((4 - (normal.length % 4)) % 4);
  return decodeBase64(padded);
}

/** Parses a 32-byte key from 64 hex characters, standard base64 or base64url; null when malformed. */
export function parseAtsCredentialsKey(value: string | undefined): Buffer | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  if (trimmed.length > 64) return null;
  const standard = decodeBase64(trimmed);
  if (standard) return standard.length === KEY_BYTES ? standard : null;
  const url = decodeBase64Url(trimmed);
  return url && url.length === KEY_BYTES ? url : null;
}

export type AtsCredentialVault = {
  isConfigured(): boolean;
  seal(plaintext: string, aad?: string): string;
  open(ciphertext: string, aad?: string): string;
};

export function createAtsCredentialVault(options: { env?: Record<string, string | undefined>; key?: string | Buffer } = {}): AtsCredentialVault {
  function activeKey(): Buffer {
    if (options.key !== undefined) {
      if (Buffer.isBuffer(options.key)) {
        if (options.key.length !== KEY_BYTES) throw new AtsCredentialVaultError("invalid_key");
        return Buffer.from(options.key);
      }
      const parsed = parseAtsCredentialsKey(options.key);
      if (!parsed) throw new AtsCredentialVaultError("invalid_key");
      return parsed;
    }
    const source = options.env ?? process.env;
    const raw = source[ATS_CREDENTIALS_KEY_ENV];
    if (typeof raw !== "string" || !raw.trim()) throw new AtsCredentialVaultError("not_configured");
    const parsed = parseAtsCredentialsKey(raw);
    if (!parsed) throw new AtsCredentialVaultError("invalid_key");
    return parsed;
  }

  return {
    isConfigured() {
      try { activeKey(); return true; } catch { return false; }
    },
    seal(plaintext, aad = "") {
      const key = activeKey();
      if (typeof plaintext !== "string" || typeof aad !== "string") throw new AtsCredentialVaultError("seal_failed");
      try {
        const iv = randomBytes(IV_BYTES);
        const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
        if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
        const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
        const payload = Buffer.concat([encrypted, cipher.getAuthTag()]);
        return `v1:${iv.toString("base64")}:${payload.toString("base64")}`;
      } catch {
        throw new AtsCredentialVaultError("seal_failed");
      }
    },
    open(ciphertext, aad = "") {
      const key = activeKey();
      if (typeof ciphertext !== "string" || typeof aad !== "string") throw new AtsCredentialVaultError("open_failed");
      try {
        const parts = ciphertext.split(":");
        if (parts.length !== 3 || parts[0] !== "v1") throw new AtsCredentialVaultError("open_failed");
        const iv = decodeBase64(parts[1] ?? "");
        const payload = decodeBase64(parts[2] ?? "");
        if (!iv || !payload || iv.length !== IV_BYTES || payload.length < TAG_BYTES + 1) throw new AtsCredentialVaultError("open_failed");
        const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
        if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
        decipher.setAuthTag(payload.subarray(-TAG_BYTES));
        return Buffer.concat([decipher.update(payload.subarray(0, -TAG_BYTES)), decipher.final()]).toString("utf8");
      } catch (error) {
        if (error instanceof AtsCredentialVaultError) throw error;
        throw new AtsCredentialVaultError("open_failed");
      }
    },
  };
}
