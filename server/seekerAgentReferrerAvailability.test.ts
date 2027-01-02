// AGENT-ACT-referrer-availability (D-443 (2), D-1200000): an agent acting for a verified referrer
// opens the grant owner's own referral capacity at their verified company through the grant surface —
// the same verified work email, `openCompanyReferralAvailability` store, 1-3 slot rule, oldest-first
// hand-over, D-034 charge at first visibility and slot-opened alert the person's
// POST /api/company-referrals/availability/open route uses, always on the grant owner's own id.
// Requires the `send` scope and a verified work email; the audit event carries only the outcome.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerAvailabilityRequestSchema, agentReferrerAvailabilityResponseSchema,
} from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const ROUTE = "/api/agent/v1/referrer/availability/open";
const ACTION = "agent.referrer_availability_opened";
const SCOPE = AGENT_ERROR.referrerAvailabilityScope;
const UNVERIFIED = AGENT_ERROR.referrerAvailabilityUnverified;
const SLOTS = AGENT_ERROR.referrerAvailabilitySlots;
const UNAVAILABLE = AGENT_ERROR.referrerAvailabilityUnavailable;

const AVAILABILITY = {
  companyDomain: "acme.com",
  requestedSlotCount: 1,
  allocatedRequestIds: [42],
  allocatedCount: 1,
};
const EMPTY_AVAILABILITY = { companyDomain: "acme.com", requestedSlotCount: 3, allocatedRequestIds: [], allocatedCount: 0 };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "availability-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string };
type Harness = {
  app: express.Express;
  events: Event[];
  access: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  alertRecipients: ReturnType<typeof vi.fn>;
  sendAlert: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  access?: { workEmailDomain: string } | null;
  accessError?: unknown;
  openResult?: typeof AVAILABILITY;
  openError?: unknown;
  recipients?: Array<{ email: string; companyDomain: string }>;
  recipientsError?: unknown;
  alertResult?: { sent: boolean; reason: string };
  alertError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Event[] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return "access" in options ? options.access : { workEmailDomain: "acme.com" };
  });
  const open = vi.fn(async (_userId: number, _input: { slotCount?: number }) => {
    if (options.openError) throw options.openError;
    return options.openResult ?? AVAILABILITY;
  });
  const alertRecipients = vi.fn(async (_userId: number, _ids: number[]) => {
    if (options.recipientsError) throw options.recipientsError;
    return options.recipients ?? [{ email: "seeker@example.com", companyDomain: "acme.com" }];
  });
  const sendAlert = vi.fn(async (_input: { to: string; companyDomain: string; requestsUrl: string }) => {
    if (options.alertError) throw options.alertError;
    return options.alertResult ?? { sent: true, reason: "sent" };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => user === userId || user === 7,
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
    ...(options.noDep ? {} : {
      referrerAvailability: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerAvailability"]>["access"],
        open: open as unknown as NonNullable<SeekerAgentRouteDeps["referrerAvailability"]>["open"],
        alertRecipients: alertRecipients as unknown as NonNullable<SeekerAgentRouteDeps["referrerAvailability"]>["alertRecipients"],
        sendAlert: sendAlert as unknown as NonNullable<SeekerAgentRouteDeps["referrerAvailability"]>["sendAlert"],
      },
    }),
  });
  return { app, events, access, open, alertRecipients, sendAlert, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); });

const post = (app: express.Express, body: unknown = {}, token = KEY) => request(app).post(ROUTE).set("Authorization", `Bearer ${token}`).send(body as object);

