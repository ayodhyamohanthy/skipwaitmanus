// OUTCOME-capture (D-558, packet docs/plans/FEATURE-map-gaps.md): the timed, consented one-tap
// "any news?" sweep after Referred. It reads referred requests, decides each participant's due
// milestone with the pure shared contract (14/30/60 days, stop at the first reported outcome,
// D-060 one prompt per person per UTC day), claims the prompt idempotently through the durable
// notifications eventKey, and sends one transactional email with the direct link when the person
// has an email. Answers stay private: the one-tap component writes the existing private outcome
// report and never shares with the partner or company unless the person opts in there.
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { jobs, notifications, referralOutcomeReports, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import {
  OUTCOME_CAPTURE_KIND, decideOutcomeCapture, outcomeCaptureMilestoneFromEventKey,
  outcomeCaptureReportedValueSchema, type OutcomeCaptureCandidate, type OutcomeCapturePrompt, type OutcomeCaptureRole,
} from "../shared/outcomeCapture";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { getDb } from "./db";
import { sendTransactionalEmail } from "./emailDelivery";
import { resolveReferralOutcomeEpoch } from "./referralOutcomeEligibility";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

const REFERRED_STATUSES = ["intro_made", "interview", "offer"] as const;
const MAX_REQUESTS_PER_RUN = 200;

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type OutcomeCaptureDeps = {
  getDb?: typeof getDb;
  sendEmail?: (input: { to: string; subject: string; text: string }) => Promise<{ sent: boolean }>;
  now?: () => number;
  origin?: () => string;
  /** Test seams; production reads the real tables. */
  listCandidates?: (now: Date) => Promise<readonly OutcomeCaptureCandidate[]>;
  claimPrompt?: (candidate: OutcomeCaptureCandidate, prompt: OutcomeCapturePrompt, now: Date) => Promise<boolean>;
  emailFor?: (userId: number) => Promise<string | null>;
};

async function loadCandidates(db: Db, now: Date): Promise<OutcomeCaptureCandidate[]> {
  const requests = await db.select({
    id: referralRequests.id, jobId: referralRequests.jobId, jobSeekerId: referralRequests.jobSeekerId,
    referrerId: referralRequests.referrerId, status: referralRequests.status,
  }).from(referralRequests)
    .where(inArray(referralRequests.status, [...REFERRED_STATUSES]))
    .limit(MAX_REQUESTS_PER_RUN);
  const candidates: OutcomeCaptureCandidate[] = [];
  for (const request of requests) {
    if (request.referrerId === null) continue;
    const events = await db.select({
      id: referralTransitionEvents.id, action: referralTransitionEvents.action,
      resultingStatus: referralTransitionEvents.resultingStatus, actorUserId: referralTransitionEvents.actorUserId,
      createdAt: referralTransitionEvents.createdAt,
    }).from(referralTransitionEvents)
      .where(eq(referralTransitionEvents.referralRequestId, request.id))
      .orderBy(asc(referralTransitionEvents.id));
    const epoch = resolveReferralOutcomeEpoch(events);
    if (!epoch || epoch.acceptedReferrerUserId !== request.referrerId) continue;
    const referredEvent = events.find(event => event.id > epoch.acceptEventId
      && (event.action === "seeker_confirmed_referred" || (event.action === "progress" && event.resultingStatus === "intro_made")));
    if (!referredEvent) continue;
    const referredAt = referredEvent.createdAt instanceof Date ? referredEvent.createdAt : new Date(referredEvent.createdAt);
    if (!Number.isFinite(referredAt.getTime())) continue;
    const [job] = await db.select({
      company: jobs.company, title: jobs.title, referralRoleTitle: jobs.referralRoleTitle,
    }).from(jobs).where(eq(jobs.id, request.jobId)).limit(1);
    const companyName = job?.company?.trim() || "your company";
    const roleTitle = job?.referralRoleTitle?.trim() || job?.title?.trim() || null;
    const reports = await db.select({
      reporterRole: referralOutcomeReports.reporterRole, value: referralOutcomeReports.value,
    }).from(referralOutcomeReports)
      .where(and(eq(referralOutcomeReports.requestId, request.id), eq(referralOutcomeReports.acceptEventId, epoch.acceptEventId)))
      .orderBy(desc(referralOutcomeReports.id));
    const latestByRole = new Map<string, string>();
    for (const report of reports) if (report.value && !latestByRole.has(report.reporterRole)) latestByRole.set(report.reporterRole, report.value);
    const participants: readonly { role: OutcomeCaptureRole; userId: number }[] = [
      { role: "seeker", userId: request.jobSeekerId },
      { role: "referrer", userId: request.referrerId },
    ];
    for (const participant of participants) {
      const [user] = await db.select({ email: users.email, suspended: users.suspended }).from(users)
        .where(eq(users.id, participant.userId)).limit(1);
      if (!user) continue;
      const notes = await db.select({ eventKey: notifications.eventKey, createdAt: notifications.createdAt }).from(notifications)
        .where(and(eq(notifications.userId, participant.userId), eq(notifications.kind, OUTCOME_CAPTURE_KIND)));
      const promptedDays: number[] = [];
      let lastPromptAt: Date | null = null;
      for (const note of notes) {
        if (note.createdAt instanceof Date && (!lastPromptAt || note.createdAt > lastPromptAt)) lastPromptAt = note.createdAt;
        if (!note.eventKey) continue;
        const day = outcomeCaptureMilestoneFromEventKey(note.eventKey, request.id, epoch.acceptEventId, participant.role);
        if (day !== null) promptedDays.push(day);
      }
      const reported = latestByRole.get(participant.role);
      const parsedReported = reported ? outcomeCaptureReportedValueSchema.safeParse(reported) : null;
      candidates.push({
        requestId: request.id, acceptEventId: epoch.acceptEventId, role: participant.role, userId: participant.userId,
        referredAt: referredAt.toISOString(), companyName, roleTitle,
        reportedValues: parsedReported?.success ? [parsedReported.data] : [],
        promptedDays, lastPromptAt: lastPromptAt ? lastPromptAt.toISOString() : null,
        emailAllowed: Boolean(user.email?.trim()) && !user.suspended, suspended: Boolean(user.suspended),
      });
    }
  }
  return candidates;
}

async function claimPromptDefault(db: Db, candidate: OutcomeCaptureCandidate, prompt: OutcomeCapturePrompt): Promise<boolean> {
  const inserted = await db.insert(notifications).values({
    userId: candidate.userId, category: candidate.role === "referrer" ? "referral" : "status", kind: OUTCOME_CAPTURE_KIND,
    title: prompt.title, body: prompt.body, eventKey: prompt.eventKey, refId: prompt.requestId,
  }).onDuplicateKeyUpdate({ set: { eventKey: prompt.eventKey } });
  return Number((inserted as unknown as [{ affectedRows?: number }])[0]?.affectedRows) === 1;
}

export function createOutcomeCaptureSweep(deps: OutcomeCaptureDeps = {}) {
  const getDbImpl = deps.getDb ?? getDb;
  const sendEmailImpl = deps.sendEmail ?? (async input => sendTransactionalEmail(input));
  const nowFn = deps.now ?? (() => Date.now());
  const originFn = deps.origin ?? (() => configuredPublicOrigin() ?? "https://skipwait.me");

  return async (context?: JobRunContext): Promise<JobRunOutput> => {
    const db = await getDbImpl();
    if (!db) return { processed: 0, failed: 0, skipped: "database unavailable" };
    const nowMs = context?.nowMs ?? nowFn();
    const now = new Date(nowMs);
    const origin = originFn();
    let candidates: readonly OutcomeCaptureCandidate[];
    try {
      candidates = deps.listCandidates ? await deps.listCandidates(now) : await loadCandidates(db, now);
    } catch (error) {
      return { processed: 0, failed: 1, firstError: error };
    }
    const claim = deps.claimPrompt ?? ((candidate, prompt) => claimPromptDefault(db, candidate, prompt));
    const emailFor = deps.emailFor ?? (async (userId: number) => {
      const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
      return user?.email?.trim() || null;
    });
    let processed = 0;
    let failed = 0;
    let firstError: unknown;
    for (const candidate of candidates) {
      try {
        const decision = decideOutcomeCapture(candidate, now, origin);
        if (decision.action === "skip") continue;
        const claimed = await claim(candidate, decision.prompt, now);
        if (!claimed) continue;
        processed += 1;
        if (!candidate.emailAllowed) continue;
        const email = await emailFor(candidate.userId);
        if (!email) continue;
        const link = `${origin.replace(/\/$/, "")}${decision.prompt.href}`;
        await sendEmailImpl({
          to: email,
          subject: decision.prompt.title,
          text: `${decision.prompt.body}\n\nOpen your private conversation: ${link}\n\nYou can answer in one tap there. SkipWait never shares your answer with the company.`,
        });
      } catch (error) {
        failed += 1;
        if (!firstError) firstError = error;
      }
    }
    return { processed, failed, ...(firstError ? { firstError } : {}) };
  };
}

export async function runOutcomeCaptureSweep(deps: OutcomeCaptureDeps = {}): Promise<JobRunOutput> {
  return createOutcomeCaptureSweep(deps)();
}
