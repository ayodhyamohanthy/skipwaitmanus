// ASK-held-email (D-060, D-047): the pending-action email for a waiting request that became held for credit when
// an available verified referrer first appeared. Pure copy/decision tests first, then the outbox sweep against the
// in-memory tables the other email sweeps use.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { askReconfirmEmailOutbox, canonicalPeople, coverageHeldEmailOutbox, jobs, preAcceptQuestionOutbox, profiles, referralRequests, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createCoverageHeldEmailSweep, type CoverageHeldEmailSweepDeps } from "./coverageHeldEmail";
import {
  COVERAGE_HELD_EMAIL_MAX_ATTEMPTS, COVERAGE_HELD_EMAIL_PATH, coverageHeldEmailDay, coverageHeldEmailLink,
  coverageHeldEmailMessage, coverageHeldEmailRetryAt, decideCoverageHeldEmail,
} from "../shared/coverageHeldEmail";

const base = {
  status: "pending", waitingForCoverage: true, held: true, recipientIsSeeker: true, withdrawn: false, closed: false,
  alreadySent: false, suspended: false, erased: false, paused: false, notifyNewAsk: true,
  hasEmail: true, samePersonEmailedToday: false,
} as const;

describe("coverageHeldEmail copy (D-060, D-047)", () => {
  it("builds the pending-action email in the D-047 words with one direct /requests link and no request text", () => {
    const message = coverageHeldEmailMessage({ origin: "https://skipwait.me", company: "acme.com" });
    expect(message.subject).toBe("Add a credit to send your referral request");
    expect(message.text).toContain("A verified employee at acme.com can see referral requests now. Add a credit to send yours.");
    expect(message.text).toContain("Nothing is charged until your referral request is sent.");
    expect(message.text).toContain(coverageHeldEmailLink("https://skipwait.me"));
    expect(coverageHeldEmailLink("https://skipwait.me/")).toBe(`https://skipwait.me${COVERAGE_HELD_EMAIL_PATH}`);
    expect(COVERAGE_HELD_EMAIL_PATH).toBe("/requests");
    expect(message.text).not.toMatch(/token|expire|deadline|guaranteed|referrer name|people are|others are|urgent/i);
    expect(message.text.match(/https?:\/\//g)).toHaveLength(1);
  });

  it("uses the level-cost phrase when level pricing is on", () => {
    const message = coverageHeldEmailMessage({ origin: "https://skipwait.me", company: "acme.com", levelCost: true });
    expect(message.subject).toBe("Add credits to send your referral request");
    expect(message.text).toContain("Add credits to send yours.");
  });
});

describe("decideCoverageHeldEmail", () => {
  it("sends for a held request whose seeker can be emailed", () => {
    expect(decideCoverageHeldEmail(base)).toEqual({ action: "send" });
  });

  it("skips a request already emailed once", () => {
    expect(decideCoverageHeldEmail({ ...base, alreadySent: true })).toEqual({ action: "skip", reason: "already_sent" });
  });

  it.each([
    [{ withdrawn: true, status: "withdrawn" }, "withdrawn"],
    [{ closed: true, status: "closed" }, "closed"],
    [{ waitingForCoverage: false, held: false }, "no_longer_held"],
    [{ held: false }, "no_longer_held"],
    [{ waitingForCoverage: false }, "no_longer_held"],
    [{ status: "approved" }, "no_longer_held"],
    [{ recipientIsSeeker: false }, "no_longer_held"],
    [{ suspended: true }, "suspended"],
    [{ erased: true }, "erased"],
    [{ paused: true }, "paused"],
    [{ notifyNewAsk: false }, "notify_new_ask_off"],
    [{ hasEmail: false }, "no_email"],
  ] as const)("skips %j with reason %s", (change, reason) => {
    expect(decideCoverageHeldEmail({ ...base, ...change })).toEqual({ action: "skip", reason });
  });

  it("defers a second pending-action email for the same person on one UTC day to the next UTC day", () => {
    expect(decideCoverageHeldEmail({ ...base, samePersonEmailedToday: true })).toEqual({ action: "defer", reason: "daily_cap" });
  });

  it("bounds the retry backoff and allows one retry", () => {
    const now = new Date("2027-01-02T12:00:00.000Z");
    expect(COVERAGE_HELD_EMAIL_MAX_ATTEMPTS).toBe(2);
    expect(coverageHeldEmailRetryAt(now, 1).toISOString()).toBe("2027-01-02T12:05:00.000Z");
    expect(coverageHeldEmailRetryAt(now, 50).toISOString()).toBe("2027-01-02T13:00:00.000Z");
    const day = coverageHeldEmailDay(now);
    expect(day.dayStart.toISOString()).toBe("2027-01-02T00:00:00.000Z");
    expect(day.nextDay.toISOString()).toBe("2027-01-03T00:00:00.000Z");
  });
});

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const NOW = new Date("2027-01-02T12:00:00.000Z");
const NEXT_DAY = new Date("2027-01-03T00:00:00.000Z");
const ORIGIN = "https://skipwait.me.test";

type SeedOptions = {
  outbox?: Array<Partial<Row>>;
  request?: Partial<Row>;
  extraRequests?: Array<Partial<Row>>;
  seeker?: Partial<Row>;
  person?: Partial<Row>;
  profile?: Partial<Row> | null;
  reconfirm?: Array<Partial<Row>>;
  preAccept?: Array<Partial<Row>>;
};

function seed(options: SeedOptions = {}) {
  const job = full(jobs, { id: 11, title: "Product Designer", company: "acme.com", createdAt: NOW, updatedAt: NOW });
  const request = full(referralRequests, { id: 501, jobId: 11, jobSeekerId: 7, referrerId: null, status: "pending", revision: 2, waitingForCoverage: true, coverageHeldAt: NOW, personalPitch: "Secret pitch sentence that never goes in the email.", createdAt: NOW, updatedAt: NOW, ...options.request });
  const seeker = full(users, { id: 7, openId: "seeker", email: "seeker@example.test", suspended: false, canonicalPersonId: 10, ...options.seeker });
  const person = full(canonicalPeople, { id: 10, suspended: false, ...options.person });
  const profile = full(profiles, { id: 41, userId: 7, paused: false, notifyNewAsk: true, ...(options.profile ?? {}) });
  const outbox = full(coverageHeldEmailOutbox, { id: 1, requestId: 501, recipientUserId: 7, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW, ...(options.outbox?.[0] ?? {}) });
  const extraOutbox = (options.outbox ?? []).slice(1).map((row, index) => full(coverageHeldEmailOutbox, { id: index + 2, requestId: 502 + index, recipientUserId: 7, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW, ...row }));
  const extraRequests = (options.extraRequests ?? []).map((row, index) => full(referralRequests, { id: 502 + index, jobId: 11, jobSeekerId: 7, referrerId: null, status: "pending", revision: 2, waitingForCoverage: true, coverageHeldAt: NOW, personalPitch: "Secret extra pitch.", createdAt: NOW, updatedAt: NOW, ...row }));
  const reconfirm = (options.reconfirm ?? []).map((row, index) => full(askReconfirmEmailOutbox, { id: index + 1, requestId: 601 + index, recipientUserId: 7, status: "sent", attemptCount: 1, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: NOW, providerMessageId: "prev-1", failureCode: null, createdAt: NOW, updatedAt: NOW, ...row }));
  const preAccept = (options.preAccept ?? []).map((row, index) => full(preAcceptQuestionOutbox, { id: index + 1, questionId: `00000000-0000-4000-8000-00000000000${index + 1}`, operation: "ask", recipientCanonicalPersonId: 10, status: "sent", attemptCount: 1, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: NOW, providerMessageId: "prev-1", failureCode: null, createdAt: NOW, updatedAt: NOW, ...row }));
  store.reset([
    [jobs, [job]],
    [referralRequests, [request, ...extraRequests]],
    [users, [seeker]],
    [canonicalPeople, [person]],
    [profiles, options.profile === null ? [] : [profile]],
    [coverageHeldEmailOutbox, [outbox, ...extraOutbox]],
    [askReconfirmEmailOutbox, reconfirm],
    [preAcceptQuestionOutbox, preAccept],
  ]);
}

const sentResult = () => ({ sent: true as const, reason: "sent" as const, requestId: "prov-1" });
const sweepOf = (now = NOW, deps: CoverageHeldEmailSweepDeps = {}) =>
  createCoverageHeldEmailSweep(store.db as never, { clock: () => now, publicOrigin: () => ORIGIN, ...deps })({ now, leaseOwner: "worker-1" });

describe("coverageHeldEmail sweep (ASK-held-email)", () => {
  it("sends one email with the direct /requests link and no request text, then never sends that request again", async () => {
    seed();
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const input = send.mock.calls[0]![0];
    expect(input.to).toBe("seeker@example.test");
    expect(input.subject).toBe("Add a credit to send your referral request");
    expect(String(input.text)).toContain(`${ORIGIN}/requests`);
    expect(String(input.text)).toContain("A verified employee at acme.com can see referral requests now. Add a credit to send yours.");
    expect(String(input.text)).toContain("Nothing is charged until your referral request is sent.");
    expect(String(input.text)).not.toContain("Secret pitch");
    expect(String(input.text)).not.toContain("Product Designer");
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "sent", providerMessageId: "prov-1", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1 });
    expect(await sweepOf(new Date(NOW.getTime() + 3_600_000), { sendEmail: send })).toEqual({ claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("re-leases an expired claim to one worker and sends once", async () => {
    seed({ outbox: [{ status: "leased", leaseOwner: "crashed-worker", leaseExpiresAt: new Date(NOW.getTime() - 1_000), attemptCount: 0 }] });
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await sweepOf(NOW, { sendEmail: send })).toMatchObject({ claimed: 0, sent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends only the first pending-action email to one person on one UTC day and defers the second to the next UTC day", async () => {
    seed({
      outbox: [{ requestId: 501 }, { requestId: 502 }],
      extraRequests: [{ id: 502, personalPitch: "Second secret pitch." }],
    });
    const send = vi.fn(async () => sentResult());
    const first = await sweepOf(NOW, { sendEmail: send });
    expect(first).toEqual({ claimed: 2, sent: 1, skipped: 0, deferred: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.rows(coverageHeldEmailOutbox).find(row => row.id === 2)).toMatchObject({ status: "failed", failureCode: "daily_cap", nextAttemptAt: NEXT_DAY });
    const next = await sweepOf(NEXT_DAY, { sendEmail: send });
    expect(next).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["delivered", { request: { waitingForCoverage: false, coverageHeldAt: null } }, "no_longer_held"],
    ["back to waiting with no employee", { request: { waitingForCoverage: true, coverageHeldAt: null } }, "no_longer_held"],
    ["withdrawn", { request: { status: "withdrawn" } }, "withdrawn"],
    ["closed", { request: { status: "closed" } }, "closed"],
    ["another seeker's request", { request: { jobSeekerId: 99 } }, "no_longer_held"],
    ["suspended account", { seeker: { suspended: true } }, "suspended"],
    ["suspended person", { person: { suspended: true } }, "suspended"],
    ["erased account", { seeker: { email: null, suspended: false } }, "erased"],
    ["missing email", { seeker: { email: "" } }, "no_email"],
    ["paused profile", { profile: { paused: true } }, "paused"],
    ["new-request email switched off", { profile: { notifyNewAsk: false } }, "notify_new_ask_off"],
  ] as const)("skips %s with no email sent and records the reason", async (_label, options, reason) => {
    seed(options as SeedOptions);
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, deferred: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "skipped", failureCode: reason, sentAt: null, leaseOwner: null });
  });

  it("sends for a missing profile or a default profile", async () => {
    seed({ profile: null });
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("counts a same-day ask-reconfirm pending-action email toward the person's one email per UTC day", async () => {
    seed({ reconfirm: [{ status: "sent", createdAt: NOW }] });
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "failed", failureCode: "daily_cap", nextAttemptAt: NEXT_DAY });
  });

  it("counts a same-day pre-accept question email toward the person's one email per UTC day", async () => {
    seed({ preAccept: [{ recipientCanonicalPersonId: 10, status: "sent", createdAt: NOW }] });
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "failed", failureCode: "daily_cap", nextAttemptAt: NEXT_DAY });
  });

  it("records a provider failure with backoff and retries once, then stops", async () => {
    seed();
    const failing = vi.fn(async () => ({ sent: false as const, reason: "delivery_failed" as const }));
    expect(await sweepOf(NOW, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 0, failed: 1 });
    const row = store.rows(coverageHeldEmailOutbox)[0] as { status: string; failureCode: string; attemptCount: number; nextAttemptAt: Date };
    expect(row).toMatchObject({ status: "failed", failureCode: "delivery_failed", attemptCount: 1 });
    expect(row.nextAttemptAt.toISOString()).toBe("2027-01-02T12:05:00.000Z");
    expect(await sweepOf(new Date(NOW.getTime() + 60_000), { sendEmail: failing })).toMatchObject({ claimed: 0 });
    expect(await sweepOf(row.nextAttemptAt, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 0, failed: 1 });
    expect(failing).toHaveBeenCalledTimes(2);
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "failed", attemptCount: 2 });
    expect(await sweepOf(new Date(NOW.getTime() + 86_400_000), { sendEmail: failing })).toMatchObject({ claimed: 0 });
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("records a thrown provider error as unknown and retries within bounds", async () => {
    seed();
    const throwing = vi.fn(async () => { throw new Error("socket hang up"); });
    expect(await sweepOf(NOW, { sendEmail: throwing })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 0, failed: 1 });
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ status: "unknown", failureCode: "delivery_error", attemptCount: 1 });
    expect(store.rows(coverageHeldEmailOutbox)[0]).toMatchObject({ nextAttemptAt: coverageHeldEmailRetryAt(NOW, 1) });
    expect(throwing).toHaveBeenCalledTimes(1);
  });
});
