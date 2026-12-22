import { describe, expect, it } from "vitest";
import {
  REFERRAL_CIRCLE_AGGREGATE_MIN_PEOPLE,
  REFERRAL_CIRCLE_CAPACITY_ERROR,
  REFERRAL_CIRCLE_KIND_LABELS,
  REFERRAL_CIRCLE_KINDS,
  REFERRAL_CIRCLE_MAX_MEMBERS,
  REFERRAL_CIRCLE_ROLES,
  REFERRAL_CIRCLES_ENABLED,
  aggregateReferralCircleCompanies,
  canAdmitReferralCircleMember,
  canExposeSharedCircleBadge,
  extractReferralCircleInviteCode,
  referralCircleAggregateCountSchema,
  referralCircleCompanyAggregateSchema,
  referralCircleCreateInputSchema,
  referralCircleCreateResponseSchema,
  referralCircleIdSchema,
  referralCircleInvitePath,
  referralCircleInvitePathSchema,
  referralCircleJoinInputSchema,
  referralCircleJoinResponseSchema,
  referralCircleLeaveInputSchema,
  referralCircleLeaveResponseSchema,
  referralCircleMembershipSchema,
  referralCircleNameSchema,
  referralCircleRevokeInviteInputSchema,
  referralCircleRevokeInviteResponseSchema,
  referralCircleRoleSchema,
  referralCircleSummarySchema,
  referralCircleTagInputSchema,
  sharedCircleBadgeSchema,
  toReferralCircleAggregateCount,
} from "./referralCircles";

const inviteCode = "a".repeat(43);
const idempotencyKey = "a110e840-e29b-41d4-a716-446655440000";

