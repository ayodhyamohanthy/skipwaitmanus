import { describe, expect, it } from "vitest";
import {
  GROUP_ACTIVATION_BACKOFF_BASE_MS,
  GROUP_ACTIVATION_BACKOFF_MAX_MS,
  GROUP_ACTIVATION_LEASE_MS,
  GROUP_ACTIVATION_MAX_ATTEMPTS,
  activationRecipientKey,
  buildActivationEmail,
  claimLink,
  classifySendOutcome,
  createGroupActivationNotifier,
  describeActivationStatus,
  isPaidAllocationForActivation,
  retryDelayMs,
  utcDayKey,
  utcDayStart,
  type GroupActivationAllocationFacts,
  type GroupActivationOutboxRow,
  type GroupActivationSendOutcome,
  type GroupNotificationStore,
} from "./groupPlanNotifications";
import type { TransactionalEmailResult } from "./emailDelivery";

const ID = "10000000-0000-4000-8000-000000000001";
const EMAIL = "candidate@example.test";
const NOW = new Date("2026-12-16T10:00:00.000Z");
const ORIGIN = "https://skipwait.me";

function allocation(over: Partial<GroupActivationAllocationFacts> = {}): GroupActivationAllocationFacts {
  return {
    id: ID, normalizedEmail: EMAIL, state: "paid",
    paidAt: "2026-12-16T09:00:00.000Z", paymentComponentId: "20000000-0000-4000-8000-000000000001",
    candidateCanonicalPersonId: null,
    ...over,
  };
}

function outboxRow(over: Partial<GroupActivationOutboxRow> = {}): GroupActivationOutboxRow {
  const at = NOW.toISOString();
  return {
    id: 1, allocationId: ID, destination: EMAIL, tokenHash: null, tokenExpiresAt: null, attempts: 0,
    leaseUntil: null, nextAttemptAt: "2026-12-16T09:00:00.000Z", providerState: "pending",
    providerMessageId: null, failureCode: null, acknowledgedAt: null, createdAt: at, updatedAt: at,
    ...over,
  };
}

