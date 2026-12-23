import { describe, expect, it } from "vitest";
import { ERASURE_DELETION_STEPS } from "../shared/privacyErasureRecovery";
import {
  applyErasureDeletionOutcome, captureErasureRecipient, claimErasureRecoveryLease, initialErasureRecoveryReceipt,
  markErasureNoticeDispatch, releaseErasureLease,
} from "./privacyErasureRecoveryState";
import { createMemoryRecovery, TEST_ERASURE_RECIPIENT_KEY_RING } from "./privacyErasureRecoveryTestSupport";
import { createPrivacyErasureRecoveryTick, startPrivacyErasureRecoveryLoop } from "./privacyErasureRecoveryTick";

const T0 = new Date("2026-12-10T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const TOKEN_A = "a9c1ed5c-0f7e-4f5d-9a4e-3b0c1d2e3f40";
const TOKEN_B = "b9c1ed5c-0f7e-4f5d-9a4e-3b0c1d2e3f41";

function sendingReceipt() {
  let receipt = initialErasureRecoveryReceipt({
    requestId: 41, subject: { userId: 7, personId: 3, accountIds: [7, 9] }, legacyNotice: "none",
    noticeKey: "66bffbad-575b-441a-a072-3a77722f125a", messageDigest: "a".repeat(64), now: T0,
  });
  receipt = claimErasureRecoveryLease(receipt, TOKEN_A, at(1_000));
  receipt = captureErasureRecipient(receipt, "ana@example.com", at(1_500), TEST_ERASURE_RECIPIENT_KEY_RING);
  for (const step of ERASURE_DELETION_STEPS) receipt = applyErasureDeletionOutcome(receipt, step, { state: "done" }, at(2_000 + ERASURE_DELETION_STEPS.indexOf(step)));
  receipt = releaseErasureLease(receipt, at(2_500));
  receipt = claimErasureRecoveryLease(receipt, TOKEN_B, at(86_399_000));
  return markErasureNoticeDispatch(receipt, "zeptomail", at(86_399_500));
}

function harness() {
  const memory = createMemoryRecovery({
    requestId: 41,
    loadRequest: async id => (id === 41 ? { id: 41, userId: 7, status: "in_review", resolution: null } : undefined),
    resolveSubject: async () => ({ requestId: 41, userId: 7, personId: 3, accountIds: [7, 9], openIds: [], emails: [], identityReviewPending: false }),
    applyRequest: () => undefined,
  });
  memory.replace(sendingReceipt());
  return memory;
}

describe("privacy erasure recovery tick", () => {
  it("normalizes an expired sending lease to uncertain and purges the expired envelope with readback", async () => {
    const memory = harness();
    const tickNow = at(86_430_000);
    const captured: unknown[] = [];
    const tick = createPrivacyErasureRecoveryTick({
      now: () => tickNow,
      store: memory.persistence,
      listDue: async () => [41],
      confirmPurged: async requestId => (await memory.persistence.loadRecovery(requestId))?.recipient.state === "purged",
      capture: error => captured.push(error),
    });
    const output = await tick();
    expect(output).toEqual({ processed: 2, failed: 0 });
    expect(captured).toEqual([]);
    const after = memory.current();
    expect(after?.notice.state).toBe("uncertain");
    expect(after?.recipient).toEqual({ state: "purged", capturedAt: at(1_500).toISOString(), expiresAt: at(86_401_500).toISOString(), purgedAt: at(86_430_000).toISOString() });
    expect(after?.lease).toBeNull();
    expect(after?.completedAt).toBeNull();
  });

  it("counts a failed readback as failed and alerts, never as erased", async () => {
    const memory = harness();
    const errors: unknown[] = [];
    const tick = createPrivacyErasureRecoveryTick({
      now: () => at(86_430_000),
      store: memory.persistence,
      listDue: async () => [41],
      confirmPurged: async () => false,
      capture: error => errors.push(error),
    });
    const output = await tick();
    expect(output.processed).toBe(2);
    expect(output.failed).toBe(1);
    expect(errors).toHaveLength(1);
    expect(output.firstError).toBeInstanceOf(Error);
  });

  it("runs the production loop immediately and stops cleanly", async () => {
    const memory = harness();
    let due = 0;
    const stop = startPrivacyErasureRecoveryLoop({
      store: memory.persistence, listDue: async () => { due += 1; return []; }, confirmPurged: async () => true, intervalMs: 60_000,
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    stop();
    expect(due).toBe(1);
  });
});
