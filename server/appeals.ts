// AUDIT-appeal-path (D-490 B9): the Guidelines' 14-day appeal path.
//
// One enforcement decision (warning, restriction, suspension or ban) mints one
// single-use notice token; the notice email carries the "Appeal this decision"
// link. The token is the only credential a suspended person can present (their
// session is refused everywhere), so the public appeal route resolves the token
// without a session. A signed-in viewer who is not the decision's person is
// refused. One appeal per decision is enforced by the unique decisionId key and
// the 14-day window is counted from the immutable issuedAt; the boundary is
// closed. One answer per appeal is stored and emailed once; the queue row keeps
// the delivery state so a failed send is visible, never silently retried.
import { createHash, randomBytes } from "node:crypto";
import type { Express, Request } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { moderationAppealAnswers, moderationAppeals, moderationDecisions, operationalActivityLogs, safetyReports, users } from "../drizzle/schema";
import {
  APPEAL_ANSWER_MAX,
  APPEAL_DECISION_LABELS,
  APPEAL_STATEMENT_MAX,
  APPEAL_TOKEN_PATTERN,
  appealDeadlineAt,
  appealOutcomeForDecision,
  appealQueueStatus,
  appealWindowState,
  moderationAppealAnswerSchema,
  moderationAppealSubmissionSchema,
  moderationDecisionInputSchema,
  type AppealOutcome,
  type ModerationAppealPreview,
  type ModerationDecisionKind,
} from "../shared/appeals";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { sendTransactionalEmail, type TransactionalEmailInput } from "./emailDelivery";

export type AppealsDatabase = MySql2Database;

const APPEAL_PATH = "/appeal/";
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 32 random bytes as base64url (43 chars); the sha256 hex is all the database keeps. */
export function mintAppealToken(): string {
  return randomBytes(32).toString("base64url");
}

export function normalizeAppealToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  return APPEAL_TOKEN_PATTERN.test(token) ? token : null;
}

export type IssuedModerationDecision = {
  decisionId: number;
  userId: number;
  kind: ModerationDecisionKind;
  issuedAt: Date;
  appealDeadlineAt: Date;
  token: string;
  appealUrl: string;
};

/** Records one enforcement decision and returns its single-use notice link. */
export async function issueModerationDecision(
  input: unknown,
  options: { database?: AppealsDatabase; now?: Date; token?: string; origin?: string; issuedByUserId?: number | null } = {},
): Promise<IssuedModerationDecision> {
  const parsed = moderationDecisionInputSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Send the person, the kind of decision and the reason.");
  const data = parsed.data;
  const db = options.database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  const person = (await db.select({ id: users.id }).from(users).where(eq(users.id, data.userId)).limit(1))[0];
  if (!person) throw new Error("This person could not be found");
  if (data.reportId) {
    const report = (await db.select({ id: safetyReports.id }).from(safetyReports).where(eq(safetyReports.id, data.reportId)).limit(1))[0];
    if (!report) throw new Error("That report could not be found");
  }
  const now = options.now ?? new Date();
  const deadline = appealDeadlineAt(now);
  const token = options.token ?? mintAppealToken();
  const inserted = await db.insert(moderationDecisions).values({
    userId: data.userId,
    reportId: data.reportId ?? null,
    kind: data.kind,
    reason: data.reason,
    issuedByUserId: options.issuedByUserId ?? null,
    issuedAt: now,
    appealDeadlineAt: deadline,
    noticeTokenHash: hashToken(token),
  });
  const decisionId = Number(inserted[0]?.insertId);
  const origin = (options.origin ?? "https://skipwait.me").replace(/\/+$/, "");
  return { decisionId, userId: data.userId, kind: data.kind, issuedAt: now, appealDeadlineAt: deadline, token, appealUrl: `${origin}${APPEAL_PATH}${encodeURIComponent(token)}` };
}

export type AppealNoticeMessage = { subject: string; text: string; html: string };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

