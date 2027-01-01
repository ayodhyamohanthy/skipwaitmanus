// NOTIFY-referrer-request (D-1115): the sweep that emails a verified referrer a waiting request, against the
// in-memory tables the other email sweeps use.
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { canonicalPeople, jobs, profiles, referralRequests, referrerRequestEmailOutbox, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { createReferrerRequestEmailSweep, referrerRequestEmailRetryAt, type ReferrerRequestEmailSweepDeps } from "./referrerRequestEmail";
import { REFERRER_REQUEST_EMAIL_SUBJECT } from "../shared/referrerRequestEmail";

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const NOW = new Date("2026-12-22T12:00:00.000Z");
const ORIGIN = "https://skipwait.me.test";

function seed(options: { outbox?: Partial<Row>; request?: Partial<Row>; referrer?: Partial<Row>; person?: Partial<Row>; profile?: Partial<Row> | null } = {}) {
  const job = full(jobs, { id: 11, title: "Backend Engineer", company: "Razorpay", createdAt: NOW, updatedAt: NOW });
  const request = full(referralRequests, { id: 601, jobId: 11, jobSeekerId: 7, referrerId: 9, status: "pending", revision: 1, waitingForCoverage: false, personalPitch: "Secret pitch that never goes in the email.", createdAt: NOW, updatedAt: NOW, ...options.request });
  const referrer = full(users, { id: 9, openId: "referrer", email: "referrer@example.test", suspended: false, canonicalPersonId: 20, ...options.referrer });
  const person = full(canonicalPeople, { id: 20, suspended: false, ...options.person });
  const profile = full(profiles, { id: 41, userId: 9, paused: false, notifyNewAsk: true, ...(options.profile ?? {}) });
  const outbox = full(referrerRequestEmailOutbox, { id: 1, requestId: 601, recipientUserId: 9, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NOW, sentAt: null, providerMessageId: null, failureCode: null, createdAt: NOW, updatedAt: NOW, ...(options.outbox ?? {}) });
  store.reset([[jobs, [job]], [referralRequests, [request]], [users, [referrer]], [canonicalPeople, [person]], [profiles, options.profile === null ? [] : [profile]], [referrerRequestEmailOutbox, [outbox]]]);
}

const sent = () => ({ sent: true as const, reason: "sent" as const, requestId: "prov-1" });
const sweepOf = (now = NOW, deps: ReferrerRequestEmailSweepDeps = {}) =>
  createReferrerRequestEmailSweep(store.db as never, { clock: () => now, publicOrigin: () => ORIGIN, ...deps })({ now, leaseOwner: "worker-1" });

describe("referrerRequestEmail sweep", () => {
  it("sends one email naming the role and company, never the candidate, and never sends that request twice", async () => {
    seed();
    const send = vi.fn(async () => sent());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, failed: 0 });
    const input = send.mock.calls[0]![0];
    expect(input.to).toBe("referrer@example.test");
    expect(input.subject).toBe(REFERRER_REQUEST_EMAIL_SUBJECT);
    expect(String(input.text)).toContain("Backend Engineer at Razorpay");
    // REFER-door-arrival: the link lands on the door with the company, the request and the role in it, so the
    // page can name both without a call - and it carries nothing the candidate wrote.
    const link = String(input.text).split("\n").find(line => line.startsWith(`${ORIGIN}/refer`)) ?? "";
    expect(link).toContain(`${ORIGIN}/refer?`);
    expect(link).toContain("company=");
    expect(link).toContain("request=");
    expect(link).toContain("role=");
    expect(link).not.toContain("note=");
    expect(String(input.text)).not.toContain("Secret pitch");
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "sent", providerMessageId: "prov-1", leaseOwner: null, attemptCount: 1 });
    expect(await sweepOf(new Date(NOW.getTime() + 3_600_000), { sendEmail: send })).toEqual({ claimed: 0, sent: 0, skipped: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("skips a request that is no longer waiting for this referrer", async () => {
    seed({ request: { referrerId: 99 } });
    const send = vi.fn(async () => sent());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "skipped", failureCode: "no_longer_the_referrer" });
  });

  it("skips a referrer with no address, and never emails a suspended one", async () => {
    seed({ referrer: { email: null } });
    const send = vi.fn(async () => sent());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    seed({ referrer: { suspended: true } });
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("never emails a referrer who turned the new-request email off, and keeps the request in their queue", async () => {
    seed({ profile: { notifyNewAsk: false } });
    const send = vi.fn(async () => sent());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "skipped", failureCode: "notify_new_ask_off" });
  });

  it("never emails a paused referrer, while a default or missing profile still sends", async () => {
    seed({ profile: { paused: true } });
    const send = vi.fn(async () => sent());
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 0, skipped: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "skipped", failureCode: "paused" });

    seed({ profile: null });
    expect(await sweepOf(NOW, { sendEmail: send })).toEqual({ claimed: 1, sent: 1, skipped: 0, failed: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries a provider failure once, then stops instead of nudging again", async () => {
    seed();
    const failing = vi.fn(async () => ({ sent: false as const, reason: "delivery_failed" as const }));
    expect(await sweepOf(NOW, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, failed: 1 });
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "unknown", attemptCount: 1, nextAttemptAt: referrerRequestEmailRetryAt(NOW, 1) });
    const later = referrerRequestEmailRetryAt(NOW, 1);
    expect(await sweepOf(later, { sendEmail: failing })).toEqual({ claimed: 1, sent: 0, skipped: 0, failed: 1 });
    expect(store.rows(referrerRequestEmailOutbox)[0]).toMatchObject({ status: "failed", attemptCount: 2 });
    expect(failing).toHaveBeenCalledTimes(2);
    expect(await sweepOf(new Date(later.getTime() + 3_600_000), { sendEmail: failing })).toEqual({ claimed: 0, sent: 0, skipped: 0, failed: 0 });
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
