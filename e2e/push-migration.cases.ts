import type { Connection } from "mysql2/promise";
import { expect } from "playwright/test";
import { AT, EARLIER, LATER, checkViolated, delivery, event, hex64, insert, recipient, subscription, uuid, type PushTable, type Row } from "./push-migration.fixture";

// Constraint cases written from the §4.4 prose and contract, one row change each.
// "check" rows must be refused by a CHECK; "ok" rows must store and are removed again.
type Case = readonly [label: string, row: Row, expected: "check" | "ok"];

const recipientCases: Case[] = [
  ["generation 0", recipient({ generation: 0 }), "check"],
  ["generation above 2^53-1", recipient({ generation: "9007199254740992" }), "check"],
  ["generation 2^53-1", recipient({ generation: "9007199254740991" }), "ok"],
];

const revoked: Row = { state: "revoked", encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null };
const subscriptionCases: Case[] = [
  ["generation 0", subscription(10, { generation: 0 }), "check"],
  ["quiet start 1440", subscription(10, { quietStartMinute: 1440 }), "check"],
  ["quiet end 1440", subscription(10, { quietEndMinute: 1440 }), "check"],
  ["equal quiet minutes", subscription(10, { quietStartMinute: 600, quietEndMinute: 600 }), "check"],
  ["quiet 0 to 1439", subscription(10, { quietStartMinute: 0, quietEndMinute: 1439 }), "ok"],
  ["consent version 0", subscription(10, { consentVersion: 0 }), "check"],
  ["active without envelope", subscription(10, { encryptedEndpointEnvelope: null }), "check"],
  ["active without key fingerprint", subscription(10, { encryptionKeyFingerprint: null }), "check"],
  ["revoked keeping its envelope", subscription(10, { ...revoked, encryptedEndpointEnvelope: Buffer.from("x") }), "check"],
  ["revoked keeping its key fingerprint", subscription(10, { ...revoked, encryptionKeyFingerprint: "f".repeat(64) }), "check"],
  ["revoked with endpoint material cleared", subscription(10, revoked), "ok"],
  ["operation id without digest", subscription(10, { lastOperationId: uuid(1) }), "check"],
  ["operation digest without id", subscription(10, { lastOperationDigest: hex64(1) }), "check"],
  ["operation id and digest", subscription(10, { lastOperationId: uuid(1), lastOperationDigest: hex64(1) }), "ok"],
];

const referrer: Row = { kind: "referrer_request", companyId: 1, employmentEpoch: 0 };
const eventCases: Case[] = [
  ["negative notification id", event(10, { notificationId: -1 }), "check"],
  ["negative person id", event(10, { canonicalPersonId: -1 }), "check"],
  ["negative user id", event(10, { recipientUserId: -1 }), "check"],
  ["negative request id", event(10, { requestId: -1 }), "check"],
  ["negative company id", event(10, { ...referrer, companyId: -1 }), "check"],
  ["referrer kind without company", event(10, { ...referrer, companyId: null }), "check"],
  ["referrer kind without epoch", event(10, { ...referrer, employmentEpoch: null }), "check"],
  ["released kind without epoch", event(10, { ...referrer, kind: "referrer_released", employmentEpoch: null }), "check"],
  ["referrer kind with legacy epoch 0", event(10, referrer), "ok"],
  ["referrer kind with epoch 2^32-1", event(10, { ...referrer, kind: "referrer_released", employmentEpoch: 4294967295 }), "ok"],
  ["seeker kind with an epoch", event(10, { employmentEpoch: 0 }), "check"],
  ["seeker kind with a company and no epoch", event(10, { kind: "seeker_reconfirm", companyId: 2, requestId: null }), "ok"],
  ["expiry equal to creation", event(10, { expiresAt: AT }), "check"],
  ["pending with an outcome", event(10, { outcome: "admitted" }), "check"],
  ["pending with an admission time", event(10, { admittedAt: AT }), "check"],
  ["admitted without an outcome", event(10, { state: "admitted", admittedAt: AT }), "check"],
  ["admitted with another outcome", event(10, { state: "admitted", admittedAt: AT, outcome: "suppressed" }), "check"],
  ["admitted without an admission time", event(10, { state: "admitted", outcome: "admitted" }), "check"],
  ["admitted", event(10, { state: "admitted", admittedAt: AT, outcome: "admitted" }), "ok"],
  ["suppressed without an outcome", event(10, { state: "suppressed" }), "check"],
  ["suppressed with another outcome", event(10, { state: "suppressed", outcome: "expired" }), "check"],
  ["suppressed with an admission time", event(10, { state: "suppressed", outcome: "suppressed", admittedAt: AT }), "check"],
  ["suppressed", event(10, { state: "suppressed", outcome: "suppressed" }), "ok"],
  ["expired", event(10, { state: "expired", outcome: "expired" }), "ok"],
];