/** The enforcement notice: states the decision, the reason, the 14-day deadline and the single-use appeal link. */
export function buildAppealNoticeEmail(input: { kind: ModerationDecisionKind; reason: string; deadlineAt: Date; appealUrl: string }): AppealNoticeMessage {
  const label = APPEAL_DECISION_LABELS[input.kind];
  const deadline = input.deadlineAt.toISOString().slice(0, 10);
  const subject = `Your skipwait.me account: ${label.toLowerCase()} — you can appeal within 14 days`;
  const text = [
    `A decision was made on your skipwait.me account: ${label}.`,
    "",
    `Reason: ${input.reason}`,
    "",
    `You can appeal this decision within 14 days, until ${deadline}.`,
    `Appeal this decision (single-use private link): ${input.appealUrl}`,
    "",
    "The link works once and only for this decision. If you do not appeal by the deadline, the decision stands.",
    "If you did not expect this notice, contact support@skipwait.me.",
  ].join("\n");
  const html = `<main style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#131311"><section style="border:1px solid #e5e5e5;border-radius:6px;padding:24px"><p style="margin:0;color:#505050;font-size:12px;font-weight:700;letter-spacing:.12em">SKIPWAIT.ME · ACCOUNT NOTICE</p><h1 style="margin:14px 0 0;font-size:22px">${escapeHtml(label)}</h1><p style="margin:14px 0 0;color:#505050;line-height:1.5">${escapeHtml(input.reason)}</p><p style="margin:14px 0 0;color:#505050;line-height:1.5">You can appeal this decision within 14 days, until ${escapeHtml(deadline)}.</p><a href="${escapeHtml(input.appealUrl)}" style="display:block;margin-top:22px;border-radius:6px;background:#131311;padding:14px;color:#f4f4f1;text-align:center;font-weight:700;text-decoration:none">Appeal this decision</a><p style="margin:14px 0 0;color:#505050;line-height:1.5">The link works once and only for this decision.</p></section></main>`;
  return { subject, text, html };
}

export type AppealAnswerMessage = { subject: string; text: string };

/** The one answer emailed to the person after an administrator decides an appeal. */
export function buildAppealAnswerEmail(input: { kind: ModerationDecisionKind; outcome: AppealOutcome; note: string }): AppealAnswerMessage {
  const label = APPEAL_DECISION_LABELS[input.kind];
  const outcomeLine = input.outcome === "overturned" ? "Your appeal was successful. The decision has been overturned." : "Your appeal was reviewed and the decision stands.";
  const subject = `Your skipwait.me appeal: ${input.outcome === "overturned" ? "overturned" : "upheld"}`;
  const text = [
    `Decision: ${label}`,
    `Outcome: ${input.outcome === "overturned" ? "Overturned" : "Upheld"}`,
    "",
    outcomeLine,
    "",
    `Answer from the reviewer: ${input.note}`,
    "",
    "This is the final answer for this appeal. If you have new information, contact support@skipwait.me.",
  ].join("\n");
  return { subject, text };
}

export type AppealEmailSender = (input: TransactionalEmailInput) => Promise<{ sent: boolean }>;

/** Sends the notice email; returns whether the provider accepted it. Failures are visible, never thrown at the caller. */
export async function sendAppealNotice(to: string, input: { kind: ModerationDecisionKind; reason: string; deadlineAt: Date; appealUrl: string }, sendEmail: AppealEmailSender = sendTransactionalEmail): Promise<{ sent: boolean }> {
  try {
    const result = await sendEmail({ to, ...buildAppealNoticeEmail(input) });
    return { sent: Boolean(result.sent) };
  } catch { return { sent: false }; }
}

export type IssueDecisionNotifyInput = { userId: number; kind: ModerationDecisionKind; reason: string; reportId?: number | null; issuedByUserId?: number | null };
export type IssueDecisionNotifyResult = { decisionId: number; deadlineAt: Date; noticeSent: boolean; tokenHash: string };

/**
 * Issues one enforcement decision and sends its notice email (falling back to an
 * in-app notice when the address is missing or the provider refuses). A notice
 * failure never hides the decision: the result says noticeSent false and the
 * caller records it. Never throws on delivery; throws only when the decision
 * itself cannot be recorded.
 */
