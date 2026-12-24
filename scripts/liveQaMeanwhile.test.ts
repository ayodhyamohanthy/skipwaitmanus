// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "../shared/companies";
import type { SimilarCompaniesResponse } from "../shared/similarCompanies";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { AUDIENCES, SCENARIOS, VIEWPORTS, allowedBrowserRequest, canonicalTarget, completenessProblems, findMeanwhilePair } from "./liveQaMeanwhile.mjs";

const NOW = Date.parse("2026-12-07T00:00:00.000Z");
const similarPath = (slug = "elan") => `/api/companies/${slug}/similar?q=&loc=`;
const company = (slug: string, changes: Partial<PublicCompany> = {}): PublicCompany => ({
  slug, name: slug === "elan" ? "Élan" : "München Tech", initials: "MT", industry: "Technology",
  location: "Worldwide", functions: ["Engineering"], blurb: "", domains: [`${slug}.com`], ...changes,
});
const suggestions = (): SimilarCompaniesResponse => ({ companies: [{
  slug: "munchen-tech", name: "München Tech", syncedAt: new Date(NOW).toISOString(),
  jobs: [{ id: 17, title: "Ingénieur données – 東京", locations: ["Bengaluru, India", "München", "東京"], applyUrl: "https://careers.munchen-tech.com/jobs/17" }],
}] });
const reply = (body: object, status = 200, cacheControl = "no-store") => ({ status, body, cacheControl });

interface EvidenceReader {
  read(path: string): Promise<{ status: number; body: object; cacheControl: string }>;
}

function fixture() {
  const target = company("elan", { industry: " technology ", functions: [" Engineering "] });
  const alternative = company("munchen-tech", { industry: "TECHNOLOGY", functions: ["engineering"] });
  const responses = new Map([
    ["/api/companies", reply({ companies: [target, alternative] }, 200, "public, max-age=60")],
    ["/api/companies/elan", reply({ company: { ...target, referrerPresence: "none" } })],
    ["/api/companies/munchen-tech", reply({ company: { ...alternative, referrerPresence: "present" } })],
    [similarPath(), reply(suggestions())],
  ]);
  const read = vi.fn(async (path: string) => {
    const response = responses.get(path);
    if (!response) throw new Error("unexpected_fixture_read");
    return structuredClone(response);
  });
  return { target, alternative, responses, read };
}

async function refused(responses: EvidenceReader, code = "invalid_live_evidence") {
  await expect(findMeanwhilePair(responses.read, NOW)).rejects.toThrow(new RegExp(`^${code}$`));
}

