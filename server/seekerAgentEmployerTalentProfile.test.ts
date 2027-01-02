// AGENT-ACT-employer-talent-profile (D-443 (2), D-85000): an agent acting for an approved
// employer reads the grant owner's own unlocked talent profile through the same
// `resolveEmployerTalentRef` + `getUnlockedProfile` store the person's
// `GET /api/employer/talent/:displayRef` route calls — the consented snapshot (headline, location,
// skills, experience, expertise, each present only when the seeker shared it) plus the unlock's
// `unlockedAt` and `expiresAt`. Read-only, any live grant, no credit movement (the credit was spent
// at unlock); 403 Employer access is required for a non-employer, 404 Talent profile not found for
// an unknown or foreign ref, 402 Unlock this profile with credits before viewing it when no active
// consented unlock exists, 503 when unavailable. The audit event carries the outcome only — never a
// displayRef, headline, location, skill, experience, expertise, unlock date or candidate identity.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  agentEmployerTalentProfileResponseSchema,
  agentEmployerTalentProfileSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type AgentEmployerTalentProfileLookup, type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const DISPLAY_REF = "tal_abcdefghijklmnopqrstuvwxyz123456";
const EMPLOYER_UNAVAILABLE = "Your employer tools are unavailable right now. Try again in a moment.";
const EMPLOYER_ACCESS_REQUIRED = "Employer access is required";
const TALENT_PROFILE_NOT_FOUND = "Talent profile not found";
const TALENT_PROFILE_LOCKED = "Unlock this profile with credits before viewing it";
const UNLOCKED_AT = new Date("2026-12-19T09:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-18T09:00:00.000Z");

