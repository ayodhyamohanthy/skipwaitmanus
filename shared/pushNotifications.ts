import { z } from "zod";
import { runtimeFlag } from "./runtimeFlag";
export { PUSH_STORAGE_BLUEPRINT, pushStorageBlueprint } from "./pushNotificationStorage";
export type {
  PushStorageColumn, PushStorageForeignKey, PushStorageIndex, PushStorageCheck, PushStorageTable, PushStorageBlueprint,
} from "./pushNotificationStorage";

/** Contracts only by default. The deployed Worker overrides it from WEB_PUSH_ENABLED,
 *  so activation reverses without a rebuild. */
export const WEB_PUSH_ENABLED = runtimeFlag("WEB_PUSH_ENABLED", false);
export const MAX_PUSH_UPDATES_PER_UTC_DAY = 1;
export const MAX_ACTIVE_PUSH_INSTALLATIONS = 3;
export const MAX_PUSH_ENDPOINT_LENGTH = 2048;
export const MAX_PUSH_GENERATION = Number.MAX_SAFE_INTEGER;
export const PUSH_EVENT_TTL_MS = 24 * 60 * 60 * 1000;
export const PUSH_MAX_DELIVERY_ATTEMPTS = 3;
export const PUSH_SUBSCRIPTION_MAX_AGE_DAYS = 30;
export const PUSH_RECEIPT_RETENTION_DAYS = 8;

export const PUSH_ENDPOINT_ORIGINS = [
  "https://fcm.googleapis.com",
  "https://updates.push.services.mozilla.com",
  "https://web.push.apple.com",
] as const;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuidSchema = z.string().regex(uuidPattern).transform(value => value.toLowerCase());
const positiveIdSchema = z.number().int().min(1).max(2_147_483_647);
// Version 0 is a current legacy snapshot, not evidence of verified employment.
const employmentEpochSchema = z.number().int().min(0).max(4_294_967_295);
const positiveGenerationSchema = z.number().int().min(1).max(MAX_PUSH_GENERATION);
const nonnegativeGenerationSchema = z.number().int().min(0).max(MAX_PUSH_GENERATION);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** W3C Push API §§7.1/7.2, RFC 8292 §3.2: canonical 65-octet uncompressed P-256 point.
 * Public-coordinate validation only; no signing, encryption or secret arithmetic. */