/** In-memory store mirroring the Drizzle adapter's transactional gates for deterministic rule tests. */
function createMemoryStore(initial: { allocations?: GroupActivationAllocationFacts[]; rows?: GroupActivationOutboxRow[] } = {}) {
  const allocations = new Map((initial.allocations ?? []).map(item => [item.id, item]));
  const rows: GroupActivationOutboxRow[] = [...(initial.rows ?? [])];
  // 0161 groupPlanEmailDayClaims: one row per (recipientKey, utcDay), keyed here as `${recipientKey}|${utcDay}`.
  const dayClaims = new Map<string, string>();
  let clock = () => NOW;
  let nextId = Math.max(0, ...rows.map(row => row.id)) + 1;
  const replace = (id: number, patch: Partial<GroupActivationOutboxRow>) => {
    const index = rows.findIndex(row => row.id === id);
    if (index < 0) return undefined;
    rows[index] = { ...rows[index]!, ...patch };
    return rows[index]!;
  };
  const store: GroupNotificationStore = {
    async readAllocation(id) { return allocations.get(id) ?? null; },
    async findActivation(id) { return rows.find(row => row.allocationId === id) ?? null; },
    async insertActivation({ allocationId, destination, now }) {
      const existing = rows.find(row => row.allocationId === allocationId);
      if (existing) return { row: existing, created: false };
      const created: GroupActivationOutboxRow = outboxRow({
        id: nextId++, allocationId, destination, nextAttemptAt: now, createdAt: now, updatedAt: now,
      });
      rows.push(created);
      return { row: created, created: true };
    },
    async listDue({ now, limit }) {
      const at = Date.parse(now);
      return rows.filter(row => ["pending", "failed", "unknown"].includes(row.providerState)
        && row.attempts < GROUP_ACTIVATION_MAX_ATTEMPTS && Date.parse(row.nextAttemptAt) <= at
        && (row.leaseUntil === null || Date.parse(row.leaseUntil) <= at)).slice(0, limit);
    },
    async listPaidWithoutActivation({ limit }) {
      return [...allocations.values()]
        .filter(item => ["paid", "claimed", "activating", "active"].includes(item.state)
          && item.paidAt !== null && item.paymentComponentId !== null
          && !rows.some(row => row.allocationId === item.id))
        .slice(0, limit).map(item => item.id);
    },
    async sweepExhausted({ now }) {
      let swept = 0;
      for (const row of rows) {
        if (["pending", "failed", "unknown"].includes(row.providerState) && row.attempts >= GROUP_ACTIVATION_MAX_ATTEMPTS
          && (row.leaseUntil === null || Date.parse(row.leaseUntil) <= Date.parse(now))) {
          replace(row.id, { providerState: "review", failureCode: "attempts_exhausted", leaseUntil: null, updatedAt: now });
          swept += 1;
        }
      }
      return swept;
    },
    async claimForSend(input) {
      const at = Date.parse(input.now);
      const current = rows.find(row => row.id === input.id);
      if (!current) return { status: "not_due" };
      const due = ["pending", "failed", "unknown"].includes(current.providerState)
        && current.attempts === input.expectedAttempts && current.attempts < GROUP_ACTIVATION_MAX_ATTEMPTS
        && Date.parse(current.nextAttemptAt) <= at && (current.leaseUntil === null || Date.parse(current.leaseUntil) <= at);
      if (!due) return { status: "not_due" };
      if (!input.allowed) {
        replace(current.id, { providerState: "review", failureCode: "recipient_preferences", leaseUntil: null, updatedAt: input.now });
        return { status: "preferences" };
      }
      const dayStart = Date.parse(input.dayStart);
      // D-060 + 0161: a recipient/day claim row (canonical person or email key) reserves the day across
      // retries and aliases; the same-destination sibling check stays as the conservative fallback. This
      // row's own earlier attempt reserves it only when it may have reached the provider (`unknown`,
      // `accepted`, or `review` after attempts). A `pending` row with attempts > 0 is a claim that died
      // before the provider call (nothing sent); a `failed` attempt was refused by the provider.
      const conflicting = dayClaims.has(`${input.recipientKey}|${input.utcDay}`)
        || rows.some(row => row.destination === current.destination
          && row.attempts > 0 && Date.parse(row.updatedAt) >= dayStart
          && (row.id !== current.id || row.providerState === "unknown" || row.providerState === "accepted" || row.providerState === "review"));
      if (conflicting) {
        replace(current.id, { nextAttemptAt: input.dayEnd, updatedAt: input.now });
        return { status: "day_capped", nextAttemptAt: input.dayEnd };
      }
      // The claim writes the pre-send state (`pending` with attempts > 0); markProviderCall writes `unknown`
      // immediately before the provider call and takes the recipient's UTC-day claim.
      const updated = replace(current.id, {
        attempts: current.attempts + 1, providerState: "pending", leaseUntil: input.leaseUntil,
        tokenHash: input.tokenHash, tokenExpiresAt: input.tokenExpiresAt, failureCode: null, updatedAt: input.now,
      })!;
      return {
        status: "claimed", row: updated, attempt: updated.attempts, leaseUntil: input.leaseUntil,
        recipientKey: input.recipientKey, utcDay: input.utcDay, dayEnd: input.dayEnd,
      };
    },
    async markProviderCall(input) {
      const current = rows.find(row => row.id === input.id);
      if (!current || current.attempts !== input.attempt || current.providerState !== "pending"
        || current.leaseUntil !== input.leaseUntil) return "stale";
      const key = `${input.recipientKey}|${input.utcDay}`;
      if (dayClaims.has(key)) {
        // Another obligation (or a pre-reserved claim) already holds the recipient's UTC day: release the
        // pre-send state and defer this row to the next UTC day without calling the provider.
        replace(input.id, { providerState: "pending", leaseUntil: null, nextAttemptAt: input.dayEnd, updatedAt: input.now });
        return "day_capped";
      }
      dayClaims.set(key, input.now);
      replace(input.id, { providerState: "unknown", updatedAt: input.now });
      return "marked";
    },
    async completeAttempt(input) {
      const current = rows.find(row => row.id === input.id);
      if (!current || current.attempts !== input.attempt || current.providerState !== "unknown"
        || current.leaseUntil !== input.leaseUntil) return false;
      replace(input.id, {
        providerState: input.providerState, failureCode: input.failureCode, providerMessageId: input.providerMessageId,
        acknowledgedAt: input.acknowledgedAt, nextAttemptAt: input.nextAttemptAt, leaseUntil: null, updatedAt: input.now,
      });
      // A provider refusal sent nothing: release the recipient's UTC-day claim so the same-day retry runs.
      if (input.providerState === "failed") dayClaims.delete(`${input.recipientKey}|${input.utcDay}`);
      return true;
    },
    async listReview(limit) {
      return rows.filter(row => row.providerState === "review").slice(0, limit);
    },
  };
  return {
    store, rows, allocations, dayClaims,
    setNow: (date: Date) => { clock = () => date; },
    now: () => clock(),
  };
}