type ProfileSourceRow = {
  headline?: string | null;
  location?: string | null;
  skills?: string[];
  experience?: string | null;
  expertise?: string[];
  unlockedAt: Date | string;
  expiresAt: Date | string;
};
const PROFILE_ROW: ProfileSourceRow = {
  headline: "Senior Backend Engineer",
  location: "Karnataka, India",
  skills: ["TypeScript", "SQL"],
  experience: "6-10 years",
  expertise: ["Payments"],
  unlockedAt: UNLOCKED_AT,
  expiresAt: EXPIRES_AT,
};
const EXPECTED_PROFILE = {
  headline: "Senior Backend Engineer",
  location: "Karnataka, India",
  skills: ["TypeScript", "SQL"],
  experience: "6-10 years",
  expertise: ["Payments"],
  unlockedAt: "2026-12-19T09:00:00.000Z",
  expiresAt: "2027-01-18T09:00:00.000Z",
};
const TALENT_ROWS = [
  { displayRef: DISPLAY_REF, headline: "Senior Backend Engineer", location: "Bengaluru", skills: ["TypeScript", "SQL"], isUnlocked: true },
];

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "employer-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  talentProfile: ReturnType<typeof vi.fn>;
  isEmployer: ReturnType<typeof vi.fn>;
  talent: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  employerToolsDep?: false;
  talentProfileDep?: false;
  isEmployer?: boolean;
  isEmployerError?: unknown;
  profileResult?: AgentEmployerTalentProfileLookup | undefined;
  profileError?: unknown;
  allowedUser?: (userId: number) => boolean;
} = {}): Harness {
  const events: Harness["events"] = [];
  const talentProfile = vi.fn(async (_userId: number, _displayRef: string) => {
    if (options.profileError) throw options.profileError;
    return "profileResult" in options ? options.profileResult : { profile: PROFILE_ROW };
  });
  const isEmployer = vi.fn(async (_userId: number) => {
    if (options.isEmployerError) throw options.isEmployerError;
    return options.isEmployer ?? true;
  });
  const talent = vi.fn(async () => TALENT_ROWS);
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
    allowedUser: options.allowedUser ?? (userId => userId === 7),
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
    ...(options.employerToolsDep === false ? {} : {
      employerTools: {
        account: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["account"],
        talent: talent as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["talent"],
        opportunities: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["opportunities"],
        spendHistory: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["spendHistory"],
        isEmployer: isEmployer as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["isEmployer"],
        publishOpportunity: vi.fn() as unknown as NonNullable<SeekerAgentRouteDeps["employerTools"]>["publishOpportunity"],
        ...(options.talentProfileDep === false ? {} : {
          talentProfile: talentProfile as unknown as NonNullable<NonNullable<SeekerAgentRouteDeps["employerTools"]>["talentProfile"]>,
        }),
      },
    }),
  });
  return { app, events, talentProfile, isEmployer, talent, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const detailPath = (displayRef = DISPLAY_REF) => `/api/agent/v1/employer/talent/${encodeURIComponent(displayRef)}`;
const detailRequest = (app: express.Express, displayRef = DISPLAY_REF) => auth(request(app).get(detailPath(displayRef)));

describe("shared agent employer talent profile schema (D-443 (2), D-85000)", () => {
  it("accepts the disclosed snapshot plus unlock timestamps and rejects extra, missing or malformed fields", () => {
    expect(agentEmployerTalentProfileSchema.parse(EXPECTED_PROFILE)).toEqual(EXPECTED_PROFILE);
    expect(agentEmployerTalentProfileResponseSchema.parse({ profile: EXPECTED_PROFILE })).toEqual({ profile: EXPECTED_PROFILE });
    expect(agentEmployerTalentProfileSchema.parse({ unlockedAt: EXPECTED_PROFILE.unlockedAt, expiresAt: EXPECTED_PROFILE.expiresAt }))
      .toEqual({ unlockedAt: EXPECTED_PROFILE.unlockedAt, expiresAt: EXPECTED_PROFILE.expiresAt });
    for (const extra of [{ name: "Asha" }, { email: "asha@example.test" }, { displayRef: DISPLAY_REF }, { userId: 99 }, { contact: "x" }]) {
      expect(agentEmployerTalentProfileSchema.safeParse({ ...EXPECTED_PROFILE, ...extra }).success).toBe(false);
    }
    expect(agentEmployerTalentProfileSchema.safeParse({ ...EXPECTED_PROFILE, unlockedAt: "19 Dec 2026" }).success).toBe(false);
    expect(agentEmployerTalentProfileSchema.safeParse({ ...EXPECTED_PROFILE, expiresAt: null }).success).toBe(false);
    expect(agentEmployerTalentProfileSchema.safeParse({ headline: "Senior Backend Engineer" }).success).toBe(false);
    expect(agentEmployerTalentProfileSchema.safeParse({ ...EXPECTED_PROFILE, skills: "TypeScript" }).success).toBe(false);
    expect(agentEmployerTalentProfileResponseSchema.safeParse({ profile: EXPECTED_PROFILE, extra: true }).success).toBe(false);
    expect(AGENT_ERROR.talentProfileNotFound).toBe(TALENT_PROFILE_NOT_FOUND);
    expect(AGENT_ERROR.talentProfileLocked).toBe(TALENT_PROFILE_LOCKED);
  });
});

describe("agent employer talent profile switch, auth and unavailable store (D-443 (2), D-85000)", () => {
  it("answers 404 Not found while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await detailRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.talentProfile).not.toHaveBeenCalled();
    expect(off.isEmployer).not.toHaveBeenCalled();
  });

  it("answers 401 for a missing, invalid or revoked agent key and never calls the employer store", async () => {
    const missing = makeApp();
    expect((await request(missing.app).get(detailPath())).status).toBe(401);
    expect(missing.findGrantByKeyHash).not.toHaveBeenCalled();

    const invalid = makeApp({ grant: undefined });
    expect((await detailRequest(invalid.app)).status).toBe(401);
    expect(invalid.talentProfile).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await detailRequest(revoked.app)).status).toBe(401);
    expect(revoked.talentProfile).not.toHaveBeenCalled();
    expect(revoked.isEmployer).not.toHaveBeenCalled();
  });

  it("answers 503 with the plain fallback when the dep or the profile method is not wired and records a failure", async () => {
    for (const options of [{ employerToolsDep: false as const }, { talentProfileDep: false as const }]) {
      const app = makeApp(options);
      const res = await detailRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_talent_profile_read", outcome: "failure", userId: 7, grantId: 1,
      }));
    }
  });
});

