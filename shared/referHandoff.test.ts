import { describe, expect, it } from "vitest";
import {
  REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT, REFER_HANDOFF_ENABLED, REFER_HANDOFF_ERROR_CODES,
  REFER_HANDOFF_NOTE_MAX, REFER_HANDOFF_PATH, handoffNoticeEventKey, handoffOperationKey,
  referHandoffErrorCopy, referHandoffRequestSchema, referHandoffResultSchema,
  referrerHandoffNoteSchema, renderHandoffNotice,
} from "./referHandoff";

const input = (over: Record<string, unknown> = {}) => ({
  requestId: 601,
  colleagueWorkEmail: "Colleague@Lumen.Example",
  note: "Priya owns this team; she can judge the fit in a minute.",
  operationId: "0b9c3a1e-7f52-4f8e-9a4d-1c2d3e4f5a6b",
  ...over,
});

describe("REFER-handoff contract (D-556)", () => {
  it("ships on with a one-line rollback and keeps the D-038-A colleague claim cap", () => {
    expect(REFER_HANDOFF_ENABLED).toBe(true);
    expect(REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT).toBe(5);
    expect(REFER_HANDOFF_PATH).toBe("/api/referrer/handoff");
  });

  it("accepts one readable line and normalizes the colleague's work email", () => {
    const parsed = referHandoffRequestSchema.parse(input());
    expect(parsed.colleagueWorkEmail).toBe("colleague@lumen.example");
    expect(parsed.note).toBe("Priya owns this team; she can judge the fit in a minute.");
  });

  it("trims a note and allows exactly the maximum length", () => {
    const trimmed = referrerHandoffNoteSchema.parse("  Judge this fit.  ");
    expect(trimmed).toBe("Judge this fit.");
    expect(referrerHandoffNoteSchema.parse("x".repeat(REFER_HANDOFF_NOTE_MAX))).toHaveLength(REFER_HANDOFF_NOTE_MAX);
  });

  it.each([
    ["empty", "   "],
    ["too long", "x".repeat(REFER_HANDOFF_NOTE_MAX + 1)],
    ["a line break", "First line\nsecond line"],
    ["a carriage return", "First line\rsecond"],
    ["a tab/control character", "a\tb"],
    ["a bidi override", "a\u202eb"],
    ["an HTML tag", "<script>alert(1)</script>"],
  ])("refuses %s", (_label, note) => {
    expect(referrerHandoffNoteSchema.safeParse(note).success).toBe(false);
  });

  it("refuses caller-chosen authority, a bad email, ids and operation ids", () => {
    expect(referHandoffRequestSchema.safeParse(input({ recipientId: 77 })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ referrerId: 77 })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ userId: 77 })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ colleagueWorkEmail: "not-an-email" })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ requestId: 0 })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ requestId: "601" })).success).toBe(false);
    expect(referHandoffRequestSchema.safeParse(input({ operationId: "retry-1" })).success).toBe(false);
  });

  it("keeps every durable key inside the 120-character eventKey column and unique per target", () => {
    const operationId = "0b9c3a1e-7f52-4f8e-9a4d-1c2d3e4f5a6b";
    const keys = [
      handoffOperationKey(601, operationId),
      handoffNoticeEventKey(601, 44, 3),
      handoffOperationKey(2_147_483_647, operationId),
      handoffNoticeEventKey(2_147_483_647, 2_147_483_647, 2_147_483_647),
    ];
    for (const key of keys) expect(key.length).toBeLessThanOrEqual(120);
    expect(new Set(keys).size).toBe(keys.length);
    expect(handoffOperationKey(601, operationId)).not.toBe(handoffOperationKey(601, "9f8e7d6c-5b4a-4938-8271-6a5b4c3d2e1f"));
  });

  it("renders the colleague's notice with the one line and no identity of the hander or seeker", () => {
    const notice = renderHandoffNotice("Priya owns this team.");
    expect(notice.title).toBe("A colleague handed you a referral request");
    expect(notice.body).toContain('Priya owns this team.');
    expect(notice.body).toMatch(/decide freely/i);
    expect(notice.body).not.toMatch(/seeker|candidate|credit|guarantee/i);
  });

  it("validates the response shape strictly and never accepts extra fields", () => {
    const response = { requestId: 601, note: "Judge this fit.", handedAt: "2026-12-18T12:00:00.000Z", replayed: false };
    expect(referHandoffResultSchema.parse(response)).toEqual(response);
    expect(referHandoffResultSchema.safeParse({ ...response, colleagueUserId: 44 }).success).toBe(false);
    expect(referHandoffResultSchema.safeParse({ ...response, handedAt: "yesterday" }).success).toBe(false);
  });

  it("gives every refusal one plain sentence that never promises an outcome", () => {
    for (const code of REFER_HANDOFF_ERROR_CODES) {
      const copy = referHandoffErrorCopy(code);
      expect(copy.length).toBeGreaterThan(10);
      expect(copy).not.toMatch(/guarantee|promise|credit|ranking|score/i);
    }
  });
});
