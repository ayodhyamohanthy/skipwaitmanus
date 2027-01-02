// AGENT-ACT-company-suggestions (D-443 (2), D-874): an agent acting for a seeker lists the
// person's own company suggestions and suggests a company through the same company-suggestions
// store, validation, repeat replay and three-a-day cap the person's own /suggest-company form
// uses. Any live grant reads the grant owner's own rows; suggesting needs the existing `send`
// scope. Every call records one audit event whose detail names only the suggestion id and
// `alreadyRecorded`, never the company name, website or job function.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentCompanySuggestionCreateResponseSchema,
  agentCompanySuggestionInputSchema,
  agentCompanySuggestionSchema,
  agentCompanySuggestionsResponseSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const NAME_MESSAGE = "Name the company you want to see";
const WEBSITE_MESSAGE = "Company websites must start with http:// or https://";
const FUNCTION_MESSAGE = "Choose a work function from the list";
const ROLE_MESSAGE = "Choose whether you are looking to join or already work there";
const CAP_MESSAGE = "You can suggest up to 3 companies a day";
const DETAIL_MESSAGE = "Check the details and try again";
const LIST_UNAVAILABLE = "We could not load your suggestions. Try again in a moment.";
const SAVE_UNAVAILABLE = "We could not save this suggestion. Try again in a moment.";

type SuggestionRow = {
  id: number;
  companyName: string;
  jobFunction: string | null;
  status: "open" | "under_review" | "approved" | "dismissed";
  createdAt: Date;
  submitterUserId?: number;
  website?: string | null;
  role?: string;
};

const ROWS: SuggestionRow[] = [
  { id: 12, companyName: "Acme Corp", jobFunction: "Design", status: "under_review", createdAt: new Date("2026-12-19T10:00:00.000Z") },
  { id: 11, companyName: "Globex", jobFunction: null, status: "open", createdAt: new Date("2026-12-18T09:00:00.000Z") },
];

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companySuggestionsDep?: false;
  listResult?: SuggestionRow[];
  listError?: unknown;
  createResult?: { id: number; companyName: string; jobFunction: string | null; alreadyRecorded: boolean };
  createError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async (_userId: number) => {
    if (options.listError) throw options.listError;
    return options.listResult ?? ROWS;
  });
  const create = vi.fn(async (_userId: number, _input: unknown) => {
    if (options.createError) throw options.createError;
    return options.createResult ?? { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: false };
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
    ...(options.companySuggestionsDep === false ? {} : {
      companySuggestions: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["companySuggestions"]>["list"],
        create: create as unknown as NonNullable<SeekerAgentRouteDeps["companySuggestions"]>["create"],
      },
    }),
  });
  return { app, events, list, create, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get("/api/agent/v1/company-suggestions"));
const createRequest = (app: express.Express, body: unknown = { companyName: "Acme Corp" }) =>
  auth(request(app).post("/api/agent/v1/company-suggestions")).send(body);