function setup(initial: Parameters<typeof createMemoryStore>[0] = { allocations: [allocation()] }, over: {
  canEmail?: (destination: string) => Promise<boolean>;
  send?: () => Promise<TransactionalEmailResult>;
} = {}) {
  const memory = createMemoryStore(initial);
  const sent: Array<{ to: string; subject: string; text: string; html?: string }> = [];
  let tokenCounter = 0;
  const notifier = createGroupActivationNotifier({
    store: memory.store,
    origin: () => ORIGIN,
    now: memory.now,
    canEmail: over.canEmail ?? (async () => true),
    mintToken: () => `gpc_test_token_${(tokenCounter += 1)}`,
    send: async input => {
      sent.push(input);
      return over.send ? over.send() : { sent: true, reason: "sent", requestId: `req_${sent.length}` };
    },
  });
  return { notifier, memory, sent };
}

describe("paid-only activation obligation", () => {
  it("refuses an allocation that is not paid with both payment witnesses", async () => {
    expect(isPaidAllocationForActivation(allocation())).toBe(true);
    expect(isPaidAllocationForActivation(allocation({ state: "awaiting_payment" }))).toBe(false);
    expect(isPaidAllocationForActivation(allocation({ state: "requires_review" }))).toBe(false);
    expect(isPaidAllocationForActivation(allocation({ state: "refunded" }))).toBe(false);
    expect(isPaidAllocationForActivation(allocation({ paidAt: null }))).toBe(false);
    expect(isPaidAllocationForActivation(allocation({ paymentComponentId: null }))).toBe(false);

    const { notifier, memory, sent } = setup({ allocations: [allocation({ state: "awaiting_payment", paidAt: null, paymentComponentId: null })] });
    expect(await notifier.enqueuePaidActivation(ID)).toEqual({ status: "not_paid" });
    expect(memory.rows).toHaveLength(0);
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, sent: 0 });
    expect(sent).toHaveLength(0);
  });

  it("refuses an unknown allocation and rejects a non-uuid id before any read", async () => {
    const { notifier, memory } = setup({ allocations: [] });
    expect(await notifier.enqueuePaidActivation(ID)).toEqual({ status: "allocation_not_found" });
    expect(memory.rows).toHaveLength(0);
    await expect(notifier.enqueuePaidActivation("not-a-uuid")).rejects.toThrow();
  });

  it("creates one obligation on a paid allocation and treats duplicate payment replay as exists", async () => {
    const { notifier, memory } = setup();
    expect(await notifier.enqueuePaidActivation(ID)).toEqual({ status: "enqueued", allocationId: ID });
    expect(await notifier.enqueuePaidActivation(ID)).toEqual({ status: "exists", allocationId: ID });
    expect(memory.rows).toHaveLength(1);
    expect(memory.rows[0]).toMatchObject({ allocationId: ID, destination: EMAIL, attempts: 0, providerState: "pending" });
  });

  it.each(["paid", "claimed", "activating", "active"] as const)("enqueues a paid allocation in state %s", async state => {
    const { notifier } = setup({ allocations: [allocation({ state })] });
    expect(await notifier.enqueuePaidActivation(ID)).toEqual({ status: "enqueued", allocationId: ID });
  });

  it("enqueues every paid allocation that has no activation obligation yet (GROUP-qa gap 4)", async () => {
    const second = "22222222-2222-4222-8222-222222222222";
    const unpaid = "33333333-3333-4333-8333-333333333333";
    const { notifier, memory } = setup({
      allocations: [
        allocation(),
        allocation({ id: second, normalizedEmail: "second@example.test" }),
        allocation({ id: unpaid, state: "awaiting_payment", paidAt: null, paymentComponentId: null }),
      ],
    });
    expect(await notifier.enqueueMissingPaid()).toBe(2);
    expect(memory.rows.map(row => row.allocationId).sort()).toEqual([ID, second].sort());
    expect(await notifier.enqueueMissingPaid()).toBe(0);
  });
});

