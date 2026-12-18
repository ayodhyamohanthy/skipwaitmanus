import { z } from "zod";
import { CLAIM_LAPSE_MS } from "./referral";

// CLARIFY-release (D-475, D-497): one anonymous question and one reply per claim before
// acceptance, live on the routes and UI below. Setting this false is the one-line rollback:
// every route answers 404 and both panels render nothing.
export const PRE_ACCEPT_QUESTION_ENABLED = true;
export const PRE_ACCEPT_QUESTION_MAX_LENGTH = 280;
export const PRE_ACCEPT_REPLY_MAX_LENGTH = 500;
export const PRE_ACCEPT_QUESTION_PRIVACY_LINE =
  "Keep names, email addresses, phone numbers and links out of this exchange. A text check cannot guarantee anonymity.";

const claimEventIdSchema = z.number().int().positive().max(2_147_483_647);
const timestampSchema = z.iso.datetime();
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const plainTextSchema = z.string().trim().min(1)
  .refine(text => !controlCharacters.test(text), "Use plain text without control characters.");
const questionTextSchema = plainTextSchema.max(PRE_ACCEPT_QUESTION_MAX_LENGTH);
const replyTextSchema = plainTextSchema.max(PRE_ACCEPT_REPLY_MAX_LENGTH);

/** The request id comes from the route; identity and the current claim come from the server. */
export const preAcceptQuestionAskSchema = z.strictObject({
  claimEventId: claimEventIdSchema,
  idempotencyKey: z.uuid(),
  question: questionTextSchema,
});
export type PreAcceptQuestionAsk = z.infer<typeof preAcceptQuestionAskSchema>;

/** One immutable reply to this opaque question id, never an array or a chat thread. */
export const preAcceptQuestionReplySchema = z.strictObject({
  questionId: z.uuid(),
  idempotencyKey: z.uuid(),
  reply: replyTextSchema,
});
export type PreAcceptQuestionReply = z.infer<typeof preAcceptQuestionReplySchema>;

const questionFields = {
  questionId: z.uuid(),
  question: questionTextSchema,
  askedAt: timestampSchema,
  replyDeadlineAt: timestampSchema,
};

/** Strict allow-list: no account ids, names, emails, document links or claim event ids. */
export const preAcceptQuestionExchangeSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("awaiting_reply"), ...questionFields }),
  z.strictObject({
    state: z.literal("answered"),
    ...questionFields,
    reply: replyTextSchema,
    repliedAt: timestampSchema,
  }),
]).superRefine((exchange, context) => {
  const askedAt = Date.parse(exchange.askedAt);
  const deadline = Date.parse(exchange.replyDeadlineAt);
  if (deadline <= askedAt || deadline - askedAt > CLAIM_LAPSE_MS) {
    context.addIssue({ code: "custom", path: ["replyDeadlineAt"], message: "Use the remaining claim window without an extension." });
  }
  if (exchange.state === "answered") {
    const repliedAt = Date.parse(exchange.repliedAt);
    if (repliedAt < askedAt || repliedAt >= deadline) {
      context.addIssue({ code: "custom", path: ["repliedAt"], message: "The reply must arrive before the claim ends." });
    }
  }
});
export type PreAcceptQuestionExchange = z.infer<typeof preAcceptQuestionExchangeSchema>;

/** Only the current work-code-authorized claimer may receive can_ask. */
export const preAcceptQuestionReadSchema = z.union([
  z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({
    state: z.literal("can_ask"),
    claimEventId: claimEventIdSchema,
    replyDeadlineAt: timestampSchema,
  }),
  preAcceptQuestionExchangeSchema,
]);
export type PreAcceptQuestionRead = z.infer<typeof preAcceptQuestionReadSchema>;

export const preAcceptQuestionMutationSchema = z.strictObject({
  replayed: z.boolean(),
  clarification: preAcceptQuestionExchangeSchema,
});
export type PreAcceptQuestionMutation = z.infer<typeof preAcceptQuestionMutationSchema>;

export const PRE_ACCEPT_QUESTION_ERROR_CODES = [
  "not_available_yet", "invalid_input", "not_found", "claim_changed", "claim_ended",
  "question_already_sent", "reply_already_sent", "idempotency_conflict", "temporarily_unavailable",
] as const;
export type PreAcceptQuestionErrorCode = (typeof PRE_ACCEPT_QUESTION_ERROR_CODES)[number];
export const PRE_ACCEPT_QUESTION_ERRORS = {
  not_available_yet: "Clarification is not available yet.",
  invalid_input: "Check the question or reply and try again.",
  not_found: "This clarification is not available to your account.",
  claim_changed: "The request is no longer in the same review. Refresh before continuing.",
  claim_ended: "The review window has ended. Refresh to see the current request.",
  question_already_sent: "One question has already been sent for this review.",
  reply_already_sent: "Your reply has already been sent and cannot be changed.",
  idempotency_conflict: "This retry does not match the original message. Refresh before continuing.",
  temporarily_unavailable: "Clarification could not be confirmed. Retry with the same message.",
} as const satisfies Record<PreAcceptQuestionErrorCode, string>;

/** Closed messages prevent reflected user text or storage/provider errors reaching either participant. */
export const preAcceptQuestionErrorSchema = z.strictObject({
  error: z.enum(PRE_ACCEPT_QUESTION_ERROR_CODES),
  message: z.string(),
}).refine(value => value.message === PRE_ACCEPT_QUESTION_ERRORS[value.error], {
  path: ["message"], message: "Use the fixed message for this error code.",
});
export type PreAcceptQuestionError = z.infer<typeof preAcceptQuestionErrorSchema>;

export const PRE_ACCEPT_QUESTION_CONTACT_WARNINGS = ["email", "phone", "url"] as const;
export type PreAcceptQuestionContactWarning = (typeof PRE_ACCEPT_QUESTION_CONTACT_WARNINGS)[number];
const emailPattern = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const urlPattern = new RegExp("\\b(?:https?:\\/\\/|www\\.)\\S+|(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]*[\\p{L}\\p{N}])?\\.)+\\p{L}{2,63}(?:[/:?#]\\S*)?", "iu");
const phonePattern = new RegExp("(?<![\\p{L}\\p{N}])\\+?\\p{Nd}[\\p{Nd} ().-]{5,}\\p{Nd}(?![\\p{L}\\p{N}])", "gu");
const digitPattern = new RegExp("\\p{Nd}", "u");

/** Advisory only, on both bounded composer text and parsed bodies. No matching text is returned or logged. */
export function preAcceptQuestionContactWarnings(text: string): PreAcceptQuestionContactWarning[] {
  const warnings: PreAcceptQuestionContactWarning[] = [];
  if (emailPattern.test(text)) warnings.push("email");
  const matches = text.matchAll(phonePattern);
  for (let match = matches.next(); !match.done; match = matches.next()) {
    let digits = 0;
    for (const character of match.value[0]) if (digitPattern.test(character)) digits++;
    if (digits >= 7) {
      warnings.push("phone");
      break;
    }
  }
  if (urlPattern.test(text)) warnings.push("url");
  return warnings;
}