describe("shared company suggestion schemas (D-443 (2), D-874)", () => {
  it("accepts the strict input, trims values and rejects unknown fields", () => {
    expect(agentCompanySuggestionInputSchema.parse({
      companyName: "  Acme Corp  ", website: " https://acme.example ", role: "employee", jobFunction: "Design",
    })).toEqual({ companyName: "Acme Corp", website: "https://acme.example", role: "employee", jobFunction: "Design" });
    expect(agentCompanySuggestionInputSchema.parse({ companyName: "Acme Corp" })).toEqual({ companyName: "Acme Corp" });
    expect(agentCompanySuggestionInputSchema.parse({ companyName: "Acme Corp", website: null, jobFunction: null })).toEqual({
      companyName: "Acme Corp", website: null, jobFunction: null,
    });
    expect(agentCompanySuggestionInputSchema.safeParse({ companyName: "Acme Corp", extra: true }).success).toBe(false);
    expect(agentCompanySuggestionInputSchema.safeParse({ companyName: "A" }).success).toBe(false);
    expect(agentCompanySuggestionInputSchema.safeParse({ companyName: "Acme Corp", website: "notaurl" }).success).toBe(false);
    expect(agentCompanySuggestionInputSchema.safeParse({ companyName: "Acme Corp", role: "manager" }).success).toBe(false);
    expect(agentCompanySuggestionInputSchema.safeParse({ companyName: "Acme Corp", jobFunction: "Astronomy" }).success).toBe(false);
  });

  it("validates the list view and the create response strictly", () => {
    const suggestion = agentCompanySuggestionSchema.parse({
      id: 12, companyName: "Acme Corp", jobFunction: "Design", status: "under_review", createdAt: "2026-12-19T10:00:00.000Z",
    });
    expect(agentCompanySuggestionsResponseSchema.parse({ suggestions: [suggestion] })).toEqual({ suggestions: [suggestion] });
    expect(agentCompanySuggestionCreateResponseSchema.parse({
      suggestion: { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: false },
    })).toEqual({ suggestion: { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: false } });
    expect(agentCompanySuggestionSchema.safeParse({ ...suggestion, website: "https://acme.example" }).success).toBe(false);
    expect(agentCompanySuggestionCreateResponseSchema.safeParse({
      suggestion: { id: 12, companyName: "Acme Corp", jobFunction: null, alreadyRecorded: false, extra: true },
    }).success).toBe(false);
  });
});

describe("agent company suggestions switch and unavailable store (D-443 (2), D-874)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await listRequest(off.app)).status).toBe(404);
    expect((await createRequest(off.app, { companyName: "Acme Corp" })).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.list).not.toHaveBeenCalled();
    expect(off.create).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the dep is not wired", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), companySuggestionsDep: false });
    const list = await listRequest(app.app);
    expect(list.status).toBe(503);
    expect(list.body).toEqual({ error: LIST_UNAVAILABLE, code: "company_suggestions_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestions_list", outcome: "failure" }));
    const create = await createRequest(app.app, { companyName: "Acme Corp" });
    expect(create.status).toBe(503);
    expect(create.body).toEqual({ error: SAVE_UNAVAILABLE, code: "company_suggestion_create_unavailable" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestion_create", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/company-suggestions (D-443 (2), D-874)", () => {
  it("lets any live grant list only the grant owner's own suggestions", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCompanySuggestionsResponseSchema.parse(res.body)).toEqual({
      suggestions: [
        { id: 12, companyName: "Acme Corp", jobFunction: "Design", status: "under_review", createdAt: "2026-12-19T10:00:00.000Z" },
        { id: 11, companyName: "Globex", jobFunction: null, status: "open", createdAt: "2026-12-18T09:00:00.000Z" },
      ],
    });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_suggestions_list", outcome: "success", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|Globex|Design/);
  });

  it("returns an empty list when the person has no suggestions", async () => {
    const app = makeApp({ listResult: [] });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ suggestions: [] });
  });

  it("never returns extra store fields even if a row carries them", async () => {
    const app = makeApp({
      listResult: [{
        ...ROWS[0],
        submitterUserId: 7,
        website: "https://acme.example",
        role: "employee",
      }],
    });
    const res = await listRequest(app.app);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.suggestions[0]).sort()).toEqual(["companyName", "createdAt", "id", "jobFunction", "status"]);
    expect(JSON.stringify(res.body)).not.toMatch(/acme\.example|submitterUserId|"role"/);
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await listRequest(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: LIST_UNAVAILABLE, code: "company_suggestions_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestions_list", outcome: "failure", userId: 7, grantId: 1 }));
  });
});

