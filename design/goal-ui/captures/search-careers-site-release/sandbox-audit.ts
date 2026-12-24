// pnpm tsx design/goal-ui/captures/search-careers-site-release/sandbox-audit.ts --session "<model> · <tag>" --receipt sandbox-results-<run>.json
// Public read-only source audit; local route dependency enabled, production switch unchanged.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import express from "express";
import { z } from "zod";
import { CAREERS_SITE_ENABLED, careersSiteResponseSchema } from "../../../../shared/careersSite";
import { careersSiteFor } from "../../../../server/careersSite";
import { ATS_NOT_READ, ATS_PROVIDERS } from "../../../../server/careersSiteDetect";
import { registerCareersSiteRoutes } from "../../../../server/careersSiteRoutes";
import type { BoardIo } from "../../../../server/discoveredJobBoards";
import { careerIo, CAREER_READ_MAX_REDIRECTS, sameSiteRedirect } from "../../../../server/jobSources/careerRead";
import { robotsAllows } from "../../../../server/jobSources/careerRobots";
import { JOB_SOURCE_USER_AGENT, type GuardedFetchResult, type GuardedTextResult } from "../../../../server/jobSources/fetch";

const sessionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._()+-]{0,90} · [a-z0-9]{4,16}$/);
const auditArgsSchema = z.strictObject({
  session: sessionSchema,
  receipt: z.string().regex(/^sandbox-results-[a-z0-9][a-z0-9-]{0,80}\.json$/),
});
export function parseAuditArgs(args: string[]) {
  const parsed = parseArgs({ args, options: { session: { type: "string" }, receipt: { type: "string" } }, tokens: true });
  assert.equal(parsed.tokens.length, 2, "Supply --session and --receipt exactly once; the whole matrix always runs");
  return auditArgsSchema.parse(parsed.values);
}

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const auditPath = "design/goal-ui/captures/search-careers-site-release/sandbox-audit.ts";
const companySchema = z.strictObject({ name: z.string(), domain: z.string(), intendedExample: z.string() });
// Intended examples, NOT evidence of the provider: only actual detection contributes to coverage.
const companies = z.array(companySchema).parse([
  { name: "Monzo", domain: "monzo.com", intendedExample: "greenhouse" },
  { name: "Descope", domain: "descope.com", intendedExample: "greenhouse" },
  { name: "Palantir", domain: "palantir.com", intendedExample: "lever" },
  { name: "Fly.io", domain: "fly.io", intendedExample: "lever" },
  { name: "n8n", domain: "n8n.io", intendedExample: "ashby" },
  { name: "Clerk", domain: "clerk.com", intendedExample: "ashby" },
  { name: "WorkOS", domain: "workos.com", intendedExample: "ashby" },
  { name: "Netguru", domain: "netguru.com", intendedExample: "workable tenant" },
  { name: "Human Made", domain: "humanmade.com", intendedExample: "workable tenant" },
  { name: "Sendcloud", domain: "sendcloud.com", intendedExample: "teamtailor tenant" },
  { name: "Qovery", domain: "qovery.com", intendedExample: "teamtailor tenant" },
  { name: "Bunny", domain: "bunny.net", intendedExample: "teamtailor tenant" },
  { name: "Teamleader", domain: "teamleader.eu", intendedExample: "recruitee tenant" },
  { name: "bunq", domain: "bunq.com", intendedExample: "recruitee tenant" },
  { name: "WPMU DEV", domain: "wpmudev.com", intendedExample: "complete JobPosting" },
  { name: "AWSM", domain: "awsm.in", intendedExample: "complete JobPosting" },
  { name: "Zendesk", domain: "zendesk.com", intendedExample: "restricted board linked-unread" },
  { name: "WP Engine", domain: "wpengine.com", intendedExample: "restricted board linked-unread" },
  { name: "XWP", domain: "xwp.co", intendedExample: "restricted board linked-unread" },
  { name: "Neutrinos", domain: "neutrinos.com", intendedExample: "official careers link; Keka tenant linked-unread (D-496)" },
  { name: "Example", domain: "example.com", intendedExample: "none" },
]);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const pathsOf = (text: string) => text.split("\0").filter(Boolean).sort();
const sourceSchema = z.strictObject({ head: z.string().regex(/^[a-f0-9]{40}$/), codeSha256: z.string(), auditSha256: z.string(), codeFiles: z.number().int(), dirtyTrackedCode: z.array(z.string()), untrackedCode: z.array(z.string()) });
async function sourceSnapshot() {
  const scope = ["server", "shared", "package.json", "pnpm-lock.yaml", "tsconfig.json", auditPath, auditPath.replace(/\.ts$/, ".test.ts")];
  const files = [...new Set(pathsOf(git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...scope)))];
  const hash = createHash("sha256");
  for (const path of files) { hash.update(`${path}\0`); hash.update(await readFile(new URL(path, new URL("../../../../", import.meta.url)))); hash.update("\0"); }
  return sourceSchema.parse({ head: git("rev-parse", "HEAD"), codeSha256: hash.digest("hex"), auditSha256: sha256(await readFile(fileURLToPath(import.meta.url))), codeFiles: files.length,
    dirtyTrackedCode: pathsOf(git("diff", "HEAD", "--name-only", "-z", "--", ...scope)), untrackedCode: pathsOf(git("ls-files", "--others", "--exclude-standard", "-z", "--", ...scope)) });
}
const queryKeys = new Set(["for", "gh_jid", "lang", "language", "page", "offset", "limit"]);
export function publicTarget(url: URL) {
  const query = new URLSearchParams();
  url.searchParams.forEach((value, key) => { if (queryKeys.has(key) && /^[a-z0-9_-]{1,80}$/i.test(value)) query.append(key, value); });
  const path = /@|%40/i.test(url.pathname) ? "/[redacted]" : url.pathname;
  return { host: url.hostname, path, query: query.toString() };
}
const publicLink = (value: string | null) => {
  if (value === null) return null;
  const { host, path, query } = publicTarget(new URL(value));
  return `https://${host}${path}${query ? `?${query}` : ""}`;
};
const readSchema = z.strictObject({ company: z.string(), host: z.string(), path: z.string(), query: z.string(), format: z.enum(["text", "json"]),
  permission: z.enum(["robots", "allowed", "robots-404"]), robotsSha256: z.string().nullable(), outcome: z.string(), status: z.number().int().nullable(),
  guardedCallAt: z.string().datetime(), elapsedMs: z.number(), bytes: z.number().nullable(), responseSha256: z.string().nullable() });
