// AGENT-ACT-skippy (D-443 (2), D-1346): an agent acting for a seeker reads and advances the same
// Skippy assistant session the person's /skippy page uses — same session map, daily caps, state
// machine, consent/confirmation/purchase rules and audit events. Any live grant may read the
// state and send a non-sending turn; a sending turn (`confirm_send` with `send: true`) needs the
// grant's `send` scope, its auto-send opt-in and its per-ask/day/week limits (D-443, D-4003).
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentErrorCodeOf, agentSkippieStateResponseSchema, agentSkippieTurnResponseSchema } from "../shared/seekerAgents";
import { SKIPPIE_SEEKER_DAILY_CAP, SKIPPIE_SEEKER_TEXT_MAX, rulesAnalyzeFit, type SkippieSeekerDeps } from "./skippieSeeker";
import { createSkippieCardStore } from "./skippieMoneyCards";
import { registerSkippieSeekerRoutes, type SkippieSurface } from "./skippieSeekerRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const URL = "https://careers.acme.com/jobs/123";
const RESUME = "Asha Rao\nSenior Backend Engineer, Acme Corp\nBuilt Node.js and MySQL services\nSkills: Node.js, MySQL";
const JOB = "Senior Backend Engineer at Acme\nRequirements\n- Node.js experience building services\n- MySQL at scale\n- Kubernetes in production";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

function makeSkippyDeps(overrides: Partial<SkippieSeekerDeps> = {}): SkippieSeekerDeps {
  return {
    previewJob: vi.fn(async url => ({ canonicalUrl: url, status: "fresh", employerConfidence: "direct-domain", companyDomain: "acme.com", reason: "Company identified from the job link.", recoveryAction: "Continue to your resume." })),
    fetchJobText: vi.fn(async () => JOB),
    extractResumeText: vi.fn(async () => RESUME),
    analyzeFit: vi.fn(async input => rulesAnalyzeFit(input)),
    getQuote: vi.fn(async () => ({ level: 5, cost: 1, totalAvailable: 3, shortfall: 0 })),
    getOwnedResume: vi.fn(async (_u, id) => (id === 11 ? { id: 11, fileName: "a.pdf", fileKey: "k/11", mimeType: "application/pdf" } : undefined)),
    createAsk: vi.fn(async () => ({ requestId: 42, companyDomain: "acme.com", coverageStatus: "covered" as const, notifiedEmployees: 2 })),
    saveTailoredResume: vi.fn(async () => ({ id: 12, fileName: "t.docx" })),
    getBandedOffer: vi.fn(async () => ({ onSale: false })),
    createMoneyCard: vi.fn(() => { throw new Error("no money card in this test"); }),
    ...overrides,
  };
}

type PersonHarness = {
  app: express.Express;
  surface: SkippieSurface;
  recorded: Array<Record<string, unknown>>;
  afterCreate: ReturnType<typeof vi.fn>;
  deps: SkippieSeekerDeps;
};

function setupPerson(options: { enabled?: boolean; allowed?: number[] | "all"; deps?: SkippieSeekerDeps; purchase?: boolean; resumes?: (userId: number) => Promise<Array<{ id: number; fileName: string; mimeType?: string }>> } = {}): PersonHarness {
  const app = express();
  app.use(express.json());
  const recorded: PersonHarness["recorded"] = [];
  const afterCreate = vi.fn();
  const deps = options.deps ?? makeSkippyDeps();
  const cards = createSkippieCardStore({ now: () => NOW.getTime() });
  const surface = registerSkippieSeekerRoutes(app, {
    resolveIdentity: async () => ({ account: { id: 7, role: "user", email: "seeker@example.com", name: "Asha Rao" } }),
    recordActivity: input => { recorded.push(input as never); },
    enabled: () => options.enabled ?? true,
    allowed: userId => (options.allowed === "all" ? true : (options.allowed ?? [7]).includes(userId)),
    deps: () => deps,
    listOwnedResumes: options.resumes ?? (async userId => (userId === 7 ? [{ id: 11, fileName: "a.pdf", mimeType: "application/pdf" }] : [])),
    afterCreate,
    moneyCards: cards,
    purchaseEnabled: () => options.purchase ?? false,
    now: () => NOW.getTime(),
  });
  return { app, surface, recorded, afterCreate, deps };
}

