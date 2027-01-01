import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ERASURE_COMPLETION_ENABLED, ERASURE_STEPS } from "./privacyErasure";
import {
  decodeLegacyErasureRecovery, erasureDeliveryObservationSchema, erasureRecoveryAdminView, erasureRecoveryAdminViewSchema,
  erasureRecoveryCompletionResponseSchema, erasureRecoveryNextAction, erasureRecoveryReceiptSchema, erasureRecoveryTimeSchema,
  type ErasureRecoveryReceipt,
} from "./privacyErasureRecovery";

const createdAt = "2026-12-06T10:00:00.000Z";
const now = "2026-12-06T10:01:00.000Z";
const key = "66bffbad-575b-441a-a072-3a77722f125a";
const digest = "a".repeat(64);
const pending = {
  access_ended: "pending", open_work_closed: "pending", profile_removed: "pending", documents_deleted: "pending",
  messages_replaced: "pending", provider_account_deleted: "pending", identity_removed: "pending",
} as const;
const done = {
  access_ended: "done", open_work_closed: "not_needed", profile_removed: "done", documents_deleted: "done",
  messages_replaced: "done", provider_account_deleted: "not_needed", identity_removed: "done",
} as const;
const deletion = { steps: done, confirmedAt: "2026-12-06T10:00:20.000Z", reason: null };
const captured = {
  state: "encrypted", algorithm: "A256GCM", keyId: digest, iv: "a".repeat(24), tag: "b".repeat(32), ciphertext: "c0ffee",
  capturedAt: createdAt, expiresAt: "2026-12-07T10:00:00.000Z",
} as const;
const purged = { state: "purged", capturedAt: createdAt, expiresAt: captured.expiresAt, purgedAt: "2026-12-06T10:00:50.000Z" } as const;
const notice = {
  key, messageDigest: digest, state: "pending", attempts: 0, provider: null,
  attemptedAt: null, retryAt: null, acceptedAt: null, evidenceDigest: null,
} as const;
const sent = {
  ...notice, state: "sent", attempts: 1, provider: "zeptomail", attemptedAt: "2026-12-06T10:00:30.000Z",
  acceptedAt: "2026-12-06T10:00:40.000Z", evidenceDigest: digest,
} as const;
const lease = { token: key, claimedAt: now, expiresAt: "2026-12-06T10:01:30.000Z" };
const base = {
  v: 2, requestId: 41, subject: { userId: 7, personId: 3, accountIds: [7, 9] }, revision: 1, fence: 1, lease: null,
  deletion: { steps: pending, confirmedAt: null, reason: null }, notice, recipient: { state: "unresolved" },
  legacyNotice: "none", createdAt, updatedAt: now, completedAt: null,
} as const;
function receipt(patch: Partial<z.input<typeof erasureRecoveryReceiptSchema>> = {}): ErasureRecoveryReceipt {
  return erasureRecoveryReceiptSchema.parse({ ...base, ...patch });
}
function legacy(s: string, extra: object = {}) {
  return `Reviewed\nerasure-v1:${JSON.stringify({ v: 1, s, n: 2, at: createdAt, ...extra })}`;
}

