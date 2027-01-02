// AGENT-ACT-opportunity-wall-manage (D-443 (2), D-49500): an agent acting for a signed-in
// verified work-email poster reads that person's own Opportunity Wall openings and last rules,
// shares a role, edits a post's rules, renews or closes one of the person's own posts through the
// same fields, rules check, owner-only 404 and verified work-email check the person's
// `/api/opportunities*` routes use. Reads are open to any live grant; every write needs the
// `send` scope; a verified work email is required for writes; another person's opening is a 404
// and is never changed; no audit event carries a role title, link, location, pay or company.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { myOpportunitiesResponseSchema } from "../shared/companyOpportunities";
import type { OpportunityAskRules } from "../shared/opportunityAskRules";
import type { UpdatePosterAskRulesResult } from "./opportunityAskRulesStore";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEY = "swa_" + "d".repeat(64);
const USER_ID = 7;
const OTHER_USER = 8;
const MINE = "/api/agent/v1/opportunities/mine";
const LAST_RULES = "/api/agent/v1/opportunities/last-rules";
const POST = "/api/agent/v1/opportunities";
const rulesUrl = (id: number) => `${POST}/${id}/rules`;
const renewUrl = (id: number) => `${POST}/${id}/renew`;
const closeUrl = (id: number) => `${POST}/${id}/close`;
const RULES_VERSION = "0123456789abcdef";
const RULES: OpportunityAskRules = [
  { kind: "check", text: "Share your updated resume with me" },
  { kind: "ask", text: "Tell me why this role fits you" },
];
const SCOPE = AGENT_ERROR.opportunityWallScope;
const VERIFIED_ONLY = AGENT_ERROR.opportunityWallVerifiedOnly;
const INVALID = AGENT_ERROR.opportunityWallInvalid;
const NOT_FOUND = AGENT_ERROR.opportunityWallNotFound;
const UNAVAILABLE = AGENT_ERROR.opportunityWallUnavailable;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: USER_ID, name: "openings-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Post = {
  id: number;
  ownerId: number;
  companyDomain: string;
  kind: "hiring_now" | "walk_in";
  roleTitle: string;
  compensation: string | null;
  isActive: boolean;
  expiresAt: Date;
  rules?: OpportunityAskRules;
  rulesVersion?: string;
};

