// D-443 (2), AGENT-ACT-prep-note (D-700000): an agent holding the grant owner's live key
// reads and sends the grant owner's own optional interview prep note on an accepted referral
// request through the same store, strict contracts, block check, verified work email,
// one-note-per-acceptance idempotency and 30/hour message cap as the person's own
// /api/company-referrals/:requestId/prep-note routes. Any live grant reads; sending needs
// the existing send scope.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { insiderPrepNoteRequestSchema, renderInsiderPrepNote, type InsiderPrepNoteRead, type InsiderPrepNoteSend } from "../shared/insiderPrepNote";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { InsiderPrepNoteError, registerInsiderPrepNoteRoutes } from "./insiderPrepNote";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const REQUEST_ID = 31;
const input = insiderPrepNoteRequestSchema.parse({
  firstScreenFocus: "Discuss a public system design example.",
  highlight: "Highlight the reliability work in your request.",
  publicResourceUrl: "https://engineering.example.com/preparation",
  confidentialityConfirmed: true,
});
const storedNote = { messageId: 901, body: renderInsiderPrepNote(input) };

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "prep-note-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: true,
  autoSend: false, maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type EventRow = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };

function makeApp(options: {
  enabled?: boolean;
  prepEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  allowed?: boolean;
  access?: boolean;
  accessThrows?: boolean;
  readResult?: InsiderPrepNoteRead;
  readError?: unknown;
  sendResult?: InsiderPrepNoteSend;
  sendError?: unknown;
  storeNull?: boolean;
  storeThrows?: boolean;
  omitStoreMethod?: "read" | "send";
  blockedIds?: number[];
  blockedThrows?: boolean;
  omit?: ("block" | "prepNote" | "access" | "store")[];
} = {}) {
  const events: EventRow[] = [];
  const recordEvent = vi.fn(async (row: EventRow) => { events.push(row); });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const read = vi.fn(async (): Promise<InsiderPrepNoteRead> => {
    if (options.readError) throw options.readError;
    return options.readResult ?? { note: null };
  });
  const send = vi.fn(async (): Promise<InsiderPrepNoteSend> => {
    if (options.sendError) throw options.sendError;
    return options.sendResult ?? { note: storedNote, replayed: false };
  });
  const storeFn = vi.fn(async () => {
    if (options.storeThrows) throw new Error("storage offline");
    if (options.storeNull) return null;
    return {
      ...(options.omitStoreMethod === "read" ? {} : { read }),
      ...(options.omitStoreMethod === "send" ? {} : { send }),
    };
  });
  const access = vi.fn(async () => {
    if (options.accessThrows) throw new Error("profile lookup failed");
    return options.access === false ? undefined : { workEmailDomain: "lumen.example", reverifyRequired: false };
  });
  const blocked = vi.fn(async (_userId: number, ids: number[]) => {
    if (options.blockedThrows) throw new Error("userBlocks missing");
    return new Set(ids.filter(id => (options.blockedIds ?? []).includes(id)));
  });
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent,
  } as unknown as SeekerAgentRouteDeps["store"];
  const omit = new Set(options.omit ?? []);
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => (options.allowed ?? true) && userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    ...(omit.has("block") ? {} : { getBlockedReferralRequestIds: blocked }),
    ...(omit.has("prepNote") ? {} : {
      prepNote: {
        ...(omit.has("access") ? {} : { access: access as unknown as NonNullable<SeekerAgentRouteDeps["prepNote"]>["access"] }),
        enabled: () => options.prepEnabled ?? true,
        ...(omit.has("store") ? {} : { store: storeFn as unknown as NonNullable<SeekerAgentRouteDeps["prepNote"]>["store"] }),
      },
    }),
    now: () => NOW.getTime(),
  });
  return { app, events, recordEvent, findGrantByKeyHash, read, send, access, storeFn, blocked };
}

afterEach(() => resetAgentCallWindowsForTest());

