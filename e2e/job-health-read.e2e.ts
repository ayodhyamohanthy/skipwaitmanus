// SENTRY-dec3 real-MySQL proof: the public job health probe's one-statement read (a flat UNION ALL of per-job
// LIMIT 1 reads) runs on MySQL 8.0 and gives exactly what the per-job read gives. Fictional job names only;
// the route's overdue rule over this map is covered by server/healthRoutes.jobs.test.ts.
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { test, expect } from "playwright/test";
import { jobRuns } from "../drizzle/schema";
import { createMysqlJobRunStore } from "../server/jobRunStore";
import * as db from "../server/db";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("Job health QA requires the local e2e database");
process.env.DATABASE_URL = target.href;

test("the one-statement job health read matches the per-job read on real MySQL", async () => {
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const names = ["hourly", "daily", "unfinished", "never", "only-failed"].map(name => `qa-${name}-${suffix}`);
  const [hourly, daily, unfinished, never, onlyFailed] = names;
  const at = (iso: string) => new Date(iso);
  const run = (jobName: string, windowKey: string, status: "running" | "succeeded" | "failed", startedAt: string, finishedAt: string | null) => ({
    jobName, windowKey, status, leaseOwner: `qa-${suffix}`, startedAt: at(startedAt), leaseExpiresAt: at(startedAt), finishedAt: finishedAt ? at(finishedAt) : null,
  });
  try {
    await fx.insert(jobRuns).values([
      run(hourly, "w1", "succeeded", "2026-11-20T08:00:00.000Z", "2026-11-20T08:00:05.000Z"),
      run(hourly, "w2", "succeeded", "2026-11-20T09:00:00.000Z", "2026-11-20T09:00:07.000Z"),
      run(hourly, "w3", "failed", "2026-11-20T10:00:00.000Z", "2026-11-20T10:00:01.000Z"),
      run(daily, "d1", "succeeded", "2026-11-19T00:00:00.000Z", "2026-11-19T00:03:00.000Z"),
      run(unfinished, "u1", "succeeded", "2026-11-20T07:30:00.000Z", null),
      run(onlyFailed, "f1", "failed", "2026-11-20T06:00:00.000Z", "2026-11-20T06:00:02.000Z"),
    ]);
    const store = createMysqlJobRunStore();
    const oneStatement = await store.latestSucceededByName?.(names);
    if (!oneStatement) throw new Error("The MySQL job run store must offer the one-statement read");
    const perJob = new Map<string, Date>();
    for (const name of names) {
      const row = await store.latest(name, "succeeded");
      if (row) perJob.set(name, row.finishedAt ?? row.startedAt);
    }
    expect(oneStatement).toEqual(perJob);
    expect(oneStatement).toEqual(new Map([
      [hourly, at("2026-11-20T09:00:07.000Z")],
      [daily, at("2026-11-19T00:03:00.000Z")],
      [unfinished, at("2026-11-20T07:30:00.000Z")],
    ]));
    expect(oneStatement.has(never)).toBe(false);
    expect(oneStatement.has(onlyFailed)).toBe(false);
  } finally {
    await fx.delete(jobRuns).where(inArray(jobRuns.jobName, names));
  }
});
