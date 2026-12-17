import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { getTableConfig, MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, jobs, notifications, preAcceptQuestionOutbox, preAcceptQuestions, profiles,
  referralRequests, referralTransitionEvents, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  PRE_ACCEPT_QUESTION_ERROR_CODES, PRE_ACCEPT_QUESTION_ENABLED, preAcceptQuestionAskSchema,
  preAcceptQuestionErrorSchema, preAcceptQuestionReplySchema,
} from "../shared/preAcceptQuestion";
import { CLAIM_LAPSE_MS } from "../shared/referral";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  createPreAcceptQuestionStore, decodePreAcceptQuestionExchange, isPreAcceptQuestionRetryableConflict,
  PRE_ACCEPT_QUESTION_NOTICE_KEY, preAcceptQuestionFingerprint, type PreAcceptQuestionDb,
} from "./preAcceptQuestionStore";
import { createPreAcceptQuestionFeatureGate, registerPreAcceptQuestionRoutes } from "./preAcceptQuestionRoutes";

const NOW = new Date("2026-12-17T10:00:00.000Z");
const CLAIM_AT = new Date(NOW.getTime() - 60_000);
const DEADLINE = new Date(CLAIM_AT.getTime() + CLAIM_LAPSE_MS);
const QUESTION_ID = "11111111-1111-4111-8111-111111111111";
const ASK_KEY = "22222222-2222-4222-8222-222222222222";
const REPLY_KEY = "33333333-3333-4333-8333-333333333333";
const migration = readFileSync(new URL("../drizzle/deploy/0162_pre_accept_questions.sql", import.meta.url), "utf8");

const normalize = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2
  ? part : part.replaceAll("`", "").replace(/_utf8mb4/g, "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1").toLowerCase()).join("").trim();
