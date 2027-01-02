// AGENT-ACT-referral-drives (D-443 (2), D-87000): an agent acting for a verified employee
// lists and reads public referral drives and, with the `send` scope, publishes, co-hosts and
// closes them through the same `createReferralDriveStore` methods, `shared/referralDrives.ts`
// contracts and REFERRAL_DRIVES_ENABLED switch the person's own `/api/drives*` routes use.
// Any live grant reads; every write needs `send`; audit events name only the action and outcome.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR } from "../shared/seekerAgents";
import {
  publicReferralDriveSchema, publicReferralDrivesResponseSchema,
  type PublicReferralDrive, type ReferralDriveCreate,
} from "../shared/referralDrives";
import type { ReferralDriveCloseResult, ReferralDriveJoinResult, ReferralDrivePublishResult } from "./referralDrivesStore";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:10:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "e".repeat(64);
const SLUG = "AbCdEfGhIjKlMnOpQrStUv";
const PUBLISHED = "2026-12-30T08:00:00.000Z";
const EXPIRES = new Date(Date.parse(PUBLISHED) + 30 * 24 * 60 * 60 * 1000).toISOString();
const DRIVE: PublicReferralDrive = {
  slug: SLUG, companyDomain: "acme.com", companyName: "Acme Example", companyInitials: "AE",
  employeeVerified: true, title: "Platform team hiring",
  teamSummary: "Our platform team is hiring backend engineers.",
  roles: [{ id: 101, position: 1, title: "Senior Backend Engineer", provenance: "employee_shared", roleUrl: null }],
  createdAt: PUBLISHED, publishedAt: PUBLISHED, expiresAt: EXPIRES,
};
const CREATE: ReferralDriveCreate = {
  title: "Platform team hiring",
  teamSummary: "Our platform team is hiring backend engineers.",
  roles: [{ title: "Senior Backend Engineer", provenance: "employee_shared", roleUrl: null }],
  publishAttestation: true,
  idempotencyKey: "123e4567-e89b-42d3-a456-426614174000",
};
const LIST = "/api/agent/v1/drives";
const READ = `/api/agent/v1/drives/${SLUG}`;
const PUBLISH = "/api/agent/v1/drives";
const CO_HOST = "/api/agent/v1/drives/co-host";
const CLOSE = `/api/agent/v1/drives/${SLUG}/close`;
const SCOPE = AGENT_ERROR.referralDriveScope;
const INVALID = AGENT_ERROR.referralDriveInvalid;
const VERIFIED_ONLY = AGENT_ERROR.referralDriveVerifiedOnly;
const CONFLICT = AGENT_ERROR.referralDriveConflict;
const NOT_FOUND = AGENT_ERROR.referralDriveNotFound;
const UNAVAILABLE = AGENT_ERROR.referralDriveUnavailable;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "drive-bot", keyPrefix: "swa_eeee", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  listPublic: ReturnType<typeof vi.fn>;
  readPublic: ReturnType<typeof vi.fn>;
  publish: ReturnType<typeof vi.fn>;
  joinCoHost: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  drivesEnabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  listResult?: PublicReferralDrive[];
  listError?: unknown;
  readResult?: PublicReferralDrive | null;
  readError?: unknown;
  publishResult?: ReferralDrivePublishResult;
  publishError?: unknown;
  joinResult?: ReferralDriveJoinResult;
  joinError?: unknown;
  closeResult?: ReferralDriveCloseResult;
  closeError?: unknown;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const listPublic = vi.fn(async (_now: Date): Promise<PublicReferralDrive[]> => {
    if (options.listError) throw options.listError;
    return "listResult" in options ? (options.listResult ?? []) : [DRIVE];
  });
  const readPublic = vi.fn(async (_slug: string, _now: Date): Promise<PublicReferralDrive | null> => {
    if (options.readError) throw options.readError;
    return "readResult" in options ? (options.readResult ?? null) : DRIVE;
  });
  const publish = vi.fn(async (_userId: number, _input: ReferralDriveCreate, _now: Date): Promise<ReferralDrivePublishResult> => {
    if (options.publishError) throw options.publishError;
    return options.publishResult ?? { ok: true, replayed: false, drive: DRIVE };
  });
  const joinCoHost = vi.fn(async (_userId: number, _slug: string, _now: Date): Promise<ReferralDriveJoinResult> => {
    if (options.joinError) throw options.joinError;
    return options.joinResult ?? { ok: true, already: false };
  });
  const close = vi.fn(async (_userId: number, _slug: string, _now: Date, _role?: string | null): Promise<ReferralDriveCloseResult> => {
    if (options.closeError) throw options.closeError;
    return options.closeResult ?? { ok: true, alreadyClosed: false };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId, canSend: true })));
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
      referralDrives: {
        enabled: () => options.drivesEnabled ?? true,
        listPublic: listPublic as unknown as NonNullable<SeekerAgentRouteDeps["referralDrives"]>["listPublic"],
        readPublic: readPublic as unknown as NonNullable<SeekerAgentRouteDeps["referralDrives"]>["readPublic"],
        publish: publish as unknown as NonNullable<SeekerAgentRouteDeps["referralDrives"]>["publish"],
        joinCoHost: joinCoHost as unknown as NonNullable<SeekerAgentRouteDeps["referralDrives"]>["joinCoHost"],
        close: close as unknown as NonNullable<SeekerAgentRouteDeps["referralDrives"]>["close"],
      },
    }),
  });
  return { app, events, listPublic, readPublic, publish, joinCoHost, close, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const listRequest = (app: express.Express) => auth(request(app).get(LIST));
const readRequest = (app: express.Express) => auth(request(app).get(READ));
const publishRequest = (app: express.Express, body: unknown = CREATE) => auth(request(app).post(PUBLISH)).send(body as object);
const coHostRequest = (app: express.Express, body: unknown = { slug: SLUG }) => auth(request(app).post(CO_HOST)).send(body as object);
const closeRequest = (app: express.Express, path = CLOSE) => auth(request(app).post(path)).send({});

describe("AGENT-ACT-referral-drives switches and keys (D-443 (2), D-87000)", () => {
  it("answers 404 on every route when the agent switch or the drives switch is off, before identity or store work", async () => {
    for (const options of [{ enabled: false }, { drivesEnabled: false }]) {
      const h = makeApp(options);
      expect((await listRequest(h.app)).status).toBe(404);
      expect((await readRequest(h.app)).status).toBe(404);
      expect((await publishRequest(h.app)).status).toBe(404);
      expect((await coHostRequest(h.app)).status).toBe(404);
      expect((await closeRequest(h.app)).status).toBe(404);
      expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
      expect(h.listPublic).not.toHaveBeenCalled();
      expect(h.readPublic).not.toHaveBeenCalled();
      expect(h.publish).not.toHaveBeenCalled();
      expect(h.joinCoHost).not.toHaveBeenCalled();
      expect(h.close).not.toHaveBeenCalled();
    }
  });

  it("refuses missing, invalid, revoked and expired keys with 401", async () => {
    expect((await request(makeApp().app).get(LIST)).status).toBe(401);
    expect((await auth(request(makeApp({ grant: undefined }).app).get(LIST))).status).toBe(401);
    const revoked = makeApp({ grant: grantFor({ revokedAt: new Date(NOW.getTime() - HOUR) }) });
    expect((await listRequest(revoked.app)).status).toBe(401);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await listRequest(expired.app)).status).toBe(401);
    expect((await readRequest(expired.app)).status).toBe(401);
  });

  it("lets any live grant list and read public drives with the strict shared shapes", async () => {
    for (const canSend of [false, true]) {
      const h = makeApp({ grant: grantFor({ canSend }) });
      const list = await listRequest(h.app);
      expect(list.status).toBe(200);
      expect(publicReferralDrivesResponseSchema.parse(list.body)).toEqual({ drives: [DRIVE] });
      expect(list.headers["cache-control"]).toBe("private, no-store");
      const read = await readRequest(h.app);
      expect(read.status).toBe(200);
      expect(publicReferralDriveSchema.parse(read.body)).toEqual(DRIVE);
      expect(read.headers["cache-control"]).toBe("private, no-store");
      expect(h.listPublic).toHaveBeenCalledWith(NOW);
      expect(h.readPublic).toHaveBeenCalledWith(SLUG, NOW);
    }
  });

  it("answers 404 for an unknown or malformed slug and 503 when the list or read store fails", async () => {
    const missing = makeApp({ readResult: null });
    const notFound = await readRequest(missing.app);
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({ error: NOT_FOUND, code: "referral_drive_not_found"});
    const short = makeApp();
    const malformed = await auth(request(short.app).get("/api/agent/v1/drives/short"));
    expect(malformed.status).toBe(404);
    expect(malformed.body).toEqual({ error: NOT_FOUND, code: "referral_drive_not_found"});
    expect(short.readPublic).not.toHaveBeenCalled();
    const failing = makeApp({ listError: new Error("db down"), readError: new Error("db down") });
    expect((await listRequest(failing.app)).status).toBe(503);
    expect((await listRequest(failing.app)).body).toEqual({ error: UNAVAILABLE, code: "referral_drive_unavailable"});
    expect((await readRequest(failing.app)).status).toBe(503);
    expect((await readRequest(failing.app)).body).toEqual({ error: UNAVAILABLE, code: "referral_drive_unavailable"});
  });
});

