// AUDIT-appeal-path (D-490 B9): the Guidelines' 14-day appeal path.
// Pure contracts, the store over the in-memory Drizzle stand-in, the public
// token routes and the admin answer route. Covers the packet's required proofs:
// expiry at 14 days (exact boundary closed), one appeal per decision, a
// suspended person can still submit, another person's link is refused, an
// appeal arrives beside its report in the existing admin approval queue, and
// one answer is emailed.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { moderationAppealAnswers, moderationAppeals, moderationDecisions, operationalActivityLogs, safetyReports, users } from "../drizzle/schema";
import {
  APPEAL_WINDOW_MS,
  appealDeadlineAt,
  appealOutcomeForDecision,
  appealQueueStatus,
  appealWindowState,
  displayAppealRef,
  isAppealWindowOpen,
  moderationDecisionKindSchema,
  validateAppealSubmission,
} from "../shared/appeals";
import {
  AppealAlreadyResolvedError,
  buildAppealAnswerEmail,
  buildAppealNoticeEmail,
  issueModerationDecision,
  listModerationAppealQueue,
  mergeApprovalQueue,
  mintAppealToken,
  normalizeAppealToken,
  registerAppealRoutes,
  resolveAppealToken,
  resolveModerationAppeal,
  submitModerationAppeal,
  viewerIsDecisionPerson,
  type AppealsDatabase,
} from "./appeals";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const DAY = 86_400_000;
const TOKEN = "a".repeat(43);

const user = (id: number, over: Row = {}): Row => ({ id, openId: `open-${id}`, email: `user${id}@example.com`, canonicalPersonId: null, role: "user", suspended: false, ...over });
const decision = (id: number, over: Row = {}): Row => ({
  id, userId: 7, reportId: 55, kind: "suspension", reason: "Repeated spam reports", issuedByUserId: 1,
  issuedAt: NOW, appealDeadlineAt: new Date(NOW.getTime() + APPEAL_WINDOW_MS), noticeTokenHash: "irrelevant", ...over,
});

function fixture(extra: { appeals?: Row[]; answers?: Row[] } = {}) {
  const db = createInMemoryDrizzle([
    [users, [user(1, { role: "admin" }), user(7), user(8), user(9)]],
    [safetyReports, [{ id: 55, reporterUserId: 8, reason: "Spam", status: "resolved", urgent: false }]],
    [moderationAppeals, extra.appeals ?? []],
    [moderationAppealAnswers, extra.answers ?? []],
  ]);
  return db;
}

const asDb = (fixture: ReturnType<typeof fixture>) => fixture.db as unknown as AppealsDatabase;

