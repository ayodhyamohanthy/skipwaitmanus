// Deterministic harness checks only. These fake public responses are NOT live provider acceptance.
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectCareersSite } from "../../../../server/careersSite";
import type { BoardIo } from "../../../../server/discoveredJobBoards";
import { JOB_SOURCE_USER_AGENT } from "../../../../server/jobSources/fetch";
import { createPermissionAudit, observedCoverage, publicTarget, receiptSchema, resultSchema } from "./sandbox-audit";

const allowed = "User-agent: *\nAllow: /\n";
const io = (robots: string | 404 = allowed): BoardIo => ({
  text: async url => new URL(url).pathname === "/robots.txt"
    ? robots === 404 ? { ok: false, reason: "http_error", status: 404 } : { ok: true, text: robots, bytes: robots.length }
    : { ok: true, text: "public page", bytes: 11 },
  json: async () => ({ ok: true, payload: { public: true }, bytes: 15 }),
  leverPace: async () => undefined,
});

test("receipts retain only public route queries and redact email paths", () => {
  assert.deepEqual(publicTarget(new URL("https://user:password@public.example/jobs?for=employer&page=2&token=secret&email=private%40example.com#private")),
    { host: "public.example", path: "/jobs", query: "for=employer&page=2" });
  assert.equal(publicTarget(new URL("https://public.example/jobs/private%40example.com")).path, "/[redacted]");
  assert.equal(publicTarget(new URL("https://public.example/jobs?lang=private%40example.com")).query, "");
});

test("host equality and public https requirements fail before guarded I/O", async () => {
  const audit = createPermissionAudit(io());
  await assert.rejects(audit.ioFor("public.example").text("https://public.example/robots.txt", "other.example"), /host_mismatch/);
  await assert.rejects(audit.ioFor("public.example").text("https://user:password@public.example/robots.txt", "public.example"), /invalid_url/);
  await assert.rejects(audit.ioFor("public.example").text("http://public.example/robots.txt", "public.example"), /invalid_url/);
  assert.equal(audit.reads.length, 0);
  assert.deepEqual(audit.errors.map(error => error.code), ["host_mismatch", "invalid_url", "invalid_url"]);
  assert(!JSON.stringify(audit.errors).includes("password"));
});

test("restricted hosts and their subdomains cannot even read robots.txt", async () => {
  const audit = createPermissionAudit(io());
  for (const host of ["smartrecruiters.com", "myworkdayjobs.com", "myworkdaysite.com", "bamboohr.com", "rippling.com", "icims.com", "applytojob.com", "breezy.hr", "jazz.co"]) {
    for (const target of [host, `jobs.${host}`]) {
      await assert.rejects(audit.ioFor("public.example").text(`https://${target}/robots.txt`, target), /restricted_host/);
    }
  }
  assert.equal(audit.errors.length, 18);
  assert.equal(audit.reads.length, 0);
});

test("page and JSON reads need an allowed robots response or a recorded 404", async () => {
  for (const robots of [allowed, 404] as const) {
    const audit = createPermissionAudit(io(robots));
    const reader = audit.ioFor("public.example");
    await assert.rejects(reader.text("https://public.example/jobs", "public.example"), /robots_missing/);
    await reader.text("https://public.example/robots.txt", "public.example");
    await reader.text("https://public.example/jobs", "public.example");
    await reader.json("https://public.example/jobs.json", "public.example");
    assert.deepEqual(audit.reads.map(read => read.permission), ["robots", robots === 404 ? "robots-404" : "allowed", robots === 404 ? "robots-404" : "allowed"]);
    assert.equal(audit.reads[0].status, robots === 404 ? 404 : null);
    assert.equal(audit.reads[1].robotsSha256, robots === 404 ? null : audit.reads[0].responseSha256);
  }
  const denied = createPermissionAudit(io("User-agent: *\nDisallow: /jobs\n"));
  await denied.ioFor("public.example").text("https://public.example/robots.txt", "public.example");
  await assert.rejects(denied.ioFor("public.example").json("https://public.example/jobs.json", "public.example"), /robots_disallowed/);
  assert.equal(denied.reads.length, 1);
});