describe("durable send, truthful provider status and no second accepted send", () => {
  it("sends once with the canonical claim link (fragment, hash stored, no token in status)", async () => {
    const { notifier, memory, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    const summary = await notifier.runDue();
    expect(summary).toMatchObject({ claimed: 1, sent: 1, failed: 0, unknown: 0, review: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(EMAIL);
    expect(sent[0]!.text).toContain(`${ORIGIN}/groups/claim#token=`);
    expect(sent[0]!.text).not.toContain(`${ORIGIN}/groups/claim?token=`);
    expect(sent[0]!.text).not.toContain(ID);
    expect(sent[0]!.text).not.toMatch(/credit|referrer|buyer/i);
    const row = memory.rows[0]!;
    expect(row.providerState).toBe("accepted");
    expect(row.attempts).toBe(1);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.tokenHash).not.toContain("gpc_");
    expect(row.providerMessageId).toBe("req_1");
    expect(row.acknowledgedAt).toBe(NOW.toISOString());
    const status = await notifier.readStatus(ID);
    expect(status).toMatchObject({ state: "accepted", providerAccepted: true, inboxDelivery: "not_tracked", attempts: 1 });
    // Acceptance is terminal: a second run sends nothing and never acknowledges again.
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, sent: 0 });
    expect(sent).toHaveLength(1);
  });

  it("sends nothing before the obligation exists and respects an enqueue/run boundary", async () => {
    const { notifier, sent } = setup({ allocations: [allocation()] });
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, sent: 0 });
    expect(sent).toHaveLength(0);
  });

  it("fails loudly when the public origin is not configured before touching rows", async () => {
    const memory = createMemoryStore({ allocations: [allocation()], rows: [outboxRow()] });
    const notifier = createGroupActivationNotifier({ store: memory.store, origin: () => undefined, now: memory.now, send: async () => ({ sent: true, reason: "sent" }) });
    await expect(notifier.runDue()).rejects.toThrow(/Public origin is not configured/);
    expect(memory.rows[0]!.attempts).toBe(0);
  });
});

