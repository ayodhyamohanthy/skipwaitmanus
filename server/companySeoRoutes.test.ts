// SEO-company-backend: the three public company SEO routes map each service answer to the status, headers and
// strict body the edge (src/companySeoEdge.ts) and the web reader (client/src/lib/companySeo.ts) accept.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { COMPANY_SEO_ENABLED, createCompanySeoDocumentSchema, createCompanySeoPublicationPageSchema, type CompanySeoDocument } from "../shared/companySeo";
import { registerCompanySeoRoutes } from "./companySeoRoutes";
import { notFoundDocument, type CompanySeoAnswer, type CompanySeoService } from "./companySeoService";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function readyDocument(): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => T0).parse({
    version: 1, state: "ready", identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" }, canonicalPath: "/explore/cedar-labs",
    name: "Cedar Labs", officialWebsite: "https://cedar-labs.com",
    jobs: [{ id: "j1", sourceKey: "greenhouse-1", title: "Engineer", locations: ["Bengaluru"], level: 4, jobFunction: "Engineering", publishedAt: iso(T0 - 3_600_000), applyUrl: "https://job-boards.greenhouse.io/cedarlabs/jobs/1" }],
    sources: [{ key: "greenhouse-1", provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/cedarlabs", checkedAt: iso(T0 - 60_000) }],
    checkedAt: iso(T0 - 60_000), total: 1, truncated: false, generatedAt: iso(T0), validUntil: iso(T0 - 60_000 + 6 * 3_600_000),
    digest: "a".repeat(64), indexable: true, presence: "present", demand: { state: "few" },
  });
}
function unavailableDocument(): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => T0).parse({
    version: 1, state: "unavailable", identity: { kind: "worldwide", domain: "northwind.com" }, canonicalPath: "/companies/northwind.com",
    name: "Northwind Robotics", officialWebsite: "https://northwind.com", jobs: [], sources: [], checkedAt: null, total: null, truncated: false,
    generatedAt: iso(T0), validUntil: iso(T0 + 60_000), digest: "b".repeat(64), indexable: false, presence: "unknown",
  });
}

function fakeService(answer: CompanySeoAnswer | Error = { kind: "document", status: 200, document: readyDocument() }) {
  return {
    lookup: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }),
    publications: vi.fn(async (cursor: string | null) => ({ version: 1 as const, publications: [], nextCursor: cursor === null ? "cedar-labs.com" : null })),
    refresh: vi.fn(),
  } satisfies Partial<Record<keyof CompanySeoService, unknown>>;
}
function appWith(service: ReturnType<typeof fakeService>, enabled = true) {
  const app = express();
  const build = vi.fn(() => service as unknown as CompanySeoService);
  registerCompanySeoRoutes(app, { enabled, now: () => T0, service: build });
  return { app, build };
}

