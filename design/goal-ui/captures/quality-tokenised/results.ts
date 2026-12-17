import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FullResult, Reporter, TestCase, TestError, TestResult } from "playwright/types/testReporter";
import { z } from "zod";

const states = {
  fast: ["fresh", "paused"], refer: ["fresh", "paused"], r: ["fresh", "verified", "revoked"],
  appeal: ["fresh", "submitted", "expired"], "share-card": ["fresh", "express", "revoked"],
};
const titles = Object.keys(states).flatMap(route => [1280, 390].map(width => `${route} ${width}`));
const tabs = z.int().positive();
const row = z.strictObject({
  route: z.enum(["fast", "refer", "r", "appeal", "share-card"]), width: z.literal([1280, 390]),
  screens: z.array(z.strictObject({
    state: z.string(), file: z.string(), profile: z.enum(["loopback", "slow-4g"]), namedContentMs: z.int().positive(),
    status: z.literal([200, 404]), noStore: z.boolean(), overflowPx: z.literal(0), nameFailures: z.literal(0),
    axePass: z.int().positive(), axeIncomplete: z.int().nonnegative(), violations: z.tuple([]),
  })),
  action: z.strictObject({
    tabs, destination: z.enum(["private-start", "work-email", "submitted", "invited-start"]),
    offline: z.strictObject({ message: z.enum(["connection", "generic", "technical"]), file: z.string().optional(), retryTabs: tabs, status: z.literal([200, 201]) }),
    fieldTabs: tabs.optional(), verifiedTabs: tabs.optional(), expressTabs: tabs.optional(), fallbackTabs: tabs.optional(),
    storedAppeals: z.literal(1).optional(), emptyRejected: z.literal(true).optional(), draftKept: z.literal(true).optional(),
  }),
});

type Run = { title: string; attachments: TestResult["attachments"] };
function validate(runs: Run[]) {
  const remaining = new Set(titles);
  const images = new Map<string, Buffer>();
  const rows = runs.map(({ title, attachments }) => {
    const manifest = attachments.find(a => a.name === "sandbox" && a.contentType === "application/json");
    assert(manifest?.body);
    const data = row.parse(JSON.parse(manifest.body.toString()));
    assert(remaining.delete(title) && title === `${data.route} ${data.width}`);
    assert.deepEqual(data.screens.map(screen => screen.state), states[data.route]);
    const files = data.screens.map(({ state, file, profile }) => {
      assert.equal(file, `${data.route}-${state}-${data.width}.png`);
      assert.equal(profile, state === "fresh" && data.width === 390 ? "slow-4g" : "loopback");
      return file;
    });
    // Offline screenshots document the retry state, not a second timed navigation or axe scan.
    const offline = data.route === "r" || data.route === "appeal" ? `${data.route}-offline-${data.width}.png` : undefined;
    assert.equal(data.action.offline.file, offline);
    if (offline) files.push(offline);
    for (const file of files) {
      const png = attachments.find(a => a.name === file && a.contentType === "image/png")?.body;
      assert(png && !images.has(file) && png.toString("hex", 0, 8) === "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), data.width);
      images.set(file, png);
    }
    return JSON.stringify(data);
  });
  assert.equal(remaining.size, 0);
  return { images, rows };
}

// Stage the validated manifest and pixels together on the destination filesystem. A failed
// swap restores the previous set; never discard the backup if restoration itself fails.
function publish({ images, rows }: ReturnType<typeof validate>) {
  const folder = fileURLToPath(new URL("./sandbox", import.meta.url));
  const staging = mkdtempSync(`${folder}-publish-`);
  const next = join(staging, "next"), previous = join(staging, "previous");
  try {
    mkdirSync(next);
    for (const [name, png] of images) writeFileSync(join(next, name), png);
    writeFileSync(join(next, "evidence.json"), `[\n${rows.join(",\n")}\n]\n`);
    if (existsSync(folder)) {
      assert(readdirSync(folder, { withFileTypes: true }).every(f => f.isFile() && (images.has(f.name) || f.name === "evidence.json")));
      renameSync(folder, previous);
    }
    try { renameSync(next, folder); }
    catch (error) {
      if (existsSync(previous)) renameSync(previous, folder);
      throw error;
    }
    if (existsSync(previous)) rmSync(previous, { recursive: true });
  } finally {
    if (!existsSync(previous)) rmSync(staging, { recursive: true });
  }
}

// Never print raw failures, attachment values or worker output: these may contain private links.
function location(error: TestError) {
  const file = error.location && basename(error.location.file);
  return file && ["journeys.e2e.ts", "sandbox.ts", "measure.ts", "fixtures.ts"].includes(file)
    ? `${file}:${error.location?.line}` : "runner";
}

export default class SandboxResults implements Reporter {
  private readonly runs: Run[] = [];
  printsToStdio() { return true; }
  onError(error: TestError) { console.error("Runner error", location(error)); }
  onTestEnd(test: TestCase, result: TestResult) {
    if (!titles.includes(test.title)) return;
    console.log(test.title, result.status, ...result.errors.map(location));
    if (result.status === "passed") this.runs.push({ title: test.title, attachments: result.attachments });
  }
  async onEnd(result: FullResult) {
    if (result.status !== "passed" || this.runs.length !== titles.length) return;
    try { publish(validate(this.runs)); }
    catch {
      console.error("Complete sandbox proof could not be validated or published");
      return { status: "failed" as const };
    }
  }
}
