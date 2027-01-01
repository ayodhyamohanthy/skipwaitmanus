// P0-health-latency-db-ping (D-500000): the old single SELECT read @@threads_connected and @@max_used_connections,
// which are MySQL status variables (read with SHOW GLOBAL STATUS / performance_schema.global_status, never @@); it
// threw on every call, the health route swallowed it and answered dbRoundTripMs: null, and release-verify failed
// (incident #7081). These pins hold the fix: no @@ read of a status variable in server/_core/index.ts or
// server/healthDbPing.ts, both call sites through pingDb, the two connection counts read from
// performance_schema.global_status (parameterized), and a ping that still returns its environment row when the
// optional status read fails.
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { pingDb, type HealthDb } from "./healthDbPing";
import { registerHealthRoutes } from "./healthRoutes";

const indexSource = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const pingSource = readFileSync(new URL("./healthDbPing.ts", import.meta.url), "utf8");

type StatusRow = { variableName: string | null; variableValue: string | null };

function statusRows(variableCase: "mixed" | "upper" | "lower" = "upper"): StatusRow[] {
  const fmt = (name: string) => (variableCase === "upper" ? name.toUpperCase() : variableCase === "lower" ? name.toLowerCase() : name);
  return [
    { variableName: fmt("Threads_connected"), variableValue: "9" },
    { variableName: fmt("Max_used_connections"), variableValue: "44" },
  ];
}

/** A fake database for the query-builder calls pingDb makes: first select is the dual environment read. */
function fakeDb(options: { env?: Array<Record<string, unknown>>; status?: StatusRow[]; statusThrows?: boolean } = {}): HealthDb {
  const envRows = options.env ?? [{ v: 0, maxConnections: "151" }];
  const status = options.status ?? statusRows();
  let selects = 0;
  const db = {
    select() {
      const index = selects++;
      if (index === 0) return { from: async () => envRows };
      return {
        from: () => ({
          where: async () => {
            if (options.statusThrows) throw new Error("status table unavailable");
            return status;
          },
        }),
      };
    },
  };
  return db as unknown as HealthDb;
}

describe("health database ping", () => {
  it("reads no status variable with @@ and routes both call sites through pingDb", () => {
    expect(indexSource).not.toMatch(/@@\s*(?:global\.)?threads_connected/i);
    expect(indexSource).not.toMatch(/@@\s*(?:global\.)?max_used_connections/i);
    expect(indexSource).toMatch(/import\s*\{\s*pingDb\s*\}\s*from\s*"\.\.\/healthDbPing"/);
    expect((indexSource.match(/\bpingDb\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // The old single SELECT with both status variables in one @@ statement is gone from the code entirely.
    expect(indexSource).not.toMatch(/SELECT\s+@@lower_case_table_names\s+AS\s+v,\s*@@max_connections\s+AS\s+maxConnections,\s*@@threads_connected/);
    expect(pingSource).not.toMatch(/@@\s*(?:global\.)?threads_connected/i);
    expect(pingSource).not.toMatch(/@@\s*(?:global\.)?max_used_connections/i);
    // The connection counts come from MySQL's own status table through the query builder.
    expect(pingSource).toMatch(/performance_schema/);
    expect(pingSource).toMatch(/global_status/);
  });

  it("shapes the environment row and the two status variables from the fake database", async () => {
    expect(await pingDb(fakeDb())).toEqual({ v: 0, maxConnections: "151", threadsConnected: "9", maxUsedConnections: "44" });
  });

  it("matches status variable names in mixed, upper and lower case", async () => {
    for (const variant of ["mixed", "upper", "lower"] as const) {
      expect(await pingDb(fakeDb({ status: statusRows(variant) }))).toMatchObject({ threadsConnected: "9", maxUsedConnections: "44" });
    }
  });

  it("still returns the environment row when the status read fails, so a latency sample is recorded", async () => {
    expect(await pingDb(fakeDb({ statusThrows: true }))).toEqual({ v: 0, maxConnections: "151", threadsConnected: null, maxUsedConnections: null });
  });

  it("returns undefined when the environment row is absent", async () => {
    expect(await pingDb(fakeDb({ env: [] }))).toBeUndefined();
  });

  it("keeps /api/health/latency returning a numeric dbRoundTripMs and three samples through pingDb", async () => {
    const app = express();
    registerHealthRoutes(app, {
      commitSha: async () => "abc",
      isReady: () => true,
      lastError: () => undefined,
      dbPing: async () => pingDb(fakeDb()),
    });
    const response = await request(app).get("/api/health/latency");
    expect(response.status).toBe(200);
    expect(response.body.dbRoundTripMs).toBeTypeOf("number");
    expect(response.body.samplesMs).toHaveLength(3);
    expect(response.body).not.toHaveProperty("dbConnections");
  });
});
