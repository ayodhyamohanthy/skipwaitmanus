// AGENT-ACT-ask-draft (D-443 (2), D-1223): an agent acting for a seeker reads, saves and discards the
// person's own saved ask draft through the same store the person's /api/ask-drafts routes use. Any live
// grant reads; saving or discarding needs the existing `draft` scope; the body is the person's own strict
// `askDraftInputSchema`; every call records one audit event whose detail never carries the company slug,
// job link, note text or updated-at.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskDraft, AskDraftInput } from "../shared/askDraft";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentAskDraftResponseSchema } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const PATH = "/api/agent/v1/ask-draft";
const INVALID_BODY = "Check the job link and note, then try again";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const INPUT: AskDraftInput = {
  companySlug: "stripe",
  targetRoleUrl: "https://stripe.com/jobs/listing/backend-engineer/7311",
  note: "I built the ledger reconciliation service that cut payout disputes in half.",
};
const DRAFT: AskDraft = { ...INPUT, updatedAt: "2026-12-24T08:30:00.000Z" };
const PRIVATE_BITS = /stripe|backend-engineer|ledger reconciliation|2026-12-24T08:30/;

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  get: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  clear: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  askDraftDep?: false;
  stored?: unknown;
  getError?: unknown;
  saveError?: unknown;
  clearError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  let stored: unknown = "stored" in options ? options.stored : DRAFT;
  const get = vi.fn(async () => {
    if (options.getError) throw options.getError;
    return stored;
  });
  const save = vi.fn(async (_userId: number, input: AskDraftInput) => {
    if (options.saveError) throw options.saveError;
    stored = { ...input, updatedAt: NOW.toISOString() };
    return stored;
  });
  const clear = vi.fn(async () => {
    if (options.clearError) throw options.clearError;
    stored = null;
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
    ...(options.askDraftDep === false ? {} : {
      askDraft: {
        get: get as unknown as NonNullable<SeekerAgentRouteDeps["askDraft"]>["get"],
        save: save as unknown as NonNullable<SeekerAgentRouteDeps["askDraft"]>["save"],
        clear: clear as unknown as NonNullable<SeekerAgentRouteDeps["askDraft"]>["clear"],
      },
    }),
  });
  return { app, events, get, save, clear, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const call = (app: express.Express, method: "get" | "put" | "delete", body?: unknown) => {
  const req = method === "get" ? request(app).get(PATH) : method === "put" ? request(app).put(PATH) : request(app).delete(PATH);
  const authed = auth(req);
  return body === undefined ? authed : authed.send(body as object);
};
const expectNoStore = (res: request.Response) => expect(res.headers["cache-control"]).toBe("private, no-store");

describe("agent ask-draft switch and wiring (D-443 (2), D-1223)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    for (const method of ["get", "put", "delete"] as const) {
      resetAgentCallWindowsForTest();
      const off = makeApp({ enabled: false });
      const res = await call(off.app, method, method === "put" ? INPUT : undefined);
      expect(res.status, `${method} agent off`).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(off.get).not.toHaveBeenCalled();
      expect(off.save).not.toHaveBeenCalled();
      expect(off.clear).not.toHaveBeenCalled();
    }
  });

  it("answers 503 with the unavailable sentence when the ask-draft store dep is not wired", async () => {
    const app = makeApp({ askDraftDep: false });
    for (const method of ["get", "put", "delete"] as const) {
      const res = await call(app.app, method, method === "put" ? INPUT : undefined);
      expect(res.status, method).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.askDraftUnavailable, code: "ask_draft_unavailable"});
      expectNoStore(res);
    }
    expect(app.events.map(e => `${e.action}:${e.outcome}`)).toEqual([
      "agent.ask_draft_read:failure", "agent.ask_draft_save:failure", "agent.ask_draft_discard:failure",
    ]);
  });
});

describe("GET /api/agent/v1/ask-draft (D-443 (2), D-1223)", () => {
  it("lets any live grant read only the grant owner's own saved draft, no-store and schema-strict", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await call(app.app, "get");
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(agentAskDraftResponseSchema.parse(res.body)).toEqual({ draft: DRAFT });
    expect(app.get).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_read", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(PRIVATE_BITS);
  });

  it("answers { draft: null } when the person has no saved draft", async () => {
    const app = makeApp({ stored: null });
    const res = await call(app.app, "get");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ draft: null });
  });

  it("returns only the four draft fields even if the store row carries more", async () => {
    const app = makeApp({ stored: { ...DRAFT, userId: 99, id: 3, createdAt: "2026-12-01T00:00:00.000Z" } });
    const res = await call(app.app, "get");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ draft: DRAFT });
  });

  it("answers 503 with the unavailable sentence when the store fails and records a failure", async () => {
    const app = makeApp({ getError: new Error("Database unavailable") });
    const res = await call(app.app, "get");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.askDraftUnavailable, code: "ask_draft_unavailable"});
    expectNoStore(res);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_read", outcome: "failure" }));
  });
});