describe("GET /api/agent/v1/employer/talent/:displayRef (D-443 (2), D-85000)", () => {
  it("lets any live grant read the grant owner's own unlocked profile with no-store and an outcome-only audit event", async () => {
    for (const scopes of [
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: true, canSend: false },
      { canLookup: false, canDraft: false, canSend: true },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await detailRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ profile: EXPECTED_PROFILE });
      expect(agentEmployerTalentProfileResponseSchema.parse(res.body)).toEqual({ profile: EXPECTED_PROFILE });
      expect(app.isEmployer).toHaveBeenCalledWith(7);
      expect(app.talentProfile).toHaveBeenCalledWith(7, DISPLAY_REF);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_talent_profile_read", outcome: "success", userId: 7, grantId: 1,
      }));
      expect(app.events.find(entry => entry.action === "agent.employer_talent_profile_read")?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend|Karnataka|TypeScript|SQL|6-10|Payments|tal_|2026-12-19|2027-01-18/);
    }
  });

  it("returns only the fields the seeker disclosed plus unlockedAt and expiresAt, whitelisting anything else", async () => {
    const partial: ProfileSourceRow = { headline: "Product Designer", unlockedAt: UNLOCKED_AT.toISOString(), expiresAt: EXPIRES_AT.toISOString() };
    const app = makeApp({
      profileResult: {
        profile: { ...partial, name: "Asha", email: "asha@example.test", displayRef: DISPLAY_REF, seekerUserId: 99 } as ProfileSourceRow,
      },
    });
    const res = await detailRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      profile: { headline: "Product Designer", unlockedAt: "2026-12-19T09:00:00.000Z", expiresAt: "2027-01-18T09:00:00.000Z" },
    });
    expect(Object.keys(res.body.profile).sort()).toEqual(["expiresAt", "headline", "unlockedAt"]);
    expect(JSON.stringify(res.body)).not.toMatch(/Asha|asha@|tal_|seekerUserId/);
  });

  it("always calls the store on the grant owner's own user id, never another account", async () => {
    const app = makeApp({ grant: grantFor({ userId: 42 }), allowedUser: userId => userId === 42 });
    const res = await detailRequest(app.app);
    expect(res.status).toBe(200);
    expect(app.isEmployer).toHaveBeenCalledWith(42);
    expect(app.talentProfile).toHaveBeenCalledWith(42, DISPLAY_REF);
    expect(app.talentProfile).not.toHaveBeenCalledWith(7, expect.anything());
  });

  it("answers 403 Employer access is required for a non-employer or unapproved grant owner and never calls the store", async () => {
    const app = makeApp({ isEmployer: false });
    const res = await detailRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: EMPLOYER_ACCESS_REQUIRED, code: "employer_access_required"});
    expect(app.isEmployer).toHaveBeenCalledWith(7);
    expect(app.talentProfile).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_talent_profile_read", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 404 Talent profile not found for an unknown, malformed or foreign ref, resolved only for the grant owner", async () => {
    for (const ref of [DISPLAY_REF, "not-a-ref", "tal_short", `tal_${"x".repeat(80)}`]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ profileResult: undefined });
      const res = await detailRequest(app.app, ref);
      expect(res.status, ref).toBe(404);
      expect(res.body).toEqual({ error: TALENT_PROFILE_NOT_FOUND, code: "talent_profile_not_found"});
      expect(res.body).not.toHaveProperty("profile");
      expect(app.talentProfile).toHaveBeenCalledWith(7, ref);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.employer_talent_profile_read", outcome: "denied", userId: 7, grantId: 1,
      }));
    }
  });

  it("answers 402 Unlock this profile with credits before viewing it for a locked row and returns no profile", async () => {
    const app = makeApp({ profileResult: { locked: true } });
    const res = await detailRequest(app.app);
    expect(res.status).toBe(402);
    expect(res.body).toEqual({ error: TALENT_PROFILE_LOCKED, code: "talent_profile_locked"});
    expect(res.body).not.toHaveProperty("profile");
    expect(app.talentProfile).toHaveBeenCalledWith(7, DISPLAY_REF);
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_talent_profile_read", outcome: "denied", userId: 7, grantId: 1,
    }));
  });

  it("answers 503 with the plain fallback when the profile store or the employer check throws, without leaking error text", async () => {
    const failingStore = makeApp({ profileError: new Error("Database unavailable") });
    const storeRes = await detailRequest(failingStore.app);
    expect(storeRes.status).toBe(503);
    expect(storeRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(failingStore.events).toContainEqual(expect.objectContaining({
      action: "agent.employer_talent_profile_read", outcome: "failure", userId: 7, grantId: 1,
    }));
    expect(JSON.stringify(failingStore.events)).not.toMatch(/Database unavailable/);

    resetAgentCallWindowsForTest();
    const failingCheck = makeApp({ isEmployerError: new Error("connection ETIMEDOUT") });
    const checkRes = await detailRequest(failingCheck.app);
    expect(checkRes.status).toBe(503);
    expect(checkRes.body).toEqual({ error: EMPLOYER_UNAVAILABLE, code: "employer_tools_unavailable"});
    expect(failingCheck.talentProfile).not.toHaveBeenCalled();
    expect(JSON.stringify(failingCheck.events)).not.toMatch(/ETIMEDOUT/);
  });

  it("records outcome-only audit events with no candidate field on every outcome", async () => {
    const runs: Array<{ options: Parameters<typeof makeApp>[0]; status: number }> = [
      { options: {}, status: 200 },
      { options: { isEmployer: false }, status: 403 },
      { options: { profileResult: undefined }, status: 404 },
      { options: { profileResult: { locked: true } }, status: 402 },
      { options: { profileError: new Error("Database unavailable") }, status: 503 },
    ];
    for (const run of runs) {
      resetAgentCallWindowsForTest();
      const app = makeApp(run.options);
      expect((await detailRequest(app.app)).status).toBe(run.status);
      const audited = app.events.filter(entry => entry.action === "agent.employer_talent_profile_read");
      expect(audited.length).toBeGreaterThan(0);
      for (const entry of audited) expect(entry.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend|Karnataka|TypeScript|SQL|6-10|Payments|tal_|2026-12-19|2027-01-18/);
    }
  });

  it("leaves the list route unchanged and adds no write route on the detail path", async () => {
    const app = makeApp();
    const list = await auth(request(app.app).get("/api/agent/v1/employer/talent"));
    expect(list.status).toBe(200);
    expect(list.headers["cache-control"]).toBe("private, no-store");
    expect(list.body).toEqual({ talent: TALENT_ROWS });
    expect(app.talent).toHaveBeenCalledWith(7, {});
    expect(app.talentProfile).not.toHaveBeenCalled();

    const filtered = await auth(request(app.app).get("/api/agent/v1/employer/talent?query=backend"));
    expect(filtered.status).toBe(200);
    expect(app.talent).toHaveBeenLastCalledWith(7, { query: "backend" });
    expect(app.talentProfile).not.toHaveBeenCalled();

    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await auth(request(app.app)[method](detailPath())).send({});
      expect(res.status, method).toBe(404);
    }
    expect(app.talentProfile).not.toHaveBeenCalled();
  });

  it("shares the employer tools 30-a-minute limiter with the agent rate-limit sentence", async () => {
    const app = makeApp();
    // Missing keys never reach the per-grant hourly cap, so the 31st refusal is the route's own 30/min limiter.
    for (let i = 0; i < 30; i += 1) expect((await request(app.app).get(detailPath())).status).toBe(401);
    const over = await request(app.app).get(detailPath());
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(app.talentProfile).not.toHaveBeenCalled();
  });
});