describe("retry, backoff, crash and response loss", () => {
  it("caps backoff exponentially and moves the fifth failed attempt to durable review", async () => {
    expect(retryDelayMs(1)).toBe(GROUP_ACTIVATION_BACKOFF_BASE_MS);
    expect(retryDelayMs(2)).toBe(GROUP_ACTIVATION_BACKOFF_BASE_MS * 2);
    expect(retryDelayMs(3)).toBe(GROUP_ACTIVATION_BACKOFF_BASE_MS * 4);
    expect(retryDelayMs(51)).toBe(GROUP_ACTIVATION_BACKOFF_MAX_MS);
    const { notifier, memory, sent } = setup(
      { allocations: [allocation()] },
      { send: async () => ({ sent: false, reason: "delivery_failed", providerStatus: 503 }) },
    );
    await notifier.enqueuePaidActivation(ID);
    for (let attempt = 1; attempt <= GROUP_ACTIVATION_MAX_ATTEMPTS; attempt += 1) {
      memory.setNow(new Date(NOW.getTime() + attempt * 7 * 60 * 60_000));
      if (attempt > 1) memory.rows[0]!.nextAttemptAt = new Date(memory.now().getTime() - 1000).toISOString();
      const summary = await notifier.runDue();
      if (attempt < GROUP_ACTIVATION_MAX_ATTEMPTS) {
        expect(summary.failed).toBe(1);
        expect(memory.rows[0]).toMatchObject({ attempts: attempt, providerState: "failed", failureCode: "provider_503" });
        const delay = Date.parse(memory.rows[0]!.nextAttemptAt) - memory.now().getTime();
        expect(delay).toBe(retryDelayMs(attempt));
      } else {
        expect(summary.review).toBe(1);
        expect(memory.rows[0]).toMatchObject({ attempts: GROUP_ACTIVATION_MAX_ATTEMPTS, providerState: "review", failureCode: "provider_503" });
      }
    }
    expect(sent).toHaveLength(GROUP_ACTIVATION_MAX_ATTEMPTS);
    expect(await notifier.readReviewQueue()).toHaveLength(1);
    // The reviewed row cannot be picked again by a later run.
    memory.setNow(new Date(NOW.getTime() + 48 * 60 * 60_000));
    expect(await notifier.runDue()).toMatchObject({ claimed: 0 });
    expect(sent).toHaveLength(GROUP_ACTIVATION_MAX_ATTEMPTS);
  });

  it("leaves a crash before the provider call as pending with attempts > 0, and retries inside the same UTC day", async () => {
    const { notifier, memory, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    // Simulate a worker that claimed the row and died before the provider-call state was written.
    const claimed = await memory.store.claimForSend({
      id: memory.rows[0]!.id, expectedAttempts: 0, now: NOW.toISOString(),
      leaseUntil: new Date(NOW.getTime() + GROUP_ACTIVATION_LEASE_MS).toISOString(),
      dayStart: utcDayStart(NOW).toISOString(), dayEnd: new Date(utcDayStart(NOW).getTime() + 24 * 60 * 60_000).toISOString(),
      utcDay: utcDayKey(NOW), recipientKey: activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: EMAIL }),
      tokenHash: "a".repeat(64), tokenExpiresAt: new Date(NOW.getTime() + 60_000).toISOString(), allowed: true,
    });
    expect(claimed.status).toBe("claimed");
    // The claim writes the pre-send state, not `unknown`: nothing was sent, so the day is not reserved.
    expect(memory.dayClaims.size).toBe(0);
    expect(memory.rows[0]).toMatchObject({ attempts: 1, providerState: "pending" });
    // While the lease is live, another run cannot pick or double-send it.
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, sent: 0 });
    expect(sent).toHaveLength(0);
    // After the lease expires the same obligation retries inside the same UTC day and settles accepted once.
    memory.setNow(new Date(NOW.getTime() + GROUP_ACTIVATION_LEASE_MS + 60_000));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1, deferred: 0 });
    expect(sent).toHaveLength(1);
    expect(memory.rows[0]).toMatchObject({ attempts: 2, providerState: "accepted" });
  });

  it("writes the provider-call state before the provider call and refuses a stale mark", async () => {
    const { notifier, memory, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    const leaseUntil = new Date(NOW.getTime() + GROUP_ACTIVATION_LEASE_MS).toISOString();
    const key = activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: EMAIL });
    const dayEnd = new Date(utcDayStart(NOW).getTime() + 24 * 60 * 60_000).toISOString();
    const claimed = await memory.store.claimForSend({
      id: memory.rows[0]!.id, expectedAttempts: 0, now: NOW.toISOString(), leaseUntil,
      dayStart: utcDayStart(NOW).toISOString(), dayEnd, utcDay: utcDayKey(NOW), recipientKey: key,
      tokenHash: "a".repeat(64), tokenExpiresAt: new Date(NOW.getTime() + 60_000).toISOString(), allowed: true,
    });
    expect(claimed.status).toBe("claimed");
    // A stale mark (wrong attempt or lease) is refused and leaves the pre-send state untouched.
    expect(await memory.store.markProviderCall({ id: memory.rows[0]!.id, attempt: 2, leaseUntil, now: NOW.toISOString(), recipientKey: key, utcDay: utcDayKey(NOW), dayEnd })).toBe("stale");
    expect(await memory.store.markProviderCall({ id: memory.rows[0]!.id, attempt: 1, leaseUntil: "1970-01-01T00:00:00.000Z", now: NOW.toISOString(), recipientKey: key, utcDay: utcDayKey(NOW), dayEnd })).toBe("stale");
    expect(memory.rows[0]!.providerState).toBe("pending");
    // The real mark moves the row to `unknown` before the provider call and takes the recipient's UTC-day claim.
    expect(await memory.store.markProviderCall({ id: memory.rows[0]!.id, attempt: 1, leaseUntil, now: NOW.toISOString(), recipientKey: key, utcDay: utcDayKey(NOW), dayEnd })).toBe("marked");
    expect(memory.rows[0]!.providerState).toBe("unknown");
    expect(memory.dayClaims.has(`${key}|${utcDayKey(NOW)}`)).toBe(true);
    // A run whose mark is refused counts the row stale and sends nothing.
    const second = setup();
    await second.notifier.enqueuePaidActivation(ID);
    const staleStore = { ...second.memory.store, markProviderCall: async () => "stale" };
    const staleNotifier = createGroupActivationNotifier({
      store: staleStore, origin: () => ORIGIN, now: second.memory.now,
      mintToken: () => "gpc_test_token_stale", send: async () => ({ sent: true, reason: "sent", requestId: "req_stale" }),
    });
    expect(await staleNotifier.runDue()).toMatchObject({ claimed: 1, stale: 1, sent: 0 });
    expect(second.sent).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("a lost acknowledgement still cannot produce two accepted sends in one UTC day", async () => {
    let calls = 0;
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, {
      send: async () => {
        calls += 1;
        // The provider accepts the first call, then the acknowledgement is lost (the sender throws).
        if (calls === 1) throw new Error("connection reset after the provider accepted");
        return { sent: true, reason: "sent", requestId: `req_${calls}` };
      },
    });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, unknown: 1, sent: 0 });
    expect(memory.rows[0]).toMatchObject({ attempts: 1, providerState: "unknown" });
    expect(sent).toHaveLength(1);
    // The retry is due a minute later, but the recipient's day is spent: no second accepted send today.
    memory.setNow(new Date(NOW.getTime() + 120_000));
    memory.rows[0]!.nextAttemptAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, deferred: 1, sent: 0 });
    expect(sent).toHaveLength(1);
    expect(memory.rows[0]!.attempts).toBe(1);
    // Next UTC day the retry proceeds and settles accepted once.
    memory.setNow(new Date("2026-12-17T00:05:00.000Z"));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1 });
    expect(sent).toHaveLength(2);
    expect(memory.rows[0]).toMatchObject({ attempts: 2, providerState: "accepted" });
  });

  it("treats a response loss after a provider attempt as unknown, never as accepted or silently resent twice", async () => {
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, {
      send: async () => { throw new Error("socket hang up"); },
    });
    await notifier.enqueuePaidActivation(ID);
    const summary = await notifier.runDue();
    expect(summary.unknown).toBe(1);
    expect(memory.rows[0]).toMatchObject({ attempts: 1, providerState: "unknown", failureCode: "send_error", providerMessageId: null });
    expect(sent).toHaveLength(1);
    // A stale completion (another worker or a late ack) is refused by the fence.
    expect(await memory.store.completeAttempt({
      id: memory.rows[0]!.id, attempt: 1, leaseUntil: "1970-01-01T00:00:00.000Z", now: NOW.toISOString(),
      providerState: "accepted", failureCode: null, providerMessageId: "late", acknowledgedAt: NOW.toISOString(), nextAttemptAt: NOW.toISOString(),
      recipientKey: activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: EMAIL }), utcDay: utcDayKey(NOW),
    })).toBe(false);
    expect(memory.rows[0]!.providerState).toBe("unknown");
  });

  it("classifies suppressed recipients as review and unconfigured provider as failed", async () => {
    expect(classifySendOutcome({ sent: false, reason: "suppressed" })).toEqual({ providerState: "review", providerMessageId: null, failureCode: "recipient_suppressed" });
    expect(classifySendOutcome({ sent: false, reason: "not_configured" })).toEqual({ providerState: "failed", providerMessageId: null, failureCode: "not_configured" });
    expect(classifySendOutcome({ sent: false, reason: "delivery_failed" })).toEqual({ providerState: "failed", providerMessageId: null, failureCode: "delivery_failed" });
    expect(classifySendOutcome({ sent: false, reason: "delivery_failed", providerStatus: 429 })).toEqual({ providerState: "failed", providerMessageId: null, failureCode: "provider_429" });
    expect(classifySendOutcome({ sent: true, reason: "sent" })).toEqual({ providerState: "accepted", providerMessageId: null, failureCode: null });
    const { notifier, memory } = setup({ allocations: [allocation()] }, { send: async () => ({ sent: false, reason: "suppressed" }) });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ review: 1, sent: 0 });
    expect(memory.rows[0]).toMatchObject({ providerState: "review", acknowledgedAt: null });
  });
});

