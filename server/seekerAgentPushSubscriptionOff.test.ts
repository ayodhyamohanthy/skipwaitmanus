// AGENT-ACT-push-subscription-off (D-443 (2), D-1960): an agent acting for a signed-in person can
// turn off one of that person's own device push subscriptions through the grant surface. The
// route wraps the same store delete the person's own Turn off notifications uses, on a grant-bound
// actor with the same canonical-person and suspended checks; it never sees an endpoint or key, and
// the person's web session-chain rule is unchanged.
import express from "express";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, users,
  webPushDeliveries, webPushSubscriptions,
} from "../drizzle/schema";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import type { PushSubscriptionDeleteInput } from "../shared/pushNotifications";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  deletePushSubscription, resolvePushActor, resolvePushGrantActor, PushStoreError,
  type PushDb, type PushGrantActor,
} from "./pushNotificationStore";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const SUBSCRIPTION_ID = "00000000-0000-4000-8000-000000000002";
const OTHER_SUBSCRIPTION_ID = "00000000-0000-4000-8000-000000000009";
const OPERATION_ID = "00000000-0000-4000-8000-000000000003";
const DELETE_BODY: PushSubscriptionDeleteInput = { version: 1, operationId: OPERATION_ID, expectedGeneration: 1 };
const OFF = { version: 1 as const, state: "off" as const };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  remove: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  pushEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  pushDep?: false;
  removeError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const remove = vi.fn(async (_userId: number, _grantId: number, _subscriptionId: string, _input: PushSubscriptionDeleteInput) => {
    if (options.removeError) throw options.removeError;
    return OFF;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.pushDep === false ? {} : {
      pushNotifications: {
        enabled: () => options.pushEnabled ?? true,
        list: async () => [],
        updatePreferences: async () => { throw new Error("unused"); },
        preview: async () => { throw new Error("unused"); },
        remove: remove as unknown as NonNullable<SeekerAgentRouteDeps["pushNotifications"]>["remove"],
      },
    }),
  });
  return { app, events, remove, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const offRequest = (app: express.Express, id: string = SUBSCRIPTION_ID, body: object = DELETE_BODY) =>
  auth(request(app).delete(`/api/agent/v1/push/subscriptions/${id}`)).send(body);

describe("agent push subscription off switches and wiring (D-443 (2), D-1960)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await offRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.remove).not.toHaveBeenCalled();
  });

  it("answers 404 while WEB_PUSH_ENABLED is off, before identity or store work", async () => {
    const off = makeApp({ pushEnabled: false });
    expect((await offRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.remove).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired and records a failure", async () => {
    const app = makeApp({ pushDep: false });
    const res = await offRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "failure" }));
  });
});

describe("DELETE /api/agent/v1/push/subscriptions/:subscriptionId (D-443 (2), D-1960)", () => {
  it("lets any live grant turn off the grant owner's own device through the shared delete", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await offRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(OFF);
    expect(app.remove).toHaveBeenCalledWith(7, 1, SUBSCRIPTION_ID, DELETE_BODY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "success", userId: 7, grantId: 1 }));
    const audit = JSON.stringify(app.events);
    expect(audit).not.toContain(SUBSCRIPTION_ID);
    expect(audit).not.toContain(OPERATION_ID);
    expect(audit).not.toMatch(/endpoint|key|operation/i);
  });

  it("treats an exact replay as idempotent and still answers the neutral off", async () => {
    const app = makeApp();
    expect((await offRequest(app.app)).body).toEqual(OFF);
    expect((await offRequest(app.app)).body).toEqual(OFF);
    expect(app.remove).toHaveBeenCalledTimes(2);
    expect(app.remove).toHaveBeenNthCalledWith(2, 7, 1, SUBSCRIPTION_ID, DELETE_BODY);
  });

  it("refuses an invalid delete body with the plain sentence and never calls the store", async () => {
    const app = makeApp();
    for (const body of [{}, { ...DELETE_BODY, extra: true }, { ...DELETE_BODY, expectedGeneration: -1 }, { ...DELETE_BODY, operationId: "not-a-uuid" }, { expectedGeneration: 1, operationId: OPERATION_ID, version: 2 }]) {
      const res = await offRequest(app.app, SUBSCRIPTION_ID, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.pushSubscriptionOffInvalid, code: "push_subscription_off_invalid"});
    }
    expect(app.remove).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "denied", detail: "invalid input" }));
  });

  it("refuses a stale expectedGeneration with 409 and never applies the change", async () => {
    const app = makeApp({ removeError: new PushStoreError("stale_generation", "Refresh the page and try again") });
    const res = await offRequest(app.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushStaleGeneration, code: "push_stale_generation"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "failure" }));
  });

  it("refuses a reused operationId for different settings with 409", async () => {
    const app = makeApp({ removeError: new PushStoreError("conflict", "This operation was already used for different settings") });
    const res = await offRequest(app.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushOperationConflict, code: "push_operation_conflict"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "failure" }));
  });

  it("answers 404 for a subscription the store reports as not found", async () => {
    const app = makeApp({ removeError: new PushStoreError("not_found", "That notification setting is not available") });
    const res = await offRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushSubscriptionNotFound, code: "push_subscription_not_found"});
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ removeError: new Error("boom") });
    const res = await offRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_subscription_off", outcome: "failure" }));
  });
});

describe("agent push subscription off auth refusals (D-443 (2), D-1960)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await offRequest(revoked.app)).status).toBe(401);
    expect(revoked.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await offRequest(expired.app)).status).toBe(401);
    expect(expired.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await offRequest(paused.app)).status).toBe(403);
    expect(paused.remove).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await offRequest(capped.app)).status).toBe(200);
    }
    const over = await offRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

// ---- Store: the grant-bound delete path on the real push store over the in-memory database ----

