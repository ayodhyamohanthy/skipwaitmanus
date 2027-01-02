// AGENT-ACT-referral-calls (D-443 (2), D-1318): an agent acting for a seeker can list the grant
// owner's own referral calls, propose a call, confirm or decline the other side's proposal, mark
// attendance and file a no-show report through the same no-show service, policy and store the
// person's /api/referrals/:id/calls routes call. Any live grant may read; the four writes need
// `send`; an agent never acts as the referrer. A retried propose returns the existing call
// (200 replayed:true) instead of inserting a second row, a repeated answer stays its state, and a
// repeated no-show report is a typed 409. The ladder switch answers 404 before identity, body or
// store work while it is off, as the person's routes are not registered then. The audit event
// names only the call or report id and state — never the details text, a name, an email or a user id.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";
import { createReferralCallsDep } from "./seekerAgentDeps";
import { proposeCall, respondToCall, type CallRow, type NoShowStore, type RequestRow } from "./noShowService";

const NOW = new Date("2026-12-22T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const SCOPE = "This agent cannot change your referral calls";
const UNAVAILABLE = "Your referral calls are unavailable right now. Try again in a moment.";
const INVALID = "Check the call details and try again.";
const ALREADY_REPORTED = "You have already reported this missed call.";
const REFERRAL_NOT_FOUND = "That referral could not be found.";
const CALL_NOT_FOUND = "That call could not be found.";
const CALL_START = "2026-12-22T10:00:00.000Z";
const FUTURE_START = "2026-12-23T10:00:00.000Z";
const CALL_ROWS = [
  { id: 71, startsAt: FUTURE_START, minutes: 15, status: "proposed", proposedByUserId: 7, seekerAttendance: "pending", referrerAttendance: "pending" },
  { id: 70, startsAt: CALL_START, minutes: 30, status: "confirmed", proposedByUserId: 99, seekerAttendance: "attended", referrerAttendance: "pending" },
];
const REPORT_CREATED = { reportId: 12, reference: "R-1012", suspended: true };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type ReferralCallsDep = NonNullable<SeekerAgentRouteDeps["referralCalls"]>;
type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

function makeApp(options: {
  enabled?: boolean;
  ladder?: boolean;
  grant?: GrantRow | null;
  paused?: boolean;
  unwired?: boolean;
  grantForCall?: () => GrantRow | undefined;
  listResult?: unknown;
  listError?: unknown;
  proposeResult?: unknown;
  proposeError?: unknown;
  respondResult?: unknown;
  respondError?: unknown;
  attendanceResult?: unknown;
  attendanceError?: unknown;
  fileNoShowResult?: unknown;
  fileNoShowError?: unknown;
} = {}) {
  const events: EventRow[] = [];
  const list = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.listError) throw options.listError;
    return "listResult" in options ? options.listResult : { calls: CALL_ROWS };
  });
  const propose = vi.fn(async (_userId: number, _input: { referralRequestId: number; startsAt: Date; minutes: number }) => {
    if (options.proposeError) throw options.proposeError;
    return options.proposeResult ?? { ok: true, value: { callId: 71, replayed: false } };
  });
  const respond = vi.fn(async (_userId: number, input: { callId: number; accept: boolean }) => {
    if (options.respondError) throw options.respondError;
    return options.respondResult ?? { ok: true, value: { status: input.accept ? "confirmed" : "declined" } };
  });
  const attendance = vi.fn(async (_userId: number, input: { callId: number; attended: boolean }) => {
    if (options.attendanceError) throw options.attendanceError;
    return options.attendanceResult ?? { ok: true, value: { attendance: input.attended ? "attended" : "missed" } };
  });
  const fileNoShow = vi.fn(async (_userId: number, _input: { referralRequestId: number; callId: number; reporterWasThere: boolean; details?: string | null }) => {
    if (options.fileNoShowError) throw options.fileNoShowError;
    return options.fileNoShowResult ?? { ok: true, value: REPORT_CREATED };
  });
  const referralCalls = {
    enabled: () => options.ladder ?? true,
    list, propose, respond, attendance, fileNoShow,
  } as unknown as ReferralCallsDep;
  const findGrantByKeyHash = vi.fn(async () => {
    if (options.grantForCall) return options.grantForCall();
    return "grant" in options ? (options.grant ?? undefined) : grantFor();
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7 || userId === 11 || userId === 22,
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
    ...(options.unwired ? {} : { referralCalls }),
  });
  return { app, events, list, propose, respond, attendance, fileNoShow, findGrantByKeyHash };
}

afterEach(() => {
  resetAgentCallWindowsForTest();
});

const getCalls = (app: express.Express, requestId: number | string = 500, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${requestId}/calls`).set("Authorization", `Bearer ${key}`);
const postPropose = (app: express.Express, requestId: number | string = 500, body: unknown = { startsAt: FUTURE_START }, key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${requestId}/calls`).set("Authorization", `Bearer ${key}`).send(body as object);
const postRespond = (app: express.Express, callId: number | string = 71, body: unknown = { accept: true }, key = KEY) =>
  request(app).post(`/api/agent/v1/referral-calls/${callId}/respond`).set("Authorization", `Bearer ${key}`).send(body as object);