const errorSchema = z.strictObject({ company: z.string(), code: z.enum(["invalid_url", "host_mismatch", "restricted_host", "robots_missing", "robots_disallowed", "retry_after_refusal", "io_exception"]), host: z.string(), path: z.string(), query: z.string() });
const restricted = /(^|\.)(smartrecruiters\.com|myworkdayjobs\.com|myworkdaysite\.com|bamboohr\.com|rippling\.com|icims\.com|applytojob\.com|breezy\.hr|jazz\.co)$/i;
export function createPermissionAudit(base: BoardIo = careerIo) {
  const reads: z.infer<typeof readSchema>[] = [];
  const errors: z.infer<typeof errorSchema>[] = [];
  const policies = new Map<string, { text: string | null; sha: string | null }>();
  const attempts = new Map<string, symbol>(); // A later robots request supersedes older in-flight results.
  const refused = new Set<string>();
  const active = new Set<Promise<GuardedFetchResult | GuardedTextResult>>();
  function ioFor(company: string): BoardIo {
    // Continuations belong to this lookup, never another company sharing a host.
    type Lineage = { origin: string; attempt: symbol; visited: Set<string> };
    const redirectedRobots = new Map<string, Lineage[]>();
    const current = (item: Lineage) => attempts.get(item.origin) === item.attempt;
    const read = async <T extends GuardedFetchResult | GuardedTextResult>(raw: string, host: string, format: "text" | "json", call: () => Promise<T>): Promise<T> => {
      let target: URL;
      let lineage: Lineage[] = [];
      const fail = (code: z.infer<typeof errorSchema>["code"], url?: URL): never => {
        for (const { origin } of lineage.filter(current)) policies.delete(origin);
        errors.push(errorSchema.parse({ company, code, ...(url ? publicTarget(url) : { host: "[invalid]", path: "[redacted]", query: "" }) }));
        throw new Error(code); // detectCareersSite catches this; the retained error still fails the final audit.
      };
      try { target = new URL(raw); } catch { return fail("invalid_url"); }
      const inherited = format === "text" ? redirectedRobots.get(target.href) : undefined;
      const robots = format === "text" && (inherited !== undefined || target.pathname === "/robots.txt" && !target.search);
      lineage = inherited ?? (robots ? [{ origin: target.origin, attempt: Symbol(), visited: new Set([target.href]) }] : []);
      // An apex -> www robots redirect ends at the destination origin's own /robots.txt: that response is its robots
      // file, and the per-URL memo hands the same response to the destination origin's own robots read.
      const terminalRobotsOrigin = robots && target.pathname === "/robots.txt" && !target.search ? target.origin : null;
      const terminalAttempt = terminalRobotsOrigin !== null && lineage.length ? lineage[0].attempt : undefined;
      if (robots) {
        if (!inherited) for (const item of lineage) attempts.set(item.origin, item.attempt);
        // Consume the observed destination and retire older continuations for these origins.
        const origins = new Set(lineage.map(item => item.origin));
        for (const [url, pending] of redirectedRobots) {
          const remaining = pending.filter(item => !origins.has(item.origin));
          if (remaining.length) redirectedRobots.set(url, remaining); else redirectedRobots.delete(url);
        }
        for (const { origin } of lineage.filter(current)) policies.delete(origin); // No grant while a robots chain is unresolved.
        if (terminalRobotsOrigin !== null && terminalAttempt !== undefined) attempts.set(terminalRobotsOrigin, terminalAttempt);
      }
      if (target.protocol !== "https:" || target.username || target.password || target.port) return fail("invalid_url", target);
      if (host !== target.hostname) return fail("host_mismatch", target);
      if (restricted.test(host)) return fail("restricted_host", target); // Not even robots.txt is requested.
      if (refused.has(host)) return fail("retry_after_refusal", target);
      const policy = policies.get(target.origin);
      if (!robots && !policy) return fail("robots_missing", target);
      if (!robots && policy?.text !== null && !robotsAllows(policy?.text ?? "", target.pathname + target.search)) return fail("robots_disallowed", target);
      const started = Date.now();
      const row = readSchema.parse({ company, ...publicTarget(target), format, permission: robots ? "robots" : policy?.text === null ? "robots-404" : "allowed",
        robotsSha256: robots ? null : policy?.sha ?? null, outcome: "pending", status: null, guardedCallAt: new Date(started).toISOString(), elapsedMs: 0, bytes: null, responseSha256: null });
      reads.push(row);
      const pending = Promise.resolve().then(call); active.add(pending);
      try {
        const result = await pending;
        row.outcome = result.ok ? "ok" : result.reason;
        row.status = !result.ok && "status" in result ? result.status ?? null : null; // Guarded successes do not expose their HTTP status.
        if (result.ok) { row.bytes = result.bytes; row.responseSha256 = sha256("text" in result ? result.text : JSON.stringify(result.payload) ?? "null"); }
        if (robots) {
          const terminalOwn = terminalRobotsOrigin !== null && terminalAttempt !== undefined && attempts.get(terminalRobotsOrigin) === terminalAttempt;
          if (result.ok && "text" in result) {
            for (const { origin } of lineage.filter(current)) policies.set(origin, { text: result.text, sha: row.responseSha256 });
            if (terminalOwn) policies.set(terminalRobotsOrigin, { text: result.text, sha: row.responseSha256 });
          } else if (!result.ok && result.reason === "http_error" && result.status === 404) {
            for (const { origin } of lineage.filter(current)) policies.set(origin, { text: null, sha: null });
            if (terminalOwn) policies.set(terminalRobotsOrigin, { text: null, sha: null });
          } else {
            const next = sameSiteRedirect(target.href, result);
            const destination = next ? new URL(next) : null;
            if (destination && !destination.username && !destination.password && !destination.port && !restricted.test(destination.hostname) && !refused.has(destination.hostname)) {
              const continuing = lineage.filter(item => current(item) && item.visited.size <= CAREER_READ_MAX_REDIRECTS && !item.visited.has(destination.href))
                .map(item => ({ ...item, visited: new Set([...item.visited, destination.href]) }));
              if (continuing.length) redirectedRobots.set(destination.href, [...redirectedRobots.get(destination.href) ?? [], ...continuing]);
            }
          }
        }
        if (!result.ok && "status" in result && (result.status === 403 || result.status === 429)) refused.add(host);
        return result;
      } catch { row.outcome = "io_exception"; return fail("io_exception", target); }
      finally { row.elapsedMs = Date.now() - started; active.delete(pending); }
    };
    return { text: (url, host) => read(url, host, "text", () => base.text(url, host)), json: (url, host) => read(url, host, "json", () => base.json(url, host)), leverPace: base.leverPace };
  }
  // A bounded lookup may return while its final guarded read is still finishing. Keep its receipt attribution.
  const drain = async () => { do { await Promise.allSettled([...active]); await new Promise<void>(resolve => setImmediate(resolve)); } while (active.size); };
  return { ioFor, reads, errors, drain };
}
const responseSchema = careersSiteResponseSchema.transform(body => ({ ...body, careersUrl: publicLink(body.careersUrl) }));
const routeSchema = z.strictObject({ status: z.number().int(), body: z.union([responseSchema, z.strictObject({ error: z.string() })]), cacheControl: z.string().nullable(), elapsedMs: z.number(), completedReadAttempts: z.number().int() });
export const resultSchema = companySchema.extend({ state: z.enum(["found", "none", "degraded"]), careersUrl: z.string().nullable(), provider: z.enum(ATS_PROVIDERS).nullable(),
  boardUrl: z.string().nullable(), readable: z.boolean().nullable(), completeSchemaJobs: z.number().int().nullable(), elapsedMs: z.number(), firstResponse: routeSchema, settledResponse: routeSchema,
  cacheRepeat: z.enum(["same-settled-result", "skipped-degraded"]), repeatReadAttempts: z.number().int(), reads: z.array(readSchema) }).strict();