describe("PUT /api/agent/v1/ask-draft (D-443 (2), D-1223)", () => {
  it("saves the exact parsed body on grant.userId and answers the stored draft", async () => {
    const app = makeApp({ stored: null });
    const res = await call(app.app, "put", { ...INPUT, note: `  ${INPUT.note}  ` });
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(app.save).toHaveBeenCalledWith(7, INPUT);
    expect(agentAskDraftResponseSchema.parse(res.body)).toEqual({ draft: { ...INPUT, updatedAt: NOW.toISOString() } });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_save", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(PRIVATE_BITS);
  });

  it("replaces the previous draft, and a repeated save answers the same draft (one draft per account)", async () => {
    const app = makeApp();
    const next = { ...INPUT, companySlug: "acme", note: "Second try." };
    const first = await call(app.app, "put", next);
    const again = await call(app.app, "put", next);
    expect(first.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(again.body.draft).toMatchObject(next);
    expect(app.save).toHaveBeenCalledTimes(2);
    expect((await call(app.app, "get")).body).toEqual(first.body);
  });

  it("refuses a grant without the draft scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: true }) });
    const res = await call(app.app, "put", INPUT);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.askDraftScope, code: "ask_draft_scope"});
    expect(app.save).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_save", outcome: "denied", detail: AGENT_ERROR.askDraftScope }));
  });

  it("refuses an invalid body with the person's own sentence and never touches the store", async () => {
    const bodies: Array<[string, unknown]> = [
      ["bad slug", { ...INPUT, companySlug: "Stripe Inc" }],
      ["no link", { ...INPUT, targetRoleUrl: "not a link" }],
      ["script link", { ...INPUT, targetRoleUrl: "javascript:alert(1)" }],
      ["long link", { ...INPUT, targetRoleUrl: `https://stripe.com/jobs/${"a".repeat(2048)}` }],
      ["long note", { ...INPUT, note: "x".repeat(601) }],
      ["extra key", { ...INPUT, userId: 8 }],
      ["missing note", { companySlug: INPUT.companySlug, targetRoleUrl: INPUT.targetRoleUrl }],
      ["empty", {}],
    ];
    for (const [label, body] of bodies) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await call(app.app, "put", body);
      expect(res.status, label).toBe(400);
      expect(res.body, label).toEqual({ error: INVALID_BODY, code: "invalid_job_link_or_note"});
      expect(app.save, label).not.toHaveBeenCalled();
      expect(app.events, label).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_save", outcome: "denied", detail: "invalid body" }));
      expect(JSON.stringify(app.events), label).not.toMatch(PRIVATE_BITS);
    }
  });

  it("accepts a note of exactly 600 characters", async () => {
    const app = makeApp();
    const res = await call(app.app, "put", { ...INPUT, note: "x".repeat(600) });
    expect(res.status).toBe(200);
    expect(app.save).toHaveBeenCalledTimes(1);
  });

  it("answers 503 with the unavailable sentence when the store fails and records a failure", async () => {
    const app = makeApp({ saveError: new Error("Database unavailable") });
    const res = await call(app.app, "put", INPUT);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.askDraftUnavailable, code: "ask_draft_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_save", outcome: "failure" }));
    expect(JSON.stringify(app.events)).not.toMatch(PRIVATE_BITS);
  });
});

describe("DELETE /api/agent/v1/ask-draft (D-443 (2), D-1223)", () => {
  it("discards the grant owner's draft and answers { draft: null }, idempotently", async () => {
    const app = makeApp();
    const first = await call(app.app, "delete");
    expect(first.status).toBe(200);
    expectNoStore(first);
    expect(first.body).toEqual({ draft: null });
    const again = await call(app.app, "delete");
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ draft: null });
    expect(app.clear).toHaveBeenNthCalledWith(1, 7);
    expect(app.clear).toHaveBeenNthCalledWith(2, 7);
    expect((await call(app.app, "get")).body).toEqual({ draft: null });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_discard", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("refuses a grant without the draft scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await call(app.app, "delete");
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.askDraftScope, code: "ask_draft_scope"});
    expect(app.clear).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_discard", outcome: "denied", detail: AGENT_ERROR.askDraftScope }));
  });

  it("answers 503 with the unavailable sentence when the store fails and records a failure", async () => {
    const app = makeApp({ clearError: new Error("Database unavailable") });
    const res = await call(app.app, "delete");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.askDraftUnavailable, code: "ask_draft_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.ask_draft_discard", outcome: "failure" }));
  });
});

describe("agent ask-draft auth refusals and limits (D-443 (2), D-1223)", () => {
  it("refuses a missing, revoked, expired or paused key as the existing routes do, before the store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get(PATH)).status).toBe(401);
    expect(missing.get).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await call(revoked.app, "get")).status).toBe(401);
    expect((await call(revoked.app, "put", INPUT)).status).toBe(401);
    expect(revoked.get).not.toHaveBeenCalled();
    expect(revoked.save).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await call(expired.app, "delete")).status).toBe(401);
    expect(expired.clear).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await call(paused.app, "get")).status).toBe(403);
    expect(paused.get).not.toHaveBeenCalled();
  });

  it("applies the per-grant hourly call cap", async () => {
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await call(capped.app, "get")).status).toBe(200);
    const over = await call(capped.app, "get");
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await call(h.app, "get")).status).toBe(200);
    const over = await call(h.app, "get");
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
