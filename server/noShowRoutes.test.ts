// NO-SHOW-ban (D-1141): the switch is only worth having if the dangerous surface is actually absent
// while it is off. This test proves the absence, not the intent: with the flag unset nothing is
// registered, so a crafted call to any no-show endpoint answers 404 exactly like a route that was
// never written. With the flag on, the same call reaches the handler and answers 401 (no session).
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { registerNoShowRoutes } from "./noShowRoutes";
import { noShowBanEnabled } from "./noShowGate";

const PATHS: Array<{ method: "get" | "post"; path: string }> = [
  { method: "get", path: "/api/referrals/1/calls" },
  { method: "post", path: "/api/referrals/1/calls" },
  { method: "post", path: "/api/referral-calls/1/respond" },
  { method: "post", path: "/api/referral-calls/1/attendance" },
  { method: "post", path: "/api/safety-reports/no-show" },
  { method: "post", path: "/api/admin/safety-reports/1/no-show-decision" },
  { method: "post", path: "/api/admin/safety-reports/lapse-holds" },
];

async function listen() {
  const app = express();
  app.use(express.json());
  registerNoShowRoutes(app, {
    resolveIdentity: async () => undefined,
    store: async () => { throw new Error("the store must not be reached while the switch is off"); },
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { server, origin: `http://127.0.0.1:${port}` };
}

describe("no-show endpoints", () => {
  const original = process.env.NO_SHOW_BAN_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.NO_SHOW_BAN_ENABLED; else process.env.NO_SHOW_BAN_ENABLED = original;
  });

  it("are not registered at all when the flag is absent", async () => {
    delete process.env.NO_SHOW_BAN_ENABLED;
    expect(noShowBanEnabled()).toBe(false);
    const { server, origin } = await listen();
    try {
      // The one route that must still answer: the warning's own question. It says off.
      const state = await fetch(`${origin}/api/no-show/state`);
      expect(state.status).toBe(200);
      expect(await state.json()).toEqual({ enabled: false });
      for (const route of PATHS) {
        const response = await fetch(`${origin}${route.path}`, {
          method: route.method.toUpperCase(),
          headers: { "content-type": "application/json" },
          body: route.method === "post" ? "{}" : undefined,
        });
        expect(response.status, `${route.method.toUpperCase()} ${route.path}`).toBe(404);
      }
    } finally {
      server.close();
    }
  });

  it("are not registered when the flag holds any other value", async () => {
    process.env.NO_SHOW_BAN_ENABLED = "1";
    expect(noShowBanEnabled()).toBe(false);
    const { server, origin } = await listen();
    try {
      const response = await fetch(`${origin}/api/referrals/1/calls`);
      expect(response.status).toBe(404);
    } finally {
      server.close();
    }
  });

  it("register and reach the handler when the flag is on", async () => {
    process.env.NO_SHOW_BAN_ENABLED = "true";
    expect(noShowBanEnabled()).toBe(true);
    const { server, origin } = await listen();
    try {
      const state = await fetch(`${origin}/api/no-show/state`);
      expect(await state.json()).toEqual({ enabled: true });
      const response = await fetch(`${origin}/api/referrals/1/calls`);
      // 401 is the handler's own answer: the route exists, and it wants a session.
      expect(response.status).toBe(401);
    } finally {
      server.close();
    }
  });
});
