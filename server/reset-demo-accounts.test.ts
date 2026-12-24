// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { resetDemoAccounts } from "../scripts/reset-demo-accounts";
import { DEMO_JOURNEY } from "../scripts/seed-test-accounts";
import {
  askDrafts, companyOpportunities, jobs, messages, notifications, openReferralInterests,
  openReferralOutbox, preAcceptQuestionOutbox, preAcceptQuestions, profiles, referralAttachments,
  referralOutcomeReports, referralProofLinks, referralRequests, referralTransitionEvents,
  referrerFastTrackLinks, requestShareLinks, requestSharePublications, requestShareQuotas,
  savedRoles, seekerAlertDigestReceipts, seekerAlerts, seekerJobAlerts, users,
} from "../drizzle/schema";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";

const NOW = new Date("2026-12-18T12:00:00.000Z");

function row(overrides: Row): Row {
  return overrides;
}

function fixture(extra: ReadonlyArray<readonly [MySqlTable, readonly Row[]]> = []) {
  return createInMemoryDrizzle([
    [users, [
      row({ id: 11, openId: "reviewer_seeker", email: SANDBOX_SEEKER_EMAIL, name: "Demo seeker", canonicalPersonId: 101 }),
      row({ id: 12, openId: "reviewer_referrer", email: SANDBOX_REFERRER_EMAIL, name: "Demo referrer", canonicalPersonId: 102 }),
      row({ id: 21, openId: "real_seeker", email: "real.seeker@example.com", name: "Real seeker", canonicalPersonId: 201 }),
      row({ id: 22, openId: "real_referrer", email: "real.referrer@example.com", name: "Real referrer", canonicalPersonId: 202 }),
    ]],
    [profiles, [
      row({ id: 1, userId: 11, accountType: "job_seeker", headline: "Old QA headline", isOnboarded: true }),
      row({ id: 2, userId: 12, accountType: "referrer", company: "old.example", workEmailDomain: "old.example", isOnboarded: true }),
    ]],
    [jobs, [
      row({ id: 501, title: "Old withdrawn demo role", company: "old.example", location: "Remote", isPrivateReferral: true }),
      row({ id: 502, title: "Old second demo role", company: "old.example", location: "Remote", isPrivateReferral: true }),
      row({ id: 601, title: "Real role", company: "real.example", location: "Remote", isPrivateReferral: true }),
    ]],
    [companyOpportunities, [row({ id: 701, ownerId: 12, companyDomain: "reviewer.skipwait.me", roleTitle: "Old demo post" })]],
    [referralRequests, [
      row({ id: 51, jobId: 501, jobSeekerId: 11, referrerId: 12, opportunityId: 701, status: "withdrawn", revision: 4, personalPitch: "old demo" }),
      row({ id: 52, jobId: 502, jobSeekerId: 11, referrerId: null, opportunityId: null, status: "withdrawn", revision: 2, personalPitch: "old demo two" }),
      row({ id: 61, jobId: 601, jobSeekerId: 21, referrerId: 22, opportunityId: null, status: "approved", revision: 2, personalPitch: "real request" }),
    ]],
    [referralTransitionEvents, [
      row({ id: 91, referralRequestId: 51, actorUserId: 12, action: "withdraw", fromStatus: "approved", resultingStatus: "withdrawn", resultingRevision: 4, operationKey: "old-1" }),
      row({ id: 92, referralRequestId: 61, actorUserId: 22, action: "review", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, operationKey: "real-1" }),
    ]],
    [notifications, [
      row({ id: 71, userId: 11, title: "Old demo alert", body: "old", category: "status" }),
      row({ id: 72, userId: 12, title: "Old demo alert two", body: "old", category: "referral" }),
      row({ id: 73, userId: 21, title: "Real alert", body: "real", category: "status" }),
    ]],
    [messages, [
      row({ id: 81, referralRequestId: 51, senderId: 11, recipientId: 12, body: "old demo message" }),
      row({ id: 82, referralRequestId: 61, senderId: 21, recipientId: 22, body: "real message" }),
    ]],
    [referralAttachments, [
      row({ id: 101, referralRequestId: 51, ownerId: 11, fileName: "demo.pdf" }),
      row({ id: 102, referralRequestId: 61, ownerId: 21, fileName: "real.pdf" }),
    ]],
    [requestShareLinks, [row({ id: 111, requestId: 51, canonicalPersonId: 101, state: "active" })]],
    [requestSharePublications, [row({ linkId: 111, companyId: 1 })]],
    [requestShareQuotas, [row({ canonicalPersonId: 101, createdAt: NOW })]],
    [referralProofLinks, [row({ id: 151, requestId: 51, seekerCanonicalPersonId: 101, referrerCanonicalPersonId: 102, createdByCanonicalPersonId: 102 })]],
    [openReferralInterests, [row({ id: 131, referralRequestId: 51, referrerPersonId: 102, seekerPersonId: 101, state: "accepted" })]],
    [openReferralOutbox, [row({ id: 141, consentId: 999, interestId: 131 })]],
    [preAcceptQuestions, [row({ questionId: "q-1", referralRequestId: 51, claimEventId: 91, referrerCanonicalPersonId: 102, seekerCanonicalPersonId: 101 })]],
    [preAcceptQuestionOutbox, [row({ id: 1, questionId: "q-1", recipientCanonicalPersonId: 102 })]],
    [referralOutcomeReports, [row({ id: 161, requestId: 51, acceptEventId: 91, actorUserId: 12, reporterPersonId: 101 })]],
    [seekerAlertDigestReceipts, [row({ id: 171, canonicalPersonId: 101, utcDay: "2026-12-18" })]],
    [seekerJobAlerts, [row({ id: 172, userId: 11, canonicalPersonId: 101 })]],
    [seekerAlerts, [row({ id: 173, userId: 11, companyDomain: "old.example" })]],
    [askDrafts, [row({ id: 174, userId: 11 })]],
    [savedRoles, [row({ id: 175, jobSeekerId: 11, jobId: 501 })]],
    [referrerFastTrackLinks, [row({ id: 176, referrerId: 12 })]],
    ...extra,
  ]);
}

