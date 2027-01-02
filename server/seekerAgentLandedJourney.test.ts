// AGENT-ACT-landed-journey (D-443 (2), D-885): an agent acting for a seeker sends the
// grant owner's own landed thank-you through the same landed-journey store the person's
// `/api/landed/journey` route uses. It needs the existing `send` scope, follows the
// person's ownership, hired-only, 600-character, wall and deliver-once rules, and keeps
// one audit event per call whose detail names only the request id.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { landedJourneyRequestSchema, type LandedJourneyRequest, type LandedJourneyState } from "../shared/landedJourney";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const MESSAGE = "Thank you for opening the door for me.";
const NOT_AVAILABLE = "This thank-you is not available to you";
const NOT_HIRED = "A thank-you opens once your referrer marks the referral request as hired";
const FALLBACK = "We could not send your thank-you right now. Try again.";
const STATE: LandedJourneyState = {
  referralRequestId: 31,
  thankYouMessage: MESSAGE,
  shareOnWall: true,
  payForward: "yes",
  delivered: true,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type AuditEvent = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

type Harness = {
  app: express.Express;
  events: AuditEvent[];
  record: ReturnType<typeof vi.fn>;
  blocked: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  resolveIdentity: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  landedJourneyDep?: false;
  record?: ReturnType<typeof vi.fn>;
  recordResult?: LandedJourneyState;
  recordError?: unknown;
  blockedIds?: number[];
  blockedError?: unknown;
  blockDep?: false;
} = {}): Harness {
  const events: Harness["events"] = [];
  const record = options.record ?? vi.fn(async (_userId: number, _input: LandedJourneyRequest) => {
    if (options.recordError) throw options.recordError;
    return options.recordResult ?? STATE;
  });
  const blocked = vi.fn(async (_userId: number, _ids: number[]) => {
    if (options.blockedError) throw options.blockedError;
    return new Set(options.blockedIds ?? []);
  });
  const recordEvent = vi.fn(async (input: AuditEvent) => { events.push(input); });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const resolveIdentity = vi.fn(async () => ({ account: { id: 7 } }));
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.landedJourneyDep === false ? {} : {
      landedJourney: { record: record as unknown as NonNullable<SeekerAgentRouteDeps["landedJourney"]>["record"] },
    }),
    ...(options.blockDep === false ? {} : {
      getBlockedReferralRequestIds: blocked as unknown as NonNullable<SeekerAgentRouteDeps["getBlockedReferralRequestIds"]>,
    }),
  });
  return { app, events, record, blocked, findGrantByKeyHash, resolveIdentity };
}

afterEach(() => resetAgentCallWindowsForTest());