describe("company SEO routes", () => {
  it("ships dark: the switch is off on main", () => {
    expect(COMPANY_SEO_ENABLED).toBe(false);
  });

  it("off: every route is 404 before the service, directory or store is even built", async () => {
    const service = fakeService();
    const { app, build } = appWith(service, false);
    for (const path of ["/api/company-seo/directory/cedar-labs", "/api/company-seo/worldwide/northwind.com", "/api/company-seo/publications", "/api/company-seo/publications?cursor=a.com"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect(build).not.toHaveBeenCalled();
  });

  it("200: the strict document, briefly cacheable, with the directory lookup the service received", async () => {
    const service = fakeService();
    const { app } = appWith(service);
    const res = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/json/);
    expect(res.headers["cache-control"]).toBe("public, max-age=60");
    expect(createCompanySeoDocumentSchema(() => T0).parse(res.body)).toMatchObject({ state: "ready", name: "Cedar Labs" });
    expect(service.lookup).toHaveBeenCalledWith({ version: 1, kind: "directory", slug: "cedar-labs" });
  });

  it("normalizes a worldwide host before the service sees it", async () => {
    const service = fakeService();
    const { app } = appWith(service);
    await request(app).get("/api/company-seo/worldwide/NorthWind.COM");
    expect(service.lookup).toHaveBeenCalledWith({ version: 1, kind: "worldwide", domain: "northwind.com" });
  });

  it("308: a same-origin, query-free canonical path and no body", async () => {
    const { app } = appWith(fakeService({ kind: "redirect", location: "/explore/cedar-labs" }));
    const res = await request(app).get("/api/company-seo/worldwide/cedarlabs.io").redirects(0);
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe("/explore/cedar-labs");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toBe("");
  });

  it("404 and 503 documents are no-store; 503 says when to retry", async () => {
    const missing = await request(appWith(fakeService({ kind: "document", status: 404, document: notFoundDocument(T0) })).app).get("/api/company-seo/directory/nobody");
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("no-store");
    expect(missing.body).toMatchObject({ state: "not_found", indexable: false });
    const down = await request(appWith(fakeService({ kind: "document", status: 503, document: unavailableDocument() })).app).get("/api/company-seo/worldwide/northwind.com");
    expect(down.status).toBe(503);
    expect(down.headers["cache-control"]).toBe("no-store");
    expect(down.headers["retry-after"]).toBe("60");
    expect(down.body).toMatchObject({ state: "unavailable", jobs: [], checkedAt: null });
  });

  it("a malformed slug or host is a 404 not-found document without a service call", async () => {
    const service = fakeService();
    const { app } = appWith(service);
    for (const path of ["/api/company-seo/directory/Not_A_Slug", "/api/company-seo/worldwide/127.0.0.1", "/api/company-seo/worldwide/gmail.com", "/api/company-seo/worldwide/a%2Fb.com", "/api/company-seo/worldwide/localhost"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ state: "not_found" });
    }
    expect(service.lookup).not.toHaveBeenCalled();
  });

  it("a thrown failure or an unreadable directory is a sanitized 503 with no driver detail", async () => {
    for (const answer of [new Error("connect ECONNREFUSED 10.0.0.1:3306"), { kind: "unreadable" as const }]) {
      const res = await request(appWith(fakeService(answer)).app).get("/api/company-seo/directory/cedar-labs");
      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("60");
      expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
    }
  });

  it("publications: one strict page, a normalized cursor only", async () => {
    const service = fakeService();
    const { app } = appWith(service);
    const first = await request(app).get("/api/company-seo/publications");
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(createCompanySeoPublicationPageSchema(() => T0).parse(first.body)).toEqual({ version: 1, publications: [], nextCursor: "cedar-labs.com" });
    expect(service.publications).toHaveBeenCalledWith(null);
    expect((await request(app).get("/api/company-seo/publications?cursor=cedar-labs.com")).status).toBe(200);
    expect(service.publications).toHaveBeenLastCalledWith("cedar-labs.com");
    for (const bad of ["Cedar-Labs.com", "https://a.com", "a.com/x", "127.0.0.1"]) {
      expect((await request(app).get("/api/company-seo/publications").query({ cursor: bad })).status).toBe(400);
    }
    expect((await request(app).get("/api/company-seo/publications?cursor=a.com&cursor=b.com")).status).toBe(400);
    expect((await request(app).get("/api/company-seo/publications?cursor[host]=a.com")).status).toBe(400);
    expect((await request(app).get("/api/company-seo/publications?cursor=")).status).toBe(200);
    expect(service.publications).toHaveBeenLastCalledWith(null);
  });

  it("publications: a storage failure is a sanitized 503", async () => {
    const service = fakeService();
    service.publications.mockRejectedValueOnce(new Error("ER_ACCESS_DENIED_ERROR for user 'root'"));
    const res = await request(appWith(service).app).get("/api/company-seo/publications");
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain("ER_ACCESS");
  });
});