const lease: Row = { leaseId: uuid(70), leaseExpiresAt: LATER };
const sent: Row = { submissionAt: AT, terminalAt: AT };
const deliveryCases: Case[] = [
  ["binding generation 0", delivery(10, { bindingGeneration: 0 }), "check"],
  ["four attempts", delivery(10, { state: "suppressed", attemptCount: 4, terminalAt: AT }), "check"],
  ["pending after an attempt", delivery(10, { attemptCount: 1 }), "check"],
  ["pending with a lease", delivery(10, lease), "check"],
  ["pending with a terminal time", delivery(10, { terminalAt: AT }), "check"],
  ["leased without an attempt", delivery(10, { state: "leased", ...lease }), "check"],
  ["leased without a lease id", delivery(10, { state: "leased", attemptCount: 1, leaseExpiresAt: LATER }), "check"],
  ["first lease", delivery(10, { state: "leased", attemptCount: 1, ...lease }), "ok"],
  ["first lease carrying an outcome", delivery(10, { state: "leased", attemptCount: 1, ...lease, providerOutcome: "retryable_rejection" }), "check"],
  ["later lease without its rejection witness", delivery(10, { state: "leased", attemptCount: 2, ...lease }), "check"],
  ["later lease with a definitive rejection", delivery(10, { state: "leased", attemptCount: 2, ...lease, providerOutcome: "rejected" }), "check"],
  ["later lease keeping its retryable witness", delivery(10, { state: "leased", attemptCount: 2, ...lease, providerOutcome: "retryable_rejection" }), "ok"],
  ["submitting without a submission time", delivery(10, { state: "submitting", attemptCount: 1, ...lease }), "check"],
  ["submitting with an outcome", delivery(10, { state: "submitting", attemptCount: 1, ...lease, submissionAt: AT, providerOutcome: "unknown" }), "check"],
  ["submitting", delivery(10, { state: "submitting", attemptCount: 1, ...lease, submissionAt: AT }), "ok"],
  ["accepted without a terminal time", delivery(10, { state: "accepted", attemptCount: 1, submissionAt: AT, providerOutcome: "accepted" }), "check"],
  ["accepted with another outcome", delivery(10, { state: "accepted", attemptCount: 1, ...sent, providerOutcome: "unknown" }), "check"],
  ["accepted keeping its lease", delivery(10, { state: "accepted", attemptCount: 1, ...sent, ...lease, providerOutcome: "accepted" }), "check"],
  ["accepted", delivery(10, { state: "accepted", attemptCount: 1, ...sent, providerOutcome: "accepted" }), "ok"],
  ["unknown", delivery(10, { state: "unknown", attemptCount: 1, ...sent, providerOutcome: "unknown" }), "ok"],
  ["rejected without a submission time", delivery(10, { state: "rejected", attemptCount: 1, terminalAt: AT, providerOutcome: "rejected" }), "check"],
  ["rejected without an outcome", delivery(10, { state: "rejected", attemptCount: 1, ...sent }), "check"],
  ["rejected with an accepted outcome", delivery(10, { state: "rejected", attemptCount: 1, ...sent, providerOutcome: "accepted" }), "check"],
  ["nonterminal definitive rejection", delivery(10, { state: "rejected", attemptCount: 1, submissionAt: AT, providerOutcome: "rejected" }), "check"],
  ["nonterminal retryable rejection at attempt 3", delivery(10, { state: "rejected", attemptCount: 3, submissionAt: AT, providerOutcome: "retryable_rejection" }), "check"],
  ["nonterminal retryable rejection below attempt 3", delivery(10, { state: "rejected", attemptCount: 2, submissionAt: AT, providerOutcome: "retryable_rejection" }), "ok"],
  ["terminal endpoint gone", delivery(10, { state: "rejected", attemptCount: 1, ...sent, providerOutcome: "endpoint_gone" }), "ok"],
  ["suppressed without a terminal time", delivery(10, { state: "suppressed" }), "check"],
  ["suppressed with a submission time", delivery(10, { state: "suppressed", attemptCount: 1, ...sent }), "check"],
  ["suppressed with an outcome", delivery(10, { state: "suppressed", terminalAt: AT, providerOutcome: "rejected" }), "check"],
  ["suppressed after attempts", delivery(10, { state: "suppressed", attemptCount: 3, terminalAt: AT }), "ok"],
  ["expired before any attempt", delivery(10, { state: "expired", terminalAt: AT }), "ok"],
  ["updated before creation", delivery(10, { updatedAt: EARLIER }), "check"],
  ["next attempt before creation", delivery(10, { nextAttemptAt: EARLIER }), "check"],
  ["lease expiring at creation", delivery(10, { state: "leased", attemptCount: 1, leaseId: uuid(70), leaseExpiresAt: AT }), "check"],
  ["submitted before creation", delivery(10, { state: "submitting", attemptCount: 1, ...lease, submissionAt: EARLIER }), "check"],
  ["terminal before submission", delivery(10, { state: "unknown", attemptCount: 1, submissionAt: LATER, terminalAt: AT, providerOutcome: "unknown" }), "check"],
];