describe("appeal contracts", () => {
  it("counts the 14-day window from issuedAt and closes the exact boundary", () => {
    const issuedAt = new Date("2026-12-16T00:00:00.000Z");
    expect(appealDeadlineAt(issuedAt).toISOString()).toBe("2026-12-30T00:00:00.000Z");
    expect(isAppealWindowOpen(issuedAt, new Date(issuedAt.getTime() + APPEAL_WINDOW_MS - 1))).toBe(true);
    expect(isAppealWindowOpen(issuedAt, new Date(issuedAt.getTime() + APPEAL_WINDOW_MS))).toBe(false);
    expect(appealWindowState(issuedAt, new Date(issuedAt.getTime() + APPEAL_WINDOW_MS + DAY))).toBe("expired");
  });

  it("maps one appeal per decision to queue statuses and approve/reject to overturned/upheld", () => {
    expect(appealOutcomeForDecision("approved")).toBe("overturned");
    expect(appealOutcomeForDecision("rejected")).toBe("upheld");
    expect(appealQueueStatus({ submittedAt: null })).toBe("pending");
    expect(appealQueueStatus({ submittedAt: NOW })).toBe("under_review");
    expect(appealQueueStatus({ submittedAt: NOW, outcome: "overturned" })).toBe("approved");
    expect(appealQueueStatus({ submittedAt: NOW, outcome: "upheld" })).toBe("declined");
    expect(displayAppealRef(12)).toBe("Ref-APL-1012");
  });

  it("accepts only the declared decision kinds and bounds the statement", () => {
    expect(moderationDecisionKindSchema.safeParse("warning").success).toBe(true);
    expect(moderationDecisionKindSchema.safeParse("suspension").success).toBe(true);
    expect(moderationDecisionKindSchema.safeParse("ban").success).toBe(true);
    expect(moderationDecisionKindSchema.safeParse("delete").success).toBe(false);
    expect(validateAppealSubmission({ statement: "too short" })).toMatchObject({ ok: false });
    expect(validateAppealSubmission({ statement: "x".repeat(2001) })).toMatchObject({ ok: false });
    expect(validateAppealSubmission({ statement: "  I never sent those messages.  " })).toEqual({ ok: true, statement: "I never sent those messages." });
    expect(validateAppealSubmission({ statement: "I never sent those messages.", extra: 1 })).toMatchObject({ ok: false });
  });

  it("mints a single-use token shape and refuses anything else", () => {
    const token = mintAppealToken();
    expect(normalizeAppealToken(token)).toBe(token);
    expect(normalizeAppealToken("../../etc/passwd")).toBeNull();
    expect(normalizeAppealToken("short")).toBeNull();
    expect(normalizeAppealToken(42)).toBeNull();
  });

  it("builds the notice email with the single-use link and 14-day deadline, and the answer email with its outcome and note", () => {
    const deadlineAt = new Date("2026-12-30T00:00:00.000Z");
    const notice = buildAppealNoticeEmail({ kind: "suspension", reason: "Repeated spam reports", deadlineAt, appealUrl: "https://skipwait.me/appeal/tok" });
    expect(notice.subject).toMatch(/account suspension/i);
    expect(notice.text).toContain("https://skipwait.me/appeal/tok");
    expect(notice.text).toContain("14 days");
    expect(notice.text).toContain("2026-12-30");
    expect(notice.text).toContain("Repeated spam reports");
    const overturned = buildAppealAnswerEmail({ kind: "suspension", outcome: "overturned", note: "Reviewed the thread; the report was mistaken." });
    expect(overturned.subject).toMatch(/overturned/i);
    expect(overturned.text).toContain("overturned");
    expect(overturned.text).toContain("Reviewed the thread; the report was mistaken.");
    const upheld = buildAppealAnswerEmail({ kind: "warning", outcome: "upheld", note: "The evidence supports the warning." });
    expect(upheld.subject).toMatch(/upheld/i);
  });
});

