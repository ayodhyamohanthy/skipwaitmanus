import { describe, expect, it } from "vitest";
import {
  PRE_ACCEPT_QUESTION_ENABLED,
  PRE_ACCEPT_QUESTION_ERRORS,
  preAcceptQuestionAskSchema,
  preAcceptQuestionContactWarnings,
  preAcceptQuestionErrorSchema,
  preAcceptQuestionExchangeSchema,
  preAcceptQuestionMutationSchema,
  preAcceptQuestionReadSchema,
  preAcceptQuestionReplySchema,
} from "./preAcceptQuestion";

const questionId = "5727c0ad-eab8-43c1-b4cf-d97dcf222ff6";
const idempotencyKey = "7ac97209-e246-40ac-b8f3-98e9666e63d6";
const ask = { claimEventId: 31, idempotencyKey, question: "Are you open to relocating?" };
const reply = { questionId, idempotencyKey, reply: "Yes, I can relocate after my notice period." };
const waiting = {
  state: "awaiting_reply",
  questionId,
  question: ask.question,
  askedAt: "2026-12-06T12:00:00.000Z",
  replyDeadlineAt: "2026-12-08T12:00:00.000Z",
};
const answered = { ...waiting, state: "answered", reply: reply.reply, repliedAt: "2026-12-06T12:00:01.000Z" };

describe("pre-accept clarification input boundaries", () => {
  it("is released by CLARIFY-release; setting the switch false is the rollback", () => {
    expect(PRE_ACCEPT_QUESTION_ENABLED).toBe(true);
  });

  it("normalizes only outer whitespace and preserves the person's multilingual text", () => {
    expect(preAcceptQuestionAskSchema.parse({ ...ask, question: "  क्या आप स्थान बदल सकते हैं?\n  " }))
      .toEqual({ ...ask, question: "क्या आप स्थान बदल सकते हैं?" });
    expect(preAcceptQuestionReplySchema.parse({ ...reply, reply: "  Yes.\nAfter 30 days.  " }).reply)
      .toBe("Yes.\nAfter 30 days.");
  });

  it.each(["question", "reply"] as const)("enforces the exact %s text limit without truncating", field => {
    const max = field === "question" ? 280 : 500;
    const schema = field === "question" ? preAcceptQuestionAskSchema : preAcceptQuestionReplySchema;
    const body = field === "question" ? ask : reply;
    expect(schema.parse({ ...body, [field]: "x".repeat(max) })).toEqual({ ...body, [field]: "x".repeat(max) });
    expect(schema.safeParse({ ...body, [field]: "x".repeat(max + 1) }).success).toBe(false);
  });

  it.each(["", " \n\t ", null, 12, ["first", "second"], "hello\u0000there", "hi\u001b[31m"])("rejects invalid text %j", text => {
    expect(preAcceptQuestionAskSchema.safeParse({ ...ask, question: text }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ ...reply, reply: text }).success).toBe(false);
  });

  it.each([0, -1, 1.5, "31", 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY])("rejects a non-SQL claim event id %j", claimEventId => {
    expect(preAcceptQuestionAskSchema.safeParse({ ...ask, claimEventId }).success).toBe(false);
  });

  it.each(["", "31", "not-a-uuid", null])("rejects invalid retry and question ids %j", id => {
    expect(preAcceptQuestionAskSchema.safeParse({ ...ask, idempotencyKey: id }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ ...reply, idempotencyKey: id }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ ...reply, questionId: id }).success).toBe(false);
  });

  it("requires exactly one message and a server-checkable epoch or question binding", () => {
    expect(preAcceptQuestionAskSchema.safeParse({ idempotencyKey, question: ask.question }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ idempotencyKey, reply: reply.reply }).success).toBe(false);
    expect(preAcceptQuestionAskSchema.safeParse([ask, ask]).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse([reply, reply]).success).toBe(false);
    expect(preAcceptQuestionAskSchema.safeParse({ ...ask, questions: [ask.question] }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ ...reply, replies: [reply.reply] }).success).toBe(false);
  });

  it.each(["userId", "referrerId", "candidateName", "email", "documentUrl", "extendClaim"])("refuses client-supplied authority or disclosure field %s", field => {
    expect(preAcceptQuestionAskSchema.safeParse({ ...ask, [field]: "untrusted" }).success).toBe(false);
    expect(preAcceptQuestionReplySchema.safeParse({ ...reply, [field]: "untrusted" }).success).toBe(false);
  });
});

