import { z } from "zod";
import { FREE_ALERT_LIMIT } from "./alerts";
import { companySlugSchema } from "./companies";

// ALERTS-referrer-joins (D-455, D-475): released after the composed MySQL digest and one-click unsubscribe proof.
// false is the one-line rollback: every route answers 404 and the hourly sweep does nothing again.
export const ALERTS_DIGEST_ENABLED = true;
export const FREE_SAVED_JOB_ALERT_LIMIT = FREE_ALERT_LIMIT;
export const MAX_DIGEST_JOB_ITEMS = 10;
export const MAX_DIGESTS_PER_PERSON_UTC_DAY = 1;
export const UNSUBSCRIBE_TOKEN_DOMAIN = "seeker-alert-unsub-v1";
export const SEEKER_ALERT_UNSUBSCRIBE_PATH = "/api/seeker-alerts/unsubscribe";
const MAX_TOKEN_LENGTH = 1024;
const tokenPattern = /^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/;
const positiveIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const timestampSchema = z.iso.datetime();
const searchFields = {
  query: z.string().trim().min(2).max(120),
  location: z.string().trim().min(1).max(120).nullable(),
  workMode: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  companySlug: companySlugSchema.nullable(),
};

export const savedJobAlertInputSchema = z.strictObject({
  ...searchFields,
  idempotencyKey: z.uuid(),
});
export const savedJobAlertSchema = z.strictObject({
  id: positiveIdSchema,
  ...searchFields,
  paused: z.boolean(),
  lastMatchedJobId: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  lastSentAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
});
export const unsubscribeTokenPayloadSchema = z.strictObject({
  canonicalPersonId: positiveIdSchema,
  scope: z.union([
    z.literal("all"),
    z.strictObject({ alertKind: z.enum(["company", "job"]), id: positiveIdSchema }),
  ]),
  issuedAt: timestampSchema,
});
/**
 * CRUD wire envelope (pinned by ALERTS-ui for ALERTS-backend; packet "Contract integration notes"):
 *   GET    /api/seeker-job-alerts            -> 200 { alerts } newest first, own canonical person only
 *   POST   /api/seeker-job-alerts  (input)   -> 201 { alert }; the same idempotencyKey replays 200 { alert }
 *   PATCH  /api/seeker-job-alerts/:id { paused } -> 200 { alert }
 *   DELETE /api/seeker-job-alerts/:id        -> 200 { deleted: true, id }
 * Refusals are { error } with a plain sentence the screen shows as-is: 400 invalid input, a search the person
 * already saves (same savedJobSearchKey) or the saved-search limit; 401 signed out; 404 not in this account.
 */
export const SEEKER_JOB_ALERTS_PATH = "/api/seeker-job-alerts";
export const savedJobAlertListResponseSchema = z.strictObject({ alerts: z.array(savedJobAlertSchema) });
export const savedJobAlertResponseSchema = z.strictObject({ alert: savedJobAlertSchema });
export const savedJobAlertPauseInputSchema = z.strictObject({ paused: z.boolean() });
export const savedJobAlertDeleteResponseSchema = z.strictObject({ deleted: z.literal(true), id: positiveIdSchema });

const foldSearchText = (value: string | null) => (value === null ? null : value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase());

/** One key per distinct saved search: case and spacing never make a duplicate, different words always differ. */
export function savedJobSearchKey(search: Pick<SavedJobAlert, "query" | "location" | "workMode" | "companySlug">): string {
  return JSON.stringify([foldSearchText(search.query), foldSearchText(search.location), search.workMode, search.companySlug]);
}
export type SavedJobAlertInput = z.infer<typeof savedJobAlertInputSchema>;
export type SavedJobAlert = z.infer<typeof savedJobAlertSchema>;
export type UnsubscribeTokenPayload = z.infer<typeof unsubscribeTokenPayloadSchema>;

/** Unique receipt keys use the UTC calendar day, never the server's local timezone. */
export function digestUtcDay(nowMs: number): string {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > 8.64e15) throw new Error("Invalid digest clock");
  return new Date(nowMs).toISOString().slice(0, 10);
}

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(body: string): Uint8Array {
  const binary = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (encodeBase64Url(bytes) !== body) throw new Error("Non-canonical token encoding");
  return bytes;
}

async function signingKey(secret: string): Promise<CryptoKey> {
  if (!secret.trim()) throw new Error("A signing secret is required");
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Dedicated authority to unsubscribe only; never an authentication/session token. */
export async function signSeekerAlertUnsubscribeToken(secret: string, payload: UnsubscribeTokenPayload): Promise<string> {
  const value = unsubscribeTokenPayloadSchema.parse(payload);
  const body = encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const message = new TextEncoder().encode(`${UNSUBSCRIBE_TOKEN_DOMAIN}:${body}`);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(secret), message));
  return `${body}.${Array.from(signature, byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** WebCrypto verifies HMAC in the crypto implementation; no early-exit string comparison. */
export async function verifySeekerAlertUnsubscribeToken(secret: string, token: string, nowMs: number): Promise<UnsubscribeTokenPayload | null> {
  if (!secret.trim() || !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > 8.64e15 || token.length > MAX_TOKEN_LENGTH || !tokenPattern.test(token)) return null;
  try {
    const separator = token.indexOf(".");
    const body = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    const signatureBytes = Uint8Array.from({ length: 32 }, (_, index) => Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16));
    const message = new TextEncoder().encode(`${UNSUBSCRIBE_TOKEN_DOMAIN}:${body}`);
    if (!await crypto.subtle.verify("HMAC", await signingKey(secret), signatureBytes, message)) return null;
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64Url(body));
    const parsed = unsubscribeTokenPayloadSchema.safeParse(JSON.parse(decoded));
    if (!parsed.success || Date.parse(parsed.data.issuedAt) > nowMs) return null;
    // An old opt-out remains valid: mailbox clients must never need a login or renewed link.
    return parsed.data;
  } catch {
    return null;
  }
}

export function seekerAlertUnsubscribeHeaders(token: string): { "List-Unsubscribe": string; "List-Unsubscribe-Post": string } {
  if (token.length > MAX_TOKEN_LENGTH || !tokenPattern.test(token)) throw new Error("Invalid unsubscribe token");
  const url = new URL(SEEKER_ALERT_UNSUBSCRIBE_PATH, "https://skipwait.me");
  url.searchParams.set("token", token);
  return { "List-Unsubscribe": `<${url.href}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}
