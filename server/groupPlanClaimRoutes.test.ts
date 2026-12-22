// GROUP-claim routes (§6.6): the deep link resolves for display, the signed-in POST binds.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { GROUP_CLAIM_TOKEN_TTL_MS } from "./groupPlanClaim";
import { registerGroupClaimRoutes, type GroupClaimRouteDeps } from "./groupPlanClaimRoutes";

const NOW = new Date("2026-11-25T10:00:00.000Z");
const RAW = "gpc_secret_token_value";
const EMAIL = "asha@example.test";

function setup(over: Partial<GroupClaimRouteDeps> = {}, signedIn = true) {
  const activity: Array<Record<string, unknown>> = [];
  const allocation = {
    id: 21, groupPurchaseId: 7, buyerUserId: 3, recipientEmail: EMAIL, status: "paid" as const,
    canonicalPersonId: null, claimedByUserId: null, claimedAt: null,
  };
  const state = { allocation: { ...allocation }, consumed: [] as string[] };
  const deps: GroupClaimRouteDeps = {
    store: {
      findAllocationByEmail: async () => undefined,
      getById: async () => state.allocation as never,
      bindClaim: async ({ canonicalPersonId, userId, now }) => {
        if (state.allocation.status !== "paid" || state.allocation.canonicalPersonId != null) return false;
        Object.assign(state.allocation, { status: "claimed", canonicalPersonId, claimedByUserId: userId, claimedAt: now });
        return true;
      },
      accountState: async () => ({ suspended: false, deleted: false }),
      readToken: async () => ({ allocationId: 21, expiresAt: new Date(NOW.getTime() + GROUP_CLAIM_TOKEN_TTL_MS), consumedAt: null }),
      consumeToken: async hash => { state.consumed.push(hash); return true; },
      recordEvent: async () => undefined,
    },
    resolveClaimCaller: async () => (signedIn ? { userId: 11, canonicalPersonId: 5, verifiedEmails: [EMAIL] } : undefined),
    now: () => NOW.getTime(),
    recordActivity: async input => { activity.push(input); },
    ...over,
  };
  const app = express();
  registerGroupClaimRoutes(app, deps);
  return { app, deps, state, activity };
}