describe("the appeal store", () => {
  it("issues a decision with a single-use notice link and keeps only the token hash", async () => {
    const db = fixture();
    const issued = await issueModerationDecision({ userId: 7, kind: "suspension", reason: "Repeated spam reports", reportId: 55 }, { database: asDb(db), now: NOW, token: TOKEN });
    expect(issued.decisionId).toBe(1);
    expect(issued.appealUrl).toBe(`https://skipwait.me/appeal/${TOKEN}`);
    expect(issued.appealDeadlineAt.getTime()).toBe(NOW.getTime() + APPEAL_WINDOW_MS);
    const rows = db.rows(moderationDecisions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 7, reportId: 55, kind: "suspension", reason: "Repeated spam reports" });
    expect(rows[0]?.noticeTokenHash).not.toBe(TOKEN);
    expect(String(rows[0]?.noticeTokenHash)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a decision for an unknown person or report, and invalid kinds", async () => {
    const db = fixture();
    await expect(issueModerationDecision({ userId: 999, kind: "warning", reason: "x" }, { database: asDb(db), now: NOW })).rejects.toThrow(/could not be found/);
    await expect(issueModerationDecision({ userId: 7, kind: "warning", reason: "x", reportId: 999 }, { database: asDb(db), now: NOW })).rejects.toThrow(/report could not be found/);
    await expect(issueModerationDecision({ userId: 7, kind: "delete", reason: "x" }, { database: asDb(db), now: NOW })).rejects.toThrow();
    await expect(issueModerationDecision({ userId: 7, kind: "warning", reason: "" }, { database: asDb(db), now: NOW })).rejects.toThrow();
  });

  it("opens the appeal by token and submits once inside the 14-day window", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "warning", reason: "Off-platform contact", reportId: 55 }, { database: asDb(db), now: NOW, token: TOKEN });
    const open = await resolveAppealToken(TOKEN, { database: asDb(db), now: new Date(NOW.getTime() + 3 * DAY) });
    expect(open).toMatchObject({ status: "open", userId: 7, preview: { decisionKind: "warning", canSubmit: true, status: "open" } });
    const submitted = await submitModerationAppeal(TOKEN, "I did not contact anyone off-platform; the thread is in the app.", { database: asDb(db), now: new Date(NOW.getTime() + 3 * DAY) });
    expect(submitted).toMatchObject({ status: "submitted", appealId: 1, userId: 7 });
    const after = await resolveAppealToken(TOKEN, { database: asDb(db), now: new Date(NOW.getTime() + 4 * DAY) });
    expect(after.status).toBe("submitted");
    expect(after.preview?.canSubmit).toBe(false);
    expect(db.rows(moderationAppeals)).toHaveLength(1);
    expect(db.rows(operationalActivityLogs)).toContainEqual(expect.objectContaining({ action: "moderation.appeal_submitted", resourceType: "moderation_appeal", actorUserId: 7 }));
    // The single-use notice token is spent: a second submission cannot add a second appeal.
    const second = await submitModerationAppeal(TOKEN, "A second appeal with different words entirely.", { database: asDb(db), now: new Date(NOW.getTime() + 5 * DAY) });
    expect(second).toMatchObject({ status: "already_submitted", appealId: 1 });
    expect(db.rows(moderationAppeals)).toHaveLength(1);
  });

  it("refuses the submission once the 14-day window closes, at the exact boundary", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "ban", reason: "Fraud evidence" }, { database: asDb(db), now: NOW, token: TOKEN });
    const justBefore = await resolveAppealToken(TOKEN, { database: asDb(db), now: new Date(NOW.getTime() + APPEAL_WINDOW_MS - 1) });
    expect(justBefore.status).toBe("open");
    const atBoundary = await submitModerationAppeal(TOKEN, "Appealing right at the deadline boundary.", { database: asDb(db), now: new Date(NOW.getTime() + APPEAL_WINDOW_MS) });
    expect(atBoundary.status).toBe("expired");
    const expired = await resolveAppealToken(TOKEN, { database: asDb(db), now: new Date(NOW.getTime() + APPEAL_WINDOW_MS + 1) });
    expect(expired).toMatchObject({ status: "expired", preview: { status: "expired", canSubmit: false } });
    expect(db.rows(moderationAppeals)).toHaveLength(0);
  });

  it("refuses an unknown or malformed token as invalid, never as open", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "warning", reason: "Noise" }, { database: asDb(db), now: NOW, token: TOKEN });
    expect(await resolveAppealToken("b".repeat(43), { database: asDb(db), now: NOW })).toEqual({ status: "invalid" });
    expect(await resolveAppealToken("not-a-token", { database: asDb(db), now: NOW })).toEqual({ status: "invalid" });
    expect(await submitModerationAppeal("b".repeat(43), "This token was never issued to anyone.", { database: asDb(db), now: NOW })).toEqual({ status: "invalid" });
  });

  it("treats every login of the decision's canonical person as the same person", async () => {
    const db = createInMemoryDrizzle([[users, [user(7, { canonicalPersonId: 77 }), user(8, { canonicalPersonId: 77 }), user(9, { canonicalPersonId: 99 })]]]);
    expect(await viewerIsDecisionPerson(7, 7, asDb(db))).toBe(true);
    expect(await viewerIsDecisionPerson(7, 8, asDb(db))).toBe(true);
    expect(await viewerIsDecisionPerson(7, 9, asDb(db))).toBe(false);
  });

  it("lists appeals beside the approval queue rows, newest first, preserving the report link", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "suspension", reason: "Spam reports", reportId: 55 }, { database: asDb(db), now: NOW, token: TOKEN });
    await submitModerationAppeal(TOKEN, "The reports were mistaken; here is what happened.", { database: asDb(db), now: new Date(NOW.getTime() + 60_000) });
    const items = await listModerationAppealQueue(100, asDb(db));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "moderation_appeal", id: 1, status: "under_review",
      meta: { decisionKind: "suspension", decisionReason: "Spam reports", statement: "The reports were mistaken; here is what happened.", reportId: 55, outcome: null },
    });
    const baseRow = { kind: "referral_request", id: 501, status: "under_review", companyDomain: "acme.com", createdAt: new Date(NOW.getTime() + 120_000), updatedAt: new Date(NOW.getTime() + 120_000), summary: "Pitch", meta: {} };
    const merged = mergeApprovalQueue([baseRow], items, 250);
    expect(merged.map(row => (row as { kind: string }).kind)).toEqual(["referral_request", "moderation_appeal"]);
  });

  it("records the one answer and emails it; a second answer is refused", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "suspension", reason: "Spam reports", reportId: 55 }, { database: asDb(db), now: NOW, token: TOKEN });
    await submitModerationAppeal(TOKEN, "The reports were mistaken; here is what happened.", { database: asDb(db), now: NOW });
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const answered = await resolveModerationAppeal(1, 1, "approved", "Reviewed the thread; the report was mistaken.", {
      database: asDb(db), now: NOW,
      deliverEmail: async input => { sent.push(input); return { sent: true }; },
    });
    expect(answered).toEqual({ kind: "moderation_appeal", id: 1, status: "approved", outcome: "overturned", emailStatus: "sent" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("user7@example.com");
    expect(sent[0]?.subject).toMatch(/overturned/i);
    expect(sent[0]?.text).toContain("Reviewed the thread; the report was mistaken.");
    expect(db.rows(moderationAppealAnswers)[0]).toMatchObject({ appealId: 1, outcome: "overturned", note: "Reviewed the thread; the report was mistaken.", emailStatus: "sent" });
    expect(db.rows(operationalActivityLogs)).toContainEqual(expect.objectContaining({ action: "moderation.appeal_answered", resourceType: "moderation_appeal" }));
    await expect(resolveModerationAppeal(1, 1, "rejected", "Changed my mind here.", { database: asDb(db), now: NOW })).rejects.toBeInstanceOf(AppealAlreadyResolvedError);
    expect(sent).toHaveLength(1);
    expect(db.rows(moderationAppealAnswers)).toHaveLength(1);
    // The appellant sees the answer and outcome.
    const after = await resolveAppealToken(TOKEN, { database: asDb(db), now: new Date(NOW.getTime() + DAY) });
    expect(after.status).toBe("answered");
    expect(after.preview).toMatchObject({ outcome: "overturned", answerNote: "Reviewed the thread; the report was mistaken.", canSubmit: false });
  });

  it("requires an answer note and records a failed email so the queue shows it", async () => {
    const db = fixture();
    await issueModerationDecision({ userId: 7, kind: "restriction", reason: "Rate limit abuse" }, { database: asDb(db), now: NOW, token: TOKEN });
    await submitModerationAppeal(TOKEN, "I only wrote to one colleague, not in bulk.", { database: asDb(db), now: NOW });
    await expect(resolveModerationAppeal(1, 1, "rejected", "", { database: asDb(db), now: NOW })).rejects.toThrow(/write the answer/i);
    const answered = await resolveModerationAppeal(1, 1, "rejected", "The logs show bulk messages.", {
      database: asDb(db), now: NOW, deliverEmail: async () => { throw new Error("provider down"); },
    });
    expect(answered.emailStatus).toBe("failed");
    expect(db.rows(moderationAppealAnswers)[0]).toMatchObject({ outcome: "upheld", emailStatus: "failed" });
  });
});