const postAttendance = (app: express.Express, callId: number | string = 71, body: unknown = { attended: true }, key = KEY) =>
  request(app).post(`/api/agent/v1/referral-calls/${callId}/attendance`).set("Authorization", `Bearer ${key}`).send(body as object);
const postNoShow = (app: express.Express, body: unknown = { referralRequestId: 500, callId: 71, reporterWasThere: true }, key = KEY) =>
  request(app).post("/api/agent/v1/safety-reports/no-show").set("Authorization", `Bearer ${key}`).send(body as object);

describe("GET /api/agent/v1/requests/:requestId/calls (D-443 (2), AGENT-ACT-referral-calls)", () => {
  it("lists the grant owner's own calls with proposedBy and attendance, never a user id, name or email", async () => {
    const h = makeApp();
    const res = await getCalls(h.app);
    expect(res.status).toBe(200);
    expect(h.list).toHaveBeenCalledTimes(1);
    expect(h.list).toHaveBeenCalledWith(7, 500);
    expect(res.body).toEqual({
      calls: [
        { id: 71, startsAt: FUTURE_START, minutes: 15, status: "proposed", proposedBy: "seeker", seekerAttendance: "pending", referrerAttendance: "pending" },
        { id: 70, startsAt: CALL_START, minutes: 30, status: "confirmed", proposedBy: "referrer", seekerAttendance: "attended", referrerAttendance: "pending" },
      ],
    });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Object.keys(res.body.calls[0]).sort()).toEqual(["id", "minutes", "proposedBy", "referrerAttendance", "seekerAttendance", "startsAt", "status"]);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("proposedByUserId");
    expect(body).not.toMatch(/email|name/i);
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.referral_calls_read", outcome: "success",
    }));
    expect(JSON.stringify(h.events)).not.toMatch(/@|email/i);
  });

  it("needs no scope: lookup-only, draft-only and no-scope grants may read the owner's own calls", async () => {
    for (const [index, overrides] of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: false },
    ].entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1, ...overrides }) });
      const res = await getCalls(h.app);
      expect(res.status, JSON.stringify(overrides)).toBe(200);
      expect(h.list).toHaveBeenCalledWith(7, 500);
    }
  });

  it("answers 404 for an unknown, another person's or a referrer-side request and for an invalid reference", async () => {
    const unknown = makeApp({ listResult: null });
    const res = await getCalls(unknown.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: REFERRAL_NOT_FOUND, code: "referral_not_found"});
    expect(unknown.events).toContainEqual(expect.objectContaining({ action: "agent.referral_calls_read", outcome: "denied" }));
    for (const bad of [0, -1, "abc", "1.5"]) {
      const h = makeApp();
      const badRes = await getCalls(h.app, bad);
      expect(badRes.status, String(bad)).toBe(404);
      expect(badRes.body).toEqual({ error: REFERRAL_NOT_FOUND, code: "referral_not_found"});
      expect(h.list).not.toHaveBeenCalled();
    }
  });

  it("answers 503 and records a failure when the read fails or the dep is unwired", async () => {
    const failing = makeApp({ listError: new Error("Database unavailable") });
    const first = await getCalls(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.referral_calls_read", outcome: "failure" }));

    process.env.NO_SHOW_BAN_ENABLED = "true";
    const unwired = makeApp({ unwired: true });
    const second = await getCalls(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.referral_calls_read", outcome: "failure" }));
  });

  it("refuses a missing or unknown key, a revoked or expired grant and a paused grant without reading calls", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/requests/500/calls")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: null }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getCalls(h.app)).status, JSON.stringify(options)).toBe(status);
      expect(h.list).not.toHaveBeenCalled();
    }
  });

  it("caps calls per grant at 20 per hour and answers 429 with the agent rate-limit sentence", async () => {
    const h = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getCalls(h.app)).status).toBe(200);
    const over = await getCalls(h.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(h.list).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("has a route-level 60/min limiter that answers 429 with Retry-After", async () => {
    let nextGrantId = 1;
    const h = makeApp({ grantForCall: () => grantFor({ id: nextGrantId++ }) });
    for (let i = 0; i < 60; i += 1) {
      const res = await getCalls(h.app);
      expect(res.status, `request ${i + 1}`).toBe(200);
    }
    const over = await getCalls(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(h.list).toHaveBeenCalledTimes(60);
  });
});

