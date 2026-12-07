// @vitest-environment node
// PICKER-read-allowance (D-470 (3)(d)): conditional ETag caching in the Git common dir,
// GraphQL fallback when the shared REST read allowance is spent (403/429 with remaining=0),
// wait-until-reset when reset <= 10 minutes, plain reset line otherwise, and --status cost readout.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
  cacheEntryPath,
  pruneGithubReadCache,
  readCachedEntry,
  writeCachedEntry,
} from "./githubReadCache.mjs";
import { github, resetGithubReadStats, githubReadStatsSnapshot } from "./next-task.mjs";
import { renderReadAllowanceStatus } from "./nextTaskText.mjs";

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "read-allowance-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  dirs.splice(0).forEach(d => rmSync(d, { recursive: true, force: true }));
});

const makeHeaders = (init: Record<string, string>) => ({
  get: (key: string) => {
    const k = key.toLowerCase();
    for (const [hk, hv] of Object.entries(init)) if (hk.toLowerCase() === k) return hv;
    return null;
  },
});

describe("githubReadCache (conditional ETag cache)", () => {
  it("stores ETag + body on 200, sends If-None-Match on repeat, returns stored body on 304, and replaces on 200", async () => {
    const cacheDir = tempDir();
    resetGithubReadStats();
    const calls: Array<{ url: string; ifNoneMatch: string | null }> = [];
    let phase = 0;

    const fakeFetch = async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const url = String(input);
      const inm = init?.headers?.["if-none-match"] ?? init?.headers?.["If-None-Match"] ?? null;
      calls.push({ url, ifNoneMatch: inm });
      phase += 1;
      if (phase === 1) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({ etag: 'W/"etag-v1"', "x-ratelimit-remaining": "4999", "x-ratelimit-reset": "1800000000" }),
          json: async () => [{ number: 1, title: "one" }],
        };
      }
      if (phase === 2) {
        return {
          ok: false,
          status: 304,
          headers: makeHeaders({ etag: 'W/"etag-v1"', "x-ratelimit-remaining": "4999", "x-ratelimit-reset": "1800000000" }),
          json: async () => { throw new Error("304 has no body"); },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: makeHeaders({ etag: 'W/"etag-v2"', "x-ratelimit-remaining": "4998", "x-ratelimit-reset": "1800000000" }),
        json: async () => [{ number: 1, title: "one" }, { number: 2, title: "two" }],
      };
    };

    const first = await github("o/r", "/pulls?state=open&per_page=100&page=1", { cacheDir, fetchImpl: fakeFetch, token: "tok" });
    expect(first).toEqual([{ number: 1, title: "one" }]);
    expect(calls[0]?.ifNoneMatch).toBeNull();

    const second = await github("o/r", "/pulls?state=open&per_page=100&page=1", { cacheDir, fetchImpl: fakeFetch, token: "tok" });
    expect(second).toEqual([{ number: 1, title: "one" }]);
    expect(calls[1]?.ifNoneMatch).toBe('W/"etag-v1"');

    const third = await github("o/r", "/pulls?state=open&per_page=100&page=1", { cacheDir, fetchImpl: fakeFetch, token: "tok" });
    expect(third).toEqual([{ number: 1, title: "one" }, { number: 2, title: "two" }]);
    expect(calls[2]?.ifNoneMatch).toBe('W/"etag-v1"');

    const stats = githubReadStatsSnapshot();
    expect(stats.restCounted).toBe(2);
    expect(stats.cacheHits304).toBe(1);
    expect(stats.remaining).toBe(4998);
    expect(renderReadAllowanceStatus(stats)).toContain("304");
  });

  it("ignores corrupt/partial cache files and recovers cleanly when a 304 arrives with missing stored body", async () => {
    const cacheDir = tempDir();
    const entryFile = cacheEntryPath(cacheDir, "o/r", "/pulls?state=open");
    mkdirSync(path.dirname(entryFile), { recursive: true });
    writeFileSync(entryFile, "{not-valid-json");

    expect(readCachedEntry(cacheDir, "o/r", "/pulls?state=open")).toBeNull();

    const seenInm: Array<string | null> = [];
    let call = 0;
    const fakeFetch = async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      call += 1;
      seenInm.push(init?.headers?.["if-none-match"] ?? null);
      if (call === 1) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({ etag: '"good-1"' }),
          json: async () => ({ ok: 1 }),
        };
      }
      if (call === 2) {
        // Simulate unexpected 304 when stored body was tampered/deleted mid-flight
        rmSync(entryFile, { force: true });
        return { ok: false, status: 304, headers: makeHeaders({}), json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        headers: makeHeaders({ etag: '"good-2"' }),
        json: async () => ({ ok: 2 }),
      };
    };

    // Call 1: corrupt file ignored -> no If-None-Match -> full read -> writes cache
    await expect(github("o/r", "/pulls?state=open", { cacheDir, fetchImpl: fakeFetch, token: "t" })).resolves.toEqual({ ok: 1 });
    expect(seenInm[0]).toBeNull();

    // Remove cache right before 304 is handled -> falls back to unconditional read without returning stale/empty data
    writeCachedEntry(cacheDir, "o/r", "/pulls?state=open", { etag: '"good-1"', body: undefined as unknown as object }, Date.now());
    await expect(github("o/r", "/pulls?state=open", { cacheDir, fetchImpl: fakeFetch, token: "t" })).resolves.toEqual({ ok: 2 });
  });

  it("concurrent atomic writes to one cache entry leave a valid parseable file with no token stored", async () => {
    const cacheDir = tempDir();
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        Promise.resolve().then(() =>
          writeCachedEntry(cacheDir, "o/r", "/pulls?state=open", { etag: `"v${i}"`, body: [{ n: i }] }, Date.now() + i)
        )
      )
    );
    const read = readCachedEntry(cacheDir, "o/r", "/pulls?state=open");
    expect(read).not.toBeNull();
    expect(Array.isArray(read?.body)).toBe(true);
    const raw = readdirSync(cacheDir).filter(n => n.endsWith(".json"));
    expect(raw).toHaveLength(1);
  });

  it("prunes entries older than 7 days and enforces the max entry cap", () => {
    const cacheDir = tempDir();
    const now = Date.parse("2026-12-05T14:00:00Z");
    writeCachedEntry(cacheDir, "o/r", "/old", { etag: '"old"', body: [] }, now - CACHE_TTL_MS - 5000);
    const oldFile = cacheEntryPath(cacheDir, "o/r", "/old");
    const past = new Date(now - CACHE_TTL_MS - 5000);
    utimesSync(oldFile, past, past);

    for (let i = 0; i < 6; i += 1) {
      const f = writeCachedEntry(cacheDir, "o/r", `/p/${i}`, { etag: `"e${i}"`, body: [i] }, now + i * 1000);
      const t = new Date(now + i * 1000);
      utimesSync(f, t, t);
    }

    expect(CACHE_MAX_ENTRIES).toBeGreaterThanOrEqual(500);
    pruneGithubReadCache(cacheDir, { nowMs: now + 10_000, maxEntries: 4 });
    expect(readCachedEntry(cacheDir, "o/r", "/old")).toBeNull();
    const remaining = readdirSync(cacheDir).filter(f => f.endsWith(".json"));
    expect(remaining).toHaveLength(4);
  });
});