describe("person employer talent profile route stays unchanged (D-85000)", () => {
  it("keeps the person's GET /api/employer/talent/:displayRef session-only and reads through the same store", async () => {
    const resolveEmployerTalentRef = vi.fn(async (_employerUserId: number, _displayRef: string) => 31);
    const getUnlockedProfile = vi.fn(async (_employerUserId: number, _seekerUserId: number) => ({ ...PROFILE_ROW }));
    const employerIdentity = { account: { id: 11, openId: "workos_employer", role: "user" as const }, primaryEmail: { emailAddress: "hiring@northwind.test" } };
    const personApp = express();
    personApp.use(express.json());
    registerEmployerRoutes(personApp, {
      resolveIdentity: async (req: express.Request) => (req.get("Authorization") ? undefined : employerIdentity),
      isEmployer: async () => true,
      resolveEmployerTalentRef,
      getUnlockedProfile,
    } as unknown as EmployerRouteDeps);

    const read = await request(personApp).get(`/api/employer/talent/${DISPLAY_REF}`);
    expect(read.status).toBe(200);
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(read.body).toEqual({ profile: EXPECTED_PROFILE });
    expect(resolveEmployerTalentRef).toHaveBeenCalledWith(11, DISPLAY_REF);
    expect(getUnlockedProfile).toHaveBeenCalledWith(11, 31);

    const byAgentKey = await auth(request(personApp).get(`/api/employer/talent/${DISPLAY_REF}`));
    expect(byAgentKey.status).toBe(401);
    expect(byAgentKey.body).toEqual({ error: "Sign in to use the employer tools" });
    expect(getUnlockedProfile).toHaveBeenCalledTimes(1);
  });
});
