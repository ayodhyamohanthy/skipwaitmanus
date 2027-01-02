// D-443 (2), AGENT-ACT-moderation-appeal (D-18000000): an agent holding a `send` grant
// reads and submits the grant owner's own moderation appeal through the same notice token,
// 14-day window, one-appeal-per-decision and decision-person rules the person's /appeal/:token
// page uses. The token and statement travel in the strict JSON body only, never in a URL.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerAppealRoutes } from "./appeals";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const TOKEN = "b".repeat(43);
const STATEMENT = "The decision was based on a report that misread my message and I want it reviewed.";
const submission = { token: TOKEN, statement: STATEMENT };
const previewView = {
  status: "open" as const, decisionKind: "suspension" as const, reason: "Repeated spam reports",
  issuedAt: "2026-12-29T10:00:00.000Z", deadlineAt: "2027-01-12T10:00:00.000Z", canSubmit: true,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "appeal-assistant", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  previewResult?: unknown;
  previewError?: unknown;
  submitResult?: unknown;
  submitError?: unknown;
  omitAppeal?: boolean;
} = {}) {
  const events: EventRow[] = [];
  const recordEvent = vi.fn(async (row: EventRow) => { events.push(row); });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const preview = vi.fn(async (..._args: [number, string]) => {
    if (options.previewError) throw options.previewError;
    return options.previewResult ?? { status: "open", decisionId: 55, userId: 7, preview: previewView };
  });
  const submit = vi.fn(async (..._args: [number, string, string]) => {
    if (options.submitError) throw options.submitError;
    return options.submitResult ?? { status: "submitted", appealId: 55, submittedAt: NOW, userId: 7 };
  });
  const store = { findGrantByKeyHash, touchLastUsed: async () => undefined, isPaused: async () => options.paused ?? false, recordEvent } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    ...(options.omitAppeal ? {} : {
      appeal: {
        preview: preview as unknown as NonNullable<SeekerAgentRouteDeps["appeal"]>["preview"],
        submit: submit as unknown as NonNullable<SeekerAgentRouteDeps["appeal"]>["submit"],
      },
    }),
    now: () => NOW.getTime(),
  });
  return { app, events, recordEvent, findGrantByKeyHash, preview, submit };
}

afterEach(() => resetAgentCallWindowsForTest());

const submitAppeal = (app: express.Express, body: unknown = submission, key = KEY) =>
  request(app).post("/api/agent/v1/appeals").set("Authorization", `Bearer ${key}`).send(body as object);
const previewAppeal = (app: express.Express, body: unknown = { token: TOKEN }, key = KEY) =>
  request(app).post("/api/agent/v1/appeals/preview").set("Authorization", `Bearer ${key}`).send(body as object);

describe("agent moderation appeal routes: switches and grant checks (D-443 (2), AGENT-ACT-moderation-appeal)", () => {
  it("answers 404 with no-store before identity or store work while the agent switch is off on both methods", async () => {
    const h = makeApp({ enabled: false });
    for (const res of [await submitAppeal(h.app), await previewAppeal(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.submit).not.toHaveBeenCalled();
    expect(h.preview).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses missing, invalid, revoked, expired, paused and disallowed grants as sibling agent routes do", async () => {
    const h = makeApp();
    const missing = await request(h.app).post("/api/agent/v1/appeals").send(submission);
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect((await submitAppeal(h.app, submission, "not-a-key")).status).toBe(401);

    const unknown = makeApp({ grant: undefined });
    expect((await submitAppeal(unknown.app)).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1000) }) });
    const revokedRes = await submitAppeal(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1000) }) });
    expect((await previewAppeal(expired.app)).status).toBe(401);
    const paused = makeApp({ paused: true });
    const pausedRes = await previewAppeal(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    const disallowed = makeApp({ allowed: false });
    const disallowedRes = await submitAppeal(disallowed.app);
    expect(disallowedRes.status).toBe(404);
    expect(disallowedRes.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.submit).not.toHaveBeenCalled();
    expect(paused.preview).not.toHaveBeenCalled();
  });

  it("counts calls over the per-grant hourly cap exactly as sibling agent routes do", async () => {
    const h = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) {
      expect((await previewAppeal(h.app)).status, `call ${call + 1}`).toBe(200);
    }
    const over = await previewAppeal(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("requires the send scope on both routes before touching the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    for (const res of [await submitAppeal(h.app), await previewAppeal(h.app)]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: AGENT_ERROR.appealScope, code: "appeal_scope"});
    }
    expect(h.submit).not.toHaveBeenCalled();
    expect(h.preview).not.toHaveBeenCalled();
    expect(h.events.filter(event => event.outcome === "denied").length).toBe(2);
  });
});