describe("POST /api/agent/v1/requests/:requestId/calls (D-443 (2), AGENT-ACT-referral-calls)", () => {
  it("proposes a call for the grant owner's own request with the default 15 minutes and answers 201", async () => {
    const h = makeApp();
    const res = await postPropose(h.app);
    expect(res.status).toBe(201);
    expect(h.propose).toHaveBeenCalledTimes(1);
    expect(h.propose).toHaveBeenCalledWith(7, { referralRequestId: 500, startsAt: new Date(FUTURE_START), minutes: 15 });
    expect(res.body).toEqual({ callId: 71, replayed: false });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.referral_call_propose", outcome: "success", detail: "call 71 proposed",
    }));
  });

  it("passes explicit minutes and an offset timestamp, and answers 200 replayed:true when the service replays", async () => {
    const h = makeApp({ proposeResult: { ok: true, value: { callId: 71, replayed: true } } });
    const res = await postPropose(h.app, 500, { startsAt: "2026-12-23T15:30:00+05:30", minutes: 45 });
    expect(res.status).toBe(200);
    expect(h.propose).toHaveBeenCalledWith(7, { referralRequestId: 500, startsAt: new Date("2026-12-23T15:30:00+05:30"), minutes: 45 });
    expect(res.body).toEqual({ callId: 71, replayed: true });
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.referral_call_propose", outcome: "success", detail: "call 71 replayed",
    }));
  });

  it("rejects a bad propose body with the generic invalid sentence before the service", async () => {
    const cases: unknown[] = [
      {},
      { startsAt: "not-a-date" },
      { startsAt: "2026-12-23" },
      { startsAt: 2034567890 },
      { startsAt: FUTURE_START, minutes: 9 },
      { startsAt: FUTURE_START, minutes: 121 },
      { startsAt: FUTURE_START, minutes: 1.5 },
      { startsAt: FUTURE_START, minutes: "15" },
      { startsAt: FUTURE_START, referralRequestId: 500 },
      { startsAt: FUTURE_START, userId: 7 },
      [],
      "not-an-object",
    ];
    for (const [index, body] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }) });
      const res = await postPropose(h.app, 500, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "referral_calls_invalid"});
      expect(h.propose).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_propose", outcome: "denied", detail: "invalid body",
      }));
    }
  });

  it("maps the service's propose refusals to its own sentence and never repeats it in the audit", async () => {
    const cases = [
      [REFERRAL_NOT_FOUND, 404],
      ["You can only propose a call on your own referral.", 400],
      ["A call can be agreed once the referral is accepted.", 400],
      ["Pick a time in the future.", 400],
      ["Pick a call between 10 and 120 minutes.", 400],
      ["A call can be agreed once a referrer accepted the referral.", 400],
    ] as const;
    for (const [index, [sentence, status]] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }), proposeResult: { ok: false, error: sentence } });
      const res = await postPropose(h.app);
      expect(res.status, sentence).toBe(status);
      expect(res.body).toEqual({ error: sentence, code: status === 404 ? "call_not_found" : "invalid_call_request" });
      expect(h.propose).toHaveBeenCalledTimes(1);
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_propose", outcome: "denied", detail: "refused",
      }));
      expect(JSON.stringify(h.events)).not.toContain(sentence);
    }
  });

  it("answers 503 when the dep is missing or propose throws", async () => {
    const failing = makeApp({ proposeError: new Error("Database unavailable") });
    const first = await postPropose(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_propose", outcome: "failure" }));

    process.env.NO_SHOW_BAN_ENABLED = "true";
    const unwired = makeApp({ unwired: true });
    const second = await postPropose(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_propose", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/referral-calls/:callId/respond (D-443 (2), AGENT-ACT-referral-calls)", () => {
  it("answers the other side's proposal, accept or decline, with only the status", async () => {
    for (const accept of [true, false]) {
      const h = makeApp();
      const res = await postRespond(h.app, 71, { accept });
      expect(res.status).toBe(200);
      expect(h.respond).toHaveBeenCalledWith(7, { callId: 71, accept });
      expect(res.body).toEqual({ status: accept ? "confirmed" : "declined" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_respond", outcome: "success", detail: `call 71 ${accept ? "confirmed" : "declined"}`,
      }));
    }
  });

  it("refuses an invalid call id as not found before the body or the service", async () => {
    for (const bad of [0, -1, "abc", "1.5"]) {
      const h = makeApp();
      const res = await postRespond(h.app, bad, { accept: true });
      expect(res.status, String(bad)).toBe(404);
      expect(res.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
      expect(h.respond).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_respond", outcome: "denied", detail: "invalid call id",
      }));
    }
  });

  it("rejects a bad respond body before the service", async () => {
    const cases: unknown[] = [{}, { accept: "yes" }, { accept: 1 }, { accept: true, callId: 71 }, { attended: true }, []];
    for (const [index, body] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }) });
      const res = await postRespond(h.app, 71, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "referral_calls_invalid"});
      expect(h.respond).not.toHaveBeenCalled();
    }
  });

  it("maps the service's respond refusals to 404 or 400 with its sentence", async () => {
    const cases = [
      [CALL_NOT_FOUND, 404],
      ["You can only answer a call you were part of.", 404],
      ["The other person proposes, you confirm. Ask them to confirm this one.", 400],
      ["That call is no longer waiting for an answer.", 400],
    ] as const;
    for (const [index, [sentence, status]] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }), respondResult: { ok: false, error: sentence } });
      const res = await postRespond(h.app);
      expect(res.status, sentence).toBe(status);
      expect(res.body).toEqual({ error: sentence, code: status === 404 ? "call_not_found" : "invalid_call_response" });
      expect(h.respond).toHaveBeenCalledTimes(1);
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_respond", outcome: "denied", detail: "refused",
      }));
    }
  });

  it("answers 503 when the dep is missing or respond throws", async () => {
    const failing = makeApp({ respondError: new Error("Database unavailable") });
    const first = await postRespond(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_respond", outcome: "failure" }));

    process.env.NO_SHOW_BAN_ENABLED = "true";
    const unwired = makeApp({ unwired: true });
    expect((await postRespond(unwired.app)).status).toBe(503);
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_respond", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/referral-calls/:callId/attendance (D-443 (2), AGENT-ACT-referral-calls)", () => {
  it("records the grant owner's own attendance and returns only the attendance", async () => {
    for (const attended of [true, false]) {
      const h = makeApp();
      const res = await postAttendance(h.app, 71, { attended });
      expect(res.status).toBe(200);
      expect(h.attendance).toHaveBeenCalledWith(7, { callId: 71, attended });
      expect(res.body).toEqual({ attendance: attended ? "attended" : "missed" });
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_attendance", outcome: "success", detail: `call 71 ${attended ? "attended" : "missed"}`,
      }));
    }
  });

  it("refuses an invalid call id as not found before the body or the service", async () => {
    for (const bad of [0, -1, "abc", "1.5"]) {
      const h = makeApp();
      const res = await postAttendance(h.app, bad, { attended: true });
      expect(res.status, String(bad)).toBe(404);
      expect(res.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
      expect(h.attendance).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_attendance", outcome: "denied", detail: "invalid call id",
      }));
    }
  });

  it("rejects a bad attendance body before the service", async () => {
    const cases: unknown[] = [{}, { attended: "yes" }, { attended: 1 }, { attended: true, callId: 71 }, { accept: true }, []];
    for (const [index, body] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }) });
      const res = await postAttendance(h.app, 71, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "referral_calls_invalid"});
      expect(h.attendance).not.toHaveBeenCalled();
    }
  });

  it("maps the service's attendance refusals to 404 or 400 with its sentence", async () => {
    const cases = [
      [CALL_NOT_FOUND, 404],
      ["You can only answer for a call you were part of.", 404],
      ["Only a confirmed call can be marked.", 400],
      ["The call has not started yet.", 400],
    ] as const;
    for (const [index, [sentence, status]] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }), attendanceResult: { ok: false, error: sentence } });
      const res = await postAttendance(h.app);
      expect(res.status, sentence).toBe(status);
      expect(res.body).toEqual({ error: sentence, code: status === 404 ? "call_not_found" : "invalid_call_attendance" });
      expect(h.attendance).toHaveBeenCalledTimes(1);
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.referral_call_attendance", outcome: "denied", detail: "refused",
      }));
    }
  });

  it("answers 503 when the dep is missing or attendance throws", async () => {
    const failing = makeApp({ attendanceError: new Error("Database unavailable") });
    const first = await postAttendance(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_attendance", outcome: "failure" }));

    process.env.NO_SHOW_BAN_ENABLED = "true";
    const unwired = makeApp({ unwired: true });
    expect((await postAttendance(unwired.app)).status).toBe(503);
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.referral_call_attendance", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/safety-reports/no-show (D-443 (2), AGENT-ACT-referral-calls)", () => {
  it("files the grant owner's no-show report and answers 201 with the report id, reference and suspended flag", async () => {
    const h = makeApp();
    const res = await postNoShow(h.app, { referralRequestId: 500, callId: 71, reporterWasThere: true, details: "waited 20 minutes" });
    expect(res.status).toBe(201);
    expect(h.fileNoShow).toHaveBeenCalledTimes(1);
    expect(h.fileNoShow).toHaveBeenCalledWith(7, { referralRequestId: 500, callId: 71, reporterWasThere: true, details: "waited 20 minutes" });
    expect(res.body).toEqual(REPORT_CREATED);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Object.keys(res.body).sort()).toEqual(["reference", "reportId", "suspended"]);
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.no_show_report", outcome: "success", detail: "report 12",
    }));
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("waited 20 minutes");
    expect(audit).not.toContain("details");
    expect(audit).not.toMatch(/@|email/i);
  });

  it("passes a minimal body with details null and lets the policy judge reporterWasThere:false itself", async () => {
    const h = makeApp();
    const res = await postNoShow(h.app, { referralRequestId: 500, callId: 71, reporterWasThere: true });
    expect(res.status).toBe(201);
    expect(h.fileNoShow).toHaveBeenCalledWith(7, { referralRequestId: 500, callId: 71, reporterWasThere: true, details: null });

    const sentence = "A no-show report is for the person who turned up and waited. Say that you were there.";
    const refused = makeApp({ fileNoShowResult: { ok: false, error: sentence } });
    const second = await postNoShow(refused.app, { referralRequestId: 500, callId: 71, reporterWasThere: false });
    expect(second.status).toBe(400);
    expect(second.body).toEqual({ error: sentence, code: "invalid_no_show_report"});
    expect(refused.fileNoShow).toHaveBeenCalledWith(7, { referralRequestId: 500, callId: 71, reporterWasThere: false, details: null });
  });

  it("rejects a bad no-show body with the generic invalid sentence before the service", async () => {
    const cases: unknown[] = [
      {},
      { referralRequestId: 500, callId: 71 },
      { referralRequestId: 0, callId: 71, reporterWasThere: true },
      { referralRequestId: 500, callId: 0, reporterWasThere: true },
      { referralRequestId: -1, callId: 71, reporterWasThere: true },
      { referralRequestId: 1.5, callId: 71, reporterWasThere: true },
      { referralRequestId: "500", callId: 71, reporterWasThere: true },
      { referralRequestId: 500, callId: 71, reporterWasThere: "yes" },
      { referralRequestId: 500, callId: 71, reporterWasThere: true, details: "x".repeat(2001) },
      { referralRequestId: 500, callId: 71, reporterWasThere: true, reporterUserId: 7 },
      { referralRequestId: 500, callId: 71, reporterWasThere: true, urgent: true },
      [],
      "not-an-object",
    ];
    for (const [index, body] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }) });
      const res = await postNoShow(h.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body, JSON.stringify(body)).toEqual({ error: INVALID, code: "referral_calls_invalid"});
      expect(h.fileNoShow).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.no_show_report", outcome: "denied", detail: "invalid body",
      }));
    }
  });

  it("answers 409 with the typed sentence when the same reporter already reported the call", async () => {
    const h = makeApp({ fileNoShowResult: { ok: false, error: "You have already reported this call." } });
    const res = await postNoShow(h.app, { referralRequestId: 500, callId: 71, reporterWasThere: true, details: "waited" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: ALREADY_REPORTED, code: "no_show_already_reported"});
    expect(h.fileNoShow).toHaveBeenCalledTimes(1);
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.no_show_report", outcome: "denied", detail: "call 71 already reported",
    }));
    expect(JSON.stringify(h.events)).not.toContain("waited");
  });

  it("maps the policy's no-show refusal sentences to 404 or 400 with the sentence", async () => {
    const cases = [
      [REFERRAL_NOT_FOUND, 404],
      ["That call does not belong to this referral.", 404],
      ["You can only report a call you were part of.", 404],
      ["A no-show can only be reported after someone accepted the referral.", 400],
      ["Agree a call with them first. A no-show is reported against a call you both confirmed.", 400],
      ["That call was declined or cancelled, so nobody was expected to turn up.", 400],
      ["That call has not been confirmed by both sides yet.", 400],
      ["A no-show report is for the person who turned up and waited. Say that you were there.", 400],
      ["You can report a no-show 15 minutes after the call was due to start.", 400],
      ["A no-show has to be reported within 14 days of the call.", 400],
    ] as const;
    for (const [index, [sentence, status]] of cases.entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1 }), fileNoShowResult: { ok: false, error: sentence } });
      const res = await postNoShow(h.app);
      expect(res.status, sentence).toBe(status);
      expect(res.body).toEqual({ error: sentence, code: status === 404 ? "call_not_found" : "invalid_no_show_report" });
      expect(h.fileNoShow).toHaveBeenCalledTimes(1);
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.no_show_report", outcome: "denied", detail: "refused",
      }));
      expect(JSON.stringify(h.events)).not.toContain(sentence);
    }
  });

  it("answers 503 when the dep is missing or the filing throws", async () => {
    const failing = makeApp({ fileNoShowError: new Error("Database unavailable") });
    const first = await postNoShow(failing.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: UNAVAILABLE, code: "referral_calls_unavailable"});
    expect(failing.events).toContainEqual(expect.objectContaining({ action: "agent.no_show_report", outcome: "failure" }));

    process.env.NO_SHOW_BAN_ENABLED = "true";
    const unwired = makeApp({ unwired: true });
    expect((await postNoShow(unwired.app)).status).toBe(503);
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.no_show_report", outcome: "failure" }));
  });
});

