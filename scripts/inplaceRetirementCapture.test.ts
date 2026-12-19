import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { companyJobsResponseSchema } from "../shared/jobCatalog";
import { companyDemandDetailResponseSchema, companyDemandListResponseSchema } from "../shared/companyDemand";
import { fetchMyRequests } from "../client/src/components/requests/requestsApi";
import { loadConversation, loadThread } from "../client/src/lib/threadApi";

const captureUrl = new URL("../docs/evidence/D-048-K-inplace/capture.mjs", import.meta.url);
const fixtureUrl = new URL("./captureFixtures.mjs", captureUrl);
const source = readFileSync(captureUrl, "utf8");
const base = "http://synthetic.invalid";

// Exercise the old inline router before extraction, and the exported boundary
// afterwards. The same regressions must fail on the actual original generator.
async function reply(method: string, path: string, name = "company") {
  if (existsSync(fixtureUrl)) {
    const { fixtureResponse, captureCases } = await import(fixtureUrl.href);
    const sample = captureCases.find((row: { name: string }) => row.name === name);
    if (!sample) throw new Error(`Missing capture scenario: ${name}`);
    return fixtureResponse(method, new URL(path, base), sample) ?? { status: 501, body: { error: "Unmatched synthetic request" } };
  }
  const declarations = source.slice(source.indexOf("const person ="), source.indexOf("const mime ="));
  const start = source.indexOf('await context.route("**/*", async route => {');
  const end = source.indexOf("\n          await page.goto", start);
  const registration = source.slice(start, end);
  let result: { status: number; body: unknown } | undefined;
  const request = { url: () => new URL(path, base).href, method: () => method };
  await runInNewContext(`(async () => { ${declarations}\nconst sample = cases.find(row => row.name === sampleName);\n${registration}\n})()`, {
    URL, base, sampleName: name, calls: [], unmatched: [],
    context: { route: async (_pattern: string, handler: (route: object) => Promise<void>) => handler({
      request: () => request,
      fulfill: async (response: { status: number; body: string }) => { result = { status: response.status, body: response.body ? JSON.parse(response.body) : null }; },
    }) },
  });
  if (!result) throw new Error("Fixture router did not answer");
  return result;
}

async function withFixtureFetch<T>(name: string, read: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await reply(init?.method ?? "GET", String(input), name);
    return new Response(JSON.stringify(response.body), { status: response.status, headers: { "content-type": "application/json" } });
  };
  try { return await read(); } finally { globalThis.fetch = original; }
}

