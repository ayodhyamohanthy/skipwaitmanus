// AGENT-ACT-pitch-card (D-49000): agents read only their grant owner's shaped
// profile facts; a pitch card itself remains on the person's device.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pitchCardPrefillResponseSchema, type PitchCardPrefill } from "../shared/pitchCard";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { loadPitchCardPrefill, shapePitchCardPrefill, type ProfilePrefillRow } from "./pitchCardRoutes";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T00:00:00.000Z");
const KEY = "swa_" + "a".repeat(64);
const PATH = "/api/agent/v1/pitch-card";
const EMPTY: PitchCardPrefill = { skills: [], currentCompany: null, targetRoles: [], location: null };
const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: false, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + 3_600_000), revokedAt: null, lastUsedAt: null, createdAt: NOW, ...overrides,
});

type Event = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };
function makeApp(options: {
  enabled?: boolean; grant?: GrantRow | undefined; paused?: boolean;
  wired?: boolean; row?: ProfilePrefillRow; prefill?: unknown; error?: Error;
} = {}) {
  const events: Event[] = [];
  const read = vi.fn(async (_userId: number) => {
    if (options.error) throw options.error;
    return "prefill" in options ? options.prefill as PitchCardPrefill : shapePitchCardPrefill(options.row);
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const resolveIdentity = vi.fn(async () => ({ account: { id: 999 } }));
  const store = {
    findGrantByKeyHash, touchLastUsed: async () => undefined, isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Event) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true, allowedUser: id => id === 7, resolveIdentity, store,
    listCompanies: async () => [], prices: async () => ({}) as never, quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined, listResumes: async () => [], listRequests: async () => [],
    notifySendRequest: async () => undefined, now: () => NOW.getTime(),
    ...(options.wired === false ? {} : { pitchCard: { read } }),
  });
  return { app, events, read, findGrantByKeyHash, resolveIdentity };
}
const readCard = (app: express.Express, path = PATH) => request(app).get(path).set("Authorization", `Bearer ${KEY}`);
afterEach(() => resetAgentCallWindowsForTest());

describe("GET /api/agent/v1/pitch-card (D-49000)", () => {
  it("wires the agent dependency to the person's single profile loader", () => {
    expect(createSeekerAgentSourceDeps().pitchCard?.read).toBe(loadPitchCardPrefill);
  });

  it("answers 404 with the switch off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    expect((await readCard(h.app)).status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("keeps the disabled route at 404 beyond the route limit without identity or store work", async () => {
    const h = makeApp({ enabled: false });
    for (let i = 0; i < 61; i += 1) {
      expect((await readCard(h.app)).status).toBe(404);
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it.each([
    { name: "lookup-only", canLookup: true, canDraft: false, canSend: false },
    { name: "draft-only", canLookup: false, canDraft: true, canSend: false },
    { name: "send", canLookup: false, canDraft: false, canSend: true },
  ])("lets a live $name grant read only its owner's prefill, ignoring query user ids", async ({ name: _name, ...scope }) => {
    const h = makeApp({ grant: grantFor(scope), row: { skills: "TypeScript, SQL", company: "Acme", openTo: '["Engineer"]', location: "Pune" } });
    const res = await readCard(h.app, PATH + "?userId=999");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(pitchCardPrefillResponseSchema.parse(res.body)).toEqual({ prefill: { skills: ["TypeScript", "SQL"], currentCompany: "Acme", targetRoles: ["Engineer"], location: "Pune" } });
    expect(h.read).toHaveBeenCalledExactlyOnceWith(7);
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.pitch_card_read", outcome: "success", userId: 7, grantId: 1 })]);
    expect(h.events[0].detail).toBeUndefined();
  });

  it("uses the person's shaping rules for split/deduped skills, parsed roles, city fallback and rejected markup/control characters", async () => {
    const h = makeApp({ row: { skills: "TypeScript, Go; typescript\nSQL, <b>secret</b>, \u0007", company: "<b>Acme</b>", openTo: '["Engineer","engineer","<i>unsafe</i>",7]', location: "\u0007", searchCity: " Pune " } });
    const res = await readCard(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ prefill: { skills: ["TypeScript", "Go", "SQL"], currentCompany: null, targetRoles: ["Engineer"], location: "Pune" } });
  });

  it("leaves a missing profile empty", async () => {
    const h = makeApp();
    const res = await readCard(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ prefill: EMPTY });
  });

  it.each([
    { wired: false },
    { error: new Error("private database detail must not leak") },
    { prefill: { ...EMPTY, userId: 999, email: "private@example.com", handle: "private-handle" } },
    { prefill: { ...EMPTY, skills: ["<b>unsafe</b>"] } },
  ])("fails closed with a plain 503 for an unwired, failed or invalid store: %j", async options => {
    const h = makeApp(options);
    const res = await readCard(h.app);
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: AGENT_ERROR.pitchCardUnavailable, code: "pitch_card_unavailable"});
    expect(h.events).toEqual([expect.objectContaining({ action: "agent.pitch_card_read", outcome: "failure", userId: 7, grantId: 1 })]);
    expect(h.events[0].detail).toBeUndefined();
  });

  it("never puts returned profile facts in its audit detail", async () => {
    const h = makeApp({ row: { skills: "SECRET_SKILL", company: "SECRET_COMPANY", openTo: '["SECRET_ROLE"]', location: "SECRET_PLACE" } });
    expect((await readCard(h.app)).status).toBe(200);
    expect(JSON.stringify(h.events)).not.toContain("SECRET_");
    expect(h.events[0].detail).toBeUndefined();
  });

  it("has no write method for a device-only card", async () => {
    const h = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      expect((await request(h.app)[method](PATH).set("Authorization", `Bearer ${KEY}`).send({})).status).toBe(404);
    }
    expect(h.read).not.toHaveBeenCalled();
  });

  it("applies the 60-per-minute route limit with no-store and Retry-After", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 60; i += 1) expect((await readCard(h.app)).status).toBe(200);
    const res = await readCard(h.app);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers["retry-after"]).toBeDefined();
    expect(h.read).toHaveBeenCalledTimes(60);
  });

  it.each([
    { name: "unknown", grant: undefined },
    { name: "revoked", grant: grantFor({ revokedAt: NOW }) },
    { name: "expired", grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) },
  ])("refuses a $name key before profile access", async ({ name: _name, grant }) => {
    const h = makeApp({ grant });
    const res = await readCard(h.app);
    expect(res.status).toBe(401);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.read).not.toHaveBeenCalled();
  });

  it("refuses missing and malformed keys without a grant lookup or profile access", async () => {
    const h = makeApp();
    expect((await request(h.app).get(PATH)).status).toBe(401);
    expect((await request(h.app).get(PATH).set("Authorization", "Bearer malformed")).status).toBe(401);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
  });

  it("honours pause-all before reading profile facts", async () => {
    const h = makeApp({ paused: true });
    expect((await readCard(h.app)).status).toBe(403);
    expect(h.read).not.toHaveBeenCalled();
  });
});