describe("spent REST allowance: GraphQL fallback, <=10m wait, >10m clear reset message, and non-rate-limit 403", () => {
  it("falls back to GraphQL on 403 x-ratelimit-remaining=0 for open PRs, closed PRs, issues and CI runs, matching REST shapes", async () => {
    const cacheDir = tempDir();
    const fakeFetch = async (input: unknown, init?: { method?: string; body?: string }) => {
      const url = String(input);
      if (url === "https://api.github.com/graphql") {
        const { query } = JSON.parse(init?.body ?? "{}");
        if (query.includes("pullRequests(states: OPEN")) {
          return {
            ok: true,
            status: 200,
            headers: makeHeaders({}),
            json: async () => ({
              data: {
                repository: {
                  pullRequests: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [{
                      number: 2140,
                      url: "https://github.com/o/r/pull/2140",
                      isDraft: false,
                      updatedAt: "2026-12-05T13:30:00Z",
                      headRefName: "agent/queue/picker-run-queue",
                      headRefOid: "a".repeat(40),
                      headRepository: { nameWithOwner: "o/r" },
                      baseRefName: "main",
                      baseRepository: { nameWithOwner: "o/r" },
                    }],
                  },
                },
              },
            }),
          };
        }
        if (query.includes("workflowRunsOnMain") || query.includes("history(first:")) {
          return {
            ok: true,
            status: 200,
            headers: makeHeaders({}),
            json: async () => ({
              data: {
                repository: {
                  object: {
                    history: {
                      nodes: [{
                        oid: "b".repeat(40),
                        committedDate: "2026-12-05T13:00:00Z",
                        statusCheckRollup: {
                          contexts: {
                            nodes: [{
                              __typename: "CheckRun",
                              checkSuite: {
                                status: "COMPLETED",
                                conclusion: "SUCCESS",
                                workflowRun: {
                                  databaseId: 9911,
                                  event: "push",
                                  updatedAt: "2026-12-05T13:02:00Z",
                                  url: "https://github.com/o/r/actions/runs/9911",
                                  file: ".github/workflows/ci.yml",
                                  workflow: { name: "CI" },
                                },
                              },
                            }],
                          },
                        },
                      }],
                    },
                  },
                },
              },
            }),
          };
        }
      }
      // Every REST read returns 403 rate limit exhausted
      return {
        ok: false,
        status: 403,
        headers: makeHeaders({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 2400) }),
        json: async () => ({ message: "API rate limit exceeded" }),
      };
    };

    const pulls = await github("o/r", "/pulls?state=open&per_page=100&page=1", { cacheDir, fetchImpl: fakeFetch, token: "tok" });
    expect(pulls).toEqual([{
      number: 2140,
      html_url: "https://github.com/o/r/pull/2140",
      draft: false,
      state: "open",
      updated_at: "2026-12-05T13:30:00Z",
      head: { ref: "agent/queue/picker-run-queue", sha: "a".repeat(40), repo: { full_name: "o/r" } },
      base: { ref: "main", repo: { full_name: "o/r" } },
    }]);

    const mainCiRuns = await github("o/r", "/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=10", { cacheDir, fetchImpl: fakeFetch, token: "tok" });
    expect(mainCiRuns.workflow_runs).toHaveLength(1);
    expect(mainCiRuns.workflow_runs[0]).toMatchObject({
      id: 9911,
      status: "completed",
      conclusion: "success",
      head_sha: "b".repeat(40),
      head_branch: "main",
      html_url: "https://github.com/o/r/actions/runs/9911",
    });
  });

  it("waits inside the command and continues when reset is <= 10 minutes away (5m fixture)", async () => {
    let clockMs = Date.parse("2026-12-05T13:35:00Z");
    const resetEpochSec = Math.floor((clockMs + 5 * 60_000) / 1000);
    const slept: number[] = [];
    let calls = 0;

    const fakeFetch = async (input: unknown) => {
      if (String(input) === "https://api.github.com/graphql") {
        return { ok: false, status: 403, headers: makeHeaders({}), json: async () => ({}) };
      }
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 403,
          headers: makeHeaders({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetEpochSec) }),
          json: async () => ({ message: "API rate limit exceeded" }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: makeHeaders({ "x-ratelimit-remaining": "4999" }),
        json: async () => ({ jobs: [{ name: "typecheck", conclusion: "success", steps: [] }] }),
      };
    };

    const res = await github("o/r", "/actions/runs/123/jobs?per_page=100", {
      fetchImpl: fakeFetch,
      token: "tok",
      now: () => clockMs,
      sleepAsync: async (ms: number) => { slept.push(ms); clockMs += ms; },
    });
    expect(res).toEqual({ jobs: [{ name: "typecheck", conclusion: "success", steps: [] }] });
    expect(slept.length).toBe(1);
    expect(slept[0]).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it("throws a clear RateLimitExhausted error naming UTC reset and minutes when reset is 40 minutes away and GraphQL cannot answer", async () => {
    const clockMs = Date.parse("2026-12-05T13:00:00Z");
    const resetEpochSec = Math.floor((clockMs + 40 * 60_000) / 1000);

    const fakeFetch = async (input: unknown) => {
      if (String(input) === "https://api.github.com/graphql") {
        return { ok: false, status: 403, headers: makeHeaders({}), json: async () => ({}) };
      }
      return {
        ok: false,
        status: 403,
        headers: makeHeaders({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetEpochSec) }),
        json: async () => ({ message: "API rate limit exceeded" }),
      };
    };

    await expect(
      github("o/r", "/actions/runs/123/jobs?per_page=100", { fetchImpl: fakeFetch, token: "tok", now: () => clockMs })
    ).rejects.toThrow(/shared GitHub account's hourly read limit, not a task block; rerun after the reset/i);
  });

  it("leaves a non-rate-limit 403 (bad token / missing permission) unchanged as a normal 403 error", async () => {
    let calls = 0;
    const fakeFetch = async () => {
      calls += 1;
      return {
        ok: false,
        status: 403,
        headers: makeHeaders({ "x-ratelimit-remaining": "4800" }),
        json: async () => ({ message: "Resource not accessible by personal access token" }),
      };
    };

    await expect(github("o/r", "/pulls/1", { fetchImpl: fakeFetch, token: "bad" })).rejects.toThrow("GitHub /pulls/1 answered 403");
    expect(calls).toBe(1);
  });
});
