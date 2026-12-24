// PITCH-card (D-556, packet docs/plans/FEATURE-map-gaps.md): prefill route tests with injected
// identity/loader; no database and no network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { PITCH_CARD_LIMITS, PITCH_CARD_PATH, pitchCardPrefillResponseSchema } from "../shared/pitchCard";
import { registerPitchCardRoutes, shapePitchCardPrefill } from "./pitchCardRoutes";

describe("shapePitchCardPrefill", () => {
  it("shapes a real profile row into the strict prefill: skills split and deduped, target roles parsed, location with city fallback", () => {
    const prefill = shapePitchCardPrefill({
      skills: "TypeScript, Go; typescript\nSQL",
      company: " Acme ",
      openTo: JSON.stringify(["Senior Backend Engineer", "staff engineer", "SENIOR BACKEND ENGINEER"]),
      location: "Bengaluru",
      searchCity: "Pune",
    });
    expect(prefill).toEqual({
      skills: ["TypeScript", "Go", "SQL"],
      currentCompany: "Acme",
      targetRoles: ["Senior Backend Engineer", "staff engineer"],
      location: "Bengaluru",
    });
    expect(pitchCardPrefillResponseSchema.parse({ prefill })).toEqual({ prefill });
  });

  it("leaves every missing or unusable value empty instead of inventing one", () => {
    expect(shapePitchCardPrefill(undefined)).toEqual({ skills: [], currentCompany: null, targetRoles: [], location: null });
    expect(shapePitchCardPrefill({ skills: "<b>Go</b>, \u0007", company: "", openTo: "not json", location: null, searchCity: "Pune" }))
      .toEqual({ skills: [], currentCompany: null, targetRoles: [], location: "Pune" });
    expect(shapePitchCardPrefill({ openTo: JSON.stringify(["ok", "<i>x</i>", 7, null]) }).targetRoles).toEqual(["ok"]);
  });

  it("caps every list and ignores over-length values", () => {
    const skills = Array.from({ length: PITCH_CARD_LIMITS.skills + 5 }, (_, index) => `skill-${index}`);
    const roles = Array.from({ length: PITCH_CARD_LIMITS.targetRoles + 3 }, (_, index) => `role-${index}`);
    const prefill = shapePitchCardPrefill({
      skills: [...skills, "x".repeat(PITCH_CARD_LIMITS.skill + 1)].join(", "),
      openTo: JSON.stringify(roles),
      location: "x".repeat(PITCH_CARD_LIMITS.location + 1),
    });
    expect(prefill.skills).toHaveLength(PITCH_CARD_LIMITS.skills);
    expect(prefill.targetRoles).toHaveLength(PITCH_CARD_LIMITS.targetRoles);
    expect(prefill.skills).not.toContain("x".repeat(PITCH_CARD_LIMITS.skill + 1));
    expect(prefill.location).toBeNull();
  });
});

describe("GET /api/pitch-card", () => {
  const appWith = (over: Partial<Parameters<typeof registerPitchCardRoutes>[1]> = {}) => {
    const app = express();
    registerPitchCardRoutes(app, {
      resolveIdentity: async req => (req.header("x-test-user") === "seeker" ? { account: { id: 42 } } : undefined),
      loadPrefill: async () => ({ skills: ["TypeScript"], currentCompany: "Acme", targetRoles: ["Product Manager"], location: "Pune" }),
      ...over,
    });
    return { app };
  };

  it("answers 401 signed out with private, no-store and reads nothing", async () => {
    const loadPrefill = vi.fn(async () => ({ skills: [], currentCompany: null, targetRoles: [], location: null }));
    const { app } = appWith({ loadPrefill });
    const response = await request(app).get(PITCH_CARD_PATH);
    expect(response.status).toBe(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Sign in to see your pitch card details" });
    expect(loadPrefill).not.toHaveBeenCalled();
  });

  it("loads only the signed-in account's own facts, never a user id from the request", async () => {
    const loadPrefill = vi.fn(async () => ({ skills: ["TypeScript"], currentCompany: "Acme", targetRoles: ["Product Manager"], location: "Pune" }));
    const { app } = appWith({ loadPrefill });
    const response = await request(app).get(`${PITCH_CARD_PATH}?userId=7`).set("x-test-user", "seeker");
    expect(response.status).toBe(200);
    expect(loadPrefill).toHaveBeenCalledTimes(1);
    expect(loadPrefill).toHaveBeenCalledWith(42);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ prefill: { skills: ["TypeScript"], currentCompany: "Acme", targetRoles: ["Product Manager"], location: "Pune" } });
  });

  it("returns an honest empty prefill for an account with no profile facts yet", async () => {
    const { app } = appWith({ loadPrefill: async () => shapePitchCardPrefill(undefined) });
    const response = await request(app).get(PITCH_CARD_PATH).set("x-test-user", "seeker");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ prefill: { skills: [], currentCompany: null, targetRoles: [], location: null } });
  });

  it("answers 500 with a plain message and leaks nothing when the prefill cannot be loaded", async () => {
    const { app } = appWith({ loadPrefill: async () => { throw new Error("database password leaked"); } });
    const response = await request(app).get(PITCH_CARD_PATH).set("x-test-user", "seeker");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "We could not load your profile details. Try again." });
    expect(JSON.stringify(response.body)).not.toContain("password");
  });
});
