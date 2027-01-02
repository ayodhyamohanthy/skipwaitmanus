import { bigint, boolean, char, check, customType, date, datetime, decimal, index, int, json, mysqlEnum, mysqlTable, primaryKey, smallint, text, timestamp, tinyint, uniqueIndex, varchar, foreignKey, ForeignKeyBuilder } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import type { AnyMySqlColumn } from "drizzle-orm/mysql-core";
import type { ContinuityProofReceipt, ContinuityResult } from "../shared/referrerContinuity";
import type { CompanySeoSnapshotPayload } from "../server/companySeoSnapshot";
import type { GroupPlanOrder, GroupPlanAllocation, SendApproval } from "../shared/groupPlan";
import type { FeedbackDiagnostics, FeedbackStatus, FeedbackType } from "../shared/feedback";
import type { BoardDiscoveryProvider, BoardDiscoverySource } from "../shared/boardDiscovery";
import { REASONS_COACH_STORAGE, type ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import type { OpportunityAskRuleAnswers, OpportunityAskRules } from "../shared/opportunityAskRules";
import type { ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";


export const canonicalPeople = mysqlTable("canonicalPeople", {
  id: int("id").autoincrement().primaryKey(),
  normalizedVerifiedEmail: varchar("normalizedVerifiedEmail", { length: 320 }),
  suspended: boolean("suspended").default(false).notNull(),
  sessionsValidAfter: timestamp("sessionsValidAfter").defaultNow().notNull(),
  reviewReason: varchar("reviewReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("canonical_people_verified_email_unique").on(table.normalizedVerifiedEmail)]);

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  canonicalPersonId: int("canonicalPersonId").references(() => canonicalPeople.id, { onDelete: "restrict" }),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  suspended: boolean("suspended").default(false).notNull(),
  // D-079: the Chargebee customer created for card validation (and reusable by
  // later provider flows). Set by the server only; never from the client.
  chargebeeCustomerId: varchar("chargebeeCustomerId", { length: 80 }),
  sessionsValidAfter: timestamp("sessionsValidAfter").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, table => [index("users_canonical_person_idx").on(table.canonicalPersonId)]);

// 0138: binary identifiers, lossless micro-USD and application-sampled UTC.
const coachAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const coachPrincipal = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(18) CHARACTER SET ascii COLLATE ascii_bin",
});
const coachFundingState = customType<{ data: "disabled" | "unfunded" | "authorized" | "expired" | "revoked"; driverData: string }>({
  dataType: () => "ENUM('disabled','unfunded','authorized','expired','revoked') CHARACTER SET ascii COLLATE ascii_bin",
});
const coachReceiptState = customType<{ data: "reserved" | "succeeded" | "failed" | "unknown"; driverData: string }>({
  dataType: () => "ENUM('reserved','succeeded','failed','unknown') CHARACTER SET ascii COLLATE ascii_bin",
});

export const reasonsCoachFundingPools = mysqlTable("reasonsCoachFundingPools", {
  id: coachAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  fundingAccountRef: coachAsciiChar("fundingAccountRef", { length: 64 }).notNull(),
  state: coachFundingState("state").notNull().default("disabled"),
  lifetimeCeilingMicros: bigint("lifetimeCeilingMicros", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
  consumedMicros: bigint("consumedMicros", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
  dailyCeilingMicros: bigint("dailyCeilingMicros", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
  policyRevision: int("policyRevision", { unsigned: true }).notNull().default(0),
  policyJson: json("policyJson").$type<ReasonsCoachPolicy>().default(sql`NULL`),
  fundingEvidenceRef: coachAsciiChar("fundingEvidenceRef", { length: 64 }).default(sql`NULL`),
  hardStopEvidenceRef: coachAsciiChar("hardStopEvidenceRef", { length: 64 }).default(sql`NULL`),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).default(sql`NULL`),
}, table => [
  uniqueIndex("coach_funding_account_unique").on(table.fundingAccountRef),
  ...Object.entries(REASONS_COACH_STORAGE.tables.reasonsCoachFundingPools.checks).map(([name, expression]) => check(name, sql.raw(expression))),
]);

export const reasonsCoachControl = mysqlTable("reasonsCoachControl", {
  id: tinyint("id", { unsigned: true }).notNull().primaryKey(),
  enabled: tinyint("enabled", { unsigned: true }).notNull().default(0),
  activePoolId: coachAsciiChar("activePoolId", { length: 36 }).default(sql`NULL`),
  policyRevision: int("policyRevision", { unsigned: true }).notNull().default(0),
  rootKeyCheck: coachAsciiChar("rootKeyCheck", { length: 64 }).default(sql`NULL`),
  highWaterAt: datetime("highWaterAt", { mode: "date", fsp: 3 }).default(sql`NULL`),
}, table => [
  index("coach_control_pool_idx").on(table.activePoolId),
  foreignKey({ name: "coach_control_pool_fk", columns: [table.activePoolId], foreignColumns: [reasonsCoachFundingPools.id] }).onDelete("restrict").onUpdate("restrict"),
  ...Object.entries(REASONS_COACH_STORAGE.tables.reasonsCoachControl.checks).map(([name, expression]) => check(name, sql.raw(expression))),
]);

export const reasonsCoachGlobalDays = mysqlTable("reasonsCoachGlobalDays", {
  dayUtc: date("dayUtc", { mode: "string" }).notNull().primaryKey(),
  requestCount: smallint("requestCount", { unsigned: true }).notNull().default(0),
  ceilingMicros: bigint("ceilingMicros", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
  consumedMicros: bigint("consumedMicros", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
}, () => Object.entries(REASONS_COACH_STORAGE.tables.reasonsCoachGlobalDays.checks).map(([name, expression]) => check(name, sql.raw(expression))));

export const reasonsCoachUserDays = mysqlTable("reasonsCoachUserDays", {
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  principal: coachPrincipal("principal").notNull(),
  requestCount: tinyint("requestCount", { unsigned: true }).notNull().default(0),
}, table => [
  primaryKey({ columns: [table.dayUtc, table.principal] }),
  index("coach_user_principal_day_idx").on(table.principal, table.dayUtc),
  foreignKey({ name: "coach_user_day_fk", columns: [table.dayUtc], foreignColumns: [reasonsCoachGlobalDays.dayUtc] }).onDelete("restrict").onUpdate("restrict"),
  ...Object.entries(REASONS_COACH_STORAGE.tables.reasonsCoachUserDays.checks).map(([name, expression]) => check(name, sql.raw(expression))),
]);

export const reasonsCoachReceipts = mysqlTable("reasonsCoachReceipts", {
  principal: coachPrincipal("principal").notNull(),
  keyDigest: coachAsciiChar("keyDigest", { length: 64 }).notNull(),
  accountId: int("accountId").notNull(),
  inputHmac: coachAsciiChar("inputHmac", { length: 64 }).notNull(),
  inputVersion: smallint("inputVersion", { unsigned: true }).notNull(),
  hmacVersion: smallint("hmacVersion", { unsigned: true }).notNull(),
  poolId: coachAsciiChar("poolId", { length: 36 }).notNull(),
  policyRevision: int("policyRevision", { unsigned: true }).notNull(),
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  liabilityMicros: bigint("liabilityMicros", { mode: "bigint", unsigned: true }).notNull(),
  state: coachReceiptState("state").notNull().default("reserved"),
  reservedAt: datetime("reservedAt", { mode: "date", fsp: 3 }).notNull(),
  dispatchedAt: datetime("dispatchedAt", { mode: "date", fsp: 3 }).default(sql`NULL`),
  completedAt: datetime("completedAt", { mode: "date", fsp: 3 }).default(sql`NULL`),
}, table => [
  primaryKey({ columns: [table.principal, table.keyDigest] }),
  index("coach_receipt_account_principal_idx").on(table.accountId, table.principal),
  index("coach_receipt_pool_idx").on(table.poolId),
  index("coach_receipt_day_principal_idx").on(table.dayUtc, table.principal),
  foreignKey({ name: "coach_receipt_account_fk", columns: [table.accountId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "coach_receipt_pool_fk", columns: [table.poolId], foreignColumns: [reasonsCoachFundingPools.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "coach_receipt_user_day_fk", columns: [table.dayUtc, table.principal], foreignColumns: [reasonsCoachUserDays.dayUtc, reasonsCoachUserDays.principal] }).onDelete("restrict").onUpdate("restrict"),
  ...Object.entries(REASONS_COACH_STORAGE.tables.reasonsCoachReceipts.checks).map(([name, expression]) => check(name, sql.raw(expression))),
]);

// DEVICE-SIGNIN-passkeys: passkey credentials for seeker sign-in (owner, Oct 26).
// A credential belongs to exactly one account (openId). Public key and counter are
// server state; the private key never leaves the person's device.
export const passkeyCredentials = mysqlTable("passkeyCredentials", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull(),
  credentialId: varchar("credentialId", { length: 255 }).notNull(),
  publicKey: text("publicKey").notNull(),
  counter: bigint("counter", { mode: "number" }).notNull().default(0),
  transports: varchar("transports", { length: 255 }),
  deviceName: varchar("deviceName", { length: 120 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
}, table => [uniqueIndex("passkey_credential_id_unique").on(table.credentialId), index("passkey_openid_idx").on(table.openId)]);

// Short-lived WebAuthn challenges (registration and login). Expired rows are
// ignored and swept on write.
export const passkeyChallenges = mysqlTable("passkeyChallenges", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }),
  challenge: varchar("challenge", { length: 255 }).notNull(),
  kind: mysqlEnum("kind", ["registration", "login"]).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("passkey_challenge_idx").on(table.challenge)]);

// D-057 (0129): exact migrated binary text types, not collation-based normalization.
const continuityAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 | 66 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const continuityAsciiSubject = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(255) CHARACTER SET ascii COLLATE ascii_bin",
});
const continuityUtf8Varchar = customType<{ data: string; driverData: string; config: { length: 255 | 320 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});

// 0135: session-chain revocations are additive storage. Readiness checks the
// exact deployed contract; startup reconciliation never creates or alters it.
export const sessionRevocations = mysqlTable("sessionRevocations", {
  sessionChainId: continuityAsciiChar("sessionChainId", { length: 36 }).notNull().primaryKey(),
  userId: int("userId").notNull(),
  revokedAt: datetime("revokedAt", { fsp: 3 }).notNull(),
  reason: mysqlEnum("reason", ["logout"]).notNull(),
}, table => [
  index("session_revocations_user_idx").on(table.userId),
  foreignKey({ name: "session_revocations_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("session_revocations_user_ck", sql`userId > 0`),
  check("session_revocations_uuid_ck", sql`REGEXP_LIKE(sessionChainId, '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', 'c')`),
  check("session_revocations_reason_ck", sql`reason = 'logout'`),
]);

export const identityEmailOwners = mysqlTable("identityEmailOwners", {
  normalizedVerifiedEmail: continuityUtf8Varchar("normalizedVerifiedEmail", { length: 320 }).notNull().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  canonicalUserId: int("canonicalUserId").notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  index("identity_email_owners_person_idx").on(table.canonicalPersonId),
  index("identity_email_owners_user_idx").on(table.canonicalUserId),
  foreignKey({ name: "identity_email_owners_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "identity_email_owners_user_fk", columns: [table.canonicalUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("identity_email_owners_ids_ck", sql`canonicalPersonId > 0 AND canonicalUserId > 0`),
  check("identity_email_owners_email_ck", sql`normalizedVerifiedEmail = LOWER(normalizedVerifiedEmail)
    AND CHAR_LENGTH(normalizedVerifiedEmail) = CHAR_LENGTH(TRIM(normalizedVerifiedEmail))
    AND REGEXP_LIKE(normalizedVerifiedEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c')`),
  check("identity_email_owners_time_ck", sql`createdAt >= '1000-01-01 00:00:00.000'`),
]);

export const referrerContinuityIntents = mysqlTable("referrerContinuityIntents", {
  intentId: continuityAsciiChar("intentId", { length: 36 }).notNull().primaryKey(),
  operationId: continuityAsciiChar("operationId", { length: 36 }).notNull(),
  version: tinyint("version", { unsigned: true }).$type<1>().notNull(),
  sourcePersonId: int("sourcePersonId").notNull(),
  sourceUserId: int("sourceUserId").notNull(),
  sessionKeyDigest: continuityAsciiChar("sessionKeyDigest", { length: 64 }).notNull(),
  sourceRevocationEpoch: bigint("sourceRevocationEpoch", { mode: "bigint", unsigned: true }).notNull(),
  expectedEmploymentVersion: int("expectedEmploymentVersion", { unsigned: true }).notNull(),
  purpose: mysqlEnum("purpose", ["personal_login", "employment_change", "employment_gap"]).notNull(),
  targetKind: mysqlEnum("targetKind", ["google", "password", "work_email_otp", "gap"]).notNull(),
  targetEmail: continuityUtf8Varchar("targetEmail", { length: 320 }),
  expectedWorkosUserId: continuityAsciiSubject("expectedWorkosUserId"),
  resetTokenDigest: continuityAsciiChar("resetTokenDigest", { length: 64 }),
  workEmailDomain: continuityUtf8Varchar("workEmailDomain", { length: 255 }),
  workEmailFingerprint: continuityAsciiChar("workEmailFingerprint", { length: 66 }),
  receiptDigest: continuityAsciiChar("receiptDigest", { length: 64 }),
  stateDigest: continuityAsciiChar("stateDigest", { length: 64 }).notNull(),
  state: mysqlEnum("state", ["pending", "proven", "committed", "cancelled", "expired"]).notNull(),
  attempts: smallint("attempts", { unsigned: true }).notNull(),
  // Structural typing only. Read/write boundaries must parse the complete shared receipt.
  proof: json("proof").$type<ContinuityProofReceipt>(),
  result: json("result").$type<ContinuityResult>(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  consumedAt: datetime("consumedAt", { fsp: 3 }),
  cancelledAt: datetime("cancelledAt", { fsp: 3 }),
  expiredAt: datetime("expiredAt", { fsp: 3 }),
}, table => [
  uniqueIndex("continuity_intents_state_unique").on(table.stateDigest),
  uniqueIndex("continuity_intents_operation_unique").on(table.sourceUserId, table.operationId),
  uniqueIndex("continuity_intents_reset_unique").on(table.resetTokenDigest),
  uniqueIndex("continuity_intents_receipt_unique").on(table.receiptDigest),
  index("continuity_intents_owner_idx").on(table.sourcePersonId, table.sourceUserId, table.createdAt),
  index("continuity_intents_due_idx").on(table.state, table.expiresAt),
  foreignKey({ name: "continuity_intents_person_fk", columns: [table.sourcePersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "continuity_intents_user_fk", columns: [table.sourceUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("continuity_intents_scalars_ck", sql`version = 1 AND sourcePersonId > 0 AND sourceUserId > 0
    AND sourceRevocationEpoch <= 9007199254740991`),
  check("continuity_intents_uuid_ck", sql`REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("continuity_intents_digest_ck", sql`REGEXP_LIKE(sessionKeyDigest, '^[a-f0-9]{64}$', 'c') AND REGEXP_LIKE(stateDigest, '^[a-f0-9]{64}$', 'c')
    AND (resetTokenDigest IS NULL OR REGEXP_LIKE(resetTokenDigest, '^[a-f0-9]{64}$', 'c'))
    AND (receiptDigest IS NULL OR REGEXP_LIKE(receiptDigest, '^[a-f0-9]{64}$', 'c'))
    AND (workEmailFingerprint IS NULL OR REGEXP_LIKE(workEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))`),
  check("continuity_intents_email_ck", sql`targetEmail IS NULL OR (
    targetEmail = LOWER(targetEmail) AND CHAR_LENGTH(targetEmail) = CHAR_LENGTH(TRIM(targetEmail))
    AND REGEXP_LIKE(targetEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c'))`),
  check("continuity_intents_subject_ck", sql`expectedWorkosUserId IS NULL
    OR REGEXP_LIKE(expectedWorkosUserId, '^[A-Za-z0-9_-]{1,255}$', 'c')`),
  check("continuity_intents_domain_ck", sql`workEmailDomain IS NULL
    OR REGEXP_LIKE(workEmailDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c')`),
  check("continuity_intents_target_ck", sql`(purpose = 'personal_login' AND targetKind = 'google' AND targetEmail IS NOT NULL
      AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
    OR (purpose = 'personal_login' AND targetKind = 'password' AND targetEmail IS NOT NULL
      AND (expectedWorkosUserId IS NULL) = (resetTokenDigest IS NULL)
      AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
    OR (purpose = 'employment_change' AND targetKind = 'work_email_otp' AND workEmailDomain IS NOT NULL
      AND workEmailFingerprint IS NOT NULL AND targetEmail IS NULL AND expectedWorkosUserId IS NULL AND resetTokenDigest IS NULL)
    OR (purpose = 'employment_gap' AND targetKind = 'gap' AND targetEmail IS NULL AND expectedWorkosUserId IS NULL
      AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)`),
  check("continuity_intents_json_ck", sql`(proof IS NULL OR JSON_TYPE(proof) = 'OBJECT')
    AND (result IS NULL OR JSON_TYPE(result) = 'OBJECT')`),
  check("continuity_intents_state_ck", sql`state IN ('pending','proven','committed','cancelled','expired')
    AND (state <> 'pending' OR proof IS NULL)
    AND (state NOT IN ('proven','committed') OR proof IS NOT NULL)
    AND (state = 'committed') = (result IS NOT NULL)
    AND (state = 'committed') = (consumedAt IS NOT NULL)
    AND (state = 'cancelled') = (cancelledAt IS NOT NULL)
    AND (state = 'expired') = (expiredAt IS NOT NULL)`),
  check("continuity_intents_time_ck", sql`createdAt >= '1000-01-01 00:00:00.000'
    AND COALESCE(TIMESTAMPDIFF(MICROSECOND, createdAt, expiresAt) = 600000000, FALSE)
    AND sourceRevocationEpoch <= TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00.000', createdAt) / 1000
    AND (consumedAt IS NULL OR consumedAt >= createdAt AND consumedAt < expiresAt)
    AND (cancelledAt IS NULL OR cancelledAt >= createdAt AND cancelledAt < expiresAt)
    AND (expiredAt IS NULL OR expiredAt >= expiresAt)`),
]);

export const referrerEmploymentEvents = mysqlTable("referrerEmploymentEvents", {
  canonicalPersonId: int("canonicalPersonId").notNull(),
  canonicalUserId: int("canonicalUserId").notNull(),
  employmentVersion: int("employmentVersion", { unsigned: true }).notNull(),
  operationId: continuityAsciiChar("operationId", { length: 36 }).notNull(),
  intentId: continuityAsciiChar("intentId", { length: 36 }).notNull(),
  version: tinyint("version", { unsigned: true }).$type<1>().notNull(),
  kind: mysqlEnum("kind", ["verified", "moved", "gap"]).notNull(),
  previousCompanyDomain: continuityUtf8Varchar("previousCompanyDomain", { length: 255 }),
  nextCompanyDomain: continuityUtf8Varchar("nextCompanyDomain", { length: 255 }),
  previousWorkEmailFingerprint: continuityAsciiChar("previousWorkEmailFingerprint", { length: 66 }),
  nextWorkEmailFingerprint: continuityAsciiChar("nextWorkEmailFingerprint", { length: 66 }),
  previousVerifiedAt: datetime("previousVerifiedAt", { fsp: 3 }),
  verifiedAt: datetime("verifiedAt", { fsp: 3 }),
  endedAt: datetime("endedAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ columns: [table.canonicalPersonId, table.employmentVersion] }),
  uniqueIndex("employment_events_operation_unique").on(table.canonicalPersonId, table.operationId),
  uniqueIndex("employment_events_intent_unique").on(table.intentId),
  index("employment_events_user_idx").on(table.canonicalUserId, table.employmentVersion),
  foreignKey({ name: "employment_events_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "employment_events_user_fk", columns: [table.canonicalUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "employment_events_intent_fk", columns: [table.intentId], foreignColumns: [referrerContinuityIntents.intentId] }).onDelete("restrict").onUpdate("restrict"),
  check("employment_events_scalars_ck", sql`version = 1 AND employmentVersion >= 1
    AND canonicalPersonId > 0 AND canonicalUserId > 0`),
  check("employment_events_uuid_ck", sql`REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("employment_events_fingerprints_ck", sql`(previousWorkEmailFingerprint IS NULL OR REGEXP_LIKE(previousWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))
    AND (nextWorkEmailFingerprint IS NULL OR REGEXP_LIKE(nextWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))`),
  check("employment_events_domains_ck", sql`(previousCompanyDomain IS NULL OR REGEXP_LIKE(previousCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))
    AND (nextCompanyDomain IS NULL OR REGEXP_LIKE(nextCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))`),
  check("employment_events_previous_ck", sql`(previousCompanyDomain IS NULL AND previousWorkEmailFingerprint IS NULL AND previousVerifiedAt IS NULL)
    OR (previousCompanyDomain IS NOT NULL AND previousWorkEmailFingerprint IS NOT NULL AND previousVerifiedAt IS NOT NULL)`),
  check("employment_events_next_ck", sql`(nextCompanyDomain IS NULL AND nextWorkEmailFingerprint IS NULL AND verifiedAt IS NULL)
    OR (nextCompanyDomain IS NOT NULL AND nextWorkEmailFingerprint IS NOT NULL AND verifiedAt IS NOT NULL)`),
  check("employment_events_kind_ck", sql`(kind = 'verified' AND previousCompanyDomain IS NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NULL)
    OR (kind = 'moved' AND previousCompanyDomain IS NOT NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)
    OR (kind = 'gap' AND nextCompanyDomain IS NULL
      AND ((previousCompanyDomain IS NULL AND endedAt IS NULL)
        OR (previousCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)))`),
  check("employment_events_time_ck", sql`createdAt >= '1000-01-01 00:00:00.000'
    AND (previousVerifiedAt IS NULL OR previousVerifiedAt >= '1000-01-01 00:00:00.000' AND previousVerifiedAt <= createdAt)
    AND (verifiedAt IS NULL OR verifiedAt >= '1000-01-01 00:00:00.000' AND verifiedAt <= createdAt)`),
]);

export const verifiedLoginAliases = mysqlTable("verifiedLoginAliases", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  subject: varchar("subject", { length: 255 }).notNull(),
  openId: varchar("openId", { length: 64 }).notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull().references(() => canonicalPeople.id, { onDelete: "cascade" }),
  canonicalUserId: int("canonicalUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  normalizedVerifiedEmail: varchar("normalizedVerifiedEmail", { length: 320 }),
  verifiedAt: timestamp("verifiedAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  retiredAt: datetime("retiredAt", { fsp: 3 }),
  retiredEmploymentVersion: int("retiredEmploymentVersion", { unsigned: true }),
  retirementReason: mysqlEnum("retirementReason", ["moved", "gap"]),
}, table => [uniqueIndex("verified_login_alias_provider_subject_unique").on(table.provider, table.subject), uniqueIndex("verified_login_alias_open_id_unique").on(table.openId), index("verified_login_alias_person_idx").on(table.canonicalPersonId),
  index("verified_login_alias_retired_event_idx").on(table.canonicalPersonId, table.retiredEmploymentVersion),
  foreignKey({ name: "verified_login_alias_retired_event_fk", columns: [table.canonicalPersonId, table.retiredEmploymentVersion], foreignColumns: [referrerEmploymentEvents.canonicalPersonId, referrerEmploymentEvents.employmentVersion] }).onDelete("restrict").onUpdate("restrict"),
  check("verified_login_alias_retirement_ck", sql`(retiredAt IS NULL AND retiredEmploymentVersion IS NULL AND retirementReason IS NULL) OR (retiredAt IS NOT NULL AND retiredAt >= '1000-01-01 00:00:00.000' AND retiredEmploymentVersion IS NOT NULL AND retiredEmploymentVersion >= 1 AND retirementReason IS NOT NULL AND retirementReason IN ('moved','gap'))`),
]);

export const identityLinkAudits = mysqlTable("identityLinkAudits", {
 id: int("id").autoincrement().primaryKey(), canonicalPersonId: int("canonicalPersonId"), canonicalUserId: int("canonicalUserId"), provider: varchar("provider", {length:32}), subject: varchar("subject", {length:255}), action: varchar("action", {length:80}).notNull(), evidence: text("evidence"), createdAt: timestamp("createdAt").defaultNow().notNull()
}, table => [index("identity_link_audit_person_idx").on(table.canonicalPersonId, table.createdAt)]);

export const profiles = mysqlTable("profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountType: mysqlEnum("accountType", ["job_seeker", "referrer", "employer"]),
  headline: varchar("headline", { length: 180 }),
  location: varchar("location", { length: 120 }),
  bio: text("bio"),
  company: varchar("company", { length: 160 }),
  workEmailDomain: varchar("workEmailDomain", { length: 255 }),
  workEmailVerifiedAt: timestamp("workEmailVerifiedAt"),
  // D-494/D-529: day-25 one-click confirm email last sent (at most one per person per day).
  workEmailConfirmSentAt: timestamp("workEmailConfirmSentAt"),
  // D-494: a hard-bounced or suppressed work address counts as stale at once; a new code clears it.
  workEmailBouncedAt: timestamp("workEmailBouncedAt"),
  currentTitle: varchar("currentTitle", { length: 160 }),
  resumeUrl: varchar("resumeUrl", { length: 1024 }),
  skills: text("skills"),
  openTo: text("openTo"),
  experience: text("experience"),
  expertise: text("expertise"),
  referralCapacity: int("referralCapacity").default(3),
  isOnboarded: boolean("isOnboarded").default(false).notNull(),
  // Talent discovery is strictly opt-in: a seeker must explicitly turn this on
  // before employers can ever see them in the anonymized talent list.
  anonymityOptIn: boolean("anonymityOptIn").default(false).notNull(),
  handle: varchar("handle", { length: 40 }),
  profileVisibility: mysqlEnum("profileVisibility", ["public", "link", "private"]).default("private").notNull(),
  preferAreas: text("preferAreas"),
  preferLevels: text("preferLevels"),
  referrerVisibility: mysqlEnum("referrerVisibility", ["anon", "named"]).default("anon").notNull(),
  notifyNewAsk: boolean("notifyNewAsk").default(true).notNull(),
  notifyDigest: boolean("notifyDigest").default(false).notNull(),
  paused: boolean("paused").default(false).notNull(),
  // Seeker setup answers (queue task 8). Roles live in openTo.
  experienceLevel: varchar("experienceLevel", { length: 40 }),
  seekerGoal: varchar("seekerGoal", { length: 60 }),
  searchCity: varchar("searchCity", { length: 120 }),
  searchCountries: varchar("searchCountries", { length: 240 }),
  searchRemote: boolean("searchRemote"),
  workAuthorization: varchar("workAuthorization", { length: 80 }),
  workLinkKinds: text("workLinkKinds"),
  defaultResumeAttachmentId: int("defaultResumeAttachmentId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("profiles_user_id_unique").on(table.userId), uniqueIndex("profiles_handle_unique").on(table.handle), index("profiles_work_email_domain_idx").on(table.workEmailDomain)]);

export const workItems = mysqlTable("workItems", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 160 }).notNull(),
  kind: mysqlEnum("kind", ["case_study", "project", "article", "code", "other"]).default("other").notNull(),
  source: varchar("source", { length: 80 }),
  url: varchar("url", { length: 2048 }),
  pinned: boolean("pinned").default(false).notNull(),
  visibleOnProfile: boolean("visibleOnProfile").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("work_items_user_idx").on(table.userId)]);

export const safetyReports = mysqlTable("safetyReports", {
  id: int("id").autoincrement().primaryKey(),
  reporterUserId: int("reporterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 80 }).notNull(),
  details: text("details"),
  referralRequestId: int("referralRequestId").references(() => referralRequests.id, { onDelete: "set null" }),
  reportedUserId: int("reportedUserId").references(() => users.id, { onDelete: "set null" }),
  urgent: boolean("urgent").default(false).notNull(),
  status: mysqlEnum("status", ["open", "under_review", "resolved", "dismissed"]).default("open").notNull(),
  severity: varchar("severity", { length: 8 }).default("normal").notNull(),
  dueAt: timestamp("dueAt"),
  // NO-SHOW-ban (D-1131): the confirmed call a no-show report is about, and - while the
  // reported account is suspended pending review - the moment that provisional hold lapses
  // if nobody decides. A permanent ban has no lapse.
  callId: int("callId"),
  holdLapsesAt: timestamp("holdLapsesAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("safety_reports_reporter_idx").on(table.reporterUserId), index("safety_reports_status_idx").on(table.status), index("safety_reports_call_idx").on(table.callId)]);

// Per-report case file (task 5 phase 1): reviewer notes and the audit trail. Admin-visible only.
export const moderationEvents = mysqlTable("moderationEvents", {
  id: int("id").autoincrement().primaryKey(),
  reportId: int("reportId").notNull().references(() => safetyReports.id, { onDelete: "cascade" }),
  actorKind: varchar("actorKind", { length: 12 }).notNull(),
  actorUserId: int("actorUserId"),
  kind: varchar("kind", { length: 32 }).notNull(),
  note: varchar("note", { length: 600 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("moderation_events_report_idx").on(table.reportId, table.createdAt)]);

// Filing-time copy of the reporter's own request thread (task 5 phase 1b). Insert-only; admin-visible only.
export const moderationEvidence = mysqlTable("moderationEvidence", {
  id: int("id").autoincrement().primaryKey(),
  reportId: int("reportId").notNull().references(() => safetyReports.id, { onDelete: "cascade" }),
  seq: int("seq").notNull(),
  sender: varchar("sender", { length: 10 }).notNull(),
  body: text("body").notNull(),
  sentAt: timestamp("sentAt").notNull(),
  capturedAt: timestamp("capturedAt").defaultNow().notNull(),
}, table => [index("moderation_evidence_report_idx").on(table.reportId, table.seq)]);

// NO-SHOW-ban (D-1131, 23 Dec 2026): the call both sides agreed, which is what a no-show is
// measured against. Either side proposes; the other side confirms, and only a confirmed call
// whose start time has passed can carry a no-show report. Attendance is recorded per side so a
// report can never be the only statement on file. Additive, empty table.
export const referralCalls = mysqlTable("referralCalls", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  proposedByUserId: int("proposedByUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  startsAt: timestamp("startsAt").notNull(),
  minutes: int("minutes").notNull().default(15),
  status: mysqlEnum("status", ["proposed", "confirmed", "declined", "cancelled"]).default("proposed").notNull(),
  confirmedAt: timestamp("confirmedAt"),
  seekerAttendance: mysqlEnum("seekerAttendance", ["pending", "attended", "missed"]).default("pending").notNull(),
  referrerAttendance: mysqlEnum("referrerAttendance", ["pending", "attended", "missed"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("referral_calls_request_idx").on(table.referralRequestId, table.startsAt),
  index("referral_calls_status_idx").on(table.status, table.startsAt),
]);

// NO-SHOW-ban (D-1131): what a permanent ban is enforced on. Only hashes are stored - the
// banned person's email and mobile are normalised (one number, one key) and hashed with the
// deployment pepper, so the table never holds an address in the clear. nameKey is recorded for
// the reviewer and matched as a signal only: people share names, so a name alone never blocks a
// sign-up. A row per identity, so one ban can block an email and a mobile independently.
export const bannedIdentities = mysqlTable("bannedIdentities", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").references(() => users.id, { onDelete: "set null" }),
  reportId: int("reportId").references(() => safetyReports.id, { onDelete: "set null" }),
  emailHash: varchar("emailHash", { length: 64 }),
  phoneHash: varchar("phoneHash", { length: 64 }),
  nameKey: varchar("nameKey", { length: 120 }),
  reason: varchar("reason", { length: 600 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  index("banned_identities_email_idx").on(table.emailHash),
  index("banned_identities_phone_idx").on(table.phoneHash),
  index("banned_identities_name_idx").on(table.nameKey),
  index("banned_identities_user_idx").on(table.userId),
]);

// Per-account display preferences (queue task 25). NULL = use this device.
export const accountPreferences = mysqlTable("accountPreferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  timeZone: varchar("timeZone", { length: 64 }),
  dateFormat: varchar("dateFormat", { length: 8 }),
  // D-093.capture (0121): the chosen visible language and the write-once
  // signup subtag. Both stay null until capture is enabled by the release row.
  language: varchar("language", { length: 16 }),
  signupLanguage: varchar("signupLanguage", { length: 16 }),
  // D-1245 (0190): the closed experiment/channel labels captured once at signup, beside signupLanguage.
  signupExperiment: varchar("signupExperiment", { length: 40 }),
  signupChannel: varchar("signupChannel", { length: 40 }),
  // GIVING-card (0169, D-557): opt-in public giving record; off by default, placement flags expose nothing while off.
  givingCardEnabled: boolean("givingCardEnabled").default(false).notNull(),
  givingCardShowOnLink: boolean("givingCardShowOnLink").default(true).notNull(),
  givingCardShowOnLinkedIn: boolean("givingCardShowOnLinkedIn").default(true).notNull(),
  givingCardShowBesideName: boolean("givingCardShowBesideName").default(true).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("account_preferences_user_unique").on(table.userId)]);

export const companySuggestions = mysqlTable("companySuggestions", {
  id: int("id").autoincrement().primaryKey(),
  submitterUserId: int("submitterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyName: varchar("companyName", { length: 160 }).notNull(),
  website: varchar("website", { length: 512 }),
  // Job function taxonomy (0104): a JOB_FUNCTIONS value from shared/jobFunctions.ts
  // chosen on a seeker demand vote; NULL means the seeker chose nothing. Reads
  // parse with parseJobFunction, so an unknown stored value becomes null.
  jobFunction: varchar("jobFunction", { length: 32 }),
  role: mysqlEnum("role", ["seeker", "employee"]).default("seeker").notNull(),
  status: mysqlEnum("status", ["open", "under_review", "approved", "dismissed"]).default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("company_suggestions_submitter_idx").on(table.submitterUserId), index("company_suggestions_status_idx").on(table.status)]);

// Server-owned company directory (0076). Contract: shared/companies.ts.
// Availability is derived on read from verified referrers, never stored.
// updatedAt is written by the app from the JS clock (invariant 5).
export const companies = mysqlTable("companies", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  initials: varchar("initials", { length: 4 }).notNull(),
  industry: varchar("industry", { length: 80 }).notNull(),
  location: varchar("location", { length: 80 }).notNull(),
  functions: text("functions").notNull(), // JSON array of function labels
  blurb: varchar("blurb", { length: 240 }).notNull(),
  status: mysqlEnum("status", ["listed", "hidden"]).default("listed").notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, table => [uniqueIndex("companies_slug_unique").on(table.slug), index("companies_status_sort_idx").on(table.status, table.sortOrder)]);

export const companyDomains = mysqlTable("companyDomains", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  domain: varchar("domain", { length: 255 }).notNull(), // lowercase
  isPrimary: boolean("isPrimary").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("company_domains_domain_unique").on(table.domain), index("company_domains_company_idx").on(table.companyId)]);

// EXPLORE-clean-slugs (0149): a retired company slug keeps resolving to its company, so an address
// that was public once still lands on the page. Written only by the slug rename migration; read by
// the /explore/:slug redirect. `retiredSlug` is the whole key: one company may retire several.
export const companySlugAliases = mysqlTable("companySlugAliases", {
  retiredSlug: varchar("retiredSlug", { length: 64 }).primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { fsp: 3 }).defaultNow().notNull(),
}, table => [index("company_slug_aliases_company_idx").on(table.companyId)]);

// D-099 slice A (D-374, 0127): one current, sourced referral-bonus figure per
// company, entered by an admin who read it on the employer's own site. The
// employer sets and pays its own programme; skipwait.me never pays referrers
// (D-055, D-063). Contract: shared/referralBonus.ts.
export const companyReferralBonuses = mysqlTable("companyReferralBonuses", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  amountMinor: bigint("amountMinor", { mode: "number" }).notNull(),
  currency: char("currency", { length: 3 }).notNull(),
  upTo: boolean("upTo").default(false).notNull(),
  scopeNote: varchar("scopeNote", { length: 120 }),
  sourceUrl: varchar("sourceUrl", { length: 2048 }).notNull(),
  checkedAt: timestamp("checkedAt").notNull(),
  status: mysqlEnum("status", ["published", "withdrawn"]).default("published").notNull(),
  updatedByUserId: int("updatedByUserId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("company_referral_bonuses_company_unique").on(table.companyId)]);

// D-099 slice A (D-374, 0127): a signed-in person's report about a figure.
// `new_source` is stored but never offered (ruling 7). The reporter's note never
// reaches the activity log.
export const companyBonusReports = mysqlTable("companyBonusReports", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  reporterUserId: int("reporterUserId").notNull(),
  reason: mysqlEnum("reason", ["figure_changed", "source_gone", "not_this_company", "new_source", "other"]).notNull(),
  note: varchar("note", { length: 280 }),
  suggestedSourceUrl: varchar("suggestedSourceUrl", { length: 2048 }),
  status: mysqlEnum("status", ["open", "fixed", "dismissed"]).default("open").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  reviewedAt: timestamp("reviewedAt"),
  reviewedByUserId: int("reviewedByUserId"),
}, table => [index("company_bonus_reports_status_idx").on(table.status, table.createdAt), index("company_bonus_reports_reporter_idx").on(table.reporterUserId, table.createdAt)]);

// Job catalog (0120, D-174-job-catalog packet section 5.5). Sources are
// registered by an admin with evidence and verified by a human; the sync job
// fills catalogJobs from verified boards. Launch-gated: see JOB_CATALOG_ENABLED
// in shared/jobCatalog.ts.
export const companyJobSources = mysqlTable("companyJobSources", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 20 }).notNull(), // jobCatalogProviderSchema; "greenhouse" in this row
  boardToken: varchar("boardToken", { length: 120 }).notNull(),
  evidenceUrl: varchar("evidenceUrl", { length: 2048 }).notNull(),
  verifiedAt: timestamp("verifiedAt"),
  lastFetchedAt: timestamp("lastFetchedAt"),
  lastCount: int("lastCount"),
  etag: varchar("etag", { length: 255 }), // 0136; exact strong/weak board validator, never public
  // OPS-source-failure-record (25 Dec 2026): what the last failed read said - the kind, the reason and the reader's
  // own detail, truncated to the column. Nullable with no default: an existing row's failure history is unknown.
  // BUG-7566 (31 Dec 2026): `lastFailure` is the failure in force NOW and is cleared by the next read that succeeds;
  // `lastFailureText` and `lastFailureAt` keep the most recent failure ever recorded, so history survives without a
  // healthy row reporting a failure.
  lastFailure: varchar("lastFailure", { length: 500 }),
  lastFailureText: varchar("lastFailureText", { length: 500 }),
  lastFailureAt: timestamp("lastFailureAt"),
  // JOBS-not-found-streak (29 Dec 2026): consecutive reads that answered "this board does not exist" (404/410 from the
  // provider's own API). Only that kind advances it - a throttle, a 5xx or an unparseable body resets it to 0, because
  // three not-founds separated by other failures are not the same evidence. Three in a row closes this source's open
  // postings and marks it dead, which is the case the quiet-source rule cannot reach: that one only closes rows whose
  // source is still "verified", and a board that 404s is failing.
  consecutiveNotFound: int("consecutiveNotFound").notNull().default(0),
  // JOBS-refusal-record (31 Dec 2026): attempt metadata, never board state. `lastAttemptAt` is when we last asked the
  // board whatever the answer was; `consecutiveRefusals` counts throttles and refusals in a row and any publishing read
  // resets it. The sweep used to leave a refused board untouched - status verified, lastFailure null, timestamps frozen -
  // so a board turned away every hour was indistinguishable from a healthy one, and one throttling host also stopped
  // every board behind it in its provider lane. Neither column touches status, lastFailure, lastCount or lastFetchedAt:
  // D-1099 still holds, but "we were refused" and "nothing happened" must not be the same record.
  lastAttemptAt: timestamp("lastAttemptAt"),
  consecutiveRefusals: int("consecutiveRefusals").notNull().default(0),
  status: mysqlEnum("status", ["verified", "unverified", "failing", "dead"]).default("unverified").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, table => [uniqueIndex("company_job_sources_provider_token_unique").on(table.provider, table.boardToken), index("company_job_sources_company_idx").on(table.companyId)]);

/**
 * The catalogJobs text columns a provider fills, and how many characters each holds (P0-catalog-field-clamp,
 * JOBS-engine §3.5). The catalog sync fits provider text to these lengths (server/jobSources/catalogText.ts), so the
 * limit always follows the column. A longer value makes MySQL refuse the whole board (ER_DATA_TOO_LONG). Changing a
 * length here is a column change and still needs its own additive migration.
 */
export const CATALOG_JOB_TEXT_LIMITS = { externalId: 190, title: 300, rawLocation: 300, department: 200, applyUrl: 2048 } as const;

// JOBS-search-scale-migration (0155): the search mirror keeps the migrated ASCII token columns explicit.
// Drizzle 0.45.2 cannot express MySQL FULLTEXT with its index builder, so the title FULLTEXT index is
// exported as explicit metadata below and validated by server/schemaReconcile; it is never replaced by a
// BTREE index under the same name or an invalid `.using("fulltext")`.
const catalogJobEmploymentType = customType<{ data: "full_time" | "part_time" | "contract" | "temporary" | "internship" | "unknown"; driverData: string }>({
  dataType: () => "ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin",
});
const catalogJobSalaryPeriod = customType<{ data: "year" | "month" | "day" | "hour"; driverData: string }>({
  dataType: () => "ENUM('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin",
});
const catalogJobAsciiChar = customType<{ data: string; driverData: string; config: { length: 3 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});

export const CATALOG_JOB_TITLE_FULLTEXT_INDEX = {
  table: "catalogJobs", name: "catalog_jobs_title_fulltext", type: "FULLTEXT", columns: ["title"], nonUnique: true, visible: true,
} as const;

export const catalogJobs = mysqlTable("catalogJobs", {
  id: int("id").autoincrement().primaryKey(),
  companyId: int("companyId").notNull().references(() => companies.id, { onDelete: "cascade" }),
  sourceId: int("sourceId").notNull().references(() => companyJobSources.id, { onDelete: "cascade" }),
  externalId: varchar("externalId", { length: CATALOG_JOB_TEXT_LIMITS.externalId }).notNull(),
  title: varchar("title", { length: CATALOG_JOB_TEXT_LIMITS.title }).notNull(),
  rawLocation: varchar("rawLocation", { length: CATALOG_JOB_TEXT_LIMITS.rawLocation }),
  locations: text("locations").notNull(), // JSON array of normalized location labels
  workMode: mysqlEnum("workMode", ["onsite", "hybrid", "remote", "unknown"]).default("unknown").notNull(),
  department: varchar("department", { length: CATALOG_JOB_TEXT_LIMITS.department }),
  jobFunction: varchar("jobFunction", { length: 60 }), // classifyJobFunction; null when unknown
  level: int("level").notNull(), // 1-10 per packet section 4.3 (assignJobLevel)
  applyUrl: varchar("applyUrl", { length: CATALOG_JOB_TEXT_LIMITS.applyUrl }).notNull(),
  snippet: varchar("snippet", { length: 400 }).notNull().default(""),
  publishedAt: timestamp("publishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
  firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
  lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
  // JOBS-full-read (owner, 25 Dec 2026): the last full read that actually returned this posting. A 304 asserts the
  // board's list is unchanged and does not move it, so this is the only timestamp the page may derive validThrough
  // from. Nullable with no default: a row that predates the column has no honest value and gets none.
  lastFullReadAt: timestamp("lastFullReadAt"),
  closedAt: timestamp("closedAt"),
  // JOBS-search-scale-migration 0155: nullable, no default; legacy rows stay NULL.
  employmentType: catalogJobEmploymentType("employmentType"),
  salaryMin: int("salaryMin"),
  salaryMax: int("salaryMax"),
  salaryCurrency: catalogJobAsciiChar("salaryCurrency", { length: 3 }),
  salaryPeriod: catalogJobSalaryPeriod("salaryPeriod"),
  dedupeKey: catalogJobAsciiChar("dedupeKey", { length: 64 }),
}, table => [uniqueIndex("catalog_jobs_source_external_unique").on(table.sourceId, table.externalId), index("catalog_jobs_company_closed_idx").on(table.companyId, table.closedAt), index("catalog_jobs_company_level_idx").on(table.companyId, table.level), index("catalog_jobs_dedupe_idx").on(table.dedupeKey)]);

// SEO-company-migration 0133: durable, public-only company snapshot inventory.
// The aggregate-free payload is parsed by server/companySeoSnapshot; refreshGeneration
// is reserved durably so an older source read cannot overwrite newer content.
export const companySeoSnapshots = mysqlTable("companySeoSnapshots", {
  // 0133 creates domain and digest as ascii_bin and names its foreign key; the schema matches exactly, so a
  // drizzle-kit push builds the same table the migration validates (e2e journeys, GATE-migration-apply).
  domain: continuityAsciiSubject("domain").notNull(),
  companyId: int("companyId"),
  schemaVersion: tinyint("schemaVersion", { unsigned: true }).default(1).notNull(),
  refreshGeneration: bigint("refreshGeneration", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  generation: bigint("generation", { mode: "bigint", unsigned: true }),
  payload: json("payload").$type<CompanySeoSnapshotPayload>(),
  digest: continuityAsciiChar("digest", { length: 64 }),
  checkedAt: datetime("checkedAt", { fsp: 3 }),
  expiresAt: datetime("expiresAt", { fsp: 3 }),
  generatedAt: datetime("generatedAt", { fsp: 3 }),
  contentLastmod: datetime("contentLastmod", { fsp: 3 }),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ columns: [table.domain] }),
  index("company_seo_snapshots_expiry_idx").on(table.expiresAt, table.domain),
  index("company_seo_snapshots_company_idx").on(table.companyId),
  foreignKey({ name: "company_seo_snapshots_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("set null").onUpdate("restrict"),
]);

// SEARCH-board-discovery (0137): public candidates only, not directory/source admission.
// Keep BIGINT driver values lossless; strict store reads must enforce safe integers.
const boardDiscoveryAsciiVarchar = customType<{ data: string; driverData: string; config: { length: 20 | 21 | 63 | 80 | 100 | 255 | 2000 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const boardDiscoveryAsciiChar = customType<{ data: string; driverData: string; config: { length: 7 | 15 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const boardDiscoveryName = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
// Buffer avoids the built-in binary builder's lossy UTF-8 string conversion.
const boardDiscoveryLeaseOwner = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "binary(16)" });
// Uppercase ENUM preserves custom collation in drizzle-kit's snapshot (see feedback).
const boardDiscoverySource = customType<{ data: BoardDiscoverySource; driverData: string }>({
  dataType: () => "ENUM('common_crawl','wikidata') CHARACTER SET ascii COLLATE ascii_bin",
});
const boardDiscoveryOutcome = customType<{ data: "pending" | "proving" | "proven" | "no_proof" | "source_unavailable" | "identity_conflict"; driverData: string }>({
  dataType: () => "ENUM('pending','proving','proven','no_proof','source_unavailable','identity_conflict') CHARACTER SET ascii COLLATE ascii_bin",
});
const boardDiscoveryCursorState = customType<{ data: "pending" | "reading" | "complete" | "capped" | "source_unavailable"; driverData: string }>({
  dataType: () => "ENUM('pending','reading','complete','capped','source_unavailable') CHARACTER SET ascii COLLATE ascii_bin",
});
const boardDiscoveryInflightKind = customType<{ data: "metadata" | "count" | "page"; driverData: string }>({
  dataType: () => "ENUM('metadata','count','page') CHARACTER SET ascii COLLATE ascii_bin",
});
const boardDiscoveryError = customType<{ data: "policy_disallowed" | "http_403" | "http_429" | "http_503" | "network" | "invalid_schema" | "over_cap" | "storage" | "identity_conflict" | "no_proof"; driverData: string }>({
  dataType: () => "ENUM('policy_disallowed','http_403','http_429','http_503','network','invalid_schema','over_cap','storage','identity_conflict','no_proof') CHARACTER SET ascii COLLATE ascii_bin",
});

export const boardDiscoveryCandidates = mysqlTable("boardDiscoveryCandidates", {
  id: bigint("id", { mode: "bigint", unsigned: true }).autoincrement().primaryKey(),
  source: boardDiscoverySource("source").notNull(),
  provider: boardDiscoveryAsciiVarchar("provider", { length: 20 }).$type<BoardDiscoveryProvider>(),
  token: boardDiscoveryAsciiVarchar("token", { length: 63 }),
  boardUrl: boardDiscoveryAsciiVarchar("boardUrl", { length: 2000 }),
  domain: boardDiscoveryAsciiVarchar("domain", { length: 255 }),
  name: boardDiscoveryName("name"),
  entityId: boardDiscoveryAsciiVarchar("entityId", { length: 21 }),
  employeeCount: bigint("employeeCount", { mode: "bigint", unsigned: true }),
  conflictBoardUrl: boardDiscoveryAsciiVarchar("conflictBoardUrl", { length: 2000 }),
  conflictEntityId: boardDiscoveryAsciiVarchar("conflictEntityId", { length: 21 }),
  firstSeen: datetime("firstSeen", { fsp: 3 }).notNull(),
  lastSeen: datetime("lastSeen", { fsp: 3 }).notNull(),
  lastTriedMonth: boardDiscoveryAsciiChar("lastTriedMonth", { length: 7 }),
  nextEligibleAt: datetime("nextEligibleAt", { fsp: 3 }).notNull(),
  outcome: boardDiscoveryOutcome("outcome").default("pending").notNull(),
  liveJobCount: int("liveJobCount", { unsigned: true }),
  liveJobObservedAt: datetime("liveJobObservedAt", { fsp: 3 }),
  resolvedDomain: boardDiscoveryAsciiVarchar("resolvedDomain", { length: 255 }),
  resolvedName: boardDiscoveryName("resolvedName"),
  proofProvider: boardDiscoveryAsciiVarchar("proofProvider", { length: 20 }).$type<BoardDiscoveryProvider>(),
  proofToken: boardDiscoveryAsciiVarchar("proofToken", { length: 63 }),
  proofBoardUrl: boardDiscoveryAsciiVarchar("proofBoardUrl", { length: 2000 }),
  leaseOwner: boardDiscoveryLeaseOwner("leaseOwner"),
  leaseUntil: datetime("leaseUntil", { fsp: 3 }),
  fence: bigint("fence", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  lastError: boardDiscoveryError("lastError"),
}, table => [
  uniqueIndex("bd_candidates_board_uq").on(table.provider, table.token),
  uniqueIndex("bd_candidates_domain_uq").on(table.domain),
  index("bd_candidates_due_idx").on(table.outcome, table.nextEligibleAt, table.id),
  check("bd_candidates_fence_ck", sql`(fence <= 9007199254740991)`),
  check("bd_candidates_employeeCount_ck", sql`((employeeCount IS NULL) OR (employeeCount <= 9007199254740991))`),
  check("bd_candidates_branch_ck", sql`(((source = 'common_crawl') AND (provider IS NOT NULL) AND (token IS NOT NULL) AND (boardUrl IS NOT NULL) AND (domain IS NULL) AND (name IS NULL) AND (entityId IS NULL) AND (employeeCount IS NULL) AND (conflictEntityId IS NULL)) OR ((source = 'wikidata') AND (domain IS NOT NULL) AND (name IS NOT NULL) AND (entityId IS NOT NULL) AND (provider IS NULL) AND (token IS NULL) AND (boardUrl IS NULL) AND (conflictBoardUrl IS NULL)))`),
  check("bd_candidates_provider_ck", sql`((provider IS NULL) OR (provider IN ('greenhouse', 'lever', 'ashby', 'workable', 'personio', 'teamtailor', 'recruitee')))`),
  check("bd_candidates_proofProvider_ck", sql`((proofProvider IS NULL) OR (proofProvider IN ('greenhouse', 'lever', 'ashby', 'workable', 'personio', 'teamtailor', 'recruitee')))`),
  check("bd_candidates_token_ck", sql`((token IS NULL) OR (REGEXP_LIKE(token, '^[a-z0-9][a-z0-9-]{0,62}$', 'c') AND (REGEXP_LIKE(token, '^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$', 'c') = 0)))`),
  check("bd_candidates_proofToken_ck", sql`((proofToken IS NULL) OR (REGEXP_LIKE(proofToken, '^[a-z0-9][a-z0-9-]{0,62}$', 'c') AND (REGEXP_LIKE(proofToken, '^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$', 'c') = 0)))`),
  check("bd_candidates_domain_ck", sql`((domain IS NULL) OR (REGEXP_LIKE(domain, '^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$', 'c') AND ((SUBSTRING_INDEX(domain, '.', -1) IN ('test', 'example', 'invalid', 'localhost', 'local', 'internal', 'onion', 'arpa')) = 0) AND (REGEXP_LIKE(domain, '(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$', 'c') = 0)))`),
  check("bd_candidates_resolvedDomain_ck", sql`((resolvedDomain IS NULL) OR (REGEXP_LIKE(resolvedDomain, '^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$', 'c') AND ((SUBSTRING_INDEX(resolvedDomain, '.', -1) IN ('test', 'example', 'invalid', 'localhost', 'local', 'internal', 'onion', 'arpa')) = 0) AND (REGEXP_LIKE(resolvedDomain, '(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$', 'c') = 0)))`),
  check("bd_candidates_entityId_ck", sql`((entityId IS NULL) OR REGEXP_LIKE(entityId, '^Q[1-9][0-9]*$', 'c'))`),
  check("bd_candidates_conflictEntityId_ck", sql`((conflictEntityId IS NULL) OR REGEXP_LIKE(conflictEntityId, '^Q[1-9][0-9]*$', 'c'))`),
  check("bd_candidates_boardUrl_length_ck", sql`((boardUrl IS NULL) OR (CHAR_LENGTH(TRIM(boardUrl)) > 0))`),
  check("bd_candidates_conflictBoardUrl_length_ck", sql`((conflictBoardUrl IS NULL) OR (CHAR_LENGTH(TRIM(conflictBoardUrl)) > 0))`),
  check("bd_candidates_name_length_ck", sql`((name IS NULL) OR (CHAR_LENGTH(TRIM(name)) > 0))`),
  check("bd_candidates_resolvedName_length_ck", sql`((resolvedName IS NULL) OR (CHAR_LENGTH(TRIM(resolvedName)) > 0))`),
  check("bd_candidates_proofBoardUrl_length_ck", sql`((proofBoardUrl IS NULL) OR (CHAR_LENGTH(TRIM(proofBoardUrl)) > 0))`),
  check("bd_candidates_month_ck", sql`((lastTriedMonth IS NULL) OR REGEXP_LIKE(lastTriedMonth, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c'))`),
  check("bd_candidates_seen_ck", sql`(firstSeen <= lastSeen)`),
  check("bd_candidates_live_ck", sql`((liveJobCount IS NULL) = (liveJobObservedAt IS NULL))`),
  check("bd_candidates_lease_ck", sql`((leaseOwner IS NULL) = (leaseUntil IS NULL))`),
  check("bd_candidates_proving_ck", sql`(((outcome = 'proving') = 0) OR (leaseOwner IS NOT NULL))`),
  check("bd_candidates_proof_pair_ck", sql`(((resolvedDomain IS NULL) AND (resolvedName IS NULL) AND (proofProvider IS NULL) AND (proofToken IS NULL) AND (proofBoardUrl IS NULL)) OR ((resolvedDomain IS NOT NULL) AND (resolvedName IS NOT NULL) AND (proofProvider IS NOT NULL) AND (proofToken IS NOT NULL) AND (proofBoardUrl IS NOT NULL)))`),
  check("bd_candidates_proven_ck", sql`(((outcome = 'proven') = 0) OR (resolvedDomain IS NOT NULL))`),
  check("bd_candidates_board_proof_ck", sql`((proofProvider IS NULL) OR (source = 'wikidata') OR ((provider = proofProvider) AND (token = proofToken) AND (boardUrl = proofBoardUrl)))`),
  check("bd_candidates_company_proof_ck", sql`((resolvedDomain IS NULL) OR (source = 'common_crawl') OR (domain = resolvedDomain))`),
  check("bd_candidates_conflict_ck", sql`((((outcome = 'identity_conflict') = 0) AND (conflictBoardUrl IS NULL) AND (conflictEntityId IS NULL)) OR ((outcome = 'identity_conflict') AND (leaseOwner IS NULL) AND (resolvedDomain IS NULL) AND (((source = 'common_crawl') AND (conflictBoardUrl IS NOT NULL) AND (boardUrl <> conflictBoardUrl)) OR ((source = 'wikidata') AND (conflictEntityId IS NOT NULL) AND (entityId <> conflictEntityId)))))`),
]);

export const boardDiscoveryMonths = mysqlTable("boardDiscoveryMonths", {
  source: boardDiscoverySource("source").notNull(),
  month: boardDiscoveryAsciiChar("month", { length: 7 }).notNull(),
  requestsUsed: smallint("requestsUsed", { unsigned: true }).default(0).notNull(),
}, table => [
  primaryKey({ columns: [table.source, table.month] }),
  check("bd_months_month_ck", sql`REGEXP_LIKE(month, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c')`),
  check("bd_months_requests_ck", sql`(requestsUsed <= 100)`),
]);

export const boardDiscoveryCursors = mysqlTable("boardDiscoveryCursors", {
  source: boardDiscoverySource("source").notNull(),
  month: boardDiscoveryAsciiChar("month", { length: 7 }).notNull(),
  scope: boardDiscoveryAsciiVarchar("scope", { length: 80 }).notNull(),
  collectionId: boardDiscoveryAsciiChar("collectionId", { length: 15 }),
  collectionEndpoint: boardDiscoveryAsciiVarchar("collectionEndpoint", { length: 100 }),
  totalPages: bigint("totalPages", { mode: "bigint", unsigned: true }),
  nextPage: bigint("nextPage", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  dataDispatches: tinyint("dataDispatches", { unsigned: true }).default(0).notNull(),
  retryCount: tinyint("retryCount", { unsigned: true }).default(0).notNull(),
  version: bigint("version", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  state: boardDiscoveryCursorState("state").default("pending").notNull(),
}, table => [
  primaryKey({ columns: [table.source, table.month, table.scope] }),
  foreignKey({ name: "bd_cursors_month_fk", columns: [table.source, table.month], foreignColumns: [boardDiscoveryMonths.source, boardDiscoveryMonths.month] }).onDelete("restrict").onUpdate("restrict"),
  check("bd_cursors_month_ck", sql`REGEXP_LIKE(month, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c')`),
  check("bd_cursors_scope_length_ck", sql`((scope IS NULL) OR (CHAR_LENGTH(TRIM(scope)) > 0))`),
  check("bd_cursors_collectionId_length_ck", sql`((collectionId IS NULL) OR (CHAR_LENGTH(TRIM(collectionId)) > 0))`),
  check("bd_cursors_collectionEndpoint_length_ck", sql`((collectionEndpoint IS NULL) OR (CHAR_LENGTH(TRIM(collectionEndpoint)) > 0))`),
  check("bd_cursors_collection_ck", sql`((collectionId IS NULL) = (collectionEndpoint IS NULL))`),
  check("bd_cursors_totalPages_ck", sql`((totalPages IS NULL) OR (totalPages <= 9007199254740991))`),
  check("bd_cursors_nextPage_ck", sql`(nextPage <= 9007199254740991)`),
  check("bd_cursors_version_ck", sql`(version <= 9007199254740991)`),
  check("bd_cursors_page_bound_ck", sql`((totalPages IS NULL) OR (nextPage <= totalPages))`),
  check("bd_cursors_dispatches_ck", sql`(dataDispatches <= 10)`),
  check("bd_cursors_retries_ck", sql`(retryCount <= 3)`),
]);

export const boardDiscoverySources = mysqlTable("boardDiscoverySources", {
  source: boardDiscoverySource("source").notNull().primaryKey(),
  leaseOwner: boardDiscoveryLeaseOwner("leaseOwner"),
  leaseUntil: datetime("leaseUntil", { fsp: 3 }),
  fence: bigint("fence", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  nextDispatchAt: datetime("nextDispatchAt", { fsp: 3 }).notNull(),
  backoffUntil: datetime("backoffUntil", { fsp: 3 }),
  requestSequence: bigint("requestSequence", { mode: "bigint", unsigned: true }).default(sql`0`).notNull(),
  inflightMonth: boardDiscoveryAsciiChar("inflightMonth", { length: 7 }),
  inflightScope: boardDiscoveryAsciiVarchar("inflightScope", { length: 80 }),
  inflightPage: bigint("inflightPage", { mode: "bigint", unsigned: true }),
  inflightKind: boardDiscoveryInflightKind("inflightKind"),
  lastError: boardDiscoveryError("lastError"),
}, table => [
  check("bd_sources_lease_ck", sql`((leaseOwner IS NULL) = (leaseUntil IS NULL))`),
  check("bd_sources_fence_ck", sql`(fence <= 9007199254740991)`),
  check("bd_sources_requestSequence_ck", sql`(requestSequence <= 9007199254740991)`),
  check("bd_sources_inflightPage_ck", sql`((inflightPage IS NULL) OR (inflightPage <= 9007199254740991))`),
  check("bd_sources_month_ck", sql`((inflightMonth IS NULL) OR REGEXP_LIKE(inflightMonth, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c'))`),
  check("bd_sources_inflightScope_length_ck", sql`((inflightScope IS NULL) OR (CHAR_LENGTH(TRIM(inflightScope)) > 0))`),
  check("bd_sources_inflight_ck", sql`(((inflightKind IS NULL) AND (inflightMonth IS NULL) AND (inflightScope IS NULL) AND (inflightPage IS NULL)) OR ((inflightKind IS NOT NULL) AND (inflightMonth IS NOT NULL) AND (inflightScope IS NOT NULL) AND (((inflightKind = 'page') AND (inflightPage IS NOT NULL)) OR ((inflightKind IN ('metadata', 'count')) AND (inflightPage IS NULL)))))`),
]);

export type BoardDiscoveryCandidateRow = typeof boardDiscoveryCandidates.$inferSelect;
export type InsertBoardDiscoveryCandidate = typeof boardDiscoveryCandidates.$inferInsert;
export type BoardDiscoveryMonthRow = typeof boardDiscoveryMonths.$inferSelect;
export type InsertBoardDiscoveryMonth = typeof boardDiscoveryMonths.$inferInsert;
export type BoardDiscoveryCursorRow = typeof boardDiscoveryCursors.$inferSelect;
export type InsertBoardDiscoveryCursor = typeof boardDiscoveryCursors.$inferInsert;
export type BoardDiscoverySourceRow = typeof boardDiscoverySources.$inferSelect;
export type InsertBoardDiscoverySource = typeof boardDiscoverySources.$inferInsert;

// REACH (0132, D-429): aggregate company-resolution telemetry. Contracts: shared/reach.ts. The column types,
// collations, keys and checks match drizzle/deploy/0132_reach_telemetry.sql exactly, so a drizzle-kit push builds
// the table the migration validates. No actor, person, account, query, IP or metadata column exists.
const reachCompanyKey = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(266) CHARACTER SET ascii COLLATE ascii_bin",
});
export const reachCompanyDays = mysqlTable("reachCompanyDays", {
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  companyKey: reachCompanyKey("companyKey").notNull(),
  resolvedSearches: bigint("resolvedSearches", { mode: "number", unsigned: true }).default(0).notNull(),
  reachableSearches: bigint("reachableSearches", { mode: "number", unsigned: true }).default(0).notNull(),
  presentUnavailableSearches: bigint("presentUnavailableSearches", { mode: "number", unsigned: true }).default(0).notNull(),
  noReferrerSearches: bigint("noReferrerSearches", { mode: "number", unsigned: true }).default(0).notNull(),
  unknownSearches: bigint("unknownSearches", { mode: "number", unsigned: true }).default(0).notNull(),
}, table => [
  primaryKey({ name: "reach_company_days_pk", columns: [table.dayUtc, table.companyKey] }),
  index("reach_company_days_company_day_idx").on(table.companyKey, table.dayUtc),
  check("reach_company_days_counts_safe_ck", sql`resolvedSearches <= 9007199254740991 AND reachableSearches <= 9007199254740991
    AND presentUnavailableSearches <= 9007199254740991 AND noReferrerSearches <= 9007199254740991 AND unknownSearches <= 9007199254740991`),
  check("reach_company_days_category_sum_ck", sql`CAST(reachableSearches AS DECIMAL(20, 0)) + CAST(presentUnavailableSearches AS DECIMAL(20, 0))
    + CAST(noReferrerSearches AS DECIMAL(20, 0)) + CAST(unknownSearches AS DECIMAL(20, 0)) = CAST(resolvedSearches AS DECIMAL(20, 0))`),
]);
export const reachResolutionReceipts = mysqlTable("reachResolutionReceipts", {
  actionId: continuityAsciiChar("actionId", { length: 36 }).notNull(),
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  companyKey: reachCompanyKey("companyKey").notNull(),
  evidence: mysqlEnum("evidence", ["reachable", "present_unavailable", "none", "unknown"]).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ name: "reach_resolution_receipts_pk", columns: [table.actionId] }),
  index("reach_resolution_receipts_expiry_action_idx").on(table.expiresAt, table.actionId),
]);
export const reachDailySearchers = mysqlTable("reachDailySearchers", {
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  companyKey: reachCompanyKey("companyKey").notNull(),
  searcherHash: continuityAsciiChar("searcherHash", { length: 64 }).notNull(),
  hashKeyEpoch: continuityAsciiChar("hashKeyEpoch", { length: 64 }).notNull(),
}, table => [
  primaryKey({ name: "reach_daily_searchers_pk", columns: [table.dayUtc, table.companyKey, table.searcherHash] }),
  index("reach_daily_searchers_day_hash_idx").on(table.dayUtc, table.searcherHash),
]);
export const reachCollectionDays = mysqlTable("reachCollectionDays", {
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  hashKeyEpoch: continuityAsciiChar("hashKeyEpoch", { length: 64 }),
  distinctState: mysqlEnum("distinctState", ["ok", "unavailable"]).notNull(),
  startedAt: datetime("startedAt", { fsp: 3 }).notNull(),
}, table => [primaryKey({ name: "reach_collection_days_pk", columns: [table.dayUtc] })]);

// REACH-invite-migration (0164, D-532): private weekly invitation-arrival telemetry. One arrival per
// canonical person (the primary key is the dedupe key; the first arrival wins), plus one optional
// coverage marker per channel. Channel/role/evidence are ASCII binary so case variants cannot split a
// count. No email, IP, query, token, free text or invitation reference column exists.
const reachInviteChannelKey = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(32) CHARACTER SET ascii COLLATE ascii_bin",
});
const reachInviteRoleKey = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(16) CHARACTER SET ascii COLLATE ascii_bin",
});
export const reachInviteArrivals = mysqlTable("reachInviteArrivals", {
  canonicalPersonId: int("canonicalPersonId").notNull(),
  channel: reachInviteChannelKey("channel").notNull(),
  role: reachInviteRoleKey("role").notNull(),
  roleEvidence: reachInviteChannelKey("roleEvidence").notNull(),
  arrivedAt: datetime("arrivedAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ name: "reach_invite_arrivals_pk", columns: [table.canonicalPersonId] }),
  index("reach_invite_arrivals_channel_arrived_idx").on(table.channel, table.arrivedAt),
  index("reach_invite_arrivals_arrived_person_idx").on(table.arrivedAt, table.canonicalPersonId),
  foreignKey({ name: "reach_invite_arrivals_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] })
    .onDelete("cascade").onUpdate("restrict"),
  check("reach_invite_arrivals_person_ck", sql`canonicalPersonId > 0`),
  check("reach_invite_arrivals_channel_ck", sql`channel IN ('company_coverage_invite', 'personal_referral_invite')`),
  check("reach_invite_arrivals_identity_ck", sql`(channel = 'company_coverage_invite' AND role = 'referrer' AND roleEvidence = 'verified_work_email')
    OR (channel = 'personal_referral_invite' AND role = 'seeker' AND roleEvidence = 'verified_primary_email')`),
]);
export const reachInviteChannelCoverage = mysqlTable("reachInviteChannelCoverage", {
  channel: reachInviteChannelKey("channel").notNull(),
  coveredFrom: datetime("coveredFrom", { fsp: 3 }),
}, table => [
  primaryKey({ name: "reach_invite_channel_coverage_pk", columns: [table.channel] }),
  check("reach_invite_channel_coverage_channel_ck", sql`channel IN ('company_coverage_invite', 'personal_referral_invite')`),
]);

// Scheduled job runs (0078). Contract: shared/scheduledJobs.ts. One row per job
// per window: the unique (jobName, windowKey) key is the single-flight lock and
// the row is the idempotent run record. The app writes every timestamp from
// the JS clock and compares leaseExpiresAt only with a JS time (invariant 5).
export const jobRuns = mysqlTable("jobRuns", {
  id: int("id").autoincrement().primaryKey(),
  jobName: varchar("jobName", { length: 64 }).notNull(),
  windowKey: varchar("windowKey", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["running", "succeeded", "failed"]).default("running").notNull(),
  attempt: int("attempt").default(1).notNull(),
  leaseOwner: varchar("leaseOwner", { length: 64 }).notNull(),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  leaseExpiresAt: timestamp("leaseExpiresAt").notNull(),
  finishedAt: timestamp("finishedAt"),
  processedCount: int("processedCount").default(0).notNull(),
  failedCount: int("failedCount").default(0).notNull(),
  error: varchar("error", { length: 500 }),
  // JOBS-tick-budget (2 Jan 2027, migration 0199): a resumable job's position at the end of this run, read by the next
  // tick. Null on every run that finished its cycle, and on every job that is not resumable.
  position: varchar("position", { length: 64 }),
}, table => [uniqueIndex("job_runs_job_window_unique").on(table.jobName, table.windowKey), index("job_runs_job_started_idx").on(table.jobName, table.startedAt)]);

export const seekerAlerts = mysqlTable("seekerAlerts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  paused: boolean("paused").default(false).notNull(),
  notifiedAt: timestamp("notifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("seeker_alerts_user_domain_unique").on(table.userId, table.companyDomain), index("seeker_alerts_user_idx").on(table.userId), index("seeker_alerts_domain_idx").on(table.companyDomain)]);

// ALERTS-migration (0147, D-455, D-475): saved job searches and the per-person, per-UTC-day
// digest receipts. Exact migrated binary text types, not collation-based normalization.
const seekerAlertText = customType<{ data: string; driverData: string; config: { length: 64 | 120 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const seekerAlertChar = customType<{ data: string; driverData: string; config: { length: 10 | 36 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const seekerAlertWorkMode = customType<{ data: "remote" | "hybrid" | "onsite"; driverData: string }>({
  dataType: () => "ENUM('remote','hybrid','onsite') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const seekerAlertDigestStatus = customType<{ data: "leased" | "sent" | "failed"; driverData: string }>({
  dataType: () => "ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});

export const seekerJobAlerts = mysqlTable("seekerJobAlerts", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  userId: int("userId").notNull(),
  query: seekerAlertText("query", { length: 120 }).notNull(),
  location: seekerAlertText("location", { length: 120 }),
  workMode: seekerAlertWorkMode("workMode"),
  companySlug: seekerAlertText("companySlug", { length: 64 }),
  paused: boolean("paused").default(false).notNull(),
  lastMatchedJobId: int("lastMatchedJobId").default(0).notNull(),
  lastDigestAt: datetime("lastDigestAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  index("seekerJobAlerts_person_paused_idx").on(table.canonicalPersonId, table.paused),
  index("seekerJobAlerts_user_idx").on(table.userId),
  foreignKey({ name: "seekerJobAlerts_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "seekerJobAlerts_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
]);

export const seekerAlertDigestReceipts = mysqlTable("seekerAlertDigestReceipts", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  utcDay: seekerAlertChar("utcDay", { length: 10 }).notNull(),
  itemCount: int("itemCount").notNull(),
  status: seekerAlertDigestStatus("status").notNull(),
  leaseOwner: seekerAlertChar("leaseOwner", { length: 36 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("seekerAlertDigestReceipts_person_day_uq").on(table.canonicalPersonId, table.utcDay),
]);

// ALERTS-channels (0172, D-571): one encrypted non-email alert destination per canonical person
// and the per-person, per-UTC-day delivery ledger. Exact migrated binary text types, caller-supplied
// timestamps, no database defaults for status or time. Never stores a plaintext webhook URL or phone.
const alertChannelText = customType<{ data: string; driverData: string; config: { length: 120 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const alertChannelAsciiChar = customType<{ data: string; driverData: string; config: { length: 10 | 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const alertChannelKind = customType<{ data: "slack" | "teams" | "whatsapp"; driverData: string }>({
  dataType: () => "ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const alertChannelDeliveryState = customType<{ data: "leased" | "sent" | "failed" | "unknown"; driverData: string }>({
  dataType: () => "ENUM('leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});

export const alertChannelDestinations = mysqlTable("alertChannelDestinations", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  userId: int("userId").notNull(),
  channel: alertChannelKind("channel").notNull(),
  destinationCiphertext: text("destinationCiphertext").notNull(),
  destinationLookup: alertChannelAsciiChar("destinationLookup", { length: 64 }).notNull(),
  destinationHint: alertChannelText("destinationHint", { length: 120 }).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  verifiedAt: datetime("verifiedAt", { fsp: 3 }),
  verificationCodeHash: alertChannelAsciiChar("verificationCodeHash", { length: 64 }),
  verificationExpiresAt: datetime("verificationExpiresAt", { fsp: 3 }),
  verificationAttempts: int("verificationAttempts").default(0).notNull(),
  verificationSentAt: datetime("verificationSentAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("alertChannelDestinations_person_uq").on(table.canonicalPersonId),
  uniqueIndex("alertChannelDestinations_channel_lookup_uq").on(table.channel, table.destinationLookup),
  index("alertChannelDestinations_user_idx").on(table.userId),
  foreignKey({ name: "alertChannelDestinations_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "alertChannelDestinations_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
]);

export const alertChannelDeliveries = mysqlTable("alertChannelDeliveries", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  destinationId: int("destinationId").notNull(),
  channel: alertChannelKind("channel").notNull(),
  utcDay: alertChannelAsciiChar("utcDay", { length: 10 }).notNull(),
  status: alertChannelDeliveryState("status").notNull(),
  leaseOwner: alertChannelAsciiChar("leaseOwner", { length: 36 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  attemptCount: int("attemptCount").default(0).notNull(),
  sentAt: datetime("sentAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("alertChannelDeliveries_person_day_uq").on(table.canonicalPersonId, table.utcDay),
  index("alertChannelDeliveries_destination_idx").on(table.destinationId),
  index("alertChannelDeliveries_channel_sent_idx").on(table.channel, table.sentAt),
  foreignKey({ name: "alertChannelDeliveries_destination_fk", columns: [table.destinationId], foreignColumns: [alertChannelDestinations.id] }).onDelete("cascade").onUpdate("restrict"),
]);

// One saved ask draft per user (queue task 11). Never sent; /ask continues it.
export const askDrafts = mysqlTable("askDrafts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companySlug: varchar("companySlug", { length: 64 }).notNull(),
  targetRoleUrl: varchar("targetRoleUrl", { length: 2048 }).notNull(),
  note: varchar("note", { length: 600 }).notNull().default(""),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, table => [uniqueIndex("ask_drafts_user_unique").on(table.userId)]);

// Async personal-data export (task 4a). zipData is dropped when the export expires.
const exportBlob = customType<{ data: Buffer; driverData: Buffer }>({ dataType() { return "longblob"; } });
export const dataExports = mysqlTable("dataExports", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 16 }).notNull().default("requested"),
  activeKey: varchar("activeKey", { length: 40 }),
  fileName: varchar("fileName", { length: 120 }),
  byteSize: int("byteSize").notNull().default(0),
  zipData: exportBlob("zipData"),
  failureNote: varchar("failureNote", { length: 200 }),
  requestedAt: timestamp("requestedAt").defaultNow().notNull(),
  readyAt: timestamp("readyAt"),
  expiresAt: timestamp("expiresAt"),
}, table => [uniqueIndex("data_exports_active_unique").on(table.activeKey), index("data_exports_user_idx").on(table.userId, table.requestedAt)]);

export const assistantConnections = mysqlTable("assistantConnections", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: mysqlEnum("provider", ["chatgpt", "claude", "custom"]).notNull(),
  appName: varchar("appName", { length: 160 }).notNull(),
  scopes: text("scopes").notNull(), // JSON array of granted scopes
  status: mysqlEnum("status", ["connected", "declined", "expired", "revoked"]).default("connected").notNull(),
  connectedAt: timestamp("connectedAt").defaultNow().notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
  revokedAt: timestamp("revokedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("assistant_connections_user_idx").on(table.userId), index("assistant_connections_status_idx").on(table.status)]);

export const assistantTokens = mysqlTable("assistantTokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  tokenHash: varchar("tokenHash", { length: 128 }).notNull(), // sha256 hex
  prefix: varchar("prefix", { length: 16 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
  revokedAt: timestamp("revokedAt"),
}, table => [uniqueIndex("assistant_tokens_user_name_unique").on(table.userId, table.name), index("assistant_tokens_user_idx").on(table.userId)]);

export const developerApps = mysqlTable("developerApps", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  kind: mysqlEnum("kind", ["web_app", "agent_mcp", "server_integration"]).notNull(),
  description: text("description").notNull(),
  website: varchar("website", { length: 512 }),
  redirectUrls: text("redirectUrls").notNull(), // JSON array
  scopes: text("scopes").notNull(), // JSON array
  status: mysqlEnum("status", ["test", "in_review", "live", "rejected", "suspended"]).default("test").notNull(),
  rejectReasons: text("rejectReasons"), // JSON array
  webhookUrl: varchar("webhookUrl", { length: 512 }),
  clientId: varchar("clientId", { length: 64 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("developer_apps_user_idx").on(table.userId), index("developer_apps_status_idx").on(table.status)]);

export const assistantApprovals = mysqlTable("assistantApprovals", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: int("connectionId").references(() => assistantConnections.id, { onDelete: "set null" }),
  // AGENT-PAY-migration (0158, D-443/D-475): checkout_prepare appends at the end of the enum.
  kind: mysqlEnum("kind", ["ask_send", "credit_spend", "checkout_prepare"]).notNull(),
  status: mysqlEnum("status", ["pending", "approved", "declined", "expired"]).default("pending").notNull(),
  provider: varchar("provider", { length: 80 }).notNull(),
  companyDomain: varchar("companyDomain", { length: 255 }),
  role: varchar("role", { length: 180 }),
  note: text("note"),
  creditCount: int("creditCount"),
  slotCount: int("slotCount"),
  targetRoleUrl: text("targetRoleUrl"),
  attachmentIds: text("attachmentIds"),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }),
  executedRequestId: int("executedRequestId"),
  // SKIPPY-6 (D-290 (1)): set when a seeker's own agent requested the send, so
  // approve can check that grant's live state and count its sends. Null for
  // seeker-initiated approvals, which keep today's behaviour.
  grantId: int("grantId").references(() => seekerAgentGrants.id, { onDelete: "set null" }),
  // SKIPPY-7 (D-201 (4)): 'seeker' | 'agent_auto'. Null for rows created before SKIPPY-7.
  decidedBy: varchar("decidedBy", { length: 16 }),
  expiresAt: timestamp("expiresAt").notNull(),
  decidedAt: timestamp("decidedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("assistant_approvals_user_idx").on(table.userId), index("assistant_approvals_status_idx").on(table.status), index("assistant_approvals_expiry_idx").on(table.expiresAt), index("assistant_approvals_grant_idx").on(table.grantId, table.createdAt)]);

export const jobs = mysqlTable("jobs", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 180 }).notNull(),
  // Presentation and visibility only; the original fields remain the billing inputs.
  referralRoleTitle: varchar("referralRoleTitle", { length: 180 }),
  isPrivateReferral: boolean("isPrivateReferral").default(false).notNull(),
  company: varchar("company", { length: 160 }).notNull(),
  location: varchar("location", { length: 120 }).notNull(),
  compensation: text("compensation"), // human-readable pay range; free-text
  seniority: varchar("seniority", { length: 80 }).notNull(),
  employmentType: varchar("employmentType", { length: 80 }).notNull(),
  workMode: varchar("workMode", { length: 80 }).notNull(),
  description: text("description").notNull(),
  targetRoleUrl: varchar("targetRoleUrl", { length: 2048 }),
  compatibilityHint: varchar("compatibilityHint", { length: 255 }),
  // Job function taxonomy (0077): a JOB_FUNCTIONS value from shared/jobFunctions.ts
  // (read through parseJobFunction), and how it was decided. Both NULL on rows
  // nothing has examined yet; a NULL jobFunction with a source means "unknown".
  jobFunction: varchar("jobFunction", { length: 32 }),
  jobFunctionSource: mysqlEnum("jobFunctionSource", ["seeker", "inferred", "backfill"]),
  referrerId: int("referrerId").references(() => users.id, { onDelete: "set null" }),
  publishedAt: timestamp("publishedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("jobs_company_idx").on(table.company), index("jobs_location_idx").on(table.location), index("jobs_company_function_idx").on(table.company, table.jobFunction)]);

export const companyOpportunities = mysqlTable("companyOpportunities", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  kind: mysqlEnum("kind", ["hiring_now", "walk_in"]).notNull(),
  roleTitle: varchar("roleTitle", { length: 180 }).notNull(),
  targetRoleUrl: varchar("targetRoleUrl", { length: 2048 }),
  location: varchar("location", { length: 180 }),
  compensation: text("compensation"), // human-readable pay range; free-text
  walkInAt: timestamp("walkInAt"),
  walkInEndsAt: timestamp("walkInEndsAt"),
  isActive: boolean("isActive").default(true).notNull(),
  // D-022 referrer-posted roles: a post is live for 30 days; the poster can
  // renew it in one tap. Always set by the publish/renew paths (0094 backfilled
  // existing rows to their pre-migration visible state and holds the column NOT NULL).
  expiresAt: timestamp("expiresAt").notNull(),
  // D-022: the poster chose to show their first name (never the last name).
  showPosterFirstName: boolean("showPosterFirstName").default(false).notNull(),
  // RULES-referrer-posts (D-517, 0154): up to five rules the poster asks a seeker to follow, and the
  // version digest of those ordered rules. NULL keeps today's D-022 flow exactly.
  askRules: json("askRules").$type<OpportunityAskRules>(),
  askRulesVersion: varchar("askRulesVersion", { length: 64 }),
  // Sponsored Role Engine: paid placement window + tier. NULL while organic.
  sponsoredUntil: timestamp("sponsoredUntil"),
  sponsoredTier: mysqlEnum("sponsoredTier", ["standard", "featured", "spotlight"]),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("company_opportunities_public_idx").on(table.isActive, table.createdAt), index("company_opportunities_domain_idx").on(table.companyDomain), index("company_opportunities_owner_idx").on(table.ownerId), index("company_opportunities_sponsor_idx").on(table.sponsoredUntil)]);

// B2B credit economy: one self-serve billing account per employer user.
export const employerAccounts = mysqlTable("employerAccounts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyName: varchar("companyName", { length: 160 }).notNull(),
  billingEmail: varchar("billingEmail", { length: 320 }).notNull(),
  credits: int("credits").default(0).notNull(),
  budgetMonthlyUsdCents: int("budgetMonthlyUsdCents").default(0).notNull(),
  creditDebt: int("creditDebt").default(0).notNull(),
  approvalStatus: mysqlEnum("approvalStatus", ["pending", "approved", "rejected", "suspended", "revoked"]).default("pending").notNull(),
  approvedAt: timestamp("approvedAt"),
  approvedByUserId: int("approvedByUserId").references(() => users.id, { onDelete: "set null" }),
  submittedAt: timestamp("submittedAt").defaultNow().notNull(),
  decidedAt: timestamp("decidedAt"),
  decisionNote: varchar("decisionNote", { length: 500 }),
  evidenceVersion: varchar("evidenceVersion", { length: 40 }).default("employer-application-v1").notNull(),
  applicationVersion: int("applicationVersion").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("employer_accounts_user_unique").on(table.userId)]);

// Append-only seeker consent history. Every grant or revoke creates a new row;
// discovery only accepts the latest, unrevoked grant for the current policy.
export const talentDiscoveryConsents = mysqlTable("talentDiscoveryConsents", {
  id: int("id").autoincrement().primaryKey(),
  seekerUserId: int("seekerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  policyVersion: varchar("policyVersion", { length: 32 }).notNull(),
  disclosedFields: text("disclosedFields").notNull(),
  audience: varchar("audience", { length: 160 }).notNull(),
  purpose: varchar("purpose", { length: 255 }).notNull(),
  retentionDays: int("retentionDays").notNull(),
  contactFlow: varchar("contactFlow", { length: 255 }).notNull(),
  paidUnlockInvolved: boolean("paidUnlockInvolved").notNull(),
  source: varchar("source", { length: 80 }).notNull(),
  grantedAt: timestamp("grantedAt"),
  revokedAt: timestamp("revokedAt"),
  revocationReason: varchar("revocationReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("talent_consents_seeker_created_idx").on(table.seekerUserId, table.createdAt)]);

// Employer-scoped random references are the only talent identifiers exposed to clients.
export const opportunitySponsorshipPurchases = mysqlTable("opportunitySponsorshipPurchases", {
  id: int("id").autoincrement().primaryKey(),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }).notNull(),
  opportunityId: int("opportunityId").notNull(),
  opportunityOwnerId: int("opportunityOwnerId").notNull().references(() => users.id, { onDelete: "restrict" }),
  chargedUserId: int("chargedUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  actorUserId: int("actorUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  tier: mysqlEnum("tier", ["featured", "spotlight"]).notNull(),
  creditsSpent: int("creditsSpent").notNull(),
  startsAt: timestamp("startsAt").notNull(),
  endsAt: timestamp("endsAt").notNull(),
  opportunityUpdatedAt: timestamp("opportunityUpdatedAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "opportunitySponsorshipPurchases_opportunityId_fk", columns: [table.opportunityId], foreignColumns: [companyOpportunities.id] }).onDelete("restrict"),uniqueIndex("opportunity_sponsorship_purchase_idempotency_unique").on(table.chargedUserId, table.idempotencyKey), index("opportunity_sponsorship_delivery_idx").on(table.opportunityId, table.endsAt)]);

export const employerTalentRefs = mysqlTable("employerTalentRefs", {
  id: int("id").autoincrement().primaryKey(),
  employerUserId: int("employerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  seekerProfileUserId: int("seekerProfileUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  publicRef: varchar("publicRef", { length: 64 }).notNull(),
  consentId: int("consentId").notNull().references(() => talentDiscoveryConsents.id, { onDelete: "restrict" }),
  revokedAt: timestamp("revokedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("employer_talent_refs_public_unique").on(table.publicRef), index("employer_talent_refs_pair_active_idx").on(table.employerUserId, table.seekerProfileUserId, table.revokedAt), index("employer_talent_refs_scope_idx").on(table.employerUserId, table.publicRef)]);

// Credit Economy ledger: one unlock row per (employer, seeker) pair, ever.
export const profileUnlocks = mysqlTable("profileUnlocks", {
  id: int("id").autoincrement().primaryKey(),
  employerUserId: int("employerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  seekerProfileUserId: int("seekerProfileUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  consentId: int("consentId").notNull().references(() => talentDiscoveryConsents.id, { onDelete: "restrict" }),
  consentPolicyVersion: varchar("consentPolicyVersion", { length: 32 }).notNull(),
  employerCompanyName: varchar("employerCompanyName", { length: 160 }).notNull(),
  disclosedFields: text("disclosedFields").notNull(),
  profileVersion: timestamp("profileVersion").notNull(),
  profileSnapshot: text("profileSnapshot").notNull(),
  unlockedAt: timestamp("unlockedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  revokedAt: timestamp("revokedAt"),
  revocationReason: varchar("revocationReason", { length: 255 }),
  creditsSpent: int("creditsSpent").notNull(),
}, table => [index("profile_unlocks_employer_seeker_active_idx").on(table.employerUserId, table.seekerProfileUserId, table.revokedAt, table.expiresAt), index("profile_unlocks_seeker_idx").on(table.seekerProfileUserId)]);

// A separate, consent-based intro request. Unlock purchases never double as intros.
export const employerTalentIntroRequests = mysqlTable("employerTalentIntroRequests", {
  id: int("id").autoincrement().primaryKey(),
  employerUserId: int("employerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  seekerProfileUserId: int("seekerProfileUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("employer_talent_intro_pair_unique").on(table.employerUserId, table.seekerProfileUserId)]);

// AUDIT-talent-own-employer (D-490 B6, 0156): a seeker's "hide me from" list for anonymous talent discovery.
// One row per seeker per company key; the key is `c:<companyId>` for a directory company, else `d:<domain>` or
// `n:<normalised name>` so a company outside the directory still hides by its own domain or name.
export const seekerTalentHides = mysqlTable("seekerTalentHides", {
  id: int("id").autoincrement().primaryKey(),
  seekerUserId: int("seekerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyId: int("companyId").references(() => companies.id, { onDelete: "restrict" }),
  companyKey: varchar("companyKey", { length: 255 }).notNull(),
  companyName: varchar("companyName", { length: 160 }).notNull(),
  companyDomain: varchar("companyDomain", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("seeker_talent_hides_seeker_company_unique").on(table.seekerUserId, table.companyKey), index("seeker_talent_hides_company_idx").on(table.companyId)]);

// Contextual High-Intent Partner Modules: admin-curated third-party tooling
// slots rendered inside seeker-facing role feeds.
export const partnerModules = mysqlTable("partnerModules", {
  id: int("id").autoincrement().primaryKey(),
  partnerName: varchar("partnerName", { length: 120 }).notNull(),
  category: mysqlEnum("category", ["interview_prep", "resume_vetting", "skill_assessment", "other"]).notNull(),
  headline: varchar("headline", { length: 180 }).notNull(),
  description: text("description"),
  targetRoles: text("targetRoles"),
  ctaLabel: varchar("ctaLabel", { length: 80 }).notNull(),
  ctaUrl: varchar("ctaUrl", { length: 2048 }).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  impressions: int("impressions").default(0).notNull(),
  clicks: int("clicks").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("partner_modules_active_idx").on(table.isActive, table.createdAt)]);

export const savedRoles = mysqlTable("savedRoles", {
  id: int("id").autoincrement().primaryKey(),
  jobSeekerId: int("jobSeekerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: int("jobId").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("saved_roles_unique").on(table.jobSeekerId, table.jobId)]);

export const referralRequests = mysqlTable("referralRequests", {
  id: int("id").autoincrement().primaryKey(),
  jobId: int("jobId").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  jobSeekerId: int("jobSeekerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  referrerId: int("referrerId").references(() => users.id, { onDelete: "set null" }),
  personalPitch: text("personalPitch").notNull(),
  status: mysqlEnum("status", ["pending", "approved", "declined", "intro_made", "interview", "offer", "closed", "withdrawn"]).default("pending").notNull(),
  revision: int("revision").default(0).notNull(),
  waitingForCoverage: boolean("waitingForCoverage").default(false).notNull(),
  coverageQueuedAt: timestamp("coverageQueuedAt"),
  referrerMessage: text("referrerMessage"),
  savedAt: timestamp("savedAt"),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }),
  requestFingerprint: varchar("requestFingerprint", { length: 64 }),
  debitTransactionId: int("debitTransactionId"),
  // D-022 referrer-posted roles: the post this ask was written from, and the
  // posting employee's 48-hour first look (they alone see it until then).
  opportunityId: int("opportunityId").references(() => companyOpportunities.id, { onDelete: "set null" }),
  firstLookReferrerId: int("firstLookReferrerId").references(() => users.id, { onDelete: "set null" }),
  firstLookUntil: timestamp("firstLookUntil"),
  // RULES-referrer-posts (D-517, 0154): the rules version the seeker answered, their answer for each
  // rule on the post, and the rule index a decline named (NULL for "Not a fit for this role").
  askRulesVersion: varchar("askRulesVersion", { length: 64 }),
  askRuleAnswers: json("askRuleAnswers").$type<OpportunityAskRuleAnswers>(),
  declineRuleIndex: tinyint("declineRuleIndex"),
  // FIRSTVISIT-packet-contact (§2.8, 0167): seeker-chosen contact details, nullable and revealed only to the
  // accepting referrer's accepted view. Erasure clears them; the switch starts off.
  contactEmail: varchar("contactEmail", { length: 320 }),
  contactPhone: varchar("contactPhone", { length: 40 }),
  contactLinkedIn: varchar("contactLinkedIn", { length: 500 }),
  // D-034/D-047/D-061 (migration 0095): when an available referrer could first
  // see the ask (starts the 7-day clock; null while it waits for coverage), and
  // when coverage opened but the seeker had no credit, so the ask is held
  // (server/coverageDelivery.ts) until the hourly sweep delivers it.
  coverageVisibleAt: timestamp("coverageVisibleAt"),
  coverageHeldAt: timestamp("coverageHeldAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("referral_requests_referrer_idx").on(table.referrerId), index("referral_requests_seeker_idx").on(table.jobSeekerId), index("referral_requests_status_idx").on(table.status), index("referral_requests_saved_idx").on(table.savedAt), index("referral_requests_coverage_queue_idx").on(table.waitingForCoverage, table.coverageQueuedAt), index("referral_requests_first_look_idx").on(table.firstLookUntil), index("referral_requests_coverage_held_idx").on(table.coverageHeldAt), index("referral_requests_coverage_visible_idx").on(table.coverageVisibleAt, table.id), uniqueIndex("referral_requests_seeker_idempotency_unique").on(table.jobSeekerId, table.idempotencyKey), uniqueIndex("referral_requests_opportunity_seeker_unique").on(table.opportunityId, table.jobSeekerId)]);

// SHARE-storage (0134, 0160): hash-only revocable generations, canonical-person quota lock rows,
// and the D-507 publication receipt bound one-to-one to its link. Readiness checks the exact
// migrated contract; runtime reconciliation never creates or alters it.
const requestShareAscii = customType<{ data: string; driverData: string; config: { kind: "char" | "varchar"; length: 36 | 64 }; configRequired: true }>({
  dataType: ({ kind, length }) => `${kind}(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});

export const requestShareQuotas = mysqlTable("requestShareQuotas", {
  canonicalPersonId: int("canonicalPersonId").notNull().primaryKey(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  foreignKey({ name: "requestShareQuotas_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("requestShareQuotas_person_ck", sql`canonicalPersonId > 0`),
]);

export const requestShareLinks = mysqlTable("requestShareLinks", {
  id: int("id", { unsigned: true }).notNull().autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  operationId: requestShareAscii("operationId", { kind: "char", length: 36 }).notNull(),
  tokenHash: requestShareAscii("tokenHash", { kind: "char", length: 64 }).notNull(),
  activeRequestKey: requestShareAscii("activeRequestKey", { kind: "varchar", length: 64 }),
  state: mysqlEnum("state", ["active", "revoked", "expired"]).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  revokedAt: datetime("revokedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("requestShareLinks_tokenHash_uq").on(table.tokenHash),
  uniqueIndex("requestShareLinks_activeRequest_uq").on(table.activeRequestKey),
  uniqueIndex("requestShareLinks_operation_uq").on(table.canonicalPersonId, table.operationId),
  index("requestShareLinks_person_created_idx").on(table.canonicalPersonId, table.createdAt, table.id),
  index("requestShareLinks_request_idx").on(table.requestId, table.id),
  index("requestShareLinks_expiry_idx").on(table.state, table.expiresAt, table.id),
  foreignKey({ name: "requestShareLinks_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "requestShareLinks_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("requestShareLinks_ids_ck", sql`requestId > 0 AND canonicalPersonId > 0`),
  check("requestShareLinks_expiry_ck", sql`expiresAt = DATE_ADD(createdAt, INTERVAL 7 DAY)`),
  check("requestShareLinks_lifecycle_ck", sql`(state = 'active' AND activeRequestKey IS NOT NULL
      AND activeRequestKey = CONCAT('share:', requestId) AND revokedAt IS NULL)
    OR (state = 'revoked' AND activeRequestKey IS NULL
      AND revokedAt IS NOT NULL AND revokedAt >= createdAt)
    OR (state = 'expired' AND activeRequestKey IS NULL AND revokedAt IS NULL)`),
]);

export const requestSharePublications = mysqlTable("requestSharePublications", {
  linkId: int("linkId", { unsigned: true }).notNull().primaryKey(),
  companyId: int("companyId").notNull(),
  publicationDigest: requestShareAscii("publicationDigest", { kind: "char", length: 64 }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  foreignKey({ name: "requestSharePublications_link_fk", columns: [table.linkId], foreignColumns: [requestShareLinks.id] }).onDelete("restrict").onUpdate("restrict"),
  check("requestSharePublications_ids_ck", sql`companyId > 0`),
  check("requestSharePublications_digest_ck", sql`CHAR_LENGTH(publicationDigest) = 64`),
]);

export const referralTransitionEvents = mysqlTable("referralTransitionEvents", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  operationKey: varchar("operationKey", { length: 120 }).notNull(),
  actorUserId: int("actorUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  action: varchar("action", { length: 40 }).notNull(),
  fromStatus: varchar("fromStatus", { length: 32 }).notNull(),
  resultingStatus: varchar("resultingStatus", { length: 32 }).notNull(),
  resultingRevision: int("resultingRevision").notNull(),
  // Optional portal reference recorded on mark-as-referred (queue task 16).
  referenceId: varchar("referenceId", { length: 64 }),
  // REFER-honest-vouch (0148, D-511): the accepting referrer's answer to "How do you know this person?" on a
  // genuine pending -> approved acceptance (shared/referralVouch.ts admits known_work | profile_match). NULL is
  // unanswered: every older event, and every non-acceptance event.
  vouchBasis: varchar("vouchBasis", { length: 32 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "referralTransitionEvents_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referral_transition_operation_unique").on(table.referralRequestId, table.operationKey), uniqueIndex("referral_transition_revision_unique").on(table.referralRequestId, table.resultingRevision), index("referral_transition_action_created_idx").on(table.action, table.createdAt, table.referralRequestId)]);

// OUTCOME-storage (0145, D-426): append-only private participant reports. Exact
// migration schema; no runtime DDL. ASCII binary identifiers, app UTC time,
// consent defaults false and checks mirror the locked DDL blueprint.
const referralOutcomeAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
export const referralOutcomeReports = mysqlTable("referralOutcomeReports", {
  id: int("id").autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  acceptEventId: int("acceptEventId").notNull(),
  reporterPersonId: int("reporterPersonId").notNull(),
  actorUserId: int("actorUserId").notNull(),
  reporterRole: mysqlEnum("reporterRole", ["seeker", "referrer"]).notNull(),
  operationId: referralOutcomeAsciiChar("operationId", { length: 36 }).notNull(),
  bodyHash: referralOutcomeAsciiChar("bodyHash", { length: 64 }).notNull(),
  revision: int("revision").notNull(),
  value: mysqlEnum("value", ["referred", "interview", "offer", "hired", "no_news"]),
  shareWithPartner: boolean("shareWithPartner").default(false).notNull(),
  includeInCompanyCounts: boolean("includeInCompanyCounts").default(false).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("outcome_operation_uq").on(table.reporterPersonId, table.operationId),
  uniqueIndex("outcome_revision_uq").on(table.requestId, table.acceptEventId, table.reporterPersonId, table.revision),
  index("outcome_latest_idx").on(table.requestId, table.acceptEventId, table.reporterPersonId, table.id),
  index("outcome_accept_idx").on(table.acceptEventId),
  index("outcome_actor_idx").on(table.actorUserId),
  foreignKey({ name: "outcome_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),
  foreignKey({ name: "outcome_accept_fk", columns: [table.acceptEventId], foreignColumns: [referralTransitionEvents.id] }).onDelete("cascade"),
  foreignKey({ name: "outcome_person_fk", columns: [table.reporterPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("cascade"),
  foreignKey({ name: "outcome_actor_fk", columns: [table.actorUserId], foreignColumns: [users.id] }).onDelete("cascade"),
  check("outcome_revision_ck", sql`revision > 0`),
  check("outcome_flags_ck", sql`shareWithPartner IN (0,1) AND includeInCompanyCounts IN (0,1)`),
  check("outcome_removal_ck", sql`value IS NOT NULL OR (shareWithPartner = 0 AND includeInCompanyCounts = 0)`),
  check("outcome_counts_ck", sql`includeInCompanyCounts = 0 OR (reporterRole = 'seeker' AND value IS NOT NULL AND value <> 'no_news')`),
]);

// CLARIFY-backend (0162, D-475): one anonymous pre-accept question/reply per claim and its
// durable notice/email outbox. Exact migration contract; every UUID/hex is ascii_bin.
const preAcceptAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const preAcceptUtf8Text = customType<{ data: string; driverData: string; config: { length: number }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const preAcceptOperationEnum = customType<{ data: "ask" | "reply"; driverData: string }>({
  dataType: () => "ENUM('ask','reply') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const preAcceptOutboxStatusEnum = customType<{ data: "pending" | "leased" | "sent" | "failed" | "unknown"; driverData: string }>({
  dataType: () => "ENUM('pending','leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
export const preAcceptQuestions = mysqlTable("preAcceptQuestions", {
  questionId: preAcceptAsciiChar("questionId", { length: 36 }).notNull().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  claimEventId: int("claimEventId").notNull(),
  referrerCanonicalPersonId: int("referrerCanonicalPersonId").notNull(),
  seekerCanonicalPersonId: int("seekerCanonicalPersonId").notNull(),
  questionText: preAcceptUtf8Text("questionText", { length: 280 }).notNull(),
  askedAt: datetime("askedAt", { fsp: 3 }).notNull(),
  replyDeadlineAt: datetime("replyDeadlineAt", { fsp: 3 }).notNull(),
  questionIdempotencyKey: preAcceptAsciiChar("questionIdempotencyKey", { length: 36 }).notNull(),
  questionFingerprint: preAcceptAsciiChar("questionFingerprint", { length: 64 }).notNull(),
  replyText: preAcceptUtf8Text("replyText", { length: 500 }),
  repliedAt: datetime("repliedAt", { fsp: 3 }),
  replyIdempotencyKey: preAcceptAsciiChar("replyIdempotencyKey", { length: 36 }),
  replyFingerprint: preAcceptAsciiChar("replyFingerprint", { length: 64 }),
}, table => [
  uniqueIndex("pre_accept_questions_claim_uq").on(table.referralRequestId, table.claimEventId),
  uniqueIndex("pre_accept_questions_ask_replay_uq").on(table.referrerCanonicalPersonId, table.questionIdempotencyKey),
  uniqueIndex("pre_accept_questions_reply_replay_uq").on(table.seekerCanonicalPersonId, table.replyIdempotencyKey),
  index("pre_accept_questions_claim_event_idx").on(table.claimEventId),
  foreignKey({ name: "pre_accept_questions_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "pre_accept_questions_claim_event_fk", columns: [table.claimEventId], foreignColumns: [referralTransitionEvents.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "pre_accept_questions_referrer_fk", columns: [table.referrerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "pre_accept_questions_seeker_fk", columns: [table.seekerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("pre_accept_questions_ids_ck", sql`referralRequestId > 0 AND claimEventId > 0 AND referrerCanonicalPersonId > 0 AND seekerCanonicalPersonId > 0 AND referrerCanonicalPersonId <> seekerCanonicalPersonId`),
  check("pre_accept_questions_keys_ck", sql`REGEXP_LIKE(questionId, '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c') AND REGEXP_LIKE(questionIdempotencyKey, '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c') AND (replyIdempotencyKey IS NULL OR REGEXP_LIKE(replyIdempotencyKey, '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c'))`),
  check("pre_accept_questions_fingerprints_ck", sql`REGEXP_LIKE(questionFingerprint, '^[0-9a-f]{64}$', 'c') AND (replyFingerprint IS NULL OR REGEXP_LIKE(replyFingerprint, '^[0-9a-f]{64}$', 'c'))`),
  check("pre_accept_questions_text_ck", sql`CHAR_LENGTH(questionText) BETWEEN 1 AND 280 AND (replyText IS NULL OR CHAR_LENGTH(replyText) BETWEEN 1 AND 500)`),
  check("pre_accept_questions_window_ck", sql`replyDeadlineAt > askedAt AND replyDeadlineAt <= DATE_ADD(askedAt, INTERVAL 48 HOUR)`),
  check("pre_accept_questions_reply_ck", sql`(replyText IS NULL AND repliedAt IS NULL AND replyIdempotencyKey IS NULL AND replyFingerprint IS NULL) OR (replyText IS NOT NULL AND repliedAt IS NOT NULL AND replyIdempotencyKey IS NOT NULL AND replyFingerprint IS NOT NULL AND repliedAt >= askedAt AND repliedAt < replyDeadlineAt)`),
]);

export const preAcceptQuestionOutbox = mysqlTable("preAcceptQuestionOutbox", {
  id: int("id").notNull().autoincrement().primaryKey(),
  questionId: preAcceptAsciiChar("questionId", { length: 36 }).notNull(),
  operation: preAcceptOperationEnum("operation").notNull(),
  recipientCanonicalPersonId: int("recipientCanonicalPersonId").notNull(),
  status: preAcceptOutboxStatusEnum("status").notNull().default("pending"),
  attemptCount: int("attemptCount", { unsigned: true }).notNull().default(0),
  leaseOwner: preAcceptUtf8Text("leaseOwner", { length: 64 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  nextAttemptAt: datetime("nextAttemptAt", { fsp: 3 }).notNull(),
  sentAt: datetime("sentAt", { fsp: 3 }),
  providerMessageId: preAcceptUtf8Text("providerMessageId", { length: 255 }),
  failureCode: preAcceptUtf8Text("failureCode", { length: 80 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("pre_accept_question_outbox_operation_uq").on(table.questionId, table.operation),
  index("pre_accept_question_outbox_recipient_idx").on(table.recipientCanonicalPersonId, table.createdAt),
  index("pre_accept_question_outbox_claim_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
  foreignKey({ name: "pre_accept_question_outbox_question_fk", columns: [table.questionId], foreignColumns: [preAcceptQuestions.questionId] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "pre_accept_question_outbox_recipient_fk", columns: [table.recipientCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("pre_accept_question_outbox_recipient_ck", sql`recipientCanonicalPersonId > 0`),
  check("pre_accept_question_outbox_lease_ck", sql`(status = 'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR (status <> 'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)`),
  check("pre_accept_question_outbox_sent_ck", sql`(status = 'sent' AND sentAt IS NOT NULL) OR (status <> 'sent' AND sentAt IS NULL)`),
  ]);

const askReconfirmEmailOutboxStatusEnum = customType<{ data: "pending" | "leased" | "sent" | "failed" | "unknown" | "skipped"; driverData: string }>({
  dataType: () => "ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
// WAIT-reconfirm-email (0175, D-060, D-061, D-631): one D-060 pending-action email obligation per old waiting
// request. The request's single row is the only dedupe; no message text or link is stored here.
export const askReconfirmEmailOutbox = mysqlTable("askReconfirmEmailOutbox", {
  id: int("id").notNull().autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  status: askReconfirmEmailOutboxStatusEnum("status").notNull().default("pending"),
  attemptCount: int("attemptCount", { unsigned: true }).notNull().default(0),
  leaseOwner: preAcceptUtf8Text("leaseOwner", { length: 64 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  nextAttemptAt: datetime("nextAttemptAt", { fsp: 3 }).notNull(),
  sentAt: datetime("sentAt", { fsp: 3 }),
  providerMessageId: preAcceptUtf8Text("providerMessageId", { length: 255 }),
  failureCode: preAcceptUtf8Text("failureCode", { length: 80 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("ask_reconfirm_email_outbox_request_uq").on(table.requestId),
  index("ask_reconfirm_email_outbox_recipient_idx").on(table.recipientUserId, table.createdAt),
  index("ask_reconfirm_email_outbox_claim_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
  foreignKey({ name: "ask_reconfirm_email_outbox_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "ask_reconfirm_email_outbox_recipient_fk", columns: [table.recipientUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("ask_reconfirm_email_outbox_request_ck", sql`requestId > 0`),
  check("ask_reconfirm_email_outbox_recipient_ck", sql`recipientUserId > 0`),
  check("ask_reconfirm_email_outbox_lease_ck", sql`(status = 'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR (status <> 'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)`),
  check("ask_reconfirm_email_outbox_sent_ck", sql`(status = 'sent' AND sentAt IS NOT NULL) OR (status <> 'sent' AND sentAt IS NULL)`),
]);

// NOTIFY-referrer-request (D-1115): one email obligation per referral request, for the referrer it was routed to.
// Until this existed the write path made an in-app row and a web push and nothing else, so a verified referrer was
// never told by email that work was waiting, and web push needs a subscription a new referrer does not have. The
// request's own row is the only dedupe: never a digest, never a second nudge for the same request. No message text,
// no candidate detail and no token is stored here.
export const referrerRequestEmailOutbox = mysqlTable("referrerRequestEmailOutbox", {
  id: int("id").notNull().autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  status: askReconfirmEmailOutboxStatusEnum("status").notNull().default("pending"),
  attemptCount: int("attemptCount", { unsigned: true }).notNull().default(0),
  leaseOwner: preAcceptUtf8Text("leaseOwner", { length: 64 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  nextAttemptAt: datetime("nextAttemptAt", { fsp: 3 }).notNull(),
  sentAt: datetime("sentAt", { fsp: 3 }),
  providerMessageId: preAcceptUtf8Text("providerMessageId", { length: 255 }),
  failureCode: preAcceptUtf8Text("failureCode", { length: 80 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("referrer_request_email_outbox_request_uq").on(table.requestId),
  index("referrer_request_email_outbox_recipient_idx").on(table.recipientUserId, table.createdAt),
  index("referrer_request_email_outbox_claim_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
  foreignKey({ name: "referrer_request_email_outbox_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "referrer_request_email_outbox_recipient_fk", columns: [table.recipientUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referrer_request_email_outbox_request_ck", sql`requestId > 0`),
  check("referrer_request_email_outbox_recipient_ck", sql`recipientUserId > 0`),
  check("referrer_request_email_outbox_lease_ck", sql`(status = 'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR (status <> 'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)`),
  check("referrer_request_email_outbox_sent_ck", sql`(status = 'sent' AND sentAt IS NOT NULL) OR (status <> 'sent' AND sentAt IS NULL)`),
]);

// ASK-held-email (0199, D-060, D-047): one pending-action email obligation per waiting request that becomes held
// for credit when an available verified referrer first appears and the seeker has no credit. The request's single
// row is the only dedupe (unique requestId), a lease keeps one sender on a row at a time, and a provider failure is
// recorded with a bounded retry. No message text, email address, link or request content is stored here.
export const coverageHeldEmailOutbox = mysqlTable("coverageHeldEmailOutbox", {
  id: int("id").notNull().autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  status: askReconfirmEmailOutboxStatusEnum("status").notNull().default("pending"),
  attemptCount: int("attemptCount", { unsigned: true }).notNull().default(0),
  leaseOwner: preAcceptUtf8Text("leaseOwner", { length: 64 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { fsp: 3 }),
  nextAttemptAt: datetime("nextAttemptAt", { fsp: 3 }).notNull(),
  sentAt: datetime("sentAt", { fsp: 3 }),
  providerMessageId: preAcceptUtf8Text("providerMessageId", { length: 255 }),
  failureCode: preAcceptUtf8Text("failureCode", { length: 80 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("coverage_held_email_outbox_request_uq").on(table.requestId),
  index("coverage_held_email_outbox_recipient_idx").on(table.recipientUserId, table.createdAt),
  index("coverage_held_email_outbox_claim_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
  foreignKey({ name: "coverage_held_email_outbox_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "coverage_held_email_outbox_recipient_fk", columns: [table.recipientUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("coverage_held_email_outbox_request_ck", sql`requestId > 0`),
  check("coverage_held_email_outbox_recipient_ck", sql`recipientUserId > 0`),
  check("coverage_held_email_outbox_lease_ck", sql`(status = 'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR (status <> 'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)`),
  check("coverage_held_email_outbox_sent_ck", sql`(status = 'sent' AND sentAt IS NOT NULL) OR (status <> 'sent' AND sentAt IS NULL)`),
]);

// DRIVE-backend (0139, D-177 / D-476): shareable team referral drives. Exact
// migrated schema; ASCII binary identifiers and links, UTF-8 binary title and
// summary, app UTC time and RESTRICT identity links. No money/bonus columns.
const referralDriveAsciiVarchar = customType<{ data: string; driverData: string; config: { length: 64 | 255 | 2048 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const referralDriveAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const referralDriveUtf8Varchar = customType<{ data: string; driverData: string; config: { length: 180 | 2000 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const referralDriveState = customType<{ data: "active" | "closed" | "expired"; driverData: string }>({
  dataType: () => "ENUM('active','closed','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const referralDriveProvenance = customType<{ data: "career_portal_confirmed" | "employee_shared"; driverData: string }>({
  dataType: () => "ENUM('career_portal_confirmed','employee_shared') CHARACTER SET ascii COLLATE ascii_bin",
});

export const referralDrives = mysqlTable("referralDrives", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  slug: referralDriveAsciiVarchar("slug", { length: 64 }).notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  operationId: referralDriveAsciiChar("operationId", { length: 36 }).notNull(),
  companyDomain: referralDriveAsciiVarchar("companyDomain", { length: 255 }).notNull(),
  title: referralDriveUtf8Varchar("title", { length: 180 }).notNull(),
  teamSummary: referralDriveUtf8Varchar("teamSummary", { length: 2000 }).notNull(),
  state: referralDriveState("state").notNull(),
  publishAttestation: tinyint("publishAttestation", { unsigned: true }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  publishedAt: datetime("publishedAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  closedAt: datetime("closedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("referralDrives_slug_uq").on(table.slug),
  uniqueIndex("referralDrives_operation_uq").on(table.canonicalPersonId, table.operationId),
  index("referralDrives_domain_state_idx").on(table.companyDomain, table.state, table.expiresAt, table.id),
  index("referralDrives_person_idx").on(table.canonicalPersonId, table.createdAt, table.id),
  foreignKey({ name: "referralDrives_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralDrives_person_ck", sql`canonicalPersonId > 0`),
  check("referralDrives_attestation_ck", sql`publishAttestation = 1`),
  check("referralDrives_ttl_ck", sql`publishedAt >= createdAt AND expiresAt = DATE_ADD(publishedAt, INTERVAL 30 DAY)`),
  check("referralDrives_state_ck", sql`(state = 'active' AND closedAt IS NULL) OR (state IN ('closed', 'expired') AND (closedAt IS NULL OR closedAt >= publishedAt))`),
]);

export const referralDriveRoles = mysqlTable("referralDriveRoles", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  driveId: int("driveId", { unsigned: true }).notNull(),
  position: tinyint("position", { unsigned: true }).notNull(),
  title: referralDriveUtf8Varchar("title", { length: 180 }).notNull(),
  provenance: referralDriveProvenance("provenance").notNull(),
  roleUrl: referralDriveAsciiVarchar("roleUrl", { length: 2048 }),
}, table => [
  uniqueIndex("referralDriveRoles_drive_pos_uq").on(table.driveId, table.position),
  foreignKey({ name: "referralDriveRoles_drive_fk", columns: [table.driveId], foreignColumns: [referralDrives.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralDriveRoles_pos_ck", sql`position >= 1 AND position <= 10`),
  check("referralDriveRoles_url_ck", sql`(provenance = 'career_portal_confirmed' AND roleUrl IS NOT NULL AND roleUrl LIKE 'https://%') OR (provenance = 'employee_shared' AND (roleUrl IS NULL OR roleUrl LIKE 'https://%'))`),
]);

export const referralDriveCoHosts = mysqlTable("referralDriveCoHosts", {
  driveId: int("driveId", { unsigned: true }).notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  verifiedDomain: referralDriveAsciiVarchar("verifiedDomain", { length: 255 }).notNull(),
  joinedAt: datetime("joinedAt", { fsp: 3 }).notNull(),
}, table => [
  primaryKey({ columns: [table.driveId, table.canonicalPersonId] }),
  index("referralDriveCoHosts_person_idx").on(table.canonicalPersonId, table.joinedAt, table.driveId),
  foreignKey({ name: "referralDriveCoHosts_drive_fk", columns: [table.driveId], foreignColumns: [referralDrives.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralDriveCoHosts_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralDriveCoHosts_person_ck", sql`canonicalPersonId > 0`),
]);

// CIRCLE-backend (0165, D-476): Trusted Referral Circles. Exact migrated schema;
// ASCII binary identifiers and enums, UTF-8 binary circle names, app UTC time and
// RESTRICT identity links. No contact, resume, message, money or priority column.
const referralCircleAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const referralCircleUtf8Varchar = customType<{ data: string; driverData: string; config: { length: 80 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const referralCircleKind = customType<{ data: "friends" | "alumni" | "cohort" | "community" | "layoff_pod"; driverData: string }>({
  dataType: () => "ENUM('friends','alumni','cohort','community','layoff_pod') CHARACTER SET ascii COLLATE ascii_bin",
});
const referralCircleRole = customType<{ data: "owner" | "member"; driverData: string }>({
  dataType: () => "ENUM('owner','member') CHARACTER SET ascii COLLATE ascii_bin",
});

export const referralCircles = mysqlTable("referralCircles", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  name: referralCircleUtf8Varchar("name", { length: 80 }).notNull(),
  kind: referralCircleKind("kind").notNull(),
  ownerCanonicalPersonId: int("ownerCanonicalPersonId").notNull(),
  operationId: referralCircleAsciiChar("operationId", { length: 36 }).notNull(),
  inviteCodeHash: referralCircleAsciiChar("inviteCodeHash", { length: 64 }),
  inviteRevokedAt: datetime("inviteRevokedAt", { fsp: 3 }),
  inviteOperationId: referralCircleAsciiChar("inviteOperationId", { length: 36 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("referralCircles_operation_uq").on(table.ownerCanonicalPersonId, table.operationId),
  uniqueIndex("referralCircles_invite_uq").on(table.inviteCodeHash),
  index("referralCircles_owner_idx").on(table.ownerCanonicalPersonId, table.createdAt, table.id),
  foreignKey({ name: "referralCircles_person_fk", columns: [table.ownerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralCircles_person_ck", sql`ownerCanonicalPersonId > 0`),
  check("referralCircles_name_ck", sql`CHAR_LENGTH(name) >= 1`),
  check("referralCircles_invite_hash_ck", sql`inviteCodeHash IS NULL OR REGEXP_LIKE(inviteCodeHash, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c')`),
  check("referralCircles_invite_ck", sql`(inviteCodeHash IS NOT NULL AND inviteRevokedAt IS NULL) OR (inviteCodeHash IS NULL AND inviteRevokedAt IS NOT NULL AND inviteOperationId IS NOT NULL)`),
  check("referralCircles_time_ck", sql`updatedAt >= createdAt AND (inviteRevokedAt IS NULL OR inviteRevokedAt >= createdAt)`),
]);

export const referralCircleMembers = mysqlTable("referralCircleMembers", {
  circleId: int("circleId", { unsigned: true }).notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  role: referralCircleRole("role").notNull(),
  joinOperationId: referralCircleAsciiChar("joinOperationId", { length: 36 }).notNull(),
  leaveOperationId: referralCircleAsciiChar("leaveOperationId", { length: 36 }),
  joinedAt: datetime("joinedAt", { fsp: 3 }).notNull(),
  leftAt: datetime("leftAt", { fsp: 3 }),
}, table => [
  primaryKey({ columns: [table.circleId, table.canonicalPersonId] }),
  uniqueIndex("referralCircleMembers_join_uq").on(table.canonicalPersonId, table.joinOperationId),
  uniqueIndex("referralCircleMembers_leave_uq").on(table.canonicalPersonId, table.leaveOperationId),
  index("referralCircleMembers_circle_idx").on(table.circleId, table.leftAt, table.joinedAt, table.canonicalPersonId),
  index("referralCircleMembers_person_idx").on(table.canonicalPersonId, table.leftAt, table.circleId),
  foreignKey({ name: "referralCircleMembers_circle_fk", columns: [table.circleId], foreignColumns: [referralCircles.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralCircleMembers_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralCircleMembers_ids_ck", sql`circleId > 0 AND canonicalPersonId > 0`),
  check("referralCircleMembers_ops_ck", sql`CHAR_LENGTH(joinOperationId) = 36 AND (leaveOperationId IS NULL OR CHAR_LENGTH(leaveOperationId) = 36)`),
  check("referralCircleMembers_lifecycle_ck", sql`leftAt IS NULL OR (leftAt >= joinedAt AND leaveOperationId IS NOT NULL)`),
]);

// REFERRAL-proof-link (0170, D-556, D-558, D-569): hash-only, two-sided-consent proof links for
// an accepted or referred private referral. The token is derived from the server secret and never
// stored; only its SHA-256 hex digest lives here. ASCII binary identifiers, UTF-8 binary company
// and role snapshots, app UTC time and RESTRICT identity links. No name, email, message, outcome,
// money or per-referrer column exists.
const referralProofAscii = customType<{ data: string; driverData: string; config: { kind: "char" | "varchar"; length: 36 | 64 }; configRequired: true }>({
  dataType: ({ kind, length }) => `${kind}(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const referralProofUtf8 = customType<{ data: string; driverData: string; config: { length: 200 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const referralProofStateColumn = customType<{ data: "awaiting_consent" | "active" | "revoked" | "expired"; driverData: string }>({
  dataType: () => "ENUM('awaiting_consent','active','revoked','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const referralProofStageColumn = customType<{ data: "accepted" | "referred"; driverData: string }>({
  dataType: () => "ENUM('accepted','referred') CHARACTER SET ascii COLLATE ascii_bin",
});

export const referralProofLinks = mysqlTable("referralProofLinks", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  requestId: int("requestId").notNull(),
  companyId: int("companyId").notNull(),
  companyName: referralProofUtf8("companyName", { length: 200 }).notNull(),
  roleTitle: referralProofUtf8("roleTitle", { length: 200 }).notNull(),
  referralStage: referralProofStageColumn("referralStage").notNull(),
  referralAt: datetime("referralAt", { fsp: 3 }).notNull(),
  seekerCanonicalPersonId: int("seekerCanonicalPersonId").notNull(),
  referrerCanonicalPersonId: int("referrerCanonicalPersonId").notNull(),
  createdByCanonicalPersonId: int("createdByCanonicalPersonId").notNull(),
  operationId: referralProofAscii("operationId", { kind: "char", length: 36 }).notNull(),
  tokenHash: referralProofAscii("tokenHash", { kind: "char", length: 64 }).notNull(),
  liveRequestKey: referralProofAscii("liveRequestKey", { kind: "varchar", length: 64 }),
  state: referralProofStateColumn("state").notNull(),
  seekerConsentAt: datetime("seekerConsentAt", { fsp: 3 }),
  referrerConsentAt: datetime("referrerConsentAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  revokedAt: datetime("revokedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("referralProofLinks_tokenHash_uq").on(table.tokenHash),
  uniqueIndex("referralProofLinks_liveRequest_uq").on(table.liveRequestKey),
  uniqueIndex("referralProofLinks_operation_uq").on(table.createdByCanonicalPersonId, table.operationId),
  index("referralProofLinks_request_idx").on(table.requestId, table.id),
  index("referralProofLinks_seeker_idx").on(table.seekerCanonicalPersonId, table.createdAt, table.id),
  index("referralProofLinks_referrer_idx").on(table.referrerCanonicalPersonId, table.createdAt, table.id),
  index("referralProofLinks_expiry_idx").on(table.state, table.expiresAt, table.id),
  foreignKey({ name: "referralProofLinks_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralProofLinks_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralProofLinks_seeker_fk", columns: [table.seekerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralProofLinks_referrer_fk", columns: [table.referrerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "referralProofLinks_creator_fk", columns: [table.createdByCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("referralProofLinks_ids_ck", sql`requestId > 0 AND companyId > 0 AND seekerCanonicalPersonId > 0 AND referrerCanonicalPersonId > 0 AND createdByCanonicalPersonId > 0`),
  check("referralProofLinks_parties_ck", sql`seekerCanonicalPersonId <> referrerCanonicalPersonId AND (createdByCanonicalPersonId = seekerCanonicalPersonId OR createdByCanonicalPersonId = referrerCanonicalPersonId)`),
  check("referralProofLinks_hash_ck", sql`CHAR_LENGTH(tokenHash) = 64 AND CHAR_LENGTH(operationId) = 36`),
  check("referralProofLinks_text_ck", sql`CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(roleTitle) >= 1`),
  check("referralProofLinks_expiry_ck", sql`expiresAt = DATE_ADD(createdAt, INTERVAL 90 DAY)`),
  check("referralProofLinks_lifecycle_ck", sql`(state = 'awaiting_consent' AND liveRequestKey = CONCAT('proof:', requestId) AND revokedAt IS NULL AND ((seekerConsentAt IS NOT NULL AND referrerConsentAt IS NULL) OR (seekerConsentAt IS NULL AND referrerConsentAt IS NOT NULL))) OR (state = 'active' AND liveRequestKey = CONCAT('proof:', requestId) AND revokedAt IS NULL AND seekerConsentAt IS NOT NULL AND referrerConsentAt IS NOT NULL) OR (state = 'revoked' AND liveRequestKey IS NULL AND revokedAt IS NOT NULL AND revokedAt >= createdAt) OR (state = 'expired' AND liveRequestKey IS NULL AND revokedAt IS NULL)`),
  check("referralProofLinks_time_ck", sql`referralAt <= createdAt AND (seekerConsentAt IS NULL OR seekerConsentAt >= createdAt) AND (referrerConsentAt IS NULL OR referrerConsentAt >= createdAt)`),
]);

export const referralRequestSaves = mysqlTable("referralRequestSaves", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("referral_request_save_request_referrer_unique").on(table.referralRequestId, table.referrerId), index("referral_request_save_referrer_idx").on(table.referrerId, table.createdAt), index("referral_request_save_request_idx").on(table.referralRequestId)]);

export const referralRequestPasses = mysqlTable("referralRequestPasses", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  reason: mysqlEnum("reason", ["role_not_a_fit", "cannot_support", "timing"]).notNull(),
  reasonCode: varchar("reasonCode", { length: 32 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("referral_request_pass_request_referrer_unique").on(table.referralRequestId, table.referrerId), index("referral_request_pass_referrer_idx").on(table.referrerId, table.createdAt)]);

export const referralDocumentAccessGrants = mysqlTable("referralDocumentAccessGrants", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  referrerId: int("referrerId").notNull().references(() => users.id, {onDelete:"cascade"}),
  requestRevision: int("requestRevision").notNull(),
  grantVersion: int("grantVersion").default(1).notNull(),
  grantedAt: timestamp("grantedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  revokedAt: timestamp("revokedAt"),
  revokeReason: varchar("revokeReason", {length:255}),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "referralDocumentAccessGrants_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referral_document_grant_request_referrer_unique").on(table.referralRequestId,table.referrerId), index("referral_document_grant_active_idx").on(table.referrerId,table.revokedAt,table.expiresAt)]);

export const referralShareCards = mysqlTable("referralShareCards", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  createdByUserId: int("createdByUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  shareToken: varchar("shareToken", { length: 64 }).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  revokedAt: timestamp("revokedAt"),
}, table => [uniqueIndex("referral_share_card_token_unique").on(table.shareToken), uniqueIndex("referral_share_card_owner_request_unique").on(table.referralRequestId, table.createdByUserId), index("referral_share_card_public_idx").on(table.shareToken, table.isActive), index("referral_share_card_request_idx").on(table.referralRequestId)]);

export const referrerReviewEmailLinks = mysqlTable("referrerReviewEmailLinks", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  linkToken: varchar("linkToken", { length: 64 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  grantVersion: int("grantVersion").default(1).notNull(),
  rotatedAt: timestamp("rotatedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "referrerReviewEmailLinks_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referrer_review_email_token_unique").on(table.linkToken), uniqueIndex("referrer_review_email_request_referrer_unique").on(table.referralRequestId, table.referrerId), index("referrer_review_email_lookup_idx").on(table.linkToken, table.referrerId, table.expiresAt), index("referrer_review_email_request_idx").on(table.referralRequestId)]);

export const referralReviewGrantRotations = mysqlTable("referralReviewGrantRotations", {
  id: int("id").autoincrement().primaryKey(), referralRequestId: int("referralRequestId").notNull(), referrerId: int("referrerId").notNull().references(() => users.id, {onDelete:"cascade"}), actorUserId: int("actorUserId").notNull().references(() => users.id, {onDelete:"cascade"}), fromVersion: int("fromVersion").notNull(), toVersion: int("toVersion").notNull(), reason: varchar("reason", {length:255}).notNull(), createdAt: timestamp("createdAt").defaultNow().notNull()
}, table => [ foreignKey({ name: "referralReviewGrantRotations_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referral_review_grant_rotation_unique").on(table.referralRequestId,table.referrerId,table.toVersion)]);

export const referralReviewDeliveries = mysqlTable("referralReviewDeliveries", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: mysqlEnum("channel", ["email", "slack"]).notNull(),
  grantVersion: int("grantVersion").default(1).notNull(),
  status: mysqlEnum("status", ["pending", "leased", "sent", "failed", "unknown", "revoked"]).default("pending").notNull(),
  attemptCount: int("attemptCount").default(0).notNull(),
  leaseOwner: varchar("leaseOwner", { length: 64 }),
  leaseExpiresAt: timestamp("leaseExpiresAt"),
  nextAttemptAt: timestamp("nextAttemptAt"),
  ownerAlertStatus: mysqlEnum("ownerAlertStatus", ["pending", "leased", "sent"]),
  ownerAlertLeaseOwner: varchar("ownerAlertLeaseOwner", { length: 64 }),
  ownerAlertLeaseExpiresAt: timestamp("ownerAlertLeaseExpiresAt"),
  ownerAlertSentAt: timestamp("ownerAlertSentAt"),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  lastError: varchar("lastError", { length: 255 }),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [ foreignKey({ name: "referralReviewDeliveries_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referral_review_delivery_recipient_unique").on(table.referralRequestId, table.referrerId, table.channel, table.grantVersion), index("referral_review_delivery_claim_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt), index("referral_review_owner_alert_idx").on(table.ownerAlertStatus, table.ownerAlertLeaseExpiresAt, table.id)]);

export const workEmailOtpCodes = mysqlTable("workEmailOtpCodes", {
  id: int("id").autoincrement().primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  codeHash: varchar("codeHash", { length: 64 }).notNull(),
  attempts: int("attempts").default(0).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("work_email_otp_email_hash_idx").on(table.email, table.codeHash), index("work_email_otp_active_idx").on(table.email, table.consumedAt, table.expiresAt, table.createdAt)]);

export const workEmailOtpReceipts = mysqlTable("workEmailOtpReceipts", {
  id: int("id").autoincrement().primaryKey(),
  receiptHash: varchar("receiptHash", { length: 64 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: mysqlEnum("purpose", ["work_email_enrollment"]).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("work_email_otp_receipt_hash_unique").on(table.receiptHash), index("work_email_otp_receipt_scope_idx").on(table.userId, table.purpose, table.expiresAt)]);

export const workEmailOtpRateLimits = mysqlTable("workEmailOtpRateLimits", {
  id: int("id").autoincrement().primaryKey(),
  limiterKey: varchar("limiterKey", { length: 96 }).notNull(),
  windowStart: timestamp("windowStart").notNull(),
  hitCount: int("hitCount").default(1).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("work_email_otp_rate_window_unique").on(table.limiterKey, table.windowStart), index("work_email_otp_rate_expiry_idx").on(table.expiresAt)]);

/** P0-email-code-server (D-491 (6)): the send line written where it can be queried, not only to a console nobody can search.
 * The address is the table's own one-way fingerprint (`workEmailStorageKeys().write`, `h:<hmac>`), never the address itself. */
export const workEmailOtpSends = mysqlTable("workEmailOtpSends", {
  id: int("id").autoincrement().primaryKey(),
  event: varchar("event", { length: 32 }).notNull(),
  plane: varchar("plane", { length: 1 }).notNull(),
  latencyMs: int("latencyMs").notNull(),
  outcome: varchar("outcome", { length: 32 }).notNull(),
  requestId: varchar("requestId", { length: 128 }),
  addressHash: varchar("addressHash", { length: 96 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("work_email_otp_sends_created_idx").on(table.createdAt)]);

export const referrerSlackWebhooks = mysqlTable("referrerSlackWebhooks", {
  id: int("id").autoincrement().primaryKey(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  webhookUrl: varchar("webhookUrl", { length: 512 }).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("referrer_slack_webhook_user_unique").on(table.referrerId)]);

export const referralAvailabilitySlots = mysqlTable("referralAvailabilitySlots", {
  id: int("id").autoincrement().primaryKey(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  referralRequestId: int("referralRequestId").notNull(),
  status: mysqlEnum("status", ["allocated", "released"]).default("allocated").notNull(),
  activeRequestKey: varchar("activeRequestKey", { length: 80 }),
  openedAt: timestamp("openedAt").defaultNow().notNull(),
  releasedAt: timestamp("releasedAt"),
}, table => [ foreignKey({ name: "referralAvailabilitySlots_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("referral_availability_active_request_unique").on(table.activeRequestKey), index("referral_availability_referrer_idx").on(table.referrerId, table.status), index("referral_availability_company_idx").on(table.companyDomain, table.status), index("referral_availability_request_idx").on(table.referralRequestId)]);

export const referrerFastTrackLinks = mysqlTable("referrerFastTrackLinks", {
  id: int("id").autoincrement().primaryKey(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  linkCode: varchar("linkCode", { length: 64 }).notNull(),
  vanityAlias: varchar("vanityAlias", { length: 30 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  deactivatedAt: timestamp("deactivatedAt"),
}, table => [uniqueIndex("referrer_fast_track_referrer_unique").on(table.referrerId), uniqueIndex("referrer_fast_track_code_unique").on(table.linkCode), uniqueIndex("referrer_fast_track_alias_unique").on(table.vanityAlias), index("referrer_fast_track_public_idx").on(table.linkCode, table.isActive), index("referrer_fast_track_alias_public_idx").on(table.vanityAlias, table.isActive), index("referrer_fast_track_company_idx").on(table.companyDomain, table.isActive)]);

// WALL-referrer-link (D-568 (3)(c), (4)): one opt-in, revocable public link per referrer listing their
// open posts. Off by default (`isActive` false); the token is a random 32-hex bearer and a revoke followed
// by a new opt-in mints a fresh one. Never holds an email, name or count; privacy erasure deletes the row.
export const wallReferrerLinks = mysqlTable("wallReferrerLinks", {
  id: int("id").autoincrement().primaryKey(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 64 }).notNull(),
  isActive: boolean("isActive").default(false).notNull(),
  showFirstName: boolean("showFirstName").default(false).notNull(),
  shareLine: varchar("shareLine", { length: 200 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  revokedAt: timestamp("revokedAt"),
}, table => [uniqueIndex("wall_referrer_links_referrer_unique").on(table.referrerId), uniqueIndex("wall_referrer_links_token_unique").on(table.token), index("wall_referrer_links_public_idx").on(table.token, table.isActive)]);

// VERIFIED-history (D-553): one opt-in, revocable, expiring share link per account showing
// only the employer names and verified date ranges from the person's work-email proofs.
// Off by default; a revoked or expired link stops working at once and a new link gets a
// fresh token. Never holds an email, domain, person name, count or outcome; privacy erasure
// deletes the row with the account. Every timestamp is application-supplied.
export const verifiedHistoryLinks = mysqlTable("verifiedHistoryLinks", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 32 }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  revokedAt: datetime("revokedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("verified_history_links_user_unique").on(table.userId),
  uniqueIndex("verified_history_links_token_unique").on(table.token),
  index("verified_history_links_public_idx").on(table.token, table.revokedAt, table.expiresAt),
  check("verified_history_links_token_ck", sql`REGEXP_LIKE(token, '^[a-f0-9]{32}$', 'c')`),
  check("verified_history_links_time_ck", sql`expiresAt > createdAt AND (revokedAt IS NULL OR revokedAt >= createdAt)`),
]);

export const userFollows = mysqlTable("userFollows", {
  id: int("id").autoincrement().primaryKey(),
  followerUserId: int("followerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  followingUserId: int("followingUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("user_follows_pair_unique").on(table.followerUserId, table.followingUserId), index("user_follows_following_idx").on(table.followingUserId)]);

export const userBlocks = mysqlTable("userBlocks", {
  id: int("id").autoincrement().primaryKey(),
  blockerUserId: int("blockerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  blockedUserId: int("blockedUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("user_blocks_pair_unique").on(table.blockerUserId, table.blockedUserId), index("user_blocks_blocked_idx").on(table.blockedUserId)]);

export const messages = mysqlTable("messages", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").references(() => referralRequests.id, { onDelete: "set null" }),
  senderId: int("senderId").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipientId: int("recipientId").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  idempotencyKey: varchar("idempotencyKey", {length:64}),
  requestFingerprint: varchar("requestFingerprint", {length:64}),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("messages_recipient_idx").on(table.recipientId), index("messages_request_idx").on(table.referralRequestId), uniqueIndex("messages_sender_idempotency_unique").on(table.senderId,table.idempotencyKey)]);

export const directMessageQuotaWindows = mysqlTable("directMessageQuotaWindows", {
  id: int("id").autoincrement().primaryKey(), senderId: int("senderId").notNull().references(()=>users.id,{onDelete:"cascade"}), windowStart: timestamp("windowStart").notNull(), sendCount: int("sendCount").default(0).notNull(), createdAt: timestamp("createdAt").defaultNow().notNull(), updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
}, table=>[uniqueIndex("dm_quota_sender_window_unique").on(table.senderId,table.windowStart)]);

export const directMessageNotificationOutbox = mysqlTable("directMessageNotificationOutbox", {
 id:int("id").autoincrement().primaryKey(),messageId:int("messageId").notNull().references(()=>messages.id,{onDelete:"cascade"}),recipientId:int("recipientId").notNull().references(()=>users.id,{onDelete:"cascade"}),status:mysqlEnum("status",["pending","leased","sent","failed","unknown"]).default("pending").notNull(),attemptCount:int("attemptCount").default(0).notNull(),nextAttemptAt:timestamp("nextAttemptAt"),createdAt:timestamp("createdAt").defaultNow().notNull()
},table=>[uniqueIndex("dm_notification_outbox_message_unique").on(table.messageId),index("dm_notification_outbox_claim_idx").on(table.status,table.nextAttemptAt)]);

export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  category: mysqlEnum("category", ["referral", "message", "status", "system"]).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  body: text("body").notNull(),
  eventKey: varchar("eventKey", { length: 120 }),
  kind: varchar("kind", { length: 32 }),
  refId: int("refId"),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("notifications_user_idx").on(table.userId), uniqueIndex("notifications_event_key_unique").on(table.eventKey)]);

export const tokenBalances = mysqlTable("tokenBalances", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  balance: int("balance").default(0).notNull(),
  monthlyCreditsRemaining: int("monthlyCreditsRemaining").default(3).notNull(),
  monthlyAllowance: int("monthlyAllowance").default(3).notNull(),
  monthlyCycleKey: varchar("monthlyCycleKey", { length: 16 }).default("legacy").notNull(),
  // D-079: when the provider (Chargebee) confirmed a card for this wallet's
  // owner. Written only from the verified webhook or a provider-truth re-read.
  cardValidatedAt: timestamp("cardValidatedAt"),
  // D-155: when the provider (Chargebee) first reported a successful nonzero
  // payment for this wallet's subscription. Written only from a verified
  // payment_succeeded webhook tied to this wallet's subscriptionId - never
  // from subscription activation alone.
  lastPaidAt: timestamp("lastPaidAt"),
  // Order pinned to shared/billingCatalog.ts WALLET_PLAN_IDS (server/subscriptionManagementContract.test.ts); 0090 added the kit plans,
  // 0091 appended the Oct 14 plans; 0123 appends dormant D-367 banded ids.
  plan: mysqlEnum("plan", ["free", "pro", "max", "start", "momentum", "land_100", "land_200", "land_500", "keep_warm", "land_focus", "land_sprint", "land_concierge", "early_to_mid", "mid_to_senior", "senior_to_executive"]).default("free").notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  subscriptionStatus: varchar("subscriptionStatus", { length: 32 }),
  subscriptionCurrency: varchar("subscriptionCurrency", { length: 3 }),
  subscriptionCurrentTermStart: timestamp("subscriptionCurrentTermStart"),
  subscriptionCurrentTermEnd: timestamp("subscriptionCurrentTermEnd"),
  subscriptionResourceVersion: bigint("subscriptionResourceVersion", { mode: "number" }),
  // Subscription management (0090, shared/subscriptionState.ts): what the subscription bills,
  // a switch scheduled for term end, a scheduled or active pause, and the dunning state of a
  // failed renewal. Written only from provider responses and webhook snapshots.
  subscriptionItemPriceId: varchar("subscriptionItemPriceId", { length: 100 }),
  // Order pinned to shared/billingCatalog.ts BILLING_PERIODS; 0091 added the 30- and 90-day passes.
  subscriptionBillingPeriod: mysqlEnum("subscriptionBillingPeriod", ["monthly", "yearly", "30d", "90d"]),
  subscriptionAmount: int("subscriptionAmount"),
  pendingPlan: varchar("pendingPlan", { length: 32 }),
  pendingBillingPeriod: mysqlEnum("pendingBillingPeriod", ["monthly", "yearly", "30d", "90d"]),
  pendingPlanEffectiveAt: timestamp("pendingPlanEffectiveAt"),
  subscriptionPauseAt: timestamp("subscriptionPauseAt"),
  subscriptionResumeAt: timestamp("subscriptionResumeAt"),
  paymentDueSince: timestamp("paymentDueSince"),
  paymentDueInvoiceId: varchar("paymentDueInvoiceId", { length: 80 }),
  paymentDueAmount: int("paymentDueAmount"),
  paymentNextRetryAt: timestamp("paymentNextRetryAt"),
  paymentFailureReason: varchar("paymentFailureReason", { length: 32 }),
  paymentRetryRequestedAt: timestamp("paymentRetryRequestedAt"),
  // The one-time 14-day reverse trial (0091, shared/planEntitlements.ts): set once, from the JS
  // clock, when a Free seeker's ask starts it; the trial credits are a planCreditGrants "trial" row.
  trialStartedAt: timestamp("trialStartedAt"),
  trialEndsAt: timestamp("trialEndsAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("token_balances_user_idx").on(table.userId), uniqueIndex("token_balances_user_role_unique").on(table.userId, table.role), uniqueIndex("token_balances_subscription_unique").on(table.subscriptionId)]);

export const tokenTransactions = mysqlTable("tokenTransactions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  tokenCount: int("tokenCount").notNull(),
  // Order pinned to shared/creditLedger.ts TOKEN_LEDGER_KINDS (server/creditLedgerContract.test.ts); 0089 added the kit ledger kinds, 0091 trial_grant.
  kind: mysqlEnum("kind", ["purchase", "direct_request", "admin_adjustment", "company_coverage_reward", "personal_referral_reward", "invite_reward_pending", "invite_reward_granted", "withdrawal_refund", "promo_grant", "promo_spend", "expiry_refund", "plan_grant", "plan_credit_carryover", "plan_credit_expiry", "welcome_grant", "credit_spend", "trial_grant"]).notNull(),
  source: varchar("source", { length: 40 }),
  sourceCycleKey: varchar("sourceCycleKey", { length: 16 }),
  referenceType: varchar("referenceType", { length: 40 }),
  referenceId: varchar("referenceId", { length: 80 }),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }),
  reversesTransactionId: int("reversesTransactionId"),
  rewardStatus: mysqlEnum("rewardStatus", ["pending", "granted"]),
  qualifiedByType: varchar("qualifiedByType", { length: 40 }),
  qualifiedById: varchar("qualifiedById", { length: 80 }),
  qualifiedAt: timestamp("qualifiedAt"),
  balanceAfter: int("balanceAfter"),
  monthlyCreditsAfter: int("monthlyCreditsAfter"),
  /** The planCreditGrants row this row grants, spends, carries into or expires (0089). */
  creditGrantId: int("creditGrantId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("token_transactions_user_idx").on(table.userId), index("token_transactions_credit_grant_idx").on(table.creditGrantId), index("token_transactions_cycle_idx").on(table.userId, table.role, table.sourceCycleKey), uniqueIndex("token_transactions_debit_reference_unique").on(table.userId, table.role, table.kind, table.referenceType, table.referenceId), uniqueIndex("token_transactions_idempotency_kind_unique").on(table.userId, table.role, table.idempotencyKey, table.kind), uniqueIndex("token_transactions_reversal_unique").on(table.reversesTransactionId)]);

export const companyCoverageInvitations = mysqlTable("companyCoverageInvitations", {
  id: int("id").autoincrement().primaryKey(),
  inviteCode: varchar("inviteCode", { length: 64 }).notNull(),
  inviterUserId: int("inviterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companyDomain: varchar("companyDomain", { length: 255 }).notNull(),
  referralRequestId: int("referralRequestId"),
  status: mysqlEnum("status", ["active", "completed", "ineligible"]).default("active").notNull(),
  joinerUserId: int("joinerUserId").references(() => users.id, { onDelete: "set null" }),
  completedAt: timestamp("completedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "companyCoverageInvitations_referralRequestId_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade"),uniqueIndex("coverage_invite_code_unique").on(table.inviteCode), index("coverage_invite_inviter_idx").on(table.inviterUserId), index("coverage_invite_company_status_idx").on(table.companyDomain, table.status), uniqueIndex("coverage_invite_request_unique").on(table.referralRequestId)]);

export const companyCoverageRewards = mysqlTable("companyCoverageRewards", {
  id: int("id").autoincrement().primaryKey(),
  invitationId: int("invitationId").notNull(),
  inviterUserId: int("inviterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  joinerUserId: int("joinerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenCount: int("tokenCount").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "companyCoverageRewards_invitationId_fk", columns: [table.invitationId], foreignColumns: [companyCoverageInvitations.id] }).onDelete("cascade"),uniqueIndex("coverage_reward_invitation_unique").on(table.invitationId), uniqueIndex("coverage_reward_joiner_unique").on(table.joinerUserId), index("coverage_reward_inviter_idx").on(table.inviterUserId)]);

export const personalReferralInvites = mysqlTable("personalReferralInvites", {
  id: int("id").autoincrement().primaryKey(),
  inviteCode: varchar("inviteCode", { length: 64 }).notNull(),
  inviterUserId: int("inviterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("personal_referral_invite_code_unique").on(table.inviteCode), uniqueIndex("personal_referral_inviter_unique").on(table.inviterUserId)]);

export const personalReferralRewards = mysqlTable("personalReferralRewards", {
  id: int("id").autoincrement().primaryKey(),
  invitationId: int("invitationId").notNull(),
  inviterUserId: int("inviterUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  joinerUserId: int("joinerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  joinerEmailHash: varchar("joinerEmailHash", { length: 64 }).notNull(),
  tokenCount: int("tokenCount").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "personalReferralRewards_invitationId_fk", columns: [table.invitationId], foreignColumns: [personalReferralInvites.id] }).onDelete("cascade"),uniqueIndex("personal_referral_reward_invitation_joiner_unique").on(table.invitationId, table.joinerUserId), uniqueIndex("personal_referral_reward_joiner_unique").on(table.joinerUserId), uniqueIndex("personal_referral_reward_email_unique").on(table.joinerEmailHash), index("personal_referral_reward_inviter_idx").on(table.inviterUserId)]);

export const adminTokenAdjustments = mysqlTable("adminTokenAdjustments", {
  id: int("id").autoincrement().primaryKey(),
  recipientUserId: int("recipientUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  adminUserId: int("adminUserId").notNull().references(() => users.id, { onDelete: "restrict" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).notNull(),
  tokenCount: int("tokenCount").notNull(),
  caseReference: varchar("caseReference", { length: 120 }).notNull(),
  reason: varchar("reason", { length: 500 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("admin_token_adjustments_case_unique").on(table.recipientUserId, table.role, table.caseReference), index("admin_token_adjustments_recipient_idx").on(table.recipientUserId, table.createdAt), index("admin_token_adjustments_admin_idx").on(table.adminUserId, table.createdAt)]);

export const promoCreditGrants = mysqlTable("promoCreditGrants", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  tokenCount: int("tokenCount").notNull(),
  creditsRemaining: int("creditsRemaining").notNull(),
  status: mysqlEnum("status", ["active", "exhausted", "expired", "revoked"]).default("active").notNull(),
  source: varchar("source", { length: 40 }).default("first_paid_invoice").notNull(),
  providerRef: varchar("providerRef", { length: 255 }),
  grantedAt: timestamp("grantedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  revokedAt: timestamp("revokedAt"),
  revokedReason: varchar("revokedReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("promo_grant_user_role_unique").on(table.userId, table.role), index("promo_grant_user_status_idx").on(table.userId, table.role, table.status)]);

// Kit credit ledger (0089, shared/creditLedger.ts): the dated and one-time
// credit buckets. "carryover" holds what a plan cycle left unspent, bound to the
// subscription that granted it (expiresAt NULL = while subscribed, Land);
// "welcome" is the one-time 3 credits per person; "trial" (0091) the reverse
// trial's 5 credits, ending with the trial. grantKey is the idempotency claim:
// one carryover per subscription cycle, one welcome and one trial per person.
// Every change to creditsRemaining has a tokenTransactions row with creditGrantId.
export const planCreditGrants = mysqlTable("planCreditGrants", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  // Order pinned to shared/creditLedger.ts CREDIT_GRANT_SOURCES; 0091 added "trial".
  source: mysqlEnum("source", ["carryover", "welcome", "trial"]).notNull(),
  grantKey: varchar("grantKey", { length: 64 }).notNull(),
  planId: varchar("planId", { length: 32 }),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  cycleKey: varchar("cycleKey", { length: 16 }),
  tokenCount: int("tokenCount").notNull(),
  creditsRemaining: int("creditsRemaining").notNull(),
  status: mysqlEnum("status", ["active", "exhausted", "expired", "revoked"]).default("active").notNull(),
  grantedAt: timestamp("grantedAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt"),
  closedAt: timestamp("closedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("plan_credit_grants_grant_key_unique").on(table.grantKey), index("plan_credit_grants_user_status_idx").on(table.userId, table.role, table.status), index("plan_credit_grants_status_expiry_idx").on(table.status, table.expiresAt)]);

export const giftSubscriptionFulfillments = mysqlTable("giftSubscriptionFulfillments", {
  id: int("id").autoincrement().primaryKey(),
  giftId: varchar("giftId", { length: 150 }).notNull(),
  provider: varchar("provider", { length: 32 }).default("chargebee").notNull(),
  buyerUserId: int("buyerUserId").references(() => users.id, { onDelete: "cascade" }),
  receiverEmail: varchar("receiverEmail", { length: 70 }),
  recipientUserId: int("recipientUserId").references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  plan: mysqlEnum("plan", ["pro", "max"]),
  currency: varchar("currency", { length: 3 }),
  amount: int("amount"),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  providerStatus: varchar("providerStatus", { length: 20 }),
  fulfillmentStatus: mysqlEnum("fulfillmentStatus", ["pending", "credited", "conflict", "expired", "cancelled"]).default("pending").notNull(),
  failureReason: varchar("failureReason", { length: 255 }),
  creditedAt: timestamp("creditedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("gift_fulfillment_gift_unique").on(table.giftId), index("gift_fulfillment_receiver_idx").on(table.receiverEmail, table.fulfillmentStatus), index("gift_fulfillment_buyer_idx").on(table.buyerUserId, table.createdAt), index("gift_fulfillment_subscription_idx").on(table.subscriptionId)]);

export const paymentFulfillments = mysqlTable("paymentFulfillments", {  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerEventId: varchar("providerEventId", { length: 255 }).notNull(),
  providerInvoiceId: varchar("providerInvoiceId", { length: 255 }),
  providerHostedPageId: varchar("providerHostedPageId", { length: 255 }),
  checkoutIntentId: varchar("checkoutIntentId", { length: 96 }),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).notNull(),
  tokenCount: int("tokenCount").notNull(),
  amount: int("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  // MONEY-check-billing-site-stamp (D-1307): the Chargebee site that created the checkout page; null on rows that predate it.
  billingSite: mysqlEnum("billingSite", ["test", "live"]),
  status: mysqlEnum("status", ["pending", "credited", "requires_review", "rejected", "refunded"]).default("pending").notNull(),
  reconciliationReason: varchar("reconciliationReason", { length: 120 }),
  lastCheckedAt: timestamp("lastCheckedAt"),
  creditedAt: timestamp("creditedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("payment_fulfillments_provider_event_unique").on(table.provider, table.providerEventId), uniqueIndex("payment_fulfillments_hosted_page_unique").on(table.provider, table.providerHostedPageId), index("payment_fulfillments_user_idx").on(table.userId), index("payment_fulfillments_user_status_idx").on(table.userId, table.role, table.status), index("payment_fulfillments_intent_idx").on(table.provider, table.checkoutIntentId)]);

export const employerPaymentFulfillments = mysqlTable("employerPaymentFulfillments", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerOrderId: varchar("providerOrderId", { length: 255 }),
  checkoutKey: varchar("checkoutKey", { length: 64 }).notNull(),
  fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
  providerReceipt: varchar("providerReceipt", { length: 40 }).notNull(),
  providerPaymentId: varchar("providerPaymentId", { length: 255 }),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  pack: mysqlEnum("pack", ["starter", "growth", "scale"]).notNull(),
  amount: int("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  status: mysqlEnum("status", ["creating", "provider_create_in_progress", "pending", "processing", "credited", "requires_review", "expired", "canceled"]).default("creating").notNull(),
  attemptCount: int("attemptCount").default(0).notNull(),
  createLeaseOwner: varchar("createLeaseOwner", { length: 64 }),
  createLeaseExpiresAt: timestamp("createLeaseExpiresAt"),
  lastError: varchar("lastError", { length: 500 }),
  creditedAt: timestamp("creditedAt"),
  refundedAmount: int("refundedAmount").default(0).notNull(),
  refundedCredits: int("refundedCredits").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("employer_payment_checkout_key_unique").on(table.userId, table.checkoutKey), uniqueIndex("employer_payment_provider_receipt_unique").on(table.provider, table.providerReceipt), uniqueIndex("employer_payment_provider_order_unique").on(table.provider, table.providerOrderId), uniqueIndex("employer_payment_provider_payment_unique").on(table.provider, table.providerPaymentId), index("employer_payment_user_status_idx").on(table.userId, table.status)]);

export const employerPaymentRefunds = mysqlTable("employerPaymentRefunds", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerRefundId: varchar("providerRefundId", { length: 255 }).notNull(),
  providerPaymentId: varchar("providerPaymentId", { length: 255 }).notNull(),
  providerOrderId: varchar("providerOrderId", { length: 255 }),
  fulfillmentId: int("fulfillmentId"),
  amount: int("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  creditsReversed: int("creditsReversed").default(0).notNull(),
  status: mysqlEnum("status", ["applied", "requires_review"]).notNull(),
  reason: varchar("reason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [ foreignKey({ name: "employerPaymentRefunds_fulfillmentId_fk", columns: [table.fulfillmentId], foreignColumns: [employerPaymentFulfillments.id] }).onDelete("set null"),uniqueIndex("employer_payment_refund_event_unique").on(table.provider, table.providerRefundId), index("employer_payment_refund_payment_idx").on(table.provider, table.providerPaymentId)]);

export const subscriptionCheckoutIntents = mysqlTable("subscriptionCheckoutIntents", {
  id: int("id").autoincrement().primaryKey(),
  hostedPageId: varchar("hostedPageId", { length: 80 }).notNull(),
  checkoutIntentId: varchar("checkoutIntentId", { length: 96 }).notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).notNull(),
  // Stored ids retain 0090/0091 ordering; 0123 appends dormant D-367 banded ids.
  plan: mysqlEnum("plan", ["pro", "max", "start", "momentum", "land_100", "land_200", "land_500", "keep_warm", "land_focus", "land_sprint", "land_concierge", "early_to_mid", "mid_to_senior", "senior_to_executive"]).notNull(),
  itemPriceId: varchar("itemPriceId", { length: 100 }).notNull(),
  amount: int("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  status: mysqlEnum("status", ["pending", "activated", "cancelled"]).default("pending").notNull(),
  // 0090: yearly terms, plan changes of an existing subscription, and the provider's
  // recorded payment failure (shared/billingAccount.ts PAYMENT_FAILURE_REASONS).
  billingPeriod: mysqlEnum("billingPeriod", ["monthly", "yearly", "30d", "90d"]).default("monthly").notNull(),
  kind: mysqlEnum("kind", ["new", "change"]).default("new").notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  failureReason: varchar("failureReason", { length: 32 }),
  failureCode: varchar("failureCode", { length: 64 }),
  failedAt: timestamp("failedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  // RECOVERY-site-from-intent (28 Dec 2026): the billing site that issued this hosted page, recorded when the
  // checkout is created. Recovery must ask THAT site, never the process's current pair: on 28 Dec a TEST hosted
  // page could not be recovered because the route resolved the live pair from BILLING_ENV. Rows that predate the
  // column are all live (the demo path writes bandedCheckoutIntents, which has carried `site` since it existed).
  site: mysqlEnum("site", ["test", "live"]).default("live").notNull(),
}, table => [uniqueIndex("subscription_checkout_hosted_page_unique").on(table.hostedPageId), uniqueIndex("subscription_checkout_intent_unique").on(table.checkoutIntentId), index("subscription_checkout_user_idx").on(table.userId), index("subscription_checkout_subscription_idx").on(table.subscriptionId)]);

// Subscription management (0090). The Chargebee customer that holds a member's
// payment methods, per billing site (test and live ids never cross). Bound only
// from an owned subscription or checkout; one customer never maps to two people.
export const billingCustomers = mysqlTable("billingCustomers", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  provider: varchar("provider", { length: 32 }).default("chargebee").notNull(),
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  providerCustomerId: varchar("providerCustomerId", { length: 80 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("billing_customers_provider_customer_unique").on(table.provider, table.site, table.providerCustomerId), uniqueIndex("billing_customers_owner_unique").on(table.userId, table.role, table.provider, table.site)]);

// Receipts (0090): every provider invoice of a member's subscription or credit
// pack, upserted from webhook snapshots in invoice resource_version order.
export const billingInvoices = mysqlTable("billingInvoices", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).default("chargebee").notNull(),
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  providerInvoiceId: varchar("providerInvoiceId", { length: 80 }).notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  kind: mysqlEnum("kind", ["subscription", "credit_pack"]).notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  planId: varchar("planId", { length: 32 }),
  billingPeriod: mysqlEnum("billingPeriod", ["monthly", "yearly", "30d", "90d"]),
  tokenCount: int("tokenCount"),
  amount: int("amount").notNull(),
  amountRefunded: int("amountRefunded").default(0).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  status: mysqlEnum("status", ["paid", "refunded", "partially_refunded", "payment_due", "not_paid", "voided"]).notNull(),
  paidAt: timestamp("paidAt"),
  resourceVersion: bigint("resourceVersion", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("billing_invoices_provider_invoice_unique").on(table.provider, table.site, table.providerInvoiceId), index("billing_invoices_owner_paid_idx").on(table.userId, table.role, table.paidAt)]);

// Why members leave (0090): one row per confirmed cancel or pause from the kit flow.
export const subscriptionCancellationFeedback = mysqlTable("subscriptionCancellationFeedback", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: mysqlEnum("role", ["job_seeker", "referrer"]).default("job_seeker").notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }).notNull(),
  reason: mysqlEnum("reason", ["got_job", "too_expensive", "not_using", "missing_feature", "other"]).notNull(),
  outcome: mysqlEnum("outcome", ["cancelled", "paused"]).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("subscription_cancellation_feedback_user_idx").on(table.userId, table.createdAt)]);

export const subscriptionEvents = mysqlTable("subscriptionEvents", {
  id: int("id").autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerEventId: varchar("providerEventId", { length: 80 }).notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  resourceVersion: bigint("resourceVersion", { mode: "number" }),
  eventType: varchar("eventType", { length: 80 }).notNull(),
  // PAY-receipt-outcome (owner, 22 Dec 2026): what actually happened to the event - applied, parked or dropped.
  // A receipt with no outcome is what made the 21 Dec cancellation invisible for ten hours: the row existed, so a
  // redelivery was treated as work already done. NULL only on rows written before this column existed.
  outcome: varchar("outcome", { length: 16 }),
  // CHECKOUT-anchored-identity (28 Dec 2026): the hosted page this event was applied for. Two paths describe the
  // same checkout with different event ids - the webhook with the provider's ev_ id, recovery with
  // `hosted_page:<id>` - so the provider-event unique index alone let both credit. The page is the one identity both
  // paths agree on, so it carries its own unique index. NULL where no page is known (older rows, paid evidence).
  providerHostedPageId: varchar("providerHostedPageId", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("subscription_events_provider_event_unique").on(table.provider, table.providerEventId), uniqueIndex("subscription_events_hosted_page_unique").on(table.provider, table.providerHostedPageId), index("subscription_events_subscription_idx").on(table.subscriptionId)]);

export const referralAttachments = mysqlTable("referralAttachments", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").references(() => referralRequests.id, { onDelete: "cascade" }),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  fileKey: varchar("fileKey", { length: 1024 }).notNull(),
  mimeType: varchar("mimeType", { length: 120 }).notNull(),
  fileSize: int("fileSize").notNull(),
  uploadSessionId: varchar("uploadSessionId", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [new ForeignKeyBuilder(() => ({ name: "referralAttachments_uploadSessionId_fk", columns: [table.uploadSessionId], foreignColumns: [resumeUploadSessions.id] })).onDelete("set null"), index("referral_attachments_request_idx").on(table.referralRequestId), index("referral_attachments_owner_idx").on(table.ownerId), uniqueIndex("referral_attachments_upload_session_unique").on(table.uploadSessionId)]);

/**
 * The work a seeker pinned onto one ask (task 13). Columns are copied at send
 * time, not joined on read, so editing or deleting a showcase piece later never
 * rewrites what a referrer was already shown. How many pieces ride along is the
 * plan's existing `showcase.pins` entitlement, enforced in server/db.ts.
 */
export const askWorkItems = mysqlTable("askWorkItems", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  workItemId: int("workItemId").references(() => workItems.id, { onDelete: "set null" }),
  title: varchar("title", { length: 160 }).notNull(),
  kind: mysqlEnum("kind", ["case_study", "project", "article", "code", "other"]).default("other").notNull(),
  source: varchar("source", { length: 80 }),
  url: varchar("url", { length: 2048 }),
  position: int("position").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("ask_work_items_request_piece_unique").on(table.referralRequestId, table.workItemId), index("ask_work_items_request_idx").on(table.referralRequestId, table.position)]);

/** D-090 BYOR (0111): one private one-time link per waiting ask, which the seeker sends to an insider they already know. Only the token's SHA-256 is stored — never the token. `activeRequestKey` is `link:<requestId>` while the link is live and NULL otherwise, the house pattern for "at most one active row" (referralAvailabilitySlots). */
export const askInviteLinks = mysqlTable("askInviteLinks", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  createdByUserId: int("createdByUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  linkTokenHash: varchar("linkTokenHash", { length: 64 }).notNull(),
  status: mysqlEnum("status", ["active", "claimed", "delivered", "revoked", "expired"]).default("active").notNull(),
  claimedByUserId: int("claimedByUserId").references(() => users.id, { onDelete: "set null" }),
  claimedAt: timestamp("claimedAt"),
  reservationExpiresAt: timestamp("reservationExpiresAt"),
  activeRequestKey: varchar("activeRequestKey", { length: 64 }),
  expiresAt: timestamp("expiresAt").notNull(),
  closedAt: timestamp("closedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("ask_invites_token_hash_unique").on(table.linkTokenHash), uniqueIndex("ask_invites_active_request_unique").on(table.activeRequestKey), index("ask_invites_request_idx").on(table.referralRequestId), index("ask_invites_status_expiry_idx").on(table.status, table.expiresAt), index("ask_invites_creator_created_idx").on(table.createdByUserId, table.createdAt)]);

/** D-132 audit item 2 (0106): the job level and credit cost an ask was priced at, stored once at creation. Written only while ASK_LEVEL_COST is on; no row means the flat 1-credit price. */
export const askCosts = mysqlTable("askCosts", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  jobLevel: int("jobLevel").notNull(),
  creditCost: int("creditCost").notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("ask_costs_request_unique").on(table.referralRequestId)]);

export const resumeUploadSessions = mysqlTable("resumeUploadSessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientUploadId: varchar("clientUploadId", { length: 64 }),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  mimeType: varchar("mimeType", { length: 120 }).notNull(),
  expectedSize: int("expectedSize").notNull(),
  receivedSize: int("receivedSize").default(0).notNull(),
  nextChunkIndex: int("nextChunkIndex").default(0).notNull(),
  status: mysqlEnum("status", ["active", "finalizing", "completed", "failed"]).default("active").notNull(),
  finalizationOwner: varchar("finalizationOwner", { length: 64 }),
  finalizationLeaseUntil: timestamp("finalizationLeaseUntil"),
  permanentStorageKey: varchar("permanentStorageKey", { length: 1024 }),
  attachmentId: int("attachmentId").references((): AnyMySqlColumn => referralAttachments.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("resume_upload_sessions_owner_status_idx").on(table.ownerId, table.status, table.createdAt), uniqueIndex("resume_upload_sessions_owner_client_unique").on(table.ownerId, table.clientUploadId)]);

export const resumeUploadChunks = mysqlTable("resumeUploadChunks", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: varchar("sessionId", { length: 64 }).notNull().references(() => resumeUploadSessions.id, { onDelete: "cascade" }),
  chunkIndex: int("chunkIndex").notNull(),
  storageKey: varchar("storageKey", { length: 1024 }).notNull(),
  byteSize: int("byteSize").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("resume_upload_chunks_session_index_unique").on(table.sessionId, table.chunkIndex), index("resume_upload_chunks_session_idx").on(table.sessionId, table.chunkIndex)]);

export const operationalActivityLogs = mysqlTable("operationalActivityLogs", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 100 }).notNull(),
  outcome: mysqlEnum("outcome", ["success", "failure", "denied"]).notNull(),
  resourceType: varchar("resourceType", { length: 80 }),
  resourceId: varchar("resourceId", { length: 120 }),
  companyDomain: varchar("companyDomain", { length: 255 }),
  // BOTH-ROLES-OFFERED-UNIQUE (1 Jan 2027): a nullable key column with a unique index, the same shape as
  // privacyRequests.activeKey (drizzle/0018) and dataExports.activeKey. Set on `both_roles_prompt.offered` only, to
  // the canonical person key, so a second offer for one person is a no-op at the database rather than a rule the write
  // path has to be trusted to keep. MySQL allows many NULLs in a unique index, so every other receipt is unaffected.
  activeKey: varchar("activeKey", { length: 80 }),
  metadata: text("metadata"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [uniqueIndex("operational_activity_active_key_unique").on(table.activeKey), index("operational_activity_created_idx").on(table.createdAt), index("operational_activity_actor_idx").on(table.actorUserId), index("operational_activity_action_idx").on(table.action)]);

export const privacyRequests = mysqlTable("privacyRequests", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: mysqlEnum("kind", ["erasure"]).notNull(),
  status: mysqlEnum("status", ["requested", "in_review", "completed", "declined"]).default("requested").notNull(),
  source: varchar("source", { length: 32 }).default("account_settings").notNull(),
  activeKey: varchar("activeKey", { length: 80 }),
  resolution: varchar("resolution", { length: 500 }),
  reviewedByUserId: int("reviewedByUserId").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("privacy_request_active_key_unique").on(table.activeKey), index("privacy_request_user_kind_status_idx").on(table.userId, table.kind, table.status), index("privacy_request_status_created_idx").on(table.status, table.createdAt), index("privacy_request_user_idx").on(table.userId, table.createdAt)]);

// PRIVACY-erasure-recovery (0142): one empty additive storage row per reviewed erasure request. The strict
// v2 receipt is validated on every read and before every write; these columns mirror the immutable migration.
const erasureAsciiVarchar = (name: string, length: number) => customType<{ data: string; driverData: string }>({
  dataType: () => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
})(name);
const erasureNoticeState = customType<{ data: ErasureRecoveryReceipt["notice"]["state"]; driverData: string }>({
  dataType: () => "ENUM('pending','sending','sent','uncertain','failed','not_needed') CHARACTER SET ascii COLLATE ascii_bin",
})("noticeState");
const erasureLegacyNotice = customType<{ data: ErasureRecoveryReceipt["legacyNotice"]; driverData: string }>({
  dataType: () => "ENUM('none','uncertain') CHARACTER SET ascii COLLATE ascii_bin",
})("legacyNotice");
const erasureRecipientState = customType<{ data: ErasureRecoveryReceipt["recipient"]["state"]; driverData: string }>({
  dataType: () => "ENUM('unresolved','unavailable','verified_absent','encrypted','purged') CHARACTER SET ascii COLLATE ascii_bin",
})("recipientState");
const erasureRecipientAlgorithm = customType<{ data: "A256GCM"; driverData: string }>({
  dataType: () => "ENUM('A256GCM') CHARACTER SET ascii COLLATE ascii_bin",
})("recipientAlgorithm");

export const privacyErasureRecovery = mysqlTable("privacyErasureRecovery", {
  requestId: int("requestId").primaryKey(),
  v: tinyint("v", { unsigned: true }).notNull(),
  subjectUserId: int("subjectUserId").notNull(),
  subjectPersonId: int("subjectPersonId"),
  accountIdsJson: json("accountIdsJson").$type<ErasureRecoveryReceipt["subject"]["accountIds"]>().notNull(),
  revision: bigint("revision", { mode: "number", unsigned: true }).notNull(),
  fence: bigint("fence", { mode: "number", unsigned: true }).notNull(),
  leaseToken: erasureAsciiVarchar("leaseToken", 37),
  leaseClaimedAt: datetime("leaseClaimedAt", { mode: "string", fsp: 3 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { mode: "string", fsp: 3 }),
  deletionStepsJson: json("deletionStepsJson").$type<ErasureRecoveryReceipt["deletion"]["steps"]>().notNull(),
  deletionConfirmedAt: datetime("deletionConfirmedAt", { mode: "string", fsp: 3 }),
  deletionReason: mysqlEnum("deletionReason", ["waiting_on_referrer", "unreleasable_hold", "storage_unconfirmed", "storage_unsupported", "provider_unavailable", "provider_failed", "step_error"]),
  noticeKey: erasureAsciiVarchar("noticeKey", 37).notNull(),
  messageDigest: erasureAsciiVarchar("messageDigest", 65).notNull(),
  legacyNotice: erasureLegacyNotice.notNull(),
  noticeState: erasureNoticeState.notNull(),
  noticeAttempts: tinyint("noticeAttempts", { unsigned: true }).notNull(),
  noticeProvider: mysqlEnum("noticeProvider", ["zeptomail", "resend"]),
  noticeAttemptedAt: datetime("noticeAttemptedAt", { mode: "string", fsp: 3 }),
  noticeRetryAt: datetime("noticeRetryAt", { mode: "string", fsp: 3 }),
  noticeAcceptedAt: datetime("noticeAcceptedAt", { mode: "string", fsp: 3 }),
  noticeEvidenceDigest: erasureAsciiVarchar("noticeEvidenceDigest", 65),
  recipientState: erasureRecipientState.notNull(),
  recipientCheckedAt: datetime("recipientCheckedAt", { mode: "string", fsp: 3 }),
  recipientCapturedAt: datetime("recipientCapturedAt", { mode: "string", fsp: 3 }),
  recipientExpiresAt: datetime("recipientExpiresAt", { mode: "string", fsp: 3 }),
  recipientPurgedAt: datetime("recipientPurgedAt", { mode: "string", fsp: 3 }),
  recipientAlgorithm: erasureRecipientAlgorithm,
  recipientKeyId: erasureAsciiVarchar("recipientKeyId", 65),
  recipientIv: erasureAsciiVarchar("recipientIv", 25),
  recipientTag: erasureAsciiVarchar("recipientTag", 33),
  recipientCiphertext: erasureAsciiVarchar("recipientCiphertext", 2561),
  createdAt: datetime("createdAt", { mode: "string", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "string", fsp: 3 }).notNull(),
  completedAt: datetime("completedAt", { mode: "string", fsp: 3 }),
}, table => [
  uniqueIndex("erasure_recovery_notice_unique").on(table.noticeKey),
  index("erasure_recovery_due_idx").on(table.noticeState, table.noticeRetryAt, table.requestId),
  index("erasure_recovery_lease_idx").on(table.leaseExpiresAt, table.requestId),
  index("erasure_recovery_purge_idx").on(table.recipientState, table.recipientExpiresAt, table.requestId),
  index("erasure_recovery_user_idx").on(table.subjectUserId),
  index("erasure_recovery_person_idx").on(table.subjectPersonId),
  foreignKey({ name: "erasure_recovery_request_fk", columns: [table.requestId], foreignColumns: [privacyRequests.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "erasure_recovery_user_fk", columns: [table.subjectUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "erasure_recovery_person_fk", columns: [table.subjectPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Profile = typeof profiles.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type CompanyOpportunity = typeof companyOpportunities.$inferSelect;
export type ReferralRequest = typeof referralRequests.$inferSelect;
export type OperationalActivityLog = typeof operationalActivityLogs.$inferSelect;
export type PrivacyRequest = typeof privacyRequests.$inferSelect;
export type EmployerAccount = typeof employerAccounts.$inferSelect;
export type ProfileUnlock = typeof profileUnlocks.$inferSelect;
export type PartnerModule = typeof partnerModules.$inferSelect;
export type PartnerModuleCategory = PartnerModule["category"];

const longblob = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "longblob";
  },
});

export const documentBlobs = mysqlTable("documentBlobs", {
  id: int("id").autoincrement().primaryKey(),
  fileKey: varchar("fileKey", { length: 512 }).notNull().unique(),
  data: longblob("data").notNull(),
  sizeBytes: int("sizeBytes").notNull().default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// OAuth for connected assistants (authorization code + PKCE S256, public clients).
export const oauthClients = mysqlTable("oauthClients", {
  id: int("id").autoincrement().primaryKey(),
  clientId: varchar("clientId", { length: 64 }).notNull().unique(),
  clientName: varchar("clientName", { length: 160 }).notNull(),
  redirectUris: text("redirectUris").notNull(), // JSON array
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const oauthAuthCodes = mysqlTable("oauthAuthCodes", {
  id: int("id").autoincrement().primaryKey(),
  codeHash: varchar("codeHash", { length: 64 }).notNull().unique(),
  clientId: varchar("clientId", { length: 64 }).notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: varchar("redirectUri", { length: 512 }).notNull(),
  codeChallenge: varchar("codeChallenge", { length: 64 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("oauth_auth_codes_user_idx").on(table.userId), index("oauth_auth_codes_expiry_idx").on(table.expiresAt)]);

/**
 * The kit landed journey (queue row 20 slices C/D): one row per ask that ended with
 * a hire, holding the seeker's thank-you, whether they let the referrer keep it on
 * their private wall, and the pay-it-forward answer. `deliveredAt` is the claim that
 * makes the note send-at-most-once, and `conversationMessageId` (plain int, like
 * `referralRequests.debitTransactionId`) records the thread message it produced.
 */
export const landedJourney = mysqlTable("landedJourney", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  seekerUserId: int("seekerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  referrerUserId: int("referrerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
  thankYouMessage: text("thankYouMessage"),
  shareOnWall: boolean("shareOnWall").default(false).notNull(),
  payForwardChoice: varchar("payForwardChoice", { length: 12 }),
  deliveredAt: timestamp("deliveredAt"),
  conversationMessageId: int("conversationMessageId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("landed_journey_request_unique").on(table.referralRequestId), index("landed_journey_referrer_wall_idx").on(table.referrerUserId, table.shareOnWall)]);
// Aggregate-only company access. Work-mailbox proof grants no employee/admin rights.
export const companyAggregateAccess = mysqlTable("companyAggregateAccess", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: varchar("domain", { length: 255 }).notNull(),
  verifiedAt: timestamp("verifiedAt").defaultNow().notNull(),
}, t => [uniqueIndex("company_aggregate_user_domain").on(t.userId, t.domain)]);
export const companyClaimChallenges = mysqlTable("companyClaimChallenges", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: varchar("domain", { length: 255 }).notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
}, t => [index("company_claim_user_created").on(t.userId, t.createdAt)]);
const billingReviewDigest = customType<{ data: string; driverData: string }>({ dataType() { return "varchar(64) CHARACTER SET ascii COLLATE ascii_bin"; } });

/** D-067 review notifications, no user cascade may erase unresolved evidence. */
export const billingReviewOutbox = mysqlTable("billingReviewOutbox", {
  id: int("id").autoincrement().primaryKey(),
  obligationKey: billingReviewDigest("obligationKey").notNull(),
  payload: text("payload"),
  conflictDigest: billingReviewDigest("conflictDigest").notNull(),
  envelope: text("envelope"),
  submissionState: varchar("submissionState", { length: 20 }).default("never_submitted").notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
  status: varchar("status", { length: 16 }).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  nextAttemptAt: timestamp("nextAttemptAt", { fsp: 3 }).notNull(),
  leaseOwner: varchar("leaseOwner", { length: 64 }),
  leaseUntil: timestamp("leaseUntil", { fsp: 3 }),
  firstAttemptAt: timestamp("firstAttemptAt", { fsp: 3 }),
  acceptedAt: timestamp("acceptedAt", { fsp: 3 }),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  // PAY-invoice-reconcile (owner, 24 Dec 2026): the reconciler writes "<reason>: <sentence>" here, so 80 cut every
  // verdict mid-word ("the provider a"). 255 holds the composed line whole; migration 0186 widens the column.
  lastError: varchar("lastError", { length: 255 }),
  // PAY-invoice-reconcile (owner, 22 Dec 2026): what closed a parked row, or why it is still parked. A row closed
  // without its evidence is the same silence in a different place, so the note names the record and the field.
  resolution: varchar("resolution", { length: 200 }),
  resolvedAt: timestamp("resolvedAt", { fsp: 3 }),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
}, table => [uniqueIndex("billing_review_obligation_unique").on(table.obligationKey), index("billing_review_due_idx").on(table.status, table.nextAttemptAt, table.id)]);

// D-115 plan family (main, Oct 21): one row per AI tool call so benefit caps
// can be set from real cost before pricing go-live. costUsdMicros is null
// until the model is priced in shared/aiCost.ts; tokens are always captured.
export const aiToolCallLogs = mysqlTable("aiToolCallLogs", {
  id: int("id").autoincrement().primaryKey(),
  tool: varchar("tool", { length: 64 }).notNull(),
  model: varchar("model", { length: 128 }).notNull(),
  tokensIn: int("tokensIn").notNull(),
  tokensOut: int("tokensOut").notNull(),
  costUsdMicros: bigint("costUsdMicros", { mode: "number" }),
  planFamilyId: varchar("planFamilyId", { length: 32 }),
  userId: int("userId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("ai_tool_call_log_tool_idx").on(table.tool, table.createdAt)]);

// Skippy step 5 (D-141): a seeker's own AI agents. Draft-only: scope lookups
// and ask drafts, never send, never buy. The key itself is never stored -
// only its sha256 hex and a short display prefix.
export const seekerAgentGrants = mysqlTable("seekerAgentGrants", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  keyPrefix: varchar("keyPrefix", { length: 16 }).notNull(),
  keyHash: varchar("keyHash", { length: 64 }).notNull(),
  canLookup: boolean("canLookup").default(true).notNull(),
  canDraft: boolean("canDraft").default(true).notNull(),
  // SKIPPY-6 (D-290 (1)): off by default. Only lets the agent *request* a send;
  // the seeker approves every one in their own session.
  canSend: boolean("canSend").default(false).notNull(),
  // SKIPPY-7 (D-201 (4), D-141): opt-in auto-send within the grant's limits.
  autoSend: boolean("autoSend").default(false).notNull(),
  maxCreditsPerAsk: int("maxCreditsPerAsk").notNull(),
  maxCreditsPerDay: int("maxCreditsPerDay").notNull(),
  maxCreditsPerWeek: int("maxCreditsPerWeek").notNull(),
  maxAsksPerDay: int("maxAsksPerDay").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  revokedAt: timestamp("revokedAt"),
  lastUsedAt: timestamp("lastUsedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  // AGENT-PAY-migration (0158, D-443/D-475): payment settings and the lifetime
  // paid-referral counter. All default off; the counter never resets on settings,
  // pause or revoke.
  paymentScopes: json("paymentScopes"),
  allowPaidBalanceSpend: boolean("allowPaidBalanceSpend").default(false).notNull(),
  maxReferralsPerGrant: int("maxReferralsPerGrant").default(0).notNull(),
  paidReferralsSpent: int("paidReferralsSpent").default(0).notNull(),
  allowedBands: json("allowedBands"),
  allowedPlanIds: json("allowedPlanIds"),
}, table => [uniqueIndex("seeker_agent_grants_key_hash_unique").on(table.keyHash), index("seeker_agent_grants_user_idx").on(table.userId)]);

// AGENT-PAY-migration (0158, D-443/D-475): one durable hosted-checkout proposal
// per user/grant/idempotency key, one per approval and one per provider intent.
const agentPayAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});

export const agentCheckoutProposals = mysqlTable("agentCheckoutProposals", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantId: int("grantId").notNull().references(() => seekerAgentGrants.id, { onDelete: "cascade" }),
  idempotencyKey: agentPayAsciiChar("idempotencyKey", { length: 36 }).notNull(),
  bodyHash: agentPayAsciiChar("bodyHash", { length: 64 }).notNull(),
  approvalId: int("approvalId").notNull().references(() => assistantApprovals.id, { onDelete: "cascade" }),
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  kind: mysqlEnum("kind", ["plan", "referral"]).notNull(),
  planId: mysqlEnum("planId", ["early_to_mid", "mid_to_senior", "senior_to_executive"]),
  billingRoute: mysqlEnum("billingRoute", ["IN", "INTL"]).notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  expectedTotal: int("expectedTotal", { unsigned: true }).notNull(),
  checkoutIntentId: varchar("checkoutIntentId", { length: 96 }).notNull(),
  hostedPageId: varchar("hostedPageId", { length: 128 }),
  checkoutUrl: varchar("checkoutUrl", { length: 2048 }),
  status: mysqlEnum("status", ["creating", "awaiting_human_checkout", "failed"]).default("creating").notNull(),
  failureReason: varchar("failureReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("agent_checkout_proposals_user_grant_key_unique").on(table.userId, table.grantId, table.idempotencyKey),
  uniqueIndex("agent_checkout_proposals_approval_unique").on(table.approvalId),
  uniqueIndex("agent_checkout_proposals_intent_unique").on(table.site, table.checkoutIntentId),
  index("agent_checkout_proposals_user_idx").on(table.userId, table.createdAt),
  index("agent_checkout_proposals_grant_idx").on(table.grantId),
  check("agent_checkout_proposals_total_ck", sql`${table.expectedTotal} > 0`),
  check("agent_checkout_proposals_page_ck", sql`(${table.hostedPageId} IS NULL) = (${table.checkoutUrl} IS NULL)`),
  check("agent_checkout_proposals_plan_ck", sql`${table.kind} <> 'plan' OR ${table.planId} IS NOT NULL`),
]);

// AGENT-PAY-migration (0158, D-443/D-475): one durable paid-referral spend
// admission per user/grant/idempotency key, retaining the exact accepted cost.
export const agentReferralSpends = mysqlTable("agentReferralSpends", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantId: int("grantId").notNull().references(() => seekerAgentGrants.id, { onDelete: "cascade" }),
  draftId: int("draftId").notNull(),
  idempotencyKey: agentPayAsciiChar("idempotencyKey", { length: 36 }).notNull(),
  bodyHash: agentPayAsciiChar("bodyHash", { length: 64 }).notNull(),
  acceptedCost: json("acceptedCost").notNull(),
  band: mysqlEnum("band", ["early", "mid", "senior", "executive"]).notNull(),
  units: tinyint("units", { unsigned: true }).notNull(),
  status: mysqlEnum("status", ["admitted", "executed", "failed"]).default("admitted").notNull(),
  approvalId: int("approvalId").references(() => assistantApprovals.id, { onDelete: "set null" }),
  requestId: int("requestId"),
  failureReason: varchar("failureReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("agent_referral_spends_user_grant_key_unique").on(table.userId, table.grantId, table.idempotencyKey),
  index("agent_referral_spends_grant_idx").on(table.grantId, table.createdAt),
  index("agent_referral_spends_user_idx").on(table.userId, table.createdAt),
  index("agent_referral_spends_approval_idx").on(table.approvalId),
  check("agent_referral_spends_units_ck", sql`${table.units} IN (0, 1)`),
  check("agent_referral_spends_json_ck", sql`JSON_TYPE(${table.acceptedCost}) = 'OBJECT'`),
]);

// Pause-all (D-141): one row per seeker; pausedAt set means every agent of
// theirs is refused until resumed.
export const seekerAgentControls = mysqlTable("seekerAgentControls", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  pausedAt: timestamp("pausedAt"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("seeker_agent_controls_user_unique").on(table.userId)]);

export const seekerAgentDrafts = mysqlTable("seekerAgentDrafts", {
  id: int("id").autoincrement().primaryKey(),
  grantId: int("grantId").notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  companySlug: varchar("companySlug", { length: 48 }).notNull(),
  targetRoleUrl: varchar("targetRoleUrl", { length: 2048 }).notNull(),
  note: varchar("note", { length: 2000 }).default("").notNull(),
  jobLevel: int("jobLevel").notNull(),
  creditCost: int("creditCost").notNull(),
  status: mysqlEnum("status", ["draft", "discarded"]).default("draft").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [index("seeker_agent_drafts_grant_idx").on(table.grantId, table.createdAt), index("seeker_agent_drafts_user_idx").on(table.userId, table.createdAt)]);

// Audit log (D-141): every agent call and every grant lifecycle action, with
// the agent's name snapshotted so the log still reads after a revoke. The key
// and its hash are never written here.
export const seekerAgentEvents = mysqlTable("seekerAgentEvents", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  grantId: int("grantId"),
  agentName: varchar("agentName", { length: 120 }).notNull(),
  action: varchar("action", { length: 48 }).notNull(),
  outcome: mysqlEnum("outcome", ["success", "denied", "failure"]).notNull(),
  detail: varchar("detail", { length: 600 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("seeker_agent_events_grant_idx").on(table.grantId, table.createdAt), index("seeker_agent_events_user_idx").on(table.userId, table.createdAt)]);

/**
 * SKIPPY-6 (D-142 label): how an ask was started. `agent` means a seeker's own
 * AI agent drafted it and the seeker approved the send, so the referrer sees
 * "Sent via the seeker's assistant". `skippy` is Skippy's own send, for
 * analytics only. One row per ask; an ask without a row is a normal page send.
 */
export const askOrigins = mysqlTable("askOrigins", {
  referralRequestId: int("referralRequestId").primaryKey().references(() => referralRequests.id, { onDelete: "cascade" }),
  channel: mysqlEnum("channel", ["skippy", "agent"]).notNull(),
  agentGrantId: int("agentGrantId").references(() => seekerAgentGrants.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("ask_origins_channel_idx").on(table.channel, table.createdAt)]);

/** D-148 (0107): the level a seeker picks for themselves (1-10). Display only (plans "Who you can ask"); never inferred. */
export const seekerLevels = mysqlTable("seekerLevels", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  level: int("level").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [uniqueIndex("seeker_levels_user_unique").on(table.userId)]);

/**
 * D-057-session-gate (D-245, 0116): one row per in-session work-email step-up
 * challenge, which may become one proof bound to the account, the session key
 * (stored as a SHA-256 digest), the exact work email (its HMAC fingerprint) and
 * the purpose. Written only by server/referrerStepUp.ts.
 */
export const referrerStepUps = mysqlTable("referrerStepUps", {
  id: int("id").autoincrement().primaryKey(),
  challengeIdHash: varchar("challengeIdHash", { length: 64 }).notNull(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionKeyHash: varchar("sessionKeyHash", { length: 64 }).notNull(),
  purpose: mysqlEnum("purpose", ["referrer_actions"]).notNull(),
  emailFingerprint: varchar("emailFingerprint", { length: 80 }).notNull(),
  workEmailDomain: varchar("workEmailDomain", { length: 255 }).notNull(),
  codeHash: varchar("codeHash", { length: 64 }).notNull(),
  codeExpiresAt: timestamp("codeExpiresAt").notNull(),
  attempts: int("attempts").default(0).notNull(),
  verifiedAt: timestamp("verifiedAt"),
  proofExpiresAt: timestamp("proofExpiresAt"),
  revokedAt: timestamp("revokedAt"),
  revokedReason: mysqlEnum("revokedReason", ["superseded", "logout"]),
  createdAt: timestamp("createdAt").notNull(),
}, table => [uniqueIndex("referrer_step_ups_challenge_unique").on(table.challengeIdHash), index("referrer_step_ups_proof_idx").on(table.userId, table.sessionKeyHash, table.purpose, table.verifiedAt)]);

// BANDED-schema (D-367): storage only. Included referrals belong to one paid
// cycle; purchased referrals never acquire that cycle's expiry. No reader yet.
export const bandedReferralBalances = mysqlTable("bandedReferralBalances", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  level: mysqlEnum("level", ["early", "mid", "senior", "executive"]).notNull(),
  includedRemaining: int("includedRemaining", { unsigned: true }).default(0).notNull(),
  includedCycleKey: varchar("includedCycleKey", { length: 128 }),
  includedExpiresAt: timestamp("includedExpiresAt"),
  purchasedRemaining: int("purchasedRemaining", { unsigned: true }).default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("banded_balances_user_level_unique").on(table.userId, table.level),
  check("banded_balances_included_cycle", sql`${table.includedRemaining} = 0 OR (${table.includedCycleKey} IS NOT NULL AND ${table.includedExpiresAt} IS NOT NULL)`),
]);

// Counts are separate for Chargebee TEST and LIVE. Checkout/grants must lock
// this row and update it in the same transaction as its membership row.
export const bandedFoundingCounters = mysqlTable("bandedFoundingCounters", {
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  planId: mysqlEnum("planId", ["early_to_mid", "mid_to_senior", "senior_to_executive"]).notNull(),
  issuedCount: int("issuedCount", { unsigned: true }).default(0).notNull(),
  reservedCount: int("reservedCount", { unsigned: true }).default(0).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  primaryKey({ columns: [table.site, table.planId] }),
  check("banded_founding_counter_cap", sql`${table.issuedCount} + ${table.reservedCount} <= CASE ${table.planId} WHEN 'early_to_mid' THEN 500 WHEN 'mid_to_senior' THEN 250 WHEN 'senior_to_executive' THEN 100 ELSE 0 END`),
]);

// Only a reservation can be released. An issued row is retained through lapse,
// cancellation and account deletion; it must never reopen a founding place.
export const bandedFoundingMemberships = mysqlTable("bandedFoundingMemberships", {
  id: int("id").autoincrement().primaryKey(),
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  planId: mysqlEnum("planId", ["early_to_mid", "mid_to_senior", "senior_to_executive"]).notNull(),
  userId: int("userId").references(() => users.id, { onDelete: "set null" }),
  checkoutIntentId: varchar("checkoutIntentId", { length: 96 }).notNull(),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  status: mysqlEnum("status", ["reserved", "issued", "released"]).default("reserved").notNull(),
  issuedSequence: int("issuedSequence", { unsigned: true }),
  expiresAt: timestamp("expiresAt").notNull(),
  issuedAt: timestamp("issuedAt"),
  releasedAt: timestamp("releasedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("banded_founding_checkout_unique").on(table.site, table.checkoutIntentId),
  uniqueIndex("banded_founding_subscription_unique").on(table.site, table.subscriptionId),
  uniqueIndex("banded_founding_sequence_unique").on(table.site, table.planId, table.issuedSequence),
  index("banded_founding_expiry_idx").on(table.status, table.expiresAt),
  foreignKey({ name: "banded_founding_counter_fk", columns: [table.site, table.planId], foreignColumns: [bandedFoundingCounters.site, bandedFoundingCounters.planId] }),
  check("banded_founding_sequence_cap", sql`${table.issuedSequence} IS NULL OR ${table.issuedSequence} BETWEEN 1 AND CASE ${table.planId} WHEN 'early_to_mid' THEN 500 WHEN 'mid_to_senior' THEN 250 WHEN 'senior_to_executive' THEN 100 ELSE 0 END`),
  check("banded_founding_state", sql`(${table.status} = 'reserved' AND ${table.issuedSequence} IS NULL AND ${table.issuedAt} IS NULL AND ${table.releasedAt} IS NULL) OR (${table.status} = 'issued' AND ${table.issuedSequence} IS NOT NULL AND ${table.issuedAt} IS NOT NULL AND ${table.releasedAt} IS NULL) OR (${table.status} = 'released' AND ${table.issuedSequence} IS NULL AND ${table.issuedAt} IS NULL AND ${table.releasedAt} IS NOT NULL)`),
]);

// 0124: BANDED-grants-intents-migration: durable checkout ownership before fulfillment.
export const bandedCheckoutIntents = mysqlTable("bandedCheckoutIntents", {
  id: int("id").autoincrement().primaryKey(),
  site: mysqlEnum("site", ["test", "live"]).notNull(),
  checkoutIntentId: varchar("checkoutIntentId", { length: 96 }).notNull(),
  userId: int("userId").references(() => users.id, { onDelete: "set null" }),
  kind: mysqlEnum("kind", ["plan", "referral"]).notNull(),
  planId: mysqlEnum("planId", ["early_to_mid", "mid_to_senior", "senior_to_executive"]),
  billingRoute: mysqlEnum("billingRoute", ["IN", "INTL"]).notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  expectedTotal: int("expectedTotal", { unsigned: true }).notNull(),
  fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
  cart: json("cart").notNull(),
  hostedPageId: varchar("hostedPageId", { length: 128 }),
  invoiceId: varchar("invoiceId", { length: 128 }),
  subscriptionId: varchar("subscriptionId", { length: 80 }),
  status: mysqlEnum("status", ["creating", "pending", "fulfilled", "requires_review", "cancelled"]).default("creating").notNull(),
  failureReason: varchar("failureReason", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  replayDeadline: timestamp("replayDeadline").notNull(),
  lastCheckedAt: timestamp("lastCheckedAt"),
  fulfilledAt: timestamp("fulfilledAt"),
}, table => [
  uniqueIndex("banded_intents_checkout_unique").on(table.site, table.checkoutIntentId),
  uniqueIndex("banded_intents_hosted_page_unique").on(table.site, table.hostedPageId),
  uniqueIndex("banded_intents_invoice_unique").on(table.site, table.invoiceId),
  index("banded_intents_reconcile_idx").on(table.status, table.lastCheckedAt, table.createdAt),
  index("banded_intents_recovery_idx").on(table.userId, table.site, table.createdAt),
  check("banded_intents_expected_total_positive", sql`${table.expectedTotal} > 0`),
]);

// OPEN-schema (0131, D-425): declarations only; explicit consent and UTC app times.
const openReferralAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const openReferralEventKey = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(190) CHARACTER SET ascii COLLATE ascii_bin",
});

export const openReferralConsents = mysqlTable("openReferralConsents", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  actorUserId: int("actorUserId").notNull(),
  idempotencyKey: openReferralAsciiChar("idempotencyKey", { length: 36 }).notNull(),
  bodyHash: openReferralAsciiChar("bodyHash", { length: 64 }).notNull(),
  policyVersion: varchar("policyVersion", { length: 32 }).notNull(),
  consent: boolean("consent").notNull(),
  source: mysqlEnum("source", ["after_request", "settings"]).notNull(),
  jobFunction: varchar("jobFunction", { length: 60 }),
  levelBand: mysqlEnum("levelBand", ["early", "mid", "senior", "executive"]),
  preferenceKind: mysqlEnum("preferenceKind", ["remote", "region"]),
  countryCode: char("countryCode", { length: 2 }),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  index("open_consent_person_id").on(table.canonicalPersonId, table.id),
  uniqueIndex("open_consent_replay").on(table.canonicalPersonId, table.idempotencyKey),
  foreignKey({ name: "open_consent_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "open_consent_actor_fk", columns: [table.actorUserId], foreignColumns: [users.id] }).onDelete("restrict"),
  check("open_consent_fields_ck", sql`(consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL)
    OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND
      ((preferenceKind = 'remote' AND countryCode IS NULL) OR (preferenceKind = 'region' AND countryCode IS NOT NULL)))`),
]);

export const openReferralTargets = mysqlTable("openReferralTargets", {
  consentId: int("consentId").notNull(),
  companyId: int("companyId").notNull(),
  catalogJobId: int("catalogJobId").notNull(),
}, table => [
  primaryKey({ columns: [table.consentId, table.companyId, table.catalogJobId] }),
  index("open_target_company").on(table.companyId, table.consentId),
  foreignKey({ name: "open_target_consent_fk", columns: [table.consentId], foreignColumns: [openReferralConsents.id] }).onDelete("restrict"),
  foreignKey({ name: "open_target_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict"),
  foreignKey({ name: "open_target_job_fk", columns: [table.catalogJobId], foreignColumns: [catalogJobs.id] }).onDelete("restrict"),
]);

export const openReferralWeekCounters = mysqlTable("openReferralWeekCounters", {
  referrerPersonId: int("referrerPersonId").notNull(),
  weekStart: date("weekStart", { mode: "string" }).notNull(),
  used: int("used").notNull().default(0),
}, table => [
  primaryKey({ columns: [table.referrerPersonId, table.weekStart] }),
  foreignKey({ name: "open_week_person_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  check("open_week_used_ck", sql`used >= 0 AND used <= 5`),
]);

export const openReferralCardGrants = mysqlTable("openReferralCardGrants", {
  tokenHash: openReferralAsciiChar("tokenHash", { length: 64 }).notNull().primaryKey(),
  referrerPersonId: int("referrerPersonId").notNull(),
  seekerPersonId: int("seekerPersonId").notNull(),
  consentId: int("consentId").notNull(),
  companyId: int("companyId").notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  index("open_card_expiry").on(table.expiresAt),
  foreignKey({ name: "open_card_referrer_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "open_card_seeker_fk", columns: [table.seekerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "open_card_consent_fk", columns: [table.consentId], foreignColumns: [openReferralConsents.id] }).onDelete("restrict"),
  foreignKey({ name: "open_card_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict"),
]);

export const openReferralInterests = mysqlTable("openReferralInterests", {
  id: int("id").autoincrement().primaryKey(),
  publicRef: openReferralAsciiChar("publicRef", { length: 36 }).notNull(),
  referrerPersonId: int("referrerPersonId").notNull(),
  seekerPersonId: int("seekerPersonId").notNull(),
  consentId: int("consentId").notNull(),
  companyId: int("companyId").notNull(),
  catalogJobId: int("catalogJobId").notNull(),
  cardTokenHash: openReferralAsciiChar("cardTokenHash", { length: 64 }).notNull(),
  idempotencyKey: openReferralAsciiChar("idempotencyKey", { length: 36 }).notNull(),
  state: mysqlEnum("state", ["open", "accepted", "closed"]).notNull().default("open"),
  openSlot: tinyint("openSlot").generatedAlwaysAs(sql`CASE WHEN state = 'open' THEN 1 ELSE NULL END`, { mode: "stored" }),
  referralRequestId: int("referralRequestId"),
  closedReason: mysqlEnum("closedReason", ["declined", "expired", "revoked", "role_closed", "access_lost"]),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  decidedAt: datetime("decidedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("open_interest_public_ref").on(table.publicRef),
  uniqueIndex("open_interest_replay").on(table.referrerPersonId, table.idempotencyKey),
  uniqueIndex("open_interest_pair").on(table.referrerPersonId, table.seekerPersonId, table.openSlot),
  uniqueIndex("open_interest_request").on(table.referralRequestId),
  index("open_interest_seeker").on(table.seekerPersonId, table.state, table.id),
  index("open_interest_expiry").on(table.state, table.expiresAt, table.id),
  foreignKey({ name: "open_interest_referrer_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "open_interest_seeker_fk", columns: [table.seekerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "open_interest_consent_fk", columns: [table.consentId], foreignColumns: [openReferralConsents.id] }).onDelete("restrict"),
  foreignKey({ name: "open_interest_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict"),
  foreignKey({ name: "open_interest_job_fk", columns: [table.catalogJobId], foreignColumns: [catalogJobs.id] }).onDelete("restrict"),
  foreignKey({ name: "open_interest_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("restrict"),
  check("open_interest_self_ck", sql`referrerPersonId <> seekerPersonId`),
  check("open_interest_window_ck", sql`expiresAt = DATE_ADD(createdAt, INTERVAL 14 DAY)`),
  check("open_interest_state_ck", sql`(state = 'open' AND referralRequestId IS NULL AND decidedAt IS NULL AND closedReason IS NULL)
    OR (state = 'accepted' AND referralRequestId IS NOT NULL AND decidedAt IS NOT NULL AND closedReason IS NULL)
    OR (state = 'closed' AND referralRequestId IS NULL AND decidedAt IS NOT NULL AND closedReason IS NOT NULL)`),
]);

export const openReferralOutbox = mysqlTable("openReferralOutbox", {
  id: int("id").autoincrement().primaryKey(),
  eventKey: openReferralEventKey("eventKey").notNull(),
  eventName: mysqlEnum("eventName", ["consent_granted", "consent_revoked", "cards_viewed", "interest_created", "interest_accepted", "interest_closed", "request_created"]).notNull(),
  consentId: int("consentId").notNull(),
  interestId: int("interestId"),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
  deliveredAt: datetime("deliveredAt", { fsp: 3 }),
}, table => [
  uniqueIndex("open_outbox_event").on(table.eventKey),
  index("open_outbox_pending").on(table.deliveredAt, table.id),
  foreignKey({ name: "open_outbox_consent_fk", columns: [table.consentId], foreignColumns: [openReferralConsents.id] }).onDelete("restrict"),
  foreignKey({ name: "open_outbox_interest_fk", columns: [table.interestId], foreignColumns: [openReferralInterests.id] }).onDelete("restrict"),
]);

export type OpenReferralConsent = typeof openReferralConsents.$inferSelect;
export type InsertOpenReferralConsent = typeof openReferralConsents.$inferInsert;
export type OpenReferralTarget = typeof openReferralTargets.$inferSelect;
export type InsertOpenReferralTarget = typeof openReferralTargets.$inferInsert;
export type OpenReferralWeekCounter = typeof openReferralWeekCounters.$inferSelect;
export type InsertOpenReferralWeekCounter = typeof openReferralWeekCounters.$inferInsert;
export type OpenReferralCardGrant = typeof openReferralCardGrants.$inferSelect;
export type InsertOpenReferralCardGrant = typeof openReferralCardGrants.$inferInsert;
export type OpenReferralInterest = typeof openReferralInterests.$inferSelect;
export type InsertOpenReferralInterest = typeof openReferralInterests.$inferInsert;
export type OpenReferralOutbox = typeof openReferralOutbox.$inferSelect;
export type InsertOpenReferralOutbox = typeof openReferralOutbox.$inferInsert;

// GROUP-schema (0128): retained paid evidence, never authority to access another
// candidate. Services must still enforce canonical-person/group/order ownership.
const groupPlanAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});

export const groupPlanGroups = mysqlTable("groupPlanGroups", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  buyerCanonicalPersonId: int("buyerCanonicalPersonId").notNull(),
  buyerUserId: int("buyerUserId").notNull(),
  site: varchar("site", { length: 50 }).notNull(),
  environment: mysqlEnum("environment", ["test", "live"]).notNull(),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_groups_buyer_site_unique").on(table.buyerCanonicalPersonId, table.site, table.environment),
  index("group_plan_groups_buyer_idx").on(table.buyerCanonicalPersonId, table.createdAt),
  foreignKey({ name: "group_plan_groups_buyer_person_fk", columns: [table.buyerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_groups_buyer_user_fk", columns: [table.buyerUserId], foreignColumns: [users.id] }).onDelete("restrict"),
  check("group_plan_groups_time_ck", sql`updatedAt >= createdAt`),
]);

export const groupPlanOrders = mysqlTable("groupPlanOrders", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  groupId: groupPlanAsciiChar("groupId", { length: 36 }).notNull(),
  buyerCanonicalPersonId: int("buyerCanonicalPersonId").notNull(),
  kind: mysqlEnum("kind", ["initial", "addition"]).notNull(),
  state: mysqlEnum("state", ["draft", "quoted", "creating_checkout", "pending_payment", "partially_paid", "paid", "activating", "complete", "requires_review", "cancelled"]).notNull(),
  site: varchar("site", { length: 50 }).notNull(),
  environment: mysqlEnum("environment", ["test", "live"]).notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  billingRoute: mysqlEnum("billingRoute", ["chargebee_hosted"]).notNull(),
  policyVersion: varchar("policyVersion", { length: 128 }).notNull(),
  catalogVersion: varchar("catalogVersion", { length: 128 }).notNull(),
  quoteFingerprint: groupPlanAsciiChar("quoteFingerprint", { length: 64 }),
  idempotencyKey: groupPlanAsciiChar("idempotencyKey", { length: 64 }).notNull(),
  recipientCount: int("recipientCount", { unsigned: true }).notNull(),
  subtotal: bigint("subtotal", { mode: "bigint", unsigned: true }).notNull(),
  discount: bigint("discount", { mode: "bigint", unsigned: true }).notNull(),
  total: bigint("total", { mode: "bigint", unsigned: true }).notNull(),
  normalizedRecipients: json("normalizedRecipients").$type<GroupPlanOrder["recipients"]>().notNull(),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_orders_idempotency_unique").on(table.buyerCanonicalPersonId, table.site, table.environment, table.idempotencyKey),
  index("group_plan_orders_group_state_idx").on(table.groupId, table.state, table.createdAt),
  index("group_plan_orders_recovery_idx").on(table.state, table.updatedAt),
  foreignKey({ name: "group_plan_orders_group_fk", columns: [table.groupId], foreignColumns: [groupPlanGroups.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_orders_buyer_fk", columns: [table.buyerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  check("group_plan_orders_count_ck", sql`recipientCount BETWEEN 1 AND 500`),
  check("group_plan_orders_discount_ck", sql`discount <= subtotal`),
  check("group_plan_orders_total_ck", sql`total = subtotal - discount`),
  check("group_plan_orders_fingerprint_ck", sql`quoteFingerprint IS NULL OR CHAR_LENGTH(quoteFingerprint) = 64`),
  check("group_plan_orders_kind_group_ck", sql`kind = 'initial' OR groupId IS NOT NULL`),
  check("group_plan_orders_time_ck", sql`updatedAt >= createdAt`),
]);

export const groupPlanPaymentComponents = mysqlTable("groupPlanPaymentComponents", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  orderId: groupPlanAsciiChar("orderId", { length: 36 }).notNull(),
  site: varchar("site", { length: 50 }).notNull(),
  environment: mysqlEnum("environment", ["test", "live"]).notNull(),
  purpose: mysqlEnum("purpose", ["plan", "referrals"]).notNull(),
  kind: mysqlEnum("kind", ["recurring", "one_time"]).notNull(),
  itemPriceId: varchar("itemPriceId", { length: 128 }).notNull(),
  quantity: bigint("quantity", { mode: "bigint", unsigned: true }).notNull(),
  amount: bigint("amount", { mode: "bigint", unsigned: true }).notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  state: mysqlEnum("state", ["pending", "creating_checkout", "pending_payment", "paid", "requires_review", "cancelled", "refunded"]).notNull(),
  idempotencyKey: groupPlanAsciiChar("idempotencyKey", { length: 64 }).notNull(),
  providerCustomerId: varchar("providerCustomerId", { length: 255 }),
  providerPageId: varchar("providerPageId", { length: 255 }),
  providerInvoiceId: varchar("providerInvoiceId", { length: 255 }),
  providerSubscriptionId: varchar("providerSubscriptionId", { length: 255 }),
  termStart: timestamp("termStart", { fsp: 3 }),
  termEnd: timestamp("termEnd", { fsp: 3 }),
  paidAt: timestamp("paidAt", { fsp: 3 }),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_components_order_key_unique").on(table.orderId, table.idempotencyKey),
  uniqueIndex("group_plan_components_page_unique").on(table.site, table.environment, table.providerPageId),
  uniqueIndex("group_plan_components_invoice_unique").on(table.site, table.environment, table.providerInvoiceId),
  index("group_plan_components_recovery_idx").on(table.state, table.updatedAt),
  foreignKey({ name: "group_plan_components_order_fk", columns: [table.orderId], foreignColumns: [groupPlanOrders.id] }).onDelete("restrict"),
  check("group_plan_components_amount_ck", sql`quantity > 0 AND amount > 0`),
  check("group_plan_components_term_ck", sql`termEnd IS NULL OR termStart IS NOT NULL AND termEnd > termStart`),
  check("group_plan_components_time_ck", sql`updatedAt >= createdAt`),
]);

export const groupPlanAllocations = mysqlTable("groupPlanAllocations", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  groupId: groupPlanAsciiChar("groupId", { length: 36 }).notNull(),
  orderId: groupPlanAsciiChar("orderId", { length: 36 }).notNull(),
  recipientIndex: int("recipientIndex", { unsigned: true }).notNull(),
  normalizedEmail: varchar("normalizedEmail", { length: 320 }).notNull(),
  buyerCanonicalPersonId: int("buyerCanonicalPersonId").notNull(),
  candidateCanonicalPersonId: int("candidateCanonicalPersonId"),
  verifiedAliasId: int("verifiedAliasId"),
  plan: varchar("plan", { length: 32 }).notNull(),
  extras: json("extras").$type<GroupPlanAllocation["extras"]>().notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  subtotal: bigint("subtotal", { mode: "bigint", unsigned: true }).notNull(),
  discount: bigint("discount", { mode: "bigint", unsigned: true }).notNull(),
  total: bigint("total", { mode: "bigint", unsigned: true }).notNull(),
  state: mysqlEnum("state", ["awaiting_payment", "paid", "claimed", "activating", "active", "requires_review", "refunded", "cancelled"]).notNull(),
  paymentComponentId: groupPlanAsciiChar("paymentComponentId", { length: 36 }),
  paidAt: timestamp("paidAt", { fsp: 3 }),
  claimedAt: timestamp("claimedAt", { fsp: 3 }),
  activatedAt: timestamp("activatedAt", { fsp: 3 }),
  refundedAt: timestamp("refundedAt", { fsp: 3 }),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_allocations_order_recipient_unique").on(table.orderId, table.recipientIndex),
  index("group_plan_allocations_group_state_idx").on(table.groupId, table.state, table.createdAt),
  index("group_plan_allocations_candidate_idx").on(table.candidateCanonicalPersonId, table.state),
  foreignKey({ name: "group_plan_allocations_group_fk", columns: [table.groupId], foreignColumns: [groupPlanGroups.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_allocations_order_fk", columns: [table.orderId], foreignColumns: [groupPlanOrders.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_allocations_buyer_fk", columns: [table.buyerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_allocations_candidate_fk", columns: [table.candidateCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_allocations_alias_fk", columns: [table.verifiedAliasId], foreignColumns: [verifiedLoginAliases.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_allocations_component_fk", columns: [table.paymentComponentId], foreignColumns: [groupPlanPaymentComponents.id] }).onDelete("restrict"),
  check("group_plan_allocations_share_ck", sql`discount <= subtotal AND total = subtotal - discount`),
  check("group_plan_allocations_index_ck", sql`recipientIndex BETWEEN 0 AND 499`),
  check("group_plan_allocations_binding_ck", sql`(candidateCanonicalPersonId IS NULL AND verifiedAliasId IS NULL AND claimedAt IS NULL) OR (candidateCanonicalPersonId IS NOT NULL AND verifiedAliasId IS NOT NULL AND claimedAt IS NOT NULL)`),
  check("group_plan_allocations_claimed_ck", sql`state NOT IN ('claimed','activating','active') OR (candidateCanonicalPersonId IS NOT NULL AND verifiedAliasId IS NOT NULL AND claimedAt IS NOT NULL)`),
  check("group_plan_allocations_payment_ck", sql`state NOT IN ('paid','claimed','activating','active') OR (paymentComponentId IS NOT NULL AND paidAt IS NOT NULL)`),
  check("group_plan_allocations_active_ck", sql`state <> 'active' OR activatedAt IS NOT NULL`),
  check("group_plan_allocations_refund_ck", sql`state <> 'refunded' OR refundedAt IS NOT NULL`),
  check("group_plan_allocations_time_ck", sql`updatedAt >= createdAt`),
]);

export const groupPlanProviderEvents = mysqlTable("groupPlanProviderEvents", {
  id: bigint("id", { mode: "bigint", unsigned: true }).autoincrement().primaryKey(),
  site: varchar("site", { length: 50 }).notNull(),
  environment: mysqlEnum("environment", ["test", "live"]).notNull(),
  eventId: varchar("eventId", { length: 255 }).notNull(),
  refundId: varchar("refundId", { length: 255 }),
  componentId: groupPlanAsciiChar("componentId", { length: 36 }),
  outcome: mysqlEnum("outcome", ["paid", "partially_paid", "refunded", "cancelled", "requires_review"]).notNull(),
  amount: bigint("amount", { mode: "bigint", unsigned: true }).notNull(),
  currency: mysqlEnum("currency", ["INR", "USD"]).notNull(),
  providerInvoiceId: varchar("providerInvoiceId", { length: 255 }),
  providerTermKey: varchar("providerTermKey", { length: 255 }),
  processedAt: timestamp("processedAt", { fsp: 3 }),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_events_site_event_unique").on(table.site, table.environment, table.eventId),
  uniqueIndex("group_plan_events_site_refund_unique").on(table.site, table.environment, table.refundId),
  index("group_plan_events_component_idx").on(table.componentId, table.createdAt),
  foreignKey({ name: "group_plan_events_component_fk", columns: [table.componentId], foreignColumns: [groupPlanPaymentComponents.id] }).onDelete("restrict"),
  check("group_plan_events_amount_ck", sql`amount >= 0`),
]);

export const groupPlanGrantReceipts = mysqlTable("groupPlanGrantReceipts", {
  id: bigint("id", { mode: "bigint", unsigned: true }).autoincrement().primaryKey(),
  allocationId: groupPlanAsciiChar("allocationId", { length: 36 }).notNull(),
  componentId: groupPlanAsciiChar("componentId", { length: 36 }).notNull(),
  providerTermKey: varchar("providerTermKey", { length: 255 }).notNull(),
  level: varchar("level", { length: 32 }).notNull(),
  grantKind: mysqlEnum("grantKind", ["included", "purchased"]).notNull(),
  ledgerTransactionId: int("ledgerTransactionId"),
  grantedUnits: bigint("grantedUnits", { mode: "bigint", unsigned: true }).notNull(),
  remainingUnits: bigint("remainingUnits", { mode: "bigint", unsigned: true }).notNull(),
  revokedUnits: bigint("revokedUnits", { mode: "bigint", unsigned: true }).notNull().default(sql`0`),
  candidateProofAt: timestamp("candidateProofAt", { fsp: 3 }).notNull(),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_grants_allocation_term_level_kind_unique").on(table.allocationId, table.providerTermKey, table.level, table.grantKind),
  index("group_plan_grants_component_idx").on(table.componentId, table.createdAt),
  foreignKey({ name: "group_plan_grants_allocation_fk", columns: [table.allocationId], foreignColumns: [groupPlanAllocations.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_grants_component_fk", columns: [table.componentId], foreignColumns: [groupPlanPaymentComponents.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_grants_ledger_fk", columns: [table.ledgerTransactionId], foreignColumns: [tokenTransactions.id] }).onDelete("restrict"),
  check("group_plan_grants_units_ck", sql`remainingUnits + revokedUnits <= grantedUnits`),
]);

export const groupPlanEmailOutbox = mysqlTable("groupPlanEmailOutbox", {
  id: bigint("id", { mode: "bigint", unsigned: true }).autoincrement().primaryKey(),
  allocationId: groupPlanAsciiChar("allocationId", { length: 36 }).notNull(),
  purpose: mysqlEnum("purpose", ["activation"]).notNull(),
  destination: varchar("destination", { length: 320 }).notNull(),
  tokenHash: groupPlanAsciiChar("tokenHash", { length: 64 }),
  tokenExpiresAt: timestamp("tokenExpiresAt", { fsp: 3 }),
  attempts: int("attempts", { unsigned: true }).notNull().default(0),
  leaseUntil: timestamp("leaseUntil", { fsp: 3 }),
  nextAttemptAt: timestamp("nextAttemptAt", { fsp: 3 }).notNull(),
  providerState: mysqlEnum("providerState", ["pending", "accepted", "failed", "unknown", "review"]).notNull(),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  failureCode: varchar("failureCode", { length: 80 }),
  acknowledgedAt: timestamp("acknowledgedAt", { fsp: 3 }),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  updatedAt: timestamp("updatedAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("group_plan_email_allocation_purpose_unique").on(table.allocationId, table.purpose),
  index("group_plan_email_lease_idx").on(table.providerState, table.nextAttemptAt, table.leaseUntil),
  foreignKey({ name: "group_plan_email_allocation_fk", columns: [table.allocationId], foreignColumns: [groupPlanAllocations.id] }).onDelete("restrict"),
  check("group_plan_email_attempts_ck", sql`attempts <= 5`),
  check("group_plan_email_time_ck", sql`updatedAt >= createdAt`),
]);

export const groupPlanDelegations = mysqlTable("groupPlanDelegations", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  groupId: groupPlanAsciiChar("groupId", { length: 36 }).notNull(),
  allocationId: groupPlanAsciiChar("allocationId", { length: 36 }).notNull(),
  buyerCanonicalPersonId: int("buyerCanonicalPersonId").notNull(),
  candidateCanonicalPersonId: int("candidateCanonicalPersonId").notNull(),
  revision: int("revision", { unsigned: true }).notNull(),
  scope: mysqlEnum("scope", ["draft_and_propose"]).notNull(),
  consentVersion: varchar("consentVersion", { length: 128 }).notNull(),
  consentedAt: timestamp("consentedAt", { fsp: 3 }).notNull(),
  expiresAt: timestamp("expiresAt", { fsp: 3 }).notNull(),
  revokedAt: timestamp("revokedAt", { fsp: 3 }),
}, table => [
  uniqueIndex("group_plan_delegations_allocation_revision_unique").on(table.allocationId, table.revision),
  index("group_plan_delegations_candidate_idx").on(table.candidateCanonicalPersonId, table.expiresAt, table.revokedAt),
  foreignKey({ name: "group_plan_delegations_group_fk", columns: [table.groupId], foreignColumns: [groupPlanGroups.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_delegations_allocation_fk", columns: [table.allocationId], foreignColumns: [groupPlanAllocations.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_delegations_buyer_fk", columns: [table.buyerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_delegations_candidate_fk", columns: [table.candidateCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  check("group_plan_delegations_time_ck", sql`expiresAt > consentedAt AND (revokedAt IS NULL OR revokedAt >= consentedAt)`),
]);

export const groupPlanSendApprovals = mysqlTable("groupPlanSendApprovals", {
  id: groupPlanAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  groupId: groupPlanAsciiChar("groupId", { length: 36 }).notNull(),
  delegationId: groupPlanAsciiChar("delegationId", { length: 36 }).notNull(),
  delegationRevision: int("delegationRevision", { unsigned: true }).notNull(),
  buyerCanonicalPersonId: int("buyerCanonicalPersonId").notNull(),
  candidateCanonicalPersonId: int("candidateCanonicalPersonId").notNull(),
  jobUrl: varchar("jobUrl", { length: 2048 }).notNull(),
  companySlug: varchar("companySlug", { length: 160 }).notNull(),
  candidateMessage: text("candidateMessage").notNull(),
  documentIds: json("documentIds").$type<SendApproval["documentIds"]>().notNull(),
  acceptedCost: json("acceptedCost").$type<SendApproval["acceptedCost"]>().notNull(),
  quoteFingerprint: groupPlanAsciiChar("quoteFingerprint", { length: 64 }).notNull(),
  idempotencyKey: groupPlanAsciiChar("idempotencyKey", { length: 64 }).notNull(),
  state: mysqlEnum("state", ["proposed", "approved", "executing", "sent", "denied", "expired", "requires_review"]).notNull(),
  createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
  expiresAt: timestamp("expiresAt", { fsp: 3 }).notNull(),
  approvedAt: timestamp("approvedAt", { fsp: 3 }),
  requestId: int("requestId"),
}, table => [
  uniqueIndex("group_plan_send_approval_idempotency_unique").on(table.candidateCanonicalPersonId, table.idempotencyKey),
  index("group_plan_send_approval_delegation_idx").on(table.delegationId, table.delegationRevision, table.state),
  foreignKey({ name: "group_plan_send_approval_group_fk", columns: [table.groupId], foreignColumns: [groupPlanGroups.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_send_approval_delegation_fk", columns: [table.delegationId], foreignColumns: [groupPlanDelegations.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_send_approval_buyer_fk", columns: [table.buyerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_send_approval_candidate_fk", columns: [table.candidateCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict"),
  foreignKey({ name: "group_plan_send_approval_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("restrict"),
  check("group_plan_send_approval_time_ck", sql`expiresAt > createdAt AND (approvedAt IS NULL OR approvedAt >= createdAt)`),
  check("group_plan_send_approval_request_ck", sql`(state = 'sent') = (requestId IS NOT NULL)`),
]);

// FEEDBACK-migration (0140): private contracts only; no row consumers or activation.
const feedbackAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const feedbackAsciiVarchar = customType<{ data: string; driverData: string; config: { length: 24 | 64 | 256 | 512 | 2048 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const feedbackUtf8Varchar = customType<{ data: string; driverData: string; config: { length: 320 | 1000 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
});
const feedbackUtf8Text = customType<{ data: string; driverData: string }>({
  dataType: () => "text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
});
// Uppercase ENUM preserves the full custom SQL type in drizzle-kit's snapshot;
// its lowercase enum rewriter assumes the closing parenthesis is the final byte.
const feedbackTypeColumn = customType<{ data: FeedbackType; driverData: string }>({
  dataType: () => "ENUM('bug_report','feature_request','auth_and_billing','referral_or_company_issue','general_feedback') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
});
const feedbackStatusColumn = customType<{ data: FeedbackStatus; driverData: string }>({
  dataType: () => "ENUM('new','triaged','planned','resolved','archived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
});
const feedbackUploadStateColumn = customType<{ data: "pending" | "stored" | "consumed" | "delete_pending" | "deleted"; driverData: string }>({
  dataType: () => "ENUM('pending','stored','consumed','delete_pending','deleted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
});

export const userFeedback = mysqlTable("userFeedback", {
  id: int("id").autoincrement().primaryKey(),
  publicRef: feedbackAsciiVarchar("publicRef", { length: 24 }).notNull(),
  clientRequestId: feedbackAsciiChar("clientRequestId", { length: 36 }).notNull(),
  actorDigest: feedbackAsciiChar("actorDigest", { length: 64 }).notNull(),
  payloadHash: feedbackAsciiChar("payloadHash", { length: 64 }).notNull(),
  feedbackType: feedbackTypeColumn("feedbackType").notNull(),
  description: feedbackUtf8Text("description").notNull(),
  stepsToReproduce: feedbackUtf8Text("stepsToReproduce"),
  userId: int("userId"),
  canonicalPersonId: int("canonicalPersonId"),
  contactEmail: feedbackUtf8Varchar("contactEmail", { length: 320 }),
  contactEmailVerified: boolean("contactEmailVerified").default(false).notNull(),
  screenshotKey: feedbackAsciiVarchar("screenshotKey", { length: 512 }),
  screenshotMime: feedbackAsciiVarchar("screenshotMime", { length: 64 }),
  screenshotBytes: int("screenshotBytes"),
  diagnosticsJson: json("diagnosticsJson").$type<FeedbackDiagnostics>(),
  status: feedbackStatusColumn("status").default("new").notNull(),
  adminNote: feedbackUtf8Varchar("adminNote", { length: 1000 }),
  reviewedByUserId: int("reviewedByUserId"),
  reviewedAt: datetime("reviewedAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  // Drizzle's datetime builder lacks onUpdateNow; this literal emits MySQL's full default/update clause.
  updatedAt: datetime("updatedAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`).notNull(),
}, table => [
  uniqueIndex("feedback_public_ref_unique").on(table.publicRef),
  uniqueIndex("feedback_request_unique").on(table.clientRequestId),
  index("feedback_user_created_idx").on(table.userId, table.createdAt),
  index("feedback_person_created_idx").on(table.canonicalPersonId, table.createdAt),
  index("feedback_status_created_idx").on(table.status, table.createdAt),
  index("feedback_type_created_idx").on(table.feedbackType, table.createdAt),
  foreignKey({ name: "feedback_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("set null"),
  check("feedback_ref_ck", sql`REGEXP_LIKE(publicRef, '^FB-[1-9][0-9]{0,20}$', 'c')`),
  check("feedback_request_ck", sql`REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("feedback_digests_ck", sql`REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c') AND REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')`),
  check("feedback_text_ck", sql`CHAR_LENGTH(description) BETWEEN 1 AND 4000 AND (stepsToReproduce IS NULL OR CHAR_LENGTH(stepsToReproduce) <= 4000)
    AND (feedbackType = 'bug_report' OR stepsToReproduce IS NULL OR stepsToReproduce = '')`),
  // SET NULL FK columns cannot participate in MySQL CHECKs. Identity/consent binding is API-owned.
  check("feedback_contact_ck", sql`contactEmailVerified IN (0, 1) AND (contactEmailVerified = 0 OR contactEmail IS NOT NULL)`),
  check("feedback_screenshot_ck", sql`(screenshotKey IS NULL AND screenshotMime IS NULL AND screenshotBytes IS NULL)
    OR (screenshotKey IS NOT NULL AND screenshotMime IS NOT NULL AND screenshotBytes IS NOT NULL
      AND CHAR_LENGTH(screenshotKey) > 0 AND screenshotMime IN ('image/png', 'image/jpeg', 'image/webp') AND screenshotBytes BETWEEN 1 AND 5242880)`),
  check("feedback_diagnostics_ck", sql`diagnosticsJson IS NULL OR (JSON_TYPE(diagnosticsJson) = 'OBJECT' AND OCTET_LENGTH(CAST(diagnosticsJson AS CHAR CHARACTER SET utf8mb4)) <= 2048)`),
  check("feedback_time_ck", sql`updatedAt >= createdAt AND (reviewedAt IS NULL OR reviewedAt >= createdAt AND reviewedAt <= updatedAt)`),
]);

// Register before R2 writes. Retain through uncertain sends and deletion; never cascade with feedback.
export const feedbackScreenshotUploads = mysqlTable("feedbackScreenshotUploads", {
  uploadId: feedbackAsciiChar("uploadId", { length: 36 }).notNull().primaryKey(),
  clientRequestId: feedbackAsciiChar("clientRequestId", { length: 36 }).notNull(),
  actorDigest: feedbackAsciiChar("actorDigest", { length: 64 }).notNull(),
  userId: int("userId"),
  canonicalPersonId: int("canonicalPersonId"),
  intendedKey: feedbackAsciiVarchar("intendedKey", { length: 512 }).notNull(),
  actualKey: feedbackAsciiVarchar("actualKey", { length: 512 }),
  mimeType: feedbackAsciiVarchar("mimeType", { length: 64 }).notNull(),
  byteSize: int("byteSize").notNull(),
  state: feedbackUploadStateColumn("state").default("pending").notNull(),
  consumedFeedbackId: int("consumedFeedbackId"),
  consumedAt: datetime("consumedAt", { fsp: 3 }),
  storedAt: datetime("storedAt", { fsp: 3 }),
  deletePendingAt: datetime("deletePendingAt", { fsp: 3 }),
  deletedAt: datetime("deletedAt", { fsp: 3 }),
  expiresAt: datetime("expiresAt", { fsp: 3 }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`).notNull(),
}, table => [
  uniqueIndex("feedback_upload_intended_unique").on(table.intendedKey),
  uniqueIndex("feedback_upload_actual_unique").on(table.actualKey),
  index("feedback_upload_request_actor_idx").on(table.clientRequestId, table.actorDigest),
  index("feedback_upload_user_idx").on(table.userId, table.state),
  index("feedback_upload_person_idx").on(table.canonicalPersonId, table.state),
  index("feedback_upload_consumed_idx").on(table.consumedFeedbackId),
  index("feedback_upload_cleanup_idx").on(table.state, table.expiresAt),
  foreignKey({ name: "feedback_upload_consumed_fk", columns: [table.consumedFeedbackId], foreignColumns: [userFeedback.id] }).onDelete("set null"),
  check("feedback_upload_uuid_ck", sql`REGEXP_LIKE(uploadId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("feedback_upload_digest_ck", sql`REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c')`),
  check("feedback_upload_metadata_ck", sql`mimeType IN ('image/png', 'image/jpeg', 'image/webp') AND byteSize BETWEEN 1 AND 5242880`),
  // Keep the ASCII pattern's CASE/CONCAT encoding explicit on both DDL paths;
  // otherwise MySQL inserts context-dependent CONVERT nodes into CHECK metadata.
  check("feedback_upload_keys_ck", sql`REGEXP_LIKE(intendedKey, CONCAT(_ascii'^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/', uploadId, _ascii'[.]', CASE mimeType WHEN _ascii'image/png' THEN _ascii'png' WHEN _ascii'image/jpeg' THEN _ascii'jpg' WHEN _ascii'image/webp' THEN _ascii'webp' END, _ascii'$'), 'c')
    AND (actualKey IS NULL OR REGEXP_LIKE(actualKey, CONCAT(_ascii'^', SUBSTRING_INDEX(intendedKey, _ascii'.', 1), _ascii'_[0-9a-f]{8}[.]', SUBSTRING_INDEX(intendedKey, _ascii'.', -1), _ascii'$'), 'c'))`),
  check("feedback_upload_state_ck", sql`((state = 'pending' AND actualKey IS NULL AND storedAt IS NULL AND consumedAt IS NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'stored' AND actualKey IS NOT NULL AND storedAt IS NOT NULL AND consumedAt IS NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'consumed' AND actualKey IS NOT NULL AND storedAt IS NOT NULL AND consumedAt IS NOT NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'delete_pending' AND deletePendingAt IS NOT NULL AND deletedAt IS NULL)
    OR (state = 'deleted' AND deletePendingAt IS NOT NULL AND deletedAt IS NOT NULL))
    AND (actualKey IS NULL) = (storedAt IS NULL) AND (consumedAt IS NULL OR storedAt IS NOT NULL)`),
  check("feedback_upload_time_ck", sql`expiresAt > createdAt AND updatedAt >= createdAt
    AND (storedAt IS NULL OR storedAt >= createdAt AND storedAt <= updatedAt)
    AND (consumedAt IS NULL OR consumedAt >= storedAt AND consumedAt <= updatedAt)
    AND (deletePendingAt IS NULL OR deletePendingAt >= createdAt AND deletePendingAt <= updatedAt)
    AND (deletedAt IS NULL OR deletedAt >= deletePendingAt AND deletedAt <= updatedAt)`),
]);

// FEEDBACK-upload-settlement-migration (0152): one retained multipart receipt per upload.
// Parent-key equality and immutable admission/terminal transitions are lock-owned runtime rules.
const feedbackTerminalEvidenceColumn = customType<{ data: "completed" | "no_such_upload" | "never_admitted"; driverData: string }>({
  dataType: () => "ENUM('completed','no_such_upload','never_admitted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
});
export const feedbackScreenshotOperations = mysqlTable("feedbackScreenshotOperations", {
  uploadId: feedbackAsciiChar("uploadId", { length: 36 }).notNull().primaryKey(),
  objectKey: feedbackAsciiVarchar("objectKey", { length: 512 }).notNull(),
  payloadHash: feedbackAsciiChar("payloadHash", { length: 64 }).notNull(),
  providerUploadId: feedbackAsciiVarchar("providerUploadId", { length: 2048 }),
  partETag: feedbackAsciiVarchar("partETag", { length: 256 }),
  terminalEvidence: feedbackTerminalEvidenceColumn("terminalEvidence"),
  terminalAt: datetime("terminalAt", { fsp: 3 }),
  createdAt: datetime("createdAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`).notNull(),
}, table => [
  uniqueIndex("feedback_operation_object_key_unique").on(table.objectKey),
  foreignKey({ name: "feedback_operation_upload_fk", columns: [table.uploadId], foreignColumns: [feedbackScreenshotUploads.uploadId] }).onDelete("restrict"),
  check("feedback_operation_uuid_ck", sql`REGEXP_LIKE(uploadId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("feedback_operation_hash_ck", sql`REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')`),
  check("feedback_operation_key_ck", sql`REGEXP_LIKE(objectKey, CONCAT(_ascii'^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/', uploadId, _ascii'_[0-9a-f]{8}[.](png|jpg|webp)$'), 'c')
    AND REGEXP_LIKE(objectKey, _ascii'[^ -~]', 'c') = 0`),
  // A negative character class also rejects a trailing newline; preserve printable spaces/quotes.
  check("feedback_operation_opaque_ck", sql`(providerUploadId IS NULL OR (CHAR_LENGTH(providerUploadId) BETWEEN 1 AND 2048 AND REGEXP_LIKE(providerUploadId, _ascii'[^ -~]', 'c') = 0))
    AND (partETag IS NULL OR (CHAR_LENGTH(partETag) BETWEEN 1 AND 256 AND REGEXP_LIKE(partETag, _ascii'[^ -~]', 'c') = 0))
    AND (partETag IS NULL OR providerUploadId IS NOT NULL)`),
  check("feedback_operation_terminal_ck", sql`(terminalEvidence IS NULL) = (terminalAt IS NULL)
    AND (terminalEvidence IS NULL OR (terminalEvidence = 'completed' AND providerUploadId IS NOT NULL AND partETag IS NOT NULL)
      OR (terminalEvidence = 'no_such_upload' AND providerUploadId IS NOT NULL)
      OR (terminalEvidence = 'never_admitted' AND providerUploadId IS NULL AND partETag IS NULL))`),
  check("feedback_operation_time_ck", sql`updatedAt >= createdAt AND (terminalAt IS NULL OR terminalAt >= createdAt AND terminalAt <= updatedAt)`),
]);

// One immutable result per admin write, including older writes retried after later triage.
export const feedbackStatusWrites = mysqlTable("feedbackStatusWrites", {
  clientRequestId: feedbackAsciiChar("clientRequestId", { length: 36 }).notNull().primaryKey(),
  actorDigest: feedbackAsciiChar("actorDigest", { length: 64 }).notNull(),
  payloadHash: feedbackAsciiChar("payloadHash", { length: 64 }).notNull(),
  feedbackId: int("feedbackId").notNull(),
  status: feedbackStatusColumn("status").notNull(),
  adminNote: feedbackUtf8Varchar("adminNote", { length: 1000 }),
  reviewedByUserId: int("reviewedByUserId").notNull(),
  reviewedAt: datetime("reviewedAt", { fsp: 3 }).notNull(),
}, table => [
  index("feedback_status_write_target_idx").on(table.feedbackId, table.reviewedAt),
  foreignKey({ name: "feedback_status_write_target_fk", columns: [table.feedbackId], foreignColumns: [userFeedback.id] }).onDelete("cascade"),
  check("feedback_status_write_uuid_ck", sql`REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')`),
  check("feedback_status_write_digests_ck", sql`REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c') AND REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')`),
  check("feedback_status_write_reviewer_ck", sql`reviewedByUserId > 0`),
]);

// AUDIT-appeal-path (D-490 B9, 0157): the Guidelines' 14-day appeal path. One enforcement decision
// (warning, restriction, suspension or ban) mints one single-use notice token (only its sha256 is kept);
// one appeal may be submitted per decision inside the 14-day window; one immutable answer (upheld or
// overturned) is recorded per appeal and emailed once to the person. Additive, empty tables.
export const moderationDecisions = mysqlTable("moderationDecisions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  reportId: int("reportId").references(() => safetyReports.id, { onDelete: "set null" }),
  kind: mysqlEnum("kind", ["warning", "restriction", "suspension", "ban"]).notNull(),
  reason: varchar("reason", { length: 600 }).notNull(),
  issuedByUserId: int("issuedByUserId").references(() => users.id, { onDelete: "set null" }),
  issuedAt: timestamp("issuedAt").notNull(),
  appealDeadlineAt: timestamp("appealDeadlineAt").notNull(),
  noticeTokenHash: varchar("noticeTokenHash", { length: 64 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("moderation_decisions_notice_token_unique").on(table.noticeTokenHash),
  index("moderation_decisions_user_idx").on(table.userId, table.issuedAt),
  index("moderation_decisions_report_idx").on(table.reportId),
  index("moderation_decisions_issuer_idx").on(table.issuedByUserId),
]);

export const moderationAppeals = mysqlTable("moderationAppeals", {
  id: int("id").autoincrement().primaryKey(),
  decisionId: int("decisionId").notNull().references(() => moderationDecisions.id, { onDelete: "cascade" }),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  statement: text("statement").notNull(),
  submittedAt: timestamp("submittedAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("moderation_appeals_decision_unique").on(table.decisionId),
  index("moderation_appeals_user_idx").on(table.userId, table.submittedAt),
]);

export const moderationAppealAnswers = mysqlTable("moderationAppealAnswers", {
  id: int("id").autoincrement().primaryKey(),
  appealId: int("appealId").notNull().references(() => moderationAppeals.id, { onDelete: "cascade" }),
  outcome: mysqlEnum("outcome", ["upheld", "overturned"]).notNull(),
  note: varchar("note", { length: 500 }).notNull(),
  answeredByUserId: int("answeredByUserId").references(() => users.id, { onDelete: "set null" }),
  answeredAt: timestamp("answeredAt").notNull(),
  emailStatus: varchar("emailStatus", { length: 16 }).default("pending").notNull(),
  emailedAt: timestamp("emailedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [
  uniqueIndex("moderation_appeal_answers_appeal_unique").on(table.appealId),
  index("moderation_appeal_answers_answered_idx").on(table.answeredAt),
  index("moderation_appeal_answers_reviewer_idx").on(table.answeredByUserId),
]);

// PUSH-backend (D-427/D-435, 0143): four additive tables for optional browser push, exactly the
// locked blueprint in shared/pushNotificationStorage.ts and docs/plans/PUSH-notifications.md §4.4.
// Endpoint capability material is encrypted at rest; no raw endpoint, payload or notification body is stored.
const pushAsciiChar = customType<{ data: string; driverData: string; config: { length: 36 | 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const pushAsciiVarchar = customType<{ data: string; driverData: string; config: { length: 100 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const pushEnvelope = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "varbinary(4096)" });
const pushSubscriptionState = customType<{ data: "active" | "revoked"; driverData: string }>({
  dataType: () => "ENUM('active','revoked') CHARACTER SET ascii COLLATE ascii_bin",
});
const pushEventKind = customType<{ data: "referrer_request" | "referrer_released" | "seeker_accepted" | "seeker_referred" | "seeker_reopened" | "seeker_held" | "seeker_delivered" | "seeker_reconfirm"; driverData: string }>({
  dataType: () => "ENUM('referrer_request','referrer_released','seeker_accepted','seeker_referred','seeker_reopened','seeker_held','seeker_delivered','seeker_reconfirm') CHARACTER SET ascii COLLATE ascii_bin",
});
const pushEventState = customType<{ data: "pending" | "admitted" | "suppressed" | "expired"; driverData: string }>({
  dataType: () => "ENUM('pending','admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin",
});
const pushDeliveryState = customType<{ data: "pending" | "leased" | "submitting" | "accepted" | "unknown" | "rejected" | "suppressed" | "expired"; driverData: string }>({
  dataType: () => "ENUM('pending','leased','submitting','accepted','unknown','rejected','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin",
});
const pushProviderOutcome = customType<{ data: "accepted" | "unknown" | "rejected" | "endpoint_gone" | "retryable_rejection"; driverData: string }>({
  dataType: () => "ENUM('accepted','unknown','rejected','endpoint_gone','retryable_rejection') CHARACTER SET ascii COLLATE ascii_bin",
});

export const webPushRecipients = mysqlTable("webPushRecipients", {
  canonicalPersonId: int("canonicalPersonId").notNull().primaryKey(),
  generation: bigint("generation", { mode: "number", unsigned: true }).notNull().default(sql`1`),
  lastAdmittedAt: datetime("lastAdmittedAt", { mode: "date", fsp: 3 }),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  foreignKey({ name: "web_push_recipients_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  check("web_push_recipients_generation_ck", sql`generation BETWEEN 1 AND 9007199254740991`),
]);

export const webPushSubscriptions = mysqlTable("webPushSubscriptions", {
  id: pushAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  sessionChainId: pushAsciiChar("sessionChainId", { length: 36 }).notNull(),
  installationId: pushAsciiChar("installationId", { length: 36 }).notNull(),
  endpointDigest: pushAsciiChar("endpointDigest", { length: 64 }).notNull(),
  encryptedEndpointEnvelope: pushEnvelope("encryptedEndpointEnvelope"),
  encryptionKeyFingerprint: pushAsciiChar("encryptionKeyFingerprint", { length: 64 }),
  generation: bigint("generation", { mode: "number", unsigned: true }).notNull().default(sql`1`),
  state: pushSubscriptionState("state").notNull(),
  consentVersion: smallint("consentVersion", { unsigned: true }).notNull(),
  consentedAt: datetime("consentedAt", { mode: "date", fsp: 3 }).notNull(),
  confirmedAt: datetime("confirmedAt", { mode: "date", fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).notNull(),
  timeZone: pushAsciiVarchar("timeZone", { length: 100 }).notNull(),
  quietStartMinute: smallint("quietStartMinute", { unsigned: true }).notNull().default(1320),
  quietEndMinute: smallint("quietEndMinute", { unsigned: true }).notNull().default(480),
  lastOperationId: pushAsciiChar("lastOperationId", { length: 36 }),
  lastOperationDigest: pushAsciiChar("lastOperationDigest", { length: 64 }),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("web_push_subscriptions_endpoint_digest_unique").on(table.endpointDigest),
  uniqueIndex("web_push_subscriptions_person_chain_install_unique").on(table.canonicalPersonId, table.sessionChainId, table.installationId),
  index("web_push_subscriptions_person_state_idx").on(table.canonicalPersonId, table.state),
  index("web_push_subscriptions_expiry_idx").on(table.expiresAt, table.id),
  index("web_push_subscriptions_user_idx").on(table.recipientUserId),
  foreignKey({ name: "web_push_subscriptions_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "web_push_subscriptions_user_fk", columns: [table.recipientUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("web_push_subscriptions_generation_ck", sql`generation BETWEEN 1 AND 9007199254740991`),
  check("web_push_subscriptions_quiet_hours_ck", sql`quietStartMinute BETWEEN 0 AND 1439 AND quietEndMinute BETWEEN 0 AND 1439 AND quietStartMinute <> quietEndMinute`),
  check("web_push_subscriptions_active_consent_ck", sql`consentVersion > 0 AND consentedAt IS NOT NULL AND ((encryptedEndpointEnvelope IS NULL AND encryptionKeyFingerprint IS NULL AND state = 'revoked') OR (encryptedEndpointEnvelope IS NOT NULL AND encryptionKeyFingerprint IS NOT NULL AND state = 'active' AND confirmedAt IS NOT NULL))`),
  check("web_push_subscriptions_operation_pair_ck", sql`(lastOperationId IS NULL) = (lastOperationDigest IS NULL)`),
  check("web_push_subscriptions_enum_ck", sql`state IN ('active','revoked')`),
]);

export const webPushEvents = mysqlTable("webPushEvents", {
  id: pushAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  notificationId: int("notificationId").notNull(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  kind: pushEventKind("kind").notNull(),
  requestId: int("requestId"),
  requestRevision: int("requestRevision"),
  companyId: int("companyId"),
  employmentEpoch: int("employmentEpoch", { unsigned: true }),
  state: pushEventState("state").notNull(),
  admittedAt: datetime("admittedAt", { mode: "date", fsp: 3 }),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).notNull(),
  outcome: customType<{ data: "admitted" | "suppressed" | "expired"; driverData: string }>({
    dataType: () => "ENUM('admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin",
  })("outcome"),
}, table => [
  uniqueIndex("web_push_events_notification_person_unique").on(table.notificationId, table.canonicalPersonId),
  index("web_push_events_person_admitted_idx").on(table.canonicalPersonId, table.admittedAt, table.id),
  index("web_push_events_state_created_idx").on(table.state, table.createdAt, table.id),
  index("web_push_events_user_idx").on(table.recipientUserId),
  index("web_push_events_request_idx").on(table.requestId),
  index("web_push_events_company_idx").on(table.companyId),
  foreignKey({ name: "web_push_events_notification_fk", columns: [table.notificationId], foreignColumns: [notifications.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "web_push_events_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "web_push_events_user_fk", columns: [table.recipientUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "web_push_events_request_fk", columns: [table.requestId], foreignColumns: [referralRequests.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "web_push_events_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
  check("web_push_events_ids_ck", sql`notificationId > 0 AND canonicalPersonId > 0 AND recipientUserId > 0 AND (requestId IS NULL OR requestId > 0) AND (companyId IS NULL OR companyId > 0)`),
  check("web_push_events_employment_ck", sql`(kind IN ('referrer_request','referrer_released') AND companyId IS NOT NULL AND employmentEpoch IS NOT NULL AND employmentEpoch BETWEEN 0 AND 4294967295) OR (kind NOT IN ('referrer_request','referrer_released') AND employmentEpoch IS NULL)`),
  check("web_push_events_admission_ck", sql`expiresAt > createdAt AND ((state = 'pending' AND outcome IS NULL AND admittedAt IS NULL) OR (state = 'admitted' AND outcome IS NOT NULL AND outcome = 'admitted' AND admittedAt IS NOT NULL) OR (state IN ('suppressed','expired') AND outcome IS NOT NULL AND outcome = state AND admittedAt IS NULL))`),
  check("web_push_events_enum_ck", sql`kind IN ('referrer_request','referrer_released','seeker_accepted','seeker_referred','seeker_reopened','seeker_held','seeker_delivered','seeker_reconfirm') AND state IN ('pending','admitted','suppressed','expired') AND (outcome IS NULL OR outcome IN ('admitted','suppressed','expired'))`),
]);

export const webPushDeliveries = mysqlTable("webPushDeliveries", {
  id: pushAsciiChar("id", { length: 36 }).notNull().primaryKey(),
  eventId: pushAsciiChar("eventId", { length: 36 }).notNull(),
  subscriptionId: pushAsciiChar("subscriptionId", { length: 36 }).notNull(),
  bindingGeneration: bigint("bindingGeneration", { mode: "number", unsigned: true }).notNull(),
  state: pushDeliveryState("state").notNull(),
  attemptCount: tinyint("attemptCount", { unsigned: true }).notNull().default(0),
  nextAttemptAt: datetime("nextAttemptAt", { mode: "date", fsp: 3 }).notNull(),
  leaseId: pushAsciiChar("leaseId", { length: 36 }),
  leaseExpiresAt: datetime("leaseExpiresAt", { mode: "date", fsp: 3 }),
  submissionAt: datetime("submissionAt", { mode: "date", fsp: 3 }),
  terminalAt: datetime("terminalAt", { mode: "date", fsp: 3 }),
  providerOutcome: pushProviderOutcome("providerOutcome"),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("web_push_deliveries_event_binding_unique").on(table.eventId, table.subscriptionId, table.bindingGeneration),
  index("web_push_deliveries_claim_idx").on(table.state, table.nextAttemptAt, table.id),
  index("web_push_deliveries_subscription_idx").on(table.subscriptionId),
  foreignKey({ name: "web_push_deliveries_event_fk", columns: [table.eventId], foreignColumns: [webPushEvents.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "web_push_deliveries_subscription_fk", columns: [table.subscriptionId], foreignColumns: [webPushSubscriptions.id] }).onDelete("restrict").onUpdate("restrict"),
  check("web_push_deliveries_attempts_ck", sql`bindingGeneration BETWEEN 1 AND 9007199254740991 AND attemptCount BETWEEN 0 AND 3 AND ((state = 'pending' AND attemptCount = 0) OR (state IN ('leased','submitting','accepted','unknown','rejected') AND attemptCount >= 1) OR state IN ('suppressed','expired'))`),
  check("web_push_deliveries_lease_ck", sql`((state IN ('leased','submitting')) AND leaseId IS NOT NULL AND leaseExpiresAt IS NOT NULL) OR ((state NOT IN ('leased','submitting')) AND leaseId IS NULL AND leaseExpiresAt IS NULL)`),
  check("web_push_deliveries_terminal_ck", sql`((state IN ('pending','leased','submitting') AND terminalAt IS NULL) OR (state IN ('accepted','unknown','suppressed','expired') AND terminalAt IS NOT NULL) OR (state = 'rejected' AND (terminalAt IS NOT NULL OR (providerOutcome IS NOT NULL AND providerOutcome = 'retryable_rejection' AND attemptCount < 3 AND terminalAt IS NULL)))) AND ((state IN ('submitting','accepted','unknown','rejected')) = (submissionAt IS NOT NULL))`),
  check("web_push_deliveries_outcome_ck", sql`(state IN ('pending','submitting','suppressed','expired') AND providerOutcome IS NULL) OR (state = 'leased' AND ((attemptCount = 1 AND providerOutcome IS NULL) OR (attemptCount > 1 AND providerOutcome IS NOT NULL AND providerOutcome = 'retryable_rejection'))) OR (state IN ('accepted','unknown') AND providerOutcome IS NOT NULL AND providerOutcome = state) OR (state = 'rejected' AND providerOutcome IS NOT NULL AND providerOutcome IN ('rejected','endpoint_gone','retryable_rejection'))`),
  check("web_push_deliveries_time_ck", sql`updatedAt >= createdAt AND nextAttemptAt >= createdAt AND (leaseExpiresAt IS NULL OR leaseExpiresAt > createdAt) AND (submissionAt IS NULL OR submissionAt >= createdAt) AND (terminalAt IS NULL OR (terminalAt >= createdAt AND (submissionAt IS NULL OR terminalAt >= submissionAt)))`),
  check("web_push_deliveries_enum_ck", sql`state IN ('pending','leased','submitting','accepted','unknown','rejected','suppressed','expired') AND (providerOutcome IS NULL OR providerOutcome IN ('accepted','unknown','rejected','endpoint_gone','retryable_rejection'))`),
]);

// RSEARCH-api (0153, D-460/D-475): the five additive referrer-candidate-search tables. All are
// written only through server/referrerSearch.ts; consent receipts are append-only, the daily
// counter is locked per referrer/UTC day and an accepted interest references the ordinary
// referral request created by the existing creator.
const referrerSearchAscii = customType<{ data: string; driverData: string; config: { length: number }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});

export const referrerSearchConsents = mysqlTable("referrerSearchConsents", {
  id: int("id").autoincrement().primaryKey(),
  canonicalPersonId: int("canonicalPersonId").notNull(),
  actorUserId: int("actorUserId").notNull(),
  operationId: referrerSearchAscii("operationId", { length: 37 }).notNull(),
  payloadDigest: referrerSearchAscii("payloadDigest", { length: 65 }).notNull(),
  policyVersion: referrerSearchAscii("policyVersion", { length: 32 }).notNull(),
  consent: tinyint("consent", { unsigned: true }).notNull(),
  profileJson: json("profileJson"),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("rsearch_consent_owner_uq").on(table.id, table.canonicalPersonId),
  uniqueIndex("rsearch_consent_operation_uq").on(table.canonicalPersonId, table.operationId),
  index("rsearch_consent_person_idx").on(table.canonicalPersonId, table.id),
  index("rsearch_consent_actor_idx").on(table.actorUserId),
  foreignKey({ name: "rsearch_consent_person_fk", columns: [table.canonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_consent_actor_fk", columns: [table.actorUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export const referrerSearchExclusions = mysqlTable("referrerSearchExclusions", {
  consentId: int("consentId").notNull(),
  companyId: int("companyId").notNull(),
}, table => [
  primaryKey({ columns: [table.consentId, table.companyId] }),
  index("rsearch_exclusion_company_idx").on(table.companyId),
  foreignKey({ name: "rsearch_exclusion_consent_fk", columns: [table.consentId], foreignColumns: [referrerSearchConsents.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_exclusion_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export const referrerSearchCardGrants = mysqlTable("referrerSearchCardGrants", {
  cardRef: referrerSearchAscii("cardRef", { length: 37 }).notNull().primaryKey(),
  consentId: int("consentId").notNull(),
  seekerPersonId: int("seekerPersonId").notNull(),
  referrerPersonId: int("referrerPersonId").notNull(),
  companyId: int("companyId").notNull(),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("rsearch_card_binding_uq").on(table.cardRef, table.seekerPersonId, table.referrerPersonId, table.companyId),
  index("rsearch_card_consent_idx").on(table.consentId, table.seekerPersonId),
  index("rsearch_card_referrer_idx").on(table.referrerPersonId, table.expiresAt),
  index("rsearch_card_company_idx").on(table.companyId),
  foreignKey({ name: "rsearch_card_consent_fk", columns: [table.consentId, table.seekerPersonId], foreignColumns: [referrerSearchConsents.id, referrerSearchConsents.canonicalPersonId] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_card_referrer_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_card_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export const referrerSearchDailyCounts = mysqlTable("referrerSearchDailyCounts", {
  referrerPersonId: int("referrerPersonId").notNull(),
  dayUtc: date("dayUtc", { mode: "string" }).notNull(),
  sentCount: tinyint("sentCount", { unsigned: true }).notNull(),
}, table => [
  primaryKey({ columns: [table.referrerPersonId, table.dayUtc] }),
  foreignKey({ name: "rsearch_daily_person_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
]);

const referrerSearchInterestState = customType<{ data: "sent" | "accepted" | "declined" | "expired" | "withdrawn"; driverData: string }>({
  dataType: () => "ENUM('sent','accepted','declined','expired','withdrawn') CHARACTER SET ascii COLLATE ascii_bin",
});

export const referrerSearchInterests = mysqlTable("referrerSearchInterests", {
  interestRef: referrerSearchAscii("interestRef", { length: 37 }).notNull().primaryKey(),
  cardRef: referrerSearchAscii("cardRef", { length: 37 }).notNull(),
  seekerPersonId: int("seekerPersonId").notNull(),
  referrerPersonId: int("referrerPersonId").notNull(),
  companyId: int("companyId").notNull(),
  operationId: referrerSearchAscii("operationId", { length: 37 }).notNull(),
  payloadDigest: referrerSearchAscii("payloadDigest", { length: 65 }).notNull(),
  jobJson: json("jobJson").notNull(),
  role: varchar("role", { length: 300 }).notNull(),
  note: varchar("note", { length: 300 }).notNull(),
  state: referrerSearchInterestState("state").notNull(),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).notNull(),
  closedAt: datetime("closedAt", { mode: "date", fsp: 3 }),
  referralRequestId: int("referralRequestId"),
  decisionOperationId: referrerSearchAscii("decisionOperationId", { length: 37 }),
  decisionDigest: referrerSearchAscii("decisionDigest", { length: 65 }),
  withdrawOperationId: referrerSearchAscii("withdrawOperationId", { length: 37 }),
  withdrawDigest: referrerSearchAscii("withdrawDigest", { length: 65 }),
  liveSeekerPersonId: int("liveSeekerPersonId").generatedAlwaysAs(sql`CASE WHEN state = 'sent' THEN seekerPersonId ELSE NULL END`, { mode: "stored" }),
}, table => [
  uniqueIndex("rsearch_interest_operation_uq").on(table.referrerPersonId, table.operationId),
  uniqueIndex("rsearch_interest_live_pair_uq").on(table.referrerPersonId, table.liveSeekerPersonId),
  uniqueIndex("rsearch_interest_request_uq").on(table.referralRequestId),
  index("rsearch_interest_card_idx").on(table.cardRef, table.seekerPersonId, table.referrerPersonId, table.companyId),
  index("rsearch_interest_seeker_idx").on(table.seekerPersonId, table.state, table.createdAt),
  index("rsearch_interest_company_idx").on(table.companyId),
  index("rsearch_interest_quiet_idx").on(table.referrerPersonId, table.seekerPersonId, table.state, table.closedAt),
  index("rsearch_interest_expiry_idx").on(table.state, table.expiresAt),
  foreignKey({ name: "rsearch_interest_card_fk", columns: [table.cardRef, table.seekerPersonId, table.referrerPersonId, table.companyId], foreignColumns: [referrerSearchCardGrants.cardRef, referrerSearchCardGrants.seekerPersonId, referrerSearchCardGrants.referrerPersonId, referrerSearchCardGrants.companyId] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_interest_seeker_fk", columns: [table.seekerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_interest_referrer_fk", columns: [table.referrerPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_interest_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "rsearch_interest_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export type ReferrerSearchConsent = typeof referrerSearchConsents.$inferSelect;
export type ReferrerSearchInterest = typeof referrerSearchInterests.$inferSelect;

// ATS-CONFIRM-backend-ui (D-179, D-475 feature 5, 0163): verified ATS referral-receipt proof bound to one
// request. Durable fields are the contract's boolean verdict, provider, signed header timestamp and the
// global SHA-256 replay digest only; no raw email or parsed identity. Dark behind ATS_RECEIPT_PROOF_ENABLED.
const atsProofAsciiChar = customType<{ data: string; driverData: string; config: { length: 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
export const atsReferralProofs = mysqlTable("atsReferralProofs", {
  id: int("id").autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull().references(() => referralRequests.id, { onDelete: "cascade" }),
  verified: boolean("verified").default(true).notNull(),
  provider: mysqlEnum("provider", ["greenhouse", "lever", "ashby", "workday", "smartrecruiters"]).notNull(),
  headerTimestamp: datetime("headerTimestamp", { fsp: 3 }).notNull(),
  messageIdDigest: atsProofAsciiChar("messageIdDigest", { length: 64 }).notNull(),
  createdAt: datetime("createdAt", { fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("ats_referral_proofs_request_unique").on(table.referralRequestId),
  uniqueIndex("ats_referral_proofs_digest_unique").on(table.messageIdDigest),
  check("ats_referral_proofs_digest_ck", sql`CHAR_LENGTH(messageIdDigest) = 64`),
]);

// 0146: TRUST-scoring-backend (D-478 v1.1). One private snapshot per canonical
// person and role, written only by the server aggregation; never a public
// ranking (D-104) and never an authority over the source request/outcome rows.
export const trustScoreSnapshots = mysqlTable("trustScoreSnapshots", {
  id: int("id").autoincrement().primaryKey(),
  personId: int("personId").notNull(),
  role: mysqlEnum("role", ["referrer", "seeker"]).notNull(),
  scoringVersion: int("scoringVersion").notNull(),
  revision: int("revision").notNull(),
  confirmedReferrals: int("confirmedReferrals").notNull(),
  corroboratedInterviews: int("corroboratedInterviews").notNull(),
  offersOrHires: int("offersOrHires"),
  acceptedClaims: int("acceptedClaims"),
  completedClaims: int("completedClaims"),
  lapsedClaims: int("lapsedClaims"),
  reviewedTotal: int("reviewedTotal"),
  repliedWithin3Days: int("repliedWithin3Days"),
  decidedRequests: int("decidedRequests"),
  waitingRequests: int("waitingRequests"),
  pitchReadinessScore: tinyint("pitchReadinessScore"),
  interviewYieldPct: tinyint("interviewYieldPct"),
  perInterviewRatio: decimal("perInterviewRatio", { precision: 8, scale: 1 }),
  completionRatePct: tinyint("completionRatePct"),
  timelyResponsePct: tinyint("timelyResponsePct"),
  referralAcceptancePct: tinyint("referralAcceptancePct"),
  score: tinyint("score"),
  band: mysqlEnum("band", ["building_record", "needs_check", "establishing", "strong_signal", "standout"]).notNull(),
  checkLowInterviewYield: boolean("checkLowInterviewYield").default(false).notNull(),
  checkHighClaimLapse: boolean("checkHighClaimLapse").default(false).notNull(),
  checkLowTimelyReply: boolean("checkLowTimelyReply").default(false).notNull(),
  checkWeakPitchReadiness: boolean("checkWeakPitchReadiness").default(false).notNull(),
  computedAt: datetime("computedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("trust_snapshot_person_role_uq").on(table.personId, table.role),
  foreignKey({ name: "trust_snapshot_person_fk", columns: [table.personId], foreignColumns: [canonicalPeople.id] }).onDelete("cascade"),
]);

// ATS-EMPLOYER-store (0174, D-179, D-553): additive employer-authorized ATS connection and
// minimal submission receipt storage. Credentials are stored only as AES-256-GCM ciphertext
// sealed by the server-only ATS_CREDENTIALS_KEY; a revoked connection clears both credential
// columns. Submissions carry the two-sided consent record, deterministic idempotency and field
// digests, closed state/error codes, attempt count and lease/reconcile fields; no resume, form
// payload, candidate email, token or raw provider body exists. App UTC DATETIME(3) values.
const atsProviderColumn = customType<{ data: "greenhouse" | "ashby" | "lever" | "workable"; driverData: string }>({
  dataType: () => "ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin",
});
const atsConnectionStatusColumn = customType<{ data: "active" | "needs_reauth" | "scope_missing" | "revoked"; driverData: string }>({
  dataType: () => "ENUM('active','needs_reauth','scope_missing','revoked') CHARACTER SET ascii COLLATE ascii_bin",
});
const atsSubmissionStateColumn = customType<{ data: "queued" | "sending" | "sent" | "failed" | "needs_reauth" | "reconcile_pending"; driverData: string }>({
  dataType: () => "ENUM('queued','sending','sent','failed','needs_reauth','reconcile_pending') CHARACTER SET ascii COLLATE ascii_bin",
});
const atsSubmitErrorColumn = customType<{ data: string; driverData: string }>({
  dataType: () => "ENUM('auth_expired','connection_not_active','duplicate_application','form_field_missing','job_closed','job_company_mismatch','job_not_found','permission_denied','provider_unavailable','provider_unsupported','rate_limited','referrer_not_matched','request_not_accepted','scope_missing','seeker_consent_missing','validation_failed') CHARACTER SET ascii COLLATE ascii_bin",
});
const atsUtf8Varchar = customType<{ data: string; driverData: string; config: { length: 80 | 200 | 254 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const atsUtf8Text = customType<{ data: string; driverData: string }>({
  dataType: () => "text CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const atsAsciiDomain = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(253) CHARACTER SET ascii COLLATE ascii_bin",
});
const atsAsciiChar = customType<{ data: string; driverData: string; config: { length: 64 }; configRequired: true }>({
  dataType: ({ length }) => `char(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const atsAsciiLeaseOwner = customType<{ data: string; driverData: string }>({
  dataType: () => "varchar(64) CHARACTER SET ascii COLLATE ascii_bin",
});

export const atsEmployerConnections = mysqlTable("atsEmployerConnections", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  provider: atsProviderColumn("provider").notNull(),
  workspaceId: atsUtf8Varchar("workspaceId", { length: 200 }).notNull(),
  companyDomain: atsAsciiDomain("companyDomain").notNull(),
  scopesJson: atsUtf8Text("scopesJson").notNull(),
  connectedByUserId: int("connectedByUserId").notNull(),
  connectedByEmail: atsUtf8Varchar("connectedByEmail", { length: 254 }).notNull(),
  consentAgreedAt: datetime("consentAgreedAt", { mode: "date", fsp: 3 }).notNull(),
  agreementVersion: atsUtf8Varchar("agreementVersion", { length: 80 }).notNull(),
  status: atsConnectionStatusColumn("status").notNull(),
  lastVerifiedAt: datetime("lastVerifiedAt", { mode: "date", fsp: 3 }).notNull(),
  credentialRef: atsUtf8Varchar("credentialRef", { length: 200 }),
  credentialCiphertext: atsUtf8Text("credentialCiphertext"),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("atsEmployerConnections_scope_uq").on(table.companyId, table.provider, table.workspaceId),
  uniqueIndex("atsEmployerConnections_credentialRef_uq").on(table.credentialRef),
  uniqueIndex("atsEmployerConnections_identity_uq").on(table.id, table.companyId, table.provider),
  index("atsEmployerConnections_company_status_idx").on(table.companyId, table.provider, table.status, table.id),
  index("atsEmployerConnections_connected_by_idx").on(table.connectedByUserId, table.companyId),
  foreignKey({ name: "atsEmployerConnections_company_fk", columns: [table.companyId], foreignColumns: [companies.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "atsEmployerConnections_connected_by_fk", columns: [table.connectedByUserId], foreignColumns: [users.id] }).onDelete("restrict").onUpdate("restrict"),
  check("atsEmployerConnections_ids_ck", sql`companyId > 0 AND connectedByUserId > 0`),
  check("atsEmployerConnections_text_ck", sql`CHAR_LENGTH(workspaceId) >= 1 AND CHAR_LENGTH(workspaceId) <= 200 AND CHAR_LENGTH(companyDomain) >= 1 AND CHAR_LENGTH(companyDomain) <= 253 AND CHAR_LENGTH(scopesJson) >= 2 AND CHAR_LENGTH(connectedByEmail) >= 3 AND CHAR_LENGTH(connectedByEmail) <= 254 AND CHAR_LENGTH(agreementVersion) >= 1 AND CHAR_LENGTH(agreementVersion) <= 80 AND (credentialRef IS NULL OR (CHAR_LENGTH(credentialRef) >= 1 AND CHAR_LENGTH(credentialRef) <= 200))`),
  check("atsEmployerConnections_credential_ck", sql`(status = 'revoked' AND credentialRef IS NULL AND credentialCiphertext IS NULL) OR (status <> 'revoked' AND credentialRef IS NOT NULL AND credentialCiphertext IS NOT NULL)`),
  check("atsEmployerConnections_time_ck", sql`updatedAt >= createdAt`),
]);

export const atsEmployerSubmissions = mysqlTable("atsEmployerSubmissions", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  companyId: int("companyId").notNull(),
  connectionId: int("connectionId", { unsigned: true }).notNull(),
  referralRequestId: int("referralRequestId").notNull(),
  provider: atsProviderColumn("provider").notNull(),
  atsJobId: atsUtf8Varchar("atsJobId", { length: 200 }).notNull(),
  atsCandidateId: atsUtf8Varchar("atsCandidateId", { length: 200 }),
  atsApplicationId: atsUtf8Varchar("atsApplicationId", { length: 200 }),
  atsReferralId: atsUtf8Varchar("atsReferralId", { length: 200 }),
  idempotencyKeyHash: atsAsciiChar("idempotencyKeyHash", { length: 64 }).notNull(),
  fieldsDigest: atsAsciiChar("fieldsDigest", { length: 64 }).notNull(),
  state: atsSubmissionStateColumn("state").notNull(),
  errorCode: atsSubmitErrorColumn("errorCode"),
  attemptCount: int("attemptCount").default(0).notNull(),
  referrerActionAt: datetime("referrerActionAt", { mode: "date", fsp: 3 }).notNull(),
  seekerApprovedAt: datetime("seekerApprovedAt", { mode: "date", fsp: 3 }).notNull(),
  approvedFieldsJson: atsUtf8Text("approvedFieldsJson").notNull(),
  seekerWithdrawnAt: datetime("seekerWithdrawnAt", { mode: "date", fsp: 3 }),
  leaseOwner: atsAsciiLeaseOwner("leaseOwner"),
  leaseExpiresAt: datetime("leaseExpiresAt", { mode: "date", fsp: 3 }),
  nextAttemptAt: datetime("nextAttemptAt", { mode: "date", fsp: 3 }),
  sentAt: datetime("sentAt", { mode: "date", fsp: 3 }),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("atsEmployerSubmissions_request_uq").on(table.referralRequestId),
  uniqueIndex("atsEmployerSubmissions_idempotency_uq").on(table.idempotencyKeyHash),
  index("atsEmployerSubmissions_connection_company_idx").on(table.connectionId, table.companyId, table.provider),
  index("atsEmployerSubmissions_company_state_idx").on(table.companyId, table.state, table.updatedAt, table.id),
  foreignKey({ name: "atsEmployerSubmissions_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "atsEmployerSubmissions_connection_fk", columns: [table.connectionId, table.companyId, table.provider], foreignColumns: [atsEmployerConnections.id, atsEmployerConnections.companyId, atsEmployerConnections.provider] }).onDelete("cascade").onUpdate("restrict"),
  check("atsEmployerSubmissions_ids_ck", sql`companyId > 0 AND connectionId > 0 AND referralRequestId > 0`),
  check("atsEmployerSubmissions_provider_ck", sql`provider IN ('greenhouse','ashby')`),
  check("atsEmployerSubmissions_hash_ck", sql`CHAR_LENGTH(idempotencyKeyHash) = 64 AND CHAR_LENGTH(fieldsDigest) = 64`),
  check("atsEmployerSubmissions_text_ck", sql`CHAR_LENGTH(atsJobId) >= 1 AND CHAR_LENGTH(atsJobId) <= 200 AND CHAR_LENGTH(approvedFieldsJson) >= 2 AND (atsCandidateId IS NULL OR (CHAR_LENGTH(atsCandidateId) >= 1 AND CHAR_LENGTH(atsCandidateId) <= 200)) AND (atsApplicationId IS NULL OR (CHAR_LENGTH(atsApplicationId) >= 1 AND CHAR_LENGTH(atsApplicationId) <= 200)) AND (atsReferralId IS NULL OR (CHAR_LENGTH(atsReferralId) >= 1 AND CHAR_LENGTH(atsReferralId) <= 200)) AND (leaseOwner IS NULL OR (CHAR_LENGTH(leaseOwner) >= 1 AND CHAR_LENGTH(leaseOwner) <= 64))`),
  check("atsEmployerSubmissions_attempts_ck", sql`attemptCount >= 0`),
  check("atsEmployerSubmissions_lease_ck", sql`(leaseOwner IS NULL AND leaseExpiresAt IS NULL) OR (leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)`),
  check("atsEmployerSubmissions_consent_ck", sql`seekerWithdrawnAt IS NULL OR seekerWithdrawnAt >= seekerApprovedAt`),
  check("atsEmployerSubmissions_state_ck", sql`(state = 'sent' AND errorCode IS NULL AND sentAt IS NOT NULL AND (atsApplicationId IS NOT NULL OR atsReferralId IS NOT NULL)) OR (state = 'failed' AND errorCode IS NOT NULL AND sentAt IS NULL) OR (state = 'queued' AND errorCode IS NULL AND sentAt IS NULL) OR (state = 'sending' AND errorCode IS NULL AND sentAt IS NULL) OR (state IN ('reconcile_pending','needs_reauth') AND sentAt IS NULL)`),
  check("atsEmployerSubmissions_time_ck", sql`updatedAt >= createdAt AND (sentAt IS NULL OR (sentAt >= createdAt AND sentAt <= updatedAt))`),
]);

// VOUCH-storage (0173, D-572): additive evidence tables for verified past employers, pending
// email codes, send-time past-employer snapshots and the optional consented AI brief. Only the
// domain and verification date of a verified employer are kept; a raw verification email lives
// only in its pending code row and is deleted on consume or expiry. App UTC DATETIME(3) values,
// strict ASCII identifiers and RESTRICT update rules with cascading ownership deletes.
const vouchAscii = customType<{ data: string; driverData: string; config: { kind: "char" | "varchar"; length: 36 | 64 }; configRequired: true }>({
  dataType: ({ kind, length }) => `${kind}(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
const vouchUtf8 = customType<{ data: string; driverData: string; config: { length: 160 | 255 | 320 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});
const vouchBriefJsonColumn = customType<{ data: string; driverData: string }>({
  dataType: () => "text CHARACTER SET utf8mb4 COLLATE utf8mb4_bin",
});
const vouchBriefState = customType<{ data: "pending" | "ready" | "unavailable"; driverData: string }>({
  dataType: () => "ENUM('pending','ready','unavailable') CHARACTER SET ascii COLLATE ascii_bin",
});

export const seekerVerifiedEmployers = mysqlTable("seekerVerifiedEmployers", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  companyName: vouchUtf8("companyName", { length: 160 }).notNull(),
  emailDomain: vouchUtf8("emailDomain", { length: 255 }).notNull(),
  verifiedAt: datetime("verifiedAt", { mode: "date", fsp: 3 }).notNull(),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("seekerVerifiedEmployers_user_domain_uq").on(table.userId, table.emailDomain),
  index("seekerVerifiedEmployers_user_created_idx").on(table.userId, table.createdAt, table.id),
  foreignKey({ name: "seekerVerifiedEmployers_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
  check("seekerVerifiedEmployers_ids_ck", sql`userId > 0`),
  check("seekerVerifiedEmployers_text_ck", sql`CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255`),
  check("seekerVerifiedEmployers_time_ck", sql`verifiedAt >= createdAt`),
]);

export const seekerEmployerVerificationCodes = mysqlTable("seekerEmployerVerificationCodes", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  verificationId: vouchAscii("verificationId", { kind: "char", length: 36 }).notNull(),
  email: vouchUtf8("email", { length: 320 }).notNull(),
  emailDomain: vouchUtf8("emailDomain", { length: 255 }).notNull(),
  companyName: vouchUtf8("companyName", { length: 160 }).notNull(),
  codeHash: vouchAscii("codeHash", { kind: "char", length: 64 }).notNull(),
  attempts: int("attempts").default(0).notNull(),
  expiresAt: datetime("expiresAt", { mode: "date", fsp: 3 }).notNull(),
  consumedAt: datetime("consumedAt", { mode: "date", fsp: 3 }),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("seekerEmployerVerificationCodes_verificationId_uq").on(table.verificationId),
  index("seekerEmployerVerificationCodes_user_created_idx").on(table.userId, table.createdAt, table.id),
  index("seekerEmployerVerificationCodes_email_created_idx").on(table.email, table.createdAt, table.id),
  foreignKey({ name: "seekerEmployerVerificationCodes_user_fk", columns: [table.userId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
  check("seekerEmployerVerificationCodes_ids_ck", sql`userId > 0`),
  check("seekerEmployerVerificationCodes_text_ck", sql`CHAR_LENGTH(verificationId) = 36 AND CHAR_LENGTH(email) >= 3 AND CHAR_LENGTH(email) <= 320 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255 AND CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(codeHash) = 64`),
  check("seekerEmployerVerificationCodes_attempts_ck", sql`attempts >= 0 AND attempts <= 5`),
  check("seekerEmployerVerificationCodes_expiry_ck", sql`expiresAt = DATE_ADD(createdAt, INTERVAL 10 MINUTE)`),
  check("seekerEmployerVerificationCodes_consumed_ck", sql`consumedAt IS NULL OR consumedAt >= createdAt`),
]);

export const askPastEmployers = mysqlTable("askPastEmployers", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  companyName: vouchUtf8("companyName", { length: 160 }).notNull(),
  emailDomain: vouchUtf8("emailDomain", { length: 255 }).notNull(),
  verifiedAt: datetime("verifiedAt", { mode: "date", fsp: 3 }).notNull(),
  position: int("position").default(0).notNull(),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("askPastEmployers_request_domain_uq").on(table.referralRequestId, table.emailDomain),
  index("askPastEmployers_request_position_idx").on(table.referralRequestId, table.position, table.id),
  foreignKey({ name: "askPastEmployers_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  check("askPastEmployers_ids_ck", sql`referralRequestId > 0`),
  check("askPastEmployers_text_ck", sql`CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255`),
  check("askPastEmployers_position_ck", sql`position >= 0 AND position <= 2`),
  check("askPastEmployers_time_ck", sql`verifiedAt <= createdAt`),
]);

export const askEvidenceBriefs = mysqlTable("askEvidenceBriefs", {
  id: int("id", { unsigned: true }).autoincrement().primaryKey(),
  referralRequestId: int("referralRequestId").notNull(),
  state: vouchBriefState("state").notNull(),
  briefJson: vouchBriefJsonColumn("briefJson"),
  attempts: int("attempts").default(0).notNull(),
  createdAt: datetime("createdAt", { mode: "date", fsp: 3 }).notNull(),
  updatedAt: datetime("updatedAt", { mode: "date", fsp: 3 }).notNull(),
}, table => [
  uniqueIndex("askEvidenceBriefs_request_uq").on(table.referralRequestId),
  foreignKey({ name: "askEvidenceBriefs_request_fk", columns: [table.referralRequestId], foreignColumns: [referralRequests.id] }).onDelete("cascade").onUpdate("restrict"),
  check("askEvidenceBriefs_ids_ck", sql`referralRequestId > 0`),
  check("askEvidenceBriefs_attempts_ck", sql`attempts >= 0 AND attempts <= 3`),
  check("askEvidenceBriefs_brief_ck", sql`(state = 'ready' AND briefJson IS NOT NULL AND CHAR_LENGTH(briefJson) >= 1) OR (state IN ('pending','unavailable') AND briefJson IS NULL)`),
  check("askEvidenceBriefs_time_ck", sql`updatedAt >= createdAt`),
]);

// FLYWHEEL-supply-migration (0141, D-473): supply reward grants. Exact 0141
// migration schema; read-only readiness metadata lives in server/schemaReconcile.ts.
const supplyRewardAsciiVarchar = customType<{ data: string; driverData: string; config: { length: 7 | 255 }; configRequired: true }>({
  dataType: ({ length }) => `varchar(${length}) CHARACTER SET ascii COLLATE ascii_bin`,
});
export const supplyRewardGrants = mysqlTable("supplyRewardGrants", {
  id: int("id").autoincrement().primaryKey(),
  inviterCanonicalPersonId: int("inviterCanonicalPersonId").notNull(),
  inviterUserId: int("inviterUserId").notNull(),
  joinerCanonicalPersonId: int("joinerCanonicalPersonId").notNull(),
  joinerUserId: int("joinerUserId").notNull(),
  companyKey: supplyRewardAsciiVarchar("companyKey", { length: 255 }).notNull(),
  companyDomain: supplyRewardAsciiVarchar("companyDomain", { length: 255 }).notNull(),
  invitationId: int("invitationId").notNull(),
  status: mysqlEnum("status", ["pending_first_decision", "unlocked", "capped", "expired"]).default("pending_first_decision").notNull(),
  grantedMonthKey: supplyRewardAsciiVarchar("grantedMonthKey", { length: 7 }),
  unitsGranted: int("unitsGranted").default(3).notNull(),
  unitsRemaining: int("unitsRemaining").default(0).notNull(),
  unlockedAt: datetime("unlockedAt", { fsp: 3 }),
  expiresAt: datetime("expiresAt", { fsp: 3 }),
  unlockTransitionEventId: int("unlockTransitionEventId"),
  createdAt: datetime("createdAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt: datetime("updatedAt", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`).notNull(),
}, table => [
  uniqueIndex("supply_reward_company_uq").on(table.inviterCanonicalPersonId, table.companyKey),
  uniqueIndex("supply_reward_joiner_uq").on(table.joinerCanonicalPersonId),
  uniqueIndex("supply_reward_invitation_uq").on(table.invitationId),
  index("supply_reward_available_idx").on(table.inviterCanonicalPersonId, table.status, table.expiresAt),
  index("supply_reward_month_idx").on(table.inviterCanonicalPersonId, table.grantedMonthKey),
  index("supply_reward_inviter_user_idx").on(table.inviterUserId),
  index("supply_reward_joiner_user_idx").on(table.joinerUserId),
  foreignKey({ name: "supply_reward_inviter_person_fk", columns: [table.inviterCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "supply_reward_inviter_user_fk", columns: [table.inviterUserId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "supply_reward_joiner_person_fk", columns: [table.joinerCanonicalPersonId], foreignColumns: [canonicalPeople.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "supply_reward_joiner_user_fk", columns: [table.joinerUserId], foreignColumns: [users.id] }).onDelete("cascade").onUpdate("restrict"),
  foreignKey({ name: "supply_reward_invitation_fk", columns: [table.invitationId], foreignColumns: [companyCoverageInvitations.id] }).onDelete("cascade").onUpdate("restrict"),
]);
