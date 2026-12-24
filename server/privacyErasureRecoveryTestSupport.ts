// Test-only in-memory recovery persistence and fake scoped delivery for erasure recovery tests.
// Mirrors the store's CAS/lease/immutable checks; never imported by production routes.
import {
  createErasureRecoveryKeyRing, erasureNoticeEvidenceDigest, type ErasureNoticeDelivery, type ErasureNoticeDispatchInput,
  type ErasureNoticeObservation,
} from "./privacyErasureDelivery";
import {
  claimErasureRecoveryLease, initialErasureRecoveryReceipt, renewErasureRecoveryLease,
} from "./privacyErasureRecoveryState";
import type { ErasureRecoveryPersistence } from "./privacyErasureRecoveryStore";
import type { ErasureRequestRow } from "./privacyErasure";
import type { ErasureSubject } from "./privacyErasureSteps";
import { decodeLegacyErasureRecovery, erasureRecoveryReceiptSchema, type ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";

export const TEST_ERASURE_RECIPIENT_KEY_RING = createErasureRecoveryKeyRing(Buffer.alloc(32, 5));

const clone = (value: ErasureRecoveryReceipt): ErasureRecoveryReceipt => erasureRecoveryReceiptSchema.parse(JSON.parse(JSON.stringify(value)));

export type MemoryRecoveryOptions = {
  requestId: number;
  loadRequest: (requestId: number) => Promise<ErasureRequestRow | undefined>;
  resolveSubject: (requestId: number, userId: number) => Promise<ErasureSubject | undefined>;
  applyRequest: (update: { resolution: string; completed: boolean; adminUserId: number; now: Date }) => void | Promise<void>;
  /** Optional fault hook invoked before the durable write; throwing simulates a failed save. */
  beforeSave?: (next: ErasureRecoveryReceipt, current: ErasureRecoveryReceipt) => void;
};

export type MemoryRecovery = {
  persistence: ErasureRecoveryPersistence;
  current(): ErasureRecoveryReceipt | undefined;
  replace(next: ErasureRecoveryReceipt): void;
  saveCount(): number;
};

/** In-memory persistence with the durable store's exact compare-and-swap and lease rules. */
export function createMemoryRecovery(options: MemoryRecoveryOptions): MemoryRecovery {
  let receipt: ErasureRecoveryReceipt | undefined;
  let saves = 0;
  const persistence: ErasureRecoveryPersistence = {
    async loadRecovery(requestId) { return requestId === options.requestId && receipt ? clone(receipt) : undefined; },
    async ensureRecovery(input) {
      if (receipt) return clone(receipt);
      const legacy = decodeLegacyErasureRecovery((await options.loadRequest(input.requestId))?.resolution ?? null);
      if (legacy.kind === "invalid") throw new Error("Stored erasure progress is invalid");
      const subject = await options.resolveSubject(input.requestId, input.subject.userId);
      if (!subject) throw new Error("Privacy request subject not found");
      const accountIds = Array.from(new Set(subject.accountIds)).sort((a, b) => a - b);
      receipt = initialErasureRecoveryReceipt({
        requestId: input.requestId, subject: { userId: subject.userId, personId: subject.personId, accountIds },
        legacyNotice: legacy.kind === "legacy" && legacy.noticeMayHaveBeenSent ? "uncertain" : "none",
        noticeKey: input.noticeKey, messageDigest: input.messageDigest, now: input.now,
      });
      return clone(receipt);
    },
    async claimRecoveryLease(input) {
      if (!receipt || receipt.revision !== input.expectedRevision || receipt.fence !== input.expectedFence || receipt.lease !== null) return null;
      receipt = claimErasureRecoveryLease(receipt, input.leaseToken, input.now);
      return clone(receipt);
    },
    async renewRecoveryLease(input) {
      if (!receipt || receipt.revision !== input.expectedRevision || receipt.fence !== input.expectedFence || receipt.lease?.token !== input.leaseToken) return null;
      const renewed = renewErasureRecoveryLease(receipt, input.leaseToken, input.now);
      if (!renewed) return null;
      receipt = renewed;
      return clone(receipt);
    },
    async saveRecovery(input) {
      if (!receipt) return null;
      const current = receipt;
      if (current.revision !== input.expected.revision || current.fence !== input.expected.fence || (current.lease?.token ?? null) !== input.expected.leaseToken) return null;
      const next = erasureRecoveryReceiptSchema.parse(input.next);
      if (next.requestId !== current.requestId) throw new Error("Receipt request mismatch");
      if (next.revision !== current.revision + 1) throw new Error("Erasure recovery revision must advance by one");
      if (next.updatedAt < current.updatedAt) return null;
      if (current.lease === null) {
        if (next.lease !== null) throw new Error("saveRecovery cannot acquire a lease");
        if (next.fence !== current.fence) throw new Error("A fence cannot advance without a lease");
      } else if (next.lease !== null) {
        if (next.lease.token !== current.lease.token) throw new Error("saveRecovery cannot change the lease token");
        if (next.updatedAt > current.lease.expiresAt || next.fence !== current.fence) return null;
      } else {
        const leaseExpired = next.updatedAt >= current.lease.expiresAt;
        const expiryPurge = current.recipient.state === "encrypted" && next.recipient.state === "purged"
          && next.updatedAt >= current.recipient.expiresAt && next.fence === current.fence + 1;
        const expiryCancellation = (leaseExpired || expiryPurge) && next.fence === current.fence + 1;
        const normalRelease = next.updatedAt <= current.lease.expiresAt && next.fence === current.fence;
        if (!expiryCancellation && !normalRelease) return null;
      }
      if (input.request?.completed && next.completedAt === null) throw new Error("Cannot complete a request without a completed receipt");
      options.beforeSave?.(next, current);
      receipt = clone(next);
      saves += 1;
      if (input.request) await options.applyRequest(input.request);
      return clone(next);
    },
  };
  return { persistence, current: () => (receipt ? clone(receipt) : undefined), replace: next => { receipt = clone(next); }, saveCount: () => saves };
}

export type FakeNoticeDelivery = {
  delivery: ErasureNoticeDelivery;
  dispatches: ErasureNoticeDispatchInput[];
  reconciliations: number;
  /** Provider-side outcome switch for the next dispatch (defaults to accepted). */
  setDispatch(outcome: ErasureNoticeObservation["outcome"]): void;
  setReconcile(outcome: ErasureNoticeObservation["outcome"]): void;
  acceptedEvidence(key: string): string;
};

/** A fake delivery that remembers every accepted notice for reconciliation and records dispatch input. */
export function createFakeNoticeDelivery(now: () => Date): FakeNoticeDelivery {
  const dispatches: ErasureNoticeDispatchInput[] = [];
  const accepted = new Map<string, string>();
  let dispatchOutcome: ErasureNoticeObservation["outcome"] = "accepted";
  let reconcileOutcome: ErasureNoticeObservation["outcome"] = "uncertain";
  let reconciliations = 0;
  const evidence = (provider: "zeptomail" | "resend", key: string, outcome: "accepted" | "not_accepted") =>
    erasureNoticeEvidenceDigest({ provider, key, outcome });
  const provider = "zeptomail" as const;
  const adapter = {
    provider,
    async dispatch(input: ErasureNoticeDispatchInput): Promise<ErasureNoticeObservation> {
      dispatches.push(input);
      const observedAt = now().toISOString();
      if (dispatchOutcome === "accepted") {
        const evidenceDigest = evidence(provider, input.key, "accepted");
        accepted.set(input.key, evidenceDigest);
        return { outcome: "accepted", observedAt, evidenceDigest };
      }
      if (dispatchOutcome === "not_accepted") return { outcome: "not_accepted", observedAt, evidenceDigest: evidence(provider, input.key, "not_accepted") };
      return { outcome: "uncertain", observedAt };
    },
    async reconcile(input: { key: string; messageDigest: string; observedAt: Date }): Promise<ErasureNoticeObservation> {
      reconciliations += 1;
      const observedAt = input.observedAt.toISOString();
      if (reconcileOutcome === "accepted") {
        const evidenceDigest = accepted.get(input.key) ?? evidence(provider, input.key, "accepted");
        return { outcome: "accepted", observedAt, evidenceDigest };
      }
      if (reconcileOutcome === "not_accepted") return { outcome: "not_accepted", observedAt, evidenceDigest: evidence(provider, input.key, "not_accepted") };
      return { outcome: "uncertain", observedAt };
    },
  };
  return {
    delivery: { chooseProvider: () => provider, adapter: () => adapter },
    dispatches,
    get reconciliations() { return reconciliations; },
    setDispatch: outcome => { dispatchOutcome = outcome; },
    setReconcile: outcome => { reconcileOutcome = outcome; },
    acceptedEvidence: key => accepted.get(key) ?? evidence(provider, key, "accepted"),
  };
}