describe("AGENT-ACT-referral-drives writes (D-443 (2), D-87000)", () => {
  it("refuses publish, co-host and close for a grant without the send scope without calling the store", async () => {
    const h = makeApp({ grant: grantFor({ canSend: false }) });
    for (const res of [await publishRequest(h.app), await coHostRequest(h.app), await closeRequest(h.app)]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE, code: "referral_drive_scope"});
    }
    expect(h.publish).not.toHaveBeenCalled();
    expect(h.joinCoHost).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
  });

  it("publishes with a send grant through the same store, replays 200 and refuses a conflicting key 409", async () => {
    const h = makeApp();
    const created = await publishRequest(h.app);
    expect(created.status).toBe(201);
    expect(publicReferralDriveSchema.parse(created.body)).toEqual(DRIVE);
    expect(created.headers["cache-control"]).toBe("private, no-store");
    expect(h.publish).toHaveBeenCalledWith(7, CREATE, NOW);
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.referral_drive_publish", outcome: "success", userId: 7 }));

    const replay = makeApp({ publishResult: { ok: true, replayed: true, drive: DRIVE } });
    expect((await publishRequest(replay.app)).status).toBe(200);

    const conflict = makeApp({ publishResult: { ok: false, error: "operation_conflict" } });
    const conflictRes = await publishRequest(conflict.app);
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body).toEqual({ error: CONFLICT, code: "referral_drive_conflict"});
  });

  it("maps publish refusals and invalid bodies to typed errors without calling the store", async () => {
    const unverified = makeApp({ publishResult: { ok: false, error: "not_verified_employee" } });
    const refused = await publishRequest(unverified.app);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: VERIFIED_ONLY, code: "referral_drive_verified_only"});

    const invalid = makeApp();
    const bad = await publishRequest(invalid.app, { ...CREATE, roles: [], publishAttestation: false });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: INVALID, code: "referral_drive_invalid"});
    expect(invalid.publish).not.toHaveBeenCalled();

    const storeInvalid = makeApp({ publishResult: { ok: false, error: "invalid_input" } });
    expect((await publishRequest(storeInvalid.app)).body).toEqual({ error: INVALID, code: "referral_drive_invalid"});

    const unavailable = makeApp({ publishResult: { ok: false, error: "temporarily_unavailable" } });
    expect((await publishRequest(unavailable.app)).status).toBe(503);
    expect((await publishRequest(unavailable.app)).body).toEqual({ error: UNAVAILABLE, code: "referral_drive_unavailable"});
  });

  it("co-hosts and closes with a send grant through the same store", async () => {
    const h = makeApp();
    const joined = await coHostRequest(h.app);
    expect(joined.status).toBe(201);
    expect(joined.body).toEqual({ slug: SLUG, coHost: true });
    expect(h.joinCoHost).toHaveBeenCalledWith(7, SLUG, NOW);

    const already = makeApp({ joinResult: { ok: true, already: true } });
    expect((await coHostRequest(already.app)).status).toBe(200);

    const notColleague = makeApp({ joinResult: { ok: false, error: "not_verified_employee" } });
    const refused = await coHostRequest(notColleague.app);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: VERIFIED_ONLY, code: "referral_drive_verified_only"});

    const unknown = makeApp({ joinResult: { ok: false, error: "not_available" } });
    const missing = await coHostRequest(unknown.app);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: NOT_FOUND, code: "referral_drive_not_found"});

    const closed = await closeRequest(h.app);
    expect(closed.status).toBe(200);
    expect(closed.body).toEqual({ slug: SLUG, state: "closed" });
    expect(h.close).toHaveBeenCalledWith(7, SLUG, NOW, null);

    const alreadyClosed = makeApp({ closeResult: { ok: true, alreadyClosed: true } });
    expect((await closeRequest(alreadyClosed.app)).status).toBe(200);

    const gone = makeApp({ closeResult: { ok: false, error: "not_available" } });
    const goneRes = await closeRequest(gone.app);
    expect(goneRes.status).toBe(404);
    expect(goneRes.body).toEqual({ error: NOT_FOUND, code: "referral_drive_not_found"});

    const malformed = makeApp();
    const badSlug = await closeRequest(malformed.app, "/api/agent/v1/drives/short/close");
    expect(badSlug.status).toBe(404);
    expect(badSlug.body).toEqual({ error: NOT_FOUND, code: "referral_drive_not_found"});
    expect(malformed.close).not.toHaveBeenCalled();
  });

  it("answers a typed 503 when the drives dep is missing or any store call throws", async () => {
    const noDep = makeApp({ noDep: true });
    for (const res of [await listRequest(noDep.app), await readRequest(noDep.app), await publishRequest(noDep.app), await coHostRequest(noDep.app), await closeRequest(noDep.app)]) {
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referral_drive_unavailable"});
    }
    const failing = makeApp({
      publishError: new Error("db down"), joinError: new Error("db down"),
      closeError: new Error("db down"), readError: new Error("db down"),
    });
    expect((await readRequest(failing.app)).status).toBe(503);
    expect((await publishRequest(failing.app)).status).toBe(503);
    expect((await coHostRequest(failing.app)).status).toBe(503);
    expect((await closeRequest(failing.app)).status).toBe(503);
  });

  it("records audit events that never carry the drive title, summary or role text", async () => {
    const h = makeApp();
    await publishRequest(h.app);
    await coHostRequest(h.app);
    await closeRequest(h.app);
    await listRequest(h.app);
    await readRequest(h.app);
    const text = JSON.stringify(h.events);
    expect(text).not.toContain("Platform team hiring");
    expect(text).not.toContain("platform team is hiring");
    expect(text).not.toContain("Senior Backend Engineer");
    expect(text).not.toContain("acme.com");
    expect(h.events.map(e => e.action)).toEqual(expect.arrayContaining([
      "agent.referral_drive_publish", "agent.referral_drive_co_host", "agent.referral_drive_close",
      "agent.referral_drive_list", "agent.referral_drive_read",
    ]));
  });

  it("limits each drives route to 60 calls a minute with the agent rate-limit sentence", async () => {
    const h = makeApp();
    for (let i = 0; i < 60; i += 1) expect((await request(h.app).get(LIST)).status).toBe(401);
    const over = await request(h.app).get(LIST);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});