function isVapidPublicKey(value: string): boolean {
  if (value.length !== 87 || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try {
    const bytes = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=");
    if (bytes.length !== 65 || bytes.charCodeAt(0) !== 4
      || btoa(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== value) return false;
    const coordinate = (offset: number) => BigInt("0x" + Array.from(bytes.slice(offset, offset + 32),
      byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join(""));
    const x = coordinate(1), y = coordinate(33);
    const p = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
    const b = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");
    if (x >= p || y >= p) return false;
    const right = (x * x % p * x - BigInt("3") * x + b) % p;
    return y * y % p === (right + p) % p;
  } catch {
    return false;
  }
}
const vapidPublicKeySchema = z.string().refine(isVapidPublicKey, "Use a canonical uncompressed P-256 public key");

const timeZoneSchema = z.string().min(1).max(100)
  .regex(/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/)
  .refine(value => {
    if (value.trim() !== value) return false;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Use a supported IANA timezone");

function isSafePushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const authorityMatch = /^https:\/\/([^/?#]+)/.exec(value);
    if (authorityMatch === null) return false;
    const authority = authorityMatch[1];
    const normalizedAuthority = authority.endsWith(":443") ? authority.slice(0, -4) : authority;
    return url.protocol === "https:"
      && url.username === ""
      && url.password === ""
      && url.port === ""
      && url.search === ""
      && url.hash === ""
      && normalizedAuthority === url.hostname
      && PUSH_ENDPOINT_ORIGINS.some(origin => origin === `https://${url.hostname}`)
      && url.pathname.length > 1
      && url.pathname.length <= 1800
      && value.trim() === value
      && /^[\x21-\x7e]+$/.test(value);
  } catch {
    return false;
  }
}

const pushEndpointSchema = z.string().min(1).max(MAX_PUSH_ENDPOINT_LENGTH).url()
  .refine(isSafePushEndpoint, "Use a supported HTTPS push endpoint without query or fragment data");
const quietMinuteSchema = z.number().int().min(0).max(1439);
const companyLabelSchema = z.string().min(1).max(160).refine(value => value.trim() === value
  && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)
  && !/(https?:\/\/|www\.)/i.test(value)
  && !/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value), "Use a safe public company label");

const versionSchema = z.literal(1);
const strictVersionedOperation = { version: versionSchema, operationId: uuidSchema };

export const pushSubscriptionInputSchema = z.strictObject({
  ...strictVersionedOperation,
  installationId: uuidSchema,
  expectedGeneration: nonnegativeGenerationSchema,
  endpoint: pushEndpointSchema,
  vapidKeyId: digestSchema,
  timeZone: timeZoneSchema,
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const pushSubscriptionResponseSchema = z.strictObject({
  version: versionSchema,
  subscriptionId: uuidSchema,
  generation: positiveGenerationSchema,
  state: z.literal("enabled"),
});
export type PushSubscriptionResponse = z.infer<typeof pushSubscriptionResponseSchema>;

export const pushSubscriptionDeleteInputSchema = z.strictObject({
  ...strictVersionedOperation,
  expectedGeneration: nonnegativeGenerationSchema,
});
export type PushSubscriptionDeleteInput = z.infer<typeof pushSubscriptionDeleteInputSchema>;
export const pushSubscriptionDeleteResponseSchema = z.strictObject({ version: versionSchema, state: z.literal("off") });
export type PushSubscriptionDeleteResponse = z.infer<typeof pushSubscriptionDeleteResponseSchema>;

export const pushPreferencesInputSchema = z.strictObject({
  ...strictVersionedOperation,
  expectedGeneration: positiveGenerationSchema,
  subscriptionId: uuidSchema,
  timeZone: timeZoneSchema,
  quietStartMinute: quietMinuteSchema,
  quietEndMinute: quietMinuteSchema,
}).refine(value => value.quietStartMinute !== value.quietEndMinute, {
  message: "Quiet hours require different start and end minutes",
  path: ["quietEndMinute"],
});
export type PushPreferencesInput = z.infer<typeof pushPreferencesInputSchema>;

export const pushPreviewInputSchema = z.strictObject({
  version: versionSchema,
  subscriptionId: uuidSchema,
  generation: positiveGenerationSchema,
});
export type PushPreviewInput = z.infer<typeof pushPreviewInputSchema>;
export const pushPreviewSchema = z.discriminatedUnion("kind", [
  z.strictObject({ version: versionSchema, kind: z.literal("referrer_request"), companyLabel: companyLabelSchema }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_update") }),
  z.strictObject({ version: versionSchema, kind: z.literal("generic") }),
]);
export type PushPreview = z.infer<typeof pushPreviewSchema>;

export const pushStateReasonSchema = z.enum([
  "disabled", "unsupported", "insecure_context", "permission_denied", "configuration_unavailable",
]);
export type PushStateReason = z.infer<typeof pushStateReasonSchema>;
export const pushStateSchema = z.discriminatedUnion("state", [
  z.strictObject({ version: versionSchema, state: z.literal("unavailable"), reason: pushStateReasonSchema }),
  z.strictObject({ version: versionSchema, state: z.literal("available"), publicKey: vapidPublicKeySchema, vapidKeyId: digestSchema }),
]);
export type PushState = z.infer<typeof pushStateSchema>;
export const pushUnavailableResponseSchema = z.strictObject({
  version: versionSchema,
  state: z.literal("unavailable"),
  reason: pushStateReasonSchema,
});
export type PushUnavailableResponse = z.infer<typeof pushUnavailableResponseSchema>;

export const PUSH_EVENT_KINDS = [
  "referrer_request", "referrer_released", "seeker_accepted", "seeker_referred", "seeker_reopened",
  "seeker_held", "seeker_delivered", "seeker_reconfirm",
] as const;
export const pushEventKindSchema = z.enum(PUSH_EVENT_KINDS);
export type PushEventKind = z.infer<typeof pushEventKindSchema>;
export const pushEventSchema = z.discriminatedUnion("kind", [
  z.strictObject({ version: versionSchema, kind: z.literal("referrer_request"), companyId: positiveIdSchema, employmentEpoch: employmentEpochSchema }),
  z.strictObject({ version: versionSchema, kind: z.literal("referrer_released"), companyId: positiveIdSchema, employmentEpoch: employmentEpochSchema }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_accepted") }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_referred") }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_reopened") }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_held") }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_delivered") }),
  z.strictObject({ version: versionSchema, kind: z.literal("seeker_reconfirm") }),
]);
export type PushEvent = z.infer<typeof pushEventSchema>;

export const PUSH_REASONS = [
  "disabled", "unsupported", "configuration_unavailable", "permission_denied", "consent_required", "stale_generation",
  "daily_cap", "installation_cap", "quiet_hours", "blocked", "ineligible", "expired", "known_rejection", "unknown_submission",
] as const;
export const pushReasonSchema = z.enum(PUSH_REASONS);
export type PushReason = z.infer<typeof pushReasonSchema>;
export const PUSH_OUTCOMES = [
  "admitted", "suppressed", "expired", "accepted", "unknown", "rejected", "endpoint_gone", "configuration_error",
] as const;
export const pushOutcomeSchema = z.enum(PUSH_OUTCOMES);
export type PushOutcome = z.infer<typeof pushOutcomeSchema>;
export const pushEventStateSchema = z.enum(["pending", "admitted", "suppressed", "expired"]);
export type PushEventState = z.infer<typeof pushEventStateSchema>;
export const pushSubscriptionStateSchema = z.enum(["active", "revoked"]);
export type PushSubscriptionState = z.infer<typeof pushSubscriptionStateSchema>;
export const pushDeliveryStateSchema = z.enum(["pending", "leased", "submitting", "accepted", "unknown", "rejected", "suppressed", "expired"]);
export type PushDeliveryState = z.infer<typeof pushDeliveryStateSchema>;