const store = createInMemoryDrizzle();
const SEEKER = 7;
const OTHER = 17;
const CHAIN_A = "11111111-1111-4111-8111-111111111111";
const GRANT_ID = 9;
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const user = (id: number, name: string, email: string, canonicalPersonId: number | null): Row => full(users, { id, openId: `person-${id}`, name, email, suspended: false, canonicalPersonId });
const subscription = (id: string, chain: string, userId: number, personId: number, over: Row = {}): Row => full(webPushSubscriptions, {
  id, canonicalPersonId: personId, recipientUserId: userId, sessionChainId: chain,
  installationId: chain.replace(/^11+/, "33").replace(/^22+/, "44").replace(/^33+/, "55"), endpointDigest: (id.startsWith("a") ? "a" : "b").repeat(64),
  encryptedEndpointEnvelope: "sealed-private-endpoint", encryptionKeyFingerprint: "c".repeat(64),
  generation: 1, state: "active", consentVersion: 1, consentedAt: NOW, confirmedAt: NOW,
  expiresAt: new Date(NOW.getTime() + 30 * 86_400_000), timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
  createdAt: NOW, updatedAt: NOW, ...over,
});

function seedPushStore(over: { subscriptions?: Row[]; userSuspended?: boolean; personSuspended?: boolean } = {}) {
  store.reset([
    [canonicalPeople, [
      full(canonicalPeople, { id: 1, suspended: over.personSuspended ?? false, reviewReason: null, sessionsValidAfter: new Date(0) }),
      full(canonicalPeople, { id: 3, suspended: false, reviewReason: null, sessionsValidAfter: new Date(0) }),
    ]],
    [users, [
      full(users, { ...user(SEEKER, "Seeker", "seeker@example.invalid", 1), suspended: over.userSuspended ?? false }),
      user(OTHER, "Other", "other@example.invalid", 3),
    ]],
    [webPushSubscriptions, over.subscriptions ?? [
      subscription("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", CHAIN_A, SEEKER, 1),
      subscription("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "44444444-4444-4444-8444-444444444444", OTHER, 3, { installationId: "77777777-7777-4777-8777-777777777777", endpointDigest: "e".repeat(64) }),
    ]],
    [webPushDeliveries, []],
  ]);
}

const OWN_SUB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SUB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UNKNOWN_SUB = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const grantActor = (): PushGrantActor => ({ canonicalPersonId: 1, recipientUserId: SEEKER, grantId: GRANT_ID });
const inputFor = (over: Partial<PushSubscriptionDeleteInput> = {}): PushSubscriptionDeleteInput => ({ ...DELETE_BODY, ...over });

describe("grant-bound push delete on the real store (D-443 (2), D-1960)", () => {
  it("revokes the grant owner's own subscription and leaves every other device untouched", async () => {
    seedPushStore();
    const db = store.db as unknown as PushDb;
    const result = await deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor(), now: NOW });
    expect(result).toEqual(OFF);
    const rows = await store.db.select().from(webPushSubscriptions);
    const own = rows.find(row => row.id === OWN_SUB);
    expect(own).toMatchObject({ state: "revoked", generation: 2, encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null, lastOperationId: OPERATION_ID });
    expect(rows.find(row => row.id === OTHER_SUB)).toMatchObject({ state: "active", generation: 1 });
  });

  it("is idempotent on an exact replay and refuses a stale expectedGeneration before any write", async () => {
    seedPushStore();
    const db = store.db as unknown as PushDb;
    await expect(deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor({ expectedGeneration: 2 }), now: NOW }))
      .rejects.toMatchObject({ code: "stale_generation" });
    expect((await store.db.select().from(webPushSubscriptions)).find(row => row.id === OWN_SUB)).toMatchObject({ state: "active", generation: 1 });
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
  });

  it("refuses a reused operationId with different settings as a conflict", async () => {
    seedPushStore();
    const db = store.db as unknown as PushDb;
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
    await expect(deletePushSubscription(db, { actor: grantActor(), subscriptionId: OWN_SUB, input: inputFor({ expectedGeneration: 2 }), now: NOW }))
      .rejects.toMatchObject({ code: "conflict" });
  });

  it("returns the neutral off for another account's id and an unknown id without touching any row", async () => {
    seedPushStore();
    const db = store.db as unknown as PushDb;
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: OTHER_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: UNKNOWN_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
    expect(await deletePushSubscription(db, { actor: grantActor(), subscriptionId: "not-a-uuid", input: inputFor(), now: NOW })).toEqual(OFF);
    const rows = await store.db.select().from(webPushSubscriptions);
    expect(rows.find(row => row.id === OTHER_SUB)).toMatchObject({ state: "active", generation: 1 });
    expect(rows.find(row => row.id === OWN_SUB)).toMatchObject({ state: "active", generation: 1 });
  });

  it("keeps the canonical-person and suspended checks shared with the person's actor", async () => {
    seedPushStore({ userSuspended: true });
    await expect(resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).rejects.toMatchObject({ code: "identity_required" });
    seedPushStore({ personSuspended: true });
    await expect(resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).rejects.toMatchObject({ code: "identity_required" });
    seedPushStore();
    expect(await resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).toEqual(grantActor());
  });

  it("leaves the person's own web session-chain rule unchanged", async () => {
    seedPushStore();
    const db = store.db as unknown as PushDb;
    await expect(resolvePushActor(db, { userId: SEEKER })).rejects.toMatchObject({ code: "session_chain_required" });
    const webActor = await resolvePushActor(db, { userId: SEEKER, sessionKey: `app:${CHAIN_A}` });
    expect(await deletePushSubscription(db, { actor: webActor, subscriptionId: OWN_SUB, input: inputFor(), now: NOW })).toEqual(OFF);
  });
});
