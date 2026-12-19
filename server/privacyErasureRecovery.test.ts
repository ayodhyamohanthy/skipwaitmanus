import { describe, expect, it } from "vitest";
import { ERASURE_DELETION_STEPS } from "../shared/privacyErasureRecovery";
import { erasureRecoveryNextAction, erasureRecoveryReceiptSchema } from "../shared/privacyErasureRecovery";
import { parseErasureResolution } from "../shared/privacyErasure";
import {
  applyErasureDeletionOutcome, applyErasureNoticeAcceptance, applyErasureNoticeRejection, applyErasureNoticeUncertain,
  captureErasureRecipient, claimErasureRecoveryLease, erasureLogForReceipt, erasureRecoveryRunAction, expireErasureRecipient, finalizeSettledErasure,
  initialErasureRecoveryReceipt, markErasureNoticeDispatch, nextErasureDeletionStep, normalizeExpiredLease, releaseErasureLease,
  renewErasureRecoveryLease,
} from "./privacyErasureRecoveryState";
import { TEST_ERASURE_RECIPIENT_KEY_RING } from "./privacyErasureRecoveryTestSupport";

const T0 = new Date("2026-12-10T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const SUBJECT = { userId: 7, personId: 3, accountIds: [7, 9] };
const NOTICE_KEY = "66bffbad-575b-441a-a072-3a77722f125a";
const TOKEN = "a9c1ed5c-0f7e-4f5d-9a4e-3b0c1d2e3f40";

function base() {
  return initialErasureRecoveryReceipt({
    requestId: 41, subject: SUBJECT, legacyNotice: "none",
    noticeKey: NOTICE_KEY, messageDigest: "a".repeat(64), now: T0,
  });
}
function capture(receipt: ReturnType<typeof base>, address: string | null = "ana@example.com", now = at(1_000)) {
  const leased = claimErasureRecoveryLease(receipt, TOKEN, now);
  return captureErasureRecipient(leased, address, at(now.getTime() + 500 - T0.getTime()), TEST_ERASURE_RECIPIENT_KEY_RING);
}
function readyForNotice(receipt: ReturnType<typeof base> = base()) {
  return releaseErasureLease(deleteAll(capture(receipt)), at(2_500));
}
function deleteAll(receipt: ReturnType<typeof base>) {
  let next = receipt;
  for (const step of ERASURE_DELETION_STEPS) {
    next = applyErasureDeletionOutcome(next, step, { state: "done" }, at(2_000 + ERASURE_DELETION_STEPS.indexOf(step)));
  }
  return next;
}

describe("erasure recovery state transitions", () => {
  it("requires a resolved recipient before any deletion and confirms only after all seven steps", () => {
    const initial = base();
    expect(erasureRecoveryNextAction(initial, at(1_000).toISOString())).toBe("capture_recipient");
    const captured = capture(initial);
    expect(erasureRecoveryRunAction(captured, at(2_000), TOKEN)).toBe("resume_deletion");
    const partial = applyErasureDeletionOutcome(captured, "access_ended", { state: "done" }, at(2_000));
    expect(partial.deletion.confirmedAt).toBeNull();
    const failed = applyErasureDeletionOutcome(partial, "open_work_closed", { state: "failed", reason: "waiting_on_referrer" }, at(2_000));
    expect(failed.deletion).toMatchObject({ confirmedAt: null, reason: "waiting_on_referrer" });
    expect(failed.lease).toBeNull();
    expect(nextErasureDeletionStep(failed)).toBe("open_work_closed");
    const confirmed = deleteAll(captured);
    expect(confirmed.deletion.confirmedAt).toBe(at(2_006).toISOString());
    expect(erasureRecoveryNextAction(releaseErasureLease(confirmed, at(3_000)), at(3_000).toISOString())).toBe("send_notice");
  });

  it("settles a proven absent verified address as not needed without inventing a send", () => {
    const absent = capture(base(), null);
    expect(absent.recipient).toEqual({ state: "verified_absent", checkedAt: at(1_500).toISOString() });
    expect(absent.notice.state).toBe("not_needed");
    const deleted = releaseErasureLease(deleteAll(absent), at(3_000));
    expect(erasureRecoveryNextAction(deleted, at(3_000).toISOString())).toBe("finalize");
    const completed = finalizeSettledErasure(deleted, at(3_000));
    expect(completed.completedAt).toBe(at(3_000).toISOString());
  });

  it("checkpoints dispatch before network, and acceptance settles the notice, purges and completes in one receipt", () => {
    const ready = readyForNotice();
    expect(() => markErasureNoticeDispatch(ready, "zeptomail", at(2_600))).toThrow(); // no lease yet
    const leased = claimErasureRecoveryLease(ready, TOKEN, at(3_000));
    const dispatched = markErasureNoticeDispatch(leased, "zeptomail", at(3_000));
    expect(dispatched.notice).toMatchObject({ state: "sending", attempts: 1, provider: "zeptomail", attemptedAt: at(3_000).toISOString() });
    expect(erasureRecoveryReceiptSchema.safeParse(dispatched).success).toBe(true);
    const evidence = "b".repeat(64);
    const accepted = applyErasureNoticeAcceptance(dispatched, { evidenceDigest: evidence, observedAt: at(3_200).toISOString(), now: at(3_200) });
    expect(accepted.notice).toMatchObject({ state: "sent", acceptedAt: at(3_200).toISOString(), evidenceDigest: evidence });
    expect(accepted.recipient).toEqual({ state: "purged", capturedAt: at(1_500).toISOString(), expiresAt: at(86_401_500).toISOString(), purgedAt: at(3_200).toISOString() });
    expect(accepted.completedAt).toBe(at(3_200).toISOString());
    expect(accepted.lease).toBeNull();
    expect(erasureRecoveryNextAction(accepted, at(3_300).toISOString())).toBe("complete");
  });

  it("turns an expired sending lease uncertain and never resends a settled uncertain notice", () => {
    const ready = claimErasureRecoveryLease(readyForNotice(), TOKEN, at(3_000));
    const sending = markErasureNoticeDispatch(ready, "zeptomail", at(3_000));
    const normalized = normalizeExpiredLease(sending, at(33_000));
    expect(normalized.changed).toBe(true);
    expect(normalized.receipt.lease).toBeNull();
    expect(normalized.receipt.notice.state).toBe("uncertain");
    expect(normalized.receipt.fence).toBe(sending.fence + 1);
    expect(erasureRecoveryNextAction(normalized.receipt, at(33_000).toISOString())).toBe("reconcile_notice");
    const reconciledUncertain = applyErasureNoticeUncertain(normalized.receipt, at(33_500));
    expect(reconciledUncertain.notice.state).toBe("uncertain");
    expect(reconciledUncertain.notice.attempts).toBe(1);
    expect(erasureRecoveryNextAction(reconciledUncertain, at(60_000).toISOString())).toBe("reconcile_notice");
  });

  it("retries only a definite rejection after the delay and stops automatic retries at five", () => {
    let current = claimErasureRecoveryLease(readyForNotice(), TOKEN, at(3_000));
    current = markErasureNoticeDispatch(current, "zeptomail", at(3_000));
    const rejected = applyErasureNoticeRejection(current, at(3_100)).receipt;
    expect(rejected.notice.state).toBe("failed");
    expect(rejected.lease).toBeNull();
    expect(Date.parse(rejected.notice.retryAt ?? "")).toBeGreaterThanOrEqual(Date.parse(at(3_000).toISOString()) + 60_000);
    expect(erasureRecoveryNextAction(rejected, at(3_200).toISOString())).toBe("wait");
    expect(erasureRecoveryNextAction(rejected, new Date(Date.parse(rejected.notice.retryAt ?? "")).toISOString())).toBe("send_notice");
    const capped = erasureRecoveryReceiptSchema.parse({ ...rejected, notice: { ...rejected.notice, attempts: 5 } });
    expect(erasureRecoveryNextAction(capped, new Date(Date.parse(rejected.notice.retryAt ?? "")).toISOString())).toBe("operator_recovery");
  });

  it("purges an expired envelope during an active lease, cancels the fence and never converts expiry into completion", () => {
    const ready = claimErasureRecoveryLease(readyForNotice(), TOKEN, at(86_400_000));
    const sending = markErasureNoticeDispatch(ready, "zeptomail", at(86_400_000));
    const expired = expireErasureRecipient(sending, at(86_401_600)).receipt;
    expect(expired.recipient).toEqual({ state: "purged", capturedAt: at(1_500).toISOString(), expiresAt: at(86_401_500).toISOString(), purgedAt: at(86_401_600).toISOString() });
    expect(expired.notice.state).toBe("uncertain");
    expect(expired.lease).toBeNull();
    expect(expired.fence).toBe(sending.fence + 1);
    expect(expired.completedAt).toBeNull();
    expect(erasureRecoveryReceiptSchema.safeParse({ ...expired, completedAt: at(86_401_600).toISOString() }).success).toBe(false);
  });

  it("renews only our own unexpired lease and releases it without changing the fence", () => {
    const leased = claimErasureRecoveryLease(base(), TOKEN, at(0));
    expect(renewErasureRecoveryLease(leased, "another-token", at(5_000))).toBeNull();
    const renewed = renewErasureRecoveryLease(leased, TOKEN, at(5_000));
    expect(renewed?.lease).toMatchObject({ claimedAt: at(5_000).toISOString(), expiresAt: at(35_000).toISOString() });
    expect(renewed?.fence).toBe(leased.fence);
    const released = releaseErasureLease(renewed!, at(6_000));
    expect(released.lease).toBeNull();
    expect(released.fence).toBe(leased.fence);
  });

  it("rebuilds the frozen erasure-v1 positions from receipt truth, including a failed notice after confirmed deletion", () => {
    let current = claimErasureRecoveryLease(readyForNotice(), TOKEN, at(3_000));
    current = markErasureNoticeDispatch(current, "zeptomail", at(3_000));
    const rejected = applyErasureNoticeRejection(current, at(3_100)).receipt;
    const log = erasureLogForReceipt(rejected, 2, at(3_100).toISOString());
    const parsed = parseErasureResolution(`Note\nerasure-v1:${JSON.stringify(log)}`);
    expect(parsed.log).toEqual(log);
    expect(log).toMatchObject({ s: "ddddddfd", f: "completion_email_sent", r: "email_failed", n: 2 });
    let beforeIdentity = capture(base());
    for (const step of ERASURE_DELETION_STEPS.slice(0, 6)) beforeIdentity = applyErasureDeletionOutcome(beforeIdentity, step, { state: "done" }, at(2_000 + ERASURE_DELETION_STEPS.indexOf(step)));
    const failedIdentity = applyErasureDeletionOutcome(beforeIdentity, "identity_removed", { state: "failed", reason: "step_error" }, at(2_007));
    expect(erasureLogForReceipt(failedIdentity, 1, at(2_007).toISOString())).toMatchObject({ s: "ddddddpf", f: "identity_removed", r: "step_error" });
  });
});