export async function issueModerationDecisionAndNotify(
  input: IssueDecisionNotifyInput,
  options: {
    database?: AppealsDatabase; now?: Date; origin?: string; token?: string;
    deliverEmail?: AppealEmailSender;
    getUserEmailById?: (userId: number) => Promise<string | null | undefined>;
    createNotification?: (userId: number, title: string, body: string) => Promise<unknown>;
  } = {},
): Promise<IssueDecisionNotifyResult> {
  const issued = await issueModerationDecision(
    { userId: input.userId, kind: input.kind, reason: input.reason, ...(input.reportId ? { reportId: input.reportId } : {}) },
    { database: options.database, now: options.now, origin: options.origin, token: options.token, issuedByUserId: input.issuedByUserId ?? null },
  );
  let email: string | null = null;
  try {
    if (options.getUserEmailById) email = (await options.getUserEmailById(input.userId)) ?? null;
    else { const db = options.database ?? await getDb(); if (db) { const row = (await db.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1))[0]; email = row?.email ?? null; } }
  } catch { email = null; }
  const noticeSent = email ? (await sendAppealNotice(email, { kind: input.kind, reason: input.reason, deadlineAt: issued.appealDeadlineAt, appealUrl: issued.appealUrl }, options.deliverEmail)).sent : false;
  if (!noticeSent) {
    try { await options.createNotification?.(input.userId, "Account notice", `A ${APPEAL_DECISION_LABELS[input.kind].toLowerCase()} was recorded on your account.`); } catch { /* the decision stands; the failure is visible through noticeSent */ }
  }
  return { decisionId: issued.decisionId, deadlineAt: issued.appealDeadlineAt, noticeSent, tokenHash: hashToken(issued.token) };
}

type DecisionChainRow = {
  decision: typeof moderationDecisions.$inferSelect;
  appeal: typeof moderationAppeals.$inferSelect | null;
  answer: typeof moderationAppealAnswers.$inferSelect | null;
};

async function loadDecisionChainByToken(tokenHash: string, database?: AppealsDatabase, lock = false): Promise<DecisionChainRow | null> {
  const db = database ?? await getDb();
  if (!db) return null;
  const decisionQuery = db.select().from(moderationDecisions).where(eq(moderationDecisions.noticeTokenHash, tokenHash)).limit(1);
  const decision = (lock ? await decisionQuery.for("update") : await decisionQuery)[0];
  if (!decision) return null;
  const appeal = (await db.select().from(moderationAppeals).where(eq(moderationAppeals.decisionId, decision.id)).limit(1))[0] ?? null;
  const answer = appeal ? (await db.select().from(moderationAppealAnswers).where(eq(moderationAppealAnswers.appealId, appeal.id)).limit(1))[0] ?? null : null;
  return { decision, appeal, answer };
}

export type AppealResolution = {
  status: "invalid" | "open" | "expired" | "submitted" | "answered";
  decisionId?: number;
  userId?: number;
  preview?: ModerationAppealPreview;
};

const asDate = (value: Date | string): Date => value instanceof Date ? value : new Date(value);

function previewOf(chain: DecisionChainRow, now: Date): ModerationAppealPreview {
  const { decision, appeal, answer } = chain;
  const issuedAt = asDate(decision.issuedAt);
  const deadlineAt = asDate(decision.appealDeadlineAt);
  const window = appealWindowState(issuedAt, now);
  const status: ModerationAppealPreview["status"] = answer ? "answered" : appeal ? "submitted" : window === "expired" ? "expired" : "open";
  return {
    status,
    decisionKind: decision.kind,
    reason: decision.reason,
    issuedAt: issuedAt.toISOString(),
    deadlineAt: deadlineAt.toISOString(),
    canSubmit: status === "open",
    ...(appeal ? { submittedAt: asDate(appeal.submittedAt).toISOString() } : {}),
    ...(answer ? {
      outcome: answer.outcome,
      answerNote: answer.note,
      answeredAt: asDate(answer.answeredAt).toISOString(),
    } : {}),
  };
}

/** Reads the appeal behind a notice token for the appeal page. The token is the credential. */
export async function resolveAppealToken(rawToken: unknown, options: { database?: AppealsDatabase; now?: Date } = {}): Promise<AppealResolution> {
  const token = normalizeAppealToken(rawToken);
  if (!token) return { status: "invalid" };
  const chain = await loadDecisionChainByToken(hashToken(token), options.database);
  if (!chain) return { status: "invalid" };
  const preview = previewOf(chain, options.now ?? new Date());
  return { status: preview.status, decisionId: chain.decision.id, userId: chain.decision.userId, preview };
}

/** True when the signed-in viewer is the decision's person; the person is compared across every login of the same canonical person. */
export async function viewerIsDecisionPerson(decisionUserId: number, viewerUserId: number, database?: AppealsDatabase): Promise<boolean> {
  if (decisionUserId === viewerUserId) return true;
  const db = database ?? await getDb();
  if (!db) return false;
  const rows = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users).where(inArray(users.id, [decisionUserId, viewerUserId]));
  const decisionPerson = rows.find(row => row.id === decisionUserId)?.canonicalPersonId ?? null;
  const viewerPerson = rows.find(row => row.id === viewerUserId)?.canonicalPersonId ?? null;
  return decisionPerson !== null && viewerPerson !== null && decisionPerson === viewerPerson;
}

