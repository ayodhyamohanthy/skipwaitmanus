// D-436/D-481: real local-MySQL erasure recovery proof. Exercises the v2 receipt store, lease fences,
// cross-worker takeover and response-loss reconciliation against the same synthetic sandbox fixtures as
// e2e/privacy-erasure.e2e.ts. No production authentication, provider or live-release proof is claimed.
import { expect, test } from "playwright/test";
import { createDbErasureStore, runPrivacyErasure } from "../server/privacyErasure";
import {
  createErasureNoticeDelivery, erasureNoticeEvidenceDigest, parseErasureRecoveryKeyRing, type ErasureNoticeDelivery,
  type ErasureNoticeObservation,
} from "../server/privacyErasureDelivery";
import { createDbErasurePort } from "../server/privacyErasureSteps";
import { confirmErasureRecipientPurged } from "../server/privacyErasureRecoveryStore";
import { createPrivacyErasureRecoveryTick } from "../server/privacyErasureRecoveryTick";
import { createErasureSandbox } from "./privacyErasureSandbox";

type Sandbox = Awaited<ReturnType<typeof createErasureSandbox>>;
const T0 = new Date("2026-12-10T10:00:00.000Z");

type DeliveryControl = {
  delivery: ErasureNoticeDelivery;
  dispatches: () => number;
  reconciles: () => number;
  setOutcome(outcome: ErasureNoticeObservation["outcome"]): void;
  setReconcile(outcome: ErasureNoticeObservation["outcome"]): void;
  setDispatchGate(gate: Promise<void> | null, entered: () => void): void;
};

function controlledDelivery(now: () => Date): DeliveryControl {
  let dispatchOutcome: ErasureNoticeObservation["outcome"] = "accepted";
  let reconcileOutcome: ErasureNoticeObservation["outcome"] = "uncertain";
  let dispatches = 0;
  let reconciles = 0;
  let gate: Promise<void> | null = null;
  let entered: () => void = () => undefined;
  const provider = "zeptomail" as const;
  const digest = (key: string, outcome: "accepted" | "not_accepted") => erasureNoticeEvidenceDigest({ provider, key, outcome });
  const adapter = {
    provider,
    async dispatch(input: { key: string }) {
      dispatches += 1;
      const pending = gate;
      gate = null;
      entered();
      if (pending) await pending;
      const observedAt = now().toISOString();
      if (dispatchOutcome === "uncertain") return { outcome: "uncertain" as const, observedAt };
      return { outcome: dispatchOutcome, observedAt, evidenceDigest: digest(input.key, dispatchOutcome) } as ErasureNoticeObservation;
    },
    async reconcile(input: { key: string; observedAt: Date }) {
      reconciles += 1;
      const observedAt = input.observedAt.toISOString();
      if (reconcileOutcome === "uncertain") return { outcome: "uncertain" as const, observedAt };
      return { outcome: reconcileOutcome, observedAt, evidenceDigest: digest(input.key, reconcileOutcome) } as ErasureNoticeObservation;
    },
  };
  return {
    delivery: { chooseProvider: () => provider, adapter: () => adapter },
    dispatches: () => dispatches,
    reconciles: () => reconciles,
    setOutcome: outcome => { dispatchOutcome = outcome; },
    setReconcile: outcome => { reconcileOutcome = outcome; },
    setDispatchGate: (promise, onEntered) => { gate = promise; entered = onEntered; },
  };
}

async function reviewRequest(fixture: Sandbox): Promise<number> {
  const created = await fixture.http.post("/api/privacy/requests/erasure").set("x-e2e-user", String(fixture.seeker.id));
  expect(created.status).toBe(201);
  const requestId = Number((created.body as { request?: { id?: number } }).request?.id);
  expect(Number.isInteger(requestId) && requestId > 0).toBe(true);
  const started = await fixture.http.post(`/api/admin/privacy-requests/${requestId}/review`).set("x-e2e-user", String(fixture.admin.id)).send({ status: "in_review" });
  expect(started.status).toBe(200);
  return requestId;
}

async function workers(fixture: Sandbox, delivery: ErasureNoticeDelivery, clock: { now: Date }) {
  const store = await createDbErasureStore();
  const port = await createDbErasurePort({ sendCompletionEmail: async () => true });
  const keyRing = parseErasureRecoveryKeyRing(process.env.ERASURE_RECOVERY_KEY_RING);
  const activities: string[] = [];
  const run = (requestId: number) => runPrivacyErasure({ requestId, adminUserId: fixture.admin.id }, {
    store, port, delivery, recipientKeyRing: keyRing, now: () => new Date(clock.now),
    record: entry => { activities.push(entry.action); },
  });
  return { store, run, activities };
}

