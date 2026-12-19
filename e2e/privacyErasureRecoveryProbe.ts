// Standalone red-first probe, deliberately not a *.e2e.ts or an expected-failure test.
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 NODE_ENV=test pnpm exec tsx e2e/privacyErasureRecoveryProbe.ts
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ErasureRequestRow, ErasureRequestStore } from "../server/privacyErasure";
import { createErasureRecoveryKeyRing, erasureNoticeEvidenceDigest, type ErasureNoticeDelivery } from "../server/privacyErasureDelivery";
import { claimErasureRecoveryLease, initialErasureRecoveryReceipt, renewErasureRecoveryLease } from "../server/privacyErasureRecoveryState";
import type { ErasurePort, ErasureSubject } from "../server/privacyErasureSteps";
import { parseErasureResolution, stepStateOf, type ErasureStepState } from "../shared/privacyErasure";
import { decodeLegacyErasureRecovery, erasureRecoveryReceiptSchema, type ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const REQUEST_ID = 41;
const USER_ID = 7;
const ADDRESS = "fixture@example.invalid";
const KEY_RING = createErasureRecoveryKeyRing(Buffer.alloc(32, 7));
type RequestStatus = "in_review" | "completed";
type Fault = "identity_removal" | "progress_save";
export type RecoveryProbeSnapshot = {
  readonly requestStatus: RequestStatus;
  readonly completionEmails: number;
  readonly remainingIdentities: number;
  readonly completionEmailState: ErasureStepState;
  readonly identityRemovalState: ErasureStepState;
};
export type RecoveryProbeResult = {
  readonly name: "completion_waits_for_identity_removal" | "completion_once_after_progress_save_failure";
  readonly expected: number;
  readonly actual: number;
  readonly holds: boolean;
  readonly afterFailure: RecoveryProbeSnapshot;
  readonly afterRetry: RecoveryProbeSnapshot | null;
};

function assertProbeEnvironment(): void {
  assert.equal(process.env.NODE_ENV, "test", "Recovery probes require NODE_ENV=test");
  const forbidden = /SECRET|TOKEN|PASSWORD|CREDENTIAL|API_KEY|ACCESS_KEY|DATABASE|DSN|^PROD|^VITE_|^WORKOS_|^R2_|^S3_|^AWS_|^BUILT_IN_FORGE_|^CHARGEBEE_|^RAZORPAY_|^PAYPAL_|^ZEPTOMAIL_|^CLARITY_|^AI_PROVIDER_|^OAUTH_/i;
  assert.ok(!Object.keys(process.env).some(key => forbidden.test(key)), "Run with env -i; production, database and provider configuration are forbidden");
}

function makeFixture(fault: Fault) {
  let request: ErasureRequestRow & { readonly status: RequestStatus } = { id: REQUEST_ID, userId: USER_ID, status: "in_review", resolution: null };
  let completionEmails = 0;
  let identityPresent = true;
  let injectedFaults = 0;
  let recovery: ErasureRecoveryReceipt | undefined;
  let clock = new Date(NOW);
  const acceptedNotices = new Map<string, string>();
  const injectedError = new Error(`Synthetic ${fault} failure`);
  const clone = (value: ErasureRecoveryReceipt): ErasureRecoveryReceipt => erasureRecoveryReceiptSchema.parse(JSON.parse(JSON.stringify(value)));
  // Empty open work, documents and provider accounts: no money or external effects are modelled.
  const port: ErasurePort = {
    async endAccess() {},
    async listHeldWork() { return []; },
    async releaseHeldWork() { throw new Error("Fixture has no held work"); },
    async listOwnPendingRequests() { return []; },
    async withdrawOwnRequest() { throw new Error("Fixture has no pending requests"); },
    async countOwnAcceptedRequests() { return 0; },
    async removeProfileData() { return 0; },
    async listStoredObjects() { return []; },
    async deleteStoredObject() { throw new Error("Fixture has no stored objects"); },
    async storedObjectExists() { throw new Error("Fixture has no stored objects"); },
    async forgetStoredDocuments() { return 0; },
    async replaceWrittenText() { return 0; },
    async listProviderAccounts() { return []; },
    async deleteProviderAccount() { throw new Error("Fixture has no provider accounts"); },
    async lastVerifiedAddress() { return identityPresent ? ADDRESS : null; },
    async sendCompletionEmail(to) {
      assert.ok(to === ADDRESS, "Only the fictional fixture address may be used");
      completionEmails += 1;
      return true;
    },
    async removeIdentity() {
      if (fault === "identity_removal") { injectedFaults += 1; throw injectedError; }
      identityPresent = false;
    },
  };
  const store: ErasureRequestStore = {
    async loadRequest(id) { return id === REQUEST_ID ? { ...request } : undefined; },
    async resolveSubject(requestId, userId): Promise<ErasureSubject | undefined> {
      if (requestId !== REQUEST_ID || userId !== USER_ID) return undefined;
      return { requestId, userId, personId: 3, accountIds: [USER_ID], openIds: ["fixture_login"], emails: identityPresent ? [ADDRESS] : [], identityReviewPending: false };
    },
    async loadRecovery(requestId) { return requestId === REQUEST_ID && recovery ? clone(recovery) : undefined; },
    async ensureRecovery(input) {
      if (recovery) return clone(recovery);
      const legacy = decodeLegacyErasureRecovery(request.resolution);
      assert.notEqual(legacy.kind, "invalid");
      recovery = initialErasureRecoveryReceipt({
        requestId: input.requestId, subject: { userId: input.subject.userId, personId: input.subject.personId, accountIds: [...input.subject.accountIds].sort((a, b) => a - b) },
        legacyNotice: legacy.kind === "legacy" && legacy.noticeMayHaveBeenSent ? "uncertain" : "none",
        noticeKey: input.noticeKey, messageDigest: input.messageDigest, now: input.now,
      });
      return clone(recovery);
    },
    async claimRecoveryLease(input) {
      if (!recovery || recovery.revision !== input.expectedRevision || recovery.fence !== input.expectedFence || recovery.lease !== null) return null;
      recovery = claimErasureRecoveryLease(recovery, input.leaseToken, input.now);
      return clone(recovery);
    },
    async renewRecoveryLease(input) {
      if (!recovery || recovery.revision !== input.expectedRevision || recovery.fence !== input.expectedFence || recovery.lease?.token !== input.leaseToken) return null;
      const renewed = renewErasureRecoveryLease(recovery, input.leaseToken, input.now);
      if (!renewed) return null;
      recovery = renewed;
      return clone(recovery);
    },
    async saveRecovery(input) {
      if (!recovery) return null;
      const current = recovery;
      if (current.revision !== input.expected.revision || current.fence !== input.expected.fence || (current.lease?.token ?? null) !== input.expected.leaseToken) return null;
      const next = erasureRecoveryReceiptSchema.parse(input.next);
      assert.equal(next.revision, current.revision + 1, "Revision advances by one");
      assert.equal(next.requestId, REQUEST_ID);
      if (fault === "progress_save" && injectedFaults === 0 && completionEmails === 1
        && next.notice.state === "sent" && current.notice.state !== "sent") {
        // The send succeeded, but its acknowledgement is not persisted. Preserve the old row and receipt.
        injectedFaults += 1;
        throw injectedError;
      }
      recovery = clone(next);
      if (input.request) {
        assert.equal(input.request.resolution.length <= 500, true);
        request = {
          ...request, resolution: input.request.resolution,
          status: input.request.completed ? "completed" : "in_review",
        };
      }
      return clone(next);
    },
  };
  const delivery: ErasureNoticeDelivery = {
    chooseProvider: () => "zeptomail",
    adapter(provider) {
      return {
        provider,
        async dispatch(input) {
          const sent = await port.sendCompletionEmail(input.to);
          const observedAt = clock.toISOString();
          if (sent) {
            const evidenceDigest = erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "accepted" });
            acceptedNotices.set(input.key, evidenceDigest);
            return { outcome: "accepted", observedAt, evidenceDigest };
          }
          return { outcome: "not_accepted", observedAt, evidenceDigest: erasureNoticeEvidenceDigest({ provider, key: input.key, outcome: "not_accepted" }) };
        },
        async reconcile(input) {
          const observedAt = clock.toISOString();
          const evidenceDigest = acceptedNotices.get(input.key);
          return evidenceDigest ? { outcome: "accepted", observedAt, evidenceDigest } : { outcome: "uncertain", observedAt };
        },
      };
    },
  };
  const snapshot = (): RecoveryProbeSnapshot => {
    const { log } = parseErasureResolution(request.resolution);
    assert.ok(log, "The stored progress must remain readable");
    return { requestStatus: request.status, completionEmails, remainingIdentities: Number(identityPresent),
      completionEmailState: stepStateOf(log, "completion_email_sent"), identityRemovalState: stepStateOf(log, "identity_removed") };
  };
  return { port, store, delivery, snapshot, injectedError, setNow: (date: Date) => { clock = date; }, faultCount: () => injectedFaults };
}

