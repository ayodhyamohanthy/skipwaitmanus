// AGENT-ACT-referrer-continuity (D-443 (2), D-330000…): an agent acting for a referrer reads the
// grant owner's own D-057 referral continuity record and one owned continuity operation through the
// grant surface — the same `readContinuityState`, `continuityStateSchema` and
// `continuityOperationResponseSchema` the person's `/api/account/referrer-continuity` routes read,
// always on the grant owner's own user id. Any live grant reads (read-only, no send scope); all
// writes (personal-login linking, employment change, gap, cancel) stay with the person's own
// signed-in session. The audit events carry only the outcome — never an email, company, proof or
// operation detail. Also pins the owner-scoped operation helper's account ownership rule.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  CONTINUITY_INTENT_TTL_MS, continuityIntentSchema, continuityOperationResponseSchema, continuityStateSchema,
  type ContinuityIntent, type ContinuityOperationResponse, type ContinuityState,
} from "../shared/referrerContinuity";
import { referrerContinuityIntents } from "../drizzle/schema";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { readOwnedContinuityOperation, registerReferrerContinuityRoutes } from "./referrerContinuityRoutes";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const mocked = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<typeof import("./db")>(), getDb: mocked.database }));

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/referrer-continuity";
const OPERATION_ID = "12345678-1234-4123-8123-123456789abc";
const OTHER_OPERATION_ID = "22345678-1234-4123-8123-123456789abd";
const INTENT_ID = "bda81db5-53f9-49f7-88d2-f2b8a740e405";
const READ_OPERATION = `${READ}/operations/${OPERATION_ID}`;
const UNAVAILABLE = AGENT_ERROR.continuityUnavailable;

const STATE: ContinuityState = continuityStateSchema.parse({
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 0, canChangeEmployment: true,
  history: { acceptedCount: 2, referredCount: 1 },
});

const EMPTY_STATE: ContinuityState = continuityStateSchema.parse({
  version: 1, personalLogin: "absent", employment: "unverified", companyDomain: null,
  companyName: null, companyInitials: null, employmentVersion: 0, canChangeEmployment: false,
  history: { acceptedCount: 0, referredCount: 0 },
});