export type SubmitAppealResult =
  | { status: "submitted"; appealId: number; submittedAt: Date; userId: number }
  | { status: "invalid" }
  | { status: "expired"; deadlineAt: Date }
  | { status: "already_submitted"; appealId: number; submittedAt: Date };

/**
 * Submits the one appeal for a decision. The transaction locks the decision row,
 * re-checks the 14-day window from the immutable issuedAt and inserts the appeal
 * under the unique decisionId key; a raced second submission is already_submitted.
 */
export async function submitModerationAppeal(rawToken: unknown, statement: string, options: { database?: AppealsDatabase; now?: Date } = {}): Promise<SubmitAppealResult> {
  const token = normalizeAppealToken(rawToken);
  if (!token) return { status: "invalid" };
  const db = options.database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  const now = options.now ?? new Date();
  const tokenHash = hashToken(token);
  return db.transaction(async tx => {
    const decision = (await tx.select().from(moderationDecisions).where(eq(moderationDecisions.noticeTokenHash, tokenHash)).limit(1).for("update"))[0];
    if (!decision) return { status: "invalid" as const };
    const issuedAt = asDate(decision.issuedAt);
    const existing = (await tx.select().from(moderationAppeals).where(eq(moderationAppeals.decisionId, decision.id)).limit(1))[0];
    if (existing) return { status: "already_submitted" as const, appealId: existing.id, submittedAt: asDate(existing.submittedAt) };
    if (appealWindowState(issuedAt, now) === "expired") return { status: "expired" as const, deadlineAt: appealDeadlineAt(issuedAt) };
    try {
      const inserted = await tx.insert(moderationAppeals).values({ decisionId: decision.id, userId: decision.userId, statement, submittedAt: now });
      const appealId = Number(inserted[0]?.insertId);
      await tx.insert(operationalActivityLogs).values({
        actorUserId: decision.userId,
        action: "moderation.appeal_submitted",
        outcome: "success",
        resourceType: "moderation_appeal",
        resourceId: String(appealId),
        metadata: JSON.stringify({ decisionId: decision.id, decisionKind: decision.kind }),
      });
      return { status: "submitted" as const, appealId, submittedAt: now, userId: decision.userId };
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const raced = (await tx.select().from(moderationAppeals).where(eq(moderationAppeals.decisionId, decision.id)).limit(1))[0];
        if (raced) return { status: "already_submitted" as const, appealId: raced.id, submittedAt: asDate(raced.submittedAt) };
      }
      throw error;
    }
  });
}

// ---- the existing admin approval queue integration ----

export type ModerationAppealQueueItem = {
  kind: "moderation_appeal";
  id: number;
  status: "pending" | "under_review" | "approved" | "declined";
  companyDomain: string;
  createdAt: Date;
  updatedAt: Date;
  summary: string;
  meta: {
    decisionKind: ModerationDecisionKind;
    decisionReason: string;
    statement: string;
    userEmail: string | null;
    issuedAt: Date;
    deadlineAt: Date;
    submittedAt: Date;
    outcome: AppealOutcome | null;
    answerNote: string | null;
    answeredAt: Date | null;
    emailStatus: string | null;
    reportId: number | null;
  };
};