type AgentEvent = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; createdAt?: Date };

type AgentHarness = {
  app: express.Express;
  events: AgentEvent[];
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  stateOf: ReturnType<typeof vi.fn>;
  turnOf: ReturnType<typeof vi.fn>;
  countDraftsSince: (grantId: number, since: Date) => Promise<number>;
  sumDraftCreditsSince: (grantId: number, since: Date) => Promise<number>;
};

function setupAgent(surface: SkippieSurface, options: {
  enabled?: boolean;
  autoSendEnabled?: boolean;
  skippieEnabled?: boolean;
  skippieAllowed?: (userId: number) => boolean;
  skippieDep?: false;
  grant?: GrantRow | undefined;
  paused?: boolean;
} = {}): AgentHarness {
  const events: AgentHarness["events"] = [];
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const stateOf = vi.fn((userId: number) => surface.stateOf(userId));
  const turnOf = vi.fn((req: express.Request, userId: number, body: unknown) => surface.turnOf(req, userId, body));
  // Mirrors createSeekerAgentStore's counters: successful accepted interests and successful
  // Skippy sends both count as one request and one credit against the grant's day/week limits.
  const countedSends = (grantId: number, since: Date) => events.filter(e =>
    e.grantId === grantId && e.outcome === "success" && e.createdAt !== undefined && e.createdAt >= since
    && (e.action === "agent.interest_accepted" || e.action === "agent.skippie_send_request")).length;
  const countDraftsSince = vi.fn(async (grantId: number, since: Date) => countedSends(grantId, since));
  const sumDraftCreditsSince = vi.fn(async (grantId: number, since: Date) => countedSends(grantId, since));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: AgentHarness["events"][number]) => { events.push({ ...input, createdAt: new Date(NOW.getTime()) }); },
    countDraftsSince,
    sumDraftCreditsSince,
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    autoSendEnabled: () => options.autoSendEnabled ?? true,
    allowedUser: userId => userId === 7 || userId === 8,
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
    ...(options.skippieDep === false ? {} : {
      skippie: {
        enabled: () => options.skippieEnabled ?? true,
        allowed: options.skippieAllowed ?? (userId => userId === 7),
        stateOf,
        turnOf,
      },
    }),
  });
  return { app, events, findGrantByKeyHash, stateOf, turnOf, countDraftsSince, sumDraftCreditsSince };
}

afterEach(() => {
  resetAgentCallWindowsForTest();
  vi.unstubAllEnvs();
});

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getState = (app: express.Express) => auth(request(app).get("/api/agent/v1/skippie"));
const turn = (app: express.Express, body: unknown) => auth(request(app).post("/api/agent/v1/skippie/turn")).send(body as object);
const personTurn = (app: express.Express, body: unknown) => request(app).post("/api/skippie/turn").send(body as object);