describe("recipient per-UTC-day cap and preferences", () => {
  it("defers a second obligation for the same recipient to the next UTC day", async () => {
    const SECOND = "10000000-0000-4000-8000-000000000002";
    const { notifier, memory, sent } = setup(
      { allocations: [allocation(), allocation({ id: SECOND })] },
      { send: async () => ({ sent: false, reason: "delivery_failed", providerStatus: 503 }) },
    );
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, failed: 1 });
    await memory.store.insertActivation({ allocationId: SECOND, destination: EMAIL, now: NOW.toISOString() });
    // Make the second row due today as well; the cap still defers it because the recipient was emailed today.
    memory.rows[1]!.nextAttemptAt = new Date(NOW.getTime() - 1000).toISOString();
    const second = await notifier.runDue();
    expect(second).toMatchObject({ claimed: 0, deferred: 1, sent: 0 });
    expect(memory.rows[1]!.nextAttemptAt).toBe("2026-12-17T00:00:00.000Z");
    expect(sent).toHaveLength(1);
    // Next UTC day the second obligation proceeds.
    memory.setNow(new Date("2026-12-17T00:05:00.000Z"));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1 });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.text).toContain(`${ORIGIN}/groups/claim#token=`);
  });

  it("does not re-claim a row whose own attempt today may already have reached the provider", async () => {
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, {
      send: async () => { throw new Error("connection reset after the provider accepted"); },
    });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 0 });
    expect(memory.rows[0]!.providerState).toBe("unknown");
    // The retry is due a minute later, but the recipient's day is already spent: no second email today.
    memory.setNow(new Date(NOW.getTime() + 120_000));
    memory.rows[0]!.nextAttemptAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, deferred: 1, sent: 0 });
    expect(memory.rows[0]!.attempts).toBe(1);
    // One provider call was made before the failure; the cap stops the second one today.
    expect(sent).toHaveLength(1);
  });

  it("still retries a same-day attempt the provider refused, because nothing was sent", async () => {
    const { notifier, memory } = setup({ allocations: [allocation()] }, {
      send: async () => ({ sent: false, reason: "delivery_failed", providerStatus: 503 }),
    });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, failed: 1 });
    memory.setNow(new Date(NOW.getTime() + 120_000));
    memory.rows[0]!.nextAttemptAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await notifier.runDue()).toMatchObject({ claimed: 1 });
    expect(memory.rows[0]!.attempts).toBe(2);
  });

  it("allows a different recipient in the same UTC day", async () => {
    const OTHER = "10000000-0000-4000-8000-000000000003";
    const { notifier, sent } = setup({
      allocations: [allocation(), allocation({ id: OTHER, normalizedEmail: "other@example.test" })],
    });
    await notifier.enqueuePaidActivation(ID);
    await notifier.enqueuePaidActivation(OTHER);
    expect(await notifier.runDue()).toMatchObject({ claimed: 2, sent: 2 });
    expect(sent.map(item => item.to).sort()).toEqual(["candidate@example.test", "other@example.test"]);
  });

  it("records review without sending when preferences deny email", async () => {
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, { canEmail: async () => false });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, review: 1, sent: 0 });
    expect(sent).toHaveLength(0);
    expect(memory.rows[0]).toMatchObject({ providerState: "review", failureCode: "recipient_preferences", attempts: 0 });
  });

  it("does not contain another recipient's address or the buyer in the template", async () => {
    const { notifier, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    await notifier.runDue();
    const message = sent[0]!;
    expect(message.html ?? "").toContain("Group Plan");
    expect(message.html ?? "").toContain(`${ORIGIN}/groups/claim#token=`);
    expect(message.text).not.toContain("other@example.test");
    expect(message.text).not.toContain("buyer");
  });
});