describe("shared agent referrer availability contract (D-443 (2), D-1200000)", () => {
  it("parses the strict request and response shapes and has typed sentences", () => {
    expect(agentReferrerAvailabilityRequestSchema.parse({})).toEqual({});
    expect(agentReferrerAvailabilityRequestSchema.parse({ slotCount: 1 })).toEqual({ slotCount: 1 });
    expect(agentReferrerAvailabilityRequestSchema.parse({ slotCount: 3 })).toEqual({ slotCount: 3 });
    for (const bad of [{ slotCount: 0 }, { slotCount: 4 }, { slotCount: 1.5 }, { slotCount: "1" }, { slotCount: null }, { userId: 9 }, { extra: true }]) {
      expect(agentReferrerAvailabilityRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(agentReferrerAvailabilityResponseSchema.parse({ availability: AVAILABILITY })).toEqual({ availability: AVAILABILITY });
    expect(agentReferrerAvailabilityResponseSchema.parse({ availability: EMPTY_AVAILABILITY })).toEqual({ availability: EMPTY_AVAILABILITY });
    for (const bad of [
      { availability: { ...AVAILABILITY, extra: 1 } },
      { availability: { ...AVAILABILITY, requestedSlotCount: 0 } },
      { availability: { ...AVAILABILITY, allocatedCount: 4 } },
      { availability: { ...AVAILABILITY, allocatedRequestIds: [0] } },
      { availability: { ...AVAILABILITY, seekerEmail: "a@b.com" } },
      { ...AVAILABILITY },
    ]) {
      expect(agentReferrerAvailabilityResponseSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(SCOPE).toBe("This agent cannot open referral capacity");
    expect(UNVERIFIED).toBe("Verify your work email to open referral capacity");
    expect(SLOTS).toBe("Open between one and three real referral slots");
    expect(UNAVAILABLE).toBe("Opening referral capacity is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer availability switches and auth refusals (D-443 (2), D-1200000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await post(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.open).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await post(missing.app)).status).toBe(401);
    expect(missing.access).not.toHaveBeenCalled();
    expect(missing.open).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(ROUTE).set("Authorization", "Bearer nope").send({})).status).toBe(401);
    expect(bad.access).not.toHaveBeenCalled();
    expect(bad.open).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await post(revoked.app)).status).toBe(401);
    expect(revoked.access).not.toHaveBeenCalled();
    expect(revoked.open).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await post(expired.app)).status).toBe(401);
    expect(expired.open).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await post(paused.app)).status).toBe(403);
    expect(paused.open).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp({ openResult: EMPTY_AVAILABILITY });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await post(app.app)).status).toBe(200);
    const over = await post(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("POST /api/agent/v1/referrer/availability/open (D-443 (2), D-1200000)", () => {
  it("needs the send scope and never touches access or the open service without it", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await post(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: SCOPE, code: "referrer_availability_scope"});
    expect(app.access).not.toHaveBeenCalled();
    expect(app.open).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 403 typed and never opens when the work email is unverified", async () => {
    const app = makeApp({ access: null });
    const res = await post(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_availability_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.open).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
  });

  it("answers 503 typed when the access check fails, never calling the open service", async () => {
    const app = makeApp({ accessError: new Error("Database unavailable") });
    const res = await post(app.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_availability_unavailable"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.open).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure", userId: 7, grantId: 1 }));
  });

  it("answers 400 typed for a malformed or out-of-range slot count without calling the open service", async () => {
    for (const body of [{ slotCount: 0 }, { slotCount: 4 }, { slotCount: 1.5 }, { slotCount: "1" }, { slotCount: null }, { userId: 9 }, { extra: true }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await post(app.app, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: SLOTS, code: "referrer_availability_slots"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.open).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied", userId: 7, grantId: 1 }));
    }
  });

  it("always opens the grant owner's own capacity, passing the requested slot count or the service's own default", async () => {
    const omitted = makeApp({ userId: 9, grant: grantFor({ userId: 9 }), openResult: EMPTY_AVAILABILITY });
    const res1 = await post(omitted.app, {});
    expect(res1.status).toBe(200);
    expect(omitted.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(omitted.open).toHaveBeenCalledExactlyOnceWith(9, {});

    resetAgentCallWindowsForTest();
    const three = makeApp({ openResult: { ...AVAILABILITY, requestedSlotCount: 3, allocatedCount: 1 } });
    const res2 = await post(three.app, { slotCount: 3 });
    expect(res2.status).toBe(200);
    expect(three.open).toHaveBeenCalledExactlyOnceWith(7, { slotCount: 3 });
  });

  it("answers the strict availability view, sends one slot-opened alert per recipient and records outcome-only audit", async () => {
    const app = makeApp({ recipients: [{ email: "a@example.com", companyDomain: "acme.com" }, { email: "b@example.com", companyDomain: "acme.com" }] });
    const res = await post(app.app, { slotCount: 1 });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ availability: AVAILABILITY });
    expect(agentReferrerAvailabilityResponseSchema.parse(res.body)).toEqual(res.body);
    expect(app.alertRecipients).toHaveBeenCalledExactlyOnceWith(7, [42]);
    expect(app.sendAlert).toHaveBeenCalledTimes(2);
    expect(app.sendAlert.mock.calls[0]?.[0]).toMatchObject({ to: "a@example.com", companyDomain: "acme.com" });
    expect(app.sendAlert.mock.calls[0]?.[0]?.requestsUrl).toMatch(/\/requests$/);
    expect(app.sendAlert.mock.calls[1]?.[0]).toMatchObject({ to: "b@example.com", companyDomain: "acme.com" });
    expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|example\.com|42|allocated|slotCount|companyDomain|requestIds|seeker/i);
  });

  it("sends no alert on an empty allocation and records only the open outcome", async () => {
    const app = makeApp({ openResult: EMPTY_AVAILABILITY });
    const res = await post(app.app, { slotCount: 3 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ availability: EMPTY_AVAILABILITY });
    expect(app.alertRecipients).not.toHaveBeenCalled();
    expect(app.sendAlert).not.toHaveBeenCalled();
    expect(app.events.filter(item => item.action === ACTION)).toHaveLength(1);
  });

  it("records a failed or thrown alert send and still answers 200 with the open result", async () => {
    for (const options of [{ alertResult: { sent: false, reason: "suppressed" } }, { alertError: new Error("provider down") }, { recipientsError: new Error("Database unavailable") }]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await post(app.app);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ availability: AVAILABILITY });
      expect(app.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "success", userId: 7, grantId: 1 }));
      expect(app.events.some(item => item.action !== ACTION && item.outcome === "failure")).toBe(true);
      expect(JSON.stringify(app.events)).not.toMatch(/acme\.com|example\.com|42|provider down|suppressed|Database unavailable/);
    }
  });

  it("maps the service's verify-email refusal to 403 and another refusal to 409 with its own sentence", async () => {
    const unverified = makeApp({ openError: new Error("Verify your company email before opening referral capacity") });
    const res1 = await post(unverified.app);
    expect(res1.status).toBe(403);
    expect(res1.headers["cache-control"]).toBe("private, no-store");
    expect(res1.body).toEqual({ error: "Verify your company email before opening referral capacity", code: "referrer_availability_unverified"});
    expect(unverified.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied" }));

    resetAgentCallWindowsForTest();
    const refused = makeApp({ openError: new Error("Your company has no waiting requests to open") });
    const res2 = await post(refused.app);
    expect(res2.status).toBe(409);
    expect(res2.body).toEqual({ error: "Your company has no waiting requests to open", code: "referrer_availability_conflict" });
    expect(refused.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "denied" }));
  });

  it("answers 503 typed when the dep is not wired or the open store throws a store failure", async () => {
    const unwired = makeApp({ noDep: true });
    const res1 = await post(unwired.app);
    expect(res1.status).toBe(503);
    expect(res1.headers["cache-control"]).toBe("private, no-store");
    expect(res1.body).toEqual({ error: UNAVAILABLE, code: "referrer_availability_unavailable"});
    expect(unwired.access).not.toHaveBeenCalled();
    expect(unwired.open).not.toHaveBeenCalled();
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure" }));

    resetAgentCallWindowsForTest();
    const down = makeApp({ openError: new Error("Database unavailable") });
    const res2 = await post(down.app);
    expect(res2.status).toBe(503);
    expect(res2.body).toEqual({ error: UNAVAILABLE, code: "referrer_availability_unavailable"});
    expect(down.events).toContainEqual(expect.objectContaining({ action: ACTION, outcome: "failure" }));
  });
});
