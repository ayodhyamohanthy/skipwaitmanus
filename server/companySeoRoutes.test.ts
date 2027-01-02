// SEO-company-backend: the three public company SEO routes map each service answer to the status, headers and
// strict body the edge (src/companySeoEdge.ts) and the web reader (client/src/lib/companySeo.ts) accept.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { COMPANY_SEO_ENABLED, createCompanySeoDocumentSchema, createCompanySeoPublicationPageSchema, type CompanySeoDocument } from "../shared/companySeo";
import { COMPANY_SEO_COLD_LOOKUP_GRACE_MS, COMPANY_SEO_FALLBACK_MAX_AGE_MS, COMPANY_SEO_LOOKUP_DEADLINE_MS, createCompanySeoDirectoryCache, registerCompanySeoRoutes } from "./companySeoRoutes";
import { notFoundDocument, type CompanySeoAnswer, type CompanySeoService } from "./companySeoService";
import { captureServerError } from "./sentry";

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

describe("company SEO directory cache and lookup deadline", () => {
  it("reads the directory once for every lookup inside the window, and shares one read between concurrent callers", async () => {
    let loads = 0;
    let clock = T0;
    const cache = createCompanySeoDirectoryCache(async () => { loads += 1; return { records: loads }; }, { ttlMs: 60_000, now: () => clock });
    const [a, b] = await Promise.all([cache.read(), cache.read()]);
    expect(loads).toBe(1);
    expect(a).toEqual(b);
    await cache.read();
    expect(loads).toBe(1);
    clock = T0 + 60_001;
    // COMPANY-seo-directory-swr: past the TTL the last good view answers immediately and the read runs behind it,
    // so the next lookup sees the new view without anyone having waited for it.
    expect(await cache.read()).toEqual({ records: 1 });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(loads).toBe(2);
    expect(await cache.read()).toEqual({ records: 2 });
  });

  it("serves the last good directory when a refresh fails, and throws only when it never had one", async () => {
    let fail = false;
    let clock = T0;
    const cache = createCompanySeoDirectoryCache(async () => { if (fail) throw new Error("db down"); return { records: 1 }; }, { ttlMs: 1_000, now: () => clock });
    expect(await cache.read()).toEqual({ records: 1 });
    fail = true;
    clock = T0 + 2_000;
    expect(await cache.read()).toEqual({ records: 1 });
    const cold = createCompanySeoDirectoryCache(async () => { throw new Error("db down"); }, { ttlMs: 1_000, now: () => clock });
    await expect(cold.read()).rejects.toThrow("db down");
  });

  // COMPANY-seo-directory-swr (2 Jan 2027): the four shapes that produced six live 503s. Past the TTL the cache used
  // to hand back the pending read, so a hanging directory load held every lookup; the old fallback only covered a
  // load that rejected. A warm process now answers from its last good view in every case, and only a process that
  // has never loaded one waits.
  it("serves the last good view immediately when a refresh hangs past the TTL", async () => {
    let clock = T0;
    let hang = false;
    const cache = createCompanySeoDirectoryCache(async () => {
      if (hang) return new Promise<{ records: number }>(() => { /* never settles */ });
      return { records: 1 };
    }, { ttlMs: 1_000, now: () => clock });
    expect(await cache.read()).toEqual({ records: 1 });
    hang = true;
    clock = T0 + 2_000;
    const started = Date.now();
    expect(await cache.read()).toEqual({ records: 1 });
    // The hang must not be waited on at all: the stale view is the answer, and the refresh runs behind it.
    expect(Date.now() - started).toBeLessThan(200);
  });

  it("serves the last good view when a refresh rejects past the TTL, and still shares one read", async () => {
    let clock = T0;
    let fail = false;
    let loads = 0;
    const cache = createCompanySeoDirectoryCache(async () => { loads += 1; if (fail) throw new Error("db down"); return { records: 1 }; }, { ttlMs: 1_000, now: () => clock });
    expect(await cache.read()).toEqual({ records: 1 });
    fail = true;
    clock = T0 + 2_000;
    expect(await cache.read()).toEqual({ records: 1 });
    expect(loads).toBe(2);
  });

  it("still waits when it has never loaded a view, and a hung first load is the one case with nothing to serve", async () => {
    const cache = createCompanySeoDirectoryCache(async () => new Promise<{ records: number }>(() => { /* never settles */ }), { ttlMs: 1_000, now: () => T0 });
    const settled = await Promise.race([cache.read().then(() => "resolved"), new Promise(resolve => setTimeout(() => resolve("pending"), 150))]);
    expect(settled).toBe("pending");
  });

  it("rejects a first load that throws, because there is no view to fall back to", async () => {
    const cache = createCompanySeoDirectoryCache(async () => { throw new Error("db down"); }, { ttlMs: 1_000, now: () => T0 });
    await expect(cache.read()).rejects.toThrow("db down");
  });

  it("answers 503 when a lookup runs long and nothing has been served yet", async () => {
    const slow = { ...fakeService(), lookup: vi.fn(() => new Promise<CompanySeoAnswer>(() => { /* never settles */ })) };
    const { app } = appWith(slow as ReturnType<typeof fakeService>);
    const started = Date.now();
    const response = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(response.status).toBe(503);
    // D-1104: a cold lookup now gets the deadline plus the cold grace before the 503, because there is no page to
    // fall back on and a first lookup is the one that reads a live board. The bound moved; the answer did not.
    expect(Date.now() - started).toBeLessThan(COMPANY_SEO_LOOKUP_DEADLINE_MS + COMPANY_SEO_COLD_LOOKUP_GRACE_MS + 2_000);
  });

  // D-1104: the shape that regressed on 22 Dec 2026 (SKIPWAIT-BACKEND-3M). A container that had started minutes
  // earlier answered 503 "Company pages are unavailable right now" for /api/company-seo/directory/biorender
  // because its first lookup read the company's live board and ran past the 2.5s deadline with no page to fall
  // back on; the same page answered 200 a second later. The morning's fix covered only the warm path, so this
  // test covers the cold one: a first lookup that finishes inside the grace answers the page, not a 503.
  it("serves a cold first lookup that runs past the deadline but finishes inside the cold grace", async () => {
    const service = {
      ...fakeService(),
      lookup: vi.fn(async () => {
        await new Promise(resolve => setTimeout(resolve, COMPANY_SEO_LOOKUP_DEADLINE_MS + 1_000));
        return { kind: "document", status: 200, document: readyDocument() } as CompanySeoAnswer;
      }),
    };
    const { app } = appWith(service as ReturnType<typeof fakeService>);
    const response = await request(app).get("/api/company-seo/directory/biorender");
    expect(response.status).toBe(200);
    expect(response.body.identity.slug).toBe("cedar-labs"); // the fake service's own document
  }, 20_000);

  // D-1104 (2): a burst of cold requests for one page shares one lookup and one wait, so a fresh container
  // cannot stack several long waits (and several board reads) against the same slug.
  it("shares one lookup between concurrent requests for the same page", async () => {
    let calls = 0;
    const service = {
      ...fakeService(),
      lookup: vi.fn(async () => {
        calls += 1;
        await new Promise(resolve => setTimeout(resolve, COMPANY_SEO_LOOKUP_DEADLINE_MS + 1_000));
        return { kind: "document", status: 200, document: readyDocument() } as CompanySeoAnswer;
      }),
    };
    const { app } = appWith(service as ReturnType<typeof fakeService>);
    const [first, second] = await Promise.all([
      request(app).get("/api/company-seo/directory/biorender"),
      request(app).get("/api/company-seo/directory/biorender"),
    ]);
    expect(calls).toBe(1);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
  }, 20_000);

  // SEO-directory-503-capture (28 Dec 2026): the deadline branch and the throw branch answer the same 503, with the
  // same Retry-After and the same sentence, and differed only in whether Sentry saw a capture. Four samples that
  // day had to be reasoned out from their durations because the answer itself could not say which branch produced
  // it. The capture is what makes the next occurrence identify itself.
  it("captures the deadline when there is no snapshot to serve", async () => {
    vi.mocked(captureServerError).mockClear();
    const slow = { ...fakeService(), lookup: vi.fn(() => new Promise<CompanySeoAnswer>(() => { /* never settles */ })) };
    const { app } = appWith(slow as ReturnType<typeof fakeService>);
    const response = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(response.status).toBe(503);
    expect(vi.mocked(captureServerError)).toHaveBeenCalledTimes(1);
    const [error, context] = vi.mocked(captureServerError).mock.calls[0];
    expect(String((error as Error).message)).toContain("deadline");
    const fields = context as { route?: string; reason?: string; stage?: string; hadLastServed?: boolean };
    expect(fields.route).toContain("company-seo");
    // ALERT-names-the-path (2 Jan 2027): the capture says which of the three ways the 503 happened. Nothing has
    // been served for this page, so the cold grace ran and stage says so rather than leaving it to the duration.
    expect(fields.reason).toBe("deadline_expired");
    expect(fields.stage).toBe("cold_grace");
    expect(fields.hadLastServed).toBe(false);
  }, 20_000);

  // ALERT-names-the-path (2 Jan 2027): the other way to the same 503. The rejected lookup carries the error itself,
  // which is the only thing that says whether the directory view, the snapshot or the aggregates failed.
  it("names a rejected lookup apart from an expired deadline", async () => {
    vi.mocked(captureServerError).mockClear();
    const { app } = appWith(fakeService(new Error("directory view read failed")));
    const response = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(response.status).toBe(503);
    const calls = vi.mocked(captureServerError).mock.calls;
    expect(calls).toHaveLength(1);
    const [error, context] = calls[0];
    expect(String((error as Error).message)).toBe("directory view read failed");
    expect((context as { reason?: string }).reason).toBe("lookup_rejected");
  }, 20_000);

  // ALERT-names-the-page (1 Jan 2027): the alert for this route used to say `:slug` and a duration, which is enough
  // to count a fault and not enough to find it. The page is recorded at the top of the handler, before any await, so
  // a lookup that never finishes still names itself. Asserted at the moment the response is written, because that is
  // the last point at which the capture middleware can still see it.
  it("names the page on the response that answers 503", async () => {
    const slow = { ...fakeService(), lookup: vi.fn(() => new Promise<CompanySeoAnswer>(() => { /* never settles */ })) };
    const app = express();
    let detail: unknown;
    app.use((_req, res, next) => {
      const json = res.json.bind(res);
      res.json = (body: unknown) => { detail = res.locals.alertDetail; return json(body); };
      next();
    });
    registerCompanySeoRoutes(app, { enabled: true, now: () => T0, service: vi.fn(() => slow as unknown as CompanySeoService) });
    const response = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(response.status).toBe(503);
    expect(detail).toEqual({ label: "slug", value: "cedar-labs" });
  }, 20_000);

  // The other direction: a served snapshot is a slow answer, not a failure. Capturing it would make every slow
  // lookup look like an error and bury the ones that really had nothing to serve.
  it("does not capture when it serves the snapshot it last served", async () => {
    vi.mocked(captureServerError).mockClear();
    let slow = false;
    const service = {
      ...fakeService(),
      lookup: vi.fn(async () => {
        if (slow) return new Promise<CompanySeoAnswer>(() => { /* never settles */ });
        return { kind: "document", status: 200, document: readyDocument() } as CompanySeoAnswer;
      }),
    };
    const { app } = appWith(service as ReturnType<typeof fakeService>);
    expect((await request(app).get("/api/company-seo/directory/cedar-labs")).status).toBe(200);
    slow = true;
    expect((await request(app).get("/api/company-seo/directory/cedar-labs")).status).toBe(200);
    expect(vi.mocked(captureServerError)).not.toHaveBeenCalled();
  }, 20_000);

  it("serves the page it last served rather than a 503 when a later lookup runs long", async () => {
    let slow = false;
    const service = {
      ...fakeService(),
      lookup: vi.fn(async () => {
        if (slow) return new Promise<CompanySeoAnswer>(() => { /* never settles */ });
        return { kind: "document", status: 200, document: readyDocument() } as CompanySeoAnswer;
      }),
    };
    const { app } = appWith(service as ReturnType<typeof fakeService>);
    const first = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(first.status).toBe(200);
    slow = true;
    const second = await request(app).get("/api/company-seo/directory/cedar-labs");
    expect(second.status).toBe(200);
    expect(second.body.identity.slug).toBe("cedar-labs");
    const maxAge = Number(/max-age=(\d+)/.exec(String(second.headers["cache-control"]))?.[1] ?? "0");
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(Math.floor(COMPANY_SEO_FALLBACK_MAX_AGE_MS / 1000));
  });
});