export const CHECK_CASES: ReadonlyArray<readonly [PushTable, readonly Case[]]> = [
  ["webPushRecipients", recipientCases], ["webPushSubscriptions", subscriptionCases], ["webPushEvents", eventCases], ["webPushDeliveries", deliveryCases],
];

const primaryKey = (table: PushTable) => (table === "webPushRecipients" ? "canonicalPersonId" : "id");

/** Needs one stored subscription(1) and event(1) for delivery rows, plus parent id -1 rows. */
export async function runCheckCases(db: Connection, table: PushTable, cases: readonly Case[]) {
  for (const [label, row, expected] of cases) {
    const attempt = insert(db, table, row);
    if (expected === "check") { await expect(attempt, `${table}: ${label}`).rejects.toMatchObject(checkViolated); continue; }
    await attempt;
    await db.execute(`DELETE FROM \`${table}\` WHERE \`${primaryKey(table)}\`=?`, [row[primaryKey(table)] ?? null]);
  }
}

/** The ENUM CHECKs to prove one at a time: every other CHECK on the table is switched off first. */
export const ENUM_GUARDS: ReadonlyArray<readonly [PushTable, string, Row, string]> = [
  ["webPushSubscriptions", "web_push_subscriptions_enum_ck", subscription(20, { state: "paused" }), "state"],
  ["webPushEvents", "web_push_events_enum_ck", event(20, { kind: "seeker_paid" }), "kind"],
  ["webPushEvents", "web_push_events_enum_ck", event(21, { state: "sent" }), "state"],
  ["webPushEvents", "web_push_events_enum_ck", event(22, { outcome: "sent" }), "outcome"],
  ["webPushDeliveries", "web_push_deliveries_enum_ck", delivery(20, { state: "sent" }), "state"],
  ["webPushDeliveries", "web_push_deliveries_enum_ck", delivery(21, { providerOutcome: "sent" }), "providerOutcome"],
];