describe("identity-free, one-question/one-reply responses", () => {
  it.each([
    { state: "unavailable" },
    { state: "can_ask", claimEventId: 31, replyDeadlineAt: waiting.replyDeadlineAt },
    waiting,
    answered,
  ])("round trips the complete %s state", state => {
    const parsed = preAcceptQuestionReadSchema.parse(state);
    expect(preAcceptQuestionReadSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(state);
  });

  it.each([false, true])("returns the same exchange on a response-loss retry (replayed=%s)", replayed => {
    const response = { replayed, clarification: answered };
    expect(preAcceptQuestionMutationSchema.parse(response)).toEqual(response);
  });

  it.each(["userId", "referrerId", "candidateName", "email", "documentUrl", "claimEventId"])("rejects private or epoch data in an exchange: %s", field => {
    expect(preAcceptQuestionExchangeSchema.safeParse({ ...waiting, [field]: "private" }).success).toBe(false);
    expect(preAcceptQuestionReadSchema.safeParse({ ...answered, [field]: "private" }).success).toBe(false);
    expect(preAcceptQuestionMutationSchema.safeParse({ replayed: false, clarification: { ...answered, [field]: "private" } }).success).toBe(false);
  });

  it("cannot represent extra questions, replies, or a reply in the waiting state", () => {
    expect(preAcceptQuestionReadSchema.safeParse({ ...waiting, reply: reply.reply }).success).toBe(false);
    expect(preAcceptQuestionReadSchema.safeParse({ ...answered, replies: [reply.reply] }).success).toBe(false);
    expect(preAcceptQuestionReadSchema.safeParse({ ...answered, questions: [ask.question] }).success).toBe(false);
    expect(preAcceptQuestionReadSchema.safeParse({ state: "unavailable", question: ask.question }).success).toBe(false);
    expect(preAcceptQuestionMutationSchema.safeParse({ replayed: false, clarification: { state: "unavailable" } }).success).toBe(false);
  });

  it.each([
    "2026-12-06T11:59:59.999Z",
    "2026-12-06T12:00:00.000Z",
    "2026-12-08T12:00:00.001Z",
    "2026-12-09T12:00:00.000Z",
    "2026-02-30T12:00:00.000Z",
    "not-a-date",
  ])("refuses an invalid or extended answer deadline %s", replyDeadlineAt => {
    expect(preAcceptQuestionExchangeSchema.safeParse({ ...waiting, replyDeadlineAt }).success).toBe(false);
  });

  it.each(["2026-12-06T11:59:59.999Z", "2026-12-08T12:00:00.000Z", "2026-12-08T12:00:00.001Z"])("refuses a reply outside the half-open claim window: %s", repliedAt => {
    expect(preAcceptQuestionExchangeSchema.safeParse({ ...answered, repliedAt }).success).toBe(false);
  });

  it("accepts a question near claim end without manufacturing a minimum or a grace period", () => {
    const shortWindow = { ...waiting, replyDeadlineAt: "2026-12-06T12:00:00.001Z" };
    expect(preAcceptQuestionExchangeSchema.parse(shortWindow)).toEqual(shortWindow);
    const immediateReply = { ...answered, replyDeadlineAt: shortWindow.replyDeadlineAt, repliedAt: waiting.askedAt };
    expect(preAcceptQuestionExchangeSchema.parse(immediateReply)).toEqual(immediateReply);
  });

  it("closes every failure message over a fixed code without reflecting user input", () => {
    for (const [error, message] of Object.entries(PRE_ACCEPT_QUESTION_ERRORS)) {
      expect(preAcceptQuestionErrorSchema.parse({ error, message })).toEqual({ error, message });
      expect(preAcceptQuestionErrorSchema.safeParse({ error, message: "private database or message contents" }).success).toBe(false);
    }
    expect(preAcceptQuestionErrorSchema.safeParse({ error: "provider_error", message: "provider error" }).success).toBe(false);
    expect(preAcceptQuestionErrorSchema.safeParse({ error: "not_found", message: PRE_ACCEPT_QUESTION_ERRORS.not_found, details: ask.question }).success).toBe(false);
  });
});

describe("advisory contact-information warning, not anonymization", () => {
  it.each([
    "Please email candidate@example.test.",
    "Write to मित्र@उदाहरण.भारत",
  ])("warns about email without echoing it: %s", text => {
    expect(preAcceptQuestionContactWarnings(text)).toContain("email");
    expect(preAcceptQuestionReplySchema.parse({ ...reply, reply: text }).reply).toBe(text);
  });

  it.each([
    "+1 (202) 555-0198", "+91 98765 43210", "020 7946 0958", "9876543", "٩٨٧٦٥٤٣٢١٠",
  ])("warns about a phone number: %s", text => {
    expect(preAcceptQuestionContactWarnings(text)).toEqual(["phone"]);
  });

  it.each([
    "https://example.test/me", "HTTP://EXAMPLE.TEST", "www.example.test/me", "linkedin.com/in/person", "例子.中国/个人",
  ])("warns about a link: %s", text => {
    expect(preAcceptQuestionContactWarnings(text)).toEqual(["url"]);
  });

  it.each(["3 years of Rust", "Available in 30 days.", "My notice is 90 days, and I worked there from 2019 to 2024.", "OTP 123456", "Yes, I can relocate."])("does not flag ordinary factual answers: %s", text => {
    expect(preAcceptQuestionContactWarnings(text)).toEqual([]);
  });

  it("is deterministic across repeated calls and returns only closed warning categories", () => {
    const text = "candidate@example.test +1 (202) 555-0198 https://example.test/me";
    expect(preAcceptQuestionContactWarnings(text)).toEqual(["email", "phone", "url"]);
    expect(preAcceptQuestionContactWarnings(text)).toEqual(["email", "phone", "url"]);
    expect(preAcceptQuestionContactWarnings("No contact details.")).toEqual([]);
  });
});
