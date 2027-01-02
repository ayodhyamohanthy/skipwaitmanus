// AGENT-ACT-own-employer-domains (D-443 (2), D-121000): an agent acting for a signed-in person reads
// the grant owner's own verified employer domains — every verified work-email domain of the owner's
// canonical person, normalized, deduplicated and sorted — through the same `loadOwnEmployerDomains`
// helper and `drizzleOwnEmployerStore` reads the person's own `/api/account/own-employer-domains`
// route uses, always on the grant owner's user id. Domains only, never an address or another
// person's rows; any live grant reads (no scope needed); 404 off; 503 when unavailable; the audit
// event carries only the outcome.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { warmOwnDomainsResponseSchema } from "../shared/warmPathDomains";
import { loadOwnEmployerDomains, type WarmOwnDomainsStore } from "./warmPathDomains";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const READ = "/api/agent/v1/account/own-employer-domains";
const UNAVAILABLE = AGENT_ERROR.ownEmployerDomainsUnavailable;
const verifiedAt = new Date("2026-12-01T00:00:00Z");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "own-domains-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  read: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  store: WarmOwnDomainsStore;
};

function makeApp(options: {
  enabled?: boolean;
  warmEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  noDep?: boolean;
  readResult?: string[] | null;
  readError?: unknown;
  emails?: ReadonlyArray<{ workEmailDomain: string | null; workEmailVerifiedAt: Date | null }>;
  people?: Record<number, number[]>;
} = {}): Harness {
  const userId = options.grant?.userId ?? 7;
  const events: Harness["events"] = [];
  const store = {
    personUserIds: vi.fn(async (id: number) => options.people?.[id] ?? [id]),
    verifiedWorkEmails: vi.fn(async () => options.emails ?? []),
  } satisfies WarmOwnDomainsStore;
  const read = vi.fn(async (id: number): Promise<string[] | null> => {
    if (options.readError) throw options.readError;
    if ("readResult" in options) return options.readResult ?? null;
    return loadOwnEmployerDomains(id, store);
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
  const agentStore = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => user === userId || user === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store: agentStore,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.noDep ? {} : {
      ownEmployerDomains: {
        enabled: () => options.warmEnabled ?? true,
        read: read as unknown as NonNullable<SeekerAgentRouteDeps["ownEmployerDomains"]>["read"],
      },
    }),
  });
  return { app, events, read, findGrantByKeyHash, store };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("loadOwnEmployerDomains (shared by the person route and the agent dep)", () => {
  it("reads the whole canonical person's verified rows only, normalized, once each, in stable order", async () => {
    const people: Record<number, number[]> = { 7: [7, 8] };
    const emails = [
      { workEmailDomain: "WWW.Wipro.com.", workEmailVerifiedAt: verifiedAt },
      { workEmailDomain: "wipro.com", workEmailVerifiedAt: verifiedAt },
      { workEmailDomain: "us.ibm.com", workEmailVerifiedAt: verifiedAt },
      { workEmailDomain: "stripe.com", workEmailVerifiedAt: null },
      { workEmailDomain: null, workEmailVerifiedAt: verifiedAt },
      { workEmailDomain: "localhost", workEmailVerifiedAt: verifiedAt },
    ];
    const store = {
      personUserIds: vi.fn(async (id: number) => people[id] ?? [id]),
      verifiedWorkEmails: vi.fn(async (ids: readonly number[]) => (ids.includes(8) ? emails : [])),
    } satisfies WarmOwnDomainsStore;
    await expect(loadOwnEmployerDomains(7, store)).resolves.toEqual(["us.ibm.com", "wipro.com"]);
    expect(store.personUserIds).toHaveBeenCalledWith(7);
    expect(store.verifiedWorkEmails).toHaveBeenCalledWith([7, 8]);
  });

  it("answers an empty list for a person with no verified work email", async () => {
    const store = {
      personUserIds: vi.fn(async (id: number) => [id]),
      verifiedWorkEmails: vi.fn(async () => [{ workEmailDomain: "acme.com", workEmailVerifiedAt: null }]),
    } satisfies WarmOwnDomainsStore;
    await expect(loadOwnEmployerDomains(7, store)).resolves.toEqual([]);
  });
});

