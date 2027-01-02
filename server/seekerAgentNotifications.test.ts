// AGENT-ACT-notifications (D-443 (2), D-878): an agent acting for a seeker can list the grant
// owner's own private updates and mark one read through the exact same notification functions the
// person's session routes call. Own rows only, `draft` scope to mark read, no title or body in audit.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-19T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const LIST_UNAVAILABLE = "We could not load your private updates. Try again in a moment.";
const READ_UNAVAILABLE = "We could not update that notification. Try again in a moment.";

const NOTIFICATION_MESSAGE = {
  id: 91, userId: 7, category: "message", title: "New private referral message", body: "You have a new message in an accepted referral request.",
  readAt: null, createdAt: new Date("2026-12-19T08:30:00.000Z"), kind: "message_new", refId: 31, requestWithdrawn: false,
};
const NOTIFICATION_WITHDRAWN = {
  id: 90, userId: 7, category: "referral", title: "A private referral request is available", body: "Review it",
  readAt: new Date("2026-12-19T07:30:00.000Z"), createdAt: new Date("2026-12-19T07:00:00.000Z"), kind: "ask_new", refId: 30, requestWithdrawn: true,
};
const NOTIFICATION_SYSTEM = {
  id: 89, userId: 7, category: "system", title: "Welcome", body: "Your account is ready.",
  readAt: null, createdAt: new Date("2026-12-18T06:00:00.000Z"), kind: null, refId: null,
};
const NOTIFICATION_OTHER = {
  id: 92, userId: 8, category: "system", title: "Someone else's private update", body: "Secret body",
  readAt: null, createdAt: new Date("2026-12-19T08:40:00.000Z"), kind: null, refId: null,
};
type NotificationRow = typeof NOTIFICATION_MESSAGE | typeof NOTIFICATION_WITHDRAWN | typeof NOTIFICATION_SYSTEM | typeof NOTIFICATION_OTHER;

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "update-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  listNotifications: ReturnType<typeof vi.fn>;
  markNotificationRead: ReturnType<typeof vi.fn>;
  rows: NotificationRow[];
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  notificationsDep?: false;
  notifications?: NotificationRow[];
  listError?: unknown;
  markError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const rows = (options.notifications ?? [NOTIFICATION_MESSAGE, NOTIFICATION_WITHDRAWN, NOTIFICATION_SYSTEM, NOTIFICATION_OTHER]).map(row => ({ ...row }));
  const listNotifications = vi.fn(async (userId: number) => {
    if (options.listError) throw options.listError;
    return rows.filter(row => row.userId === userId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
  });
  const markNotificationRead = vi.fn(async (userId: number, notificationId: number) => {
    if (options.markError) throw options.markError;
    // Same own-only predicate as server/db.ts markNotificationRead.
    const row = rows.find(item => item.id === notificationId && item.userId === userId);
    if (row && !row.readAt) row.readAt = new Date("2026-12-19T08:59:00.000Z");
    return { success: true };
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
    ...(options.notificationsDep === false ? {} : {
      listNotifications: listNotifications as unknown as NonNullable<SeekerAgentRouteDeps["listNotifications"]>,
      markNotificationRead: markNotificationRead as unknown as NonNullable<SeekerAgentRouteDeps["markNotificationRead"]>,
    }),
  });
  return { app, events, listNotifications, markNotificationRead, rows, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const getNotifications = (app: express.Express, key = KEY) => request(app).get("/api/agent/v1/notifications").set("Authorization", `Bearer ${key}`);
const postRead = (app: express.Express, id: string | number = 91, key = KEY) =>
  request(app).post(`/api/agent/v1/notifications/${id}/read`).set("Authorization", `Bearer ${key}`);

describe("GET /api/agent/v1/notifications (D-443 (2), D-878)", () => {
  it("lists only the grant owner's own updates newest first with the person's whitelist and no other user's row", async () => {
    const h = makeApp();
    const res = await getNotifications(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(h.listNotifications).toHaveBeenCalledTimes(1);
    expect(h.listNotifications).toHaveBeenCalledWith(7);
    expect(res.body).toEqual({
      notifications: [
        {
          id: 91, category: "message", title: "New private referral message", body: "You have a new message in an accepted referral request.",
          readAt: null, createdAt: "2026-12-19T08:30:00.000Z", kind: "message_new", refId: 31,
        },
        {
          id: 90, category: "referral", title: "A private referral request is available", body: "Review it",
          readAt: "2026-12-19T07:30:00.000Z", createdAt: "2026-12-19T07:00:00.000Z", kind: "ask_new", refId: 30, requestWithdrawn: true,
        },
        {
          id: 89, category: "system", title: "Welcome", body: "Your account is ready.",
          readAt: null, createdAt: "2026-12-18T06:00:00.000Z", kind: null, refId: null,
        },
      ],
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("Someone else's private update");
    expect(text).not.toContain("Secret body");
    expect(text).not.toContain("userId");
    expect(text).not.toContain("eventKey");
    expect(h.events).toContainEqual(expect.objectContaining({ userId: 7, grantId: 1, action: "agent.notifications_list", outcome: "success" }));
  });

  it("needs no scope: a read-only grant may list the owner's own updates", async () => {
    const h = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await getNotifications(h.app);
    expect(res.status).toBe(200);
    expect(h.listNotifications).toHaveBeenCalledWith(7);
  });

  it("answers an empty list when the owner has no updates", async () => {
    const h = makeApp({ notifications: [] });
    const res = await getNotifications(h.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ notifications: [] });
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await getNotifications(h.app);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.listNotifications).not.toHaveBeenCalled();
  });

  it("refuses a bad key, revoked, expired and paused grants and a call over the per-grant cap without reading updates", async () => {
    expect((await request(makeApp().app).get("/api/agent/v1/notifications")).status).toBe(401);
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await getNotifications(h.app)).status).toBe(status);
      expect(h.listNotifications).not.toHaveBeenCalled();
    }

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getNotifications(capped.app)).status).toBe(200);
    const over = await getNotifications(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
    expect(capped.listNotifications).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("answers 503 and records a failure when updates are unavailable or unwired", async () => {
    const unavailable = makeApp({ listError: new Error("Database unavailable") });
    const first = await getNotifications(unavailable.app);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: LIST_UNAVAILABLE, code: "notifications_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({ action: "agent.notifications_list", outcome: "failure" }));

    const unwired = makeApp({ notificationsDep: false });
    const second = await getNotifications(unwired.app);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: LIST_UNAVAILABLE, code: "notifications_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({ action: "agent.notifications_list", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/notifications/:notificationId/read (D-443 (2), D-878)", () => {
  it("marks the grant owner's own notification read through the shared store and is idempotent on a second call", async () => {
    const h = makeApp();
    const first = await postRead(h.app, 91);
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toEqual({ success: true });
    expect(h.markNotificationRead).toHaveBeenCalledTimes(1);
    expect(h.markNotificationRead).toHaveBeenCalledWith(7, 91);
    expect(h.rows.find(row => row.id === 91)?.readAt).toEqual(new Date("2026-12-19T08:59:00.000Z"));
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, action: "agent.notification_read", outcome: "success", detail: "notification 91",
    }));

    const second = await postRead(h.app, 91);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ success: true });
    expect(h.markNotificationRead).toHaveBeenCalledTimes(2);
    expect(h.markNotificationRead).toHaveBeenNthCalledWith(2, 7, 91);
    expect(h.rows.find(row => row.id === 91)?.readAt).toEqual(new Date("2026-12-19T08:59:00.000Z"));
    expect(h.rows).toHaveLength(4);
  });

  it("answers the same success for another user's notification id and changes nothing", async () => {
    const h = makeApp();
    const res = await postRead(h.app, 92);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(h.markNotificationRead).toHaveBeenCalledWith(7, 92);
    expect(h.rows.find(row => row.id === 92)?.readAt).toBeNull();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.notification_read", outcome: "success", detail: "notification 92",
    }));
  });

  it("answers 403 without the draft scope and never calls the store", async () => {
    const h = makeApp({ grant: grantFor({ canDraft: false }) });
    const res = await postRead(h.app, 91);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.notificationsScope, code: "notifications_scope"});
    expect(h.markNotificationRead).not.toHaveBeenCalled();
    expect(h.events).toContainEqual(expect.objectContaining({
      action: "agent.notification_read", outcome: "denied", detail: AGENT_ERROR.notificationsScope,
    }));
  });

  it("refuses an invalid notification id with 400 Invalid notification reference before calling the store", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "7e2", "01", "2147483648"]) {
      const h = makeApp();
      const res = await postRead(h.app, id);
      expect(res.status, id).toBe(400);
      expect(res.body, id).toEqual({ error: "Invalid notification reference", code: "invalid_notification_reference"});
      expect(h.markNotificationRead).not.toHaveBeenCalled();
      expect(h.events).toContainEqual(expect.objectContaining({
        action: "agent.notification_read", outcome: "denied", detail: "invalid notification id",
      }));
    }
  });

  it("answers 404 while the agent switch is off before identity or store work", async () => {
    const h = makeApp({ enabled: false });
    const res = await postRead(h.app, 91);
    expect(res.status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.markNotificationRead).not.toHaveBeenCalled();
  });

  it("refuses a revoked, expired or paused grant before the store", async () => {
    for (const [options, status] of [
      [{ grant: undefined }, 401],
      [{ grant: grantFor({ revokedAt: NOW }) }, 401],
      [{ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) }, 401],
      [{ paused: true }, 403],
    ] as const) {
      const h = makeApp(options as Parameters<typeof makeApp>[0]);
      expect((await postRead(h.app, 91)).status).toBe(status);
      expect(h.markNotificationRead).not.toHaveBeenCalled();
    }
  });

  it("answers 503 and records a failure when the store is unavailable or unwired", async () => {
    const unavailable = makeApp({ markError: new Error("Database unavailable") });
    const first = await postRead(unavailable.app, 91);
    expect(first.status).toBe(503);
    expect(first.body).toEqual({ error: READ_UNAVAILABLE, code: "notification_update_unavailable"});
    expect(unavailable.events).toContainEqual(expect.objectContaining({
      action: "agent.notification_read", outcome: "failure", detail: "notification 91",
    }));

    const unwired = makeApp({ notificationsDep: false });
    const second = await postRead(unwired.app, 91);
    expect(second.status).toBe(503);
    expect(second.body).toEqual({ error: READ_UNAVAILABLE, code: "notification_update_unavailable" });
    expect(unwired.events).toContainEqual(expect.objectContaining({
      action: "agent.notification_read", outcome: "failure", detail: "notification 91",
    }));
  });
});

describe("notifications audit detail (D-443 (2), D-878)", () => {
  it("records only the action and notification id, never a title or body", async () => {
    const h = makeApp();
    await getNotifications(h.app);
    await postRead(h.app, 91);
    expect(h.events.map(event => event.detail)).toEqual([undefined, "notification 91"]);
    const audit = JSON.stringify(h.events);
    expect(audit).not.toContain("New private referral message");
    expect(audit).not.toContain("You have a new message");
    expect(audit).not.toContain("A private referral request is available");
    expect(audit).not.toContain("Secret body");
    expect(audit).not.toContain("Welcome");
  });
});
