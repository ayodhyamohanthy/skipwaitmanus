// AGENT-ACT-saved-roles (D-443 (2), D-836): an agent acting for a seeker lists, saves and unsaves the
// person's own saved roles through the same store the person's own /api/saved-roles routes use. Any
// live grant reads; saving or unsaving needs the existing `draft` scope; every call records one audit
// event whose detail carries only the job id and the resulting saved flag, never the role title or company.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentSavedRoleResultSchema, agentSavedRolesResponseSchema } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const SAVED_ROLE = {
  savedId: 12, createdAt: "2026-12-20T08:00:00.000Z", jobId: 41, title: "Platform Engineer",
  company: "Acme", location: "Remote", seniority: "Senior", workMode: "remote",
};

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  list: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  savedRolesDep?: false;
  listResult?: unknown[];
  listError?: unknown;
  setResult?: { saved: boolean };
  setError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const list = vi.fn(async () => {
    if (options.listError) throw options.listError;
    return options.listResult ?? [SAVED_ROLE];
  });
  const set = vi.fn(async (_userId: number, _jobId: number, saved: boolean) => {
    if (options.setError) throw options.setError;
    return options.setResult ?? { saved };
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
    ...(options.savedRolesDep === false ? {} : {
      savedRoles: {
        list: list as unknown as NonNullable<SeekerAgentRouteDeps["savedRoles"]>["list"],
        set: set as unknown as NonNullable<SeekerAgentRouteDeps["savedRoles"]>["set"],
      },
    }),
  });
  return { app, events, list, set, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("agent saved-roles switch (D-443 (2), D-836)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    for (const method of ["get", "put", "delete"] as const) {
      const off = makeApp({ enabled: false });
      const path = method === "get" ? "/api/agent/v1/saved-roles" : "/api/agent/v1/saved-roles/41";
      const res = await auth((request(off.app) as unknown as Record<string, (url: string) => request.Test>)[method](path));
      expect(res.status, `${method} agent off`).toBe(404);
      expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(off.list).not.toHaveBeenCalled();
      expect(off.set).not.toHaveBeenCalled();
      resetAgentCallWindowsForTest();
    }
  });

  it("answers 503 with a plain fallback when the saved-roles store dep is not wired", async () => {
    const app = makeApp({ savedRolesDep: false });
    expect((await auth(request(app.app).get("/api/agent/v1/saved-roles"))).status).toBe(503);
    expect((await auth(request(app.app).put("/api/agent/v1/saved-roles/41"))).status).toBe(503);
    expect((await auth(request(app.app).delete("/api/agent/v1/saved-roles/41"))).status).toBe(503);
  });
});

describe("GET /api/agent/v1/saved-roles (D-443 (2), D-836)", () => {
  it("lets any live grant list only the grant owner's own saved roles", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false, canSend: false, canLookup: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/saved-roles"));
    expect(res.status).toBe(200);
    expect(agentSavedRolesResponseSchema.parse(res.body)).toEqual({ saved: [SAVED_ROLE] });
    expect(app.list).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_roles_list", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/Platform Engineer|Acme/);
  });

  it("never returns description or private-referral fields even if the store row carries them", async () => {
    const app = makeApp({ listResult: [{ ...SAVED_ROLE, description: "secret", isPrivateReferral: true }] });
    const res = await auth(request(app.app).get("/api/agent/v1/saved-roles"));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/secret|isPrivateReferral/);
    expect(agentSavedRolesResponseSchema.parse(res.body)).toEqual({ saved: [SAVED_ROLE] });
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ listError: new Error("Database unavailable") });
    const res = await auth(request(app.app).get("/api/agent/v1/saved-roles"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your saved roles", code: "saved_roles_load_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_roles_list", outcome: "failure" }));
  });
});