describe("GET /api/agent/v1/skippie (D-443 (2), AGENT-ACT-skippy)", () => {
  it("returns the grant owner's own Skippy state, resumes and daily cap with one audit event", async () => {
    const person = setupPerson();
    const h = setupAgent(person.surface);
    const res = await getState(h.app);
    expect(res.status).toBe(200);
    expect(agentSkippieStateResponseSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toMatchObject({
      session: { step: "job_link" },
      resumes: [{ id: 11, fileName: "a.pdf", mimeType: "application/pdf" }],
      dailyCap: SKIPPIE_SEEKER_DAILY_CAP,
    });
    expect(res.body.session.idempotencyKey).toBeUndefined();
    expect(res.body.session.resumeText).toBeUndefined();
    expect(res.body.session.jobText).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.skippie_state", outcome: "success", userId: 7, grantId: 1 })]);
  });

  it("shares one conversation with the person's own route in both directions", async () => {
    const person = setupPerson();
    const h = setupAgent(person.surface);
    expect((await personTurn(person.app, { kind: "text", text: URL })).status).toBe(200);
    const agentState = await getState(h.app);
    expect(agentState.body.session).toMatchObject({ step: "resume", targetRoleUrl: URL, companyDomain: "acme.com" });
    expect((await turn(h.app, { kind: "choose_resume", attachmentId: 11 })).status).toBe(200);
    const personState = await request(person.app).get("/api/skippie/state");
    expect(personState.body.session).toMatchObject({ step: "consent", attachmentName: "a.pdf", attachmentId: 11 });
    expect(personState.body.resumes).toEqual([{ id: 11, fileName: "a.pdf", mimeType: "application/pdf" }]);
  });

  it("never returns another account's resume, session or note", async () => {
    const person = setupPerson({ resumes: async userId => (userId === 7 ? [{ id: 11, fileName: "a.pdf", mimeType: "application/pdf" }] : [{ id: 88, fileName: "other.pdf", mimeType: "application/pdf" }]) });
    const other = setupAgent(person.surface, { grant: grantFor({ id: 2, userId: 8 }), skippieAllowed: userId => userId === 7 || userId === 8 });
    expect((await personTurn(person.app, { kind: "text", text: URL })).status).toBe(200);
    await personTurn(person.app, { kind: "choose_resume", attachmentId: 11 });
    await personTurn(person.app, { kind: "consent", allow: false });
    await personTurn(person.app, { kind: "submit_note", text: "PRIVATE-NOTE-7f3a" });
    const res = await getState(other.app);
    expect(res.status).toBe(200);
    expect(res.body.resumes).toEqual([{ id: 88, fileName: "other.pdf", mimeType: "application/pdf" }]);
    expect(JSON.stringify(res.body)).not.toContain("PRIVATE-NOTE-7f3a");
    expect(JSON.stringify(res.body)).not.toContain("a.pdf");
    expect(JSON.stringify(other.events)).not.toContain("PRIVATE-NOTE-7f3a");
  });

  it("answers 404 while Skippy is off, the account is not allowed, or the agent switch is off", async () => {
    const person = setupPerson();
    const off = setupAgent(person.surface, { skippieEnabled: false });
    const refused = await getState(off.app);
    expect(refused.status).toBe(404);
    expect(refused.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.stateOf).not.toHaveBeenCalled();
    expect(off.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_state", outcome: "denied", userId: 7 }));

    resetAgentCallWindowsForTest();
    const notAllowed = setupAgent(person.surface, { skippieAllowed: userId => userId !== 7 });
    const denied = await getState(notAllowed.app);
    expect(denied.status).toBe(404);
    expect(notAllowed.stateOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const switchedOff = setupAgent(person.surface, { enabled: false });
    expect((await getState(switchedOff.app)).status).toBe(404);
    expect(switchedOff.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(switchedOff.stateOf).not.toHaveBeenCalled();
    expect(switchedOff.events).toEqual([]);
  });

  it("answers 503 with a plain sentence when the Skippy dependency is not wired", async () => {
    const person = setupPerson();
    const h = setupAgent(person.surface, { skippieDep: false });
    const res = await getState(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.skippieUnavailable, code: "skippie_unavailable"});
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_state", outcome: "failure" }));
  });

  it("refuses missing, revoked, expired, paused and over-cap grants as sibling routes do", async () => {
    const person = setupPerson();
    const missing = setupAgent(person.surface, { grant: undefined });
    expect((await getState(missing.app)).status).toBe(401);
    expect(missing.stateOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = setupAgent(person.surface, { grant: grantFor({ revokedAt: NOW }) });
    expect((await getState(revoked.app)).status).toBe(401);
    expect(revoked.stateOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = setupAgent(person.surface, { grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await getState(expired.app)).status).toBe(401);
    expect(expired.stateOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = setupAgent(person.surface, { paused: true });
    expect((await getState(paused.app)).status).toBe(403);
    expect(paused.stateOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = setupAgent(person.surface);
    capped.findGrantByKeyHash.mockImplementation(async () => grantFor());
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getState(capped.app)).status).toBe(200);
    const over = await getState(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const person = setupPerson();
    const h = setupAgent(person.surface);
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await getState(h.app)).status).toBe(200);
    const over = await getState(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("POST /api/agent/v1/skippie/turn (D-443 (2), AGENT-ACT-skippy)", () => {
  it("accepts every SkippieTurn kind and validates the response strictly", async () => {
    const bodies: unknown[] = [
      { kind: "text", text: "hi" },
      { kind: "choose_resume", attachmentId: 11 },
      { kind: "consent", allow: true },
      { kind: "submit_note", text: "My note" },
      { kind: "confirm_suggested_note" },
      { kind: "tailor_start" },
      { kind: "tailor_skip" },
      { kind: "tailor_skill", skill: "Node.js", knows: true },
      { kind: "tailor_build" },
      { kind: "tailor_approve", approve: true },
      { kind: "confirm_send", send: false },
      { kind: "buy_referrals" },
      { kind: "confirm_referrals", outcome: "cancelled" },
      { kind: "restart" },
    ];
    for (const body of bodies) {
      resetAgentCallWindowsForTest();
      const person = setupPerson();
      const h = setupAgent(person.surface);
      const res = await turn(h.app, body);
      expect(res.status).toBe(200);
      expect(agentSkippieTurnResponseSchema.parse(res.body)).toEqual(res.body);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(h.events).toEqual([expect.objectContaining({ action: "agent.skippie_turn", outcome: "success", detail: (body as { kind: string }).kind, userId: 7, grantId: 1 })]);
    }
  });

  it("runs the full ask flow through the same state machine, caps and activity as the person's route", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true }) });
    expect((await turn(h.app, { kind: "text", text: URL })).status).toBe(200);
    expect((await turn(h.app, { kind: "choose_resume", attachmentId: 11 })).status).toBe(200);
    expect((await turn(h.app, { kind: "consent", allow: true })).status).toBe(200);
    const note = await turn(h.app, { kind: "submit_note", text: "Hi - I built Node.js and MySQL services. Would you be open to referring me?" });
    expect(note.status).toBe(200);
    expect(note.body.session.step).toBe("quote");
    expect(note.body.session.quote).toMatchObject({ cost: 1, totalAvailable: 3, shortfall: 0 });
    const sent = await turn(h.app, { kind: "confirm_send", send: true });
    expect(sent.status).toBe(200);
    expect(sent.body.session).toMatchObject({ step: "done", createdRequestId: 42, companyDomain: "acme.com" });
    expect(deps.createAsk).toHaveBeenCalledOnce();
    const input = (deps.createAsk as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(input.personalPitch).toBe("Hi - I built Node.js and MySQL services. Would you be open to referring me?");
    expect(person.afterCreate).toHaveBeenCalledOnce();
    const actions = person.recorded.map(row => row.action);
    expect(actions).toEqual(expect.arrayContaining(["skippie_seeker.turn", "skippie_seeker.ask_created", "company_referral.created"]));
    const created = person.recorded.find(row => row.action === "skippie_seeker.ask_created");
    expect(created).toMatchObject({ actorUserId: 7, resourceId: 42, metadata: { via: "skippy" } });
    expect(h.events.filter(row => row.action === "agent.skippie_turn").every(row => row.detail === "text" || row.detail === "choose_resume" || row.detail === "consent" || row.detail === "submit_note")).toBe(true);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_send_request", outcome: "success", detail: "request 42", userId: 7, grantId: 1 }));
    expect(h.events.filter(row => row.action === "agent.skippie_send_request")).toHaveLength(1);
    expect(JSON.stringify(h.events)).not.toContain("Would you be open");
    expect(JSON.stringify(h.events)).not.toContain("acme.com");
    expect(await h.countDraftsSince(1, new Date(NOW.getTime() - HOUR))).toBe(1);
    expect(await h.sumDraftCreditsSince(1, new Date(NOW.getTime() - HOUR))).toBe(1);
    expect(await h.sumDraftCreditsSince(1, new Date(NOW.getTime() - 7 * HOUR))).toBe(1);
    // A second confirm after the send cannot send or count a second time.
    expect((await turn(h.app, { kind: "confirm_send", send: true })).status).toBe(200);
    expect(deps.createAsk).toHaveBeenCalledOnce();
    expect(h.events.filter(row => row.action === "agent.skippie_send_request")).toHaveLength(1);
  });

  it("cannot skip the consent or confirmation steps the state machine requires", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true }) });
    await turn(h.app, { kind: "text", text: URL });
    await turn(h.app, { kind: "choose_resume", attachmentId: 11 });
    const skipConsent = await turn(h.app, { kind: "confirm_send", send: true });
    expect(skipConsent.status).toBe(200);
    expect(skipConsent.body.session.step).toBe("consent");
    expect(deps.createAsk).not.toHaveBeenCalled();
    await turn(h.app, { kind: "consent", allow: true });
    await turn(h.app, { kind: "submit_note", text: "My own note for this role." });
    const notYet = await turn(h.app, { kind: "confirm_send", send: false });
    expect(notYet.status).toBe(200);
    expect(notYet.body.session.step).toBe("fit");
    expect(deps.createAsk).not.toHaveBeenCalled();
  });

  it("answers 400 for an unknown kind or malformed body without touching the state machine", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface);
    for (const body of [
      {},
      { kind: "nonsense" },
      { kind: "choose_resume" },
      { kind: "choose_resume", attachmentId: 0 },
      { kind: "choose_resume", attachmentId: "11" },
      { kind: "text", text: 5 },
      { kind: "text", text: "x".repeat(SKIPPIE_SEEKER_TEXT_MAX + 1) },
      { kind: "consent", allow: "yes" },
      { kind: "tailor_skill", skill: "Node.js" },
      { kind: "confirm_referrals", outcome: "done" },
      { kind: "restart", extra: true },
    ]) {
      const res = await turn(h.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.skippieTurnInvalid, code: "skippie_turn_invalid"});
    }
    expect(deps.previewJob).not.toHaveBeenCalled();
    expect(h.events.some(row => row.action === "agent.skippie_turn" && row.outcome === "denied")).toBe(true);
  });

  it("answers 429 with the person's own sentence when the daily cap is reached", async () => {
    const person = setupPerson();
    const h = setupAgent(person.surface);
    let nextId = 200;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < SKIPPIE_SEEKER_DAILY_CAP; i += 1) expect((await turn(h.app, { kind: "restart" })).status).toBe(200);
    const over = await turn(h.app, { kind: "restart" });
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.skippieCapped, code: "skippie_capped"});
    expect(over.body.error).toBe(`You've reached today's Skippy limit (${SKIPPIE_SEEKER_DAILY_CAP} messages). It resets tomorrow.`);
    expect(person.recorded).toContainEqual(expect.objectContaining({ action: "skippie_seeker.capped", outcome: "denied", actorUserId: 7, metadata: { kind: "restart" } }));
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_turn", outcome: "denied", detail: "restart daily cap" }));
  });

  it("answers 404 while Skippy is off or the account is not allowed, before any Skippy work", async () => {
    const person = setupPerson();
    const off = setupAgent(person.surface, { skippieEnabled: false });
    const refused = await turn(off.app, { kind: "restart" });
    expect(refused.status).toBe(404);
    expect(refused.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.turnOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const notAllowed = setupAgent(person.surface, { skippieAllowed: userId => userId !== 7 });
    expect((await turn(notAllowed.app, { kind: "restart" })).status).toBe(404);
    expect(notAllowed.turnOf).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const switchedOff = setupAgent(person.surface, { enabled: false });
    expect((await turn(switchedOff.app, { kind: "restart" })).status).toBe(404);
    expect(switchedOff.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(switchedOff.turnOf).not.toHaveBeenCalled();
    expect(switchedOff.events).toEqual([]);
  });

  it("keeps money-card approval behind SKIPPIE_PURCHASE_ENABLED and opens no checkout from a turn", async () => {
    const deps = makeSkippyDeps({
      getQuote: vi.fn(async () => ({ level: 5, cost: 1, totalAvailable: 0, shortfall: 1 })),
      getBandedOffer: vi.fn(async () => ({ onSale: true })),
    });
    const person = setupPerson({ deps, purchase: false });
    const h = setupAgent(person.surface);
    await turn(h.app, { kind: "text", text: URL });
    await turn(h.app, { kind: "choose_resume", attachmentId: 11 });
    await turn(h.app, { kind: "consent", allow: false });
    await turn(h.app, { kind: "submit_note", text: "My own note for this role." });
    const buy = await turn(h.app, { kind: "buy_referrals" });
    expect(buy.status).toBe(200);
    const cardId = buy.body.session.moneyCard?.id;
    expect(typeof cardId).toBe("string");
    // No agent route approves a card, and the person's approve route answers 404 while the purchase switch is off.
    expect((await auth(request(h.app).post(`/api/agent/v1/skippie/cards/${cardId}/approve`)).send({})).status).toBe(404);
    expect((await request(person.app).post(`/api/skippie/cards/${cardId}/approve`).send({})).status).toBe(404);
  });
});

