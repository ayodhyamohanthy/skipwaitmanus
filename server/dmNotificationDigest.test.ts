// FIRSTVISIT-seeker-email-steps (packet §2.4): daily digest of the unread direct-message outbox.
// Red-first tests: the job module did not exist before this row.
import { describe, expect, it, vi } from "vitest";
import {
  DM_NOTIFICATION_DIGEST_JOB,
  buildDmNotificationDigestEmail,
  createDmNotificationDigest,
  type DmNotificationDigestDeps,
  type DmNotificationOutboxCandidate,
} from "./dmNotificationDigest";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";
import { SCHEDULED_JOB_NAMES } from "../shared/scheduledJobs";

const NOW = Date.parse("2026-12-17T09:00:00.000Z");
const HOUR = 3_600_000;
const ORIGIN = "https://skipwait.me";
const row = (id: number, recipientId: number, overrides: Partial<DmNotificationOutboxCandidate> = {}): DmNotificationOutboxCandidate => ({
  id, messageId: id + 100, recipientId, senderId: 99, attemptCount: 0, readAt: null, ...overrides,
});
const output = { processed: 0, failed: 0 };

function harness(overrides: Partial<DmNotificationDigestDeps> = {}) {
  const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const calls = { list: [] as Date[], sentToday: [] as number[][], claims: [] as number[][], markedSent: [] as number[][], skipped: [] as number[][], failed: [] as Array<{ ids: readonly number[]; now: Date; nextAttemptAt: Date }>, capture: [] as unknown[][], blocked: [] as Array<[number, number[]]> };
  const deps: DmNotificationDigestDeps = {
    enabled: overrides.enabled ?? (() => true),
    listDue: async (now, limit) => { calls.list.push(now); return overrides.listDue ? overrides.listDue(now, limit) : []; },
    hasSentDigestToday: async (ids, dayStart, dayEnd) => { calls.sentToday.push([...ids]); return overrides.hasSentDigestToday ? overrides.hasSentDigestToday(ids, dayStart, dayEnd) : new Set<number>(); },
    getRecipientEmail: async recipientId => overrides.getRecipientEmail ? overrides.getRecipientEmail(recipientId) : `user${recipientId}@example.com`,
    claim: async (ids, now, leaseUntil) => { calls.claims.push([...ids]); return overrides.claim ? overrides.claim(ids, now, leaseUntil) : ids; },
    markSent: async (ids, sentAt) => { calls.markedSent.push([...ids]); await overrides.markSent?.(ids, sentAt); },
    markSkipped: async ids => { calls.skipped.push([...ids]); await overrides.markSkipped?.(ids); },
    markFailed: async (ids, now, nextAttemptAt) => { calls.failed.push({ ids: [...ids], now, nextAttemptAt }); await overrides.markFailed?.(ids, now, nextAttemptAt); },
    sendEmail: async input => { sent.push(input); return overrides.sendEmail ? overrides.sendEmail(input) : { sent: true, reason: "sent" }; },
    blocked: async (recipientId, senderIds) => { calls.blocked.push([recipientId, [...senderIds]]); return overrides.blocked ? overrides.blocked(recipientId, senderIds) : new Set<number>(); },
    origin: overrides.origin ?? (() => ORIGIN),
    capture: overrides.capture ?? ((error, context) => { calls.capture.push([error, context]); }),
  };
  return { deps, sent, calls, run: createDmNotificationDigest(deps) };
}
const at = (nowMs: number) => ({ nowMs, windowKey: "2026-12-17T09:00Z" });

describe("dm-notification-digest job registration and switch", () => {
  it("is registered in the scheduled-jobs contract and registry", () => {
    expect(DM_NOTIFICATION_DIGEST_JOB).toBe("dm-notification-digest");
    expect(SCHEDULED_JOB_NAMES).toContain(DM_NOTIFICATION_DIGEST_JOB);
    expect(SCHEDULED_JOB_NAMES.filter(name => name === DM_NOTIFICATION_DIGEST_JOB)).toHaveLength(1);
    expect(SCHEDULED_JOBS.find(job => job.name === DM_NOTIFICATION_DIGEST_JOB)).toMatchObject({ name: DM_NOTIFICATION_DIGEST_JOB, windowMs: HOUR, leaseMs: 5 * 60_000 });
  });

  it("does nothing while the shared switch is off", async () => {
    const h = harness({ enabled: () => false, listDue: async () => { throw new Error("must not read"); } });
    expect(await h.run(at(NOW))).toEqual(output);
    expect(h.sent).toEqual([]);
  });
});

