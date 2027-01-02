// AGENT-ACT-push-notifications (D-443 (2), D-1379): an agent acting for a signed-in person can
// read the grant owner's own device push settings, change their quiet hours and open the same
// safe preview the person's /api/push/* routes use. The grants act through a grant-bound push
// actor with the same canonical-person and suspended checks; endpoints and keys never enter an
// agent response or an audit detail, and the web session-chain rule is unchanged.
import express from "express";
import { generateKeyPairSync } from "node:crypto";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, profiles, referralRequests, users,
  webPushDeliveries, webPushEvents, webPushRecipients, webPushSubscriptions,
} from "../drizzle/schema";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import type { PushPreferencesInput, PushPreview } from "../shared/pushNotifications";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  getSafePushPreview, listPushSubscriptionSummaries, resolvePushActor, resolvePushGrantActor,
  updatePushPreferences, PushStoreError, type PushDb, type PushGrantActor, type PushPreferencesResponse, type PushSubscriptionSummary,
} from "./pushNotificationStore";
import type { PushRuntimeConfig } from "./pushNotificationEndpoint";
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
const SUMMARY: PushSubscriptionSummary = {
  subscriptionId: SUBSCRIPTION_ID, generation: 1, enabled: true,
  timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
};
const PREFERENCES: PushPreferencesResponse = {
  version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1, state: "enabled",
  timeZone: "Asia/Kolkata", quietStartMinute: 1320, quietEndMinute: 480,
};
const PREVIEW: PushPreview = { version: 1, kind: "referrer_request", companyLabel: "Acme" };
const PREFERENCES_BODY = {
  version: 1, operationId: OPERATION_ID, expectedGeneration: 1,
  subscriptionId: SUBSCRIPTION_ID, timeZone: "Asia/Kolkata", quietStartMinute: 1380, quietEndMinute: 420,
};
const PREVIEW_BODY = { version: 1, subscriptionId: SUBSCRIPTION_ID, generation: 1 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  updatePreferences: ReturnType<typeof vi.fn>;
  preview: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  pushEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  pushDep?: false;
  listResult?: PushSubscriptionSummary[];
  listError?: unknown;
  updateResult?: PushPreferencesResponse;
  updateError?: unknown;
  previewResult?: PushPreview;
  previewError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number, _grantId: number) => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [SUMMARY];
  });
  const updatePreferences = vi.fn(async (_userId: number, _grantId: number, _input: PushPreferencesInput) => {
    if (options.updateError) throw options.updateError;
    return options.updateResult ?? PREFERENCES;
  });
  const preview = vi.fn(async (_userId: number, _grantId: number, _input: unknown) => {
    if (options.previewError) throw options.previewError;
    return options.previewResult ?? PREVIEW;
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
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["pushNotifications"]>["list"],
        updatePreferences: updatePreferences as unknown as NonNullable<SeekerAgentRouteDeps["pushNotifications"]>["updatePreferences"],
        preview: preview as unknown as NonNullable<SeekerAgentRouteDeps["pushNotifications"]>["preview"],
        remove: async () => ({ version: 1, state: "off" }),
      },
    }),
  });
  return { app, events, list, updatePreferences, preview, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/push"));
const prefRequest = (app: express.Express, body: unknown = PREFERENCES_BODY) => auth(request(app).post("/api/agent/v1/push/preferences")).send(body);
const previewRequest = (app: express.Express, body: unknown = PREVIEW_BODY) => auth(request(app).post("/api/agent/v1/push/preview")).send(body);

describe("agent push notification switches and wiring (D-443 (2), D-1379)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await getRequest(off.app)).status).toBe(404);
    expect((await prefRequest(off.app)).status).toBe(404);
    expect((await previewRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.updatePreferences).not.toHaveBeenCalled();
    expect(off.preview).not.toHaveBeenCalled();
  });

  it("answers 404 while WEB_PUSH_ENABLED is off, before identity or store work", async () => {
    const off = makeApp({ pushEnabled: false });
    expect((await getRequest(off.app)).status).toBe(404);
    expect((await prefRequest(off.app)).status).toBe(404);
    expect((await previewRequest(off.app)).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.updatePreferences).not.toHaveBeenCalled();
    expect(off.preview).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ pushDep: false });
    const read = await getRequest(app.app);
    expect(read.status).toBe(503);
    expect(read.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    const write = await prefRequest(app.app);
    expect(write.status).toBe(503);
    expect(write.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    const view = await previewRequest(app.app);
    expect(view.status).toBe(503);
    expect(view.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_read", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preferences", outcome: "failure" }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preview", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/push (D-443 (2), D-1379)", () => {
  it("lets any live grant read the grant owner's own device summaries without endpoint or key material", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await getRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 1, subscriptions: [SUMMARY] });
    expect(app.list).toHaveBeenCalledWith(7, 1);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_read", outcome: "success", userId: 7, grantId: 1 }));
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/endpoint|encrypted|fingerprint|vapid/i);
  });

  it("returns an honest empty list when the person has no device subscriptions", async () => {
    const app = makeApp({ listResult: [] });
    const res = await getRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 1, subscriptions: [] });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new PushStoreError("unavailable", "Notifications are unavailable right now") });
    const res = await getRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushUnavailable, code: "push_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_read", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/push/preferences (D-443 (2), D-1379)", () => {
  it("updates quiet hours for one of the grant owner's own subscriptions with the person's own schema", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await prefRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREFERENCES);
    expect(app.updatePreferences).toHaveBeenCalledWith(7, 1, PREFERENCES_BODY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preferences", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain(SUBSCRIPTION_ID);
  });

  it("refuses an invalid body with the schema's plain sentence and never calls the store", async () => {
    const app = makeApp();
    for (const body of [{}, { ...PREFERENCES_BODY, extra: true }, { ...PREFERENCES_BODY, quietEndMinute: 1380 }, { ...PREFERENCES_BODY, subscriptionId: "not-a-uuid" }]) {
      const res = await prefRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.pushPreferencesInvalid, code: "push_preferences_invalid"});
    }
    expect(app.updatePreferences).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preferences", outcome: "denied", detail: "invalid input" }));
  });

  it("refuses a stale expectedGeneration with 409 and never applies the change", async () => {
    const app = makeApp({ updateError: new PushStoreError("stale_generation", "Refresh the page and try again") });
    const res = await prefRequest(app.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushStaleGeneration, code: "push_stale_generation"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preferences", outcome: "failure" }));
  });

  it("answers 404 for another account's subscription", async () => {
    const app = makeApp({ updateError: new PushStoreError("not_found", "That notification setting is not available") });
    const res = await prefRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: AGENT_ERROR.pushSubscriptionNotFound, code: "push_subscription_not_found"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preferences", outcome: "denied" }));
  });
});

