// ADMIN-alert-seat-follows-config (D-400): operational alerts go to the founder as primary and to the
// administrator as a copy, and the administrator seat is the one SKIPWAIT_ADMIN_EMAIL names. These pins
// fail before the change (the copies are the literal admin@skipwait.me in every alert path) and pass
// after: an unset or default seat keeps today's copies, a handed-over seat receives every alert copy,
// the founder is never copied twice, and pre-change billing review envelopes remain readable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendTransactionalEmail = vi.hoisted(() => vi.fn(async (_input: { to: string; subject: string; text: string }) => ({ sent: true, reason: "sent" as const })));
vi.mock("./emailDelivery", async importOriginal => {
  const actual = await importOriginal<typeof import("./emailDelivery")>();
  return { ...actual, sendTransactionalEmail };
});

import { jobWindowKey } from "../shared/scheduledJobs";
import { FOUNDER_SUPER_ADMIN_EMAIL, administratorCopyRecipients, operationalAlertRecipients } from "./_core/adminIdentity";
import { reviewEnvelope, validReviewEnvelopeRecipients } from "./billingReviewOutbox";
import { createDailyOpsCheck } from "./dailyOpsCheck";
import { defaultMoneyCheckDeps } from "./dailyMoneyCheck";
import { sendAdminAlertEmail } from "./errorAlerting";

const DAY = 24 * 60 * 60_000;
const HANDOVER = "new-admin@example.test";

beforeEach(() => {
  sendTransactionalEmail.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the administrator copy follows the configured administrator seat (D-400)", () => {
  it("administratorCopyRecipients reads SKIPWAIT_ADMIN_EMAIL, defaults to admin@skipwait.me and never repeats the founder", () => {
    expect(administratorCopyRecipients(undefined)).toEqual(["admin@skipwait.me"]);
    expect(administratorCopyRecipients("")).toEqual(["admin@skipwait.me"]);
    expect(administratorCopyRecipients("admin@skipwait.me")).toEqual(["admin@skipwait.me"]);
    expect(administratorCopyRecipients(" New-Admin@Example.test ")).toEqual([HANDOVER]);
    expect(administratorCopyRecipients(FOUNDER_SUPER_ADMIN_EMAIL)).toEqual([]);
    expect(operationalAlertRecipients(undefined)).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "admin@skipwait.me"]);
    expect(operationalAlertRecipients(HANDOVER)).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, HANDOVER]);
    expect(operationalAlertRecipients(FOUNDER_SUPER_ADMIN_EMAIL)).toEqual([FOUNDER_SUPER_ADMIN_EMAIL]);
  });

  it("the error alert copies the handed-over administrator and stops copying admin@skipwait.me", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("ERROR_ALERT_FROM_EMAIL", "noreply@skipwait.me");
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", HANDOVER);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ id: "email_123" }), { status: 200 }));
    await sendAdminAlertEmail(fetchImpl, { subject: "skipwait.me error alert · 500", text: "fixture" });
    const recipients = fetchImpl.mock.calls.map(call => JSON.parse(String(call[1]?.body)).to[0]);
    expect(recipients).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "ayodhya@mail.instinct.com", HANDOVER]);
    expect(recipients).not.toContain("admin@skipwait.me");
  });

  it("the daily ops check copies the handed-over administrator and stops copying admin@skipwait.me", async () => {
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", HANDOVER);
    const now = Date.parse("2027-01-06T12:00:00.000Z");
    const check = createDailyOpsCheck({
      reviewEmails: async () => ({ count: 1, rowIds: ["#7"] }),
      requests: async () => ({ last24Hours: 5, last7Days: 10 }),
      exhaustedJobs: async () => ({ count: 0, rowIds: [] }),
      purgeCounts: async () => ({ expiredUnused: 0, consumed: 0, logIds: [] }),
    });
    const output = await check({ nowMs: now, windowKey: jobWindowKey(now, DAY) });
    expect(output.failed).toBe(0);
    const recipients = sendTransactionalEmail.mock.calls.map(call => call[0].to);
    expect(recipients).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "ayodhya@mail.instinct.com", HANDOVER]);
    expect(recipients).not.toContain("admin@skipwait.me");
  });

  it("the daily money check copies the handed-over administrator and stops copying admin@skipwait.me", async () => {
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", HANDOVER);
    await defaultMoneyCheckDeps.sendEmail({ subject: "skipwait.me daily money check · 1 finding", text: "fixture" });
    const recipients = sendTransactionalEmail.mock.calls.map(call => call[0].to);
    expect(recipients).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "ayodhya@mail.instinct.com", HANDOVER]);
    expect(recipients).not.toContain("admin@skipwait.me");
  });

  it("the billing review envelope addresses the handed-over administrator and keeps legacy envelopes readable", () => {
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", HANDOVER);
    const envelope = reviewEnvelope({ giftId: "gift_fixture", reason: "gift_claimed" }, "fixture@example.invalid");
    expect(envelope.to).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, HANDOVER]);
    expect(validReviewEnvelopeRecipients(envelope.to)).toBe(true);
    // Envelopes frozen before the seat changed still address the old literal copy or the founder alone.
    expect(validReviewEnvelopeRecipients([FOUNDER_SUPER_ADMIN_EMAIL, "admin@skipwait.me"])).toBe(true);
    expect(validReviewEnvelopeRecipients([FOUNDER_SUPER_ADMIN_EMAIL])).toBe(true);
    // An address that is neither the founder nor an administrator seat is refused, and the founder is never copied twice.
    expect(validReviewEnvelopeRecipients([FOUNDER_SUPER_ADMIN_EMAIL, "intruder@example.test"])).toBe(false);
    expect(validReviewEnvelopeRecipients([FOUNDER_SUPER_ADMIN_EMAIL, FOUNDER_SUPER_ADMIN_EMAIL])).toBe(false);
    expect(validReviewEnvelopeRecipients(["admin@skipwait.me", FOUNDER_SUPER_ADMIN_EMAIL])).toBe(false);
  });

  it("with SKIPWAIT_ADMIN_EMAIL unset or admin@skipwait.me the alert copies are exactly today's", async () => {
    vi.stubEnv("SKIPWAIT_ADMIN_EMAIL", "");
    const unset = reviewEnvelope({ giftId: "gift_fixture", reason: "gift_claimed" }, "fixture@example.invalid");
    expect(unset.to).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "admin@skipwait.me"]);
    await defaultMoneyCheckDeps.sendEmail({ subject: "skipwait.me daily money check · 1 finding", text: "fixture" });
    expect(sendTransactionalEmail.mock.calls.map(call => call[0].to)).toEqual([FOUNDER_SUPER_ADMIN_EMAIL, "ayodhya@mail.instinct.com", "admin@skipwait.me"]);
  });
});