describe("POST /api/agent/v1/company-suggestions (D-443 (2), D-874)", () => {
  it("creates with the exact validated input and grant.userId and answers { suggestion }", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await createRequest(app.app, {
      companyName: "  Acme Corp  ", website: " https://acme.example ", role: "employee", jobFunction: "Design",
    });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(agentCompanySuggestionCreateResponseSchema.parse(res.body)).toEqual({
      suggestion: { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: false },
    });
    expect(app.create).toHaveBeenCalledWith(7, {
      companyName: "Acme Corp", website: "https://acme.example", role: "employee", jobFunction: "Design",
    });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_suggestion_create", outcome: "success", userId: 7, grantId: 1, detail: "suggestion 12 alreadyRecorded false",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|acme\.example|Design/);
  });

  it("replays a repeat as 201 with alreadyRecorded: true and records only the suggestion id and flag", async () => {
    const app = makeApp({
      grant: grantFor({ canSend: true }),
      createResult: { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: true },
    });
    const res = await createRequest(app.app, { companyName: "acme corp", website: null, jobFunction: "Design" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ suggestion: { id: 12, companyName: "Acme Corp", jobFunction: "Design", alreadyRecorded: true } });
    expect(app.create).toHaveBeenCalledWith(7, { companyName: "acme corp", website: null, jobFunction: "Design" });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_suggestion_create", outcome: "success", detail: "suggestion 12 alreadyRecorded true",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|Design/);
  });

  it("refuses a grant without the send scope with 403 and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await createRequest(app.app, { companyName: "Acme Corp" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.companySuggestionScope, code: "company_suggestion_scope"});
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_suggestion_create", outcome: "denied", detail: AGENT_ERROR.companySuggestionScope,
    }));
  });

  it("answers 400 with the store's plain message for invalid input and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: Array<[unknown, string]> = [
      [{}, NAME_MESSAGE],
      [{ companyName: "A" }, NAME_MESSAGE],
      [{ companyName: "x".repeat(161) }, NAME_MESSAGE],
      [{ companyName: 12 }, NAME_MESSAGE],
      [{ companyName: "Acme Corp", website: "notaurl" }, WEBSITE_MESSAGE],
      [{ companyName: "Acme Corp", website: "https://" + "a".repeat(510) }, WEBSITE_MESSAGE],
      [{ companyName: "Acme Corp", role: "manager" }, ROLE_MESSAGE],
      [{ companyName: "Acme Corp", jobFunction: "Astronomy" }, FUNCTION_MESSAGE],
      [{ companyName: "Acme Corp", extra: true }, DETAIL_MESSAGE],
    ];
    for (const [body, message] of cases) {
      const res = await createRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: message, code: "invalid_company_suggestion"});
    }
    expect(app.create).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestion_create", outcome: "denied", detail: "invalid input" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|notaurl|Astronomy|manager/);
  });

  it.each([
    [NAME_MESSAGE, 400, "denied"],
    [WEBSITE_MESSAGE, 400, "denied"],
    [FUNCTION_MESSAGE, 400, "denied"],
    [CAP_MESSAGE, 400, "denied"],
  ] as const)("maps the store's plain message %s to %i", async (message, status, outcome) => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error(message) });
    const res = await createRequest(app.app, { companyName: "Acme Corp", website: "https://acme.example", jobFunction: "Design" });
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ error: message, code: "invalid_company_suggestion"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestion_create", outcome, detail: "rejected" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|acme\.example|Design/);
  });

  it("answers 503 with a plain fallback on an unexpected store failure and records a failure", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), createError: new Error("Database unavailable") });
    const res = await createRequest(app.app, { companyName: "Acme Corp" });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: SAVE_UNAVAILABLE, code: "company_suggestion_create_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.company_suggestion_create", outcome: "failure" }));
  });
});

describe("agent company suggestions auth refusals (D-443 (2), D-874)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    expect((await createRequest(revoked.app, { companyName: "Acme Corp" })).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();
    expect(revoked.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect((await createRequest(expired.app, { companyName: "Acme Corp" })).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();
    expect(expired.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    expect((await listRequest(paused.app)).status).toBe(403);
    expect((await createRequest(paused.app, { companyName: "Acme Corp" })).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();
    expect(paused.create).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await listRequest(capped.app)).status).toBe(200);
    }
    const over = await listRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
