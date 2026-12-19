// WAIT-reconfirm-email (D-060, D-061, D-631): the pure email contract, the sweep decision and (below) the
// outbox sweep against the real MySQL tables when the local e2e database is prepared.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { askReconfirmEmailOutbox, canonicalPeople, preAcceptQuestionOutbox, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createAskReconfirmEmailSweep, type AskReconfirmEmailSweepDeps } from "./askReconfirmEmail";
import { ASK_RECONFIRM_COST, ASK_RECONFIRM_NOTICE_TITLE, ASK_RECONFIRM_PROMPT } from "../shared/moneyCopy";
import {
  ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS, ASK_RECONFIRM_EMAIL_PATH, askReconfirmEmailDay, askReconfirmEmailLink,
  askReconfirmEmailMessage, askReconfirmEmailRetryAt, decideAskReconfirmEmail,
} from "../shared/askReconfirmEmail";

const base = {
  status: "pending", waitingForCoverage: true, reconfirmed: false, withdrawn: false, closed: false,
  alreadySent: false, suspended: false, erased: false, hasEmail: true, samePersonEmailedToday: false,
} as const;

describe("askReconfirmEmail copy (D-060, D-061)", () => {
  it("builds the pending-action email from the shared copy with one direct /requests link and no request text", () => {
    const message = askReconfirmEmailMessage("https://skipwait.me");
    expect(message.subject).toBe(ASK_RECONFIRM_NOTICE_TITLE);
    expect(message.text).toContain(ASK_RECONFIRM_PROMPT);
    expect(message.text).toContain(ASK_RECONFIRM_COST);
    expect(message.text).toContain(askReconfirmEmailLink("https://skipwait.me"));
    expect(askReconfirmEmailLink("https://skipwait.me/")).toBe(`https://skipwait.me${ASK_RECONFIRM_EMAIL_PATH}`);
    expect(ASK_RECONFIRM_EMAIL_PATH).toBe("/requests");
    expect(message.text).not.toMatch(/token|expire|deadline|days|guaranteed|referrer name/i);
    expect(message.text.match(/https?:\/\//g)).toHaveLength(1);
  });
});

describe("decideAskReconfirmEmail", () => {
  it("sends for a due old waiting request whose seeker can be emailed", () => {
    expect(decideAskReconfirmEmail(base)).toEqual({ action: "send" });
  });
  it("skips a request already emailed once, or when the switch was off before enqueueing", () => {
    expect(decideAskReconfirmEmail({ ...base, alreadySent: true })).toEqual({ action: "skip", reason: "already_sent" });
  });
  it.each([
    [{ reconfirmed: true }, "reconfirmed"],
    [{ withdrawn: true }, "withdrawn"],
    [{ closed: true }, "closed"],
    [{ status: "claimed" }, "no_longer_waiting"],
    [{ waitingForCoverage: false }, "no_longer_waiting"],
    [{ suspended: true }, "suspended"],
    [{ erased: true }, "erased"],
    [{ hasEmail: false }, "no_email"],
  ] as const)("skips %j with reason %s", (change, reason) => {
    expect(decideAskReconfirmEmail({ ...base, ...change })).toEqual({ action: "skip", reason });
  });
  it("defers a second due request for the same person on one UTC day to the next UTC day", () => {
    expect(decideAskReconfirmEmail({ ...base, samePersonEmailedToday: true })).toEqual({ action: "defer", reason: "daily_cap" });
  });
  it("bounds the retry backoff and allows one retry", () => {
    const now = new Date("2026-12-19T12:00:00.000Z");
    expect(ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS).toBe(2);
    expect(askReconfirmEmailRetryAt(now, 1).toISOString()).toBe("2026-12-19T12:05:00.000Z");
    expect(askReconfirmEmailRetryAt(now, 50).toISOString()).toBe("2026-12-19T13:00:00.000Z");
    const day = askReconfirmEmailDay(now);
    expect(day.dayStart.toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(day.nextDay.toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });
});


const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const NOW = new Date("2026-12-19T12:00:00.000Z");
const NEXT_DAY = new Date("2026-12-20T00:00:00.000Z");
const ORIGIN = "https://skipwait.me.test";

type SeedOptions = {
  outbox?: Array<Partial<Row>>;
  request?: Partial<Row>;
  seeker?: Partial<Row>;
  person?: Partial<Row>;
  events?: Array<Partial<Row>>;
  preAccept?: Array<Partial<Row>>;
  extraRequests?: Array<Partial<Row>>;
};

function seed(options: SeedOptions = {}) {
  const request = full(referralRequests, { id: 501, jobId: 11, jobSeekerId: 7, referrerId: null, status: "pending", revision: 2, waitingForCoverage: true, personalPitch: "Secret pitch sentence that never goes in the email.", createdAt: new Date(NOW.getTime() - 31 * 86_400_000), updatedAt: NOW, ...options.request });
  const seeker = full(users, { id: 7, openId: "seeker", email: "seeker@example.test", suspended: false, canonicalPersonId: 10, ...options.seeker });
  const person = full(canonicalPeople, { id: 10, suspended: false, ...options.person });
  const outbox = full(askReconfirmEmailOutbox, { id: 1, requestId: 501, recipientUserId: 7, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW, ...(options.outbox?.[0] ?? {}) });
  const extraOutbox = (options.outbox ?? []).slice(1).map((row, index) => full(askReconfirmEmailOutbox, { id: index + 2, requestId: 502 + index, recipientUserId: 7, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW, ...row }));
  const extraRequests = (options.extraRequests ?? []).map((row, index) => full(referralRequests, { id: 502 + index, jobId: 11, jobSeekerId: 7, referrerId: null, status: "pending", revision: 2, waitingForCoverage: true, personalPitch: "Secret extra pitch.", createdAt: new Date(NOW.getTime() - 31 * 86_400_000), updatedAt: NOW, ...row }));
  const events = (options.events ?? []).map((row, index) => full(referralTransitionEvents, { id: index + 1, referralRequestId: 501, actorUserId: 7, action: "reconfirmed", createdAt: NOW, ...row }));
  const preAccept = (options.preAccept ?? []).map((row, index) => full(preAcceptQuestionOutbox, { id: index + 1, questionId: `00000000-0000-4000-8000-00000000000${index + 1}`, operation: "ask", recipientCanonicalPersonId: 10, status: "sent", attemptCount: 1, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: NOW, providerMessageId: "prev-1", failureCode: null, createdAt: NOW, updatedAt: NOW, ...row }));
  store.reset([
    [canonicalPeople, [person]],
    [users, [seeker]],
    [referralRequests, [request, ...extraRequests]],
    [referralTransitionEvents, events],
    [askReconfirmEmailOutbox, [outbox, ...extraOutbox]],
    [preAcceptQuestionOutbox, preAccept],
  ]);
}

const sentResult = () => ({ sent: true as const, reason: "sent" as const, requestId: "prov-1" });
const sweepOf = (now = NOW, deps: AskReconfirmEmailSweepDeps = {}) => createAskReconfirmEmailSweep(store.db as never, { clock: () => now, publicOrigin: () => ORIGIN, ...deps })({ now, leaseOwner: "worker-1" });

describe("askReconfirmEmail sweep (WAIT-reconfirm-email)", () => {
  it("sends one email with the direct /requests link and no request text, then never sends that request again", async () => {
    seed();
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const input = send.mock.calls[0]![0];
    expect(input.to).toBe("seeker@example.test");
    expect(input.subject).toBe(ASK_RECONFIRM_NOTICE_TITLE);
    expect(String(input.text)).toContain(`${ORIGIN}/requests`);
    expect(String(input.text)).not.toContain("Secret pitch");
    expect(String(input.text)).not.toContain("Engineer");
    expect(store.rows(askReconfirmEmailOutbox)[0]).toMatchObject({ status: "sent", providerMessageId: "prov-1", leaseOwner: null, leaseExpiresAt: null, attemptCount: 1 });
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

  it("sends only the first email to one person on one UTC day and defers the second to the next UTC day", async () => {
    seed({
      outbox: [{ requestId: 501 }, { requestId: 502 }],
      extraRequests: [{ id: 502, personalPitch: "Second secret pitch." }],
    });
    const send = vi.fn(async () => sentResult());
    const first = await sweepOf(NOW, { sendEmail: send });
    expect(first).toEqual({ claimed: 2, sent: 1, skipped: 0, deferred: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.rows(askReconfirmEmailOutbox).find(row => row.id === 2)).toMatchObject({ status: "failed", failureCode: "daily_cap", nextAttemptAt: NEXT_DAY });
    const next = await sweepOf(NEXT_DAY, { sendEmail: send });
    expect(next).toEqual({ claimed: 1, sent: 1, skipped: 0, deferred: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["reconfirmed", { events: [{ action: "reconfirmed" }] }, "reconfirmed"],
    ["withdrawn", { request: { status: "withdrawn" } }, "withdrawn"],
    ["closed", { request: { status: "closed" } }, "closed"],
    ["suspended", { seeker: { suspended: true } }, "suspended"],
    ["person suspended", { person: { suspended: true } }, "suspended"],
    ["erased", { seeker: { email: null, suspended: false } }, "erased"],
    ["missing email", { seeker: { email: "" } }, "no_email"],
    ["no longer waiting", { request: { waitingForCoverage: false } }, "no_longer_waiting"],
  ] as const)("skips %s with no email sent and records the reason", async (_label, options, reason) => {
    seed(options as SeedOptions);
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, deferred: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(askReconfirmEmailOutbox)[0]).toMatchObject({ status: "skipped", failureCode: reason, sentAt: null, leaseOwner: null });
  });

  it("records a provider failure and retries once with backoff, then stops", async () => {
    seed();
    const failing = vi.fn(async () => ({ sent: false as const, reason: "delivery_failed" as const }));
    expect(await sweepOf(NOW, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 0, failed: 1 });
    const row = store.rows(askReconfirmEmailOutbox)[0] as { status: string; failureCode: string; attemptCount: number; nextAttemptAt: Date };
    expect(row).toMatchObject({ status: "failed", failureCode: "delivery_failed", attemptCount: 1 });
    expect(row.nextAttemptAt.toISOString()).toBe("2026-12-19T12:05:00.000Z");
    expect(await sweepOf(new Date(NOW.getTime() + 60_000), { sendEmail: failing })).toMatchObject({ claimed: 0 });
    expect(await sweepOf(row.nextAttemptAt, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 0, failed: 1 });
    expect(failing).toHaveBeenCalledTimes(2);
    expect(store.rows(askReconfirmEmailOutbox)[0]).toMatchObject({ status: "failed", attemptCount: 2 });
    expect(await sweepOf(new Date(NOW.getTime() + 86_400_000), { sendEmail: failing })).toMatchObject({ claimed: 0 });
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("counts a same-day pre-accept question email toward the person's one pending-action email per UTC day", async () => {
    seed({ preAccept: [{ recipientCanonicalPersonId: 10, status: "sent", createdAt: NOW }] });
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 0, deferred: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(askReconfirmEmailOutbox)[0]).toMatchObject({ status: "failed", failureCode: "daily_cap", nextAttemptAt: NEXT_DAY });
  });

  it("sends nothing while ASK_RECONFIRM_ENABLED is false", async () => {
    seed();
    const send = vi.fn(async () => sentResult());
    expect(await sweepOf(NOW, { sendEmail: send, enabled: () => false })).toEqual({ claimed: 0, sent: 0, skipped: 0, deferred: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(askReconfirmEmailOutbox)[0]).toMatchObject({ status: "pending", attemptCount: 0 });
  });
});