describe("switches and scopes shared by all five call routes (D-443 (2), AGENT-ACT-referral-calls)", () => {
  const calls = (app: express.Express) => [
    () => getCalls(app),
    () => postPropose(app),
    () => postRespond(app),
    () => postAttendance(app),
    () => postNoShow(app),
  ];

  it("answers 404 while the agent switch is off before identity, body or store work", async () => {
    for (const call of calls(makeApp({ enabled: false }).app)) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    const off = makeApp({ enabled: false });
    for (const call of calls(off.app)) expect((await call()).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.propose).not.toHaveBeenCalled();
    expect(off.respond).not.toHaveBeenCalled();
    expect(off.attendance).not.toHaveBeenCalled();
    expect(off.fileNoShow).not.toHaveBeenCalled();
  });

  it("answers 404 while the no-show ladder is off before identity, body or store work", async () => {
    const off = makeApp({ ladder: false });
    for (const call of calls(off.app)) {
      const res = await call();
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    }
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.propose).not.toHaveBeenCalled();
    expect(off.respond).not.toHaveBeenCalled();
    expect(off.attendance).not.toHaveBeenCalled();
    expect(off.fileNoShow).not.toHaveBeenCalled();
  });

  it("falls back to the live NO_SHOW_BAN_ENABLED switch when the dep does not answer it", async () => {
    const envOff = process.env.NO_SHOW_BAN_ENABLED;
    delete process.env.NO_SHOW_BAN_ENABLED;
    try {
      // An unwired dep has no `enabled`, so the ladder switch decides first: off answers 404.
      const off = makeApp({ unwired: true });
      for (const call of calls(off.app)) expect((await call()).status).toBe(404);
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();

      process.env.NO_SHOW_BAN_ENABLED = "true";
      const on = makeApp({ unwired: true });
      expect((await getCalls(on.app)).status).toBe(503);
    } finally {
      if (envOff === undefined) delete process.env.NO_SHOW_BAN_ENABLED; else process.env.NO_SHOW_BAN_ENABLED = envOff;
    }
  });

  it("needs the send scope on all four writes: lookup-only, draft-only and no-scope grants are refused before the store", async () => {
    for (const [index, overrides] of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: false },
    ].entries()) {
      const h = makeApp({ grant: grantFor({ id: index + 1, ...overrides }) });
      const writes = [
        ["propose", await postPropose(h.app)],
        ["respond", await postRespond(h.app)],
        ["attendance", await postAttendance(h.app)],
        ["no-show", await postNoShow(h.app)],
      ] as const;
      for (const [name, res] of writes) {
        expect(res.status, `${name} ${JSON.stringify(overrides)}`).toBe(403);
        expect(res.body, name).toEqual({ error: SCOPE, code: "referral_calls_scope"});
      }
      expect(h.propose).not.toHaveBeenCalled();
      expect(h.respond).not.toHaveBeenCalled();
      expect(h.attendance).not.toHaveBeenCalled();
      expect(h.fileNoShow).not.toHaveBeenCalled();
      expect(h.events.filter(event => event.outcome === "denied" && event.detail === SCOPE).length).toBe(4);
    }
  });

  it("lets a send-only grant perform all four writes", async () => {
    const h = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: true }) });
    expect((await postPropose(h.app)).status).toBe(201);
    expect((await postRespond(h.app)).status).toBe(200);
    expect((await postAttendance(h.app)).status).toBe(200);
    expect((await postNoShow(h.app)).status).toBe(201);
  });

  it("refuses a missing, unknown, revoked, expired or paused grant on every write before the store", async () => {
    expect((await request(makeApp().app).post("/api/agent/v1/requests/500/calls").send({ startsAt: FUTURE_START })).status).toBe(401);
    for (const call of [
      (app: express.Express) => postPropose(app),
      (app: express.Express) => postRespond(app),
      (app: express.Express) => postAttendance(app),
      (app: express.Express) => postNoShow(app),
    ]) {
      const unknown = makeApp({ grant: null });
      expect((await call(unknown.app)).status).toBe(401);
      for (const [options, status] of [
        [{ grant: null }, 401],
        [{ grant: grantFor({ revokedAt: NOW }) }, 401],
        [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
        [{ paused: true }, 403],
      ] as const) {
        const h = makeApp(options as Parameters<typeof makeApp>[0]);
        expect((await call(h.app)).status, JSON.stringify(options)).toBe(status);
        expect(h.propose).not.toHaveBeenCalled();
        expect(h.respond).not.toHaveBeenCalled();
        expect(h.attendance).not.toHaveBeenCalled();
        expect(h.fileNoShow).not.toHaveBeenCalled();
      }
    }
  });

  it("has a route-level 60/min limiter on every write that answers 429 with Retry-After", async () => {
    for (const [name, call] of [
      ["propose", (app: express.Express) => postPropose(app)],
      ["respond", (app: express.Express) => postRespond(app)],
      ["attendance", (app: express.Express) => postAttendance(app)],
      ["no-show", (app: express.Express) => postNoShow(app)],
    ] as const) {
      resetAgentCallWindowsForTest();
      let nextGrantId = 1;
      const h = makeApp({ grantForCall: () => grantFor({ id: nextGrantId++ }) });
      for (let i = 0; i < 60; i += 1) {
        const res = await call(h.app);
        expect(res.status, `${name} request ${i + 1}`).toBeLessThan(300);
      }
      const over = await call(h.app);
      expect(over.status, name).toBe(429);
      expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
      expect(over.headers["retry-after"]).toBeDefined();
    }
  });
});

