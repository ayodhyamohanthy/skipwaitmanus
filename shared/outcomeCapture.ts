// OUTCOME-capture (D-558, packet docs/plans/FEATURE-map-gaps.md): timed, consented one-tap "any news?"
// prompts to the seeker and the referrer after Referred, so the private outcome graph fills. Pure
// schedule, cap and copy contracts; the sweep and the one-tap component use them. Nothing here
// shares an answer with the other side or the company: sharing stays the person's own choice in
// the outcome panel (D-426, D-086).
import { z } from "zod";
import type { ReferralOutcomeWrite } from "./referralOutcomes";

export const OUTCOME_CAPTURE_MILESTONES_DAYS = [14, 30, 60] as const;
export type OutcomeCaptureMilestoneDay = (typeof OUTCOME_CAPTURE_MILESTONES_DAYS)[number];
export const OUTCOME_CAPTURE_ROLES = ["seeker", "referrer"] as const;
export type OutcomeCaptureRole = (typeof OUTCOME_CAPTURE_ROLES)[number];
export const OUTCOME_CAPTURE_ANSWERS = ["interview", "offer", "hired", "no_news"] as const;
export type OutcomeCaptureAnswer = (typeof OUTCOME_CAPTURE_ANSWERS)[number];
/** A reported milestone stops the prompts; "no news yet" keeps the next timed check-in open. */
export const OUTCOME_CAPTURE_TERMINAL_ANSWERS = ["interview", "offer", "hired"] as const;
export const OUTCOME_CAPTURE_ANSWER_LABELS: Readonly<Record<OutcomeCaptureAnswer, string>> = Object.freeze({
  interview: "Interview", offer: "Offer", hired: "Hired", no_news: "No news yet",
});
/** D-060: at most one outcome-capture prompt per person per UTC day. */
export const OUTCOME_CAPTURE_DAILY_CAP = 1;
export const OUTCOME_CAPTURE_KIND = "outcome_capture";
export const OUTCOME_CAPTURE_EVENT_PREFIX = "outcome-capture:";
const DAY_MS = 86_400_000;

const signedIdSchema = z.number().int().min(1).max(2147483647);
const utcTimestampSchema = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const operationIdSchema = z.string().uuid().regex(/^[a-f0-9-]{36}$/);

export const outcomeCaptureRoleSchema = z.enum(OUTCOME_CAPTURE_ROLES);
export const outcomeCaptureMilestoneDaySchema = z.union([z.literal(14), z.literal(30), z.literal(60)]);
export const outcomeCaptureAnswerSchema = z.enum(OUTCOME_CAPTURE_ANSWERS);
export const outcomeCaptureReportedValueSchema = z.enum(["referred", "interview", "offer", "hired", "no_news"]);

export const outcomeCaptureOptionSchema = z.strictObject({
  value: outcomeCaptureAnswerSchema,
  label: z.string().min(1).max(40),
});
export type OutcomeCaptureOption = z.infer<typeof outcomeCaptureOptionSchema>;

export const outcomeCapturePromptSchema = z.strictObject({
  eventKey: z.string().min(1).max(120),
  requestId: signedIdSchema,
  acceptEventId: signedIdSchema,
  role: outcomeCaptureRoleSchema,
  milestoneDay: outcomeCaptureMilestoneDaySchema,
  dueAt: utcTimestampSchema,
  title: z.string().min(1).max(180),
  body: z.string().min(1).max(600),
  href: z.string().startsWith("/").max(200),
  options: z.array(outcomeCaptureOptionSchema).length(OUTCOME_CAPTURE_ANSWERS.length),
});
export type OutcomeCapturePrompt = z.infer<typeof outcomeCapturePromptSchema>;

/** One-tap answer contract; the component maps it to the existing private outcome write. */
export const outcomeCaptureAnswerInputSchema = z.strictObject({
  requestId: signedIdSchema,
  acceptEventId: signedIdSchema,
  role: outcomeCaptureRoleSchema,
  milestoneDay: outcomeCaptureMilestoneDaySchema,
  value: outcomeCaptureAnswerSchema,
  operationId: operationIdSchema,
});
export type OutcomeCaptureAnswerInput = z.infer<typeof outcomeCaptureAnswerInputSchema>;

/** Row shape the sweep evaluates; storage supplies current authorization facts. */
export const outcomeCaptureCandidateSchema = z.strictObject({
  requestId: signedIdSchema,
  acceptEventId: signedIdSchema,
  role: outcomeCaptureRoleSchema,
  userId: signedIdSchema,
  referredAt: utcTimestampSchema,
  companyName: z.string().min(1).max(160),
  roleTitle: z.string().max(180).nullable(),
  reportedValues: z.array(outcomeCaptureReportedValueSchema).max(20),
  promptedDays: z.array(z.number().int().min(0).max(3650)).max(20),
  lastPromptAt: utcTimestampSchema.nullable(),
  emailAllowed: z.boolean(),
  suspended: z.boolean(),
});
export type OutcomeCaptureCandidate = z.infer<typeof outcomeCaptureCandidateSchema>;

export function outcomeCaptureEventKey(requestId: number, acceptEventId: number, role: OutcomeCaptureRole, milestoneDay: OutcomeCaptureMilestoneDay): string {
  return `${OUTCOME_CAPTURE_EVENT_PREFIX}${requestId}:${acceptEventId}:${role}:${milestoneDay}`;
}