// ---- the HTTP routes ----

const identities: Record<string, { account: { id: number; role?: string } }> = {
  admin: { account: { id: 1, role: "admin" } },
  owner: { account: { id: 7, role: "user" } },
  other: { account: { id: 8, role: "user" } },
};

type SentMail = { to: string; subject: string; text: string };

function appealApp(db: ReturnType<typeof fixture>, sent: SentMail[], options: { suspended?: boolean; now?: () => Date } = {}) {
  const app = express();
  app.use(express.json());
  app.locals.db = asDb(db);
  registerAppealRoutes(app, {
    database: asDb(db),
    resolveIdentity: async req => {
      const who = String(req.header("x-test-user") ?? "");
      // A suspended person resolves as signed out everywhere in the real auth plane;
      // the administrator issuing the decision is a different account.
      if (options.suspended && who !== "admin") return undefined;
      return identities[who];
    },
    now: options.now ?? (() => NOW),
    originOf: () => "https://skipwait.me",
    getUserEmailById: async userId => `user${userId}@example.com`,
    deliverEmail: async input => { sent.push({ to: input.to, subject: input.subject, text: input.text }); return { sent: true }; },
  });
  return app;
}

/** The person's notice email carries the single-use link; the token is read from that mail, as they would. */
function tokenFromNotice(sent: SentMail[]): string {
  const notice = sent.find(mail => /appeal/i.test(mail.subject));
  const match = notice ? /\/appeal\/([A-Za-z0-9_-]+)/.exec(notice.text) : null;
  if (!match?.[1]) throw new Error("notice email did not carry an appeal link");
  return match[1];
}

