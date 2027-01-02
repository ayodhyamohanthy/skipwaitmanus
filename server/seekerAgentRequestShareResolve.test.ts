// AGENT-ACT-request-share-resolve (D-443 (2), D-17000000): an agent acting for a verified
// referrer resolves a shared waiting request link through the grant surface — the same
// request-share store `resolve` the person's POST /api/request-shares/:token/resolve route
// calls, read-only, with a verified work email and any live grant. The token travels only in
// the strict body; it never enters an audit event, error text or response.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentRequestShareResolveBodySchema,
} from "../shared/seekerAgents";
import { requestShareResolveResponseSchema } from "../shared/requestSharing";
import type { RequestShareResolveOutcome } from "./requestShareStore";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { registerRequestShareRoutes } from "./requestShareRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const TOKEN = "A".repeat(43);
const NEXT_HREF = "/queue?request=31";
const UNAVAILABLE = AGENT_ERROR.shareResolveUnavailable;

type ResolveResponse = RequestShareResolveOutcome["response"];
type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "share-resolve-assistant", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function registerAgent(app: express.Express, options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  sharingEnabled?: boolean;
  noDep?: boolean;
  noResolve?: boolean;
  noAccess?: boolean;
  unverified?: boolean;
  accessError?: unknown;
  resolveError?: unknown;
  response?: ResolveResponse;
  distinctGrants?: boolean;
} = {}) {
  const events: EventRow[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? undefined : { workEmailDomain: "acme.com", reverifyRequired: false };
  });
  const resolve = vi.fn(async (_input: { userId: number; token: string }): Promise<RequestShareResolveOutcome> => {
    if (options.resolveError) throw options.resolveError;
    return { shareId: 5, response: options.response ?? { state: "review", nextHref: NEXT_HREF } };
  });
  let seq = 0;
  const findGrantByKeyHash = vi.fn(async () => {
    if ("grant" in options) return options.grant;
    if (options.distinctGrants) { seq += 1; return grantFor({ id: seq }); }
    return grantFor();
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: EventRow) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const unused = vi.fn(async () => undefined);
  const shareLinks = {
    enabled: () => options.sharingEnabled ?? true,
    preview: unused,
    metadata: unused,
    create: unused,
    revoke: unused,
    ...(options.noResolve ? {} : { resolve }),
    ...(options.noAccess ? {} : { access }),
  };
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && (userId === 7 || userId === options.grant?.userId),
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
    ...(options.noDep ? {} : { shareLinks: shareLinks as unknown as SeekerAgentRouteDeps["shareLinks"] }),
  });
  return { app, events, access, resolve, findGrantByKeyHash };
}

function makeApp(options: Parameters<typeof registerAgent>[1] = {}) {
  const app = express();
  app.use(express.json());
  return registerAgent(app, options);
}

afterEach(() => resetAgentCallWindowsForTest());

const postResolve = (app: express.Express, body: unknown = { token: TOKEN }, key = KEY) =>
  request(app).post("/api/agent/v1/request-shares/resolve").set("Authorization", `Bearer ${key}`).send(body as object);

describe("shared agent request-share resolve contract (D-443 (2), D-17000000)", () => {
  it("validates the strict { token } body against the person's token format and exposes the three sentences", () => {
    expect(agentRequestShareResolveBodySchema.parse({ token: TOKEN })).toEqual({ token: TOKEN });
    for (const bad of [
      {},
      { token: "" },
      { token: "A".repeat(42) },
      { token: "A".repeat(44) },
      { token: `${"a".repeat(42)}!` },
      { token: `${"a".repeat(42)}B` },
      { token: TOKEN, extra: true },
      { token: TOKEN, userId: 9 },
    ]) {
      expect(agentRequestShareResolveBodySchema.safeParse(bad).success).toBe(false);
    }
    expect(AGENT_ERROR.shareResolveInvalid).toBe("A share link token is required");
    expect(AGENT_ERROR.shareResolveUnverified).toBe("Verify your work email to check this shared request");
    expect(AGENT_ERROR.shareResolveUnavailable).toBe("Checking this shared request is unavailable right now. Try again in a moment.");
  });
});

describe("agent request-share resolve switches and unavailable dep (D-443 (2), D-17000000)", () => {
  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await postResolve(off.app);
    expect(res.status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.resolve).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
  });

  it("answers 404 while REQUEST_SHARING_ENABLED is off before identity or store work", async () => {
    const off = makeApp({ sharingEnabled: false });
    const res = await postResolve(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.resolve).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
  });

  it("answers 503 with the typed sentence when the dep or its resolve is not wired and records a failure", async () => {
    for (const options of [{ noDep: true }, { noResolve: true }, { noAccess: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await postResolve(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "share_resolve_unavailable"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 503 when the access check or the store throws, never forwarding the failure text or the token", async () => {
    const accessFail = makeApp({ accessError: new Error("Database unavailable for token") });
    const accessRes = await postResolve(accessFail.app);
    expect(accessRes.status).toBe(503);
    expect(accessRes.body).toEqual({ error: UNAVAILABLE, code: "share_resolve_unavailable"});
    expect(accessFail.resolve).not.toHaveBeenCalled();
    expect(JSON.stringify(accessRes.body)).not.toMatch(/database|token/i);

    const storeFail = makeApp({ resolveError: new Error("Database unavailable") });
    const storeRes = await postResolve(storeFail.app);
    expect(storeRes.status).toBe(503);
    expect(storeRes.body).toEqual({ error: UNAVAILABLE, code: "share_resolve_unavailable"});
    expect(storeRes.headers["cache-control"]).toBe("private, no-store");
    expect(storeFail.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "failure", userId: 7, grantId: 1 }));
    expect(JSON.stringify(storeFail.events)).not.toContain("Database unavailable");
    expect(JSON.stringify(storeFail.events)).not.toContain(TOKEN);
  });
});