test("refusals persist across companies and synchronous I/O exceptions remain explicit", async () => {
  const base = io();
  const audit = createPermissionAudit({ ...base, text: async () => ({ ok: false, reason: "http_error", status: 403 }) });
  await audit.ioFor("first.example").text("https://public.example/robots.txt", "public.example");
  await assert.rejects(audit.ioFor("second.example").text("https://public.example/robots.txt", "public.example"), /retry_after_refusal/);
  assert.equal(audit.reads.length, 1);
  const broken = createPermissionAudit({ ...base, text: () => { throw new Error("private detail not retained"); } });
  await assert.rejects(broken.ioFor("public.example").text("https://public.example/robots.txt", "public.example"), /io_exception/);
  await broken.drain();
  assert.equal(broken.errors[0].code, "io_exception");
  assert.equal(broken.reads[0].outcome, "io_exception");
  assert(!JSON.stringify(broken.errors).includes("private detail"));
});

test("detector catches never hide permission errors from the audit", async () => {
  const audit = createPermissionAudit(io());
  const site = await detectCareersSite({ name: "Restricted", domain: "rippling.com" }, { io: audit.ioFor("rippling.com") });
  assert.equal(site.state, "degraded");
  assert(audit.errors.length > 0);
  assert(audit.errors.every(error => error.code === "restricted_host"));
  assert.equal(audit.reads.length, 0);
});

function result(overrides: Partial<ReturnType<typeof resultSchema.parse>> = {}) {
  const company = { name: "Public", domain: "public.example" };
  const response = { status: 200, body: { company, careersUrl: null, checkedAt: "2026-12-04T00:00:00.000Z" }, cacheControl: "public, max-age=300", elapsedMs: 0, completedReadAttempts: 0 };
  return resultSchema.parse({ ...company, intendedExample: "greenhouse", state: "none", careersUrl: null, provider: null, boardUrl: null, readable: null,
    completeSchemaJobs: null, elapsedMs: 0, firstResponse: response, settledResponse: response, cacheRepeat: "same-settled-result", repeatReadAttempts: 0, reads: [], ...overrides });
}

test("coverage counts detections and complete output, never the intended category or degraded results", () => {
  const noDetection = result({ state: "degraded", completeSchemaJobs: 3, provider: "greenhouse", readable: true });
  assert.equal(observedCoverage([noDetection]).missing.length, 5);
  const coverage = observedCoverage([
    result({ state: "found", provider: "ashby", readable: true }),
    result({ state: "found", provider: "workable", readable: true }),
    result({ state: "found", completeSchemaJobs: 2 }),
    result({ state: "found", provider: "workday", readable: false, boardUrl: "https://public.wd1.myworkdayjobs.com/Jobs" }),
    result(),
  ]);
  assert.deepEqual(coverage.missing, []);
  assert.deepEqual(coverage.classicProviders, ["ashby"]);
  assert.deepEqual(coverage.extendedProviders, ["workable"]);
});

test("strict result and receipt schemas reject unknown fields and round-trip without private payloads", () => {
  const fixture = result();
  assert.equal(resultSchema.safeParse({ ...fixture, secret: "not permitted" }).success, false);
  const source = { head: "0".repeat(40), codeSha256: "a".repeat(64), auditSha256: "b".repeat(64), codeFiles: 1, dirtyTrackedCode: [], untrackedCode: [] };
  const receipt = receiptSchema.parse({ task: "SEARCH-careers-site-release", session: "GPT-6.1 Sol · c794", startedAt: "2026-12-04T00:00:00.000Z", savedAt: "2026-12-04T00:00:01.000Z",
    mode: "local Express route; injected enabled dependency; public read-only guarded sources", productionSwitch: false, userAgent: JOB_SOURCE_USER_AGENT,
    worldwideTimeoutRetry: "PENDING: the full worldwide lookup timeout/retry journey is NOT demonstrated by this local careers route", sourceStart: source, sourceEnd: source,
    completed: true, guardedReadAttempts: 0, policyErrors: [], assertionErrors: [], coverage: observedCoverage([fixture]), results: [fixture] });
  assert.deepEqual(receiptSchema.parse(JSON.parse(JSON.stringify(receipt))), receipt);
  assert.equal(receiptSchema.safeParse({ ...receipt, rawResponse: "not permitted" }).success, false);
  assert.equal(receiptSchema.safeParse({ ...receipt, productionSwitch: true }).success, false);
});
