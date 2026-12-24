// PRIVACY-erasure-recovery: bounded oldest-first expiry purge and lease recovery tick.
//
// Runs whether or not erasure creation is on. Each due receipt is handled in isolation: an expired
// sending lease becomes `uncertain` (never a resend), and an encrypted temporary recipient past its
// fixed 24-hour expiry is purged with a database readback that proves the envelope columns are null.
// A failed purge stays failed and alerted; expiry never proves that no address existed.
import { getDb } from "./db";
import { captureServerError } from "./sentry";
import { expireErasureRecipient, normalizeExpiredLease } from "./privacyErasureRecoveryState";
import {
  confirmErasureRecipientPurged, createDbErasureRecoveryStore, listDueErasureRecoveryRequestIds, type ErasureDatabase,
  type ErasureRecoveryPersistence,
} from "./privacyErasureRecoveryStore";

export type ErasureRecoveryTickOutput = { processed: number; failed: number; firstError?: unknown };
export type ErasureRecoveryTickDeps = {
  now?: () => Date;
  db?: () => Promise<ErasureDatabase | null>;
  limit?: number;
  capture?: (error: unknown, context: Record<string, unknown>) => void;
  /** Test seams; production uses the database store and readback. */
  store?: ErasureRecoveryPersistence;
  listDue?: (now: Date, limit: number) => Promise<number[]>;
  confirmPurged?: (requestId: number) => Promise<boolean>;
};

const MAX_TICK_LIMIT = 100;
const DEFAULT_TICK_LIMIT = 25;

export function createPrivacyErasureRecoveryTick(deps: ErasureRecoveryTickDeps = {}) {
  return async (context: { nowMs?: number } = {}): Promise<ErasureRecoveryTickOutput> => {
    const now = deps.now ? deps.now() : new Date(context.nowMs ?? Date.now());
    let store = deps.store;
    let listDue = deps.listDue;
    let confirmPurged = deps.confirmPurged;
    if (!store || !listDue || !confirmPurged) {
      const database = await (deps.db ? deps.db() : getDb());
      if (!database) throw new Error("Database unavailable");
      store ??= createDbErasureRecoveryStore(database);
      listDue ??= (at, limit) => listDueErasureRecoveryRequestIds(database, at, limit);
      confirmPurged ??= requestId => confirmErasureRecipientPurged(database, requestId);
    }
    const effectiveStore = store, effectiveListDue = listDue, effectiveConfirm = confirmPurged;
    if (!effectiveStore || !effectiveListDue || !effectiveConfirm) throw new Error("Database unavailable");
    const limit = Math.min(deps.limit ?? DEFAULT_TICK_LIMIT, MAX_TICK_LIMIT);
    const dues = await effectiveListDue(now, limit);
    let processed = 0;
    let failed = 0;
    let firstError: unknown;
    for (const requestId of dues) {
      try {
        let current = await effectiveStore.loadRecovery(requestId);
        if (!current) continue;
        const normalized = normalizeExpiredLease(current, now);
        if (normalized.changed) {
          const saved = await effectiveStore.saveRecovery({
            expected: { requestId, revision: current.revision, fence: current.fence, leaseToken: current.lease?.token ?? null },
            next: normalized.receipt,
          });
          if (!saved) throw new Error("Erasure recovery lease normalization lost its compare-and-swap");
          current = saved;
          processed += 1;
        }
        if (current.recipient.state === "encrypted" && now.getTime() >= Date.parse(current.recipient.expiresAt)) {
          const expired = expireErasureRecipient(current, now).receipt;
          const saved = await effectiveStore.saveRecovery({
            expected: { requestId, revision: current.revision, fence: current.fence, leaseToken: current.lease?.token ?? null },
            next: expired,
          });
          if (!saved) throw new Error("Erasure recipient expiry purge lost its compare-and-swap");
          processed += 1;
          if (!await effectiveConfirm(requestId)) throw new Error("Erasure recipient expiry purge was not confirmed by readback");
        }
      } catch (error) {
        failed += 1;
        if (firstError === undefined) firstError = error;
        (deps.capture ?? captureServerError)(error, { job: "privacy-erasure-recovery-tick", requestId });
      }
    }
    return { processed, failed, ...(firstError !== undefined ? { firstError } : {}) };
  };
}

export const ERASURE_RECOVERY_LOOP_INTERVAL_MS = 60_000;

/** Container background loop: runs the bounded tick now and at least once a minute; safe to run in several instances. */
export function startPrivacyErasureRecoveryLoop(deps: ErasureRecoveryTickDeps & { intervalMs?: number } = {}): () => void {
  const intervalMs = Math.max(1_000, deps.intervalMs ?? ERASURE_RECOVERY_LOOP_INTERVAL_MS);
  const tick = createPrivacyErasureRecoveryTick(deps);
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void tick({ nowMs: Date.now() })
      .catch(error => { (deps.capture ?? captureServerError)(error, { job: "privacy-erasure-recovery-loop" }); })
      .finally(() => { running = false; });
  };
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  run();
  return () => clearInterval(timer);
}
