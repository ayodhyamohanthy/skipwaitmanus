import { createHash } from "node:crypto";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import type { Express, Request } from "express";
import { jobs, messages, notifications, profiles, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import {
  INSIDER_PREP_NOTE_ENABLED, INSIDER_PREP_NOTE_PATH, insiderPrepNoteParamsSchema,
  insiderPrepNoteQuerySchema, insiderPrepNoteReadSchema, insiderPrepNoteRequestSchema,
  insiderPrepNoteSendSchema, renderInsiderPrepNote,
  type InsiderPrepNoteInput, type InsiderPrepNoteRead, type InsiderPrepNoteSend,
} from "../shared/insiderPrepNote";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { isSandboxSeeker } from "../shared/sandboxRequests";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { selectBlockedCounterparts } from "./blockedPairs";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { getDb } from "./db";
import type { LedgerTx } from "./creditLedger";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import { isReferrerDocumentAccessStatus } from "./referrerDocumentAccess";
import { defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { sandboxAllowsReferrerAction } from "./sandboxAccess";
import { captureServerError } from "./sentry";

type Transaction = LedgerTx;
type PrepFailure = "not_available" | "already_sent" | "rate_limited";
export class InsiderPrepNoteError extends Error {
  constructor(readonly code: PrepFailure) { super(code); }
}
export interface InsiderPrepNoteStore {
  read(userId: number, requestId: number): Promise<InsiderPrepNoteRead>;
  send(userId: number, requestId: number, input: InsiderPrepNoteInput): Promise<InsiderPrepNoteSend>;
}

/** Request locking serializes sends/replays and the existing hand-back/step-back transitions. */
async function authorizedContext(tx: Transaction, userId: number, requestId: number) {
  const [request] = await tx.select({
    id: referralRequests.id, seekerId: referralRequests.jobSeekerId,
    referrerId: referralRequests.referrerId, status: referralRequests.status, companyDomain: jobs.company,
  }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(eq(referralRequests.id, requestId)).limit(1).for("update");
  if (!request || request.referrerId !== userId || !isReferrerDocumentAccessStatus(request.status)) {
    throw new InsiderPrepNoteError("not_available");
  }
  const [profile] = await tx.select({
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
    workEmailVerifiedAt: profiles.workEmailVerifiedAt,
  }).from(profiles).where(eq(profiles.userId, userId)).limit(1).for("update");
  // PREP-note-referrer-404: the same authority that accepted the request and opens its conversation. D-393 (a): only the
  // demo referrer acts on a sandbox request, as the verified employee of whatever company it names, and never on a real
  // one; a real request needs a verified employee of the company's listed domain family, as review checks it.
  const people = await tx.select({ id: users.id, email: users.email }).from(users)
    .where(inArray(users.id, [userId, request.seekerId]));
  const emailOf = (id: number) => people.find(person => person.id === id)?.email;
  const seekerEmail = emailOf(request.seekerId);
  if (!sandboxAllowsReferrerAction(emailOf(userId), seekerEmail)) throw new InsiderPrepNoteError("not_available");
  if (!isSandboxSeeker(seekerEmail)) {
    const { domains } = await resolveListedCompanyDomainFamily(tx, request.companyDomain);
    if (!profile || !isVerifiedEmployeeOfCompany(profile, domains)) throw new InsiderPrepNoteError("not_available");
  }
  // Only the latest acceptance epoch counts; an old self-acceptance cannot authorize a later admin approval.
  const [acceptance] = await tx.select({ id: referralTransitionEvents.id, actorUserId: referralTransitionEvents.actorUserId })
    .from(referralTransitionEvents).where(and(eq(referralTransitionEvents.referralRequestId, requestId),
      eq(referralTransitionEvents.resultingStatus, "approved")))
    .orderBy(desc(referralTransitionEvents.id)).limit(1).for("update");
  if (!acceptance || acceptance.actorUserId !== userId || (await selectBlockedCounterparts(tx, userId, [request.seekerId])).size) {
    throw new InsiderPrepNoteError("not_available");
  }
  return { seekerId: request.seekerId, key: `insider-prep:${requestId}:${acceptance.id}` };
}

function storedNote(tx: Transaction, userId: number, requestId: number, key: string) {
  return tx.select({ messageId: messages.id, body: messages.body, fingerprint: messages.requestFingerprint })
    .from(messages).where(and(eq(messages.senderId, userId), eq(messages.referralRequestId, requestId),
      eq(messages.idempotencyKey, key))).limit(1).for("update");
}

export async function loadInsiderPrepNoteStore(): Promise<InsiderPrepNoteStore | null> {
  const database = await getDb();
  if (!database) return null;
  return {
    read: (userId, requestId) => database.transaction(async tx => {
      const context = await authorizedContext(tx, userId, requestId);
      const [note] = await storedNote(tx, userId, requestId, context.key);
      return insiderPrepNoteReadSchema.parse({ note: note ? { messageId: note.messageId, body: note.body } : null });
    }),
    send: async (userId, requestId, rawInput) => {
      const input = insiderPrepNoteRequestSchema.parse(rawInput);
      const body = renderInsiderPrepNote(input);
      const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      return database.transaction(async tx => {
        const context = await authorizedContext(tx, userId, requestId);
        const [prior] = await storedNote(tx, userId, requestId, context.key);
        if (prior) {
          if (prior.fingerprint !== fingerprint || prior.body !== body) throw new InsiderPrepNoteError("already_sent");
          return insiderPrepNoteSendSchema.parse({ note: { messageId: prior.messageId, body: prior.body }, replayed: true });
        }
        const now = new Date();
        const [recent] = await tx.select({ total: count() }).from(messages)
          .where(and(eq(messages.senderId, userId), gte(messages.createdAt, new Date(now.getTime() - 3_600_000))));
        if (!recent || recent.total >= 30) throw new InsiderPrepNoteError("rate_limited");
        const result = await tx.insert(messages).values({
          senderId: userId, recipientId: context.seekerId, referralRequestId: requestId,
          body, idempotencyKey: context.key, requestFingerprint: fingerprint, createdAt: now,
        });
        await tx.insert(notifications).values({
          userId: context.seekerId, category: "message", kind: "message_new", eventKey: context.key,
          title: "Interview prep from your referrer",
          body: "An optional prep note is in your private referral conversation.", createdAt: now,
        });
        return insiderPrepNoteSendSchema.parse({ note: { messageId: Number(result[0].insertId), body }, replayed: false });
      });
    },
  };
}

export type InsiderPrepNoteRouteDeps = {
  resolveIdentity(req: Request): Promise<GateIdentity | undefined>;
  enabled?: () => boolean;
  store?: () => Promise<InsiderPrepNoteStore | null>;
  gate?: ReferrerSessionGateDeps;
};

export function registerInsiderPrepNoteRoutes(app: Express, deps: InsiderPrepNoteRouteDeps): void {
  const enabled = deps.enabled ?? (() => INSIDER_PREP_NOTE_ENABLED);
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = () => gate ??= deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps();
  for (const method of ["get", "post"] as const) app[method](INSIDER_PREP_NOTE_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ code: "not_found", error: "Not found" });
    if (method === "post" && !isTrustedAuthPost(req)) {
      return res.status(403).json({ code: "forbidden_origin", error: "Use SkipWait to send this prep note." });
    }
    try {
      const params = insiderPrepNoteParamsSchema.safeParse(req.params);
      const content = method === "post" ? insiderPrepNoteRequestSchema.safeParse(req.body) : null;
      if (!params.success || !insiderPrepNoteQuerySchema.safeParse(req.query).success || (content && !content.success)) {
        return res.status(400).json({ code: "invalid_input", error: "Check the prep note and confirm it contains no confidential material." });
      }
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ code: "sign_in_required", error: "Sign in with your work email to continue." });
      if (!await referrerSessionPasses(req, identity, await loadGate())) return res.status(403).json(workEmailCodeRequiredBody());
      const store = await (deps.store ?? loadInsiderPrepNoteStore)();
      if (!store) throw new Error("Prep store unavailable");
      if (content?.success) {
        const sent = insiderPrepNoteSendSchema.parse(await store.send(identity.account.id, params.data.requestId, content.data));
        return res.status(sent.replayed ? 200 : 201).json(sent);
      }
      return res.json(insiderPrepNoteReadSchema.parse(await store.read(identity.account.id, params.data.requestId)));
    } catch (error) {
      if (error instanceof InsiderPrepNoteError) {
        if (error.code === "not_available") return res.status(404).json({ code: error.code, error: "This private prep note is not available." });
        if (error.code === "already_sent") return res.status(409).json({ code: error.code, error: "A prep note was already sent. Open the private conversation to read it." });
        res.set("Retry-After", "3600");
        return res.status(429).json({ code: error.code, error: "You're sending messages too quickly. Try again later." });
      }
      // Never forward driver SQL, note text, identity, session proof or a resource URL.
      console.error("[InsiderPrepNote] unavailable", { reason: "operation_failed" });
      captureServerError(new Error("Insider prep note unavailable"), { area: "insider_prep_note", reason: "operation_failed" });
      res.locals.errorReported = true;
      return res.status(503).json({ code: "unavailable", error: "We could not confirm this prep note. Retry the same note; it will not be sent twice." });
    }
  });
}
