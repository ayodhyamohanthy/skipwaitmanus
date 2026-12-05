import { z } from "zod";

/** Contracts only; delivery, persistence and activation belong to later PUSH rows. */
export const WEB_PUSH_ENABLED = false;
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
const positiveEmploymentEpochSchema = z.number().int().min(1).max(4_294_967_295);
const positiveGenerationSchema = z.number().int().min(1).max(MAX_PUSH_GENERATION);
const nonnegativeGenerationSchema = z.number().int().min(0).max(MAX_PUSH_GENERATION);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const vapidPublicKeySchema = z.string().regex(/^[A-Za-z0-9_-]{87}$/);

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
  z.strictObject({ version: versionSchema, kind: z.literal("referrer_request"), companyId: positiveIdSchema, employmentEpoch: positiveEmploymentEpochSchema }),
  z.strictObject({ version: versionSchema, kind: z.literal("referrer_released"), companyId: positiveIdSchema, employmentEpoch: positiveEmploymentEpochSchema }),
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

export type PushStorageColumn = { sqlType: string; nullable: boolean; default?: string };
export type PushStorageForeignKey = {
  name: string;
  columns: readonly string[];
  targetTable: string;
  targetColumns: readonly string[];
  targetSqlTypes: readonly string[];
  onDelete: "CASCADE" | "RESTRICT";
  onUpdate: "RESTRICT";
};
export type PushStorageIndex = { name: string; columns: readonly string[]; unique: boolean };
export type PushStorageCheck = { name: string; expression: string };
export type PushStorageTable = {
  tableName: string;
  engine: "InnoDB";
  primaryKey: readonly string[];
  columns: Readonly<Record<string, PushStorageColumn>>;
  foreignKeys: readonly PushStorageForeignKey[];
  indexes: readonly PushStorageIndex[];
  checks: readonly PushStorageCheck[];
};
export type PushStorageBlueprint = Readonly<Record<string, PushStorageTable>>;

const ascii36 = "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin";
const ascii64 = "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin";
const datetime3 = "DATETIME(3)";
const column = (sqlType: string, nullable = false, defaultValue?: string): PushStorageColumn => defaultValue === undefined
  ? { sqlType, nullable }
  : { sqlType, nullable, default: defaultValue };
const foreignKey = (name: string, columns: readonly string[], targetTable: string, targetColumns: readonly string[], targetSqlTypes: readonly string[], onDelete: "CASCADE" | "RESTRICT" = "RESTRICT"): PushStorageForeignKey => ({
  name, columns, targetTable, targetColumns, targetSqlTypes, onDelete, onUpdate: "RESTRICT",
});
const index = (name: string, columns: readonly string[], unique = false): PushStorageIndex => ({ name, columns, unique });
const check = (name: string, expression: string): PushStorageCheck => ({ name, expression });