describe("POST /api/agent/v1/push/preview (D-443 (2), D-1379)", () => {
  it("returns the same safe preview and never records the company label or an endpoint", async () => {
    const app = makeApp();
    const res = await previewRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PREVIEW);
    expect(app.preview).toHaveBeenCalledWith(7, 1, PREVIEW_BODY);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preview", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("Acme");
  });

  it("refuses an invalid preview body without a store read", async () => {
    const app = makeApp();
    const res = await previewRequest(app.app, { version: 1, subscriptionId: "nope", generation: 1 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Invalid notification preview", code: "invalid_notification_preview"});
    expect(app.preview).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preview", outcome: "denied" }));
  });

  it("answers a generic preview on a store failure and never invents a request", async () => {
    const app = makeApp({ previewError: new Error("boom") });
    const res = await previewRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 1, kind: "generic" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.push_preview", outcome: "failure" }));
  });
});

describe("agent push notification auth refusals (D-443 (2), D-1379)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await getRequest(revoked.app)).status).toBe(401);
    expect((await prefRequest(revoked.app)).status).toBe(401);
    expect((await previewRequest(revoked.app)).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.updatePreferences).not.toHaveBeenCalled();
    expect(revoked.preview).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await getRequest(expired.app)).status).toBe(401);
    expect((await prefRequest(expired.app)).status).toBe(401);
    expect((await previewRequest(expired.app)).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await getRequest(paused.app)).status).toBe(403);
    expect((await prefRequest(paused.app)).status).toBe(403);
    expect((await previewRequest(paused.app)).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await getRequest(capped.app)).status).toBe(200);
    }
    const over = await getRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