type Result = z.infer<typeof resultSchema>;
const required = ["classic-board-group", "extended-board-group", "complete-jobposting", "restricted-linked-unread", "none"] as const;
const coverageSchema = z.strictObject({ classicProviders: z.array(z.enum(ATS_PROVIDERS)), extendedProviders: z.array(z.enum(ATS_PROVIDERS)), completeJobPostingDomains: z.array(z.string()), restrictedLinkedUnreadDomains: z.array(z.string()), noneDomains: z.array(z.string()), missing: z.array(z.enum(required)) });
export function observedCoverage(results: Result[]) {
  const settled = results.filter(result => result.state !== "degraded");
  const providers = [...new Set(settled.flatMap(result => result.readable && result.provider ? [result.provider] : []))];
  const classicProviders = providers.filter(provider => ["greenhouse", "lever", "ashby"].includes(provider));
  const extendedProviders = providers.filter(provider => ["workable", "personio", "teamtailor", "recruitee"].includes(provider));
  const completeJobPostingDomains = settled.filter(result => (result.completeSchemaJobs ?? 0) > 0).map(result => result.domain);
  const restrictedLinkedUnreadDomains = settled.filter(result => result.provider && ATS_NOT_READ[result.provider] && result.readable === false && result.boardUrl && !result.reads.some(read => restricted.test(read.host))).map(result => result.domain);
  const noneDomains = settled.filter(result => result.state === "none").map(result => result.domain);
  const groups = [classicProviders, extendedProviders, completeJobPostingDomains, restrictedLinkedUnreadDomains, noneDomains];
  return coverageSchema.parse({ classicProviders, extendedProviders, completeJobPostingDomains, restrictedLinkedUnreadDomains, noneDomains, missing: required.filter((_, index) => groups[index].length === 0) });
}
export const receiptSchema = z.strictObject({ task: z.literal("SEARCH-careers-site-release"), session: sessionSchema, startedAt: z.string().datetime(), savedAt: z.string().datetime(),
  mode: z.literal("local Express route; injected enabled dependency; public read-only guarded sources"), productionSwitch: z.boolean(), userAgent: z.literal(JOB_SOURCE_USER_AGENT),
  worldwideTimeoutRetry: z.literal("PENDING: the full worldwide lookup timeout/retry journey is NOT demonstrated by this local careers route"), sourceStart: sourceSchema, sourceEnd: sourceSchema.nullable(),
  completed: z.boolean(), guardedReadAttempts: z.number().int(), policyErrors: z.array(errorSchema), assertionErrors: z.array(z.string()), coverage: coverageSchema, results: z.array(resultSchema) });