function clauses(text: string): string[] {
  const out: string[] = []; let start = 0, depth = 0, quoted = false;
  for (let position = 0; position < text.length; position += 1) {
    const character = text[position];
    if (character === "'") { if (quoted && text[position + 1] === "'") { position += 1; continue; } quoted = !quoted; }
    else if (!quoted) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) { out.push(text.slice(start, position).trim()); start = position + 1; }
    }
  }
  out.push(text.slice(start).trim());
  return out.map(normalize);
}
function migratedClauses(table: string): string[] {
  const definition = migration.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)^\\)`, "m"))?.[1];
  if (!definition) throw new Error(`Missing immutable 0162 declaration: ${table}`);
  return clauses(definition);
}

describe("0162 schema, readiness metadata and contracts (D-475)", () => {
  it("pins the immutable migration SHA-256", () => {
    expect(createHash("sha256").update(migration, "utf8").digest("hex")).toBe("5ec19d865aee39af9e44c82682fd4c5dafbe1f55bd1273e12086d877e3db0331");
  });

  it.each([["preAcceptQuestions", preAcceptQuestions], ["preAcceptQuestionOutbox", preAcceptQuestionOutbox]] as const)("implements %s columns, indexes, foreign keys and checks exactly", (name, table) => {
    const expected = migratedClauses(name);
    const config = getTableConfig(table);
    expect(getTableName(table)).toBe(name);
    const definitions = config.columns.map(column => {
      let definition = `${column.name} ${column.getSQLType()}`;
      definition += column.notNull ? " NOT NULL" : " NULL";
      if ("autoIncrement" in column && column.autoIncrement === true) definition += " AUTO_INCREMENT";
      if (column.default !== undefined) {
        const value = typeof column.default === "string" ? `'${column.default}'` : String(column.default);
        definition += ` DEFAULT ${value}`;
      }
      return normalize(definition);
    });
    const expectedColumns = expected.filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)).map(clause => clause.replace(/auto_increment$/, "").replace(/ default 'pending'$/, " default 'pending'"));
    expect(definitions.map(item => item.replace(/auto_increment$/, ""))).toEqual(expectedColumns);
    const dialect = new MySqlDialect();
    const checks = config.checks.map(check => normalize(`CONSTRAINT ${check.name} CHECK (${dialect.sqlToQuery(check.value).sql})`)).sort();
    expect(checks).toEqual(expected.filter(clause => clause.includes(" check(")).map(clause => clause.replace(/enforced$/, "")).sort());
  });

  it.each(["preAcceptQuestions", "preAcceptQuestionOutbox"])("registers %s in schemaReconcile with exact table, columns, indexes and foreign keys", name => {
    const expected = migratedClauses(name);
    const desiredSql = DESIRED_TABLES.find(item => item.table === name)?.createSql ?? "";
    expect(clauses(desiredSql.slice(desiredSql.indexOf("(") + 1, desiredSql.lastIndexOf(")"))))
      .toEqual(expected);
    expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => normalize(`${item.column} ${item.definition}`)))
      .toEqual(expected.filter(clause => !/^(primary key|unique key|key |constraint )/.test(clause)));
    expect(DESIRED_INDEXES.filter(item => item.table === name).map(item => item.name).sort()).toEqual(
      expected.filter(clause => /^(primary key|unique key|key )/.test(clause)).map(clause => {
        if (clause.startsWith("primary key")) return "PRIMARY";
        return clause.replace(/^(unique key|key) /, "").split("(")[0].trim();
      }).sort(),
    );
  });

  it("has the six foreign keys in schemaReconcile", () => {
    expect(DESIRED_FOREIGN_KEYS.filter(item => item.table === "preAcceptQuestions" || item.table === "preAcceptQuestionOutbox")
      .map(item => `${item.table}.${item.column}->${item.referencedTable}.${item.referencedColumn}`).sort()).toEqual([
      "preAcceptQuestionOutbox.questionId->preAcceptQuestions.questionId",
      "preAcceptQuestionOutbox.recipientCanonicalPersonId->canonicalPeople.id",
      "preAcceptQuestions.claimEventId->referralTransitionEvents.id",
      "preAcceptQuestions.referralRequestId->referralRequests.id",
      "preAcceptQuestions.referrerCanonicalPersonId->canonicalPeople.id",
      "preAcceptQuestions.seekerCanonicalPersonId->canonicalPeople.id",
    ]);
  });

  it("keeps the switch off and exposes every closed error code with its fixed message", () => {
    expect(PRE_ACCEPT_QUESTION_ENABLED).toBe(false);
    for (const code of PRE_ACCEPT_QUESTION_ERROR_CODES) {
      expect(preAcceptQuestionErrorSchema.safeParse({ error: code, message: `wrong ${code}` }).success).toBe(false);
    }
  });

  it("pins fingerprint binding and strict exchange decoding boundaries", () => {
    const fingerprint = preAcceptQuestionFingerprint("ask", { ownerPersonId: 20, requestId: 400, claimEventId: 500, body: "Do you have Rust experience?" });
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(preAcceptQuestionFingerprint("ask", { ownerPersonId: 20, requestId: 400, claimEventId: 500, body: "Do you have Rust experience?" })).toBe(fingerprint);
    expect(preAcceptQuestionFingerprint("reply", { ownerPersonId: 20, requestId: 400, claimEventId: 500, body: "Do you have Rust experience?" })).not.toBe(fingerprint);
    const base = { questionId: QUESTION_ID, questionText: "Are you open to relocating?", askedAt: NOW, replyDeadlineAt: DEADLINE, replyText: null, repliedAt: null, replyIdempotencyKey: null, replyFingerprint: null };
    const row = { ...base, also: null } as never;
    expect(decodePreAcceptQuestionExchange({ ...(row as object), questionId: QUESTION_ID, questionText: base.questionText, askedAt: NOW, replyDeadlineAt: DEADLINE } as never)).toMatchObject({ state: "awaiting_reply", questionId: QUESTION_ID });
    expect(() => decodePreAcceptQuestionExchange({ ...(row as object), questionId: QUESTION_ID, questionText: base.questionText, askedAt: NOW, replyDeadlineAt: new Date(NOW.getTime() + CLAIM_LAPSE_MS + 1) } as never)).toThrow();
    expect(() => decodePreAcceptQuestionExchange({ ...(row as object), questionId: QUESTION_ID, questionText: base.questionText, askedAt: NOW, replyDeadlineAt: DEADLINE, replyText: "yes", repliedAt: null, replyIdempotencyKey: REPLY_KEY, replyFingerprint: "a".repeat(64) } as never)).toThrow();
    expect(preAcceptQuestionAskSchema.safeParse({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "  Hi  ", extra: true }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "x".repeat(501) }).success).toBe(false);
    expect(isPreAcceptQuestionRetryableConflict({ cause: { code: "ER_DUP_ENTRY" } })).toBe(true);
    expect(isPreAcceptQuestionRetryableConflict(new Error("other"))).toBe(false);
  });

  it("keeps the feature gate closed with 404 before identity or store work", async () => {
    const app = express();
    const resolveIdentity = vi.fn(async () => ({ account: { id: 1, openId: "w" } }));
    app.use(createPreAcceptQuestionFeatureGate(() => false));
    registerPreAcceptQuestionRoutes(app, { resolveIdentity, enabled: () => false });
    const response = await request(app).get("/api/company-referrals/400/pre-accept-question");
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "not_available_yet", message: "Clarification is not available yet." });
    expect(resolveIdentity).not.toHaveBeenCalled();
  });
});

const store = createInMemoryDrizzle();
const storeOf = (clock = NOW, overrides: Partial<Parameters<typeof createPreAcceptQuestionStore>[1]> = {}) =>
  createPreAcceptQuestionStore(store.db as unknown as PreAcceptQuestionDb, { clock: () => clock, newQuestionId: () => QUESTION_ID, ...overrides });

function seed(overrides: { request?: Partial<Row>; users?: Row[]; profilesRows?: Row[]; blocks?: Row[]; events?: Row[]; people?: Row[] } = {}) {
  store.reset([
    [canonicalPeople, overrides.people ?? [
      { id: 10, suspended: false, reviewReason: null, sessionsValidAfter: new Date("2026-01-01T00:00:00Z"), normalizedVerifiedEmail: "seeker@example.test" },
      { id: 20, suspended: false, reviewReason: null, sessionsValidAfter: new Date("2026-01-01T00:00:00Z"), normalizedVerifiedEmail: "referrer@acme.test" },
      { id: 30, suspended: false, reviewReason: null, sessionsValidAfter: new Date("2026-01-01T00:00:00Z"), normalizedVerifiedEmail: "other@acme.test" },
    ]],
    [users, overrides.users ?? [
      { id: 100, canonicalPersonId: 10, suspended: false, email: "seeker@example.test", openId: "workos_seeker", sessionsValidAfter: new Date("2026-01-01T00:00:00Z") },
      { id: 200, canonicalPersonId: 20, suspended: false, email: "referrer@acme.test", openId: "workemail_referrer@acme.test", sessionsValidAfter: new Date("2026-01-01T00:00:00Z") },
      { id: 201, canonicalPersonId: 30, suspended: false, email: "other@acme.test", openId: "workemail_other@acme.test", sessionsValidAfter: new Date("2026-01-01T00:00:00Z") },
    ]],
    [profiles, overrides.profilesRows ?? [
      { id: 1, userId: 200, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), notifyNewAsk: true, paused: false },
    ]],
    [verifiedLoginAliases, [
      { id: 1, provider: "work_email_otp", subject: "referrer@acme.test", normalizedVerifiedEmail: "referrer@acme.test", canonicalPersonId: 20, canonicalUserId: 200, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
      { id: 2, provider: "work_email_otp", subject: "other@acme.test", normalizedVerifiedEmail: "other@acme.test", canonicalPersonId: 30, canonicalUserId: 201, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null },
    ]],
    [jobs, [{ id: 300, company: "acme.test", title: "Backend Engineer" }]],
    [referralRequests, [{ id: 400, jobId: 300, jobSeekerId: 100, referrerId: 200, status: "pending", waitingForCoverage: false, revision: 1, personalPitch: "pitch", ...overrides.request }]],
    [referralTransitionEvents, overrides.events ?? [{ id: 500, referralRequestId: 400, operationKey: "claim:200", actorUserId: 200, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: CLAIM_AT }]],
    [userBlocks, overrides.blocks ?? []],
    [notifications, []],
    [preAcceptQuestions, []],
    [preAcceptQuestionOutbox, []],
  ]);
}

describe("CLARIFY-backend store authority, replays and outbox", () => {
  it("shows can_ask only to the fresh claiming referrer and serves anonymous exchange states", async () => {
    seed();
    const s = storeOf();
    const referrer = await s.read({ requestId: 400, actorUserId: 200, referrerSessionFresh: true });
    expect(referrer).toEqual({ ok: true, state: { state: "can_ask", claimEventId: 500, replyDeadlineAt: DEADLINE.toISOString() } });
    expect(await s.read({ requestId: 400, actorUserId: 200, referrerSessionFresh: false })).toEqual({ ok: false, error: "work_email_code_required" });
    expect(await s.read({ requestId: 400, actorUserId: 201, referrerSessionFresh: true })).toEqual({ ok: true, state: { state: "unavailable" } });
    expect(await s.read({ requestId: 400, actorUserId: 100 })).toEqual({ ok: true, state: { state: "unavailable" } });
  });

  it("asks once, replays idempotently, rejects changed bodies and never replaces the question", async () => {
    seed();
    const s = storeOf();
    const asked = await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "  Do you have Rust in production?  " }, referrerSessionFresh: true });
    expect(asked).toEqual({ ok: true, result: { replayed: false, clarification: { state: "awaiting_reply", questionId: QUESTION_ID, question: "Do you have Rust in production?", askedAt: NOW.toISOString(), replyDeadlineAt: DEADLINE.toISOString() } } });
    expect(store.rows(preAcceptQuestions)).toHaveLength(1);
    expect(store.rows(notifications)).toHaveLength(1);
    expect(store.rows(notifications)[0]).toMatchObject({ userId: 100, eventKey: PRE_ACCEPT_QUESTION_NOTICE_KEY("ask", QUESTION_ID), category: "referral", refId: 400 });
    expect(store.rows(preAcceptQuestions)[0]).toMatchObject({ questionText: "Do you have Rust in production?", replyText: null, referrerCanonicalPersonId: 20, seekerCanonicalPersonId: 10 });
    expect(store.rows(preAcceptQuestionOutbox)[0]).toMatchObject({ questionId: QUESTION_ID, operation: "ask", recipientCanonicalPersonId: 10, status: "pending", attemptCount: 0 });
    const replay = await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Do you have Rust in production?" }, referrerSessionFresh: true });
    expect(replay).toMatchObject({ ok: true, result: { replayed: true } });
    expect(store.rows(preAcceptQuestions)).toHaveLength(1);
    const changed = await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Different?" }, referrerSessionFresh: true });
    expect(changed).toEqual({ ok: false, error: "idempotency_conflict" });
    const second = await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: "44444444-4444-4444-8444-444444444444", question: "Another?" }, referrerSessionFresh: true });
    expect(second).toEqual({ ok: false, error: "question_already_sent" });
    expect(store.rows(preAcceptQuestions)).toHaveLength(1);
  });

  it("denies stale work-code sessions, wrong claims, wrong people, blocks and own-employer requests", async () => {
    seed();
    const s = storeOf();
    expect(await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: false })).toEqual({ ok: false, error: "work_email_code_required" });
    expect(await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 501, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).toEqual({ ok: false, error: "claim_changed" });
    expect(await s.ask({ requestId: 400, actorUserId: 201, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).toEqual({ ok: false, error: "not_found" });
    expect(store.rows(preAcceptQuestions)).toHaveLength(0);

    seed({ blocks: [{ id: 1, blockerUserId: 100, blockedUserId: 200 }] });
    expect(await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).toEqual({ ok: false, error: "not_found" });

    seed({ profilesRows: [
      { id: 1, userId: 200, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), notifyNewAsk: true, paused: false },
      { id: 2, userId: 100, accountType: "job_seeker", workEmailDomain: "acme.test", workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), notifyNewAsk: true, paused: false },
    ] });
    expect(await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).toEqual({ ok: false, error: "not_found" });
  });

  it("admits only before the claim deadline and denies at the exact deadline", async () => {
    seed();
    const before = storeOf(new Date(DEADLINE.getTime() - 1));
    expect((await before.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).ok).toBe(true);
    seed();
    const at = storeOf(DEADLINE);
    expect(await at.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true })).toEqual({ ok: false, error: "claim_ended" });
    expect(store.rows(preAcceptQuestions)).toHaveLength(0);
  });

  it("replies once, replays idempotently, conflicts on a changed key and never allows a second reply", async () => {
    seed();
    const s = storeOf();
    await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Are you open to relocating?" }, referrerSessionFresh: true });
    const answered = await s.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Yes, to Pune." } });
    expect(answered).toMatchObject({ ok: true, result: { replayed: false, clarification: { state: "answered", reply: "Yes, to Pune." } } });
    expect(store.rows(notifications)).toHaveLength(2);
    expect(store.rows(notifications)[1]).toMatchObject({ userId: 200, eventKey: PRE_ACCEPT_QUESTION_NOTICE_KEY("reply", QUESTION_ID) });
    expect(store.rows(preAcceptQuestionOutbox).filter(row => row.operation === "reply")).toHaveLength(1);
    const replay = await s.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Yes, to Pune." } });
    expect(replay).toMatchObject({ ok: true, result: { replayed: true } });
    expect(await s.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Changed." } })).toEqual({ ok: false, error: "idempotency_conflict" });
    expect(await s.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: "55555555-5555-4555-8555-555555555555", reply: "Second." } })).toEqual({ ok: false, error: "reply_already_sent" });
    expect(await s.reply({ requestId: 400, actorUserId: 201, input: { questionId: QUESTION_ID, idempotencyKey: "66666666-6666-4666-8666-666666666666", reply: "Not mine." } })).toEqual({ ok: false, error: "not_found" });
    const seen = await s.read({ requestId: 400, actorUserId: 200, referrerSessionFresh: true });
    expect(seen).toMatchObject({ ok: true, state: { state: "answered", reply: "Yes, to Pune." } });
  });

  it("denies a reply at the deadline or after a claim change and never serves an old exchange to a new claimer", async () => {
    seed();
    const asked = await storeOf().ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true });
    expect(asked.ok).toBe(true);
    const atDeadline = storeOf(DEADLINE);
    expect(await atDeadline.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Too late." } })).toEqual({ ok: false, error: "claim_ended" });
    expect((await atDeadline.read({ requestId: 400, actorUserId: 100 }))).toEqual({ ok: true, state: { state: "unavailable" } });

    seed();
    await storeOf().ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true });
    // A new claim event starts a new review; the old exchange is no longer reachable.
    store.reset([
      ...([
        [canonicalPeople, store.rows(canonicalPeople)],
        [users, store.rows(users)],
        [profiles, store.rows(profiles)],
        [verifiedLoginAliases, store.rows(verifiedLoginAliases)],
        [jobs, store.rows(jobs)],
        [referralRequests, store.rows(referralRequests)],
        [referralTransitionEvents, [...store.rows(referralTransitionEvents), { id: 501, referralRequestId: 400, operationKey: "claim:200:again", actorUserId: 200, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 2, createdAt: new Date(NOW.getTime() - 10_000) }]],
        [userBlocks, []],
        [notifications, store.rows(notifications)],
        [preAcceptQuestions, store.rows(preAcceptQuestions)],
        [preAcceptQuestionOutbox, store.rows(preAcceptQuestionOutbox)],
      ] as Array<[never, Row[]]>),
    ]);
    const s = storeOf();
    expect(await s.reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: "77777777-7777-4777-8777-777777777777", reply: "To the old claimer?" } })).toEqual({ ok: false, error: "claim_changed" });
    expect(await s.read({ requestId: 400, actorUserId: 100 })).toEqual({ ok: true, state: { state: "unavailable" } });
  });

  it("sweeps an ask email once, honours preferences and the D-060 daily cap, and retries failed sends", async () => {
    seed();
    const send = vi.fn(async () => ({ sent: true as const, reason: "sent" as const, requestId: "prov-1" }));
    const s = storeOf(NOW, { sendEmail: send });
    await s.ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true });
    expect(await s.sweepOutbox()).toEqual({ claimed: 1, sent: 1, skipped: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ to: "seeker@example.test" });
    expect(String(send.mock.calls[0]?.[0]?.text)).not.toContain("Question?");
    expect(store.rows(preAcceptQuestionOutbox)[0]).toMatchObject({ status: "sent", providerMessageId: "prov-1", leaseOwner: null, leaseExpiresAt: null });

    // A second notification to the same person the same UTC day is held, not sent twice.
    store.reset([
      [preAcceptQuestions, [{ ...store.rows(preAcceptQuestions)[0], questionId: "99999999-9999-4999-8999-999999999999" }]],
      [preAcceptQuestionOutbox, [
        { id: 1, questionId: QUESTION_ID, operation: "ask", recipientCanonicalPersonId: 10, status: "sent", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: NOW, providerMessageId: "prov-1", failureCode: null, createdAt: NOW, updatedAt: NOW },
        { id: 2, questionId: "99999999-9999-4999-8999-999999999999", operation: "ask", recipientCanonicalPersonId: 10, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW },
      ]],
      [users, store.rows(users)],
      [profiles, store.rows(profiles)],
      [canonicalPeople, store.rows(canonicalPeople)],
    ]);
    const dailySend = vi.fn(async () => ({ sent: true as const, reason: "sent" as const }));
    const daily = await storeOf(NOW, { sendEmail: dailySend }).sweepOutbox();
    expect(dailySend).not.toHaveBeenCalled();
    expect(daily.skipped).toBe(1);
    expect(store.rows(preAcceptQuestionOutbox).find(row => row.id === 2)).toMatchObject({ status: "failed", failureCode: "daily_cap" });

    // Referrer opt-out is respected for a reply notification.
    seed({ profilesRows: [
      { id: 1, userId: 200, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), notifyNewAsk: false, paused: false },
    ] });
    await storeOf().ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true });
    await storeOf().reply({ requestId: 400, actorUserId: 100, input: { questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Answer." } });
    const optOutSend = vi.fn(async () => ({ sent: true as const, reason: "sent" as const }));
    const opted = await storeOf(NOW, { sendEmail: optOutSend }).sweepOutbox();
    // ask (seeker) sends, reply (opted-out referrer) is skipped.
    expect(optOutSend).toHaveBeenCalledTimes(1);
    expect(opted).toMatchObject({ claimed: 2, sent: 1, skipped: 1 });
    expect(store.rows(preAcceptQuestionOutbox).find(row => row.operation === "reply")).toMatchObject({ status: "failed", failureCode: "recipient_preference_off" });

    // A failed send is retried later with the same lease path.
    seed();
    await storeOf().ask({ requestId: 400, actorUserId: 200, input: { claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" }, referrerSessionFresh: true });
    const failing = vi.fn(async () => ({ sent: false, reason: "delivery_failed" as const }));
    const failedSweep = await storeOf(NOW, { sendEmail: failing }).sweepOutbox();
    expect(failedSweep).toEqual({ claimed: 1, sent: 0, skipped: 0, failed: 1 });
    const row = store.rows(preAcceptQuestionOutbox)[0] as { nextAttemptAt: Date; status: string; failureCode: string };
    expect(row).toMatchObject({ status: "failed", failureCode: "delivery_failed" });
    const later = new Date(row.nextAttemptAt.getTime() + 1_000);
    const retry = vi.fn(async () => ({ sent: true as const, reason: "sent" as const }));
    expect(await storeOf(later, { sendEmail: retry }).sweepOutbox()).toEqual({ claimed: 1, sent: 1, skipped: 0, failed: 0 });
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("CLARIFY-backend route contract", () => {
  const identity = { account: { id: 200, openId: "workemail_referrer@acme.test" }, sessionAmr: "work_email_otp" as const };
  const appWith = (overrides: Partial<Parameters<typeof registerPreAcceptQuestionRoutes>[1]> = {}) => {
    const app = express(); app.use(express.json());
    registerPreAcceptQuestionRoutes(app, {
      resolveIdentity: async req => (req.header("x-test-user") === "seeker" ? { account: { id: 100, openId: "workos_seeker" } } : identity),
      enabled: () => true,
      ...overrides,
    });
    return app;
  };
  const mutation = { replayed: false, clarification: { state: "awaiting_reply" as const, questionId: QUESTION_ID, question: "Question?", askedAt: NOW.toISOString(), replyDeadlineAt: DEADLINE.toISOString() } };

  it("returns strict validated reads and mutations with private, no-store", async () => {
    const app = appWith({
      store: {
        read: async () => ({ ok: true, state: { state: "can_ask", claimEventId: 500, replyDeadlineAt: DEADLINE.toISOString() } }),
        ask: async () => ({ ok: true, result: mutation }),
        reply: async () => ({ ok: true, result: mutation }),
        sweepOutbox: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }),
      },
      sweep: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }),
    });
    const read = await request(app).get("/api/company-referrals/400/pre-accept-question");
    expect(read.status).toBe(200);
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(read.body).toEqual({ state: "can_ask", claimEventId: 500, replyDeadlineAt: DEADLINE.toISOString() });
    const asked = await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" });
    expect(asked.status).toBe(200);
    expect(asked.body).toEqual(mutation);
    const replied = await request(app).post("/api/company-referrals/400/pre-accept-question/reply").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ questionId: QUESTION_ID, idempotencyKey: REPLY_KEY, reply: "Answer." });
    expect(replied.status).toBe(200);
    expect(replied.body).toEqual(mutation);
  });

  it("rejects strict invalid bodies, unknown query keys, malformed ids and untrusted posts without store work", async () => {
    const ask = vi.fn(async () => ({ ok: true as const, result: mutation }));
    const app = appWith({ store: { read: async () => ({ ok: true, state: { state: "unavailable" } }), ask, reply: ask, sweepOutbox: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }) } });
    expect((await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?", extra: true })).status).toBe(400);
    expect((await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "" })).status).toBe(400);
    expect((await request(app).get("/api/company-referrals/400/pre-accept-question?x=1")).status).toBe(400);
    expect((await request(app).get("/api/company-referrals/abc/pre-accept-question")).status).toBe(404);
    expect((await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "text/plain").send("x")).status).toBe(403);
    expect(ask).not.toHaveBeenCalled();
  });

  it("maps store failures to fixed closed error bodies and never leaks raw detail", async () => {
    const cases: Array<[string, number]> = [["not_found", 404], ["claim_changed", 409], ["claim_ended", 409], ["question_already_sent", 409], ["reply_already_sent", 409], ["idempotency_conflict", 409], ["temporarily_unavailable", 503]];
    for (const [error, status] of cases) {
      const app = appWith({ store: {
        read: async () => ({ ok: false, error: "invalid_input" }), ask: async () => ({ ok: false, error: error as never }),
        reply: async () => ({ ok: false, error: error as never }), sweepOutbox: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }),
      } });
      const response = await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" });
      expect(response.status).toBe(status);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error, message: expect.any(String) });
      expect(JSON.stringify(response.body)).not.toContain("Question?");
    }
  });

  it("re-checks the referrer session proof when the store asks for it and refuses without a fresh proof", async () => {
    let fresh = false;
    const app = appWith({
      store: {
        read: async () => ({ ok: true, state: { state: "unavailable" } }),
        ask: async input => input.referrerSessionFresh ? { ok: true, result: mutation } : { ok: false, error: "work_email_code_required" },
        reply: async () => ({ ok: false, error: "not_found" }),
        sweepOutbox: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }),
      },
      gate: {
        store: { latestProof: async () => undefined },
        verifySessionCookie: async () => null,
        getAccountByOpenId: async () => undefined,
        getProfile: async () => undefined,
      },
      resolveIdentity: async () => ({ account: { id: 200, openId: "personal" }, sessionAmr: undefined }),
    });
    const denied = await request(app).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" });
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ error: "not_found", message: "This clarification is not available to your account." });
    expect(fresh).toBe(false);
    const gated = appWith({
      store: {
        read: async () => ({ ok: true, state: { state: "unavailable" } }),
        ask: async input => input.referrerSessionFresh ? { ok: true, result: mutation } : { ok: false, error: "work_email_code_required" },
        reply: async () => ({ ok: false, error: "not_found" }),
        sweepOutbox: async () => ({ claimed: 0, sent: 0, skipped: 0, failed: 0 }),
      },
      gate: {
        store: { latestProof: async () => undefined },
        verifySessionCookie: async () => null,
        getAccountByOpenId: async () => undefined,
        getProfile: async () => undefined,
      },
      resolveIdentity: async () => ({ account: { id: 200, openId: "workemail_referrer@acme.test" }, sessionAmr: "work_email_otp" }),
    });
    const allowed = await request(gated).post("/api/company-referrals/400/pre-accept-question").set("Content-Type", "application/json").set("Sec-Fetch-Site", "same-origin").send({ claimEventId: 500, idempotencyKey: ASK_KEY, question: "Question?" });
    expect(allowed.status).toBe(200);
  });
});