const postLanded = (app: express.Express, id: string | number = 31, body: unknown = { message: MESSAGE, shareOnWall: true, payForward: "yes" }, key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${id}/landed-journey`).set("Authorization", `Bearer ${key}`).send(body as object);

const agentEvents = (events: AuditEvent[]) => events.filter(event => event.action === "agent.landed_journey");

describe("POST /api/agent/v1/requests/:requestId/landed-journey (D-443 (2), D-885)", () => {
  it("sends the grant owner's own landed thank-you and answers the state directly", async () => {
    const app = makeApp();
    const res = await postLanded(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(STATE);
    expect(app.record).toHaveBeenCalledTimes(1);
    expect(app.record).toHaveBeenCalledWith(7, { referralRequestId: 31, message: MESSAGE, shareOnWall: true, payForward: "yes" });
    expect(agentEvents(app.events)).toEqual([
      expect.objectContaining({
        userId: 7, grantId: 1, agentName: "hunt-bot", action: "agent.landed_journey", outcome: "success", detail: "request 31",
      }),
    ]);
    // The audit detail never carries the thank-you message.
    expect(JSON.stringify(app.events)).not.toContain(MESSAGE);
  });

  it("accepts a body referralRequestId that matches the path and records the wall and pay-it-forward choices", async () => {
    const app = makeApp({ recordResult: { ...STATE, shareOnWall: false, payForward: "later" } });
    const res = await postLanded(app.app, 31, { referralRequestId: 31, payForward: "later", shareOnWall: false });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ referralRequestId: 31, shareOnWall: false, payForward: "later" });
    expect(app.record).toHaveBeenCalledWith(7, { referralRequestId: 31, payForward: "later", shareOnWall: false });
    expect(app.blocked).toHaveBeenCalledWith(7, [31]);
  });

  it("needs the existing send scope and answers 403 without touching the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postLanded(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.landedJourneyScope, code: "landed_journey_scope"});
    expect(app.record).not.toHaveBeenCalled();
    expect(app.blocked).not.toHaveBeenCalled();
    expect(agentEvents(app.events)).toEqual([expect.objectContaining({ outcome: "denied", detail: "request 31" })]);
  });

  it("answers 400 with the schema's plain message for an empty or invalid body", async () => {
    const empty = makeApp();
    const emptyRes = await postLanded(empty.app, 31, {});
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body).toEqual({ error: "Record a thank-you or a pay-it-forward choice", code: "invalid_referral_reference"});
    expect(empty.record).not.toHaveBeenCalled();

    const tooLong = makeApp();
    const longRes = await postLanded(tooLong.app, 31, { message: "x".repeat(601) });
    expect(longRes.status).toBe(400);
    const parsedLong = landedJourneyRequestSchema.safeParse({ referralRequestId: 31, message: "x".repeat(601) });
    expect(longRes.body).toEqual({ error: parsedLong.success ? "" : parsedLong.error.issues[0]?.message, code: "invalid_referral_reference" });
    expect(tooLong.record).not.toHaveBeenCalled();

    const mismatch = makeApp();
    const mismatchRes = await postLanded(mismatch.app, 31, { referralRequestId: 32, message: MESSAGE });
    expect(mismatchRes.status).toBe(400);
    expect(mismatchRes.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
    expect(mismatch.record).not.toHaveBeenCalled();
  });

  it("answers 404 for a request that is not the grant owner's or does not exist", async () => {
    const app = makeApp({ recordError: new Error(NOT_AVAILABLE) });
    const res = await postLanded(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "thank_you_not_available"});
    expect(agentEvents(app.events)).toEqual([expect.objectContaining({ outcome: "denied", detail: "request 31" })]);
  });

  it("answers 409 before the referrer marks the referral request as hired", async () => {
    const app = makeApp({ recordError: new Error(NOT_HIRED) });
    const res = await postLanded(app.app);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: NOT_HIRED, code: "thank_you_not_open"});
    expect(agentEvents(app.events)).toEqual([expect.objectContaining({ outcome: "denied", detail: "request 31" })]);
  });

  it("replays a delivered thank-you without writing a second conversation message", async () => {
    const messages: string[] = [];
    const row = {
      referralRequestId: 31,
      thankYouMessage: MESSAGE,
      shareOnWall: true,
      payForward: "yes" as const,
      delivered: false,
    };
    const record = vi.fn(async (_userId: number, input: LandedJourneyRequest) => {
      if (input.message) row.thankYouMessage = input.message;
      if (input.shareOnWall !== undefined) row.shareOnWall = input.shareOnWall;
      if (input.payForward !== undefined) row.payForward = input.payForward;
      if (!row.delivered && row.thankYouMessage) {
        messages.push(row.thankYouMessage);
        row.delivered = true;
      }
      return { ...row };
    });
    const app = makeApp({ record });
    const first = await postLanded(app.app);
    const second = await postLanded(app.app);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body).toEqual(second.body);
    expect(second.body.delivered).toBe(true);
    expect(messages).toEqual([MESSAGE]);
    // The route hands both writes to the same owner-scoped store; the store's own
    // deliver-once rule is covered by server/db.landedJourney.test.ts.
    expect(app.record).toHaveBeenCalledTimes(2);
  });

  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const app = makeApp({ enabled: false });
    const res = await postLanded(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(app.resolveIdentity).not.toHaveBeenCalled();
    expect(app.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(app.record).not.toHaveBeenCalled();
    expect(app.blocked).not.toHaveBeenCalled();
  });

  it("answers 404 for an invalid request id before reading the body or store", async () => {
    for (const id of ["abc", "0", "1.5"]) {
      const app = makeApp();
      const res = await postLanded(app.app, id);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Invalid referral reference", code: "invalid_referral_reference"});
      expect(app.record).not.toHaveBeenCalled();
      expect(app.blocked).not.toHaveBeenCalled();
    }
  });

  it("refuses a blocked request before the store", async () => {
    const app = makeApp({ blockedIds: [31] });
    const res = await postLanded(app.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This private request is not available", code: "request_not_available"});
    expect(app.record).not.toHaveBeenCalled();
    expect(agentEvents(app.events)).toEqual([expect.objectContaining({ outcome: "denied", detail: "request 31" })]);
  });

  it("answers 503 with a plain fallback when the store, block check or dep is unavailable or fails", async () => {
    const missing = makeApp({ landedJourneyDep: false });
    const missingRes = await postLanded(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: FALLBACK, code: "landed_journey_unavailable"});
    expect(agentEvents(missing.events)).toEqual([expect.objectContaining({ outcome: "failure", detail: "request 31" })]);

    const failed = makeApp({ recordError: new Error("Database unavailable") });
    const failedRes = await postLanded(failed.app);
    expect(failedRes.status).toBe(503);
    expect(failedRes.body).toEqual({ error: FALLBACK, code: "landed_journey_unavailable" });
    expect(agentEvents(failed.events)).toEqual([expect.objectContaining({ outcome: "failure", detail: "request 31" })]);

    const noBlockCheck = makeApp({ blockDep: false });
    const noBlockRes = await postLanded(noBlockCheck.app);
    expect(noBlockRes.status).toBe(503);
    expect(noBlockRes.body).toEqual({ error: FALLBACK, code: "landed_journey_unavailable" });

    const blockFailed = makeApp({ blockedError: new Error("Database unavailable") });
    const blockFailedRes = await postLanded(blockFailed.app);
    expect(blockFailedRes.status).toBe(503);
    expect(blockFailedRes.body).toEqual({ error: FALLBACK, code: "landed_journey_unavailable" });
  });

  it("refuses a bad key, revoked, expired and paused grants and a call over the per-grant cap", async () => {
    const badKey = makeApp({ grant: undefined });
    expect((await postLanded(badKey.app)).status).toBe(401);
    expect((await postLanded(badKey.app)).body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(badKey.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1) }) });
    expect((await postLanded(revoked.app)).status).toBe(401);
    expect(revoked.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postLanded(expired.app)).status).toBe(401);
    expect(expired.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await postLanded(paused.app)).status).toBe(403);
    expect(paused.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await postLanded(capped.app)).status).toBe(200);
    }
    const over = await postLanded(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