describe("appeal routes", () => {
  it("issues a decision with a notice email carrying the single-use link, admin only", async () => {
    const sent: SentMail[] = [];
    const app = appealApp(fixture(), sent);
    expect((await request(app).post("/api/admin/moderation-decisions").send({ userId: 7, kind: "suspension", reason: "Spam" })).status).toBe(403);
    expect((await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "owner").send({ userId: 7, kind: "suspension", reason: "Spam" })).status).toBe(403);
    const response = await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "admin").send({ userId: 7, kind: "suspension", reason: "Spam", reportId: 55 });
    expect(response.status).toBe(201);
    expect(response.body.decision).toMatchObject({ id: 1, userId: 7, kind: "suspension" });
    expect(response.body.notice).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("user7@example.com");
    expect(sent[0]?.subject).toMatch(/appeal within 14 days/i);
    expect(sent[0]?.text).toContain("https://skipwait.me/appeal/");
  });

  it("lets a suspended person (no session) open and submit the appeal with the notice token, once", async () => {
    const sent: SentMail[] = [];
    const app = appealApp(fixture(), sent, { suspended: true });
    await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "admin").send({ userId: 7, kind: "suspension", reason: "Spam" });
    const token = tokenFromNotice(sent);
    expect((await request(app).get(`/api/appeals/${"b".repeat(43)}`)).status).toBe(404);
    const preview = await request(app).get(`/api/appeals/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.appeal).toMatchObject({ status: "open", decisionKind: "suspension", canSubmit: true });
    const submitted = await request(app).post(`/api/appeals/${token}`).send({ statement: "I did not send any spam messages." });
    expect(submitted.status).toBe(201);
    expect(submitted.body.appeal.status).toBe("submitted");
    const again = await request(app).post(`/api/appeals/${token}`).send({ statement: "Trying once more with different words." });
    expect(again.status).toBe(409);
    expect(again.body.status).toBe("submitted");
  });

  it("refuses another signed-in person's attempt to read or submit someone else's appeal link", async () => {
    const sent: SentMail[] = [];
    const app = appealApp(fixture(), sent);
    await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "admin").send({ userId: 7, kind: "warning", reason: "Spam" });
    const token = tokenFromNotice(sent);
    expect((await request(app).get(`/api/appeals/${token}`).set("x-test-user", "other")).status).toBe(403);
    expect((await request(app).post(`/api/appeals/${token}`).set("x-test-user", "other").send({ statement: "I am not this person at all." })).status).toBe(403);
    // The person themself is allowed while signed in.
    expect((await request(app).get(`/api/appeals/${token}`).set("x-test-user", "owner")).status).toBe(200);
  });

  it("enforces the 14-day expiry through the route", async () => {
    const sent: SentMail[] = [];
    const db = fixture();
    const app = appealApp(db, sent);
    await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "admin").send({ userId: 7, kind: "ban", reason: "Fraud" });
    const token = tokenFromNotice(sent);
    const late = new Date(NOW.getTime() + APPEAL_WINDOW_MS);
    const expiredApp = appealApp(db, [], { now: () => late });
    const expired = await request(expiredApp).post(`/api/appeals/${token}`).send({ statement: "Submitting after the window closed." });
    expect(expired.status).toBe(409);
    expect(expired.body.status).toBe("expired");
    expect(db.rows(moderationAppeals)).toHaveLength(0);
  });

  it("carries the appeal into the existing approval queue item and lets the admin answer it with one email", async () => {
    const sent: SentMail[] = [];
    const db = fixture();
    const app = appealApp(db, sent);
    await request(app).post("/api/admin/moderation-decisions").set("x-test-user", "admin").send({ userId: 7, kind: "suspension", reason: "Spam reports", reportId: 55 });
    const token = tokenFromNotice(sent);
    await request(app).post(`/api/appeals/${token}`).send({ statement: "The reports were mistaken; here is what happened." });
    const items = await listModerationAppealQueue(100, asDb(db));
    expect(items[0]).toMatchObject({ kind: "moderation_appeal", id: 1, status: "under_review", meta: { reportId: 55 } });
    expect((await request(app).post("/api/admin/approval-queue/moderation_appeal/1/decision").set("x-test-user", "owner").send({ decision: "approved", note: "x" })).status).toBe(403);
    expect((await request(app).post("/api/admin/approval-queue/moderation_appeal/1/decision").set("x-test-user", "admin").send({ decision: "approved" })).status).toBe(400);
    const answered = await request(app).post("/api/admin/approval-queue/moderation_appeal/1/decision").set("x-test-user", "admin").send({ decision: "approved", note: "Reviewed the thread; the report was mistaken." });
    expect(answered.status).toBe(200);
    expect(answered.body).toMatchObject({ ok: true, status: "approved", decision: "approved", outcome: "overturned", emailStatus: "sent" });
    expect(sent.filter(mail => /appeal:/i.test(mail.subject))).toHaveLength(1);
    const second = await request(app).post("/api/admin/approval-queue/moderation_appeal/1/decision").set("x-test-user", "admin").send({ decision: "rejected", note: "Again" });
    expect(second.status).toBe(409);
    expect(db.rows(moderationAppealAnswers)).toHaveLength(1);
  });
});
