// The reviewer sign-in leg (Razorpay site review / our own QA) composed with the Group Plan quote API:
// a reviewer signs in through the real route, and the same cookie the route sets is the identity the
// group plan routes read, so the reviewer can open the quote they were sent. Red-first shape: without the
// cookie the route answers sign_in_required; with it the order and its quote come back for that account.
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), resolveLoginIdentity: vi.fn(), recordAuthEvent: vi.fn() }));
const fakeDb = () => ({
  insert: () => ({ values: () => ({ onDuplicateKeyUpdate: async () => undefined }) }),
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
  update: () => ({ set: () => ({ where: async () => undefined }) }),
});
vi.mock("./db", () => ({ getUserByOpenId: m.getUserByOpenId, resolveLoginIdentity: m.resolveLoginIdentity, getDb: async () => fakeDb() }));
vi.mock("./_core/sessionRevocations", () => ({ isSessionChainRevoked: vi.fn(async () => false), revokeSessionChain: vi.fn(async () => {}) }));
vi.mock("./_core/env", () => ({ ENV: { cookieSecret: "test-secret-at-least-32-characters-long", appId: "skipwait-app" } }));
vi.mock("./_core/cookies", () => ({ getSessionCookieOptions: () => ({ httpOnly: true, path: "/" }) }));
vi.mock("./_core/trustedClientIp", () => ({ resolveTrustedClientIp: () => "203.0.113.9" }));
vi.mock("../authEvents", () => ({ recordAuthEvent: m.recordAuthEvent }));

import { hashReviewerPassword, registerReviewerLoginRoutes } from "./_core/reviewerLogin";
import { GROUP_PLAN_ORDER_ITEM_PATH, registerGroupPlanRoutes, type GroupPlanRouteIdentity } from "./groupPlanRoutes";
import type { GroupPlanOrderService } from "./groupPlanOrders";
import { resolveWorkosIdentity } from "./_core/workosAuth";

const ORDER_ID = "10000000-0000-4000-8000-000000000031";
const GROUP_ID = "10000000-0000-4000-8000-000000000032";
const REVIEWER = { id: 9, openId: "reviewer_seeker", name: "Demo seeker", suspended: false, sessionsValidAfter: new Date(0), email: "seeker@reviewer.skipwait.me", loginMethod: "reviewer_password", canonicalPersonId: 4, role: "user" as const };
const quote = { quoteId: ORDER_ID, total: 152600, currency: "INR" };
const order = { id: ORDER_ID, groupId: GROUP_ID, state: "draft", buyerUserId: 9, quote };

/** The only order reads this leg exercises; anything else is a defect in the test. */
const orders = {
  readOrder: vi.fn(async (scope: { userId: number }) => {
    if (scope.userId !== REVIEWER.id) throw new Error("read outside the caller's own order");
    return order;
  }),
} as unknown as GroupPlanOrderService;

const app = () => {
  const a = express();
  a.use(express.json());
  registerReviewerLoginRoutes(a);
  registerGroupPlanRoutes(a, {
    resolveIdentity: async (req): Promise<GroupPlanRouteIdentity | undefined> => {
      const identity = await resolveWorkosIdentity(req);
      return identity ? { account: identity.account } : undefined;
    },
    enabled: () => true,
    site: () => ({ site: "group-proof", environment: "test" as const, apiKey: "test-key" }),
    stores: { orders },
  });
  return a;
};

const signIn = (a: express.Express) => request(a).post("/api/auth/reviewer/sign-in").send({ email: "seeker@reviewer.skipwait.me", password: "seeker-pass-1" });
const itemPath = `/api/group-plans/orders/${ORDER_ID}?groupId=${GROUP_ID}`;

beforeEach(() => {
  m.getUserByOpenId.mockReset(); m.resolveLoginIdentity.mockReset(); m.recordAuthEvent.mockReset(); orders.readOrder.mockClear();
  m.getUserByOpenId.mockResolvedValue(REVIEWER);
  m.resolveLoginIdentity.mockResolvedValue(REVIEWER);
  vi.stubEnv("REVIEWER_LOGIN_ENABLED", "true");
  vi.stubEnv("REVIEWER_SEEKER_PASSWORD_HASH", hashReviewerPassword("seeker-pass-1"));
});

describe("a reviewer signs in and opens the Group Plan quote they were sent", () => {
  it("refuses the quote API without a session", async () => {
    const response = await request(app()).get(itemPath);
    expect(response.status).toBe(401);
    expect(response.body.code).toBe("sign_in_required");
    expect(orders.readOrder).not.toHaveBeenCalled();
  });

  it("signs the reviewer in and reads the quote with the cookie that sign-in set", async () => {
    const a = app();
    const signedIn = await signIn(a);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body).toMatchObject({ signedIn: true, role: "seeker", redirectTo: "/plans" });
    const cookie = signedIn.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
    expect(cookie).toMatch(/^app_session_id=/);

    const response = await request(a).get(itemPath).set("Cookie", cookie);
    expect(response.status).toBe(200);
    expect(response.body.order).toMatchObject({ id: ORDER_ID, buyerUserId: REVIEWER.id, quote });
    expect(orders.readOrder).toHaveBeenCalledWith(expect.objectContaining({ userId: REVIEWER.id }), GROUP_ID, ORDER_ID);
  });

  it("keeps the quote closed to a cookie whose chain was signed out", async () => {
    const a = app();
    const cookie = (await signIn(a)).headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
    const { isSessionChainRevoked } = await import("./_core/sessionRevocations");
    vi.mocked(isSessionChainRevoked).mockResolvedValueOnce(true);
    const response = await request(a).get(itemPath).set("Cookie", cookie);
    expect(response.status).toBe(401);
  });
});

describe("a reviewer lands on the Group Plan link they were sent", () => {
  const signInWith = (returnTo: string) => signIn(app()).send({ email: "seeker@reviewer.skipwait.me", password: "seeker-pass-1", returnTo });

  it("returns the quote link instead of the role landing", async () => {
    const response = await signInWith("/groups/quote/10000000-0000-4000-8000-000000000033");
    expect(response.status).toBe(200);
    expect(response.body.redirectTo).toBe("/groups/quote/10000000-0000-4000-8000-000000000033");
  });

  it.each([
    ["an absolute URL", "https://evil.example/groups/x"],
    ["a protocol-relative path", "//evil.example/groups/x"],
    ["a non-group path", "/admin"],
    ["a traversal", "/groups/../admin"],
    ["empty", ""],
  ])("keeps the role landing for %s", async (_label, returnTo) => {
    const response = await signInWith(returnTo);
    expect(response.status).toBe(200);
    expect(response.body.redirectTo).toBe("/plans");
  });

  it("still answers 404 with the switch off, link or no link", async () => {
    vi.stubEnv("REVIEWER_LOGIN_ENABLED", "");
    const response = await signInWith("/groups/quote/10000000-0000-4000-8000-000000000033");
    expect(response.status).toBe(404);
  });
});