describe("GET resolves without consuming", () => {
  it("returns ids only: no address, no token, no session state", async () => {
    const { app } = setup();
    const res = await request(app).get(`/api/group/claim/${RAW}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ allocationId: 21, returnPath: "/claim", signInRequired: true });
    expect(JSON.stringify(res.body)).not.toContain(EMAIL);
    expect(JSON.stringify(res.body)).not.toContain(RAW);
  });

  it("returns the allocation UUID, not the numeric activation-outbox surrogate (GROUP-qa gap 9)", async () => {
    const base = setup();
    const allocationUuid = "11111111-1111-4111-8111-111111111111";
    const app = express();
    registerGroupClaimRoutes(app, {
      ...base.deps,
      store: {
        ...base.deps.store,
        readToken: async () => ({ allocationId: 21, allocationUuid, expiresAt: new Date(NOW.getTime() + GROUP_CLAIM_TOKEN_TTL_MS), consumedAt: null }),
        getById: async () => ({ ...base.state.allocation, allocationUuid }) as never,
      },
    });
    const resolved = await request(app).get(`/api/group/claim/${RAW}`);
    expect(resolved.status).toBe(200);
    expect(resolved.body).toEqual({ allocationId: allocationUuid, returnPath: "/claim", signInRequired: true });
    const claimed = await request(app).post(`/api/group/claim/${RAW}`).send({});
    expect(claimed.status).toBe(200);
    expect(claimed.body).toEqual({ ok: true, allocationId: allocationUuid, alreadyClaimed: false });
  });

  it("answers a generic 404 for an unknown, used or expired token, and never echoes the token", async () => {
    const readers = [
      async () => undefined,
      async () => ({ allocationId: 21, expiresAt: new Date(NOW.getTime() + 1000), consumedAt: NOW }),
      async () => ({ allocationId: 21, expiresAt: new Date(NOW.getTime() - 1), consumedAt: null }),
    ];
    for (const readToken of readers) {
      const base = setup();
      const app = express();
      registerGroupClaimRoutes(app, { ...base.deps, store: { ...base.deps.store, readToken } });
      const res = await request(app).get(`/api/group/claim/${RAW}`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain(RAW);
    }
  });
});

describe("POST binds the signed-in candidate", () => {
  it("needs a signed-in caller and hands back a token-free return path", async () => {
    const { app } = setup({}, false);
    const res = await request(app).post(`/api/group/claim/${RAW}`).send({});
    expect(res.status).toBe(401);
    expect(res.body.returnPath).toBe("/claim");
    expect(JSON.stringify(res.body)).not.toContain(RAW);
  });

  it("binds once and reports the same person's second attempt as already claimed", async () => {
    const { app, state } = setup();
    const first = await request(app).post(`/api/group/claim/${RAW}`).send({});
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, allocationId: 21, alreadyClaimed: false });
    expect(state.allocation.canonicalPersonId).toBe(5);
    expect(state.consumed).toHaveLength(1);
    const again = await request(app).post(`/api/group/claim/${RAW}`).send({});
    expect(again.status).toBe(200);
    expect(again.body.alreadyClaimed).toBe(true);
  });

  it("refuses a caller whose verified alias is not the allocation's address", async () => {
    const { app } = setup({ resolveClaimCaller: async () => ({ userId: 12, canonicalPersonId: 6, verifiedEmails: ["other@example.test"] }) });
    const res = await request(app).post(`/api/group/claim/${RAW}`).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("email_mismatch");
    expect(JSON.stringify(res.body)).not.toContain(EMAIL);
  });

  it("records the refusal by id and reason, never the address or the token", async () => {
    const { app, activity } = setup({ resolveClaimCaller: async () => ({ userId: 12, canonicalPersonId: 6, verifiedEmails: [] }) });
    await request(app).post(`/api/group/claim/${RAW}`).send({});
    const logged = JSON.stringify(activity);
    expect(logged).toContain("group.claim.denied");
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain(RAW);
  });
});

describe("the token-free route: a signed-in candidate with no link", () => {
  const withSeat = (over: Record<string, unknown> = {}) => {
    const base = setup();
    const app = express();
    registerGroupClaimRoutes(app, { ...base.deps, store: { ...base.deps.store, findAllocationByEmail: async () => base.state.allocation as never, ...over } });
    return { ...base, app };
  };

  it("answers 401 signed out, with a token-free return path and no address", async () => {
    const { app } = withSeat();
    const signedOut = express();
    registerGroupClaimRoutes(signedOut, { ...setup({}, false).deps });
    for (const res of [await request(signedOut).get("/api/group/claim"), await request(signedOut).post("/api/group/claim").send({})]) {
      expect(res.status).toBe(401);
      expect(res.body.returnPath).toBe("/claim");
      expect(JSON.stringify(res.body)).not.toContain(EMAIL);
    }
    expect(app).toBeTruthy();
  });

  it("resolves the caller's own seat for display and consumes nothing", async () => {
    const { app, state } = withSeat();
    const res = await request(app).get("/api/group/claim");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ allocationId: 21, returnPath: "/claim", signInRequired: false });
    expect(JSON.stringify(res.body)).not.toContain(EMAIL);
    expect(state.consumed).toHaveLength(0);
    expect(state.allocation.canonicalPersonId).toBeNull();
  });

  it("binds once on POST and reports the same person's second attempt as already claimed", async () => {
    const { app, state, activity } = withSeat();
    const first = await request(app).post("/api/group/claim").send({});
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, allocationId: 21, alreadyClaimed: false });
    expect(state.allocation.canonicalPersonId).toBe(5);
    const again = await request(app).post("/api/group/claim").send({});
    expect(again.status).toBe(200);
    expect(again.body.alreadyClaimed).toBe(true);
    expect(JSON.stringify(activity)).not.toContain(EMAIL);
  });

  it("answers a generic 404 when the caller owns no paid seat", async () => {
    const { app } = withSeat({ findAllocationByEmail: async () => undefined });
    const res = await request(app).get("/api/group/claim");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("allocation_not_found");
    expect(JSON.stringify(res.body)).not.toContain(EMAIL);
  });

  it("answers 409 when two seats match, so it never guesses", async () => {
    const base = setup();
    const second = { ...base.state.allocation, id: 22, recipientEmail: "asha.work@example.test" };
    const app = express();
    registerGroupClaimRoutes(app, {
      ...base.deps,
      resolveClaimCaller: async () => ({ userId: 11, canonicalPersonId: 5, verifiedEmails: [EMAIL, "asha.work@example.test"] }),
      store: { ...base.deps.store, findAllocationByEmail: async email => (email === EMAIL ? base.state.allocation : second) as never },
    });
    const res = await request(app).post("/api/group/claim").send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("allocation_ambiguous");
    expect(base.state.allocation.canonicalPersonId).toBeNull();
  });

  it("refuses a refunded seat and a buyer on the same route", async () => {
    const refunded = withSeat();
    Object.assign(refunded.state.allocation, { status: "refunded" });
    expect((await request(refunded.app).post("/api/group/claim").send({})).body.code).toBe("allocation_not_found");

    const base = setup();
    const buyerApp = express();
    registerGroupClaimRoutes(buyerApp, {
      ...base.deps,
      resolveClaimCaller: async () => ({ userId: 3, canonicalPersonId: 1, verifiedEmails: [EMAIL] }),
      store: { ...base.deps.store, findAllocationByEmail: async () => base.state.allocation as never },
    });
    const res = await request(buyerApp).post("/api/group/claim").send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("buyer_cannot_claim");
    expect(base.state.allocation.canonicalPersonId).toBeNull();
  });
});