// ---- Real service replay through createReferralCallsDep (D-443 (2), D-1318) ----
function memoryNoShow() {
  const requests = new Map<number, RequestRow>();
  const calls = new Map<number, CallRow>();
  const reports: Array<{ id: number; reporterUserId: number; reportedUserId: number; referralRequestId: number; callId: number; details: string | null; urgent: boolean }> = [];
  const suspended = new Map<number, boolean>();
  let nextCall = 1;
  let nextReport = 1;
  let updateCount = 0;
  requests.set(500, { id: 500, status: "approved", jobSeekerId: 11, referrerId: 22 });
  requests.set(501, { id: 501, status: "approved", jobSeekerId: 22, referrerId: 11 });
  const store: NoShowStore = {
    loadRequest: async id => requests.get(id) ?? null,
    loadCall: async id => calls.get(id) ?? null,
    insertCall: async input => { const id = nextCall++; calls.set(id, { id, ...input }); return id; },
    updateCall: async (id, patch) => {
      updateCount += 1;
      const current = calls.get(id);
      if (current) calls.set(id, { ...current, ...patch });
    },
    countReportsForCall: async (reporterUserId, callId) => reports.filter(report => report.reporterUserId === reporterUserId && report.callId === callId).length,
    insertReport: async input => {
      const id = nextReport++;
      reports.push({ id, ...input });
      return { id, reference: `R-${1000 + id}` };
    },
    suspendUser: async userId => { suspended.set(userId, true); },
    restoreUser: async userId => { suspended.set(userId, false); },
    banUser: async userId => { suspended.set(userId, true); },
    identitiesOf: async () => ({ emailHash: null, phoneHash: null, nameKey: null }),
    displayNameOf: async () => "Someone",
    countOverturnedReportsBy: async () => 0,
    listLapsedHolds: async () => [],
    issueDecision: async () => ({ decisionId: 1 }),
    notify: async () => undefined,
  };
  const list = async (requestId: number) => [...calls.values()]
    .filter(call => call.referralRequestId === requestId)
    .map(call => ({
      id: call.id, startsAt: call.startsAt.toISOString(), minutes: call.minutes, status: call.status,
      proposedByUserId: call.proposedByUserId, seekerAttendance: call.seekerAttendance, referrerAttendance: call.referrerAttendance,
    }));
  return { store, requests, calls, reports, suspended, list, updates: () => updateCount };
}