/** Appeals waiting for an answer or already answered, newest first, shaped like the approval queue's rows. */
export async function listModerationAppealQueue(limit: number = 100, database?: AppealsDatabase): Promise<ModerationAppealQueueItem[]> {
  const db = database ?? await getDb();
  if (!db) return [];
  const safeLimit = Math.max(1, Math.min(250, Math.floor(limit)));
  const rows = await db.select({
    appealId: moderationAppeals.id, statement: moderationAppeals.statement, submittedAt: moderationAppeals.submittedAt,
    decisionId: moderationDecisions.id, kind: moderationDecisions.kind, reason: moderationDecisions.reason,
    issuedAt: moderationDecisions.issuedAt, deadlineAt: moderationDecisions.appealDeadlineAt, reportId: moderationDecisions.reportId,
    userEmail: users.email,
    outcome: moderationAppealAnswers.outcome, answerNote: moderationAppealAnswers.note, answeredAt: moderationAppealAnswers.answeredAt, emailStatus: moderationAppealAnswers.emailStatus,
  }).from(moderationAppeals)
    .innerJoin(moderationDecisions, eq(moderationDecisions.id, moderationAppeals.decisionId))
    .innerJoin(users, eq(users.id, moderationAppeals.userId))
    .leftJoin(moderationAppealAnswers, eq(moderationAppealAnswers.appealId, moderationAppeals.id))
    .orderBy(desc(moderationAppeals.submittedAt)).limit(safeLimit);
  return rows.map(row => {
    const status = appealQueueStatus({ submittedAt: row.submittedAt, outcome: row.outcome });
    const statement = row.statement.trim();
    return {
      kind: "moderation_appeal" as const,
      id: row.appealId,
      status,
      companyDomain: "",
      createdAt: row.submittedAt,
      updatedAt: row.answeredAt ?? row.submittedAt,
      summary: statement.length > 220 ? `${statement.slice(0, 220)}…` : statement,
      meta: {
        decisionKind: row.kind,
        decisionReason: row.reason,
        statement: row.statement,
        userEmail: row.userEmail ?? null,
        issuedAt: row.issuedAt,
        deadlineAt: row.deadlineAt,
        submittedAt: row.submittedAt,
        outcome: row.outcome ?? null,
        answerNote: row.answerNote ?? null,
        answeredAt: row.answeredAt ?? null,
        emailStatus: row.emailStatus ?? null,
        reportId: row.reportId ?? null,
      },
    };
  });
}

/** Merges appeal rows beside the existing queue rows, newest activity first, capped to the queue's limit. */
export function mergeApprovalQueue(base: readonly unknown[], appeals: readonly ModerationAppealQueueItem[], limit: number): unknown[] {
  const time = (value: unknown) => {
    if (value instanceof Date) return value.getTime();
    if (typeof value === "string") { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : 0; }
    return 0;
  };
  const rowTime = (row: unknown) => {
    if (typeof row !== "object" || row === null) return 0;
    const record = row as { updatedAt?: unknown; createdAt?: unknown };
    return time(record.updatedAt ?? record.createdAt);
  };
  return [...base, ...appeals].sort((a, b) => rowTime(b) - rowTime(a)).slice(0, Math.max(1, Math.min(250, Math.floor(limit))));
}

export type ResolveAppealResult = { kind: "moderation_appeal"; id: number; status: "approved" | "declined"; outcome: AppealOutcome; emailStatus: string };

export class AppealAlreadyResolvedError extends Error {
  constructor() { super("This record was already resolved"); this.name = "AppealAlreadyResolvedError"; }
}
export class AppealNotFoundError extends Error {
  constructor() { super("This appeal could not be found"); this.name = "AppealNotFoundError"; }
}

/**
 * Records the one answer to an appeal: approved overturns the decision, rejected
 * upholds it. The note is required (it is the answer emailed to the person). The
 * answer row is inserted under the unique appealId key; a raced second answer is
 * refused as already resolved. Email delivery is attempted once and its outcome
 * is stored on the answer row; recording an answer never changes the account.
 */
