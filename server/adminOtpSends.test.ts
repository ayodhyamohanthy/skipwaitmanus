import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerAdminOtpSendRoutes } from "./adminOtpSends";

const admin = { account: { id: 1, role: "admin" } };
const member = { account: { id: 2, role: "seeker" } };

const row = { id: 7, event: "otp_send", plane: "r", latencyMs: 412, outcome: "sent", requestId: "req-1", addressHash: "abc123", createdAt: new Date("2026-12-21T15:55:08.000Z") };

function appWith(over: Partial<Parameters<typeof registerAdminOtpSendRoutes>[1]> = {}) {
  const readRows = vi.fn(async () => [row]);
  const app = express();
  registerAdminOtpSendRoutes(app, { resolveIdentity: async () => admin, readRows, ...over });
  return { app, readRows };
}

describe("GET /api/admin/otp-sends (P0-email-code-server readback)", () => {
  it("answers the newest send rows for an admin, with no address, code or link in them", async () => {
    const { app, readRows } = appWith();
    const res = await request(app).get("/api/admin/otp-sends?limit=5");
    expect(res.status).toBe(200);
    expect(readRows).toHaveBeenCalledWith({ limit: 5 });
    expect(res.body.rows).toEqual([{ id: 7, event: "otp_send", plane: "r", latencyMs: 412, outcome: "sent", requestId: "req-1", addressHash: "abc123", createdAt: "2026-12-21T15:55:08.000Z" }]);
    // The row is the proof, so it must carry the fields a report reads and nothing that identifies a person.
    expect(Object.keys(res.body.rows[0]).sort()).toEqual(["addressHash", "createdAt", "event", "id", "latencyMs", "outcome", "plane", "requestId"]);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("refuses a caller with no session and a caller who is not an admin, before reading anything", async () => {
    const signedOut = appWith({ resolveIdentity: async () => undefined });
    expect((await request(signedOut.app).get("/api/admin/otp-sends")).status).toBe(401);
    expect(signedOut.readRows).not.toHaveBeenCalled();
    const notAdmin = appWith({ resolveIdentity: async () => member });
    expect((await request(notAdmin.app).get("/api/admin/otp-sends")).status).toBe(403);
    expect(notAdmin.readRows).not.toHaveBeenCalled();
  });

  it("bounds the limit and defaults it rather than passing a caller's number through", async () => {
    const { app, readRows } = appWith();
    await request(app).get("/api/admin/otp-sends");
    expect(readRows).toHaveBeenLastCalledWith({ limit: 50 });
    await request(app).get("/api/admin/otp-sends?limit=100000");
    expect(readRows).toHaveBeenLastCalledWith({ limit: 200 });
    await request(app).get("/api/admin/otp-sends?limit=nonsense");
    expect(readRows).toHaveBeenLastCalledWith({ limit: 50 });
  });

  it("answers JSON when the read throws, never a worker exception", async () => {
    const { app } = appWith({ readRows: vi.fn(async () => { throw new Error("db down"); }) });
    const res = await request(app).get("/api/admin/otp-sends");
    expect(res.status).toBe(500);
    expect(res.body.error).toBeTruthy();
  });
});
