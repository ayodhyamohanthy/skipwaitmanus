// RADAR-seeker-home (D-552): the strict read route and its pure assembly.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { SEEKER_RADAR_LOAD_ERROR, SEEKER_RADAR_PATH, SEEKER_RADAR_SIGN_IN_ERROR } from "../shared/seekerRadar";
import { buildSeekerRadar, registerSeekerRadarRoutes, type BuildSeekerRadarInput, type SeekerRadarLoader } from "./seekerRadarRoutes";

const NOW = Date.parse("2026-12-18T10:00:00.000Z");
const SINCE = "2026-12-11T10:00:00.000Z";
const company = (id: number, slug: string) => ({ id, slug, name: slug.replace(/^\w/, c => c.toUpperCase()), status: "listed" });
const domains = [
  { companyId: 1, domain: "wipro.com" }, { companyId: 2, domain: "stripe.com" }, { companyId: 3, domain: "hidden.example" },
];
const base = (overrides: Partial<BuildSeekerRadarInput> = {}): BuildSeekerRadarInput => ({
  nowMs: NOW, since: SINCE,
  companies: [company(1, "wipro"), company(2, "stripe"), { id: 3, slug: "hidden", name: "Hidden", status: "hidden" }],
  domains,
  presentCompanyIds: new Set([1]),
  alertCompanySlugs: [],
  openCompanyIds: [],
  requests: [],
  roles: [],
  circleCompanySlugs: null,
  ...overrides,
});

describe("buildSeekerRadar (D-552, RADAR-seeker-home)", () => {
  it("unions saved alerts, open-to-referrals and requested companies by company, with sorted sources", () => {
    const radar = buildSeekerRadar(base({
      alertCompanySlugs: ["wipro"],
      openCompanyIds: [1, 2],
      requests: [{ companyDomain: "WIPRO.com", status: "approved", updatedAt: "2026-12-17T09:00:00Z" }],
    }));
    expect(radar.since).toBe(SINCE);
    expect(radar.targets.map(t => [t.slug, t.sources])).toEqual([
      ["stripe", ["open_to_referrals"]],
      ["wipro", ["saved_alert", "open_to_referrals", "requested"]],
    ]);
    expect(radar.targets[1]).toMatchObject({ insiderCoverage: "present", circleCoverage: null, requestState: "approved" });
    expect(radar.targets[0].insiderCoverage).toBe("none");
  });

  it("keeps only listed directory companies with a known domain mapping", () => {
    const radar = buildSeekerRadar(base({
      alertCompanySlugs: ["hidden", "unknown"], openCompanyIds: [3],
      requests: [{ companyDomain: "hidden.example", status: "pending", updatedAt: "2026-12-17T09:00:00Z" }],
    }));
    expect(radar.targets).toEqual([]);
  });

  it("reports the latest request state and maps each status truthfully", () => {
    const radar = buildSeekerRadar(base({
      requests: [
        { companyDomain: "wipro.com", status: "pending", updatedAt: "2026-12-15T09:00:00Z" },
        { companyDomain: "wipro.com", status: "interview", updatedAt: "2026-12-17T09:00:00Z" },
        { companyDomain: "wipro.com", status: "not-a-state", updatedAt: "2026-12-16T09:00:00Z" },
      ],
    }));
    expect(radar.targets[0].requestState).toBe("interview");
  });

  it("lists at most five new roles per company, newest first, skipping malformed rows", () => {
    const roles = Array.from({ length: 7 }, (_, index) => ({
      id: index + 1, companyId: 1, title: `Role ${index + 1}`, rawLocation: "Bengaluru",
      applyUrl: `https://wipro.com/jobs/${index + 1}`, publishedAt: new Date(Date.parse(SINCE) + index * 1000).toISOString(),
    }));
    roles.push({ id: 99, companyId: 1, title: "Broken", rawLocation: null, applyUrl: "not-a-url", publishedAt: SINCE });
    const radar = buildSeekerRadar(base({ roles, alertCompanySlugs: ["wipro"] }));
    expect(radar.targets[0].newRoles.map(r => r.id)).toEqual([7, 6, 5, 4, 3]);
    expect(radar.targets[0].newRoles[0].location).toBe("Bengaluru");
  });

  it("sets circleCoverage from the circles read only when it is present", () => {
    expect(buildSeekerRadar(base({ circleCompanySlugs: new Set(["wipro"]) })).targets).toEqual([]);
    const withTarget = buildSeekerRadar(base({ alertCompanySlugs: ["wipro", "stripe"], circleCompanySlugs: new Set(["wipro"]) }));
    expect(withTarget.targets.map(t => [t.slug, t.circleCoverage])).toEqual([["stripe", false], ["wipro", true]]);
  });

  it("caps targets at the contract maximum", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({ id: index + 1, slug: `co${index}`, name: `Co ${index}`, status: "listed" }));
    const alertCompanySlugs = many.map(row => row.slug);
    const radar = buildSeekerRadar(base({ companies: many, domains: [], alertCompanySlugs }));
    expect(radar.targets).toHaveLength(50);
  });
});