describe("erasure recovery: completion truth and delivery recovery", () => {
  it("resolves the recipient before deletion and never treats incomplete deletion as permission to send", () => {
    expect(erasureRecoveryNextAction(receipt(), now)).toBe("capture_recipient");
    expect(erasureRecoveryNextAction(receipt({ recipient: captured }), now)).toBe("resume_deletion");
    const failed = receipt({ recipient: captured, deletion: { steps: { ...done, identity_removed: "failed" }, confirmedAt: null, reason: "step_error" } });
    expect(erasureRecoveryNextAction(failed, now)).toBe("resume_deletion");
    expect(erasureRecoveryAdminView(failed, now)).toMatchObject({ status: "in_review", deletionConfirmed: false, notification: "pending" });
    expect(erasureRecoveryReceiptSchema.safeParse({ ...failed, notice: sent }).success).toBe(false);
  });

  it("requires every deletion checkpoint and a purge before full completion", () => {
    const ready = receipt({ deletion, recipient: captured });
    expect(erasureRecoveryNextAction(ready, now)).toBe("send_notice");
    const accepted = receipt({ deletion, recipient: captured, notice: sent });
    expect(erasureRecoveryNextAction(accepted, now)).toBe("purge_recipient");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...accepted, completedAt: now }).success).toBe(false);
    const clean = receipt({ deletion, recipient: purged, notice: sent });
    expect(erasureRecoveryNextAction(clean, now)).toBe("finalize");
    const completed = receipt({ ...clean, completedAt: now });
    expect(erasureRecoveryNextAction(completed, now)).toBe("complete");
    expect(erasureRecoveryAdminView(completed, now).status).toBe("completed");
    expect(erasureRecoveryNextAction(JSON.parse(JSON.stringify(completed)), now)).toBe("complete");
  });

  it("settles a proven missing verified recipient without inventing a send or retaining ciphertext", () => {
    const absent = receipt({ deletion, recipient: { state: "verified_absent", checkedAt: createdAt }, notice: { ...notice, state: "not_needed" } });
    expect(erasureRecoveryNextAction(absent, now)).toBe("finalize");
    expect(erasureRecoveryNextAction(receipt({ ...absent, completedAt: now }), now)).toBe("complete");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...absent, recipient: purged }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...absent, recipient: { state: "unresolved" } }).success).toBe(false);
  });

  it.each(["sending", "uncertain"] as const)("reconciles %s after a lost response, restart or checkpoint save; it never resends", state => {
    const inFlight = receipt({ deletion, recipient: captured, lease: state === "sending" ? lease : null,
      notice: { ...notice, state, attempts: 1, provider: "zeptomail", attemptedAt: now } });
    expect(erasureRecoveryNextAction(inFlight, now)).toBe(state === "sending" ? "wait" : "reconcile_notice");
    expect(erasureRecoveryNextAction(JSON.parse(JSON.stringify(inFlight)), lease.expiresAt)).toBe("reconcile_notice");
    expect(erasureRecoveryNextAction(receipt({ ...inFlight, recipient: { ...purged, purgedAt: now }, lease: null, notice: { ...inFlight.notice, state: "uncertain" } }), now)).toBe("reconcile_notice");
  });

  it("preserves a possibly premature legacy send separately from new dispatches", () => {
    const historical = receipt({ recipient: { state: "unavailable" }, legacyNotice: "uncertain" });
    expect(erasureRecoveryNextAction(historical, now)).toBe("resume_deletion");
    const verified = receipt({ ...historical, deletion });
    expect(erasureRecoveryNextAction(verified, now)).toBe("reconcile_notice");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...verified, completedAt: now }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...verified, notice: sent }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...historical, legacyNotice: "none" }).success).toBe(false);
  });

  it("does not let a live lease authorize a second worker and does not trust a backwards clock", () => {
    const held = receipt({ deletion, recipient: captured, lease });
    expect(erasureRecoveryNextAction(held, now)).toBe("wait");
    expect(erasureRecoveryNextAction(held, lease.expiresAt)).toBe("send_notice");
    expect(erasureRecoveryNextAction(held, createdAt)).toBe("clock_untrusted");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...held, fence: 0 }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...held, lease: { ...lease, expiresAt: now } }).success).toBe(false);
  });

  it("only retries a definite rejection after its delay and stops at five dispatches", () => {
    const retry = receipt({ deletion, recipient: captured, notice: { ...notice, state: "failed", attempts: 1, provider: "resend", attemptedAt: now, retryAt: "2026-12-06T10:02:00.000Z" } });
    expect(erasureRecoveryNextAction(retry, now)).toBe("wait");
    expect(erasureRecoveryNextAction(retry, "2026-12-06T10:02:00.000Z")).toBe("send_notice");
    expect(erasureRecoveryAdminView(retry, "2026-12-06T10:02:00.000Z")).toMatchObject({ action: "send_notice", notification: "failed" });
    const capped = receipt({ ...retry, notice: { ...retry.notice, attempts: 5 } });
    expect(erasureRecoveryNextAction(capped, "2026-12-06T10:02:00.000Z")).toBe("operator_recovery");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...retry, notice: { ...retry.notice, retryAt: now } }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...retry, notice: { ...retry.notice, attempts: 6 } }).success).toBe(false);
  });

  it("expires and purges the address even during a lease, without converting expiry into no-recipient proof", () => {
    const expiring = receipt({ deletion, recipient: captured, updatedAt: "2026-12-07T09:59:45.000Z",
      lease: { token: key, claimedAt: "2026-12-07T09:59:45.000Z", expiresAt: "2026-12-07T10:00:15.000Z" } });
    expect(erasureRecoveryNextAction(expiring, captured.expiresAt)).toBe("purge_recipient");
    const expired = receipt({ deletion, recipient: { ...purged, purgedAt: captured.expiresAt }, updatedAt: captured.expiresAt });
    expect(erasureRecoveryNextAction(expired, captured.expiresAt)).toBe("operator_recovery");
    expect(erasureRecoveryReceiptSchema.safeParse({ ...expired, completedAt: captured.expiresAt }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...expired, notice: { ...notice, state: "not_needed" } }).success).toBe(false);
    expect(erasureRecoveryReceiptSchema.safeParse({ ...expiring, recipient: { ...captured, expiresAt: "2026-12-08T10:00:00.000Z" } }).success).toBe(false);
  });

  it("keeps recovery output strictly free of recipient ciphertext, provider receipts and subject scope", () => {
    const input = receipt({ deletion, recipient: captured, notice: sent });
    const view = erasureRecoveryAdminView(input, now);
    expect(view).toEqual({ requestId: 41, revision: 1, status: "in_review", deletionConfirmed: true, notification: "sent", recipient: "encrypted", legacyNotice: "none", action: "purge_recipient" });
    for (const extra of [{ recipientEnvelope: captured }, { subject: input.subject }, { providerReceipt: "private" }, { email: "fixture@example.invalid" }]) {
      expect(erasureRecoveryAdminViewSchema.safeParse({ ...view, ...extra }).success).toBe(false);
    }
    expect(erasureRecoveryAdminViewSchema.safeParse({ ...view, status: "completed", action: "complete" }).success).toBe(false);
  });

  it.each([
    { deletionConfirmed: false }, { legacyNotice: "uncertain" },
    { recipient: "unresolved" }, { recipient: "unavailable" }, { recipient: "verified_absent" }, { recipient: "purged" },
    { notification: "sending" }, { notification: "uncertain" }, { notification: "sent" }, { notification: "not_needed" },
  ])("rejects an admin send_notice action with %o", patch => {
    const ready = erasureRecoveryAdminView(receipt({ deletion, recipient: captured }), now);
    expect(ready.action).toBe("send_notice");
    expect(erasureRecoveryAdminViewSchema.safeParse({ ...ready, ...patch }).success).toBe(false);
  });

  describe("erasure completion responses", () => {
    const reviewing = erasureRecoveryAdminView(receipt({ deletion, recipient: captured }), now);
    const settled = erasureRecoveryAdminView(receipt({ deletion, recipient: purged, notice: sent, completedAt: now }), now);
    const completed = {
      request: { id: base.requestId, status: "completed", resolution: "" },
      erasure: { outcome: "completed", failedStep: null, reason: null },
    };
    const incomplete = {
      request: { ...completed.request, status: "in_review" },
      erasure: { ...completed.erasure, outcome: "incomplete" },
    };

    it.each([
      { response: completed, recovery: settled }, { response: incomplete, recovery: reviewing },
    ])("accepts $response.request.status with or without matching recovery", ({ response, recovery }) => {
      expect(erasureRecoveryCompletionResponseSchema.safeParse(response).success).toBe(true);
      expect(erasureRecoveryCompletionResponseSchema.safeParse({ ...response, recovery }).success).toBe(true);
    });

    it.each([
      ["completed request with in-review recovery", { ...completed, recovery: reviewing }],
      ["in-review request with completed recovery", { ...incomplete, recovery: settled }],
      ["another request's recovery", { ...completed, recovery: { ...settled, requestId: base.requestId + 1 } }],
      ["completed request with incomplete outcome", { ...completed, erasure: incomplete.erasure }],
      ["in-review request with completed outcome", { ...incomplete, erasure: completed.erasure }],
    ] as const)("rejects %s", (_, response) => {
      expect(erasureRecoveryCompletionResponseSchema.safeParse(response).success).toBe(false);
    });
  });

  it("requires evidence bound to a provider and notice key, not the old boolean send result", () => {
    const observation = { key, provider: "zeptomail", observedAt: now, outcome: "accepted", evidenceDigest: digest };
    expect(erasureDeliveryObservationSchema.parse(observation)).toEqual(observation);
    expect(erasureDeliveryObservationSchema.safeParse({ ...observation, outcome: "not_accepted" }).success).toBe(true);
    expect(erasureDeliveryObservationSchema.safeParse({ key, provider: "resend", observedAt: now, outcome: "uncertain" }).success).toBe(true);
    for (const invalid of [{ sent: true }, { ...observation, evidenceDigest: null }, { ...observation, key: "" }, { ...observation, recipient: "fixture@example.invalid" }]) {
      expect(erasureDeliveryObservationSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it.each([
    { scope: "foreign account", subject: { userId: 7, personId: 3, accountIds: [9] } },
    { scope: "duplicate aliases", subject: { userId: 7, personId: 3, accountIds: [7, 7] } },
    { scope: "unsorted aliases", subject: { userId: 7, personId: 3, accountIds: [9, 7] } },
  ])("refuses $scope in the authoritative subject", ({ subject }) => {
    expect(erasureRecoveryReceiptSchema.safeParse({ ...base, subject }).success).toBe(false);
  });

  it("refuses malformed, widened and inconsistent persisted state before any next-action decision", () => {
    const valid = receipt({ deletion, recipient: captured });
    const invalid = [
      { ...valid, v: 3 }, { ...valid, email: "fixture@example.invalid" }, { ...valid, revision: 1.5 },
      { ...valid, subject: { ...valid.subject, email: "fixture@example.invalid" } },
      { ...valid, deletion: { ...deletion, steps: { ...done, identity_removed: "pending" } } },
      { ...valid, deletion: { ...deletion, confirmedAt: null } },
      { ...valid, deletion: { ...deletion, reason: "email_failed" } },
      { ...valid, deletion: { ...deletion, steps: { access_ended: "done" } } },
      { ...valid, recipient: { ...captured, capturedAt: now, expiresAt: "2026-12-07T10:01:00.000Z" } },
      { ...valid, notice: { ...sent, attemptedAt: captured.expiresAt }, updatedAt: captured.expiresAt },
      { ...valid, recipient: { ...captured, ciphertext: "abc" } }, { ...valid, recipient: { ...captured, iv: "00" } },
      { ...valid, recipient: { ...captured, address: "fixture@example.invalid" } },
      { ...valid, notice: { ...notice, state: "sending", attempts: 1, attemptedAt: now, provider: "resend" } },
      { ...valid, notice: { ...sent, acceptedAt: createdAt } },
      { ...valid, notice: { ...notice, evidenceDigest: digest } },
      { ...valid, updatedAt: createdAt }, { ...valid, completedAt: now },
      { ...base, deletion: { steps: { ...pending, identity_removed: "done" }, confirmedAt: null, reason: null } },
    ];
    for (const input of invalid) expect(erasureRecoveryReceiptSchema.safeParse(input).success).toBe(false);
    expect(() => erasureRecoveryNextAction(JSON.parse('{"v":2}'), now)).toThrow();
    expect(erasureRecoveryTimeSchema.safeParse("2026-12-06T10:01:00+00:00").success).toBe(false);
    expect(erasureRecoveryTimeSchema.safeParse("2026-02-30T10:01:00.000Z").success).toBe(false);
    expect(receipt({ subject: { ...base.subject, personId: null, accountIds: [7] } }).subject.personId).toBeNull();
  });
});

describe("erasure-v1 compatibility without trusting premature email or incomplete logs", () => {
  it("keeps the old positions and does not activate or replace the old workflow", () => {
    expect(ERASURE_STEPS).toEqual(["access_ended", "open_work_closed", "profile_removed", "documents_deleted", "messages_replaced", "provider_account_deleted", "completion_email_sent", "identity_removed"]);
    expect(ERASURE_COMPLETION_ENABLED).toBe(false);
  });

  it.each([
    ["dddddddf", { f: "identity_removed", r: "step_error" }],
    ["ddddddpp", {}], ["dddddddd", {}], ["ddddddfp", { f: "completion_email_sent", r: "email_failed" }],
  ] as const)("treats %s as historical evidence requiring verification and reconciliation", (s, extra) => {
    const result = decodeLegacyErasureRecovery(legacy(s, extra));
    expect(result).toMatchObject({ kind: "legacy", requiresReverification: true, noticeMayHaveBeenSent: true });
    if (result.kind === "legacy") expect(result.log.s).toBe(s);
  });

  it("distinguishes no log, untouched historical work and corrupted progress", () => {
    expect(decodeLegacyErasureRecovery(null)).toEqual({ kind: "none" });
    expect(decodeLegacyErasureRecovery("Review requested")).toEqual({ kind: "none" });
    expect(decodeLegacyErasureRecovery(legacy("pppppppp"))).toMatchObject({ kind: "legacy", noticeMayHaveBeenSent: false, requiresReverification: true });
    const invalid = [
      "erasure-v1:{broken", legacy("ddddddd"), legacy("dddddddd", { email: "fixture@example.invalid" }),
      legacy("dfpppppp"), legacy("dfpppppp", { f: "identity_removed", r: "step_error" }),
      legacy("ffpppppp", { f: "access_ended", r: "step_error" }), legacy("pddddddd"),
      legacy("dddddddd", { f: "identity_removed", r: "step_error" }), legacy("pppppppp", { r: "step_error" }),
      "erasure-v2:{}", `${legacy("pppppppp")}\nerasure-v1:{}`, "x".repeat(501),
    ];
    for (const input of invalid) expect(decodeLegacyErasureRecovery(input)).toEqual({ kind: "invalid" });
  });
});