describe("agent request-share resolve auth refusals (D-443 (2), D-17000000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant, a paused user and a disallowed account as sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await postResolve(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await postResolve(bad.app, { token: TOKEN }, "nope")).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await postResolve(revoked.app)).status).toBe(401);
    expect(revoked.access).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await postResolve(expired.app)).status).toBe(401);
    expect(expired.access).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    expect((await postResolve(paused.app)).status).toBe(403);
    expect(paused.access).not.toHaveBeenCalled();

    const disallowed = makeApp({ allowed: false });
    expect((await postResolve(disallowed.app)).status).toBe(404);
    expect(disallowed.access).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) expect((await postResolve(app.app)).status).toBe(200);
    const over = await postResolve(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 429 with the plain rate sentence once the route's 30-a-minute limit is spent", async () => {
    const app = makeApp({ distinctGrants: true });
    for (let call = 0; call < 30; call += 1) expect((await postResolve(app.app)).status).toBe(200);
    const over = await postResolve(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("POST /api/agent/v1/request-shares/resolve (D-443 (2), D-17000000)", () => {
  it("works with any live grant, including one without the send scope, and always resolves for the grant owner only", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postResolve(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: "review", nextHref: NEXT_HREF });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).toHaveBeenCalledWith(7);
    expect(app.resolve).toHaveBeenCalledTimes(1);
    expect(app.resolve).toHaveBeenCalledWith({ userId: 7, token: TOKEN });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "success", userId: 7, grantId: 1 }));
  });

  it("rejects a caller-supplied user id or unknown field in the body and never calls the store", async () => {
    for (const body of [{ token: TOKEN, userId: 999 }, { token: TOKEN, extra: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postResolve(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.shareResolveInvalid, code: "share_resolve_invalid"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.resolve).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("answers 400 shareResolveInvalid for a missing, blank, wrong-length or unknown-field body and never calls the store", async () => {
    for (const body of [{}, { token: "" }, { token: "A".repeat(42) }, { token: "A".repeat(44) }, { token: `${"a".repeat(42)}!` }, { token: TOKEN, extra: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await postResolve(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.shareResolveInvalid, code: "share_resolve_invalid"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.resolve).not.toHaveBeenCalled();
    }
  });

  it("refuses an unverified work email with the typed 403 before calling the store", async () => {
    const app = makeApp({ unverified: true });
    const res = await postResolve(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.shareResolveUnverified, code: "share_resolve_unverified"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(app.access).toHaveBeenCalledWith(7);
    expect(app.resolve).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "denied", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain(TOKEN);
  });

  it("answers each of the five strict resolve states without echoing the token", async () => {
    const cases: ResolveResponse[] = [
      { state: "review", nextHref: NEXT_HREF },
      { state: "waiting" },
      { state: "awaiting_reconfirm" },
      { state: "held" },
      { state: "not_available" },
    ];
    for (const response of cases) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ response });
      const res = await postResolve(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(requestShareResolveResponseSchema.parse(res.body)).toEqual(response);
      expect(res.body).toEqual(response);
      expect(JSON.stringify(res.body)).not.toContain(TOKEN);
      expect(JSON.stringify(app.events)).not.toContain(TOKEN);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "success", userId: 7, grantId: 1 }));
    }
  });

  it("leaves the person's session-only POST /api/request-shares/:token/resolve unchanged beside the agent route", async () => {
    const agent = makeApp();
    const personResolve = vi.fn(async () => ({ shareId: 5, response: { state: "review", nextHref: NEXT_HREF } }));
    registerRequestShareRoutes(agent.app, {
      resolveIdentity: async () => undefined,
      store: async () => ({ resolve: personResolve }) as never,
      enabled: () => true,
      now: () => NOW.getTime(),
    });
    const person = await request(agent.app).post(`/api/request-shares/${TOKEN}/resolve`).set("Sec-Fetch-Site", "same-origin").send({});
    expect(person.status).toBe(401);
    expect(person.body).toEqual({ error: "sign_in_required" });
    expect(personResolve).not.toHaveBeenCalled();

    const agentRes = await postResolve(agent.app);
    expect(agentRes.status).toBe(200);
    expect(agentRes.body).toEqual({ state: "review", nextHref: NEXT_HREF });
    expect(agent.resolve).toHaveBeenCalledWith({ userId: 7, token: TOKEN });
  });

  it("audits the outcome only and never records the token, a hash, share id, request id, company, seeker id or state", async () => {
    const app = makeApp();
    const res = await postResolve(app.app);
    expect(res.status).toBe(200);
    const audit = JSON.stringify(app.events);
    expect(audit).not.toContain(TOKEN);
    expect(audit).not.toMatch(/5|queue\?request=31|review|acme|wipro/i);
    expect(app.events).toHaveLength(1);
    expect(app.events[0]).toEqual(expect.objectContaining({ action: "agent.request_share_resolved", outcome: "success", userId: 7, grantId: 1 }));
    expect(app.events[0]).not.toHaveProperty("detail");
  });
});