const PENDING_OPERATION: ContinuityOperationResponse = continuityOperationResponseSchema.parse({
  version: 1, operationId: OPERATION_ID, intentId: INTENT_ID,
  expiresAt: new Date(NOW.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(), state: "pending",
});

const COMMITTED_OPERATION: ContinuityOperationResponse = continuityOperationResponseSchema.parse({
  version: 1, operationId: OPERATION_ID, intentId: INTENT_ID,
  expiresAt: new Date(NOW.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(), state: "committed",
  result: { version: 1, kind: "personal_linked", state: STATE },
});

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "continuity-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  readState: ReturnType<typeof vi.fn>;
  readOperation: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  continuityEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  state?: ContinuityState;
  operation?: ContinuityOperationResponse | null;
  stateError?: unknown;
  operationError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const readState = vi.fn(async (_userId: number) => {
    if (options.stateError) throw options.stateError;
    return options.state ?? STATE;
  });
  const readOperation = vi.fn(async (_userId: number, _operationId: string) => {
    if (options.operationError) throw options.operationError;
    return "operation" in options ? options.operation : PENDING_OPERATION;
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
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
    allowedUser: user => user === userId || user === 7,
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
    ...(options.noDep ? {} : {
      referrerContinuity: {
        ...(options.continuityEnabled === undefined ? {} : { enabled: () => options.continuityEnabled as boolean }),
        readState: readState as unknown as NonNullable<SeekerAgentRouteDeps["referrerContinuity"]>["readState"],
        readOperation: readOperation as unknown as NonNullable<SeekerAgentRouteDeps["referrerContinuity"]>["readOperation"],
      },
    }),
  });
  return { app, events, readState, readOperation, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.unstubAllEnvs(); mocked.database.mockReset(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const stateRequest = (app: express.Express) => auth(request(app).get(READ));
const operationRequest = (app: express.Express) => auth(request(app).get(READ_OPERATION));

const intentFor = (overrides: { userId: number; operationId: string; intentId: string; state?: "pending" | "committed" }): ContinuityIntent => {
  const committed = overrides.state === "committed";
  const expiresAt = new Date(NOW.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString();
  return continuityIntentSchema.parse({
    version: 1, operationId: overrides.operationId, intentId: overrides.intentId,
    source: { sourcePersonId: overrides.userId, sourceUserId: overrides.userId, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: 0, expectedEmploymentVersion: 0 },
    target: { kind: "gap" }, stateDigest: "b".repeat(64), createdAt: NOW.toISOString(), expiresAt, attempts: 0,
    state: committed ? "committed" : "pending",
    proof: committed ? { version: 1, intentId: overrides.intentId, operationId: overrides.operationId, source: { sourcePersonId: overrides.userId, sourceUserId: overrides.userId, sessionKeyDigest: "a".repeat(64), sourceRevocationEpoch: 0, expectedEmploymentVersion: 0 }, stateDigest: "b".repeat(64), provedAt: new Date(NOW.getTime() + 60_000).toISOString(), kind: "gap", personalLoginUsable: true } : null,
    result: committed ? { version: 1, kind: "employment_gap", state: { ...STATE, employment: "gap", companyDomain: null, companyName: null, companyInitials: null, employmentVersion: 1 } } : null,
    consumedAt: committed ? new Date(NOW.getTime() + 90_000).toISOString() : null, cancelledAt: null, expiredAt: null,
  });
};

describe("shared agent referrer-continuity contract (D-443 (2), D-330000…)", () => {
  it("reuses the person's strict continuity schemas and has a typed unavailable sentence", () => {
    expect(continuityStateSchema.parse(STATE)).toEqual(STATE);
    expect(continuityStateSchema.parse(EMPTY_STATE)).toEqual(EMPTY_STATE);
    expect(continuityStateSchema.safeParse({ ...STATE, extra: true }).success).toBe(false);
    expect(continuityOperationResponseSchema.parse(PENDING_OPERATION)).toEqual(PENDING_OPERATION);
    expect(continuityOperationResponseSchema.parse(COMMITTED_OPERATION)).toEqual(COMMITTED_OPERATION);
    expect(continuityOperationResponseSchema.safeParse({ ...PENDING_OPERATION, extra: true }).success).toBe(false);
    expect(UNAVAILABLE).toBe("Your referral continuity record is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer-continuity switches and unavailable store (D-443 (2), D-330000…)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    for (const res of [await stateRequest(off.app), await operationRequest(off.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found" });
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.readState).not.toHaveBeenCalled();
    expect(off.readOperation).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 404 while REFERRER_CONTINUITY_ENABLED is off, before identity or store work", async () => {
    vi.stubEnv("REFERRER_CONTINUITY_ENABLED", "false");
    const off = makeApp({ noDep: false });
    // Without a dep-level override the route reads the shared runtime flag.
    const app = express();
    app.use(express.json());
    const readState = vi.fn(async () => STATE);
    const readOperation = vi.fn(async () => PENDING_OPERATION);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: 7 } }),
      store: { findGrantByKeyHash, touchLastUsed: async () => undefined, isPaused: async () => false, recordEvent: async () => undefined } as unknown as SeekerAgentRouteDeps["store"],
      listCompanies: async () => [], prices: async () => ({}) as never, quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined, listResumes: async () => [], listRequests: async () => [], notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      referrerContinuity: { readState: readState as never, readOperation: readOperation as never },
    });
    for (const res of [await stateRequest(app), await operationRequest(app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found" });
    }
    expect(findGrantByKeyHash).not.toHaveBeenCalled();
    expect(readState).not.toHaveBeenCalled();
    expect(readOperation).not.toHaveBeenCalled();
    void off;
  });

  it("answers 503 with the typed sentence when the dep is not wired and records a failure", async () => {
    const app = makeApp({ noDep: true });
    const stateRes = await stateRequest(app.app);
    expect(stateRes.status).toBe(503);
    expect(stateRes.headers["cache-control"]).toBe("private, no-store");
    expect(stateRes.body).toEqual({ error: UNAVAILABLE });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_read", outcome: "failure", userId: 7, grantId: 1 }));
    const operationRes = await operationRequest(app.app);
    expect(operationRes.status).toBe(503);
    expect(operationRes.headers["cache-control"]).toBe("private, no-store");
    expect(operationRes.body).toEqual({ error: UNAVAILABLE });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_operation_read", outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 503 with the typed sentence when the state or operation store fails", async () => {
    mocked.database.mockReturnValue(undefined);
    const stateApp = makeApp({ stateError: new Error("Database unavailable") });
    const stateRes = await stateRequest(stateApp.app);
    expect(stateRes.status).toBe(503);
    expect(stateRes.body).toEqual({ error: UNAVAILABLE });
    expect(stateApp.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_read", outcome: "failure", userId: 7, grantId: 1 }));

    const operationApp = makeApp({ operationError: new Error("Database unavailable") });
    const operationRes = await operationRequest(operationApp.app);
    expect(operationRes.status).toBe(503);
    expect(operationRes.body).toEqual({ error: UNAVAILABLE });
    expect(operationApp.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_operation_read", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/referrer-continuity (D-443 (2), D-330000…)", () => {
  it("lets any live grant read only the grant owner's own state, no-store, with the person route's exact payload", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await stateRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(STATE);
      expect(continuityStateSchema.parse(res.body)).toEqual(STATE);
      expect(app.readState).toHaveBeenCalledExactlyOnceWith(7);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_continuity_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|Acme|acceptedCount|referredCount|linked|verified/);
    }
  });

  it("carries an empty record (absent login, unverified, zero history) as a valid 200", async () => {
    const app = makeApp({ state: EMPTY_STATE });
    const res = await stateRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual(EMPTY_STATE);
    expect(res.body.personalLogin).toBe("absent");
    expect(res.body.history).toEqual({ acceptedCount: 0, referredCount: 0 });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_read", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("always reads the grant owner's own id, never another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await stateRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.readState).toHaveBeenCalledExactlyOnceWith(9);
  });
});

describe("GET /api/agent/v1/referrer-continuity/operations/:operationId (D-443 (2), D-330000…)", () => {
  it("returns the grant owner's own pending and committed operations, no-store", async () => {
    for (const operation of [PENDING_OPERATION, COMMITTED_OPERATION]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ operation });
      const res = await operationRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual(operation);
      expect(continuityOperationResponseSchema.parse(res.body)).toEqual(operation);
      expect(app.readOperation).toHaveBeenCalledExactlyOnceWith(7, OPERATION_ID);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.referrer_continuity_operation_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|Acme|personal_linked|acceptedCount|ref/);
    }
  });

  it("answers 404 not_available for an invalid UUID before any store work", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get(`${READ}/operations/not-a-uuid`));
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "not_available" });
    expect(app.readOperation).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_continuity_operation_read", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 404 not_available for an unknown or another account's operation without revealing it", async () => {
    const app = makeApp({ operation: null });
    const res = await operationRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "not_available" });
    expect(app.readOperation).toHaveBeenCalledExactlyOnceWith(7, OPERATION_ID);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.referrer_continuity_operation_read", outcome: "denied", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toContain(OTHER_OPERATION_ID);
  });

  it("always scopes the operation read to the grant owner's own id", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    await operationRequest(app.app);
    expect(app.readOperation).toHaveBeenCalledExactlyOnceWith(9, OPERATION_ID);
  });
});