const getNote = (app: express.Express, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).get(`/api/agent/v1/requests/${id}/prep-note`).set("Authorization", `Bearer ${key}`);
const postNote = (app: express.Express, body: unknown = input, id: string | number = REQUEST_ID, key = KEY) =>
  request(app).post(`/api/agent/v1/requests/${id}/prep-note`).set("Authorization", `Bearer ${key}`).send(body as object);

describe("agent prep-note routes: switches and grant checks (D-443 (2), AGENT-ACT-prep-note)", () => {
  it("answers 404 with no-store before identity or store work while the agent switch is off on both methods", async () => {
    const h = makeApp({ enabled: false });
    for (const res of [await getNote(h.app), await postNote(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 404 with no-store before identity or store work while INSIDER_PREP_NOTE_ENABLED is off on both methods", async () => {
    const h = makeApp({ prepEnabled: false });
    for (const res of [await getNote(h.app), await postNote(h.app)]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found", code: "not_found"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.access).not.toHaveBeenCalled();
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("refuses missing, invalid, revoked, expired, paused and disallowed grants as sibling agent routes do", async () => {
    const h = makeApp();
    const missing = await request(h.app).get(`/api/agent/v1/requests/${REQUEST_ID}/prep-note`);
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect((await getNote(h.app, REQUEST_ID, "not-a-key")).status).toBe(401);
    expect(h.access).not.toHaveBeenCalled();

    const unknown = makeApp({ grant: undefined });
    const unknownRes = await getNote(unknown.app);
    expect(unknownRes.status).toBe(401);
    expect(unknownRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});

    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - 1000) }) });
    const revokedRes = await getNote(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.access).not.toHaveBeenCalled();

    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1000) }) });
    const expiredRes = await postNote(expired.app);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});
    expect(expired.send).not.toHaveBeenCalled();

    const paused = makeApp({ paused: true });
    const pausedRes = await postNote(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    expect(paused.send).not.toHaveBeenCalled();

    const disallowed = makeApp({ allowed: false });
    const disallowedRes = await getNote(disallowed.app);
    expect(disallowedRes.status).toBe(404);
    expect(disallowedRes.body).toEqual({ error: "Not found", code: "not_found"});
  });

  it("counts calls over the per-grant hourly cap exactly as sibling agent routes do", async () => {
    const h = makeApp();
    for (let call = 0; call < AGENT_HOURLY_CALL_CAP; call += 1) {
      expect((await getNote(h.app)).status, `call ${call + 1}`).toBe(200);
    }
    const over = await getNote(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("GET /api/agent/v1/requests/:requestId/prep-note (D-443 (2), AGENT-ACT-prep-note)", () => {
  it("lets any live grant, including a lookup/draft-only grant, read only the grant owner's own note", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await getNote(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ note: null });
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.blocked).toHaveBeenCalledWith(7, [REQUEST_ID]);
    expect(h.read).toHaveBeenCalledWith(7, REQUEST_ID);
    expect(h.send).not.toHaveBeenCalled();
    const events = h.events.filter(event => event.action === "agent.prep_note_read");
    expect(events).toEqual([expect.objectContaining({ outcome: "success" })]);
    expect(events[0]?.detail).toBeUndefined();
    expect(JSON.stringify(h.events)).not.toContain("messageId");
  });

  it("returns a stored note exactly through insiderPrepNoteReadSchema", async () => {
    const h = makeApp({ readResult: { note: storedNote } });
    const res = await getNote(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ note: storedNote });
    expect(res.body.note.messageId).toBe(901);
    expect(res.body.note.body).toBe(renderInsiderPrepNote(input));
  });

  it("ignores query params and always reads the grant owner's own user id and path request id", async () => {
    const h = makeApp();
    const res = await request(h.app).get(`/api/agent/v1/requests/${REQUEST_ID}/prep-note?userId=99&requestId=88`).set("Authorization", `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.blocked).toHaveBeenCalledWith(7, [REQUEST_ID]);
    expect(h.read).toHaveBeenCalledWith(7, REQUEST_ID);
  });

  it("answers the neutral 404 for a malformed or zero request id before any store work", async () => {
    const h = makeApp();
    for (const bad of ["0", "-2", "abc", "1.5", "01", "2147483648", "12345678901", "99999999999999999999"]) {
      const res = await getNote(h.app, bad);
      expect(res.status, bad).toBe(404);
      expect(res.body, bad).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});
      expect(res.headers["cache-control"], bad).toBe("private, no-store");
    }
    expect(h.access).not.toHaveBeenCalled();
    expect(h.blocked).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_read", outcome: "denied" }));
  });

  it("answers 403 prepNoteUnverified without loading the store when the grant owner has no verified work email", async () => {
    const h = makeApp({ access: false });
    const res = await getNote(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteUnverified, code: "prep_note_unverified"});
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_read", outcome: "denied" }));
  });

  it("runs the block check: a blocked pair answers the neutral 404 and a failed lookup fails closed with 503", async () => {
    const blocked = makeApp({ blockedIds: [REQUEST_ID] });
    const blockedRes = await getNote(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});
    expect(blocked.storeFn).not.toHaveBeenCalled();
    expect(blocked.read).not.toHaveBeenCalled();

    const unavailable = makeApp({ blockedThrows: true });
    const unavailableRes = await getNote(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
    expect(unavailableRes.headers["cache-control"]).toBe("private, no-store");
    expect(unavailable.storeFn).not.toHaveBeenCalled();
    expect(unavailable.read).not.toHaveBeenCalled();
  });

  it("maps the store's not_available to the neutral 404 and any other failure to a typed 503 without driver data", async () => {
    const notAvailable = makeApp({ readError: new InsiderPrepNoteError("not_available") });
    const notAvailableRes = await getNote(notAvailable.app);
    expect(notAvailableRes.status).toBe(404);
    expect(notAvailableRes.body).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});
    expect(notAvailable.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_read", outcome: "denied" }));

    const thrown = makeApp({ readError: new Error("SELECT private_data WHERE token='secret'") });
    const thrownRes = await getNote(thrown.app);
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
    expect(JSON.stringify(thrownRes.body)).not.toMatch(/SELECT|private_data|secret/);
    expect(thrown.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_read", outcome: "failure" }));
  });

  it("answers 503 for a missing dep, missing access or store method, a null store or a store load throw", async () => {
    for (const h of [
      makeApp({ omit: ["prepNote"] }),
      makeApp({ omit: ["access"] }),
      makeApp({ omit: ["store"] }),
      makeApp({ omitStoreMethod: "read" }),
      makeApp({ storeNull: true }),
      makeApp({ storeThrows: true }),
      makeApp({ omit: ["block"] }),
      makeApp({ accessThrows: true }),
    ]) {
      const res = await getNote(h.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
      expect(h.read).not.toHaveBeenCalled();
    }
  });
});

describe("POST /api/agent/v1/requests/:requestId/prep-note (D-443 (2), AGENT-ACT-prep-note)", () => {
  it("refuses a grant without the send scope with 403 prepNoteScope without touching the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await postNote(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteScope, code: "prep_note_scope"});
    expect(h.access).not.toHaveBeenCalled();
    expect(h.blocked).not.toHaveBeenCalled();
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_sent", outcome: "denied" }));
  });

  it("sends one note with the strict parsed body, answers 201 replayed false and audits only the outcome and replay flag", async () => {
    const h = makeApp();
    const res = await postNote(h.app, { firstScreenFocus: "  Discuss a public system design example.  ", highlight: input.highlight, confidentialityConfirmed: true });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.blocked).toHaveBeenCalledWith(7, [REQUEST_ID]);
    expect(h.send).toHaveBeenCalledWith(7, REQUEST_ID, {
      firstScreenFocus: "Discuss a public system design example.",
      highlight: input.highlight,
      publicResourceUrl: null,
      confidentialityConfirmed: true,
    });
    expect(res.body).toEqual({ note: storedNote, replayed: false });
    const sent = h.events.filter(event => event.action === "agent.prep_note_sent");
    expect(sent).toEqual([expect.objectContaining({ outcome: "success" })]);
    expect(sent[0]?.detail).toBe("replayed false");
    const serialized = JSON.stringify(h.events);
    expect(serialized).not.toContain("Discuss a public system design example.");
    expect(serialized).not.toContain("Highlight the reliability work");
    expect(serialized).not.toContain("engineering.example.com");
    expect(serialized).not.toContain("messageId");
    expect(serialized).not.toContain(String(storedNote.messageId));
  });

  it("replays the identical note as 200 replayed true", async () => {
    const h = makeApp({ sendResult: { note: storedNote, replayed: true } });
    const res = await postNote(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ note: storedNote, replayed: true });
    expect(h.send).toHaveBeenCalledWith(7, REQUEST_ID, input);
    const sent = h.events.filter(event => event.action === "agent.prep_note_sent");
    expect(sent[0]?.detail).toBe("replayed true");
  });

  it("ignores query params and always sends as the grant owner's own id", async () => {
    const h = makeApp();
    const res = await request(h.app).post(`/api/agent/v1/requests/${REQUEST_ID}/prep-note?userId=99`).set("Authorization", `Bearer ${KEY}`).send(input);
    expect(res.status).toBe(201);
    expect(h.access).toHaveBeenCalledWith(7);
    expect(h.send).toHaveBeenCalledWith(7, REQUEST_ID, input);
  });

  it("answers the neutral 404 for a malformed or zero request id before parsing the body", async () => {
    const h = makeApp();
    for (const bad of ["0", "-2", "abc", "1.5", "01", "12345678901"]) {
      const res = await postNote(h.app, { bad: true }, bad);
      expect(res.status, bad).toBe(404);
      expect(res.body, bad).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});
    }
    expect(h.access).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("rejects every invalid body with 400 prepNoteInvalid without calling the access check or store", async () => {
    const h = makeApp();
    const invalid: unknown[] = [
      { ...input, recipientId: 77 },
      { ...input, firstScreenFocus: "   " },
      { ...input, highlight: "x".repeat(601) },
      { ...input, firstScreenFocus: "<b>bold</b>" },
      { ...input, highlight: "control \u0007 character" },
      { ...input, publicResourceUrl: "http://engineering.example.com/preparation" },
      { ...input, publicResourceUrl: "https://user:pass@engineering.example.com/preparation" },
      { ...input, publicResourceUrl: "https://localhost/preparation" },
      { ...input, confidentialityConfirmed: false },
      { firstScreenFocus: input.firstScreenFocus, highlight: input.highlight },
    ];
    for (const body of invalid) {
      const res = await postNote(h.app, body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteInvalid, code: "prep_note_invalid"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.access).not.toHaveBeenCalled();
    expect(h.blocked).not.toHaveBeenCalled();
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_sent", outcome: "denied" }));
  });

  it("answers 403 prepNoteUnverified when the grant owner has no verified work email and never calls the store", async () => {
    const h = makeApp({ access: false });
    const res = await postNote(h.app);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteUnverified, code: "prep_note_unverified"});
    expect(h.blocked).not.toHaveBeenCalled();
    expect(h.storeFn).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("runs the block check: a blocked pair answers the neutral 404 and a failed lookup fails closed with 503", async () => {
    const blocked = makeApp({ blockedIds: [REQUEST_ID] });
    const blockedRes = await postNote(blocked.app);
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});
    expect(blocked.storeFn).not.toHaveBeenCalled();
    expect(blocked.send).not.toHaveBeenCalled();

    const unavailable = makeApp({ blockedThrows: true });
    const unavailableRes = await postNote(unavailable.app);
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
    expect(unavailable.storeFn).not.toHaveBeenCalled();
    expect(unavailable.send).not.toHaveBeenCalled();
  });

  it("maps the store's typed errors and unexpected failures to the exact statuses", async () => {
    const already = makeApp({ sendError: new InsiderPrepNoteError("already_sent") });
    const alreadyRes = await postNote(already.app);
    expect(alreadyRes.status).toBe(409);
    expect(alreadyRes.body).toEqual({ error: AGENT_ERROR.prepNoteAlreadySent, code: "prep_note_already_sent"});
    expect(already.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_sent", outcome: "denied" }));

    const limited = makeApp({ sendError: new InsiderPrepNoteError("rate_limited") });
    const limitedRes = await postNote(limited.app);
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body).toEqual({ error: AGENT_ERROR.prepNoteRateLimited, code: "prep_note_rate_limited"});
    expect(limitedRes.headers["retry-after"]).toBe("3600");

    const notAvailable = makeApp({ sendError: new InsiderPrepNoteError("not_available") });
    const notAvailableRes = await postNote(notAvailable.app);
    expect(notAvailableRes.status).toBe(404);
    expect(notAvailableRes.body).toEqual({ error: AGENT_ERROR.prepNoteNotAvailable, code: "prep_note_not_available"});

    const thrown = makeApp({ sendError: new Error("SELECT private_data WHERE token='secret'") });
    const thrownRes = await postNote(thrown.app);
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
    expect(JSON.stringify(thrownRes.body)).not.toMatch(/SELECT|private_data|secret/);
    expect(thrown.events).toContainEqual(expect.objectContaining({ action: "agent.prep_note_sent", outcome: "failure" }));
  });

  it("answers 503 for a missing dep, missing access or send method, a null store or a store load throw", async () => {
    for (const h of [
      makeApp({ omit: ["prepNote"] }),
      makeApp({ omit: ["access"] }),
      makeApp({ omit: ["store"] }),
      makeApp({ omitStoreMethod: "send" }),
      makeApp({ storeNull: true }),
      makeApp({ storeThrows: true }),
      makeApp({ omit: ["block"] }),
      makeApp({ accessThrows: true }),
    ]) {
      const res = await postNote(h.app);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: AGENT_ERROR.prepNoteUnavailable, code: "prep_note_unavailable"});
      expect(h.send).not.toHaveBeenCalled();
    }
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const h = makeApp();
    let nextId = 100;
    h.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let call = 0; call < 30; call += 1) expect((await postNote(h.app)).status, `call ${call + 1}`).toBe(201);
    const over = await postNote(h.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person prep-note routes stay session-only and unchanged (D-700000)", () => {
  it("keeps GET/POST /api/company-referrals/:requestId/prep-note refusing an agent Bearer key with 401 sign_in_required", async () => {
    const app = express();
    app.use(express.json());
    registerInsiderPrepNoteRoutes(app, {
      resolveIdentity: async () => undefined,
      enabled: () => true,
      store: async () => null,
    });
    const path = `/api/company-referrals/${REQUEST_ID}/prep-note`;
    const getRes = await request(app).get(path).set("Authorization", `Bearer ${KEY}`);
    expect(getRes.status).toBe(401);
    expect(getRes.body).toEqual({ code: "sign_in_required", error: "Sign in with your work email to continue." });
    expect(getRes.headers["cache-control"]).toBe("private, no-store");
    const postRes = await request(app).post(path).set("Authorization", `Bearer ${KEY}`).set("Sec-Fetch-Site", "same-origin").send(input);
    expect(postRes.status).toBe(401);
    expect(postRes.body).toEqual({ code: "sign_in_required", error: "Sign in with your work email to continue." });
  });

  it("adds no other prep-note agent method or sub-route", async () => {
    const h = makeApp();
    const base = `/api/agent/v1/requests/${REQUEST_ID}/prep-note`;
    for (const res of [
      await request(h.app).put(base).set("Authorization", `Bearer ${KEY}`).send(input),
      await request(h.app).delete(base).set("Authorization", `Bearer ${KEY}`),
      await request(h.app).get(`${base}/extra`).set("Authorization", `Bearer ${KEY}`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect(h.send).not.toHaveBeenCalled();
  });
});