describe("POST /api/agent/v1/skippie/turn sending scope and limits (D-443, D-4003, AGENT-ACT-skippy-send-scope)", () => {
  async function reachQuote(h: AgentHarness): Promise<void> {
    expect((await turn(h.app, { kind: "text", text: URL })).status).toBe(200);
    expect((await turn(h.app, { kind: "choose_resume", attachmentId: 11 })).status).toBe(200);
    expect((await turn(h.app, { kind: "consent", allow: true })).status).toBe(200);
    expect((await turn(h.app, { kind: "submit_note", text: "My own note for this role." })).status).toBe(200);
  }

  it("refuses a sending turn without the send scope, sends nothing, and leaves the person's route unchanged", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: false }) });
    await reachQuote(h);
    const callsBefore = h.turnOf.mock.calls.length;
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: AGENT_ERROR.skippieSendScope, code: "skippie_send_scope" });
    expect(h.turnOf.mock.calls.length).toBe(callsBefore);
    expect(deps.createAsk).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_turn", outcome: "denied", detail: "confirm_send scope", userId: 7, grantId: 1 }));
    expect(h.events.some(row => row.action === "agent.skippie_send_request")).toBe(false);
    // The person's own signed-in route is not scoped by any grant and still sends.
    const personSent = await personTurn(person.app, { kind: "confirm_send", send: true });
    expect(personSent.status).toBe(200);
    expect(personSent.body.session.createdRequestId).toBe(42);
    expect(deps.createAsk).toHaveBeenCalledOnce();
  });

  it("refuses a sending turn without the grant's auto-send opt-in", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: false }) });
    await reachQuote(h);
    const callsBefore = h.turnOf.mock.calls.length;
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: AGENT_ERROR.skippieAutoSend, code: "auto_send_required" });
    expect(agentErrorCodeOf(refused.body.error)).toBe(refused.body.code);
    expect(h.turnOf.mock.calls.length).toBe(callsBefore);
    expect(deps.createAsk).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.skippie_turn", outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("refuses a sending turn when the auto-send switch is off", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true }), autoSendEnabled: false });
    await reachQuote(h);
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: AGENT_ERROR.skippieAutoSend, code: "auto_send_required" });
    expect(agentErrorCodeOf(refused.body.error)).toBe(refused.body.code);
    expect(deps.createAsk).not.toHaveBeenCalled();
  });

  it("refuses a sending turn over the grant's per-ask credit limit", async () => {
    const deps = makeSkippyDeps({ getQuote: vi.fn(async () => ({ level: 5, cost: 5, totalAvailable: 3, shortfall: 0 })) });
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true, maxCreditsPerAsk: 2 }) });
    await reachQuote(h);
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual({ error: AGENT_ERROR.creditLimit, code: "credit_limit", cost: 5, limit: 2 });
    expect(deps.createAsk).not.toHaveBeenCalled();
    expect(h.events.some(row => row.action === "agent.skippie_send_request")).toBe(false);
  });

  it("refuses a sending turn over maxAsksPerDay", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true, maxAsksPerDay: 1 }) });
    h.events.push({ action: "agent.interest_accepted", outcome: "success", userId: 7, grantId: 1, createdAt: new Date(NOW.getTime() - HOUR) });
    await reachQuote(h);
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ error: AGENT_ERROR.askLimit, code: "agent_request_limit", limit: 1 });
    expect(deps.createAsk).not.toHaveBeenCalled();
  });

  it("refuses a sending turn over maxCreditsPerDay", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true, maxCreditsPerDay: 1, maxCreditsPerWeek: 50, maxAsksPerDay: 5 }) });
    h.events.push({ action: "agent.skippie_send_request", outcome: "success", detail: "request 9", userId: 7, grantId: 1, createdAt: new Date(NOW.getTime() - HOUR) });
    await reachQuote(h);
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ error: AGENT_ERROR.creditLimit, code: "credit_limit" });
    expect(deps.createAsk).not.toHaveBeenCalled();
  });

  it("refuses a sending turn over maxCreditsPerWeek", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: true, autoSend: true, maxCreditsPerDay: 20, maxCreditsPerWeek: 2, maxAsksPerDay: 5 }) });
    h.events.push(
      { action: "agent.skippie_send_request", outcome: "success", detail: "request 8", userId: 7, grantId: 1, createdAt: new Date(NOW.getTime() - 2 * HOUR) },
      { action: "agent.interest_accepted", outcome: "success", userId: 7, grantId: 1, createdAt: new Date(NOW.getTime() - 2 * HOUR) },
    );
    await reachQuote(h);
    const refused = await turn(h.app, { kind: "confirm_send", send: true });
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ error: AGENT_ERROR.creditLimit, code: "credit_limit" });
    expect(deps.createAsk).not.toHaveBeenCalled();
  });

  it("keeps the state read and non-sending turns open to any live grant", async () => {
    const deps = makeSkippyDeps();
    const person = setupPerson({ deps });
    const h = setupAgent(person.surface, { grant: grantFor({ canSend: false, autoSend: false }) });
    expect((await getState(h.app)).status).toBe(200);
    expect((await turn(h.app, { kind: "restart" })).status).toBe(200);
    await reachQuote(h);
    const back = await turn(h.app, { kind: "confirm_send", send: false });
    expect(back.status).toBe(200);
    expect(back.body.session.step).toBe("fit");
    expect(deps.createAsk).not.toHaveBeenCalled();
  });
});