/** Exact additive v1 table contract; all DATETIME(3) values are app-written UTC. */
export const PUSH_STORAGE_BLUEPRINT = {
  webPushRecipients: {
    tableName: "webPushRecipients", engine: "InnoDB", primaryKey: ["canonicalPersonId"],
    columns: {
      canonicalPersonId: column("INT"), generation: column("BIGINT UNSIGNED", false, "1"),
      lastAdmittedAt: column(datetime3, true), createdAt: column(datetime3), updatedAt: column(datetime3),
    },
    foreignKeys: [foreignKey("web_push_recipients_person_fk", ["canonicalPersonId"], "canonicalPeople", ["id"], ["INT"])],
    indexes: [],
    checks: [check("web_push_recipients_generation_ck", "generation BETWEEN 1 AND 9007199254740991")],
  },
  webPushSubscriptions: {
    tableName: "webPushSubscriptions", engine: "InnoDB", primaryKey: ["id"],
    columns: {
      id: column(ascii36), canonicalPersonId: column("INT"), recipientUserId: column("INT"), sessionChainId: column(ascii36),
      installationId: column(ascii36), endpointDigest: column(ascii64), encryptedEndpointEnvelope: column("VARBINARY(4096)", true),
      encryptionKeyFingerprint: column(ascii64, true), generation: column("BIGINT UNSIGNED", false, "1"),
      state: column("ENUM('active','revoked') CHARACTER SET ascii COLLATE ascii_bin"), consentVersion: column("SMALLINT UNSIGNED"),
      consentedAt: column(datetime3), confirmedAt: column(datetime3), expiresAt: column(datetime3),
      timeZone: column("VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin"),
      quietStartMinute: column("SMALLINT UNSIGNED", false, "1320"), quietEndMinute: column("SMALLINT UNSIGNED", false, "480"),
      lastOperationId: column(ascii36, true), lastOperationDigest: column(ascii64, true), createdAt: column(datetime3), updatedAt: column(datetime3),
    },
    foreignKeys: [
      foreignKey("web_push_subscriptions_person_fk", ["canonicalPersonId"], "canonicalPeople", ["id"], ["INT"]),
      foreignKey("web_push_subscriptions_user_fk", ["recipientUserId"], "users", ["id"], ["INT"]),
    ],
    indexes: [
      index("web_push_subscriptions_endpoint_digest_unique", ["endpointDigest"], true),
      index("web_push_subscriptions_person_chain_install_unique", ["canonicalPersonId", "sessionChainId", "installationId"], true),
      index("web_push_subscriptions_person_state_idx", ["canonicalPersonId", "state"]),
      index("web_push_subscriptions_expiry_idx", ["expiresAt", "id"]),
      index("web_push_subscriptions_user_idx", ["recipientUserId"]),
    ],
    checks: [
      check("web_push_subscriptions_generation_ck", "generation BETWEEN 1 AND 9007199254740991"),
      check("web_push_subscriptions_quiet_hours_ck", "quietStartMinute BETWEEN 0 AND 1439 AND quietEndMinute BETWEEN 0 AND 1439 AND quietStartMinute <> quietEndMinute"),
      check("web_push_subscriptions_active_consent_ck", "consentVersion > 0 AND consentedAt IS NOT NULL AND ((encryptedEndpointEnvelope IS NULL AND encryptionKeyFingerprint IS NULL AND state = 'revoked') OR (encryptedEndpointEnvelope IS NOT NULL AND encryptionKeyFingerprint IS NOT NULL AND state = 'active' AND confirmedAt IS NOT NULL))"),
      check("web_push_subscriptions_operation_pair_ck", "(lastOperationId IS NULL) = (lastOperationDigest IS NULL)"),
    ],
  },
  webPushEvents: {
    tableName: "webPushEvents", engine: "InnoDB", primaryKey: ["id"],
    columns: {
      id: column(ascii36), notificationId: column("INT"), canonicalPersonId: column("INT"), recipientUserId: column("INT"),
      kind: column("ENUM('referrer_request','referrer_released','seeker_accepted','seeker_referred','seeker_reopened','seeker_held','seeker_delivered','seeker_reconfirm') CHARACTER SET ascii COLLATE ascii_bin"),
      requestId: column("INT", true), requestRevision: column("INT", true), companyId: column("INT", true), employmentEpoch: column("INT UNSIGNED", true),
      state: column("ENUM('pending','admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin"),
      admittedAt: column(datetime3, true), createdAt: column(datetime3), expiresAt: column(datetime3),
      outcome: column("ENUM('admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin", true),
    },
    foreignKeys: [
      foreignKey("web_push_events_notification_fk", ["notificationId"], "notifications", ["id"], ["INT"]),
      foreignKey("web_push_events_person_fk", ["canonicalPersonId"], "canonicalPeople", ["id"], ["INT"]),
      foreignKey("web_push_events_user_fk", ["recipientUserId"], "users", ["id"], ["INT"]),
      foreignKey("web_push_events_request_fk", ["requestId"], "referralRequests", ["id"], ["INT"]),
      foreignKey("web_push_events_company_fk", ["companyId"], "companies", ["id"], ["INT"]),
      foreignKey("web_push_events_employment_fk", ["canonicalPersonId", "employmentEpoch"], "referrerEmploymentEvents", ["canonicalPersonId", "employmentVersion"], ["INT", "INT UNSIGNED"]),
    ],
    indexes: [
      index("web_push_events_notification_person_unique", ["notificationId", "canonicalPersonId"], true),
      index("web_push_events_person_admitted_idx", ["canonicalPersonId", "admittedAt", "id"]),
      index("web_push_events_state_created_idx", ["state", "createdAt", "id"]),
      index("web_push_events_user_idx", ["recipientUserId"]),
      index("web_push_events_request_idx", ["requestId"]),
      index("web_push_events_company_idx", ["companyId"]),
    ],
    checks: [
      check("web_push_events_ids_ck", "notificationId > 0 AND canonicalPersonId > 0 AND recipientUserId > 0 AND (requestId IS NULL OR requestId > 0) AND (companyId IS NULL OR companyId > 0)"),
      check("web_push_events_admission_ck", "expiresAt > createdAt AND ((state = 'pending' AND outcome IS NULL AND admittedAt IS NULL) OR (state = 'admitted' AND outcome = 'admitted' AND admittedAt IS NOT NULL) OR (state IN ('suppressed','expired') AND outcome = state AND admittedAt IS NULL))"),
    ],
  },
  webPushDeliveries: {
    tableName: "webPushDeliveries", engine: "InnoDB", primaryKey: ["id"],
    columns: {
      id: column(ascii36), eventId: column(ascii36), subscriptionId: column(ascii36), bindingGeneration: column("BIGINT UNSIGNED"),
      state: column("ENUM('pending','leased','submitting','accepted','unknown','rejected','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin"),
      attemptCount: column("TINYINT UNSIGNED", false, "0"), nextAttemptAt: column(datetime3), leaseId: column(ascii36, true),
      leaseExpiresAt: column(datetime3, true), submissionAt: column(datetime3, true), terminalAt: column(datetime3, true),
      providerOutcome: column("ENUM('accepted','unknown','rejected','endpoint_gone','retryable_rejection') CHARACTER SET ascii COLLATE ascii_bin", true),
      createdAt: column(datetime3), updatedAt: column(datetime3),
    },
    foreignKeys: [
      foreignKey("web_push_deliveries_event_fk", ["eventId"], "webPushEvents", ["id"], [ascii36], "CASCADE"),
      foreignKey("web_push_deliveries_subscription_fk", ["subscriptionId"], "webPushSubscriptions", ["id"], [ascii36]),
    ],
    indexes: [
      index("web_push_deliveries_event_binding_unique", ["eventId", "subscriptionId", "bindingGeneration"], true),
      index("web_push_deliveries_claim_idx", ["state", "nextAttemptAt", "id"]),
      index("web_push_deliveries_subscription_idx", ["subscriptionId"]),
    ],
    checks: [
      check("web_push_deliveries_attempts_ck", "bindingGeneration BETWEEN 1 AND 9007199254740991 AND attemptCount BETWEEN 0 AND 3"),
      check("web_push_deliveries_lease_ck", "((state IN ('leased','submitting')) AND leaseId IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR ((state NOT IN ('leased','submitting')) AND leaseId IS NULL AND leaseExpiresAt IS NULL)"),
      check("web_push_deliveries_terminal_ck", "((state IN ('pending','leased','submitting') AND terminalAt IS NULL) OR (state IN ('accepted','unknown','suppressed','expired') AND terminalAt IS NOT NULL) OR (state = 'rejected' AND ((providerOutcome = 'retryable_rejection' AND terminalAt IS NULL) OR terminalAt IS NOT NULL))) AND ((state = 'submitting' OR state IN ('accepted','unknown','rejected')) = (submissionAt IS NOT NULL))"),
    ],
  },
} as const satisfies Readonly<Record<string, PushStorageTable>>;
export const pushStorageBlueprint = PUSH_STORAGE_BLUEPRINT;