function appWith(loadRadar: SeekerRadarLoader, signedIn = true) {
  const app = express();
  registerSeekerRadarRoutes(app, {
    resolveIdentity: async () => signedIn ? { account: { id: 7 } } : undefined,
    loadRadar,
    now: () => NOW,
  });
  return app;
}

describe("GET /api/seeker/radar (D-552)", () => {
  it("answers 401 with a plain sign-in sentence when signed out", async () => {
    const loadRadar = vi.fn<SeekerRadarLoader>();
    const res = await request(appWith(loadRadar, false)).get(SEEKER_RADAR_PATH);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: SEEKER_RADAR_SIGN_IN_ERROR });
    expect(loadRadar).not.toHaveBeenCalled();
  });

  it("refuses malformed and unknown query keys before loading", async () => {
    const loadRadar = vi.fn<SeekerRadarLoader>();
    const app = appWith(loadRadar);
    expect((await request(app).get(`${SEEKER_RADAR_PATH}?since=last-week`)).status).toBe(400);
    expect((await request(app).get(`${SEEKER_RADAR_PATH}?limit=5`)).status).toBe(400);
    expect(loadRadar).not.toHaveBeenCalled();
  });

  it("returns the strict payload with the resolved since window and private, no-store", async () => {
    const loadRadar = vi.fn<SeekerRadarLoader>(async ({ since }) => buildSeekerRadar(base({ since, alertCompanySlugs: ["wipro"] })));
    const res = await request(appWith(loadRadar)).get(`${SEEKER_RADAR_PATH}?since=2026-12-12T00:00:00.000Z`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.since).toBe("2026-12-12T00:00:00.000Z");
    expect(res.body.generatedAt).toBe(new Date(NOW).toISOString());
    expect(res.body.targets.map((t: { slug: string }) => t.slug)).toEqual(["wipro"]);
    expect(loadRadar).toHaveBeenCalledWith({ userId: 7, since: "2026-12-12T00:00:00.000Z", nowMs: NOW });
  });

  it("defers to the default window when since is absent and answers 503 with fixed text when loading fails", async () => {
    const seen: string[] = [];
    const ok = await request(appWith(async ({ since }) => { seen.push(since); return buildSeekerRadar(base({ since })); })).get(SEEKER_RADAR_PATH);
    expect(ok.status).toBe(200);
    expect(seen).toEqual([new Date(NOW - 7 * 24 * 60 * 60 * 1000).toISOString()]);
    const failed = await request(appWith(async () => { throw new Error("database down somewhere private"); })).get(SEEKER_RADAR_PATH);
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({ error: SEEKER_RADAR_LOAD_ERROR });
    expect(JSON.stringify(failed.body)).not.toContain("database");
  });
});