describe("Skippy agent dependency wiring (D-443 (2), AGENT-ACT-skippy)", () => {
  it("follows SKIPPIE_SEEKER_ENABLED and the Skippy allow-list", () => {
    const { skippie } = createSeekerAgentSourceDeps();
    expect(skippie).toBeDefined();
    vi.stubEnv("SKIPPIE_SEEKER_ENABLED", "true");
    vi.stubEnv("SKIPPIE_SEEKER_USER_IDS", "7");
    expect(skippie?.enabled()).toBe(true);
    expect(skippie?.allowed(7)).toBe(true);
    expect(skippie?.allowed(8)).toBe(false);
    vi.stubEnv("SKIPPIE_SEEKER_USER_IDS", "all");
    expect(skippie?.allowed(8)).toBe(true);
    vi.stubEnv("SKIPPIE_SEEKER_ENABLED", "false");
    expect(skippie?.enabled()).toBe(false);
  });

  it("delegates state and turns to the surface registered by the person's routes", async () => {
    const person = setupPerson();
    expect(person.surface).toBeDefined();
    const { skippie } = createSeekerAgentSourceDeps();
    const state = await skippie!.stateOf(7);
    expect(state.session.step).toBe("job_link");
    expect(state.resumes).toEqual([{ id: 11, fileName: "a.pdf", mimeType: "application/pdf" }]);
    const out = await skippie!.turnOf({ headers: {} } as never, 7, { kind: "text", text: URL });
    expect(out.status).toBe("ok");
    if (out.status === "ok") expect(out.session.step).toBe("resume");
  });
});
