import { z } from "zod";
import { MAX_ACTIVE_CLAIMS } from "./referral";

/**
 * REFER-handoff (D-556, packet docs/plans/FEATURE-map-gaps.md): a referrer who
 * holds a pending claim may hand the request to a verified colleague at the
 * same company with one line of context. The colleague decides freely; the
 * request keeps its lifecycle and every money rule (D-038, D-147). No money is
 * touched here: the request already reached a referrer, so its charge stays
 * exactly as it was.
 *
 * The switch ships off. The wiring row (`REFER-handoff-wire`) mounts the route
 * in `server/_core/index.ts` and the panel in the referrer review surface, then
 * turns `REFER_HANDOFF_ENABLED` on after the 1280/390 and live proof (D-223).
 * Setting it back to false is the rollback; the route then answers 404.
 */
export const REFER_HANDOFF_ENABLED = false;
export const REFER_HANDOFF_PATH = "/api/referrer/handoff";
export const REFER_HANDOFF_NOTE_MAX = 140;
/** D-038-A: one referrer holds at most this many open claims; a hand-off respects the recipient's cap. */
export const REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT = MAX_ACTIVE_CLAIMS;

const CONTROL_OR_BIDI = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const HTML_TAG_OPENER = /<(?:!|\?|\/?[A-Za-z])/;

export const referHandoffRequestIdSchema = z.number().int().min(1).max(2_147_483_647);

/** The colleague is named by their work email, the same identity every referrer door uses. */
export const referHandoffColleagueEmailSchema = z.email().max(320).transform(value => value.trim().toLowerCase());

/** One line, readable as plain text, never HTML or a control sequence. */
export const referrerHandoffNoteSchema = z.string().trim().min(1, "Add one line for your colleague")
  .max(REFER_HANDOFF_NOTE_MAX, `Keep the note to ${REFER_HANDOFF_NOTE_MAX} characters`)
  .refine(value => !CONTROL_OR_BIDI.test(value), "Line breaks and control characters are not allowed")
  .refine(value => !HTML_TAG_OPENER.test(value), "HTML tags are not allowed");

/**
 * Strict input: the caller chooses only the request, the colleague's work email,
 * the one-line note and a retry-safe operation id. Identity, company and money
 * authority come from the server, never from the body.
 */
export const referHandoffRequestSchema = z.strictObject({
  requestId: referHandoffRequestIdSchema,
  colleagueWorkEmail: referHandoffColleagueEmailSchema,
  note: referrerHandoffNoteSchema,
  operationId: z.uuid(),
});
export type ReferHandoffRequest = z.infer<typeof referHandoffRequestSchema>;

export const referHandoffResultSchema = z.strictObject({
  requestId: referHandoffRequestIdSchema,
  note: referrerHandoffNoteSchema,
  handedAt: z.iso.datetime(),
  replayed: z.boolean(),
});
export type ReferHandoffResult = z.infer<typeof referHandoffResultSchema>;

export const REFER_HANDOFF_ERROR_CODES = [
  "not_available", "colleague_not_found", "colleague_unavailable",
  "colleague_at_capacity", "already_handed", "invalid_input",
  "sign_in_required", "work_email_code_required", "forbidden_origin", "unavailable",
] as const;
export type ReferHandoffErrorCode = (typeof REFER_HANDOFF_ERROR_CODES)[number];

/** Retry-safe keys: one claim event for the recipient, one hand-off audit event, one notice. */
export function handoffClaimOperationKey(requestId: number, colleagueUserId: number): string {
  return `handoff-claim:${referHandoffRequestIdSchema.parse(requestId)}:${colleagueUserId}`.slice(0, 120);
}
export function handoffAuditOperationKey(requestId: number, fromUserId: number, colleagueUserId: number): string {
  return `handoff:${referHandoffRequestIdSchema.parse(requestId)}:${fromUserId}:${colleagueUserId}`.slice(0, 120);
}
export function handoffNoticeEventKey(requestId: number, colleagueUserId: number, revision: number): string {
  return `handoff:${referHandoffRequestIdSchema.parse(requestId)}:${colleagueUserId}:v${revision}`.slice(0, 120);
}

/** The colleague's in-app notice. It carries the one-line note and no referrer or seeker identity. */
export function renderHandoffNotice(note: string): { title: string; body: string } {
  return {
    title: "A colleague handed you a referral request",
    body: `Their note: "${referrerHandoffNoteSchema.parse(note)}" Open the request to accept or pass. You decide freely.`,
  };
}

/** Plain-words copy. No score, no pressure, no promise of a referral (D-153, D-454). */
export const REFER_HANDOFF_COPY = Object.freeze({
  kicker: "HAND OFF",
  title: "Know someone who works this team better?",
  body: "Hand this request to a verified colleague at your company with one line from you. They see it in their inbox and decide freely. Nothing changes for the seeker or for you.",
  colleagueLabel: "Colleague's work email",
  colleagueHint: "Only a verified employee at your company can receive it.",
  noteLabel: "One line for your colleague",
  noteHint: `Plain text, one line, up to ${REFER_HANDOFF_NOTE_MAX} characters.`,
  submit: "Hand off",
  cancel: "Cancel",
  successTitle: "Handed off.",
  successBody: "Your colleague sees the request and your note in their inbox. They decide freely; your own record is unchanged.",
});

/** Every refusal is one honest sentence and never reveals another account's status. */
export function referHandoffErrorCopy(code: ReferHandoffErrorCode): string {
  switch (code) {
    case "not_available": return "This request is not yours to hand off right now.";
    case "colleague_not_found": return "We could not find a verified colleague with that work email at your company.";
    case "colleague_unavailable": return "That colleague cannot receive this request right now.";
    case "colleague_at_capacity": return `That colleague is already holding ${REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT} requests. Try again when they decide one.`;
    case "already_handed": return "This request was already handed to that colleague. Reload to see its current state.";
    case "invalid_input": return "Check the work email and the one-line note, then try again.";
    case "sign_in_required": return "Sign in with your work email to hand off this request.";
    case "work_email_code_required": return "Confirm your work email again to hand off this request.";
    case "forbidden_origin": return "Use SkipWait to hand off this request.";
    case "unavailable": return "We could not hand this off. Try again; it will not be sent twice.";
  }
}