// ---- Store: the grant-bound actor path on the real push store over the in-memory database ----

const store = createInMemoryDrizzle();
const SEEKER = 7;
const OTHER = 17;
const REFERRER = 8;
const CHAIN_A = "11111111-1111-4111-8111-111111111111";
const CHAIN_B = "22222222-2222-4222-8222-222222222222";
const REFERRER_CHAIN = "33333333-3333-4333-8333-333333333333";
const REQUEST_ID = 501;
const COMPANY_ID = 100;
const DOMAIN = "acme.example";
const GRANT_ID = 9;
const { privateKey: testPrivateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const exportedJwk = testPrivateKey.export({ format: "jwk" }) as { x?: string; y?: string };
const TEST_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(exportedJwk.x ?? "", "base64url"), Buffer.from(exportedJwk.y ?? "", "base64url")]).toString("base64url");
const CONFIG: PushRuntimeConfig = {
  state: "ready", publicKey: TEST_PUBLIC_KEY, vapidKeyId: "a".repeat(64),
  signingKey: {} as never, encryptionKey: Buffer.alloc(32), encryptionKeyFingerprint: "c".repeat(64),
};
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

function seedPushStore(over: { subscriptions?: Row[]; events?: Row[]; userSuspended?: boolean; personSuspended?: boolean } = {}) {
  store.reset([
    [canonicalPeople, [
      full(canonicalPeople, { id: 1, suspended: over.personSuspended ?? false, reviewReason: null, sessionsValidAfter: new Date(0) }),
      full(canonicalPeople, { id: 2, suspended: false, reviewReason: null, sessionsValidAfter: new Date(0) }),
      full(canonicalPeople, { id: 3, suspended: false, reviewReason: null, sessionsValidAfter: new Date(0) }),
    ]],
    [users, [
      full(users, { ...user(SEEKER, "Seeker", "seeker@example.invalid", 1), suspended: over.userSuspended ?? false }),
      user(OTHER, "Other", "other@example.invalid", 3),
      user(REFERRER, "Riya", "riya@acme.example", 2),
    ]],
    [profiles, [full(profiles, { id: 31, userId: REFERRER, accountType: "referrer", workEmailDomain: DOMAIN, workEmailVerifiedAt: new Date("2026-09-01T00:00:00Z"), paused: false })]],
    [companies, [full(companies, { id: COMPANY_ID, slug: "acme", name: "Acme", initials: "AC", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0 })]],
    [companyDomains, [full(companyDomains, { id: 1, companyId: COMPANY_ID, domain: DOMAIN, isPrimary: true })]],
    [referralRequests, [full(referralRequests, { id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, referrerId: REFERRER, personalPitch: "I led two launches.", status: "pending", revision: 0, waitingForCoverage: false, coverageVisibleAt: NOW, createdAt: NOW, updatedAt: NOW })]],
    [webPushRecipients, []],
    [webPushSubscriptions, over.subscriptions ?? [
      subscription("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", CHAIN_A, SEEKER, 1),
      subscription("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "33333333-3333-4333-8333-333333333333", REFERRER, 2, { installationId: "66666666-6666-4666-8666-666666666666", endpointDigest: "d".repeat(64) }),
      subscription("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "44444444-4444-4444-8444-444444444444", OTHER, 3, { installationId: "77777777-7777-4777-8777-777777777777", endpointDigest: "e".repeat(64) }),
    ]],
    [webPushEvents, over.events ?? [full(webPushEvents, {
      id: "event-1", notificationId: 900, canonicalPersonId: 2, recipientUserId: REFERRER, kind: "referrer_request",
      requestId: REQUEST_ID, requestRevision: 1, companyId: COMPANY_ID, employmentEpoch: 0, state: "admitted",
      admittedAt: NOW, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 86_400_000), outcome: "admitted",
    })]],
    [webPushDeliveries, []],
  ]);
}

const OWN_SUB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SUB = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REFERRER_SUB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const grantActor = (grantId = GRANT_ID): PushGrantActor => ({ canonicalPersonId: 1, recipientUserId: SEEKER, grantId });

describe("grant-bound push actor on the real store (D-443 (2), D-1379)", () => {
  it("resolves the grant owner and refuses suspended or unlinked accounts", async () => {
    seedPushStore();
    expect(await resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).toEqual(grantActor());
    seedPushStore({ userSuspended: true });
    await expect(resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).rejects.toMatchObject({ code: "identity_required" });
    seedPushStore({ personSuspended: true });
    await expect(resolvePushGrantActor(store.db as unknown as PushDb, { userId: SEEKER, grantId: GRANT_ID })).rejects.toMatchObject({ code: "identity_required" });
  });

  it("lists the grant owner's own device summaries only, with no endpoint, envelope or fingerprint", async () => {
    seedPushStore();
    const summaries = await listPushSubscriptionSummaries(store.db as unknown as PushDb, grantActor());
    expect(summaries).toEqual([{ ...SUMMARY, subscriptionId: OWN_SUB }]);
    const text = JSON.stringify(summaries);
    expect(text).not.toMatch(/sealed-private-endpoint|endpoint|envelope|fingerprint/i);
    expect(text).not.toContain(OTHER_SUB);
  });

  it("updates the owner's quiet hours through the grant actor and keeps expectedGeneration optimistic concurrency", async () => {
    seedPushStore();
    const input = { version: 1 as const, operationId: OPERATION_ID, expectedGeneration: 1, subscriptionId: OWN_SUB, timeZone: "UTC", quietStartMinute: 1380, quietEndMinute: 420 };
    const updated = await updatePushPreferences(store.db as unknown as PushDb, { actor: grantActor(), input, now: NOW });
    expect(updated).toMatchObject({ subscriptionId: OWN_SUB, generation: 1, quietStartMinute: 1380, quietEndMinute: 420, timeZone: "UTC" });
    // Same operationId and body replays idempotently; same operationId for different settings is a conflict.
    expect(await updatePushPreferences(store.db as unknown as PushDb, { actor: grantActor(), input, now: NOW })).toEqual(updated);
    await expect(updatePushPreferences(store.db as unknown as PushDb, { actor: grantActor(), input: { ...input, quietStartMinute: 1200 }, now: NOW })).rejects.toMatchObject({ code: "conflict" });
    // A stale generation is refused before any write.
    await expect(updatePushPreferences(store.db as unknown as PushDb, {
      actor: grantActor(), input: { ...input, operationId: "00000000-0000-4000-8000-000000000004", expectedGeneration: 2 }, now: NOW,
    })).rejects.toMatchObject({ code: "stale_generation" });
  });

  it("never reaches another account's subscription and leaves the web session-chain rule unchanged", async () => {
    seedPushStore();
    const input = { version: 1 as const, operationId: OPERATION_ID, expectedGeneration: 1, subscriptionId: OTHER_SUB, timeZone: "UTC", quietStartMinute: 1380, quietEndMinute: 420 };
    await expect(updatePushPreferences(store.db as unknown as PushDb, { actor: grantActor(), input, now: NOW })).rejects.toMatchObject({ code: "not_found" });
    // The web route's actor still needs an app session chain and only owns its own chain's device.
    await expect(resolvePushActor(store.db as unknown as PushDb, { userId: SEEKER })).rejects.toMatchObject({ code: "session_chain_required" });
    const webActor = await resolvePushActor(store.db as unknown as PushDb, { userId: SEEKER, sessionKey: `app:${CHAIN_A}` });
    await expect(updatePushPreferences(store.db as unknown as PushDb, {
      actor: { ...webActor, sessionChainId: CHAIN_B }, input: { ...input, subscriptionId: OWN_SUB }, now: NOW,
    })).rejects.toMatchObject({ code: "not_found" });
  });

  it("returns the same safe preview to the grant actor and the generic preview for another subscription", async () => {
    seedPushStore();
    const owner = await resolvePushGrantActor(store.db as unknown as PushDb, { userId: REFERRER, grantId: GRANT_ID });
    const preview = await getSafePushPreview(store.db as unknown as PushDb, { actor: owner, subscriptionId: REFERRER_SUB, generation: 1, config: CONFIG, now: NOW });
    expect(preview).toEqual(PREVIEW);
    const other = await getSafePushPreview(store.db as unknown as PushDb, { actor: owner, subscriptionId: OWN_SUB, generation: 1, config: CONFIG, now: NOW });
    expect(other).toEqual({ version: 1, kind: "generic" });
  });
});
