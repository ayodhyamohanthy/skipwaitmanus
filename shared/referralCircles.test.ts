import { describe, expect, it } from "vitest";
import {
  REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE,
  REFERRAL_CIRCLE_KINDS,
  REFERRAL_CIRCLE_MAX_MEMBERS,
  REFERRAL_CIRCLES_ENABLED,
  referralCircleAggregateCountSchema,
  referralCircleCompanyAggregateSchema,
  referralCircleCreateInputSchema,
  referralCircleInvitePathSchema,
  referralCircleJoinInputSchema,
  referralCircleMembershipSchema,
  referralCircleRevokeInviteInputSchema,
  referralCircleSummarySchema,
  referralCircleTagInputSchema,
  sharedCircleBadgeSchema,
  toReferralCircleAggregateCount,
} from "./referralCircles";

const inviteCode = "a".repeat(43);
const idempotencyKey = "a110e840-e29b-41d4-a716-446655440000";

describe("referral circle contracts", () => {
  it("keeps the feature dark and fixes the supported kinds and size", () => {
    expect(REFERRAL_CIRCLES_ENABLED).toBe(false);
    expect(REFERRAL_CIRCLE_KINDS).toEqual(["friends", "alumni", "cohort", "community", "layoff_pod"]);
    expect(REFERRAL_CIRCLE_MAX_MEMBERS).toBe(500);
    expect(REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE).toBe(3);
  });

  it("accepts a trimmed, typed circle name and rejects uncontracted identity fields", () => {
    expect(referralCircleCreateInputSchema.parse({
      name: "  Bay Area Alumni  ",
      kind: "alumni",
      idempotencyKey,
    })).toEqual({ name: "Bay Area Alumni", kind: "alumni", idempotencyKey });
    expect(referralCircleCreateInputSchema.safeParse({
      name: "Friends",
      kind: "friends",
      idempotencyKey,
      ownerUserId: 42,
    }).success).toBe(false);
    expect(referralCircleCreateInputSchema.safeParse({ name: " ", kind: "friends", idempotencyKey }).success).toBe(false);
    expect(referralCircleCreateInputSchema.safeParse({ name: "Friends", kind: "company", idempotencyKey }).success).toBe(false);
  });

  it("accepts only opaque invite codes and idempotent join requests", () => {
    expect(referralCircleJoinInputSchema.safeParse({ inviteCode, idempotencyKey }).success).toBe(true);
    expect(referralCircleJoinInputSchema.safeParse({ inviteCode: "short", idempotencyKey }).success).toBe(false);
    expect(referralCircleJoinInputSchema.safeParse({ inviteCode, idempotencyKey, userId: 42 }).success).toBe(false);
    expect(referralCircleInvitePathSchema.parse(`/circles/join/${inviteCode}`)).toBe(`/circles/join/${inviteCode}`);
    expect(referralCircleInvitePathSchema.safeParse(`https://example.com/circles/join/${inviteCode}`).success).toBe(false);
    expect(referralCircleInvitePathSchema.safeParse(`/circles/join/${inviteCode}?user=42`).success).toBe(false);
    expect(referralCircleRevokeInviteInputSchema.safeParse({ circleId: 12, idempotencyKey }).success).toBe(true);
    expect(referralCircleRevokeInviteInputSchema.safeParse({ circleId: 12, idempotencyKey, ownerUserId: 1 }).success).toBe(false);
  });

  it("keeps membership views free of individual member data", () => {
    const membership = {
      circleId: 12,
      name: "Bay Area Alumni",
      kind: "alumni",
      role: "member",
      joinedAt: "2026-12-05T12:00:00.000Z",
    };
    expect(referralCircleMembershipSchema.parse(membership)).toEqual(membership);
    expect(referralCircleMembershipSchema.safeParse({ ...membership, memberEmail: "member@example.com" }).success).toBe(false);
    expect(referralCircleMembershipSchema.safeParse({ ...membership, members: [{ userId: 1 }] }).success).toBe(false);
  });

  it("suppresses exact counts below three distinct people", () => {
    expect(toReferralCircleAggregateCount(0)).toEqual({ state: "none" });
    expect(toReferralCircleAggregateCount(1)).toEqual({ state: "few" });
    expect(toReferralCircleAggregateCount(2)).toEqual({ state: "few" });
    expect(toReferralCircleAggregateCount(3)).toEqual({ state: "count", people: 3 });
    expect(referralCircleAggregateCountSchema.safeParse({ state: "count", people: 2 }).success).toBe(false);
    expect(referralCircleAggregateCountSchema.safeParse({ state: "few", people: 3 }).success).toBe(false);
    expect(() => toReferralCircleAggregateCount(-1)).toThrow(RangeError);
    expect(() => toReferralCircleAggregateCount(1.5)).toThrow(RangeError);
  });

  it("allows only aggregate company facts and rejects person- or request-level fields", () => {
    const company = {
      companySlug: "acme",
      companyName: "Acme",
      verifiedInsiders: { state: "count", people: 3 },
      requestingPeople: { state: "few" },
    };
    expect(referralCircleCompanyAggregateSchema.parse(company)).toEqual(company);
    expect(referralCircleCompanyAggregateSchema.safeParse({ ...company, memberIds: [1, 2, 3] }).success).toBe(false);
    expect(referralCircleCompanyAggregateSchema.safeParse({ ...company, requestIds: [1] }).success).toBe(false);
    expect(referralCircleSummarySchema.safeParse({ circle: {
      circleId: 12,
      name: "Bay Area Alumni",
      kind: "alumni",
      role: "member",
      joinedAt: "2026-12-05T12:00:00.000Z",
    }, companies: [company] }).success).toBe(true);
  });

  it("keeps request tags and shared-circle badges minimal and explicit", () => {
    expect(referralCircleTagInputSchema.parse({ circleId: 12 })).toEqual({ circleId: 12 });
    expect(referralCircleTagInputSchema.safeParse({ circleId: 12, seekerName: "Member" }).success).toBe(false);
    expect(sharedCircleBadgeSchema.parse({ circleName: "Bay Area Alumni" })).toEqual({ circleName: "Bay Area Alumni" });
    expect(sharedCircleBadgeSchema.safeParse({ circleName: "Bay Area Alumni", memberEmail: "member@example.com" }).success).toBe(false);
  });
});