export async function resolveModerationAppeal(
  adminUserId: number,
  appealId: number,
  decision: "approved" | "rejected",
  note: string | undefined,
  options: {
    database?: AppealsDatabase;
    now?: Date;
    deliverEmail?: AppealEmailSender;
  } = {},
): Promise<ResolveAppealResult> {
  const parsedNote = moderationAppealAnswerSchema.safeParse({ note });
  if (!parsedNote.success) throw new Error(parsedNote.error.issues[0]?.message ?? "Write the answer that will be emailed to the person.");
  const answerNote = parsedNote.data.note.slice(0, APPEAL_ANSWER_MAX);
  const db = options.database ?? await getDb();
  if (!db) throw new Error("Database unavailable");
  const now = options.now ?? new Date();
  const outcome = appealOutcomeForDecision(decision);
  const staged = await db.transaction(async tx => {
    const appeal = (await tx.select().from(moderationAppeals).where(eq(moderationAppeals.id, appealId)).limit(1).for("update"))[0];
    if (!appeal) throw new AppealNotFoundError();
    const existing = (await tx.select().from(moderationAppealAnswers).where(eq(moderationAppealAnswers.appealId, appealId)).limit(1))[0];
    if (existing) throw new AppealAlreadyResolvedError();
    const decisionRow = (await tx.select({ kind: moderationDecisions.kind }).from(moderationDecisions).where(eq(moderationDecisions.id, appeal.decisionId)).limit(1))[0];
    if (!decisionRow) throw new AppealNotFoundError();
    try {
      await tx.insert(moderationAppealAnswers).values({ appealId, outcome, note: answerNote, answeredByUserId: adminUserId, answeredAt: now, emailStatus: "pending", emailedAt: null });
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new AppealAlreadyResolvedError();
      throw error;
    }
    await tx.insert(operationalActivityLogs).values({
      actorUserId: adminUserId,
      action: "moderation.appeal_answered",
      outcome: "success",
      resourceType: "moderation_appeal",
      resourceId: String(appealId),
      metadata: JSON.stringify({ outcome, decisionKind: decisionRow.kind }),
    });
    const recipient = (await tx.select({ email: users.email }).from(users).where(eq(users.id, appeal.userId)).limit(1))[0];
    return { kind: decisionRow.kind, recipientEmail: recipient?.email ?? null };
  });
  const status = decision === "approved" ? "approved" as const : "declined" as const;
  let emailStatus: string = staged.recipientEmail ? "failed" : "no_email";
  if (staged.recipientEmail) {
    const message = buildAppealAnswerEmail({ kind: staged.kind, outcome, note: answerNote });
    const deliver = options.deliverEmail ?? sendTransactionalEmail;
    try {
      const sent = await deliver({ to: staged.recipientEmail, ...message });
      emailStatus = sent.sent ? "sent" : "failed";
    } catch { emailStatus = "failed"; }
    await db.update(moderationAppealAnswers).set({ emailStatus, ...(emailStatus === "sent" ? { emailedAt: now } : {}) }).where(eq(moderationAppealAnswers.appealId, appealId));
  }
  return { kind: "moderation_appeal", id: appealId, status, outcome, emailStatus };
}

// ---- routes ----

type Account = { id: number; role?: string };
type Identity = { account: Account };

export type AppealRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void> | void;
  /** The public origin for the notice link; always the configured origin, never a request Host. */
  originOf?: (req: Request) => string;
  /** Test seams. */
  database?: AppealsDatabase;
  now?: () => Date;
  deliverEmail?: AppealEmailSender;
  getUserEmailById?: (userId: number) => Promise<string | null | undefined>;
  createNotification?: (userId: number, title: string, body: string) => Promise<unknown>;
  /** Whether a token holder can reach the appeal without a session (always true; a suspended person has no session). */
  publicAppeal?: boolean;
};

function defaultOrigin(req: Request): string {
  const configured = process.env.PUBLIC_BASE_URL || process.env.WORKOS_REDIRECT_URI;
  if (configured) { try { return new URL(configured).origin; } catch { /* fall through */ } }
  if (process.env.NODE_ENV === "production") return "https://skipwait.me";
  return `${req.protocol}://${req.get("host") ?? "localhost"}`;
}