test("real MySQL: a lost provider response reconciles across two workers without a second send", async () => {
  const fixture = await createErasureSandbox();
  try {
    const requestId = await reviewRequest(fixture);
    const clock = { now: T0 };
    const control = controlledDelivery(() => clock.now);
    control.setOutcome("uncertain");
    const { store, run, activities } = await workers(fixture, control.delivery, clock);
    const first = await run(requestId);
    expect(first.erasure.outcome).toBe("incomplete");
    expect(first.recovery).toMatchObject({ deletionConfirmed: true, notification: "uncertain", recipient: "encrypted", action: "reconcile_notice" });
    const afterDispatch = await store.loadRecovery(requestId);
    expect(afterDispatch?.notice).toMatchObject({ state: "uncertain", attempts: 1, provider: "zeptomail" });
    expect(afterDispatch?.recipient.state).toBe("encrypted");
    expect(afterDispatch?.completedAt).toBeNull();
    expect((await fixture.readbacks.requests()).find(row => row.id === requestId)?.status).toBe("in_review");
    expect(control.dispatches()).toBe(1);

    control.setReconcile("accepted");
    const [left, right] = await Promise.allSettled([run(requestId), run(requestId)]);
    const results = [left, right].flatMap(result => result.status === "fulfilled" ? [result.value] : [result.reason as { code?: string }]);
    expect(results.some(result => "erasure" in result && result.erasure.outcome === "completed")).toBe(true);
    for (const result of results) expect("erasure" in result || result.code === "already_running").toBe(true);
    expect(control.dispatches()).toBe(1);
    expect(control.reconciles()).toBe(1);
    const completed = await store.loadRecovery(requestId);
    expect(completed?.notice).toMatchObject({ state: "sent", attempts: 1 });
    expect(completed?.recipient.state).toBe("purged");
    expect(completed?.completedAt).not.toBeNull();
    expect(await confirmErasureRecipientPurged(fixture.db, requestId)).toBe(true);
    expect((await fixture.readbacks.requests()).find(row => row.id === requestId)?.status).toBe("completed");
    expect(activities.filter(action => action === "admin.privacy_request_completed")).toHaveLength(1);
  } finally { await fixture.cleanup(); }
});

test("real MySQL: an expired dispatch lease is taken over by a second worker, and the stale worker cannot resend", async () => {
  const fixture = await createErasureSandbox();
  try {
    const requestId = await reviewRequest(fixture);
    const clock = { now: T0 };
    const control = controlledDelivery(() => clock.now);
    const { store, run, activities } = await workers(fixture, control.delivery, clock);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered = false;
    control.setDispatchGate(gate, () => { entered = true; });
    const staleWorker = run(requestId);
    for (let attempt = 0; attempt < 200 && !entered; attempt += 1) await new Promise(resolve => setTimeout(resolve, 10));
    expect(entered).toBe(true);
    const sending = await store.loadRecovery(requestId);
    expect(sending?.notice.state).toBe("sending");
    expect(sending?.lease?.token).toBeTruthy();
    expect(sending?.recipient.state).toBe("encrypted");

    // A second worker runs after the 30-second lease expires and reconciles the same provider/key/payload.
    clock.now = new Date(T0.getTime() + 31_000);
    control.setReconcile("accepted");
    const taker = await run(requestId);
    expect(taker.erasure.outcome).toBe("completed");
    expect((await store.loadRecovery(requestId))?.recipient.state).toBe("purged");

    // The stale first worker's late response can no longer commit; it reloads and replays the completed result.
    release();
    const late = await staleWorker;
    expect(late.erasure.outcome).toBe("completed");
    expect(control.dispatches()).toBe(1);
    expect(control.reconciles()).toBe(1);
    expect(activities.filter(action => action === "admin.privacy_request_completed")).toHaveLength(1);
    const final = await store.loadRecovery(requestId);
    expect(final).toMatchObject({ notice: { state: "sent", attempts: 1 }, recipient: { state: "purged" } });
    expect(await confirmErasureRecipientPurged(fixture.db, requestId)).toBe(true);
    expect((await fixture.readbacks.requests()).find(row => row.id === requestId)?.status).toBe("completed");
  } finally { await fixture.cleanup(); }
});

test("real MySQL: the expiry tick purges the temporary address, confirms nulls by readback and never claims completion", async () => {
  const fixture = await createErasureSandbox();
  try {
    const requestId = await reviewRequest(fixture);
    const clock = { now: T0 };
    const control = controlledDelivery(() => clock.now);
    control.setOutcome("uncertain");
    const { store, run } = await workers(fixture, control.delivery, clock);
    expect((await run(requestId)).erasure.outcome).toBe("incomplete");
    expect((await store.loadRecovery(requestId))?.recipient.state).toBe("encrypted");

    const tickNow = new Date(T0.getTime() + 86_400_000 + 1_000);
    const tick = createPrivacyErasureRecoveryTick({ now: () => tickNow, db: async () => fixture.db });
    const output = await tick({ nowMs: tickNow.getTime() });
    expect(output.failed).toBe(0);
    expect(output.processed).toBeGreaterThanOrEqual(1);
    const purged = await store.loadRecovery(requestId);
    expect(purged?.recipient.state).toBe("purged");
    expect(purged?.completedAt).toBeNull();
    expect(purged?.notice.state).toBe("uncertain");
    expect(await confirmErasureRecipientPurged(fixture.db, requestId)).toBe(true);
    expect((await fixture.readbacks.requests()).find(row => row.id === requestId)?.status).toBe("in_review");
    expect(control.dispatches()).toBe(1);

    // Reconcile after the purge settles the already-accepted notice and completes without another dispatch.
    clock.now = new Date(T0.getTime() + 86_400_000 + 2_000);
    control.setReconcile("accepted");
    const recovered = await run(requestId);
    expect(recovered.erasure.outcome).toBe("completed");
    expect(control.dispatches()).toBe(1);
    expect((await store.loadRecovery(requestId))?.notice.state).toBe("sent");
    expect((await fixture.readbacks.requests()).find(row => row.id === requestId)?.status).toBe("completed");
  } finally { await fixture.cleanup(); }
});

test("scoped delivery configuration fails closed without a provider key and never falls back", async () => {
  const delivery = createErasureNoticeDelivery({ env: {}, fetchImpl: async () => new Response("{}", { status: 200 }), now: () => T0 });
  const observation = await delivery.adapter(delivery.chooseProvider()).dispatch({
    key: "66bffbad-575b-441a-a072-3a77722f125a", provider: delivery.chooseProvider(), to: "fixture@example.invalid",
    subject: "s", html: "<p>s</p>", text: "s", messageDigest: "a".repeat(64),
  });
  expect(observation.outcome).toBe("not_accepted");
});