describe("D-048-K-inplace current capture fixture contract", () => {
  it("serves the current strict company jobs response, including honest unavailable metadata", async () => {
    const response = await reply("GET", "/api/companies/synthetic/jobs?limit=50");
    expect(response.status).toBe(200);
    const jobs = companyJobsResponseSchema.parse(response.body);
    expect(jobs).toEqual({ jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
    expect(companyJobsResponseSchema.safeParse({ ...jobs, unknown: true }).success).toBe(false);
  });

  it.each([
    ["GET", "/api/not-a-fixture"], ["GET", "/api/companies/other/opportunities"],
    ["POST", "/api/company-referrals/mine"], ["DELETE", "/api/companies/synthetic"],
    ["POST", "/api/companies/synthetic/jobs"], ["GET", "/api/trpc/unknown.read"],
    ["GET", "/api/trpc/auth.me,unknown.read?batch=1"], ["POST", "/api/trpc/auth.me"],
    ["GET", "/api/company-referrals/79"], ["GET", "/api/company-referrals/79/preview"],
  ])("refuses unknown or non-read fixture %s %s", async (method, path) => {
    expect((await reply(method, path)).status).toBe(501);
  });

  it("returns only explicitly supported tRPC read procedures", async () => {
    const response = await reply("GET", "/api/trpc/auth.me,profile.mine?batch=1");
    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { result: { data: { json: expect.objectContaining({ name: "Synthetic Seeker", email: "seeker@synthetic.example" }) } } },
      { result: { data: { json: null } } },
    ]);
  });

  it("retains all eight historic intents and adds four independently ready scenarios", async () => {
    const { captureCases } = await import(fixtureUrl.href);
    expect(captureCases.map((sample: { name: string }) => sample.name)).toEqual([
      "requests-populated", "requests-empty", "requests-error", "explore", "company", "ask", "queue-gate", "landed-error",
      "conversation-seeker-pending", "conversation-seeker-accepted", "landed-success", "landed-empty",
    ]);
    expect(captureCases.every((sample: { ready: string[]; readyLabel?: string; readySelector?: string }) => sample.ready.length > 0 || sample.readyLabel || sample.readySelector)).toBe(true);
  });

  it("serves current strict read-only aggregate demand fixtures", async () => {
    expect(companyDemandListResponseSchema.parse((await reply("GET", "/api/company-demand")).body)).toEqual({ companies: [] });
    expect(companyDemandDetailResponseSchema.parse((await reply("GET", "/api/company-demand/synthetic")).body)).toEqual({ demand: { state: "none" } });
    expect((await reply("POST", "/api/company-demand")).status).toBe(501);
    expect((await reply("GET", "/api/company-demand/other")).status).toBe(501);
  });

  it("loads the pending seeker through mine, with no referrer detail identity or files", async () => {
    const result = await withFixtureFetch("conversation-seeker-pending", () => loadThread(79, async () => null));
    expect(result.role).toBe("seeker");
    expect(result.request).toMatchObject({ status: "pending", candidateName: null, referrerId: null, referrerName: null, attachments: [] });
    const mine = await reply("GET", "/api/company-referrals/mine", "conversation-seeker-pending");
    expect(JSON.stringify(mine.body)).not.toMatch(/candidateName|candidateMessage|attachments|referrerName/);
    expect((await reply("GET", "/api/company-referrals/79/conversation", "conversation-seeker-pending")).status).toBe(501);
  });

  it("loads accepted seeker and request-scoped messages without referrer-only detail", async () => {
    const result = await withFixtureFetch("conversation-seeker-accepted", async () => ({
      thread: await loadThread(79, async () => null), messages: await loadConversation(79, async () => null),
    }));
    expect(result.thread.role).toBe("seeker");
    expect(result.thread.request).toMatchObject({ status: "approved", referrerId: 80, referrerName: "Synthetic Referrer", candidateName: null, attachments: [] });
    expect(result.messages.messages).toEqual([expect.objectContaining({ body: "Synthetic acceptance message.", isMine: false })]);
    expect((await reply("POST", "/api/company-referrals/79/conversation", "conversation-seeker-accepted")).status).toBe(501);
  });

  it("provides a real closed-with-referrer landed row and a separate empty state", async () => {
    const success = await withFixtureFetch("landed-success", () => fetchMyRequests(async () => null));
    expect(success.requests).toEqual([expect.objectContaining({ status: "closed", referrerId: 80, title: "Synthetic Engineer" })]);
    const empty = await withFixtureFetch("landed-empty", () => fetchMyRequests(async () => null));
    expect(empty.requests).toEqual([]);
    expect((await reply("GET", "/api/company-referrals/mine", "landed-error")).status).toBe(503);
  });

  it("keeps the CLI, fresh browser contexts, errors, overflow, counts and PNG comparison", () => {
    for (const text of ["process.argv.slice(2)", "beforeRoot && afterRoot", "browser.newContext(", 'page.on("pageerror"', "assert.equal(metrics.overflow, 0)", "assert.deepEqual(errors, [])", "assert.deepEqual(unmatched, [])", "[...after.calls].sort()", "[...before.calls].sort()", "before.sha256 === after.sha256", "assert.equal(after.text, before.text)"]) expect(source).toContain(text);
  });
});
