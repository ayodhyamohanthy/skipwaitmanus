// FIT-packet (D-553, packet docs/plans/DESK-strategy.md): the referrer's review facts loader and route.
// Pure builder tests plus route tests with injected identity/loader; no database and no network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { FIT_PACKET_NO_SCORE_NOTE, fitPacketPath, fitPacketResponseSchema, type FitPacketResponse } from "../shared/fitPacket";
import {
  buildFitPacket, getFitPacket, registerFitPacketRoutes,
  type FitPacketDetail, type FitPacketLoaderDeps, type FitPacketSeekerSignals,
} from "./fitPacket";

const detail = (over: Partial<FitPacketDetail> = {}): FitPacketDetail => ({
  id: 9,
  title: "Senior Backend Engineer",
  targetRoleUrl: "https://www.acme.com/careers/123",
  companyDomain: "acme.com",
  jobFunction: "Engineering",
  candidateMessage: "I have five years of backend experience building payment systems and leading small teams.",
  attachments: [{ mimeType: "application/pdf", fileSize: 245_760 }],
  ...over,
});

const signals = (over: Partial<FitPacketSeekerSignals> = {}): FitPacketSeekerSignals => ({
  emailPresent: true,
  currentTitle: "Backend Engineer",
  headline: null,
  openTo: null,
  ...over,
});

describe("buildFitPacket", () => {
  it("separates what SkipWait checked from what the seeker stated, with a deterministic field match", () => {
    const packet = buildFitPacket({ requestId: 9, detail: detail(), signals: signals() });
    expect(packet).toMatchObject({ requestId: 9, roleTitle: "Senior Backend Engineer", companyDomain: "acme.com", noScoreNote: FIT_PACKET_NO_SCORE_NOTE });
    expect(packet.verified.map(fact => fact.key)).toEqual(["email", "official_link", "resume_file", "note"]);
    expect(packet.verified.find(fact => fact.key === "resume_file")?.label).toBe("Resume attached (PDF, 240 KB)");
    expect(packet.claimed.map(fact => fact.key)).toEqual(["note", "resume", "profile"]);
    expect(packet.match).toMatchObject({ state: "same", roleFunction: "Engineering", profileFunctions: ["Engineering"], label: "Same field: Engineering" });
    expect(fitPacketResponseSchema.parse(packet)).toEqual(packet);
  });

  it("says Different field when the role and the stated profile differ, and never Strong or a score", () => {
    const packet = buildFitPacket({ requestId: 9, detail: detail({ jobFunction: "Sales" }), signals: signals({ currentTitle: "Backend Engineer" }) });
    expect(packet.match.state).toBe("different");
    expect(packet.match.label).toBe("Different field");
    expect(JSON.stringify({ verified: packet.verified, claimed: packet.claimed, match: packet.match })).not.toMatch(/strong|score|fit %|rank/i);
  });

  it("never guesses when the role or the profile does not name a field", () => {
    const noRole = buildFitPacket({ requestId: 9, detail: detail({ jobFunction: null }), signals: signals() });
    expect(noRole.match.state).toBe("unknown");
    const noProfile = buildFitPacket({ requestId: 9, detail: detail(), signals: signals({ currentTitle: null, headline: null, openTo: null }) });
    expect(noProfile.match.state).toBe("unknown");
    expect(noProfile.claimed.find(fact => fact.key === "profile")?.label).toBe("Stated profile field: not given");
  });

  it("never includes the seeker's name, email, file name or note text", () => {
    const packet = buildFitPacket({ requestId: 9, detail: detail({ candidateName: "Rao Verma", attachments: [{ fileName: "Rao_Verma_Resume.pdf", mimeType: "application/pdf", fileSize: 245_760 }] }), signals: signals() });
    const text = JSON.stringify(packet);
    expect(text).not.toMatch(/Rao|Verma|@|Rao_Verma|payment systems/i);
    expect(text).not.toContain("candidateName");
  });

  it("omits facts that are absent instead of inventing them", () => {
    const packet = buildFitPacket({ requestId: 9, detail: detail({ targetRoleUrl: null, candidateMessage: "", attachments: [] }), signals: signals({ emailPresent: false }) });
    expect(packet.verified).toEqual([]);
    expect(packet.claimed.map(fact => fact.key)).toEqual(["profile"]);
  });
});

describe("getFitPacket", () => {
  const deps = (over: Partial<FitPacketLoaderDeps> = {}): FitPacketLoaderDeps => ({
    getDetail: vi.fn(async () => detail()),
    loadSignals: vi.fn(async () => signals()),
    ...over,
  });

  it("returns null when the request is not this referrer's claimed request", async () => {
    const d = deps({ getDetail: async () => undefined });
    expect(await getFitPacket(7, 9, d)).toBeNull();
    expect(d.loadSignals).not.toHaveBeenCalled();
  });

  it("loads the seeker's profile signals only after the detail authorizes the request", async () => {
    const d = deps();
    const packet = await getFitPacket(7, 9, d);
    expect(packet?.requestId).toBe(9);
    expect(d.loadSignals).toHaveBeenCalledWith(9);
  });
});

describe("GET /api/company-referrals/:requestId/fit-packet", () => {
  const packet: FitPacketResponse = buildFitPacket({ requestId: 9, detail: detail(), signals: signals() });
  const appWith = (over: Partial<Parameters<typeof registerFitPacketRoutes>[1]> = {}) => {
    const app = express();
    registerFitPacketRoutes(app, {
      resolveIdentity: async req => (req.header("x-test-user") === "referrer" ? { account: { id: 7 } } : undefined),
      loadFitPacket: async () => packet,
      ...over,
    });
    return { app };
  };

  it("answers 401 signed out with private, no-store and reads nothing", async () => {
    const loadFitPacket = vi.fn(async () => packet);
    const { app } = appWith({ loadFitPacket });
    const response = await request(app).get(fitPacketPath(9));
    expect(response.status).toBe(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "Sign in with your work email to review this request" });
    expect(loadFitPacket).not.toHaveBeenCalled();
  });

  it("answers 404 for an invalid or unavailable request", async () => {
    const { app } = appWith({ loadFitPacket: async () => null });
    expect((await request(app).get("/api/company-referrals/0/fit-packet").set("x-test-user", "referrer")).status).toBe(404);
    const missing = await request(app).get(fitPacketPath(9)).set("x-test-user", "referrer");
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("private, no-store");
    expect(missing.body).toEqual({ error: "This private request is not available to your verified employee account." });
  });

  it("returns the strict packet for the assigned referrer", async () => {
    const { app } = appWith();
    const response = await request(app).get(fitPacketPath(9)).set("x-test-user", "referrer");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(packet);
  });

  it("answers 500 without leaking the error when the packet cannot be loaded", async () => {
    const { app } = appWith({ loadFitPacket: async () => { throw new Error("database password leaked"); } });
    const response = await request(app).get(fitPacketPath(9)).set("x-test-user", "referrer");
    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "We could not load the fit packet" });
    expect(JSON.stringify(response.body)).not.toContain("password");
  });
});
