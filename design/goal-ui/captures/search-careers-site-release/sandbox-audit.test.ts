// Deterministic harness checks only. These fake public responses are NOT live provider acceptance.
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectCareersSite } from "../../../../server/careersSite";
import { spawnSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { BoardIo } from "../../../../server/discoveredJobBoards";
import { JOB_SOURCE_USER_AGENT, type GuardedTextResult } from "../../../../server/jobSources/fetch";
import { permittedCareerRead } from "../../../../server/jobSources/careerRead";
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

const textResult = (text: string): GuardedTextResult => ({ ok: true, text, bytes: text.length });
const redirectResult = (location: string): GuardedTextResult => ({ ok: false, reason: "redirect_refused", status: 301, location });
function recordedIo(responses: Map<string, GuardedTextResult | Error>) {
  const calls: string[] = [];
  const base: BoardIo = { ...io(), text: async (url, host) => {
    calls.push(url); assert.equal(host, new URL(url).hostname);
    const result = responses.get(url); assert(result, `Unexpected fixture read: ${url}`);
    if (result instanceof Error) throw result;
    return result;
  } };
  return { base, calls };
}

test("apex robots redirects grant the original and the destination origin whose /robots.txt was fetched, never a third", async () => {
  for (const rules of [allowed, "User-agent: *\nDisallow: /jobs\n"]) {
    const fixture = recordedIo(new Map([
      ["https://public.example/robots.txt", redirectResult("https://www.public.example/robots.txt")],
      ["https://www.public.example/robots.txt", textResult(rules)],
      ["https://public.example/jobs", textResult("public page")],
      ["https://www.public.example/jobs", textResult("public page")],
    ]));
    const audit = createPermissionAudit(fixture.base); const reader = audit.ioFor("public.example");
    const result = await permittedCareerRead(reader, "https://public.example/jobs", "text");
    assert.equal(result.ok, rules === allowed);
    if (rules === allowed) assert.equal(audit.reads[2].robotsSha256, audit.reads[1].responseSha256);
    else {
      assert.deepEqual(result, { ok: false, reason: "refused_host" });
      await assert.rejects(reader.text("https://public.example/jobs", "public.example"), /robots_disallowed/);
    }
    // www's own /robots.txt was the response fetched: its own pages follow the same rules.
    const www = await permittedCareerRead(reader, "https://www.public.example/jobs", "text");
    assert.equal(www.ok, rules === allowed);
    await assert.rejects(reader.text("https://jobs.public.example/jobs", "jobs.public.example"), /robots_missing/);
    assert.deepEqual(fixture.calls, [
      "https://public.example/robots.txt", "https://www.public.example/robots.txt",
      ...(rules === allowed ? ["https://public.example/jobs"] : []),
      "https://www.public.example/robots.txt",
      ...(rules === allowed ? ["https://www.public.example/jobs"] : []),
    ]);
    await audit.drain();
    // Neither apex nor www reads report robots_missing; only the third origin (never fetched) does.
    assert.deepEqual(audit.errors.filter(error => error.code === "robots_missing").map(error => error.host), ["jobs.public.example"]);
    assert.equal(audit.reads[0].permission, "robots"); assert.equal(audit.reads[1].permission, "robots");
  }
});

for (const terminal of [textResult(allowed), { ok: false, reason: "http_error", status: 404 } satisfies GuardedTextResult]) {
  test(`observed path/query robots hops preserve ${terminal.ok ? "text" : "404"} permission without extra reads`, async () => {
    const urls = ["https://public.example/robots.txt", "https://www.public.example/policy?lang=en", "https://www.public.example/rules?lang=fr", "https://public.example/jobs"];
    const fixture = recordedIo(new Map([[urls[0], redirectResult(urls[1])], [urls[1], redirectResult(urls[2])], [urls[2], terminal], [urls[3], textResult("public page")]]));
    const audit = createPermissionAudit(fixture.base);
    assert.equal((await permittedCareerRead(audit.ioFor("public.example"), urls[3], "text")).ok, true);
    await audit.drain();
    assert.deepEqual(fixture.calls, urls); assert.deepEqual(audit.errors, []);
    assert.deepEqual(audit.reads.map(read => read.permission), ["robots", "robots", "robots", terminal.ok ? "allowed" : "robots-404"]);
    assert.equal(audit.reads[3].robotsSha256, terminal.ok ? audit.reads[2].responseSha256 : null);
  });
}

test("unobserved, unsafe, foreign and looping robots redirects invalidate earlier permission", async () => {
  const origin = "https://public.example";
  for (const destination of [`${origin}/rules?lang=en`, `${origin}/robots.txt`, "https://foreign.example/rules", "http://public.example/rules", "https://user:password@public.example/rules", "https://public.example:444/rules", "not a URL"]) {
    const responses = new Map([[`${origin}/robots.txt`, textResult(allowed)]]); const fixture = recordedIo(responses);
    const audit = createPermissionAudit(fixture.base); const reader = audit.ioFor("public.example");
    await reader.text(`${origin}/robots.txt`, "public.example");
    responses.set(`${origin}/robots.txt`, redirectResult(destination));
    await reader.text(`${origin}/robots.txt`, "public.example"); await audit.drain();
    await assert.rejects(reader.text(`${origin}/jobs`, "public.example"), /robots_missing/);
    assert.deepEqual(fixture.calls, [`${origin}/robots.txt`, `${origin}/robots.txt`]);
    assert(!JSON.stringify(audit.errors).includes("password"));
  }
  const fixture = recordedIo(new Map([[`${origin}/robots.txt`, redirectResult(`${origin}/rules`)], [`${origin}/rules`, redirectResult(`${origin}/robots.txt`)]]));
  const audit = createPermissionAudit(fixture.base);
  assert.equal((await permittedCareerRead(audit.ioFor("public.example"), `${origin}/jobs`, "text")).ok, false);
  await assert.rejects(audit.ioFor("public.example").text(`${origin}/jobs`, "public.example"), /robots_missing/);
  assert.deepEqual(fixture.calls, [`${origin}/robots.txt`, `${origin}/rules`, `${origin}/robots.txt`, `${origin}/rules`]);
});

test("failed terminal reads consume lineage and retain refusal/exception checks", async () => {
  for (const failure of [{ ok: false, reason: "network_error" } satisfies GuardedTextResult, { ok: false, reason: "http_error", status: 403 } satisfies GuardedTextResult, new Error("private detail")]) {
    const root = "https://public.example/robots.txt"; const end = "https://public.example/rules";
    const fixture = recordedIo(new Map<string, GuardedTextResult | Error>([[root, redirectResult(end)], [end, failure]]));
    const audit = createPermissionAudit(fixture.base); const reader = audit.ioFor("public.example");
    await reader.text(root, "public.example");
    if (failure instanceof Error) await assert.rejects(reader.text(end, "public.example"), /io_exception/);
    else await reader.text(end, "public.example");
    await audit.drain();
    const refusal = !(failure instanceof Error) && "status" in failure && failure.status === 403;
    await assert.rejects(reader.text(end, "public.example"), refusal ? /retry_after_refusal/ : /robots_missing/);
    await assert.rejects(reader.json("https://public.example/jobs.json", "public.example"), refusal ? /retry_after_refusal/ : /robots_missing/);
    assert.deepEqual(fixture.calls, [root, end]); assert(!JSON.stringify(audit.errors).includes("private detail"));
  }
});

test("consumed terminal paths become ordinary reads and cannot replace a disallow policy", async () => {
  const root = "https://public.example/robots.txt"; const end = "https://public.example/rules?lang=en";
  const responses = new Map([[root, redirectResult(end)], [end, textResult("User-agent: *\nDisallow: /blocked\n")]]);
  const fixture = recordedIo(responses); const audit = createPermissionAudit(fixture.base); const reader = audit.ioFor("public.example");
  await reader.text(root, "public.example"); await reader.text(end, "public.example");
  const hash = audit.reads[1].responseSha256; responses.set(end, textResult(allowed));
  await reader.text(end, "public.example");
  assert.equal(audit.reads[2].permission, "allowed"); assert.equal(audit.reads[2].robotsSha256, hash);
  await assert.rejects(reader.json("https://public.example/blocked", "public.example"), /robots_disallowed/);
  assert.deepEqual(fixture.calls, [root, end, end]);
});

test("converging robots origins retain both lineages without sharing company continuations", async () => {
  const roots = ["https://public.example/robots.txt", "https://www.public.example/robots.txt"];
  const end = "https://www.public.example/rules?lang=en";
  const fixture = recordedIo(new Map([[roots[0], redirectResult(end)], [roots[1], redirectResult(end)], [end, textResult(allowed)]]));
  const audit = createPermissionAudit(fixture.base); const reader = audit.ioFor("first.example");
  await Promise.all(roots.map(url => reader.text(url, new URL(url).hostname)));
  await assert.rejects(audit.ioFor("second.example").text(end, "www.public.example"), /robots_missing/);
  await reader.text(end, "www.public.example");
  await Promise.all(roots.map(url => audit.ioFor("second.example").json(url.replace("robots.txt", "jobs.json"), new URL(url).hostname)));
  assert.deepEqual(fixture.calls, [...roots, end]);
  assert(audit.reads.slice(-2).every(read => read.permission === "allowed" && read.robotsSha256 === audit.reads[2].responseSha256));
});

test("older in-flight robots results cannot restore a newer failed policy across companies", async () => {
  const delayed = Promise.withResolvers<GuardedTextResult>(); const calls: string[] = [];
  const base: BoardIo = { ...io(), text: async url => {
    calls.push(url);
    return calls.length === 1 ? delayed.promise : { ok: false, reason: "network_error" };
  } };
  const audit = createPermissionAudit(base); const root = "https://public.example/robots.txt";
  const older = audit.ioFor("first.example").text(root, "public.example");
  await audit.ioFor("second.example").text(root, "public.example");
  delayed.resolve(textResult(allowed)); await older; await audit.drain();
  await assert.rejects(audit.ioFor("third.example").text("https://public.example/jobs", "public.example"), /robots_missing/);
  assert.deepEqual(calls, [root, root]);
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
  assert.equal(receiptSchema.safeParse({ ...receipt, productionSwitch: "not-a-boolean" }).success, false);
});


test("receipt schema retains the actual session while preserving historical receipt compatibility", () => {
  const source = { head: "0".repeat(40), codeSha256: "a".repeat(64), auditSha256: "b".repeat(64), codeFiles: 1, dirtyTrackedCode: [], untrackedCode: [] };
  const fixture = result();
  const receipt = {
    task: "SEARCH-careers-site-release", session: "Cline GPT-6 · 63e0", startedAt: "2026-12-05T00:00:00.000Z", savedAt: "2026-12-05T00:00:01.000Z",
    mode: "local Express route; injected enabled dependency; public read-only guarded sources", productionSwitch: false, userAgent: JOB_SOURCE_USER_AGENT,
    worldwideTimeoutRetry: "PENDING: the full worldwide lookup timeout/retry journey is NOT demonstrated by this local careers route", sourceStart: source, sourceEnd: source,
    completed: true, guardedReadAttempts: 0, policyErrors: [], assertionErrors: [], coverage: observedCoverage([fixture]), results: [fixture],
  };
  assert.equal(receiptSchema.parse(receipt).session, "Cline GPT-6 · 63e0");
  assert.equal(receiptSchema.parse({ ...receipt, session: "GPT-6.1 Sol · c794" }).session, "GPT-6.1 Sol · c794");
  for (const session of ["", "Cline GPT-6", "private@example.com", "Cline GPT-6 · 63e0\nprivate"])
    assert.equal(receiptSchema.safeParse({ ...receipt, session }).success, false);
});



test("audit arguments bind each receipt to the actual session and a fresh sibling filename", async () => {
  const audit = await import("./sandbox-audit");
  assert.equal(typeof audit.parseAuditArgs, "function", "The audit must parse explicit operator provenance");
  const parse = audit.parseAuditArgs;
  assert.deepEqual(parse(["--session", "Cline GPT-6 · 63e0", "--receipt", "sandbox-results-2026-12-05.json"]), {
    session: "Cline GPT-6 · 63e0", receipt: "sandbox-results-2026-12-05.json",
  });
  for (const args of [
    [], ["--session", "Cline GPT-6 · 63e0"],
    ["--session", "Cline GPT-6 · 63e0", "--receipt", "sandbox-results.json"],
    ["--session", "private@example.com", "--receipt", "sandbox-results-new.json"],
    ["--session", "Cline GPT-6 · 63e0", "--receipt", "../sandbox-results-new.json"],
    ["--session", "Cline GPT-6 · 63e0", "--receipt", "/tmp/sandbox-results-new.json"],
    ["--session", "Cline GPT-6 · 63e0", "--receipt", "sandbox-results-new.json", "--session", "Other · 1234"],
    ["--session", "Cline GPT-6 · 63e0", "--receipt", "sandbox-results-new.json", "--company", "public.example"],
  ]) assert.throws(() => parse(args));
});

test("running the audit refuses an existing receipt before network work and leaves it byte-exact", () => {
  const name = `sandbox-results-preserve-${process.pid}.json`;
  const receipt = new URL(`./${name}`, import.meta.url);
  const original = '{"historicalProof":"must remain unchanged"}\n';
  writeFileSync(receipt, original, { flag: "wx" });
  try {
    const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./sandbox-audit.ts", import.meta.url)),
      "--session", "Cline GPT-6 · 63e0", "--receipt", name], {
      cwd: fileURLToPath(new URL("../../../../", import.meta.url)), encoding: "utf8", timeout: 60_000,
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /EEXIST/);
    assert.equal(run.stdout, "");
    assert.equal(readFileSync(receipt, "utf8"), original);
  } finally { unlinkSync(receipt); }
});