// MOBILE-both-prompt (D-414 (2)): GET /api/account/both-roles-prompt. The decision runs on an in-memory store with
// the drizzle store's meaning; the drizzle store's own SQL is pinned with drizzle.mock() (no database); route tests pin
// sign-in, trusted-origin checks, persisted dismissal and the private no-store answer.
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { BOTH_ROLES_PROMPT_DISMISS_PATH, BOTH_ROLES_PROMPT_PATH } from "../shared/bothRolesPrompt";
import { bothRolesPromptFor, bothRolesSessionPromptFor, bothRolesPromptQueries, registerBothRolesPromptRoutes, type BothRolesPromptStore } from "./bothRolesPrompt";

type World = {
  users: { id: number; person: number | null }[];
  profiles: { userId: number; domain: string | null; verifiedAt: Date | null }[];
  requests: { id: number; seeker: number }[];
  dismissals?: { userId: number; requestId: number }[];
  offers?: string[];
};

/** The drizzle store's meaning over plain rows. */
function memoryStore(world: World): BothRolesPromptStore {
  async function personUserIds(userId: number): Promise<readonly number[]> {
    const own = world.users.find(row => row.id === userId);
    if (!own || own.person === null) return [userId];
    return Array.from(new Set([userId, ...world.users.filter(row => row.person === own.person).map(row => row.id)]));
  }

  return {
    personUserIds,
    async hasVerifiedWorkEmail(userIds) {
      return world.profiles.some(row => userIds.includes(row.userId) && row.verifiedAt !== null && Boolean(row.domain));
    },
    async firstRequestIds(userIds) {
      return world.requests.filter(row => userIds.includes(row.seeker)).map(row => row.id).sort((a, b) => a - b).slice(0, 2);
    },
    async dismissed(userIds, requestId) {
      return (world.dismissals ?? []).some(item => userIds.includes(item.userId) && item.requestId === requestId);
    },
    async dismiss(input) {
      const userIds = await personUserIds(input.userId);
      if ((world.dismissals ?? []).some(item => userIds.includes(item.userId) && item.requestId === input.requestId)) return "replayed";
      const requestIds = await this.firstRequestIds(userIds);
      if (requestIds.length !== 1 || requestIds[0] !== input.requestId) return "not_eligible";
      if (await this.hasVerifiedWorkEmail(userIds)) return "not_eligible";
      (world.dismissals ??= []).push({ userId: input.userId, requestId: input.requestId });
      return "recorded";
    },
    async dismissedAny(userIds) {
      return (world.dismissals ?? []).some(item => userIds.includes(item.userId));
    },
    async dismissSession(input) {
      const userIds = await personUserIds(input.userId);
      if ((world.dismissals ?? []).some(item => userIds.includes(item.userId))) return "replayed";
      if (await this.hasVerifiedWorkEmail(userIds)) return "not_eligible";
      (world.dismissals ??= []).push({ userId: input.userId, requestId: 0 });
      return "recorded";
    },
    async recordOffered(input) {
      (world.offers ??= []).push(input.trigger);
    },
  };
}

const VERIFIED = new Date("2026-11-01T00:00:00Z");
const world = (overrides: Partial<World> = {}): World => ({
  users: [{ id: 1, person: 10 }, { id: 2, person: 10 }, { id: 3, person: 30 }, { id: 4, person: null }],
  profiles: [],
  requests: [{ id: 501, seeker: 1 }],
  dismissals: [],
  ...overrides,
});