describe(`GET ${READ} (D-443 (2), D-121000)`, () => {
  it("reads the grant owner's own verified domains with any live grant, no send scope needed", async () => {
    const harness = makeApp({ warmEnabled: true, people: { 7: [7, 8] }, emails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }, { workEmailDomain: "beta.io", workEmailVerifiedAt: verifiedAt }] });
    const res = await auth(request(harness.app).get(READ)).set("X-User-Id", "99").query({ userId: 99 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(warmOwnDomainsResponseSchema.parse(res.body)).toEqual({ domains: ["acme.com", "beta.io"] });
    expect(harness.read).toHaveBeenCalledWith(7);
    expect(harness.read).not.toHaveBeenCalledWith(99);
    expect(harness.store.verifiedWorkEmails).toHaveBeenCalledWith([7, 8]);
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.own_employer_domains_read", outcome: "success", userId: 7, grantId: 1, agentName: "own-domains-bot" });
  });

  it("keeps unverified rows, another person's emails and addresses out of the answer", async () => {
    const harness = makeApp({
      people: { 7: [7, 8] },
      emails: [
        { workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt },
        { workEmailDomain: "unverified.example", workEmailVerifiedAt: null },
      ],
    });
    const res = await auth(request(harness.app).get(READ));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ domains: ["acme.com"] });
    expect(JSON.stringify(res.body)).not.toContain("@");
    expect(JSON.stringify(res.body)).not.toContain("unverified.example");
    expect(harness.store.verifiedWorkEmails).toHaveBeenCalledWith([7, 8]);
    expect(harness.store.verifiedWorkEmails).not.toHaveBeenCalledWith([99]);
  });

  it("answers 404 while the agent switch is off, before guard or store work", async () => {
    const harness = makeApp({ enabled: false });
    const res = await auth(request(harness.app).get(READ));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(harness.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(harness.read).not.toHaveBeenCalled();
    expect(harness.store.personUserIds).not.toHaveBeenCalled();
  });

  it("answers 404 while the warm-path switch is off and reads nothing", async () => {
    const harness = makeApp({ warmEnabled: false });
    const res = await auth(request(harness.app).get(READ));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(harness.read).not.toHaveBeenCalled();
    expect(harness.store.personUserIds).not.toHaveBeenCalled();
  });

  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await auth(request(missing.app).get(READ))).status).toBe(401);
    expect(missing.read).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.read).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get(READ))).status).toBe(401);
    expect(revoked.read).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get(READ))).status).toBe(401);
    expect(expired.read).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get(READ))).status).toBe(403);
    expect(paused.read).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const harness = makeApp({ emails: [{ workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await auth(request(harness.app).get(READ))).status).toBe(200);
    const over = await auth(request(harness.app).get(READ));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("answers 503 ownEmployerDomainsUnavailable when the dep is missing and records a failure", async () => {
    const harness = makeApp({ noDep: true });
    const res = await auth(request(harness.app).get(READ));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "own_employer_domains_unavailable"});
    expect(UNAVAILABLE).toBe("We could not check your employer right now. Try again.");
    expect(harness.events.at(-1)).toMatchObject({ action: "agent.own_employer_domains_read", outcome: "failure" });
  });

  it("answers 503 ownEmployerDomainsUnavailable, never an empty list, when the store is unavailable or fails", async () => {
    const down = makeApp({ readResult: null });
    const downRes = await auth(request(down.app).get(READ));
    expect(downRes.status).toBe(503);
    expect(downRes.body).toEqual({ error: UNAVAILABLE, code: "own_employer_domains_unavailable"});
    expect(down.events.at(-1)).toMatchObject({ action: "agent.own_employer_domains_read", outcome: "failure" });

    resetAgentCallWindowsForTest();
    const failing = makeApp({ readError: new Error("db down") });
    const failedRes = await auth(request(failing.app).get(READ));
    expect(failedRes.status).toBe(503);
    expect(failedRes.body).toEqual({ error: UNAVAILABLE, code: "own_employer_domains_unavailable"});
    expect(failing.events.at(-1)).toMatchObject({ action: "agent.own_employer_domains_read", outcome: "failure" });
  });

  it("records outcome-only audit events and never a domain", async () => {
    const harness = makeApp({ emails: [{ workEmailDomain: "secret-employer.example", workEmailVerifiedAt: verifiedAt }, { workEmailDomain: "acme.com", workEmailVerifiedAt: verifiedAt }] });
    const res = await auth(request(harness.app).get(READ));
    expect(res.status).toBe(200);
    expect(harness.events.length).toBeGreaterThanOrEqual(1);
    const serialised = JSON.stringify(harness.events);
    for (const secret of ["secret-employer.example", "acme.com", "@"]) expect(serialised).not.toContain(secret);
    for (const entry of harness.events) {
      expect(entry.action).toBe("agent.own_employer_domains_read");
      expect(Object.keys(entry).sort()).toEqual(["action", "agentName", "grantId", "outcome", "userId"]);
    }
  });

  it("keeps the person's session-only own-employer-domains route off the agent app", async () => {
    const harness = makeApp();
    expect((await auth(request(harness.app).get("/api/account/own-employer-domains"))).status).toBe(404);
  });
});