describe("recipient UTC-day claim (0161) across retries and aliases", () => {
  const KEY = activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: EMAIL });

  it("derives the recipient key from the canonical person when bound, else the email hash", () => {
    expect(activationRecipientKey({ candidateCanonicalPersonId: 42, normalizedEmail: EMAIL })).toBe("person:42");
    const hashed = activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: " Candidate@Example.TEST " });
    expect(hashed).toMatch(/^email:[0-9a-f]{64}$/);
    expect(hashed).toBe(activationRecipientKey({ candidateCanonicalPersonId: null, normalizedEmail: "candidate@example.test" }));
    expect(utcDayKey(NOW)).toBe("2026-12-16");
  });

  it("claims the recipient's UTC day before the provider call and releases it when the provider refuses", async () => {
    const { notifier, memory } = setup({ allocations: [allocation()] }, {
      send: async () => ({ sent: false, reason: "delivery_failed", providerStatus: 503 }),
    });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, failed: 1 });
    // The provider refused: nothing was sent, so the day claim is released and the same-day retry runs.
    expect(memory.dayClaims.size).toBe(0);
    memory.setNow(new Date(NOW.getTime() + 120_000));
    memory.rows[0]!.nextAttemptAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await notifier.runDue()).toMatchObject({ claimed: 1 });
    expect(memory.rows[0]!.attempts).toBe(2);
  });

  it("keeps the recipient's UTC-day claim after a lost acknowledgement and defers the same-day retry", async () => {
    let calls = 0;
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, {
      send: async () => {
        calls += 1;
        if (calls === 1) throw new Error("connection reset after the provider accepted");
        return { sent: true, reason: "sent", requestId: `req_${calls}` };
      },
    });
    await notifier.enqueuePaidActivation(ID);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, unknown: 1 });
    expect(memory.dayClaims.has(`${KEY}|2026-12-16`)).toBe(true);
    memory.setNow(new Date(NOW.getTime() + 120_000));
    memory.rows[0]!.nextAttemptAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, deferred: 1, sent: 0 });
    expect(sent).toHaveLength(1);
    memory.setNow(new Date("2026-12-17T00:05:00.000Z"));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1 });
    expect(memory.dayClaims.has(`${KEY}|2026-12-17`)).toBe(true);
  });

  it("shares one UTC-day claim across two aliases of the same canonical person", async () => {
    const SECOND = "10000000-0000-4000-8000-000000000002";
    const { notifier, memory, sent } = setup({
      allocations: [
        allocation({ candidateCanonicalPersonId: 42 }),
        allocation({ id: SECOND, normalizedEmail: "alias@example.test", candidateCanonicalPersonId: 42 }),
      ],
    });
    await notifier.enqueuePaidActivation(ID);
    await notifier.enqueuePaidActivation(SECOND);
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1, deferred: 1 });
    expect(sent).toHaveLength(1);
    expect(memory.dayClaims.has("person:42|2026-12-16")).toBe(true);
    // Next UTC day the second alias proceeds.
    memory.setNow(new Date("2026-12-17T00:05:00.000Z"));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1 });
    expect(sent).toHaveLength(2);
  });

  it("respects a pre-reserved UTC-day claim row and defers to the next UTC day", async () => {
    const { notifier, memory, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    memory.dayClaims.set(`${KEY}|2026-12-16`, NOW.toISOString());
    expect(await notifier.runDue()).toMatchObject({ claimed: 0, deferred: 1, sent: 0 });
    expect(sent).toHaveLength(0);
    memory.setNow(new Date("2026-12-17T00:05:00.000Z"));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1 });
  });

  it("leaves no UTC-day claim after a crash before the provider call, so the same-day retry runs", async () => {
    const { notifier, memory, sent } = setup();
    await notifier.enqueuePaidActivation(ID);
    const claimed = await memory.store.claimForSend({
      id: memory.rows[0]!.id, expectedAttempts: 0, now: NOW.toISOString(),
      leaseUntil: new Date(NOW.getTime() + GROUP_ACTIVATION_LEASE_MS).toISOString(),
      dayStart: utcDayStart(NOW).toISOString(), dayEnd: new Date(utcDayStart(NOW).getTime() + 24 * 60 * 60_000).toISOString(),
      utcDay: utcDayKey(NOW), recipientKey: KEY,
      tokenHash: "a".repeat(64), tokenExpiresAt: new Date(NOW.getTime() + 60_000).toISOString(), allowed: true,
    });
    expect(claimed.status).toBe("claimed");
    expect(memory.dayClaims.size).toBe(0);
    memory.setNow(new Date(NOW.getTime() + GROUP_ACTIVATION_LEASE_MS + 60_000));
    expect(await notifier.runDue()).toMatchObject({ claimed: 1, sent: 1 });
    expect(sent).toHaveLength(1);
  });

  it("recovers an uncertain send on the next UTC day and moves it to durable review after five attempts", async () => {
    const { notifier, memory, sent } = setup({ allocations: [allocation()] }, {
      send: async () => { throw new Error("socket hang up"); },
    });
    await notifier.enqueuePaidActivation(ID);
    for (let attempt = 1; attempt <= GROUP_ACTIVATION_MAX_ATTEMPTS; attempt += 1) {
      memory.setNow(new Date(Date.UTC(2026, 11, 15 + attempt, 10, 0, 0)));
      const summary = await notifier.runDue();
      if (attempt < GROUP_ACTIVATION_MAX_ATTEMPTS) {
        expect(summary).toMatchObject({ claimed: 1, unknown: 1 });
        expect(memory.rows[0]).toMatchObject({ attempts: attempt, providerState: "unknown" });
      } else {
        expect(summary).toMatchObject({ claimed: 1, review: 1 });
        expect(memory.rows[0]).toMatchObject({ attempts: GROUP_ACTIVATION_MAX_ATTEMPTS, providerState: "review" });
      }
    }
    expect(sent).toHaveLength(GROUP_ACTIVATION_MAX_ATTEMPTS);
  });
});