describe("bothRolesPromptFor (the decision over the account's own facts)", () => {
  it("shows right after the person's first request when no account of theirs holds a verified work email", async () => {
    expect(await bothRolesPromptFor(memoryStore(world()), { userId: 1, requestId: 501 })).toBe(true);
    // An unverified work email (a code never finished) does not count.
    expect(await bothRolesPromptFor(memoryStore(world({ profiles: [{ userId: 1, domain: "acme.com", verifiedAt: null }] })), { userId: 1, requestId: 501 })).toBe(true);
  });

  it("never shows once any account of the canonical person holds a verified work email", async () => {
    expect(await bothRolesPromptFor(memoryStore(world({ profiles: [{ userId: 1, domain: "acme.com", verifiedAt: VERIFIED }] })), { userId: 1, requestId: 501 })).toBe(false);
    // A linked login (D-057) of the same person carries the verification.
    expect(await bothRolesPromptFor(memoryStore(world({ profiles: [{ userId: 2, domain: "acme.com", verifiedAt: VERIFIED }] })), { userId: 1, requestId: 501 })).toBe(false);
  });

  it("never shows past the first request, counted across the whole person", async () => {
    expect(await bothRolesPromptFor(memoryStore(world({ requests: [{ id: 501, seeker: 1 }, { id: 502, seeker: 1 }] })), { userId: 1, requestId: 502 })).toBe(false);
    expect(await bothRolesPromptFor(memoryStore(world({ requests: [{ id: 501, seeker: 1 }, { id: 502, seeker: 1 }] })), { userId: 1, requestId: 501 })).toBe(false);
    // A request from the person's other login came first.
    expect(await bothRolesPromptFor(memoryStore(world({ requests: [{ id: 400, seeker: 2 }, { id: 501, seeker: 1 }] })), { userId: 1, requestId: 501 })).toBe(false);
  });

  it("answers only for the asker's own request, and isolates other people", async () => {
    // Someone else's first request id never opens the sheet for this account.
    expect(await bothRolesPromptFor(memoryStore(world({ requests: [{ id: 601, seeker: 3 }] })), { userId: 1, requestId: 601 })).toBe(false);
    // Another person's verified work email does not close this person's sheet.
    expect(await bothRolesPromptFor(memoryStore(world({ profiles: [{ userId: 3, domain: "acme.com", verifiedAt: VERIFIED }] })), { userId: 1, requestId: 501 })).toBe(true);
    // An account with no canonical person is only itself.
    expect(await bothRolesPromptFor(memoryStore(world({ requests: [{ id: 701, seeker: 4 }], profiles: [{ userId: 1, domain: "acme.com", verifiedAt: VERIFIED }] })), { userId: 4, requestId: 701 })).toBe(true);
  });

  it("skips the verification read when it is not the first request", async () => {
    const store = memoryStore(world({ requests: [{ id: 501, seeker: 1 }, { id: 502, seeker: 1 }] }));
    const verified = vi.spyOn(store, "hasVerifiedWorkEmail");
    await bothRolesPromptFor(store, { userId: 1, requestId: 502 });
    expect(verified).not.toHaveBeenCalled();
  });
});