describe("POST /api/agent/v1/appeals (D-443 (2), AGENT-ACT-moderation-appeal)", () => {
  it("submits the grant owner's own appeal with the strict body and answers the person route's 201 shape", async () => {
    const h = makeApp();
    const res = await submitAppeal(h.app);
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.submit).toHaveBeenCalledWith(7, TOKEN, STATEMENT);
    expect(res.body).toEqual({ appeal: { status: "submitted", submittedAt: NOW.toISOString() } });
    const submitted = h.events.filter(event => event.action === "agent.appeal_submitted");
    expect(submitted).toEqual([expect.objectContaining({ outcome: "success" })]);
    const serialized = JSON.stringify(h.events);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).not.toContain(STATEMENT);
    expect(serialized).not.toContain("suspension");
    expect(serialized).not.toContain("Repeated spam reports");
    expect(serialized).not.toContain("55");
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(JSON.stringify(res.body)).not.toContain(STATEMENT);
  });

  it("answers 403 appealScope without the send scope and never calls the dep", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await submitAppeal(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.appealScope, code: "appeal_scope"});
    expect(h.submit).not.toHaveBeenCalled();
  });

  it("rejects every invalid body with 400 appealStatement without calling the store", async () => {
    const h = makeApp();
    const invalid: unknown[] = [
      {}, { token: TOKEN }, { statement: STATEMENT }, { token: TOKEN, statement: "too short" },
      { token: TOKEN, statement: "x".repeat(2001) }, { token: "short", statement: STATEMENT },
      { token: TOKEN, statement: STATEMENT, userId: 99 }, { token: TOKEN, statement: STATEMENT, extra: true },
    ];
    for (const body of invalid) {
      const res = await submitAppeal(h.app, body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.appealStatement, code: "appeal_statement"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    }
    expect(h.submit).not.toHaveBeenCalled();
  });

  it("maps invalid, expired, already_submitted, missing dep and thrown failures to their typed answers without echoing anything", async () => {
    const invalid = makeApp({ submitResult: { status: "invalid" } });
    const invalidRes = await submitAppeal(invalid.app);
    expect(invalidRes.status).toBe(404);
    expect(invalidRes.body).toEqual({ error: AGENT_ERROR.appealInvalid, code: "appeal_invalid"});

    const expired = makeApp({ submitResult: { status: "expired", deadlineAt: new Date("2026-12-30T10:00:00.000Z") } });
    const expiredRes = await submitAppeal(expired.app);
    expect(expiredRes.status).toBe(409);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.appealExpired, code: "appeal_expired"});

    const already = makeApp({ submitResult: { status: "already_submitted", appealId: 55, submittedAt: NOW } });
    const alreadyRes = await submitAppeal(already.app);
    expect(alreadyRes.status).toBe(409);
    expect(alreadyRes.body).toEqual({ error: AGENT_ERROR.appealSubmitted, code: "appeal_submitted"});

    const thrown = makeApp({ submitError: new Error(`SELECT token_hash FROM moderation_decisions WHERE token='${TOKEN}'`) });
    const thrownRes = await submitAppeal(thrown.app);
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.body).toEqual({ error: AGENT_ERROR.appealUnavailable, code: "appeal_unavailable"});
    expect(JSON.stringify(thrownRes.body)).not.toMatch(/SELECT|token_hash|moderation_decisions/);
    expect(JSON.stringify(thrownRes.body)).not.toContain(TOKEN);
    expect(thrown.events).toContainEqual(expect.objectContaining({ action: "agent.appeal_submitted", outcome: "failure" }));

    const missing = makeApp({ omitAppeal: true });
    const missingRes = await submitAppeal(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.appealUnavailable, code: "appeal_unavailable"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let call = 0; call < 30; call += 1) expect((await submitAppeal(h.app)).status, `call ${call + 1}`).toBe(201);
    const over = await submitAppeal(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("POST /api/agent/v1/appeals/preview (D-443 (2), AGENT-ACT-moderation-appeal)", () => {
  it("returns the owner's own strict decision preview with no email, account id or internal row id", async () => {
    const h = makeApp();
    const res = await previewAppeal(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.preview).toHaveBeenCalledWith(7, TOKEN);
    expect(res.body).toEqual(previewView);
    expect(JSON.stringify(res.body)).not.toContain("userId");
    expect(JSON.stringify(res.body)).not.toContain("decisionId");
    expect(JSON.stringify(res.body)).not.toContain("email");
    const previewed = h.events.filter(event => event.action === "agent.appeal_previewed");
    expect(previewed).toEqual([expect.objectContaining({ outcome: "success" })]);
    expect(JSON.stringify(h.events)).not.toContain(TOKEN);
    expect(JSON.stringify(h.events)).not.toContain("Repeated spam reports");
  });

  it("answers the neutral 404 appealInvalid for another person's or an invalid token", async () => {
    for (const result of [{ status: "invalid" }, { status: "open", decisionId: 55, userId: 8 }]) {
      const h = makeApp({ previewResult: result });
      const res = await previewAppeal(h.app);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: AGENT_ERROR.appealInvalid, code: "appeal_invalid"});
      expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    }
  });

  it("returns the expired and submitted preview statuses as the store's own strict preview", async () => {
    const expired = makeApp({ previewResult: { status: "expired", decisionId: 55, userId: 7, preview: { ...previewView, status: "expired", canSubmit: false } } });
    const expiredRes = await previewAppeal(expired.app);
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.body).toEqual({ ...previewView, status: "expired", canSubmit: false });
  });

  it("answers 403 without send, 400 on an invalid body, 503 on a missing dep or throw", async () => {
    const noSend = makeApp({ grant: grantFor({ canSend: false }) });
    expect((await previewAppeal(noSend.app)).status).toBe(403);
    expect(noSend.preview).not.toHaveBeenCalled();
    const badBody = makeApp();
    for (const body of [{}, { token: "short" }, { token: TOKEN, extra: true }]) {
      const res = await previewAppeal(badBody.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.appealStatement, code: "appeal_statement"});
    }
    expect(badBody.preview).not.toHaveBeenCalled();
    const thrown = makeApp({ previewError: new Error("Database unavailable") });
    expect((await previewAppeal(thrown.app)).status).toBe(503);
    const missing = makeApp({ omitAppeal: true });
    const missingRes = await previewAppeal(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.appealUnavailable, code: "appeal_unavailable"});
  });
});

describe("the person appeal routes stay unchanged beside the agent routes (D-18000000)", () => {
  it("keeps GET/POST /api/appeals/:token answering their own invalid-link 404 and adds no other agent method", async () => {
    const person = makeApp();
    registerAppealRoutes(person.app, { resolveIdentity: async () => undefined });
    const bad = "/api/appeals/short-token";
    const getRes = await request(person.app).get(bad);
    expect(getRes.status).toBe(404);
    expect(getRes.body).toEqual({ status: "invalid", error: "This appeal link is not valid." });
    const postRes = await request(person.app).post(bad).set("Origin", "https://skipwait.me").send({ statement: STATEMENT });
    expect(postRes.status).toBe(404);
    expect(postRes.body).toEqual({ status: "invalid", error: "This appeal link is not valid." });

    for (const res of [
      await request(person.app).get("/api/agent/v1/appeals").set("Authorization", `Bearer ${KEY}`),
      await request(person.app).delete("/api/agent/v1/appeals").set("Authorization", `Bearer ${KEY}`),
      await request(person.app).get("/api/agent/v1/appeals/preview").set("Authorization", `Bearer ${KEY}`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect(person.submit).not.toHaveBeenCalled();
    expect(person.preview).not.toHaveBeenCalled();
  });
});