describe("template, claim link and status projection", () => {
  it("puts the token only in the fragment of the claim link on the origin", () => {
    expect(claimLink("https://skipwait.me/some/path?x=1", "gpc_a b")).toBe("https://skipwait.me/groups/claim#token=gpc_a%20b");
    expect(() => claimLink("not a url", "t")).toThrow();
    const email = buildActivationEmail({ to: EMAIL, origin: ORIGIN, token: "gpc_raw" });
    expect(email.subject).toBe("Your SkipWait plan is ready to activate");
    expect(email.text).toContain("https://skipwait.me/groups/claim#token=gpc_raw");
    expect(email.text).toContain("expires in 7 days");
  });

  it("projects truthful status without leaking the destination or token hash", () => {
    const status = describeActivationStatus(outboxRow({ providerState: "accepted", attempts: 1, providerMessageId: "m1", acknowledgedAt: NOW.toISOString() }));
    expect(status).toEqual({
      allocationId: ID, state: "accepted", attempts: 1, providerAccepted: true, providerMessageId: "m1",
      acknowledgedAt: NOW.toISOString(), failureCode: null, nextAttemptAt: "2026-12-16T09:00:00.000Z", inboxDelivery: "not_tracked",
    });
    expect(JSON.stringify(status)).not.toContain(EMAIL);
    expect(JSON.stringify(status)).not.toContain("token");
  });
});
