import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { BEST_BETS_PATH } from "../shared/bestBets";
import { registerBestBetsRoutes, type BestBetsRouteDeps } from "./bestBetsRoutes";

const response = {
  profilePrompt: false,
  bets: [{
    jobId: 9, title: "Senior Product Designer", companyName: "Acme", companySlug: "acme", location: "Bengaluru, India",
    workMode: "hybrid" as const, applyUrl: "https://example.com/jobs/9",
    reason: "Matches your title and city · a verified employee can see requests", canReferNow: true,
  }],
};

function appWith(overrides: Partial<BestBetsRouteDeps> = {}) {
  const resolveIdentity = vi.fn(async () => ({ account: { id: 7, role: "user" } }));
  const getBestBets = vi.fn(async () => response);
  const app = express();
  registerBestBetsRoutes(app, { resolveIdentity, getBestBets, enabled: () => true, ...overrides });
  return { app, resolveIdentity, getBestBets };
}

describe("GET /api/best-bets route (D-456, D-475)", () => {
  it("answers 404 private, no-store before identity or any read while the switch is off", async () => {
    const { app, resolveIdentity, getBestBets } = appWith({ enabled: () => false });
    const result = await request(app).get(BEST_BETS_PATH).expect(404);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(getBestBets).not.toHaveBeenCalled();
  });

  it("requires a signed-in account when enabled", async () => {
    const { app, getBestBets } = appWith({ resolveIdentity: async () => undefined });
    const result = await request(app).get(BEST_BETS_PATH).expect(401);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(getBestBets).not.toHaveBeenCalled();
  });

  it("refuses a client-supplied filter before reading the profile", async () => {
    const { app, getBestBets } = appWith();
    await request(app).get(`${BEST_BETS_PATH}?q=designer`).expect(400);
    expect(getBestBets).not.toHaveBeenCalled();
  });

  it("returns only the strict profile-driven response", async () => {
    const { app, getBestBets } = appWith();
    const result = await request(app).get(BEST_BETS_PATH).expect(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.body).toEqual(response);
    expect(getBestBets).toHaveBeenCalledWith(7);
  });

  it("answers a generic 503 when the read fails or the response breaks its strict schema", async () => {
    const failing = appWith({ getBestBets: async () => { throw new Error("select * from profiles failed"); } });
    const failed = await request(failing.app).get(BEST_BETS_PATH).expect(503);
    expect(failed.body).toEqual({ error: "We could not load your best bets. Try again." });
    expect(JSON.stringify(failed.body)).not.toContain("profiles");
    const invalid = appWith({ getBestBets: async () => ({ profilePrompt: false, bets: Array.from({ length: 11 }, () => response.bets[0]) }) });
    await request(invalid.app).get(BEST_BETS_PATH).expect(503);
  });
});