describe("real Meanwhile pair admission", () => {
  it("uses the actual public list/detail shapes and preserves Unicode jobs and locations", async () => {
    const io = fixture();
    const result = await findMeanwhilePair(io.read, NOW);
    expect(result).toEqual({ target: { slug: "elan", name: "Élan" }, companies: suggestions().companies });
  });

  it("accepts both inclusive freshness boundaries with a real no-store directive", async () => {
    for (const age of [0, 3_600_000]) {
      const io = fixture(), body = suggestions();
      body.companies[0].syncedAt = new Date(NOW - age).toISOString();
      io.responses.set(similarPath(), reply(body, 200, "private, NO-STORE"));
      expect((await findMeanwhilePair(io.read, NOW)).companies[0].syncedAt).toBe(body.companies[0].syncedAt);
    }
  });

  it.each([3_600_001, -1])("refuses source age %i rather than treating presence as fresh capacity", async age => {
    const io = fixture(), body = suggestions();
    body.companies[0].syncedAt = new Date(NOW - age).toISOString();
    io.responses.set(similarPath(), reply(body));
    await refused(io);
  });

  it("skips an honestly empty target and reuses public detail evidence for the next target", async () => {
    const io = fixture(), second = company("second", { name: "Second" });
    io.responses.set("/api/companies", reply({ companies: [io.target, second, io.alternative] }));
    io.responses.set(similarPath(), reply({ companies: [] }));
    io.responses.set("/api/companies/second", reply({ company: { ...second, referrerPresence: "none" } }));
    io.responses.set(similarPath("second"), reply(suggestions()));
    expect((await findMeanwhilePair(io.read, NOW)).target.slug).toBe("second");
    expect(io.read.mock.calls.map(([path]) => path).filter(path => path.endsWith("/munchen-tech"))).toEqual(["/api/companies/munchen-tech"]);
  });

  it("does not authorize activation for present-but-full alternatives or an empty directory", async () => {
    const io = fixture();
    io.responses.set(similarPath(), reply({ companies: [] }));
    await refused(io, "no_live_eligible_alternative");
    io.responses.set("/api/companies", reply({ companies: [] }));
    await refused(io, "no_live_eligible_alternative");
  });

  it("does not call the optional route for a target that already has a referrer", async () => {
    const io = fixture();
    io.responses.set("/api/companies/elan", reply({ company: { ...io.target, referrerPresence: "present" } }));
    await refused(io, "no_live_eligible_alternative");
    expect(io.read.mock.calls.some(([path]) => path.includes("/similar"))).toBe(false);
  });

  it.each([201, 302, 401, 404, 429, 503])("refuses optional route status %i without probing another target", async status => {
    const io = fixture();
    io.responses.set(similarPath(), reply(suggestions(), status));
    await refused(io, status === 404 ? "feature_off" : "invalid_live_evidence");
    expect(io.read.mock.calls.at(-1)).toEqual([similarPath()]);
  });

  it.each(["", "public, max-age=60", "x-no-store", "no-store=1"]) ("refuses lost no-store (%s)", async cacheControl => {
    const io = fixture();
    io.responses.set(similarPath(), reply(suggestions(), 200, cacheControl));
    await refused(io);
  });

  it("rejects unknown/private fields at every suggestion boundary instead of stripping them", async () => {
    const cases = [
      { ...suggestions(), referrerIds: [7] },
      { companies: [{ ...suggestions().companies[0], employeeEmail: "private@example.com" }] },
      { companies: [{ ...suggestions().companies[0], capacity: 5 }] },
      { companies: [{ ...suggestions().companies[0], jobs: [{ ...suggestions().companies[0].jobs[0], candidateName: "Private" }] }] },
      { companies: [{ ...suggestions().companies[0], jobs: [] }] },
      { companies: [suggestions().companies[0], suggestions().companies[0]] },
      { companies: [{ ...suggestions().companies[0], jobs: [suggestions().companies[0].jobs[0], suggestions().companies[0].jobs[0]] }] },
    ];
    for (const body of cases) {
      const io = fixture();
      io.responses.set(similarPath(), reply(body));
      await refused(io);
    }
  });

  it("rejects unlisted/self/misnamed suggestions and changes between listed and detailed metadata", async () => {
    for (const changes of [{ slug: "unlisted" }, { slug: "elan" }, { name: "Unrelated name" }]) {
      const io = fixture(), body = suggestions();
      body.companies[0] = { ...body.companies[0], ...changes };
      io.responses.set(similarPath(), reply(body));
      await refused(io);
    }
    for (const changes of [
      { name: "Changed name" }, { industry: "Finance" }, { functions: ["Sales"] }, { domains: ["different.com"] },
      { referrerPresence: "none" }, {},
    ]) {
      const io = fixture();
      io.responses.set("/api/companies/munchen-tech", reply({ company: { ...io.alternative, ...changes } }));
      await refused(io);
    }
  });

  it.each([{ industry: "Finance" }, { functions: ["Sales"] }])("refuses a suggestion with unrelated listed metadata %j", async changes => {
    const io = fixture(), unrelated = { ...io.alternative, ...changes };
    const eligible = company("eligible", { name: "Eligible" });
    io.responses.set("/api/companies", reply({ companies: [io.target, unrelated, eligible] }));
    await refused(io);
  });

  it("rejects failed or private directory/detail responses and duplicate listing identities", async () => {
    for (const [path, response] of [
      ["/api/companies", reply({ companies: [] }, 503)],
      ["/api/companies", reply({ companies: [{ ...company("elan"), referrerPresence: "none" }] })],
      ["/api/companies", reply({ companies: [company("elan"), company("elan")] })],
      ["/api/companies", reply({ companies: [company("elan")], openCount: 1 })],
      ["/api/companies/elan", reply({ company: company("elan") }, 404)],
      ["/api/companies/elan", reply({ company: { ...company("elan"), referrerPresence: "none", openToReferrals: false } })],
    ] as const) {
      const io = fixture();
      io.responses.set(path, response);
      await refused(io);
    }
  });

  it.each(["https://127.0.0.1/jobs/17", "https://[::1]/jobs/17", "https://localhost./jobs/17", "https://jobs.internal/jobs/17", "https://skipwait.me/api/admin/jobs", "javascript:alert(1)", "https://user:password@careers.example.com/17"])("rejects unsafe job destination %s", async applyUrl => {
    const io = fixture(), body = suggestions();
    body.companies[0].jobs[0].applyUrl = applyUrl;
    io.responses.set(similarPath(), reply(body));
    await refused(io);
  });

  it("never reflects transport or response secrets into a failure code", async () => {
    const read = vi.fn(async () => { throw new Error("token=private-token email=private@example.com"); });
    await expect(findMeanwhilePair(read, NOW)).rejects.toThrow(/^invalid_live_evidence$/);
    await expect(findMeanwhilePair(fixture().read, Number.NaN)).rejects.toThrow(/^invalid_live_evidence$/);
  });
});