describe("referral circle contracts", () => {
  it("is released (CIRCLE-release; rollback is false) and fixes the supported kinds and size", () => {
    expect(REFERRAL_CIRCLES_ENABLED).toBe(true);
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

  it("rejects control characters, bidi overrides and HTML tags in circle and company labels while allowing Unicode", () => {
    expect(referralCircleIdSchema.safeParse(1).success).toBe(true);
    expect(referralCircleIdSchema.safeParse(0).success).toBe(false);
    expect(referralCircleNameSchema.parse("  आईआईटी दिल्ली — बैच 2020  ")).toBe("आईआईटी दिल्ली — बैच 2020");
    expect(referralCircleNameSchema.safeParse("Alumni\nAdmin: yes").success).toBe(false);
    expect(referralCircleNameSchema.safeParse("Alumni\u202eSpoof").success).toBe(false);
    expect(referralCircleNameSchema.safeParse("<script>alert(1)</script>").success).toBe(false);
    expect(referralCircleCompanyAggregateSchema.safeParse({
      companySlug: "acme",
      companyName: "<b>Acme</b>",
      verifiedInsiders: { state: "few" },
      requestingPeople: { state: "none" },
    }).success).toBe(false);
    expect(REFERRAL_CIRCLE_ROLES).toEqual(["owner", "member"]);
    expect(referralCircleRoleSchema.parse("owner")).toBe("owner");
    expect(REFERRAL_CIRCLE_KIND_LABELS.layoff_pod).toBe("Layoff support pod");
  });

  it("extracts opaque invite codes only from bare codes or canonical skipwait.me paths", () => {
    expect(referralCircleInvitePath(inviteCode)).toBe(`/circles/join/${inviteCode}`);
    expect(() => referralCircleInvitePath("short")).toThrow();
    expect(extractReferralCircleInviteCode(`  ${inviteCode}  `)).toBe(inviteCode);
    expect(extractReferralCircleInviteCode(`/circles/join/${inviteCode}`)).toBe(inviteCode);
    expect(extractReferralCircleInviteCode(`https://skipwait.me/circles/join/${inviteCode}`)).toBe(inviteCode);
    expect(extractReferralCircleInviteCode(`https://www.skipwait.me/circles/join/${inviteCode}`)).toBe(inviteCode);
    expect(extractReferralCircleInviteCode(`http://skipwait.me/circles/join/${inviteCode}`)).toBeNull();
    expect(extractReferralCircleInviteCode(`https://evil.example/circles/join/${inviteCode}`)).toBeNull();
    expect(extractReferralCircleInviteCode(`https://skipwait.me/circles/join/${inviteCode}?token=1`)).toBeNull();
    expect(extractReferralCircleInviteCode(`https://skipwait.me/circles/join/${inviteCode}#frag`)).toBeNull();
    expect(extractReferralCircleInviteCode(`/circles/join/${inviteCode}?`)).toBeNull();
    expect(extractReferralCircleInviteCode("short")).toBeNull();
  });

  it("validates create/join/revoke/leave round-trips and enforces the 500-member cap", () => {
    const circle = {
      circleId: 12,
      name: "Bay Area Alumni",
      kind: "alumni" as const,
      role: "owner" as const,
      joinedAt: "2026-12-05T12:00:00.000Z",
    };
    expect(referralCircleCreateResponseSchema.parse({ circle, invitePath: `/circles/join/${inviteCode}` })).toEqual({
      circle,
      invitePath: `/circles/join/${inviteCode}`,
    });
    expect(referralCircleJoinResponseSchema.parse({ circle })).toEqual({ circle });
    expect(referralCircleJoinResponseSchema.safeParse({ circle, members: [] }).success).toBe(false);
    expect(referralCircleRevokeInviteResponseSchema.parse({ circleId: 12, invitePath: null })).toEqual({
      circleId: 12,
      invitePath: null,
    });
    expect(referralCircleRevokeInviteResponseSchema.parse({ circleId: 12, invitePath: `/circles/join/${inviteCode}` })).toEqual({
      circleId: 12,
      invitePath: `/circles/join/${inviteCode}`,
    });
    expect(referralCircleLeaveInputSchema.safeParse({ circleId: 12, idempotencyKey }).success).toBe(true);
    expect(referralCircleLeaveResponseSchema.parse({ circleId: 12, left: true })).toEqual({ circleId: 12, left: true });

    expect(REFERRAL_CIRCLE_CAPACITY_ERROR).toContain("500");
    expect(canAdmitReferralCircleMember({ activeMemberCount: 499, alreadyMember: false })).toBe(true);
    expect(canAdmitReferralCircleMember({ activeMemberCount: 500, alreadyMember: false })).toBe(false);
    expect(canAdmitReferralCircleMember({ activeMemberCount: 500, alreadyMember: true })).toBe(true);
    expect(() => canAdmitReferralCircleMember({ activeMemberCount: -1, alreadyMember: false })).toThrow(RangeError);
  });

  it("aggregates companies with canonical deduplication, D-414 own-employer exclusion, blocks/suspensions, and order-safe k=3 counts", () => {
    const verifiedAt = new Date("2026-12-01T00:00:00.000Z");
    const companies = [
      { slug: "zeta", name: "Zeta", domains: ["zeta.com"] },
      { slug: "acme", name: "Acme", domains: ["acme.com", "acme.io"] },
      { slug: "alpha", name: "Alpha", domains: ["alpha.com"] },
      { slug: "emptyco", name: "EmptyCo", domains: ["emptyco.com"] },
    ];
    const members = [
      // Canonical person 101 has two linked accounts both verified at Acme -> counts ONCE.
      { userId: 1, canonicalPersonId: 101, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 2, canonicalPersonId: 101, verifiedWorkEmails: [{ workEmailDomain: "us.acme.com", workEmailVerifiedAt: verifiedAt }] },
      // Canonical person 102 verified at Acme. Canonical person 103 has one active account + one suspended account -> excluded completely.
      { userId: 3, canonicalPersonId: 102, verifiedWorkEmails: [{ workEmailDomain: "acme.io", workEmailVerifiedAt: verifiedAt }] },
      { userId: 4, canonicalPersonId: 103, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 12, canonicalPersonId: 103, userSuspended: true, verifiedWorkEmails: [] },
      // Zeta has 2 distinct insiders ("few"), Alpha has 1 insider ("few") -> Alpha must still sort before Zeta alphabetically!
      { userId: 5, canonicalPersonId: 104, verifiedWorkEmails: [{ workEmailDomain: "zeta.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 6, canonicalPersonId: 105, verifiedWorkEmails: [{ workEmailDomain: "zeta.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 7, canonicalPersonId: null, verifiedWorkEmails: [{ workEmailDomain: "alpha.com", workEmailVerifiedAt: verifiedAt }] },
      // Unmerged userId 101 without canonicalPersonId must NOT collide with canonicalPersonId 101, and unverified email never counts.
      { userId: 101, canonicalPersonId: null, verifiedWorkEmails: [{ workEmailDomain: "emptyco.com", workEmailVerifiedAt: null }] },
      // Suspended & blocked members must be excluded completely.
      { userId: 8, canonicalPersonId: 106, personSuspended: true, verifiedWorkEmails: [{ workEmailDomain: "emptyco.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 9, canonicalPersonId: 107, verifiedWorkEmails: [{ workEmailDomain: "emptyco.com", workEmailVerifiedAt: verifiedAt }] },
      // Canonical person 108 verified at acme.com (total 3 distinct insiders at Acme: 101, 102, 108); their own request to acme.io is excluded by D-414.
      { userId: 10, canonicalPersonId: 108, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 10, canonicalPersonId: 108, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
    ];
    const openRequests = [
      // Canonical person 108 has verified acme.com in members -> D-414 excludes request to acme.io even if req email list is empty!
      { companyDomain: "acme.io", seekerUserId: 11, seekerCanonicalPersonId: 108, seekerVerifiedWorkEmails: [] },
      // Person 104 requesting at alpha.com counts once even with two open requests.
      { companyDomain: "alpha.com", seekerUserId: 5, seekerCanonicalPersonId: 104, seekerVerifiedWorkEmails: [] },
      { companyDomain: "alpha.com", seekerUserId: 5, seekerCanonicalPersonId: 104, seekerVerifiedWorkEmails: [] },
      // Blocked person 107 and non-member user 999 must be excluded.
      { companyDomain: "emptyco.com", seekerUserId: 9, seekerCanonicalPersonId: 107, seekerVerifiedWorkEmails: [] },
      { companyDomain: "acme.com", seekerUserId: 999, seekerCanonicalPersonId: 999, seekerVerifiedWorkEmails: [] },
    ];

    const result = aggregateReferralCircleCompanies({
      viewerUserId: 900,
      viewerCanonicalPersonId: 900,
      blockedPersonIds: new Set([107]),
      companies,
      members,
      openRequests,
    });

    expect(result).toEqual([
      {
        companySlug: "acme",
        companyName: "Acme",
        verifiedInsiders: { state: "count", people: 3 },
        requestingPeople: { state: "none" },
      },
      {
        companySlug: "alpha",
        companyName: "Alpha",
        verifiedInsiders: { state: "few" },
        requestingPeople: { state: "few" },
      },
      {
        companySlug: "zeta",
        companyName: "Zeta",
        verifiedInsiders: { state: "few" },
        requestingPeople: { state: "none" },
      },
    ]);

    expect(aggregateReferralCircleCompanies({
      viewerUserId: 900,
      viewerCanonicalPersonId: 900,
      viewerSuspended: true,
      companies,
      members,
      openRequests,
    })).toEqual([]);
  });

  it("leaves the viewer out of their own view: never counted, and their own employer never shown (CIRCLE-release)", () => {
    const verifiedAt = new Date("2026-12-01T00:00:00.000Z");
    const companies = [
      { slug: "acme", name: "Acme", domains: ["acme.com"] },
      { slug: "beta", name: "Beta", domains: ["beta.com"] },
      { slug: "stripe", name: "Stripe", domains: ["stripe.com"] },
      { slug: "zeta", name: "Zeta", domains: ["zeta.com"] },
    ];
    const members = [
      // The viewer (person 201) works at Acme on one account and is verified at Beta on a linked account.
      { userId: 21, canonicalPersonId: 201, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 22, canonicalPersonId: 201, verifiedWorkEmails: [{ workEmailDomain: "beta.com", workEmailVerifiedAt: verifiedAt }] },
      // Two colleagues at Acme: with the viewer that is 3, which would tell the viewer exactly 2 colleagues are here.
      { userId: 23, canonicalPersonId: 202, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 24, canonicalPersonId: 203, verifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 25, canonicalPersonId: 204, verifiedWorkEmails: [{ workEmailDomain: "beta.com", workEmailVerifiedAt: verifiedAt }] },
      { userId: 26, canonicalPersonId: 205, verifiedWorkEmails: [] },
      { userId: 27, canonicalPersonId: 206, verifiedWorkEmails: [] },
      { userId: 28, canonicalPersonId: 207, verifiedWorkEmails: [{ workEmailDomain: "zeta.com", workEmailVerifiedAt: verifiedAt }] },
    ];
    const openRequests = [
      // The viewer and two others ask at Stripe: the viewer must see only the two others ("few"), never a 3 that includes them.
      { companyDomain: "stripe.com", seekerUserId: 22, seekerCanonicalPersonId: 201, seekerVerifiedWorkEmails: [] },
      { companyDomain: "stripe.com", seekerUserId: 26, seekerCanonicalPersonId: 205, seekerVerifiedWorkEmails: [] },
      { companyDomain: "stripe.com", seekerUserId: 27, seekerCanonicalPersonId: 206, seekerVerifiedWorkEmails: [] },
    ];

    const viewerResult = aggregateReferralCircleCompanies({ viewerUserId: 21, viewerCanonicalPersonId: 201, companies, members, openRequests });
    expect(viewerResult.map(company => company.companySlug)).not.toContain("acme");
    expect(viewerResult.map(company => company.companySlug)).not.toContain("beta");
    expect(viewerResult).toEqual([
      { companySlug: "zeta", companyName: "Zeta", verifiedInsiders: { state: "few" }, requestingPeople: { state: "none" } },
      { companySlug: "stripe", companyName: "Stripe", verifiedInsiders: { state: "none" }, requestingPeople: { state: "few" } },
    ]);

    // The same viewer signed in on the linked account is the same person: same answer.
    expect(aggregateReferralCircleCompanies({ viewerUserId: 22, viewerCanonicalPersonId: 201, companies, members, openRequests })).toEqual(viewerResult);

    // A colleague viewing does not see Acme either, and counts Stripe demand from everyone but themselves.
    const colleague = aggregateReferralCircleCompanies({ viewerUserId: 23, viewerCanonicalPersonId: 202, companies, members, openRequests });
    expect(colleague.map(company => company.companySlug)).not.toContain("acme");
    expect(colleague.find(company => company.companySlug === "stripe")?.requestingPeople).toEqual({ state: "count", people: 3 });

    // A viewer with no canonical person is matched by account id.
    const unlinked = aggregateReferralCircleCompanies({
      viewerUserId: 30, viewerCanonicalPersonId: null, companies,
      members: [...members, { userId: 30, canonicalPersonId: null, verifiedWorkEmails: [{ workEmailDomain: "zeta.com", workEmailVerifiedAt: verifiedAt }] }],
      openRequests,
    });
    expect(unlinked.map(company => company.companySlug)).not.toContain("zeta");
  });

  it("shows no company until at least 3 other active people are in the circle, so a line never points at one friend", () => {
    const verifiedAt = new Date("2026-12-01T00:00:00.000Z");
    const companies = [{ slug: "contoso", name: "Contoso", domains: ["contoso.com"] }];
    const viewer = { userId: 40, canonicalPersonId: 400, verifiedWorkEmails: [] };
    const friend = (id: number, extra: object = {}) => ({ userId: id, canonicalPersonId: id * 10, verifiedWorkEmails: [{ workEmailDomain: "contoso.com", workEmailVerifiedAt: verifiedAt }], ...extra });
    const view = (members: Parameters<typeof aggregateReferralCircleCompanies>[0]["members"], blockedPersonIds = new Set<number>()) =>
      aggregateReferralCircleCompanies({ viewerUserId: 40, viewerCanonicalPersonId: 400, blockedPersonIds, companies, members, openRequests: [] });

    // Owner plus one friend: "Contoso · 1–2" would name the friend's employer.
    expect(view([viewer, friend(41)])).toEqual([]);
    expect(view([viewer, friend(41), friend(42)])).toEqual([]);
    // Suspended and blocked people do not count toward the three.
    expect(view([viewer, friend(41), friend(42), friend(43, { personSuspended: true })])).toEqual([]);
    expect(view([viewer, friend(41), friend(42), friend(44)], new Set([440]))).toEqual([]);
    // A viewer's own linked accounts are not "other people".
    expect(view([viewer, { userId: 45, canonicalPersonId: 400, verifiedWorkEmails: [] }, friend(41), friend(42)])).toEqual([]);
    expect(view([viewer, friend(41), friend(42), friend(46)])).toEqual([
      { companySlug: "contoso", companyName: "Contoso", verifiedInsiders: { state: "count", people: 3 }, requestingPeople: { state: "none" } },
    ]);
  });

  it("enforces D-414, mutual membership, blocks and dark flag on Shared circle badges", () => {
    const verifiedAt = new Date("2026-12-01T00:00:00.000Z");
    const base = {
      enabled: true,
      circleName: "Bay Area Alumni",
      seekerUserId: 10,
      seekerCanonicalPersonId: 200,
      referrerUserId: 20,
      referrerCanonicalPersonId: 300,
      blockedEitherWay: false,
      seekerSuspended: false,
      referrerSuspended: false,
      seekerInCircle: true,
      referrerInCircle: true,
      companyDomains: ["acme.com", "acme.io"],
      seekerVerifiedWorkEmails: [{ workEmailDomain: "other.com", workEmailVerifiedAt: verifiedAt }],
      referrerVerifiedWorkEmails: [{ workEmailDomain: "us.acme.com", workEmailVerifiedAt: verifiedAt }],
    };

    expect(canExposeSharedCircleBadge(base)).toEqual({ circleName: "Bay Area Alumni" });
    expect(canExposeSharedCircleBadge({ ...base, enabled: false })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, referrerCanonicalPersonId: 200 })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, blockedEitherWay: true })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, seekerSuspended: true })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, referrerSuspended: true })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, seekerInCircle: false })).toBeNull();
    expect(canExposeSharedCircleBadge({ ...base, referrerInCircle: false })).toBeNull();
    // D-414: seeker working at target company domain never exposes shared circle badge.
    expect(canExposeSharedCircleBadge({
      ...base,
      seekerVerifiedWorkEmails: [{ workEmailDomain: "acme.io", workEmailVerifiedAt: verifiedAt }],
    })).toBeNull();
    // Unverified referrer email never exposes badge.
    expect(canExposeSharedCircleBadge({
      ...base,
      referrerVerifiedWorkEmails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: null }],
    })).toBeNull();
  });
});