/** Uses the real orchestrator, never its database adapter or getDb. Counts and states only. */
export async function runRecoveryProbes(): Promise<readonly RecoveryProbeResult[]> {
  assertProbeEnvironment();
  // Guard before importing the server graph; no dotenv/bootstrap or provider configuration is loaded.
  const { runPrivacyErasure } = await import("../server/privacyErasure");
  const run = (fixture: ReturnType<typeof makeFixture>, at: Date = NOW) => {
    fixture.setNow(at);
    return runPrivacyErasure(
      { requestId: REQUEST_ID, adminUserId: 1 },
      { store: fixture.store, port: fixture.port, delivery: fixture.delivery, recipientKeyRing: KEY_RING, now: () => new Date(at) },
    );
  };

  const identityFailure = makeFixture("identity_removal");
  const incomplete = await run(identityFailure);
  assert.equal(identityFailure.faultCount(), 1, "The identity fault must actually run");
  assert.deepEqual(incomplete.erasure, { outcome: "incomplete", failedStep: "identity_removed", reason: "step_error" });
  assert.equal(incomplete.request.status, "in_review");
  const afterIdentityFailure = identityFailure.snapshot();
  assert.equal(afterIdentityFailure.requestStatus, "in_review");
  assert.equal(afterIdentityFailure.remainingIdentities, 1);
  assert.equal(afterIdentityFailure.identityRemovalState, "failed");

  const saveFailure = makeFixture("progress_save");
  let caughtExpectedFault = false;
  try { await run(saveFailure); } catch (error) {
    if (error !== saveFailure.injectedError) throw error;
    caughtExpectedFault = true;
  }
  assert.ok(caughtExpectedFault, "The exact progress-save fault must escape the first run");
  assert.equal(saveFailure.faultCount(), 1);
  const afterSaveFailure = saveFailure.snapshot();
  assert.equal(afterSaveFailure.requestStatus, "in_review");
  assert.equal(afterSaveFailure.completionEmails, 1, "Inject only after a successful send");
  assert.equal(afterSaveFailure.completionEmailState, "pending", "The failed write must not persist its acknowledgement");
  // The retry runs after the 30-second dispatch lease would have expired and reconciles the accepted notice.
  const recovered = await run(saveFailure, new Date(NOW.getTime() + 60_000));
  assert.deepEqual(recovered.erasure, { outcome: "completed", failedStep: null, reason: null });
  const afterRetry = saveFailure.snapshot();
  assert.equal(afterRetry.requestStatus, "completed");
  assert.equal(afterRetry.remainingIdentities, 0);

  return [
    { name: "completion_waits_for_identity_removal", expected: 0, actual: afterIdentityFailure.completionEmails,
      holds: afterIdentityFailure.completionEmails === 0, afterFailure: afterIdentityFailure, afterRetry: null },
    { name: "completion_once_after_progress_save_failure", expected: 1, actual: afterRetry.completionEmails,
      holds: afterRetry.completionEmails === 1, afterFailure: afterSaveFailure, afterRetry },
  ];
}

async function main(): Promise<void> {
  const cases = await runRecoveryProbes();
  const violations = cases.filter(result => !result.holds).length;
  console.log(JSON.stringify({ cases, violations }, null, 2));
  process.exitCode = violations > 0 ? 1 : 0;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