describe("canonical destinations and browser read-only confinement", () => {
  it.each(["100% remote", "C++ / 50% data", "Ingénieur 100%"])("preserves literal percent in a real filter: %s", q => {
    const params = new URLSearchParams({ q, loc: "東京" });
    const target = canonicalTarget(`/api/companies/elan/similar?${params}`);
    expect(target.searchParams.get("q")).toBe(q);
    expect(allowedBrowserRequest({ method: "GET", url: target.href, navigation: false })).toBe(true);
  });

  it("preserves canonical Unicode filter values, same-origin links and ordinary page/API reads", () => {
    const path = "/api/companies/elan/similar?q=Ing%C3%A9nieur%20donn%C3%A9es&loc=%E6%9D%B1%E4%BA%AC";
    const target = canonicalTarget(path);
    expect(target.origin).toBe(ORIGIN);
    expect(target.searchParams.get("q")).toBe("Ingénieur données");
    expect(target.searchParams.get("loc")).toBe("東京");
    for (const value of ["/explore/elan", "/api/companies/elan/jobs?location=Bengaluru%2C+India", path, "/api/trpc/auth.me", "/api/trpc/auth.me,notifications.unreadCount?batch=1"]) {
      expect(allowedBrowserRequest({ method: "GET", url: `${ORIGIN}${value}`, navigation: false })).toBe(true);
    }
    expect(canonicalTarget(`${ORIGIN}/explore/elan`).pathname).toBe("/explore/elan");
    expect(allowedBrowserRequest({ method: "HEAD", url: `${ORIGIN}/explore/elan`, navigation: true })).toBe(true);
    expect(allowedBrowserRequest({ method: "GET", url: "https://cdn.example.com/font.woff2", navigation: false })).toBe(true);
    expect(allowedBrowserRequest({ method: "GET", url: "https://fonts.googleapis.com/css2?family=Instrument+Sans", navigation: false })).toBe(true);
  });

  it.each([
    "//skipwait.me/explore/elan", "//foreign.example/explore/elan", "https://foreign.example/explore/elan",
    "http://skipwait.me/explore/elan", "https://skipwait.me.foreign.example/", "https://user:password@skipwait.me/explore/elan",
    "https://skipwait.me@foreign.example/", "https://skipwait.me\\@foreign.example/", "/\\foreign.example/",
    "/explore/elan\n", "/%0a/explore/elan", "/%250d/explore/elan", "/%2f%2fforeign.example/", "/%252f%252fforeign.example/",
    "https%3A%2F%2Fforeign.example/", "/explore/elan?next=https%3A%2F%2Fforeign.example", "/explore/elan?next=%252F%252Fforeign.example", "/explore/%ZZ",
  ])("rejects ambiguous, foreign or encoded destination %s", value => {
    expect(() => canonicalTarget(value)).toThrow(/^invalid_destination$/);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT"])("blocks browser-originated %s on every origin", method => {
    for (const url of [`${ORIGIN}/api/companies/elan`, "https://cdn.example.com/app.js"]) {
      expect(allowedBrowserRequest({ method, url, navigation: false })).toBe(false);
    }
  });

  it.each([
    "/admin", "/api/admin/companies", "/api/%2561dmin/companies", "/api/auth/otp/send", "/api/work-email/otp/verify",
    "/api/session/renew", "/api/tokens/mint", "/api/trpc/auth.signOut", "/api/trpc/account.delete", "/api/companies/elan/jobs/refresh",
    "/api/trpc/auth.me,auth.signOut?batch=1", "/api/trpc/auth.me,account.deleteAlias?batch=1",
    "/api/careers-site", "/api/discovered-companies/jobs", "/api/mcp/public", "/api/companies/elan?token=private", "/api/companies/elan?%2574oken=private",
  ])("blocks sensitive or direct-refresh read %s", path => {
    expect(allowedBrowserRequest({ method: "GET", url: `${ORIGIN}${path}`, navigation: false })).toBe(false);
  });

  it("refuses foreign navigation, non-assets, credentialed assets and private-network assets", () => {
    for (const [url, navigation] of [
      ["https://cdn.example.com/app.js", true], ["https://other.example/api/data", false],
      ["https://user:secret@cdn.example.com/app.js", false], ["http://cdn.example.com/app.js", false],
      ["https://127.0.0.1/app.js", false], ["data:text/javascript,alert(1)", false],
    ] as const) expect(allowedBrowserRequest({ method: "GET", url, navigation })).toBe(false);
  });
});