describe("company SEO routes", () => {
  it("released: the switch is on", () => {
    expect(COMPANY_SEO_ENABLED).toBe(true);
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


  it("an empty document is never stored, and a document with jobs still is", async () => {
    // Cache the positive, never the negative (owner, 21 Dec 2026): an empty list is the wrong answer, not a
    // slower right one, and a cached copy of it is what told a seeker Wiz had no jobs minutes after its sync.
    const empty = createCompanySeoDocumentSchema(() => T0).parse({
      ...readyDocument(), state: "empty", jobs: [], sources: [], total: 0, indexable: false,
    });
    const emptyApp = appWith(fakeService({ kind: "document", status: 200, document: empty }));
    const emptyRes = await request(emptyApp.app).get("/api/company-seo/directory/cedar-labs");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers["cache-control"]).toBe("no-store");

    const readyApp = appWith(fakeService({ kind: "document", status: 200, document: readyDocument() }));
    const readyRes = await request(readyApp.app).get("/api/company-seo/directory/cedar-labs");
    expect(readyRes.headers["cache-control"]).toBe("public, max-age=60");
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

  it("404 documents are no-store; a 503 is cached for exactly its retry window", async () => {
    const missing = await request(appWith(fakeService({ kind: "document", status: 404, document: notFoundDocument(T0) })).app).get("/api/company-seo/directory/nobody");
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("no-store");
    expect(missing.body).toMatchObject({ state: "not_found", indexable: false });
    const down = await request(appWith(fakeService({ kind: "document", status: 503, document: unavailableDocument() })).app).get("/api/company-seo/worldwide/northwind.com");
    expect(down.status).toBe(503);
    // SEO-503-shared-cache: a transient answer cached for the window it asks the client to wait, so retries collapse
    // into one origin request instead of sixty an hour.
    expect(down.headers["cache-control"]).toBe("public, max-age=60, s-maxage=60");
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
    // SEO-503-shared-cache: both of these are page-level transients - the route turns a thrown failure into the same
    // unreadable answer - so both are cached for the retry window, which is what the answer asks the client to wait.
    for (const answer of [{ kind: "unreadable" as const }, new Error("connect ECONNREFUSED 10.0.0.1:3306")]) {
      const res = await request(appWith(fakeService(answer)).app).get("/api/company-seo/directory/cedar-labs");
      expect(res.headers["cache-control"]).toBe("public, max-age=60, s-maxage=60");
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

describe("company SEO directory cache lifetime override", () => {
  it("keeps 60 seconds by default and only accepts a readable non-negative override", async () => {
    const { companySeoDirectoryTtlMs, COMPANY_SEO_DIRECTORY_TTL_MS } = await import("./companySeoRoutes");
    expect(companySeoDirectoryTtlMs({})).toBe(COMPANY_SEO_DIRECTORY_TTL_MS);
    expect(companySeoDirectoryTtlMs({ COMPANY_SEO_DIRECTORY_TTL_MS: "0" })).toBe(0);
    expect(companySeoDirectoryTtlMs({ COMPANY_SEO_DIRECTORY_TTL_MS: " 250 " })).toBe(250);
    // An unreadable or negative value falls back rather than disabling the cache by accident.
    expect(companySeoDirectoryTtlMs({ COMPANY_SEO_DIRECTORY_TTL_MS: "soon" })).toBe(COMPANY_SEO_DIRECTORY_TTL_MS);
    expect(companySeoDirectoryTtlMs({ COMPANY_SEO_DIRECTORY_TTL_MS: "-1" })).toBe(COMPANY_SEO_DIRECTORY_TTL_MS);
  });

  it("serves a freshly written row immediately when the lifetime is zero, which is what the journeys need", async () => {
    const { createCompanySeoDirectoryCache } = await import("./companySeoRoutes");
    let version = 1;
    const cache = createCompanySeoDirectoryCache(async () => ({ version }), { ttlMs: 0 });
    expect(await cache.read()).toEqual({ version: 1 });
    version = 2;
    expect(await cache.read()).toEqual({ version: 2 });
  });
});
});