export function registerAppealRoutes(app: Express, deps: AppealRouteDeps): void {
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void Promise.resolve(deps.recordActivity?.(input)).catch(() => undefined); };
  const nowOf = deps.now ?? (() => new Date());

  // Admin issues one enforcement decision; the notice email carries the single-use "Appeal this decision" link.
  app.post("/api/admin/moderation-decisions", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const parsed = moderationDecisionInputSchema.safeParse(body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Send the person, the kind of decision and the reason." });
      const issued = await issueModerationDecisionAndNotify({ ...parsed.data, issuedByUserId: identity.account.id }, {
        database: deps.database, now: nowOf(), origin: (deps.originOf ?? defaultOrigin)(req),
        deliverEmail: deps.deliverEmail, getUserEmailById: deps.getUserEmailById, createNotification: deps.createNotification,
      });
      record({ actorUserId: identity.account.id, action: "moderation.decision_issued", outcome: issued.noticeSent ? "success" : "failure", resourceType: "moderation_decision", resourceId: issued.decisionId, metadata: { kind: parsed.data.kind, noticeSent: issued.noticeSent } });
      res.set("Cache-Control", "private, no-store");
      res.status(201).json({
        decision: { id: issued.decisionId, userId: parsed.data.userId, kind: parsed.data.kind, appealDeadlineAt: issued.deadlineAt.toISOString() },
        notice: { sent: issued.noticeSent },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this decision";
      res.status(/could not be found/i.test(message) ? 404 : /send the person|reason|kind|invalid/i.test(message) ? 400 : 500).json({ error: /database/i.test(message) ? "We could not record this decision" : message });
    }
  });

  // Public preview by notice token. No session is required: a suspended person's session is refused everywhere.
  app.get("/api/appeals/:token", async (req, res) => {
    try {
      const token = normalizeAppealToken(req.params.token);
      if (!token) return res.status(404).json({ status: "invalid", error: "This appeal link is not valid." });
      const identity = await deps.resolveIdentity(req);
      const resolved = await resolveAppealToken(token, { database: deps.database, now: nowOf() });
      res.set("Cache-Control", "private, no-store");
      if (resolved.status === "invalid" || !resolved.preview || !resolved.userId) return res.status(404).json({ status: "invalid", error: "This appeal link is not valid." });
      if (identity && !(await viewerIsDecisionPerson(resolved.userId, identity.account.id, deps.database))) {
        return res.status(403).json({ error: "This appeal link belongs to a different account." });
      }
      res.json({ appeal: resolved.preview });
    } catch { res.status(500).json({ error: "We could not open this appeal link right now." }); }
  });

  // The one appeal for a decision. Works for a restricted or suspended person (token only).
  app.post("/api/appeals/:token", async (req, res) => {
    try {
      const token = normalizeAppealToken(req.params.token);
      if (!token) return res.status(404).json({ status: "invalid", error: "This appeal link is not valid." });
      const identity = await deps.resolveIdentity(req);
      const resolved = await resolveAppealToken(token, { database: deps.database, now: nowOf() });
      if (resolved.status === "invalid" || !resolved.userId) return res.status(404).json({ status: "invalid", error: "This appeal link is not valid." });
      if (identity && !(await viewerIsDecisionPerson(resolved.userId, identity.account.id, deps.database))) {
        return res.status(403).json({ error: "This appeal link belongs to a different account." });
      }
      const parsed = moderationAppealSubmissionSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Write your appeal in the box." });
      const statement = parsed.data.statement.slice(0, APPEAL_STATEMENT_MAX);
      const result = await submitModerationAppeal(token, statement, { database: deps.database, now: nowOf() });
      if (result.status === "invalid") return res.status(404).json({ status: "invalid", error: "This appeal link is not valid." });
      if (result.status === "expired") return res.status(409).json({ status: "expired", error: "The 14-day appeal window has closed." });
      if (result.status === "already_submitted") return res.status(409).json({ status: "submitted", error: "Your appeal was already submitted." });
      record({ actorUserId: result.userId, action: "moderation.appeal_submitted", outcome: "success", resourceType: "moderation_appeal", resourceId: result.appealId });
      return res.status(201).json({ ok: true, appeal: { status: "submitted", submittedAt: result.submittedAt.toISOString() } });
    } catch { res.status(500).json({ error: "We could not submit this appeal right now." }); }
  });

  // Admin answer in the existing approval queue. Registered before the generic queue decision route so this path wins.
  app.post("/api/admin/approval-queue/moderation_appeal/:id/decision", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const appealId = Number(req.params.id);
      if (!Number.isInteger(appealId) || appealId <= 0) return res.status(400).json({ error: "Invalid record reference" });
      const decision = (req.body ?? {}).decision;
      if (decision !== "approved" && decision !== "rejected") return res.status(400).json({ error: "Choose approve or reject for this record" });
      const note = typeof (req.body ?? {}).note === "string" ? String((req.body ?? {}).note).trim() : "";
      const result = await resolveModerationAppeal(identity.account.id, appealId, decision, note, {
        database: deps.database, now: nowOf(), deliverEmail: deps.deliverEmail,
      });
      record({ actorUserId: identity.account.id, action: `admin.approval_${decision}`, outcome: "success", resourceType: "moderation_appeal", resourceId: appealId, metadata: { decision, note } });
      res.json({ ok: true, status: result.status, decision, outcome: result.outcome, emailStatus: result.emailStatus });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this approval decision";
      const already = error instanceof AppealAlreadyResolvedError || /already resolved/i.test(message);
      const missing = error instanceof AppealNotFoundError || /could not be found/i.test(message);
      res.status(already ? 409 : missing ? 404 : /write the answer|choose approve|invalid/i.test(message) ? 400 : 500).json({ error: already ? "This record was already resolved" : missing ? "This appeal could not be found" : message });
    }
  });
}
