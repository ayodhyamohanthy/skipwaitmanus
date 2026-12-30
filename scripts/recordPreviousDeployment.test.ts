// @vitest-environment node
// DEPLOY-asset-previous-build (30 Dec 2026): the deploy workflow records the deployment that is LIVE RIGHT NOW
// into the build about to replace it, so a page open across the swap can still fetch the chunks it has not
// loaded yet. This step runs on every deploy, so its three rules are checked here: it records the current
// production deployment and not the one being uploaded, it never fails a deploy, and it only ever writes an
// origin the middleware will accept.
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error - plain .mjs script with no type declarations
import { DEFAULT_GRACE_MS, POINTER_FILE, PREVIOUS_DEPLOYMENT_COUNT, currentProductionOrigin, recordPreviousDeployment } from "./recordPreviousDeployment.mjs";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const outDir = () => mkdtempSync(join(tmpdir(), "prev-deploy-"));
const NOW = 1_767_000_000_000;

describe("recordPreviousDeployment", () => {
  it("writes the deployments that are live now, with a grace inside the measured retention", async () => {
    const dir = outDir();
    const fetchImpl = vi.fn(async () => json({
      result: [
        { id: "live-now", url: "https://6a5cb1a6.skipwait.pages.dev", environment: "production" },
        { id: "older", url: "https://b6ca75b8.skipwait.pages.dev", environment: "production" },
      ],
    }));
    const pointer = await recordPreviousDeployment({ fetchImpl, outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toEqual({ origins: [
      { origin: "https://6a5cb1a6.skipwait.pages.dev", until: NOW + DEFAULT_GRACE_MS },
      { origin: "https://b6ca75b8.skipwait.pages.dev", until: NOW + DEFAULT_GRACE_MS },
    ] });
    expect(JSON.parse(readFileSync(join(dir, POINTER_FILE), "utf8"))).toEqual(pointer);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("/pages/projects/skipwait/deployments?env=production");
  });

  it("writes nothing when the Pages API answers an error", async () => {
    const dir = outDir();
    const pointer = await recordPreviousDeployment({ fetchImpl: async () => json({}, 500), outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toBeNull();
    expect(existsSync(join(dir, POINTER_FILE))).toBe(false);
  });

  it("writes nothing when the fetch throws", async () => {
    const dir = outDir();
    const pointer = await recordPreviousDeployment({ fetchImpl: async () => { throw new Error("network"); }, outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toBeNull();
    expect(existsSync(join(dir, POINTER_FILE))).toBe(false);
  });

  it("ignores a preview deployment and a url that is not a pages.dev origin", () => {
    expect(currentProductionOrigin([
      { url: "https://preview-abc.skipwait.pages.dev", environment: "preview" },
      { url: "https://evil.example.com", environment: "production" },
      { url: "https://6a5cb1a6.skipwait.pages.dev/", environment: "production" },
    ])).toBe("https://6a5cb1a6.skipwait.pages.dev");
  });

  it("writes nothing when no production deployment is in the answer", async () => {
    const dir = outDir();
    const pointer = await recordPreviousDeployment({ fetchImpl: async () => json({ result: [{ url: "https://x.skipwait.pages.dev", environment: "preview" }] }), outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toBeNull();
    expect(existsSync(join(dir, POINTER_FILE))).toBe(false);
  });
});

// DEPLOY-asset-previous-generations (30 Dec 2026): one previous origin is a five-minute window when the site
// deploys every five minutes. The pointer now carries the last N production deployments, each expiring from its
// own deploy time so no entry can outlive its origin, pruned by age and by count.
describe("the pointer keeps the last generations, not one", () => {
  const deployment = (id: string, minutesAgo: number) => ({
    id,
    url: `https://${id}.skipwait.pages.dev`,
    environment: "production",
    created_on: new Date(NOW - minutesAgo * 60_000).toISOString(),
  });

  it("writes the last generations newest first, each expiring from its own deploy time", async () => {
    const dir = outDir();
    const fetchImpl = vi.fn(async () => json({ result: [deployment("dddd4444", 2), deployment("cccc3333", 7), deployment("bbbb2222", 12)] }));
    const pointer = await recordPreviousDeployment({ fetchImpl, outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toEqual({ origins: [
      { origin: "https://dddd4444.skipwait.pages.dev", until: NOW - 2 * 60_000 + DEFAULT_GRACE_MS },
      { origin: "https://cccc3333.skipwait.pages.dev", until: NOW - 7 * 60_000 + DEFAULT_GRACE_MS },
      { origin: "https://bbbb2222.skipwait.pages.dev", until: NOW - 12 * 60_000 + DEFAULT_GRACE_MS },
    ] });
    expect(JSON.parse(readFileSync(join(dir, POINTER_FILE), "utf8"))).toEqual(pointer);
  });

  it("drops a deployment older than the grace instead of refreshing its life on every deploy", async () => {
    const dir = outDir();
    const stale = deployment("eeee5555", (DEFAULT_GRACE_MS / 60_000) + 30);
    const fetchImpl = vi.fn(async () => json({ result: [stale, deployment("ffff6666", 1)] }));
    const pointer = await recordPreviousDeployment({ fetchImpl, outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer).toEqual({ origins: [{ origin: "https://ffff6666.skipwait.pages.dev", until: NOW - 60_000 + DEFAULT_GRACE_MS }] });
  });

  it("keeps at most the configured number of generations", async () => {
    const dir = outDir();
    const many = Array.from({ length: 30 }, (_, index) => deployment(`gen${String(index).padStart(4, "0")}`, index));
    const fetchImpl = vi.fn(async () => json({ result: many }));
    const pointer = await recordPreviousDeployment({ fetchImpl, outDir: dir, accountId: "acct", project: "skipwait", token: "t", now: NOW });
    expect(pointer.origins).toHaveLength(PREVIOUS_DEPLOYMENT_COUNT);
    expect(pointer.origins[0].origin).toBe("https://gen0000.skipwait.pages.dev");
    expect(String(fetchImpl.mock.calls[0][0])).toContain("per_page=25");
  });
});