async function main() {
  assert.equal(CAREERS_SITE_ENABLED, true, "The released switch is on; the audit records it and never changes it");
  const args = parseAuditArgs(process.argv.slice(2));
  const receiptUrl = new URL(`./${args.receipt}`, import.meta.url);
  const startedAt = new Date().toISOString();
  const sourceStart = await sourceSnapshot();
  const audit = createPermissionAudit(); // One policy, pacing and global careers/backoff state for the WHOLE run; no resets/fake clock.
  const results: Result[] = [];
  const assertionErrors: string[] = [];
  let receiptCreated = false;
  const save = async (completed: boolean, sourceEnd: z.infer<typeof sourceSchema> | null) => {
    const receipt = receiptSchema.parse({ task: "SEARCH-careers-site-release", session: args.session, startedAt, savedAt: new Date().toISOString(),
      mode: "local Express route; injected enabled dependency; public read-only guarded sources", productionSwitch: CAREERS_SITE_ENABLED, userAgent: JOB_SOURCE_USER_AGENT,
      worldwideTimeoutRetry: "PENDING: the full worldwide lookup timeout/retry journey is NOT demonstrated by this local careers route", sourceStart, sourceEnd, completed,
      guardedReadAttempts: audit.reads.length, policyErrors: audit.errors, assertionErrors, coverage: observedCoverage(results), results });
    await writeFile(receiptUrl, JSON.stringify(receipt, null, 2) + "\n", { flag: receiptCreated ? "w" : "wx" });
    receiptCreated = true;
    return receipt;
  };
  await save(false, null); // Reserve a valid new receipt before any outbound read; never overwrite earlier proof.
  for (const company of companies) {
    const started = Date.now();
    const io = audit.ioFor(company.domain);
    let pending: ReturnType<typeof careersSiteFor> | undefined;
    const find = () => pending ??= careersSiteFor(company, { io });
    const app = express(); registerCareersSiteRoutes(app, { enabled: true, find });
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
      const address = server.address(); assert(address && typeof address !== "string");
      const url = `http://127.0.0.1:${address.port}/api/careers-site?${new URLSearchParams({ name: company.name, domain: company.domain })}`;
      const request = async () => {
        const at = Date.now(); const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
        return routeSchema.parse({ status: response.status, body: await response.json(), cacheControl: response.headers.get("cache-control"), elapsedMs: Date.now() - at,
          completedReadAttempts: audit.reads.filter(read => read.company === company.domain && read.outcome !== "pending").length });
      };
      const firstResponse = await request();
      const site = await find(); await audit.drain();
      const settledResponse = await request();
      const beforeRepeat = audit.reads.length;
      let cacheRepeat: Result["cacheRepeat"] = "skipped-degraded";
      if (site.state !== "degraded") {
        if (await careersSiteFor(company, { io }) !== site) assertionErrors.push(`${company.domain}: cache repeat changed result`);
        cacheRepeat = "same-settled-result";
      }
      const repeatReadAttempts = audit.reads.length - beforeRepeat;
      if (repeatReadAttempts) assertionErrors.push(`${company.domain}: settled cache repeat read the network`);
      if (firstResponse.status !== 200 || settledResponse.status !== 200) assertionErrors.push(`${company.domain}: local route non-200`);
      if (!("careersUrl" in settledResponse.body) || settledResponse.body.careersUrl !== publicLink(site.careersUrl)) assertionErrors.push(`${company.domain}: route differed from detector`);
      results.push(resultSchema.parse({ ...company, state: site.state, careersUrl: publicLink(site.careersUrl), provider: site.board?.provider ?? null,
        boardUrl: publicLink(site.board?.boardUrl ?? null), readable: site.board?.readable ?? null, completeSchemaJobs: site.schemaJobs?.length ?? null, elapsedMs: Date.now() - started,
        firstResponse, settledResponse, cacheRepeat, repeatReadAttempts, reads: audit.reads.filter(read => read.company === company.domain) }));
      await save(false, null);
      console.log(JSON.stringify({ company: company.name, state: site.state, detectedProvider: site.board?.provider ?? null, completeSchemaJobs: site.schemaJobs?.length ?? null,
        guardedReadAttempts: audit.reads.filter(read => read.company === company.domain).length, firstStatus: firstResponse.status, settledStatus: settledResponse.status, elapsedMs: Date.now() - started }));
    } finally { await audit.drain(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }
  const sourceEnd = await sourceSnapshot();
  if (sourceStart.codeSha256 !== sourceEnd.codeSha256) assertionErrors.push("Source changed during audit; receipt is not exact-source proof");
  const receipt = await save(true, sourceEnd);
  console.log(JSON.stringify({ companies: results.length, guardedReadAttempts: receipt.guardedReadAttempts, policyErrors: audit.errors.length, assertionErrors, observedCoverage: receipt.coverage,
    worldwideTimeoutRetry: receipt.worldwideTimeoutRetry, productionSwitch: CAREERS_SITE_ENABLED }));
  assert.equal(audit.errors.length, 0, "Source-permission policy violations retained despite detector catches");
  assert.equal(assertionErrors.length, 0, "Audit assertions failed; inspect serialized receipt");
  assert.equal(results.length, companies.length);
  assert.equal(receipt.coverage.missing.length, 0, `Required matrix NOT demonstrated: ${receipt.coverage.missing.join(", ")}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(new URL(process.argv[1], `file://${process.cwd()}/`))) {
  await main();
}
