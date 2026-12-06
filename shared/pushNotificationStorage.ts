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
      // A current legacy employment snapshot is epoch 0; it has no history FK.
      check("web_push_events_employment_ck", "(kind IN ('referrer_request','referrer_released') AND companyId IS NOT NULL AND employmentEpoch IS NOT NULL AND employmentEpoch BETWEEN 0 AND 4294967295) OR (kind NOT IN ('referrer_request','referrer_released') AND employmentEpoch IS NULL)"),
      check("web_push_events_admission_ck", "expiresAt > createdAt AND ((state = 'pending' AND outcome IS NULL AND admittedAt IS NULL) OR (state = 'admitted' AND outcome IS NOT NULL AND outcome = 'admitted' AND admittedAt IS NOT NULL) OR (state IN ('suppressed','expired') AND outcome IS NOT NULL AND outcome = state AND admittedAt IS NULL))"),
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
      check("web_push_deliveries_attempts_ck", "bindingGeneration BETWEEN 1 AND 9007199254740991 AND attemptCount BETWEEN 0 AND 3 AND ((state = 'pending' AND attemptCount = 0) OR (state IN ('leased','submitting','accepted','unknown','rejected') AND attemptCount >= 1) OR state IN ('suppressed','expired'))"),
      check("web_push_deliveries_lease_ck", "((state IN ('leased','submitting')) AND leaseId IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR ((state NOT IN ('leased','submitting')) AND leaseId IS NULL AND leaseExpiresAt IS NULL)"),
      check("web_push_deliveries_terminal_ck", "((state IN ('pending','leased','submitting') AND terminalAt IS NULL) OR (state IN ('accepted','unknown','suppressed','expired') AND terminalAt IS NOT NULL) OR (state = 'rejected' AND (terminalAt IS NOT NULL OR (providerOutcome IS NOT NULL AND providerOutcome = 'retryable_rejection' AND attemptCount < 3 AND terminalAt IS NULL)))) AND ((state IN ('submitting','accepted','unknown','rejected')) = (submissionAt IS NOT NULL))"),
      // Leasing reserves attempt 1..3; later leases retain the known-rejection witness.
      check("web_push_deliveries_outcome_ck", "(state IN ('pending','submitting','suppressed','expired') AND providerOutcome IS NULL) OR (state = 'leased' AND ((attemptCount = 1 AND providerOutcome IS NULL) OR (attemptCount > 1 AND providerOutcome IS NOT NULL AND providerOutcome = 'retryable_rejection'))) OR (state IN ('accepted','unknown') AND providerOutcome IS NOT NULL AND providerOutcome = state) OR (state = 'rejected' AND providerOutcome IS NOT NULL AND providerOutcome IN ('rejected','endpoint_gone','retryable_rejection'))"),
      check("web_push_deliveries_time_ck", "updatedAt >= createdAt AND nextAttemptAt >= createdAt AND (leaseExpiresAt IS NULL OR leaseExpiresAt > createdAt) AND (submissionAt IS NULL OR submissionAt >= createdAt) AND (terminalAt IS NULL OR (terminalAt >= createdAt AND (submissionAt IS NULL OR terminalAt >= submissionAt)))"),
    ],
  },
} as const satisfies Readonly<Record<string, PushStorageTable>>;
export const pushStorageBlueprint = PUSH_STORAGE_BLUEPRINT;