function makeRealApp(ctx: ReturnType<typeof memoryNoShow>, userId: number, clock: { now: Date }) {
  const events: EventRow[] = [];
  const dep = createReferralCallsDep({ store: async () => ctx.store, list: ctx.list, now: () => clock.now });
  const store = {
    findGrantByKeyHash: async () => grantFor({ userId }),
    touchLastUsed: async () => undefined,
    isPaused: async () => false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => true,
    allowedUser: () => true,
    resolveIdentity: async () => undefined,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    referralCalls: dep,
  });
  return { app, events, dep };
}

describe("real no-show service replay through createReferralCallsDep (D-443 (2), D-1318)", () => {
  const original = process.env.NO_SHOW_BAN_ENABLED;
  beforeEach(() => { process.env.NO_SHOW_BAN_ENABLED = "true"; });
  afterEach(() => {
    if (original === undefined) delete process.env.NO_SHOW_BAN_ENABLED; else process.env.NO_SHOW_BAN_ENABLED = original;
  });

  it("propose replay returns the existing call, never inserts a second row, and a declined call can be proposed again", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);

    const first = await postPropose(h.app, 500, { startsAt: CALL_START });
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ callId: 1, replayed: false });
    expect(ctx.calls.size).toBe(1);

    const retry = await postPropose(h.app, 500, { startsAt: CALL_START });
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ callId: 1, replayed: true });
    expect(ctx.calls.size).toBe(1);

    const longer = await postPropose(h.app, 500, { startsAt: CALL_START, minutes: 30 });
    expect(longer.status).toBe(201);
    expect(longer.body).toEqual({ callId: 2, replayed: false });
    expect(ctx.calls.size).toBe(2);

    const declined = await respondToCall({ store: ctx.store, now: () => clock.now }, 22, { callId: 1, accept: false });
    expect(declined).toEqual({ ok: true, value: { status: "declined" } });
    const again = await postPropose(h.app, 500, { startsAt: CALL_START });
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ callId: 3, replayed: false });
    expect(ctx.calls.size).toBe(3);
  });

  it("respond replays the same answer without a second write, refuses the proposer's own confirmation, and enforces the 404 sentences", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);
    const proposed = await proposeCall({ store: ctx.store, now: () => clock.now }, 22, { referralRequestId: 500, startsAt: new Date(CALL_START), minutes: 15 });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const callId = proposed.value.callId;

    const baseUpdates = ctx.updates();
    const confirmed = await postRespond(h.app, callId, { accept: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toEqual({ status: "confirmed" });
    expect(ctx.updates()).toBe(baseUpdates + 1);

    const replay = await postRespond(h.app, callId, { accept: true });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: "confirmed" });
    expect(ctx.updates()).toBe(baseUpdates + 1);

    const flip = await postRespond(h.app, callId, { accept: false });
    expect(flip.status).toBe(400);
    expect(flip.body).toEqual({ error: "That call is no longer waiting for an answer.", code: "invalid_call_response"});

    const own = await proposeCall({ store: ctx.store, now: () => clock.now }, 11, { referralRequestId: 500, startsAt: new Date("2026-12-22T11:00:00.000Z"), minutes: 15 });
    expect(own.ok).toBe(true);
    if (!own.ok) return;
    const selfConfirm = await postRespond(h.app, own.value.callId, { accept: true });
    expect(selfConfirm.status).toBe(400);
    expect(selfConfirm.body).toEqual({ error: "The other person proposes, you confirm. Ask them to confirm this one.", code: "invalid_call_response" });

    const missing = await postRespond(h.app, 999, { accept: true });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
  });

  it("attendance replays the same answer without a second write and refuses a call that has not started", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);
    const proposed = await proposeCall({ store: ctx.store, now: () => clock.now }, 22, { referralRequestId: 500, startsAt: new Date(CALL_START), minutes: 15 });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const callId = proposed.value.callId;
    await respondToCall({ store: ctx.store, now: () => clock.now }, 11, { callId, accept: true });

    const early = await postAttendance(h.app, callId, { attended: true });
    expect(early.status).toBe(400);
    expect(early.body).toEqual({ error: "The call has not started yet.", code: "invalid_call_attendance"});

    clock.now = new Date("2026-12-22T10:05:00.000Z");
    const baseUpdates = ctx.updates();
    const marked = await postAttendance(h.app, callId, { attended: true });
    expect(marked.status).toBe(200);
    expect(marked.body).toEqual({ attendance: "attended" });
    expect(ctx.updates()).toBe(baseUpdates + 1);

    const replay = await postAttendance(h.app, callId, { attended: true });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ attendance: "attended" });
    expect(ctx.updates()).toBe(baseUpdates + 1);

    const missing = await postAttendance(h.app, 999, { attended: true });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
  });

  it("no-show files once with the policy's own sentence on a repeat 409 and creates nothing else", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);
    const proposed = await proposeCall({ store: ctx.store, now: () => clock.now }, 22, { referralRequestId: 500, startsAt: new Date(CALL_START), minutes: 15 });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const callId = proposed.value.callId;
    await respondToCall({ store: ctx.store, now: () => clock.now }, 11, { callId, accept: true });

    clock.now = new Date("2026-12-22T10:01:00.000Z");
    const tooEarly = await postNoShow(h.app, { referralRequestId: 500, callId, reporterWasThere: true });
    expect(tooEarly.status).toBe(400);
    expect(tooEarly.body).toEqual({ error: "You can report a no-show 15 minutes after the call was due to start.", code: "invalid_no_show_report"});

    clock.now = new Date("2026-12-22T10:20:00.000Z");
    const filed = await postNoShow(h.app, { referralRequestId: 500, callId, reporterWasThere: true, details: "waited 20 minutes" });
    expect(filed.status).toBe(201);
    expect(filed.body).toEqual({ reportId: 1, reference: "R-1001", suspended: true });
    expect(ctx.reports).toHaveLength(1);
    expect(ctx.suspended.get(22)).toBe(true);

    const repeat = await postNoShow(h.app, { referralRequestId: 500, callId, reporterWasThere: true, details: "waited 20 minutes" });
    expect(repeat.status).toBe(409);
    expect(repeat.body).toEqual({ error: ALREADY_REPORTED, code: "no_show_already_reported"});
    expect(ctx.reports).toHaveLength(1);

    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("waited 20 minutes");
    expect(audit).not.toMatch(/@|email/i);
  });

  it("an agent never acts as the referrer on any of the five routes", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);
    // Request 501 has jobSeekerId 22 and referrerId 11: the grant owner is the referrer here.
    const proposed = await proposeCall({ store: ctx.store, now: () => clock.now }, 22, { referralRequestId: 501, startsAt: new Date(CALL_START), minutes: 15 });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) return;
    const callId = proposed.value.callId;
    await respondToCall({ store: ctx.store, now: () => clock.now }, 11, { callId, accept: true });
    clock.now = new Date("2026-12-22T10:20:00.000Z");
    const updatesBefore = ctx.updates();

    const list = await getCalls(h.app, 501);
    expect(list.status).toBe(404);
    expect(list.body).toEqual({ error: REFERRAL_NOT_FOUND, code: "referral_not_found"});
    const propose = await postPropose(h.app, 501, { startsAt: "2026-12-23T10:00:00.000Z" });
    expect(propose.status).toBe(404);
    expect(propose.body).toEqual({ error: REFERRAL_NOT_FOUND, code: "call_not_found"});
    const respond = await postRespond(h.app, callId, { accept: false });
    expect(respond.status).toBe(404);
    expect(respond.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
    const attendance = await postAttendance(h.app, callId, { attended: true });
    expect(attendance.status).toBe(404);
    expect(attendance.body).toEqual({ error: CALL_NOT_FOUND, code: "call_not_found"});
    const noShow = await postNoShow(h.app, { referralRequestId: 501, callId, reporterWasThere: true });
    expect(noShow.status).toBe(404);
    expect(noShow.body).toEqual({ error: REFERRAL_NOT_FOUND, code: "call_not_found" });

    expect(ctx.updates()).toBe(updatesBefore);
    expect(ctx.reports).toHaveLength(0);
    expect(ctx.calls.size).toBe(1);
  });

  it("lists the grant owner's own calls with proposedBy relative to the grant owner and no user id", async () => {
    const ctx = memoryNoShow();
    const clock = { now: new Date("2026-12-21T09:00:00.000Z") };
    const h = makeRealApp(ctx, 11, clock);
    const byReferrer = await proposeCall({ store: ctx.store, now: () => clock.now }, 22, { referralRequestId: 500, startsAt: new Date(CALL_START), minutes: 15 });
    const bySeeker = await proposeCall({ store: ctx.store, now: () => clock.now }, 11, { referralRequestId: 500, startsAt: new Date("2026-12-22T12:00:00.000Z"), minutes: 30 });
    expect(byReferrer.ok && bySeeker.ok).toBe(true);
    if (!byReferrer.ok || !bySeeker.ok) return;

    const res = await getCalls(h.app, 500);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      calls: [
        { id: byReferrer.value.callId, startsAt: CALL_START, minutes: 15, status: "proposed", proposedBy: "referrer", seekerAttendance: "pending", referrerAttendance: "pending" },
        { id: bySeeker.value.callId, startsAt: "2026-12-22T12:00:00.000Z", minutes: 30, status: "proposed", proposedBy: "seeker", seekerAttendance: "pending", referrerAttendance: "pending" },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain("proposedByUserId");
  });
});