describe("reset-demo-accounts", () => {
  it("clears old sandbox rows and leaves one labelled Referred journey; real rows stay untouched", async () => {
    const store = fixture();
    const summary = await resetDemoAccounts({ db: store.db as never, now: NOW });
    expect(summary).toMatchObject({ seekerUserId: 11, referrerUserId: 12, removedRequests: 2, removedNotifications: 2, removedMessages: 1 });
    expect(summary.requestId).toBeGreaterThan(61);
    expect(summary.jobId).toBeGreaterThan(601);

    const demoRequests = store.rows(referralRequests).filter(entry => entry.jobSeekerId === 11);
    expect(demoRequests).toHaveLength(1);
    expect(demoRequests[0]).toMatchObject({ id: summary.requestId, status: "intro_made", revision: 3, referrerId: 12, jobId: summary.jobId });
    expect(String(demoRequests[0]?.personalPitch)).toContain("Demo journey (sandbox)");
    expect(String(demoRequests[0]?.referrerMessage)).toContain("labelled demo journey");
    const job = store.rows(jobs).find(entry => entry.id === summary.jobId);
    expect(job).toMatchObject({ company: DEMO_JOURNEY.companyDomain, isPrivateReferral: true, title: DEMO_JOURNEY.jobTitle, targetRoleUrl: null });
    expect(String(job?.description)).toContain("Labelled sandbox demo journey");

    const events = store.rows(referralTransitionEvents).filter(entry => entry.referralRequestId === summary.requestId);
    expect(events.map(entry => [entry.action, entry.fromStatus, entry.resultingStatus, entry.resultingRevision, entry.actorUserId])).toEqual([
      ["claim", "pending", "pending", 1, 12],
      ["review", "pending", "approved", 2, 12],
      ["progress", "approved", "intro_made", 3, 12],
    ]);
    expect(events.at(-1)?.referenceId).toBe(DEMO_JOURNEY.referenceId);

    expect(store.rows(referralRequests).find(entry => entry.id === 61)).toMatchObject({ status: "approved", jobSeekerId: 21 });
    expect(store.rows(jobs).some(entry => entry.id === 601)).toBe(true);
    expect(store.rows(notifications).map(entry => entry.id)).toEqual([73]);
    expect(store.rows(messages).map(entry => entry.id)).toEqual([82]);
    expect(store.rows(referralAttachments).map(entry => entry.id)).toEqual([102]);
    expect(store.rows(referralTransitionEvents).some(entry => entry.id === 92)).toBe(true);
    expect(store.rows(referralTransitionEvents).some(entry => entry.id === 91)).toBe(false);
    for (const table of [requestShareLinks, requestSharePublications, requestShareQuotas, referralProofLinks, openReferralInterests, openReferralOutbox, preAcceptQuestions, preAcceptQuestionOutbox, referralOutcomeReports, seekerAlertDigestReceipts, seekerJobAlerts, seekerAlerts, askDrafts, savedRoles, referrerFastTrackLinks, companyOpportunities]) {
      expect(store.rows(table)).toEqual([]);
    }
    expect(store.rows(profiles).find(entry => entry.userId === 12)).toMatchObject({
      workEmailDomain: SANDBOX_REFERRER_EMAIL.split("@")[1], workEmailVerifiedAt: NOW, headline: "Demo referrer (sandbox)", isOnboarded: true,
    });
    expect(store.rows(profiles).find(entry => entry.userId === 11)).toMatchObject({ headline: "Demo seeker (sandbox)", isOnboarded: true });
  });

  it("is idempotent: a second reset replaces the seeded journey instead of duplicating it", async () => {
    const store = fixture();
    await resetDemoAccounts({ db: store.db as never, now: NOW });
    const second = await resetDemoAccounts({ db: store.db as never, now: new Date(NOW.getTime() + 60_000) });
    expect(second).toMatchObject({ removedRequests: 1, removedNotifications: 0, removedMessages: 0 });
    expect(store.rows(referralRequests).filter(entry => entry.jobSeekerId === 11)).toHaveLength(1);
    expect(store.rows(referralRequests).filter(entry => entry.jobSeekerId === 21)).toHaveLength(1);
    expect(store.rows(jobs).filter(entry => entry.company === DEMO_JOURNEY.companyDomain)).toHaveLength(1);
    expect(store.rows(referralTransitionEvents).filter(entry => entry.referralRequestId === second.requestId)).toHaveLength(3);
    expect(store.rows(referralRequests).find(entry => entry.id === second.requestId)?.jobId).toBe(second.jobId);
  });

  it("refuses when a demo-named row has the wrong reviewer openId", async () => {
    const store = createInMemoryDrizzle([[users, [row({ id: 11, openId: "someone_else", email: SANDBOX_SEEKER_EMAIL, canonicalPersonId: 101 }), row({ id: 12, openId: "reviewer_referrer", email: SANDBOX_REFERRER_EMAIL, canonicalPersonId: 102 })]]]);
    await expect(resetDemoAccounts({ db: store.db as never, now: NOW })).rejects.toThrow(/expected openId reviewer_seeker/);
    expect(store.rows(users)).toHaveLength(2);
  });

  it("refuses and rolls back when a demo request reached a real referrer", async () => {
    const store = fixture([[referralRequests, [
      row({ id: 51, jobId: 501, jobSeekerId: 11, referrerId: 22, status: "withdrawn", revision: 1, personalPitch: "mixed" }),
    ]], [notifications, []]]);
    await expect(resetDemoAccounts({ db: store.db as never, now: NOW })).rejects.toThrow(/request 51 reached a real referrer/);
    expect(store.rows(referralRequests)).toHaveLength(1);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("refuses when a demo request has a message with a real account", async () => {
    const store = fixture([[messages, [row({ id: 81, referralRequestId: 51, senderId: 11, recipientId: 21, body: "mixed" })]], [notifications, []]]);
    await expect(resetDemoAccounts({ db: store.db as never, now: NOW })).rejects.toThrow(/message 81 involves a real account/);
    expect(store.rows(referralRequests)).toHaveLength(3);
  });
});