describe("agent referrer-continuity auth refusals (D-443 (2), D-330000…)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await stateRequest(missing.app)).status).toBe(401);
    expect((await operationRequest(missing.app)).status).toBe(401);
    expect(missing.readState).not.toHaveBeenCalled();
    expect(missing.readOperation).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.readState).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await stateRequest(revoked.app)).status).toBe(401);
    expect(revoked.readState).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await stateRequest(expired.app)).status).toBe(401);
    expect(expired.readState).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await stateRequest(paused.app)).status).toBe(403);
    expect(paused.readState).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await stateRequest(app.app)).status).toBe(200);
    const over = await stateRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited });
  });
});

describe("readOwnedContinuityOperation owner scope (D-443 (2), D-330000…)", () => {
  it("reads the owner's pending and committed operation and another account's is null, never an oracle", async () => {
    const fixture = createContinuityFixture();
    const pending = intentFor({ userId: 7, operationId: OPERATION_ID, intentId: INTENT_ID });
    const committed = intentFor({ userId: 9, operationId: OTHER_OPERATION_ID, intentId: "cda81db5-53f9-49f7-88d2-f2b8a740e406", state: "committed" });
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(pending), encodeContinuityIntent(committed)]);
    mocked.database.mockResolvedValue(fixture.db);

    expect(await readOwnedContinuityOperation(7, OPERATION_ID)).toEqual(PENDING_OPERATION);
    expect(await readOwnedContinuityOperation(7, OTHER_OPERATION_ID)).toBeNull();
    expect(await readOwnedContinuityOperation(9, OTHER_OPERATION_ID)).toEqual(continuityOperationResponseSchema.parse({
      version: 1, operationId: OTHER_OPERATION_ID, intentId: "cda81db5-53f9-49f7-88d2-f2b8a740e406",
      expiresAt: new Date(NOW.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(), state: "committed",
      result: { version: 1, kind: "employment_gap", state: { ...STATE, employment: "gap", companyDomain: null, companyName: null, companyInitials: null, employmentVersion: 1 } },
    }));
    expect(await readOwnedContinuityOperation(7, "not-a-uuid")).toBeNull();
    expect(await readOwnedContinuityOperation(9, OPERATION_ID)).toBeNull();
  });

  it("throws a refusal when the database is unavailable so the caller answers 503", async () => {
    mocked.database.mockResolvedValue(undefined);
    await expect(readOwnedContinuityOperation(7, OPERATION_ID)).rejects.toMatchObject({ code: "provider_unavailable" });
  });
});