describe("PUT and DELETE /api/agent/v1/saved-roles/:jobId (D-443 (2), D-836)", () => {
  it("saves with the exact grant.userId and job id, answering { saved: true } and the audit event", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).put("/api/agent/v1/saved-roles/41"));
    expect(res.status).toBe(200);
    expect(agentSavedRoleResultSchema.parse(res.body)).toEqual({ saved: true });
    expect(app.set).toHaveBeenCalledWith(7, 41, true);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_save", outcome: "success", detail: "job 41 saved true" }));
    expect(JSON.stringify(app.events)).not.toMatch(/Platform Engineer|Acme/);
  });

  it("unsaves with the exact grant.userId and job id, answering { saved: false } and the audit event", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).delete("/api/agent/v1/saved-roles/41"));
    expect(res.status).toBe(200);
    expect(agentSavedRoleResultSchema.parse(res.body)).toEqual({ saved: false });
    expect(app.set).toHaveBeenCalledWith(7, 41, false);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_remove", outcome: "success", detail: "job 41 saved false" }));
  });

  it("is idempotent: a repeated save or unsave returns the stored state", async () => {
    const app = makeApp({ setResult: { saved: true } });
    expect((await auth(request(app.app).put("/api/agent/v1/saved-roles/41"))).body).toEqual({ saved: true });
    expect((await auth(request(app.app).put("/api/agent/v1/saved-roles/41"))).body).toEqual({ saved: true });
    expect(app.set).toHaveBeenCalledTimes(2);

    resetAgentCallWindowsForTest();
    const unsave = makeApp({ setResult: { saved: false } });
    expect((await auth(request(unsave.app).delete("/api/agent/v1/saved-roles/41"))).body).toEqual({ saved: false });
    expect((await auth(request(unsave.app).delete("/api/agent/v1/saved-roles/41"))).body).toEqual({ saved: false });
    expect(unsave.set).toHaveBeenCalledTimes(2);
  });

  it("refuses a grant without the draft scope with 403 on save and unsave and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canDraft: false }) });
    const put = await auth(request(app.app).put("/api/agent/v1/saved-roles/41"));
    expect(put.status).toBe(403);
    expect(put.body).toEqual({ error: AGENT_ERROR.savedRolesScope, code: "saved_roles_scope"});
    const del = await auth(request(app.app).delete("/api/agent/v1/saved-roles/41"));
    expect(del.status).toBe(403);
    expect(del.body).toEqual({ error: AGENT_ERROR.savedRolesScope, code: "saved_roles_scope"});
    expect(app.set).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_save", outcome: "denied", detail: AGENT_ERROR.savedRolesScope }));
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_remove", outcome: "denied", detail: AGENT_ERROR.savedRolesScope }));
  });

  it("refuses an invalid, zero or out-of-range job id with 400 and never touches the store", async () => {
    for (const id of ["0", "abc", "-1", "12345678901", "2147483648", "99999999999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const put = await auth(request(app.app).put(`/api/agent/v1/saved-roles/${id}`));
      expect(put.status, `put ${id}`).toBe(400);
      expect(put.body).toEqual({ error: "Invalid job reference", code: "invalid_job_reference"});
      expect(app.set).not.toHaveBeenCalled();
      const del = await auth(request(app.app).delete(`/api/agent/v1/saved-roles/${id}`));
      expect(del.status, `delete ${id}`).toBe(400);
      expect(del.body).toEqual({ error: "Invalid job reference", code: "invalid_job_reference"});
      expect(app.set).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_save", outcome: "denied", detail: "invalid job id" }));
    }
  });

  it("answers 404 with the store's plain message for an unavailable role and records a denial", async () => {
    const app = makeApp({ setError: new Error("This role is unavailable") });
    const put = await auth(request(app.app).put("/api/agent/v1/saved-roles/41"));
    expect(put.status).toBe(404);
    expect(put.body).toEqual({ error: "This role is unavailable", code: "role_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_save", outcome: "denied", detail: "job 41" }));

    resetAgentCallWindowsForTest();
    const del = makeApp({ setError: new Error("This role is unavailable") });
    const delRes = await auth(request(del.app).delete("/api/agent/v1/saved-roles/41"));
    expect(delRes.status).toBe(404);
    expect(delRes.body).toEqual({ error: "This role is unavailable", code: "role_unavailable"});
    expect(del.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_remove", outcome: "denied", detail: "job 41" }));
  });

  it("answers 503 with a plain fallback when the store fails and records a failure", async () => {
    const app = makeApp({ setError: new Error("Database unavailable") });
    const put = await auth(request(app.app).put("/api/agent/v1/saved-roles/41"));
    expect(put.status).toBe(503);
    expect(put.body).toEqual({ error: "We could not update your saved roles", code: "saved_roles_update_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.saved_role_save", outcome: "failure", detail: "job 41" }));
  });
});

describe("agent saved-roles auth refusals (D-443 (2), D-836)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/saved-roles"))).status).toBe(401);
    expect(revoked.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/saved-roles"))).status).toBe(401);
    expect(expired.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get("/api/agent/v1/saved-roles"))).status).toBe(403);
    expect(paused.list).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/saved-roles"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/saved-roles"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
