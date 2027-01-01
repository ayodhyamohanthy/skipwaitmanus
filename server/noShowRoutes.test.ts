// NO-SHOW-ban (D-1141): the switch is only worth having if the dangerous surface is actually absent
// while it is off. This test proves the absence, not the intent: with the flag unset nothing is
// registered, so a crafted call to any no-show endpoint answers 404 exactly like a route that was
// never written. With the flag on, the same call reaches the handler and answers 401 (no session).
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { registerNoShowRoutes } from "./noShowRoutes";
import { noShowBanEnabled } from "./noShowGate";
import { formatNoShowFiledNotice, type NoShowFiledNotice, type NoShowStore } from "./noShowService";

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

// NO-SHOW-ban (D-1141): a filed report suspends an account, so the operator has to be told on the
// filing path itself, or the queue is only as true as somebody opening it. This drives the real
// route and the real service with only the store stubbed, and asserts the alert that reaches the
// operator names the report, the reason, both accounts and a queue link that resolves.
describe("the operator alert on the filing path", () => {
  const original = process.env.NO_SHOW_BAN_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.NO_SHOW_BAN_ENABLED; else process.env.NO_SHOW_BAN_ENABLED = original;
  });

  function filingStore(): NoShowStore {
    const callStartsAt = new Date(Date.now() - 60 * 60 * 1000);
    return {
      loadRequest: async () => ({ id: 500, status: "approved", jobSeekerId: 11, referrerId: 22 }),
      loadCall: async () => ({
        id: 7, referralRequestId: 500, proposedByUserId: 22, startsAt: callStartsAt, minutes: 15,
        status: "confirmed", seekerId: 11, referrerId: 22, seekerAttendance: "pending", referrerAttendance: "attended",
      }),
      insertCall: async () => 7,
      updateCall: async () => undefined,
      countReportsForCall: async () => 0,
      insertReport: async () => ({ id: 9001, reference: "NS-9001" }),
      suspendUser: async () => undefined,
      restoreUser: async () => undefined,
      banUser: async () => undefined,
      identitiesOf: async () => ({ emailHash: null, phoneHash: null, nameKey: null }),
      displayNameOf: async userId => (userId === 22 ? "Priya Sharma" : "Ravi Kumar"),
      countOverturnedReportsBy: async () => 0,
      listLapsedHolds: async () => [],
      issueDecision: async () => ({ decisionId: 1 }),
      notify: async () => undefined,
    };
  }

  it("carries the report id, the reason, both accounts and the queue link", async () => {
    process.env.NO_SHOW_BAN_ENABLED = "true";
    const notices: NoShowFiledNotice[] = [];
    const app = express();
    app.use(express.json());
    registerNoShowRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 22, openId: "referrer" } }),
      store: async () => filingStore(),
      notifyOperator: notice => { notices.push(notice); },
    });
    const server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const address = server.address();
    const origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    try {
      const response = await fetch(`${origin}/api/safety-reports/no-show`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ referralRequestId: 500, callId: 7, reporterWasThere: true, details: "I waited 20 minutes." }),
      });
      expect(response.status).toBe(201);
    } finally {
      server.close();
    }
    expect(notices).toHaveLength(1);
    const mail = formatNoShowFiledNotice(notices[0]);
    expect(mail.subject).toContain("NS-9001");
    expect(mail.text).toContain("Report 9001 (reference NS-9001)");
    expect(mail.text).toContain("Reason: Did not turn up to an agreed call.");
    expect(mail.text).toContain("Reporter: Priya Sharma (user 22). Reported account: Ravi Kumar (user 11).");
    expect(mail.text).toMatch(/Review the queue: https:\/\/[^\s]+\/admin-review \(report 9001\)\./);
  });
});