interface Summary {
  release: { api: string; web: string };
  stableRelease: boolean;
  signIn: { ok: boolean; identityVerified: boolean };
  pair: { target: Pick<PublicCompany, "slug" | "name">; companies: SimilarCompaniesResponse["companies"] };
  failureCode: null;
  steps: Array<{
    audience: string; width: number; scenario: string; status: number;
    captures: string[]; snapshots: string[]; fails: string[];
  }>;
}

function complete(): Summary {
  return {
    release: { api: "a".repeat(40), web: "b".repeat(40) }, stableRelease: true,
    signIn: { ok: true, identityVerified: true },
    pair: { target: { slug: "elan", name: "Élan" }, companies: suggestions().companies }, failureCode: null,
    steps: AUDIENCES.flatMap(audience => VIEWPORTS.flatMap(({ width }) => SCENARIOS.map(scenario => ({
      audience, width, scenario, status: 200,
      captures: [`${audience}-${width}-${scenario}.png`], snapshots: [`${audience}-${width}-${scenario}.aria.txt`], fails: [],
    })))),
  };
}
const invalidSummaries: Array<[string, (summary: Summary) => object]> = [
  ["partial audience matrix", s => ({ ...s, steps: s.steps.filter(step => step.audience !== "visitor") })],
  ["missing scenario", s => ({ ...s, steps: s.steps.slice(1) })],
  ["duplicate scenario", s => ({ ...s, steps: [...s.steps, s.steps[0]] })],
  ["unsupported viewport", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, width: 412 }) })],
  ["unknown audience", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, audience: "admin" }) })],
  ["unknown scenario", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, scenario: "fixture" }) })],
  ["missing screenshot", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, captures: [] }) })],
  ["missing accessible tree", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, snapshots: [] }) })],
  ["blank artifact", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, captures: [" "] }) })],
  ["reused screenshot", s => ({ ...s, steps: s.steps.map(step => ({ ...step, captures: ["reused.png"] })) })],
  ["unavailable document", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, status: 503 }) })],
  ["failed scenario", s => ({ ...s, steps: s.steps.map((step, index) => index ? step : { ...step, fails: ["secret=not-for-output"] }) })],
  ["unverified seeker identity", s => ({ ...s, signIn: { ok: true, identityVerified: false } })],
  ["rejected seeker sign-in", s => ({ ...s, signIn: { ok: false, identityVerified: true } })],
  ["release drift", s => ({ ...s, stableRelease: false })],
  ["missing API release", s => ({ ...s, release: { web: s.release.web } })],
  ["short web SHA", s => ({ ...s, release: { ...s.release, web: "b".repeat(8) } })],
  ["malformed API SHA", s => ({ ...s, release: { ...s.release, api: "z".repeat(40) } })],
  ["off-state code", s => ({ ...s, failureCode: "feature_off" })],
  ["empty pair", s => ({ ...s, pair: { ...s.pair, companies: [] } })],
  ["private pair field", s => ({ ...s, pair: { ...s.pair, companies: [{ ...s.pair.companies[0], referrerId: 17 }] } })],
  ["self pair", s => ({ ...s, pair: { ...s.pair, target: { slug: "munchen-tech", name: "München Tech" } } })],
];

describe("complete canonical UI evidence", () => {
  it("accepts distinct audience/viewport/scenario evidence with separately stable API and web SHAs", () => {
    expect(completenessProblems(complete())).toEqual([]);
    expect(completenessProblems({ ...complete(), certification: "UI proof only; Sentry watch remains separate" })).toEqual([]);
  });

  it.each(invalidSummaries)("fails closed for %s using only fixed field-free text", (_name, change) => {
    expect(completenessProblems(change(complete()))).toEqual(["Incomplete canonical Meanwhile evidence"]);
  });

  it.each([null, {}, { steps: [] }, { release: null }, { failureCode: "secret=not-for-output" }])("fails closed for malformed summary %j", summary => {
    expect(completenessProblems(summary)).toEqual(["Incomplete canonical Meanwhile evidence"]);
  });
});
