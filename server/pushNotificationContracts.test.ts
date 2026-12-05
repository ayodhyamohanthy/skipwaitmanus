import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_PUSH_INSTALLATIONS,
  MAX_PUSH_UPDATES_PER_UTC_DAY,
  PUSH_STORAGE_BLUEPRINT,
  WEB_PUSH_ENABLED,
  pushEventSchema,
  pushOutcomeSchema,
  pushPreviewSchema,
  pushReasonSchema,
  pushStateSchema,
} from "../shared/pushNotifications";

describe("push contract and storage blueprint", () => {
  it("pins the default-off switch and D-475 per-person/device limits", () => {
    expect(WEB_PUSH_ENABLED).toBe(false);
    expect(MAX_PUSH_UPDATES_PER_UTC_DAY).toBe(1);
    expect(MAX_ACTIVE_PUSH_INSTALLATIONS).toBe(3);
  });

  it("exposes only strict shared safe-preview and unavailable-state contracts", () => {
    expect(pushStateSchema.parse({ version: 1, state: "unavailable", reason: "disabled" })).toEqual({
      version: 1, state: "unavailable", reason: "disabled",
    });
    expect(pushPreviewSchema.safeParse({ version: 1, kind: "generic", body: "private" }).success).toBe(false);
    expect(pushEventSchema.safeParse({ version: 1, kind: "direct_message" }).success).toBe(false);
    expect(pushReasonSchema.safeParse("daily_cap").success).toBe(true);
    expect(pushOutcomeSchema.safeParse("accepted").success).toBe(true);
  });

  it("pins all four table names and complete ordered column sets", () => {
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT)).toEqual([
      "webPushRecipients", "webPushSubscriptions", "webPushEvents", "webPushDeliveries",
    ]);
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT.webPushRecipients.columns)).toEqual([
      "canonicalPersonId", "generation", "lastAdmittedAt", "createdAt", "updatedAt",
    ]);
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT.webPushSubscriptions.columns)).toEqual([
      "id", "canonicalPersonId", "recipientUserId", "sessionChainId", "installationId", "endpointDigest",
      "encryptedEndpointEnvelope", "encryptionKeyFingerprint", "generation", "state", "consentVersion",
      "consentedAt", "confirmedAt", "expiresAt", "timeZone", "quietStartMinute", "quietEndMinute",
      "lastOperationId", "lastOperationDigest", "createdAt", "updatedAt",
    ]);
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT.webPushEvents.columns)).toEqual([
      "id", "notificationId", "canonicalPersonId", "recipientUserId", "kind", "requestId", "requestRevision",
      "companyId", "employmentEpoch", "state", "admittedAt", "createdAt", "expiresAt", "outcome",
    ]);
    expect(Object.keys(PUSH_STORAGE_BLUEPRINT.webPushDeliveries.columns)).toEqual([
      "id", "eventId", "subscriptionId", "bindingGeneration", "state", "attemptCount", "nextAttemptAt",
      "leaseId", "leaseExpiresAt", "submissionAt", "terminalAt", "providerOutcome", "createdAt", "updatedAt",
    ]);
  });

  it("matches referenced Drizzle key types, including the employment epoch", () => {
    const { webPushRecipients, webPushSubscriptions, webPushEvents, webPushDeliveries } = PUSH_STORAGE_BLUEPRINT;
    expect(webPushRecipients.columns.canonicalPersonId.sqlType).toBe("INT");
    expect(webPushSubscriptions.columns.recipientUserId.sqlType).toBe("INT");
    expect(webPushSubscriptions.columns.sessionChainId.sqlType).toBe("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin");
    expect(webPushEvents.columns.notificationId.sqlType).toBe("INT");
    expect(webPushEvents.columns.requestId.sqlType).toBe("INT");
    expect(webPushEvents.columns.requestRevision.sqlType).toBe("INT");
    expect(webPushEvents.columns.companyId.sqlType).toBe("INT");
    expect(webPushEvents.columns.employmentEpoch.sqlType).toBe("INT UNSIGNED");
    expect(webPushDeliveries.columns.eventId.sqlType).toBe("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin");

    expect(webPushRecipients.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["canonicalPersonId"], targetTable: "canonicalPeople", targetColumns: ["id"], targetSqlTypes: ["INT"],
    }));
    expect(webPushSubscriptions.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["recipientUserId"], targetTable: "users", targetColumns: ["id"], targetSqlTypes: ["INT"],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["notificationId"], targetTable: "notifications", targetColumns: ["id"], targetSqlTypes: ["INT"],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["requestId"], targetTable: "referralRequests", targetColumns: ["id"], targetSqlTypes: ["INT"],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["companyId"], targetTable: "companies", targetColumns: ["id"], targetSqlTypes: ["INT"],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["canonicalPersonId", "employmentEpoch"],
      targetTable: "referrerEmploymentEvents", targetColumns: ["canonicalPersonId", "employmentVersion"],
      targetSqlTypes: ["INT", "INT UNSIGNED"],
    }));
    expect(webPushDeliveries.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["eventId"], targetTable: "webPushEvents", targetColumns: ["id"],
      targetSqlTypes: ["CHAR(36) CHARACTER SET ascii COLLATE ascii_bin"],
    }));
    expect(webPushDeliveries.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["subscriptionId"], targetTable: "webPushSubscriptions", targetColumns: ["id"],
      targetSqlTypes: ["CHAR(36) CHARACTER SET ascii COLLATE ascii_bin"],
    }));
  });

  it("locks durable uniqueness, lookup indexes, and relational checks", () => {
    const { webPushRecipients, webPushSubscriptions, webPushEvents, webPushDeliveries } = PUSH_STORAGE_BLUEPRINT;
    expect(webPushRecipients.primaryKey).toEqual(["canonicalPersonId"]);
    expect(webPushSubscriptions.primaryKey).toEqual(["id"]);
    expect(webPushEvents.primaryKey).toEqual(["id"]);
    expect(webPushDeliveries.primaryKey).toEqual(["id"]);

    expect(webPushSubscriptions.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_subscriptions_endpoint_digest_unique", columns: ["endpointDigest"], unique: true,
    }));
    expect(webPushSubscriptions.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_subscriptions_person_chain_install_unique",
      columns: ["canonicalPersonId", "sessionChainId", "installationId"], unique: true,
    }));
    expect(webPushSubscriptions.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_subscriptions_person_state_idx", columns: ["canonicalPersonId", "state"], unique: false,
    }));
    expect(webPushSubscriptions.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_subscriptions_expiry_idx", columns: ["expiresAt", "id"], unique: false,
    }));
    expect(webPushSubscriptions.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_subscriptions_user_idx", columns: ["recipientUserId"], unique: false,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_notification_person_unique", columns: ["notificationId", "canonicalPersonId"], unique: true,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_person_admitted_idx", columns: ["canonicalPersonId", "admittedAt", "id"], unique: false,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_state_created_idx", columns: ["state", "createdAt", "id"], unique: false,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_user_idx", columns: ["recipientUserId"], unique: false,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_request_idx", columns: ["requestId"], unique: false,
    }));
    expect(webPushEvents.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_events_company_idx", columns: ["companyId"], unique: false,
    }));
    expect(webPushDeliveries.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_deliveries_event_binding_unique",
      columns: ["eventId", "subscriptionId", "bindingGeneration"], unique: true,
    }));
    expect(webPushDeliveries.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_deliveries_claim_idx", columns: ["state", "nextAttemptAt", "id"], unique: false,
    }));
    expect(webPushDeliveries.indexes).toContainEqual(expect.objectContaining({
      name: "web_push_deliveries_subscription_idx", columns: ["subscriptionId"], unique: false,
    }));

    expect(webPushRecipients.checks.map(check => check.name)).toContain("web_push_recipients_generation_ck");
    expect(webPushSubscriptions.checks.map(check => check.name)).toEqual(expect.arrayContaining([
      "web_push_subscriptions_generation_ck", "web_push_subscriptions_quiet_hours_ck",
      "web_push_subscriptions_active_consent_ck", "web_push_subscriptions_operation_pair_ck",
    ]));
    expect(webPushEvents.checks.map(check => check.name)).toEqual(expect.arrayContaining([
      "web_push_events_ids_ck", "web_push_events_admission_ck",
    ]));
    expect(webPushDeliveries.checks.map(check => check.name)).toEqual(expect.arrayContaining([
      "web_push_deliveries_attempts_ck", "web_push_deliveries_lease_ck", "web_push_deliveries_terminal_ck",
    ]));
  });

  it("contains no raw endpoint, payload, credential, email, fingerprint or notification text column", () => {
    const forbiddenColumns = [
      "endpoint", "p256dh", "auth", "payload", "json", "jwt", "sessionToken", "cookie", "ip",
      "browserFingerprint", "email", "message", "notificationBody", "title",
    ];
    for (const table of Object.values(PUSH_STORAGE_BLUEPRINT)) {
      expect(table.engine).toBe("InnoDB");
      for (const column of Object.keys(table.columns)) expect(forbiddenColumns).not.toContain(column);
      expect(Object.values(table.columns).some(column => column.sqlType.toUpperCase().includes("JSON"))).toBe(false);
    }
    expect(PUSH_STORAGE_BLUEPRINT.webPushSubscriptions.columns.encryptedEndpointEnvelope.nullable).toBe(true);
    expect(PUSH_STORAGE_BLUEPRINT.webPushSubscriptions.columns.endpointDigest.nullable).toBe(false);
  });
});