describe("the person's continuity routes stay session-only and unchanged (D-443 (2), D-330000…)", () => {
  it("answers an agent Bearer 401 on /api/account/referrer-continuity while the grant route serves the same state", async () => {
    const events: Harness["events"] = [];
    const readState = vi.fn(async (_userId: number, _now: Date) => STATE);
    const readOperation = vi.fn(async () => PENDING_OPERATION);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerReferrerContinuityRoutes(app, {
      resolveIdentity: async req => req.header("x-session") === "member" ? { account: { id: 7 } } as never : undefined,
      enabledPersonal: () => true,
      enabledEmployment: () => true,
      now: () => NOW,
      readState,
    });
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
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
      referrerContinuity: { enabled: () => true, readState: readState as never, readOperation: readOperation as never },
    });

    const personWithAgentKey = await auth(request(app).get("/api/account/referrer-continuity"));
    expect(personWithAgentKey.status).toBe(401);
    expect(personWithAgentKey.body).toEqual({ error: "Sign in to continue" });
    expect(readState).not.toHaveBeenCalled();

    const personSignedOut = await request(app).get("/api/account/referrer-continuity");
    expect(personSignedOut.status).toBe(401);
    expect(personSignedOut.body).toEqual({ error: "Sign in to continue" });

    const personWithSession = await request(app).get("/api/account/referrer-continuity").set("x-session", "member");
    expect(personWithSession.status).toBe(200);
    expect(personWithSession.headers["cache-control"]).toBe("private, no-store");
    expect(personWithSession.body).toEqual(STATE);
    expect(readState).toHaveBeenCalledExactlyOnceWith(7, NOW);

    const agentWithoutKey = await request(app).get(READ).set("x-session", "member");
    expect(agentWithoutKey.status).toBe(401);

    const agentWithKey = await stateRequest(app);
    expect(agentWithKey.status).toBe(200);
    expect(agentWithKey.body).toEqual(personWithSession.body);
    expect(events).toContainEqual(expect.objectContaining({ action: "agent.referrer_continuity_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(events)).not.toMatch(/acme\.com|Acme|acceptedCount|ref/);
  });
});