const ownerView = (post: Post) => ({
  id: post.id,
  companyDomain: post.companyDomain,
  kind: post.kind,
  roleTitle: post.roleTitle,
  targetRoleUrl: post.kind === "hiring_now" ? "https://acme.example/jobs/1" : null,
  location: post.kind === "walk_in" ? "Pune" : null,
  compensation: post.compensation,
  walkInAt: null,
  walkInEndsAt: null,
  postedAt: NOW.toISOString(),
  expiresAt: post.expiresAt.toISOString(),
  poster: { kind: "anonymous" as const },
  isActive: post.isActive,
  expired: post.expiresAt.getTime() <= NOW.getTime(),
  renewable: !post.isActive || post.expiresAt.getTime() <= NOW.getTime(),
  ...(post.rules ? { rules: post.rules, rulesVersion: post.rulesVersion } : {}),
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  posts: Post[];
  verified: ReturnType<typeof vi.fn>;
  listMine: ReturnType<typeof vi.fn>;
  lastRules: ReturnType<typeof vi.fn>;
  publish: ReturnType<typeof vi.fn>;
  saveRules: ReturnType<typeof vi.fn>;
  updateRules: ReturnType<typeof vi.fn>;
  renew: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  verified?: boolean;
  lastRulesResult?: { rules: OpportunityAskRules; rulesVersion: string } | null;
  publishError?: unknown;
  saveRulesError?: unknown;
  updateRulesUnavailable?: boolean;
  updateRulesError?: unknown;
  renewError?: unknown;
  closeError?: unknown;
  posts?: Post[];
} = {}): Harness {
  const events: Harness["events"] = [];
  const posts: Post[] = options.posts ?? [];
  const verified = vi.fn(async (_userId: number) => (options.verified === false ? undefined : { workEmailDomain: "acme.example" }));
  const listMine = vi.fn(async (userId: number) => posts.filter(post => post.ownerId === userId).map(ownerView));
  const lastRules = vi.fn(async (_userId: number) => ("lastRulesResult" in options ? (options.lastRulesResult ?? null) : null));
  const publish = vi.fn(async (userId: number, input: {
    kind: "hiring_now" | "walk_in"; roleTitle: string; targetRoleUrl?: string; location?: string; compensation?: string;
    walkInAt?: Date; walkInEndsAt?: Date; showPosterFirstName?: boolean;
  }) => {
    if (options.publishError) throw options.publishError;
    const id = posts.reduce((max, post) => Math.max(max, post.id), 0) + 1;
    const compensation = input.compensation?.trim() ? input.compensation.trim().slice(0, 80) : null;
    const post: Post = { id, ownerId: userId, companyDomain: "acme.example", kind: input.kind, roleTitle: input.roleTitle, compensation, isActive: true, expiresAt: new Date(NOW.getTime() + 30 * DAY) };
    posts.push(post);
    return { id, companyDomain: post.companyDomain, kind: post.kind, roleTitle: post.roleTitle, compensation };
  });
  const saveRules = vi.fn(async (opportunityId: number, rules: OpportunityAskRules) => {
    if (options.saveRulesError) throw options.saveRulesError;
    const post = posts.find(row => row.id === opportunityId);
    if (post) { post.rules = rules; post.rulesVersion = RULES_VERSION; }
    return RULES_VERSION;
  });
  const updateRules = vi.fn(async (userId: number, opportunityId: number, input: unknown): Promise<UpdatePosterAskRulesResult> => {
    if (options.updateRulesError) throw options.updateRulesError;
    if (options.updateRulesUnavailable) return { status: "unavailable" };
    const post = posts.find(row => row.id === opportunityId && row.ownerId === userId);
    if (!post) return { status: "not_found" };
    const rules = input as OpportunityAskRules;
    if (rules.length === 0) { delete post.rules; delete post.rulesVersion; return { status: "updated", rules, rulesVersion: null }; }
    post.rules = rules; post.rulesVersion = RULES_VERSION;
    return { status: "updated", rules, rulesVersion: RULES_VERSION };
  });
  const renew = vi.fn(async (userId: number, opportunityId: number, nowMs: number) => {
    if (options.renewError) throw options.renewError;
    const post = posts.find(row => row.id === opportunityId && row.ownerId === userId);
    if (!post) return undefined;
    post.isActive = true;
    post.expiresAt = new Date(nowMs + 30 * DAY);
    return { id: post.id, renewed: true as const, expiresAt: post.expiresAt };
  });
  const close = vi.fn(async (userId: number, opportunityId: number) => {
    if (options.closeError) throw options.closeError;
    const post = posts.find(row => row.id === opportunityId && row.ownerId === userId);
    if (!post) return undefined;
    post.isActive = false;
    return { id: post.id, closed: true as const };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ canSend: true })));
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
    allowedUser: user => user === USER_ID || user === OTHER_USER,
    resolveIdentity: async () => ({ account: { id: USER_ID } }),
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
      opportunityWall: {
        verified: verified as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["verified"],
        listMine: listMine as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["listMine"],
        lastRules: lastRules as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["lastRules"],
        publish: publish as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["publish"],
        saveRules: saveRules as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["saveRules"],
        updateRules: updateRules as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["updateRules"],
        renew: renew as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["renew"],
        close: close as unknown as NonNullable<SeekerAgentRouteDeps["opportunityWall"]>["close"],
      },
    }),
  });
  return { app, events, posts, verified, listMine, lastRules, publish, saveRules, updateRules, renew, close, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const mineRequest = (app: express.Express) => auth(request(app).get(MINE));
const lastRulesRequest = (app: express.Express) => auth(request(app).get(LAST_RULES));
const postRequest = (app: express.Express, body: unknown) => auth(request(app).post(POST)).send(body as object);
const rulesRequest = (app: express.Express, id: number, body: unknown) => auth(request(app).put(rulesUrl(id))).send(body as object);
const renewRequest = (app: express.Express, id: number) => auth(request(app).post(renewUrl(id)));
const closeRequest = (app: express.Express, id: number) => auth(request(app).post(closeUrl(id)));

describe("Opportunity Wall agent routes (D-443 (2), D-49500)", () => {
  it("answers 404 when the agent switch is off and 401 without a valid grant", async () => {
    const off = makeApp({ enabled: false });
    expect((await mineRequest(off.app)).status).toBe(404);
    expect((await postRequest(off.app, { kind: "hiring_now", roleTitle: "Engineer" })).status).toBe(404);

    const revoked = makeApp({ grant: grantFor({ canSend: true, revokedAt: NOW }) });
    const denied = await mineRequest(revoked.app);
    expect(denied.status).toBe(401);
    expect(denied.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.listMine).not.toHaveBeenCalled();
  });

  it("answers 503 on every route when the opportunity-wall dep is missing", async () => {
    const { app } = makeApp({ noDep: true });
    expect((await mineRequest(app)).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
    expect((await lastRulesRequest(app)).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
    expect((await postRequest(app, { kind: "hiring_now", roleTitle: "Engineer" })).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
    expect((await rulesRequest(app, 1, { rules: RULES })).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
    expect((await renewRequest(app, 1)).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
    expect((await closeRequest(app, 1)).body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
  });

  it("reads the grant owner's own openings and last rules with any live grant and no send scope", async () => {
    const raised = makeApp({
      grant: grantFor({ canSend: false }),
      posts: [
        { id: 4, ownerId: USER_ID, companyDomain: "acme.example", kind: "hiring_now", roleTitle: "Platform Engineer", compensation: "$120k", isActive: true, expiresAt: new Date(NOW.getTime() + 5 * DAY), rules: RULES, rulesVersion: RULES_VERSION },
        { id: 9, ownerId: OTHER_USER, companyDomain: "other.example", kind: "walk_in", roleTitle: "Other role", compensation: null, isActive: true, expiresAt: new Date(NOW.getTime() + 5 * DAY) },
      ],
      lastRulesResult: { rules: RULES, rulesVersion: RULES_VERSION },
    });
    const mine = await mineRequest(raised.app);
    expect(mine.status).toBe(200);
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    const view = myOpportunitiesResponseSchema.parse(mine.body);
    expect(view.opportunities.map(post => post.id)).toEqual([4]);
    expect(view.opportunities[0].rules).toEqual(RULES);
    expect(raised.listMine).toHaveBeenCalledWith(USER_ID);

    const last = await lastRulesRequest(raised.app);
    expect(last.status).toBe(200);
    expect(last.headers["cache-control"]).toBe("private, no-store");
    expect(last.body).toEqual({ rules: RULES, rulesVersion: RULES_VERSION });
    expect(raised.lastRules).toHaveBeenCalledWith(USER_ID);
    expect(raised.events.map(event => event.action)).toEqual(["agent.opportunities_read", "agent.opportunities_last_rules_read"]);
    expect(JSON.stringify(raised.events)).not.toContain("Platform Engineer");
    expect(JSON.stringify(raised.events)).not.toContain("acme.example");
  });

  it("answers the empty last-rules shape when the person has never saved rules", async () => {
    const { app } = makeApp();
    const last = await lastRulesRequest(app);
    expect(last.status).toBe(200);
    expect(last.body).toEqual({ rules: [], rulesVersion: null });
  });

  it("refuses every write for a grant without the send scope and never touches the stores", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: false }) });
    const attempts = [
      await postRequest(harness.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1" }),
      await rulesRequest(harness.app, 1, { rules: RULES }),
      await renewRequest(harness.app, 1),
      await closeRequest(harness.app, 1),
    ];
    for (const response of attempts) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: SCOPE, code: "opportunity_wall_scope"});
    }
    expect(harness.publish).not.toHaveBeenCalled();
    expect(harness.saveRules).not.toHaveBeenCalled();
    expect(harness.updateRules).not.toHaveBeenCalled();
    expect(harness.renew).not.toHaveBeenCalled();
    expect(harness.close).not.toHaveBeenCalled();
  });

  it("requires a verified work email for writes, while reads keep working", async () => {
    const harness = makeApp({ verified: false, posts: [{ id: 3, ownerId: USER_ID, companyDomain: "acme.example", kind: "hiring_now", roleTitle: "Engineer", compensation: null, isActive: true, expiresAt: new Date(NOW.getTime() + DAY) }] });
    for (const response of [
      await postRequest(harness.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1" }),
      await rulesRequest(harness.app, 3, { rules: RULES }),
      await renewRequest(harness.app, 3),
      await closeRequest(harness.app, 3),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: VERIFIED_ONLY, code: "opportunity_wall_verified_only"});
    }
    expect(harness.publish).not.toHaveBeenCalled();
    expect(harness.updateRules).not.toHaveBeenCalled();
    expect(harness.renew).not.toHaveBeenCalled();
    expect(harness.close).not.toHaveBeenCalled();
    expect((await mineRequest(harness.app)).status).toBe(200);
  });

  it("posts a role with rules through the same fields and saves them on the new opening", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const response = await postRequest(harness.app, {
      kind: "hiring_now",
      roleTitle: "  Platform Engineer  ",
      targetRoleUrl: "https://acme.example/jobs/1",
      location: "Remote",
      compensation: "$120k",
      showPosterFirstName: true,
      rules: RULES,
    });
    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(harness.verified).toHaveBeenCalledWith(USER_ID);
    expect(harness.publish).toHaveBeenCalledWith(USER_ID, {
      kind: "hiring_now",
      roleTitle: "Platform Engineer",
      targetRoleUrl: "https://acme.example/jobs/1",
      location: "Remote",
      compensation: "$120k",
      walkInAt: undefined,
      walkInEndsAt: undefined,
      showPosterFirstName: true,
    });
    expect(harness.saveRules).toHaveBeenCalledWith(1, RULES);
    expect(response.body).toEqual({
      opportunity: { id: 1, companyDomain: "acme.example", kind: "hiring_now", roleTitle: "Platform Engineer", compensation: "$120k", rules: RULES, rulesVersion: RULES_VERSION },
    });
    expect(harness.events).toContainEqual(expect.objectContaining({ action: "agent.opportunity_post", outcome: "success" }));
    expect(JSON.stringify(harness.events)).not.toContain("Platform Engineer");
    expect(JSON.stringify(harness.events)).not.toContain("$120k");
  });

  it("rejects an invalid body, a bad rule (with its index) and invalid walk-in dates before the store", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    const extra = await postRequest(harness.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1", ownerId: OTHER_USER });
    expect(extra.status).toBe(400);
    expect(extra.body).toEqual({ error: INVALID, code: "opportunity_wall_invalid"});
    const falseName = await postRequest(harness.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1", showPosterFirstName: false });
    expect(falseName.status).toBe(400);
    expect(falseName.body).toEqual({ error: INVALID, code: "opportunity_wall_invalid"});
    const badRule = await postRequest(harness.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1", rules: [{ kind: "check", text: "short" }] });
    expect(badRule.status).toBe(400);
    expect(badRule.body).toEqual({ error: "Write at least 8 characters so the seeker knows what this rule asks.", code: "invalid_opening_rules", ruleIndex: 0 });
    const badDates = await postRequest(harness.app, { kind: "walk_in", roleTitle: "Engineer", location: "Pune", walkInAt: "not-a-date", walkInEndsAt: "2027-01-01T10:00:00.000Z" });
    expect(badDates.status).toBe(400);
    expect(badDates.body).toEqual({ error: "Use valid walk-in dates", code: "invalid_walk_in_dates"});
    expect(harness.publish).not.toHaveBeenCalled();
    expect(harness.saveRules).not.toHaveBeenCalled();
  });

  it("edits rules, renews and closes only the owner's own openings; another person's id is a 404", async () => {
    const harness = makeApp({
      grant: grantFor({ canSend: true }),
      posts: [
        { id: 5, ownerId: USER_ID, companyDomain: "acme.example", kind: "hiring_now", roleTitle: "My role", compensation: null, isActive: true, expiresAt: new Date(NOW.getTime() + DAY) },
        { id: 6, ownerId: OTHER_USER, companyDomain: "other.example", kind: "hiring_now", roleTitle: "Their role", compensation: null, isActive: true, expiresAt: new Date(NOW.getTime() + DAY) },
      ],
    });
    const updated = await rulesRequest(harness.app, 5, { rules: RULES });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({ rules: RULES, rulesVersion: RULES_VERSION });
    const again = await rulesRequest(harness.app, 5, { rules: RULES });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(updated.body);

    const foreignRules = await rulesRequest(harness.app, 6, { rules: RULES });
    expect(foreignRules.status).toBe(404);
    expect(foreignRules.body).toEqual({ error: NOT_FOUND, code: "opportunity_wall_not_found"});
    const foreignRenew = await renewRequest(harness.app, 6);
    expect(foreignRenew.status).toBe(404);
    expect(foreignRenew.body).toEqual({ error: NOT_FOUND, code: "opportunity_wall_not_found"});
    const foreignClose = await closeRequest(harness.app, 6);
    expect(foreignClose.status).toBe(404);
    expect(foreignClose.body).toEqual({ error: NOT_FOUND, code: "opportunity_wall_not_found"});
    const other = harness.posts.find(post => post.id === 6);
    expect(other).toMatchObject({ isActive: true, expiresAt: new Date(NOW.getTime() + DAY) });
    expect(other?.rules).toBeUndefined();

    const renewed = await renewRequest(harness.app, 5);
    expect(renewed.status).toBe(200);
    expect(renewed.headers["cache-control"]).toBe("private, no-store");
    expect(renewed.body).toEqual({ renewed: true, id: 5, expiresAt: new Date(NOW.getTime() + 30 * DAY).toISOString() });
    expect(harness.renew).toHaveBeenCalledWith(USER_ID, 5, NOW.getTime());

    const closed = await closeRequest(harness.app, 5);
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({ closed: true, id: 5 });
    expect(harness.posts.find(post => post.id === 5)?.isActive).toBe(false);
    expect(harness.events.filter(event => event.outcome === "success").map(event => event.action)).toEqual([
      "agent.opportunity_rules_update", "agent.opportunity_rules_update", "agent.opportunity_renew", "agent.opportunity_close",
    ]);
    expect(harness.events).toContainEqual(expect.objectContaining({ action: "agent.opportunity_rules_update", outcome: "denied", detail: "not found" }));
    expect(JSON.stringify(harness.events)).not.toContain("My role");
  });

  it("refuses a non-numeric or foreign opening id with the typed answers", async () => {
    const harness = makeApp({ grant: grantFor({ canSend: true }) });
    expect((await rulesRequest(harness.app, 0, { rules: RULES })).status).toBe(400);
    expect((await rulesRequest(harness.app, 0, { rules: RULES })).body).toEqual({ error: INVALID, code: "opportunity_wall_invalid"});
    const missing = await renewRequest(harness.app, 999);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: NOT_FOUND, code: "opportunity_wall_not_found"});
    const missingClose = await closeRequest(harness.app, 999);
    expect(missingClose.status).toBe(404);
    expect(missingClose.body).toEqual({ error: NOT_FOUND, code: "opportunity_wall_not_found"});
  });

  it("maps store refusals to 400 with the store's sentence and failures to a typed 503 or 500", async () => {
    const refused = makeApp({ grant: grantFor({ canSend: true }), publishError: new Error("You already have the maximum number of open roles. Close one before posting another.") });
    const refusedResponse = await postRequest(refused.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1" });
    expect(refusedResponse.status).toBe(400);
    expect(refusedResponse.body).toEqual({ error: "You already have the maximum number of open roles. Close one before posting another.", code: "invalid_opening_input"});

    const unavailable = makeApp({ grant: grantFor({ canSend: true }), publishError: new Error("Database unavailable") });
    const unavailableResponse = await postRequest(unavailable.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1" });
    expect(unavailableResponse.status).toBe(503);
    expect(unavailableResponse.body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});

    const rulesFailed = makeApp({ grant: grantFor({ canSend: true }), saveRulesError: new Error("Database unavailable") });
    const rulesFailedResponse = await postRequest(rulesFailed.app, { kind: "hiring_now", roleTitle: "Engineer", targetRoleUrl: "https://acme.example/jobs/1", rules: RULES });
    expect(rulesFailedResponse.status).toBe(500);
    expect(rulesFailedResponse.body).toEqual({ error: "Your opening is live, but its rules could not be saved. Add them from Your openings.", code: "opening_rules_not_saved"});

    const rulesUnavailable = makeApp({ grant: grantFor({ canSend: true }), updateRulesUnavailable: true });
    const rulesUnavailableResponse = await rulesRequest(rulesUnavailable.app, 1, { rules: RULES });
    expect(rulesUnavailableResponse.status).toBe(503);
    expect(rulesUnavailableResponse.body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});

    const renewThrows = makeApp({ grant: grantFor({ canSend: true }), renewError: new Error("Database unavailable") });
    const renewResponse = await renewRequest(renewThrows.app, 1);
    expect(renewResponse.status).toBe(503);
    expect(renewResponse.body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});

    const closeThrows = makeApp({ grant: grantFor({ canSend: true }), closeError: new Error("Database unavailable") });
    const closeResponse = await closeRequest(closeThrows.app, 1);
    expect(closeResponse.status).toBe(503);
    expect(closeResponse.body).toEqual({ error: UNAVAILABLE, code: "opportunity_wall_unavailable"});
  });
});