describe("both-roles store SQL (drizzle store contract)", () => {
  it("reads at most the person's first two requests, oldest first", () => {
    expect(bothRolesPromptQueries(drizzle.mock()).firstRequests([1, 2]).toSQL()).toEqual({
      sql: "select `id` from `referralRequests` where `referralRequests`.`jobSeekerId` in (?, ?) order by `referralRequests`.`id` asc limit ?",
      params: [1, 2, 2],
    });
  });

  it("reuses the own-employer guard's canonical-person and verified-work-email reads", () => {
    const source = readFileSync(new URL("./bothRolesPrompt.ts", import.meta.url), "utf8");
    expect(source).toContain("drizzleBothRolesPromptStore(db)");
    expect(source).toContain("await store.dismissed(userIds, input.requestId)");
    const adapter = readFileSync(new URL("./bothRolesPromptStore.ts", import.meta.url), "utf8");
    expect(adapter).toContain("drizzleOwnEmployerStore(db)");
    expect(adapter).toContain('if (requests.length !== 1) return "not_eligible";');
    expect(adapter).not.toMatch(/\.update\(|\.delete\(/);
  });
});

describe(`POST ${BOTH_ROLES_PROMPT_DISMISS_PATH}`, () => {
  it("is disabled before identity or store reads", async () => {
    const h = harness({ enabled: false });
    const response = await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).send({ requestId: 501 });
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.loadStore).not.toHaveBeenCalled();
  });

  it("accepts authenticated same-origin JSON and acknowledges receipt replays", async () => {
    const store = memoryStore(world());
    const settle = vi.spyOn(store, "dismiss");
    const h = harness({ store });
    const origin = { "Sec-Fetch-Site": "same-origin" };
    const accepted = await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ dismissed: true });
    expect(accepted.headers["cache-control"]).toBe("private, no-store");
    expect(settle).toHaveBeenCalledWith({ userId: 1, requestId: 501 });

    const replay = await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ dismissed: true });
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("refuses a fresh dismissal unless the person has exactly one matching request", async () => {
    const store = memoryStore(world({ requests: [{ id: 501, seeker: 1 }, { id: 502, seeker: 1 }] }));
    const response = await request(harness({ store }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set({ "Sec-Fetch-Site": "same-origin" }).send({ requestId: 501 });
    expect(response.status).toBe(404);
    await expect(store.dismissed([1, 2], 501)).resolves.toBe(false);
  });

  it("refuses signed-out, foreign, unavailable, thrown, cross-origin, form, missing and invalid submissions", async () => {
    const origin = { "Sec-Fetch-Site": "same-origin" };
    const signedOut = await request(harness({ signedIn: false }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(signedOut.status).toBe(401);

    const foreign = await request(harness({ store: memoryStore(world({ requests: [{ id: 601, seeker: 3 }] })) }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 601 });
    expect(foreign.status).toBe(404);

    const noDatabase = await request(harness({ store: null }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(noDatabase.status).toBe(503);

    const failing: BothRolesPromptStore = {
      ...memoryStore(world()),
      dismiss: async () => { throw new Error("database unavailable"); },
    };
    const failed = await request(harness({ store: failing }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(failed.status).toBe(500);
    expect(failed.body).not.toHaveProperty("dismissed");

    const h = harness();
    expect((await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set({ Origin: "https://attacker.example" }).send({ requestId: 501 })).status).toBe(403);
    expect((await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).type("form").send({ requestId: 501 })).status).toBe(403);
    expect((await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).type("json")).status).toBe(400);
    expect((await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 0 })).status).toBe(400);
    expect((await request(h.app).post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501, userId: 1 })).status).toBe(400);
  });

  it("keeps a persisted dismissal across the canonical person's linked login", async () => {
    const store = memoryStore(world());
    const origin = { "Sec-Fetch-Site": "same-origin" };
    const accepted = await request(harness({ store }).app)
      .post(BOTH_ROLES_PROMPT_DISMISS_PATH).set(origin).send({ requestId: 501 });
    expect(accepted.status).toBe(200);

    const linkedAccount = harness({ store, userId: 2 });
    const afterDismissal = await request(linkedAccount.app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`);
    expect(afterDismissal.status).toBe(200);
    expect(afterDismissal.body).toEqual({ show: false });
  });
});

function harness({ enabled = true, signedIn = true, userId = 1, store = memoryStore(world()) as BothRolesPromptStore | null } = {}) {
  const resolveIdentity = vi.fn(async () => (signedIn ? { account: { id: userId } } : undefined));
  const loadStore = vi.fn(async () => store);
  const app = express();
  app.use(express.json());
  registerBothRolesPromptRoutes(app, { enabled: () => enabled, resolveIdentity, store: loadStore });
  return { app, resolveIdentity, loadStore };
}

describe(`GET ${BOTH_ROLES_PROMPT_PATH}`, () => {
  it("answers 404 while the switch is off, before identity or any read", async () => {
    const h = harness({ enabled: false });
    const response = await request(h.app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`);
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.loadStore).not.toHaveBeenCalled();
  });

  it("requires sign-in and a single positive request id", async () => {
    expect((await request(harness({ signedIn: false }).app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`)).status).toBe(401);
    const h = harness();
    for (const query of ["", "?requestId=0", "?requestId=abc", "?requestId=1&requestId=2", "?requestId=501&userId=9"]) {
      expect((await request(h.app).get(`${BOTH_ROLES_PROMPT_PATH}${query}`)).status).toBe(400);
    }
    expect(h.loadStore).not.toHaveBeenCalled();
  });

  it("answers { show } privately for the signed-in person only", async () => {
    const yes = await request(harness().app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`);
    expect(yes.status).toBe(200);
    expect(yes.body).toEqual({ show: true });
    expect(yes.headers["cache-control"]).toBe("private, no-store");
    const verified = harness({ store: memoryStore(world({ profiles: [{ userId: 2, domain: "acme.com", verifiedAt: VERIFIED }] })) });
    expect((await request(verified.app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`)).body).toEqual({ show: false });
  });

  it("answers 503 without a database and 500 on a failed read, never a show", async () => {
    expect((await request(harness({ store: null }).app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`)).status).toBe(503);
    const failing: BothRolesPromptStore = { ...memoryStore(world()), firstRequestIds: async () => { throw new Error("db down"); } };
    const response = await request(harness({ store: failing }).app).get(`${BOTH_ROLES_PROMPT_PATH}?requestId=501`);
    expect(response.status).toBe(500);
    expect(response.body).not.toHaveProperty("show");
  });
});

describe("bothRolesSessionPromptFor (the first-session trigger)", () => {
  it("offers at a first session to a person with no request and no verified work email", async () => {
    const first = world({ requests: [] });
    expect(await bothRolesSessionPromptFor(memoryStore(first), { userId: 1 })).toBe(true);
    expect(first.offers).toEqual(["first_session"]);
  });

  it("does not offer to someone with a request, a verified work email, or any dismissal - and writes no receipt", async () => {
    expect(await bothRolesSessionPromptFor(memoryStore(world()), { userId: 1 })).toBe(false);
    expect(await bothRolesSessionPromptFor(memoryStore(world({ requests: [], profiles: [{ userId: 2, domain: "acme.com", verifiedAt: VERIFIED }] })), { userId: 1 })).toBe(false);
    const dismissed = world({ requests: [], dismissals: [{ userId: 1, requestId: 0 }] });
    expect(await bothRolesSessionPromptFor(memoryStore(dismissed), { userId: 1 })).toBe(false);
    expect(dismissed.offers ?? []).toEqual([]);
  });

  it("still offers when the cohort receipt cannot be written, and says so in the log", async () => {
    const failing = { ...memoryStore(world({ requests: [] })), recordOffered: async () => { throw new Error("db down"); } };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await bothRolesSessionPromptFor(failing, { userId: 1 })).toBe(true);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