describe("dm-notification-digest grouping and idempotency", () => {
  it("sends one digest per recipient for unread messages, marks only the included rows sent, skips read rows", async () => {
    const h = harness({ listDue: async () => [row(1, 7), row(2, 7), row(3, 8), row(4, 7, { readAt: new Date(NOW - HOUR) })] });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 2, failed: 0 });
    expect(h.calls.skipped).toEqual([[4]]);
    expect(h.calls.claims).toEqual([[1, 2], [3]]);
    expect(h.sent.map(mail => mail.to)).toEqual(["user7@example.com", "user8@example.com"]);
    expect(h.sent[0].subject).toBe("You have 2 unread messages on SkipWait");
    expect(h.sent[0].text).toContain("You have 2 unread messages on SkipWait.");
    expect(h.sent[0].text).toContain(`${ORIGIN}/messages`);
    expect(h.sent[1].subject).toBe("You have 1 unread message on SkipWait");
    // No message body or sender detail is in the email; only the count and the direct link.
    expect(JSON.stringify(h.sent)).not.toMatch(/body|sender|secret message/i);
    expect(h.calls.markedSent).toEqual([[1, 2], [3]]);
    expect(h.calls.failed).toEqual([]);
  });

  it("sends at most one digest per recipient per UTC day even when a new message arrives later", async () => {
    const sentToday = new Set<number>([7]);
    const h = harness({ listDue: async () => [row(1, 7), row(2, 8)], hasSentDigestToday: async () => sentToday });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent.map(mail => mail.to)).toEqual(["user8@example.com"]);
    expect(h.calls.claims).toEqual([[2]]);
    expect(h.calls.sentToday).toEqual([[7, 8]]);
  });

  it("passes the exact UTC day bounds to the daily receipt check and retries the skipped row the next day", async () => {
    const bounds: Array<[Date, Date]> = [];
    let sent = new Set<number>([7]);
    const h = harness({
      listDue: async () => [row(1, 7), row(2, 8)],
      hasSentDigestToday: async (_ids, dayStart, dayEnd) => { bounds.push([dayStart, dayEnd]); return sent; },
    });
    await h.run(at(NOW));
    const nextDay = NOW + 24 * HOUR;
    sent = new Set<number>();
    await h.run(at(nextDay));
    expect(bounds[0]).toEqual([new Date("2026-12-17T00:00:00.000Z"), new Date("2026-12-18T00:00:00.000Z")]);
    expect(bounds[1]).toEqual([new Date("2026-12-18T00:00:00.000Z"), new Date("2026-12-19T00:00:00.000Z")]);
    expect(h.sent.map(mail => mail.to)).toEqual(["user8@example.com", "user7@example.com", "user8@example.com"]);
  });

  it("skips a recipient with no usable email without failing or looping", async () => {
    const h = harness({ listDue: async () => [row(1, 7)], getRecipientEmail: async () => null });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 0, failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.calls.skipped).toEqual([[1]]);
  });

  it("does not send if the claim takes no rows", async () => {
    const h = harness({ listDue: async () => [row(1, 7)], claim: async () => [] });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 0, failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.calls.markedSent).toEqual([]);
  });
});

describe("dm-notification-digest block rule (DM-block-enforcement)", () => {
  it("skips a row whose sender is blocked with the recipient and counts only the rest", async () => {
    const h = harness({
      listDue: async () => [row(1, 7, { senderId: 22 }), row(2, 7, { senderId: 33 }), row(3, 8, { senderId: 22 })],
      blocked: async recipientId => recipientId === 7 ? new Set([22]) : new Set<number>(),
    });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 2, failed: 0 });
    expect(h.calls.blocked).toContainEqual([7, [22, 33]]);
    expect(h.calls.skipped).toContainEqual([1]);
    expect(h.calls.claims).toEqual([[2], [3]]);
    expect(h.sent.map(mail => mail.subject)).toEqual(["You have 1 unread message on SkipWait", "You have 1 unread message on SkipWait"]);
  });

  it("sends no digest when every unread row for the recipient is from a blocked sender", async () => {
    const h = harness({ listDue: async () => [row(1, 7, { senderId: 22 })], blocked: async () => new Set([22]) });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 0, failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.calls.skipped).toContainEqual([1]);
    expect(h.calls.claims).toEqual([]);
  });

  it("still sends and reports when the block lookup throws (fail-open)", async () => {
    const h = harness({ listDue: async () => [row(1, 7, { senderId: 22 })], blocked: async () => { throw new Error("userBlocks missing"); } });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent.map(mail => mail.to)).toEqual(["user7@example.com"]);
    expect(h.calls.capture).toHaveLength(1);
    expect(h.calls.capture[0][1]).toMatchObject({ job: DM_NOTIFICATION_DIGEST_JOB, recipientId: 7 });
  });
});

describe("dm-notification-digest failure handling", () => {
  it("marks rows failed with a retry time and reports to Sentry when the provider refuses", async () => {
    const h = harness({ listDue: async () => [row(1, 7), row(2, 7)], sendEmail: async () => ({ sent: false, reason: "delivery_failed" }) });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(result.firstError).toBeInstanceOf(Error);
    expect(h.calls.failed).toEqual([{ ids: [1, 2], now: new Date(NOW), nextAttemptAt: new Date(NOW + HOUR) }]);
    expect(h.calls.capture).toHaveLength(1);
    expect(h.calls.capture[0][1]).toMatchObject({ job: DM_NOTIFICATION_DIGEST_JOB, recipientId: 7 });
    expect(h.calls.markedSent).toEqual([]);
  });

  it("marks rows failed and reports to Sentry when the provider throws", async () => {
    const h = harness({ listDue: async () => [row(1, 7)], sendEmail: async () => { throw new Error("provider down"); } });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(h.calls.failed).toHaveLength(1);
    expect(h.calls.capture).toHaveLength(1);
    expect(h.calls.capture[0][0]).toBeInstanceOf(Error);
  });

  it("fails loudly without a public origin instead of sending a relative link", async () => {
    const h = harness({ listDue: async () => [row(1, 7)], origin: () => undefined });
    await expect(h.run(at(NOW))).rejects.toThrow(/origin/i);
    expect(h.sent).toEqual([]);
  });
});

describe("digest email copy", () => {
  it("is referral-safe, escaped, and carries only the count and the direct messages link", () => {
    const mail = buildDmNotificationDigestEmail({ count: 1, messagesUrl: `${ORIGIN}/messages?x="><script>` });
    expect(mail.subject).toBe("You have 1 unread message on SkipWait");
    expect(mail.text).toContain(`${ORIGIN}/messages?x="><script>`);
    expect(mail.html).toContain("&quot;&gt;&lt;script&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain(`${ORIGIN}/messages?x=&quot;&gt;&lt;script&gt;`);
  });
});
