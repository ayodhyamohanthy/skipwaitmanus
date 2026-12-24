import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { canonicalPeople, users, notifications, referralRequests, companies, referrerEmploymentEvents } from "../drizzle/schema";
import type { PushStorageTable } from "../shared/pushNotifications";
import { PUSH_STORAGE_BLUEPRINT as storageBlueprint } from "../shared/pushNotificationStorage";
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
  pushStorageBlueprint,
} from "../shared/pushNotifications";

const sqlType = (column: { getSQLType(): string }) => column.getSQLType().toUpperCase();
type ProbeRow = { label: string; accepted: boolean; values: Record<string, string | number | null> };
// SQLite exercises the actual CHECK expressions, not MySQL DDL/types/FKs/collations.
function probeChecks(table: PushStorageTable, rows: ProbeRow[]) {
  const result = spawnSync(process.execPath, ["--experimental-sqlite", "--input-type=module", "-e", `
    import { DatabaseSync } from 'node:sqlite';
    import { readFileSync } from 'node:fs';
    const { table, rows } = JSON.parse(readFileSync(0, 'utf8'));
    const db = new DatabaseSync(':memory:');
    const columns = Object.keys(table.columns);
    db.exec('CREATE TABLE probe (' + columns.map(name => '"' + name + '"').join(',')
      + ',' + table.checks.map(check => 'CHECK (' + check.expression + ')').join(',') + ')');
    const insert = db.prepare('INSERT INTO probe VALUES (' + columns.map(() => '?').join(',') + ')');
    const failures = [];
    for (const row of rows) {
      let accepted = true;
      try { insert.run(...columns.map(name => row.values[name] ?? null)); }
      catch (error) { if (!String(error).includes('CHECK constraint failed')) throw error; accepted = false; }
      if (accepted !== row.accepted) failures.push(row.label + ': expected ' + row.accepted + ', got ' + accepted);
    }
    db.close();
    process.stdout.write(JSON.stringify(failures));
  `], { input: JSON.stringify({ table, rows }), encoding: "utf8", timeout: 15_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual([]);
}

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
    expect(PUSH_STORAGE_BLUEPRINT).toBe(storageBlueprint);
    expect(pushStorageBlueprint).toBe(storageBlueprint);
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
    expect(webPushRecipients.columns.canonicalPersonId.sqlType).toBe(sqlType(canonicalPeople.id));
    expect(webPushSubscriptions.columns.recipientUserId.sqlType).toBe(sqlType(users.id));
    expect(webPushSubscriptions.columns.sessionChainId.sqlType).toBe("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin");
    expect(webPushEvents.columns.notificationId.sqlType).toBe(sqlType(notifications.id));
    expect(webPushEvents.columns.requestId.sqlType).toBe(sqlType(referralRequests.id));
    expect(webPushEvents.columns.requestRevision.sqlType).toBe(sqlType(referralRequests.revision));
    expect(webPushEvents.columns.companyId.sqlType).toBe(sqlType(companies.id));
    expect(webPushEvents.columns.employmentEpoch.sqlType).toBe(sqlType(referrerEmploymentEvents.employmentVersion));
    expect(webPushDeliveries.columns.eventId.sqlType).toBe("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin");
    expect(webPushDeliveries.columns.eventId.sqlType).toBe(webPushEvents.columns.id.sqlType);
    expect(webPushSubscriptions.columns.id.sqlType).toBe("CHAR(36) CHARACTER SET ascii COLLATE ascii_bin");

    expect(webPushRecipients.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["canonicalPersonId"], targetTable: "canonicalPeople", targetColumns: ["id"], targetSqlTypes: [sqlType(canonicalPeople.id)],
    }));
    expect(webPushSubscriptions.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["recipientUserId"], targetTable: "users", targetColumns: ["id"], targetSqlTypes: [sqlType(users.id)],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["notificationId"], targetTable: "notifications", targetColumns: ["id"], targetSqlTypes: [sqlType(notifications.id)],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["requestId"], targetTable: "referralRequests", targetColumns: ["id"], targetSqlTypes: [sqlType(referralRequests.id)],
    }));
    expect(webPushEvents.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["companyId"], targetTable: "companies", targetColumns: ["id"], targetSqlTypes: [sqlType(companies.id)],
    }));
    // Legacy verified snapshots are version 0 without any history row; no invented history FK.
    expect(webPushEvents.foreignKeys.some(key => key.targetTable === "referrerEmploymentEvents")).toBe(false);
    expect(webPushDeliveries.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["eventId"], targetTable: "webPushEvents", targetColumns: ["id"],
      targetSqlTypes: [webPushEvents.columns.id.sqlType],
    }));
    expect(webPushDeliveries.foreignKeys).toContainEqual(expect.objectContaining({
      columns: ["subscriptionId"], targetTable: "webPushSubscriptions", targetColumns: ["id"],
      targetSqlTypes: [webPushSubscriptions.columns.id.sqlType],
    }));
    const targets = { canonicalPeople: { id: canonicalPeople.id }, users: { id: users.id },
      notifications: { id: notifications.id }, referralRequests: { id: referralRequests.id }, companies: { id: companies.id } };
    for (const table of Object.values(PUSH_STORAGE_BLUEPRINT)) for (const key of table.foreignKeys) {
      key.columns.forEach((name, i) => expect((table as PushStorageTable).columns[name].sqlType).toBe(key.targetSqlTypes[i]));
      for (const [name, columns] of Object.entries(targets)) if (name === key.targetTable) {
        expect(key.targetSqlTypes).toEqual(Object.values(columns).map(sqlType));
      }
    }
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

  it("rejects NULL terminal admission outcomes and invalid employment snapshots (SQLite expressions only)", () => {
    const base = { notificationId: 1, canonicalPersonId: 2, recipientUserId: 3, requestId: 4, companyId: 7,
      kind: "referrer_request", employmentEpoch: 0, state: "pending", outcome: null, admittedAt: null,
      createdAt: "2026-12-06 00:00:00.000", expiresAt: "2026-12-07 00:00:00.000" };
    const rows: ProbeRow[] = [];
    for (const state of ["pending", "admitted", "suppressed", "expired"]) {
      for (const outcome of [null, "admitted", "suppressed", "expired"]) for (const admittedAt of [null, "2026-12-06 01:00:00.000"]) {
        rows.push({ label: `${state}/${outcome}/${admittedAt}`, values: { ...base, state, outcome, admittedAt },
          accepted: state === "pending" ? outcome === null && admittedAt === null
            : outcome === state && (state === "admitted" ? admittedAt !== null : admittedAt === null) });
      }
    }
    for (const kind of ["referrer_request", "referrer_released", "seeker_accepted"]) {
      for (const employmentEpoch of [null, -1, 0, 1, 4_294_967_295, 4_294_967_296]) {
        rows.push({ label: `${kind}/epoch=${employmentEpoch}`, values: { ...base, kind, employmentEpoch },
          accepted: kind === "seeker_accepted" ? employmentEpoch === null
            : employmentEpoch !== null && employmentEpoch >= 0 && employmentEpoch <= 4_294_967_295 });
      }
    }
    rows.push({ label: "referrer missing company", accepted: false, values: { ...base, companyId: null } });
    probeChecks(PUSH_STORAGE_BLUEPRINT.webPushEvents, rows);
  });

  it("requires provider proof, timestamp shape and at most three attempts (SQLite expressions only)", () => {
    const submitted = "2026-12-06 00:00:01.000", terminal = "2026-12-06 00:00:02.000";
    const base = { bindingGeneration: 1, state: "pending", attemptCount: 0, nextAttemptAt: "2026-12-06 00:00:03.000",
      leaseId: null, leaseExpiresAt: null, submissionAt: null, terminalAt: null, providerOutcome: null,
      createdAt: "2026-12-06 00:00:00.000", updatedAt: "2026-12-06 00:00:03.000" };
    const rows: ProbeRow[] = [{ label: "pending", accepted: true, values: base }];
    const add = (label: string, accepted: boolean, patch: ProbeRow["values"]) => rows.push({ label, accepted, values: { ...base, ...patch } });
    for (const state of ["accepted", "unknown", "rejected"]) for (const providerOutcome of [null, "accepted", "unknown", "rejected", "endpoint_gone", "retryable_rejection"]) {
      for (const attemptCount of [0, 1, 2, 3, 4]) for (const submissionAt of [null, submitted]) for (const terminalAt of [null, terminal]) {
        const validOutcome = state === "rejected" ? providerOutcome === "retryable_rejection" && (terminalAt !== null || attemptCount < 3)
          || (providerOutcome === "rejected" || providerOutcome === "endpoint_gone") && terminalAt !== null
          : providerOutcome === state && terminalAt !== null;
        add(`${state}/${providerOutcome}/attempt=${attemptCount}/submitted=${submissionAt !== null}/terminal=${terminalAt !== null}`,
          attemptCount >= 1 && attemptCount <= 3 && submissionAt !== null && validOutcome,
          { state, providerOutcome, attemptCount, submissionAt, terminalAt });
      }
    }
    const lease = { state: "leased", attemptCount: 1, leaseId: "lease", leaseExpiresAt: "2026-12-06 00:00:05.000" };
    add("first lease", true, lease);
    add("lease without reserved attempt", false, { ...lease, attemptCount: 0 });
    add("retry lease without known rejection", false, { ...lease, attemptCount: 2 });
    add("third lease with known rejection", true, { ...lease, attemptCount: 3, providerOutcome: "retryable_rejection" });
    add("fourth lease", false, { ...lease, attemptCount: 4, providerOutcome: "retryable_rejection" });
    add("prepared submission", true, { ...lease, state: "submitting", submissionAt: submitted });
    add("submission without lease", false, { state: "submitting", attemptCount: 1, submissionAt: submitted });
    add("submission with provider outcome", false, { ...lease, state: "submitting", submissionAt: submitted, providerOutcome: "accepted" });
    add("pending with attempted send", false, { attemptCount: 1 });
    for (const state of ["suppressed", "expired"]) {
      add(`${state} without submission`, true, { state, terminalAt: terminal });
      add(`${state} with acceptance`, false, { state, terminalAt: terminal, providerOutcome: "accepted" });
    }
    add("terminal predates submission", false, { state: "accepted", attemptCount: 1, providerOutcome: "accepted", submissionAt: terminal, terminalAt: submitted });
    probeChecks(PUSH_STORAGE_BLUEPRINT.webPushDeliveries, rows);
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