/** Milestone day parsed back from a stored event key, or null for another key. */
export function outcomeCaptureMilestoneFromEventKey(eventKey: string, requestId: number, acceptEventId: number, role: OutcomeCaptureRole): OutcomeCaptureMilestoneDay | null {
  const prefix = `${OUTCOME_CAPTURE_EVENT_PREFIX}${requestId}:${acceptEventId}:${role}:`;
  if (!eventKey.startsWith(prefix)) return null;
  const day = Number(eventKey.slice(prefix.length));
  return (OUTCOME_CAPTURE_MILESTONES_DAYS as readonly number[]).includes(day) ? day as OutcomeCaptureMilestoneDay : null;
}

export function outcomeCaptureDueAt(referredAt: Date, milestoneDay: OutcomeCaptureMilestoneDay): Date {
  return new Date(referredAt.getTime() + milestoneDay * DAY_MS);
}

export function sameUtcDay(left: Date, right: Date): boolean {
  return left.getUTCFullYear() === right.getUTCFullYear()
    && left.getUTCMonth() === right.getUTCMonth()
    && left.getUTCDate() === right.getUTCDate();
}

/** The latest due, un-prompted milestone; a missed earlier one never causes a burst. */
export function nextOutcomeCaptureMilestone(input: {
  readonly referredAt: Date;
  readonly now: Date;
  readonly reportedValues: readonly string[];
  readonly promptedDays: readonly number[];
}): OutcomeCaptureMilestoneDay | null {
  if (input.reportedValues.some(value => (OUTCOME_CAPTURE_TERMINAL_ANSWERS as readonly string[]).includes(value))) return null;
  const due = OUTCOME_CAPTURE_MILESTONES_DAYS.filter(day =>
    outcomeCaptureDueAt(input.referredAt, day).getTime() <= input.now.getTime() && !input.promptedDays.includes(day));
  return due.length > 0 ? due[due.length - 1] ?? null : null;
}

export function outcomeCapturePrompt(input: {
  readonly requestId: number;
  readonly acceptEventId: number;
  readonly role: OutcomeCaptureRole;
  readonly milestoneDay: OutcomeCaptureMilestoneDay;
  readonly referredAt: Date;
  readonly companyName: string;
  readonly roleTitle?: string | null;
  readonly origin?: string;
}): OutcomeCapturePrompt {
  const origin = (input.origin ?? "https://skipwait.me").replace(/\/$/, "");
  const company = input.companyName.trim() || "your company";
  const role = input.roleTitle?.trim() ? ` for ${input.roleTitle.trim()}` : "";
  const title = input.role === "seeker"
    ? `Any news on your referral at ${company}?`
    : `Any news on the person you referred at ${company}?`;
  const body = input.role === "seeker"
    ? `Did your referral at ${company}${role} move forward? One tap tells us. Your answer stays private unless you choose to share it.`
    : `Did the referral you made at ${company}${role} move forward? One tap tells us. Your answer stays private unless you choose to share it.`;
  return outcomeCapturePromptSchema.parse({
    eventKey: outcomeCaptureEventKey(input.requestId, input.acceptEventId, input.role, input.milestoneDay),
    requestId: input.requestId, acceptEventId: input.acceptEventId, role: input.role,
    milestoneDay: input.milestoneDay, dueAt: outcomeCaptureDueAt(input.referredAt, input.milestoneDay).toISOString(),
    title, body, href: `/conversation/${input.requestId}`,
    options: OUTCOME_CAPTURE_ANSWERS.map(value => ({ value, label: OUTCOME_CAPTURE_ANSWER_LABELS[value] })),
  });
}

export type OutcomeCaptureDecision =
  | { readonly action: "prompt"; readonly prompt: OutcomeCapturePrompt }
  | { readonly action: "skip"; readonly reason: "suspended" | "outcome_reported" | "completed" | "not_due" | "daily_cap" };

/** Pure sweep decision for one participant: stop at the first outcome, one prompt per milestone and day. */
export function decideOutcomeCapture(candidate: OutcomeCaptureCandidate, now: Date, origin?: string): OutcomeCaptureDecision {
  const parsed = outcomeCaptureCandidateSchema.parse(candidate);
  if (parsed.suspended) return { action: "skip", reason: "suspended" };
  if (parsed.reportedValues.some(value => (OUTCOME_CAPTURE_TERMINAL_ANSWERS as readonly string[]).includes(value))) {
    return { action: "skip", reason: "outcome_reported" };
  }
  const referredAt = new Date(parsed.referredAt);
  const milestoneDay = nextOutcomeCaptureMilestone({
    referredAt, now, reportedValues: parsed.reportedValues, promptedDays: parsed.promptedDays,
  });
  if (milestoneDay === null) {
    const allPrompted = OUTCOME_CAPTURE_MILESTONES_DAYS.every(day => parsed.promptedDays.includes(day));
    return { action: "skip", reason: allPrompted ? "completed" : "not_due" };
  }
  if (parsed.lastPromptAt !== null && sameUtcDay(new Date(parsed.lastPromptAt), now)) {
    return { action: "skip", reason: "daily_cap" };
  }
  return {
    action: "prompt",
    prompt: outcomeCapturePrompt({
      requestId: parsed.requestId, acceptEventId: parsed.acceptEventId, role: parsed.role, milestoneDay,
      referredAt, companyName: parsed.companyName, roleTitle: parsed.roleTitle, origin,
    }),
  };
}

/** One-tap answers stay private: no partner sharing and no company counts until the person opts in. */
export function outcomeCaptureAnswerWrite(answer: Pick<OutcomeCaptureAnswerInput, "value" | "operationId">, expectedRevision: number): ReferralOutcomeWrite {
  const parsed = z.strictObject({ value: outcomeCaptureAnswerSchema, operationId: operationIdSchema }).parse(answer);
  return {
    operationId: parsed.operationId, expectedRevision, value: parsed.value,
    shareWithPartner: false, includeInCompanyCounts: false,
  };
}
