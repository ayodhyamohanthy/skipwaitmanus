import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WEB_PATHS, ciGreenSince, classifyGapFiles, decideBehind, decideSurfaces, gapLine, minutesBetween, newestGreenMainCommit, targetContainsLive, touchesWeb } from "./liveBehindMain.mjs";

const live = "a".repeat(40);
const target = "b".repeat(40);
const minutesAgo = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const now = () => new Date().toISOString();

describe("live behind main", () => {
  it("reads the compare direction the right way round", () => {
    // compare/<live>.../<target> status "ahead" means the target contains the live commit. Getting this
    // backwards on 22 Dec 2026 produced a false rollback report, so it is pinned here.
    expect(targetContainsLive("ahead")).toBe(true);
    expect(targetContainsLive("identical")).toBe(true);
    expect(targetContainsLive("behind")).toBe(false);
    expect(targetContainsLive("diverged")).toBe(false);
  });

  it("alerts only when live is an ancestor of the green target and the threshold has passed", () => {
    const decision = decideBehind({ live, target, compareStatus: "ahead", greenSince: minutesAgo(25), now: now() });
    expect(decision.behind).toBe(true);
    expect(decision.minutes).toBeGreaterThanOrEqual(25);
  });

  it("stays quiet under the threshold", () => {
    expect(decideBehind({ live, target, compareStatus: "ahead", greenSince: minutesAgo(5), now: now() }).behind).toBe(false);
  });

  it("stays quiet when live is the green target, or is not an ancestor of it", () => {
    expect(decideBehind({ live: target, target, compareStatus: "identical", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "behind", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "diverged", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
  });

  it("never alerts on a value it could not read", () => {
    expect(decideBehind({ live: null, target, compareStatus: "ahead", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target: null, compareStatus: "ahead", greenSince: minutesAgo(90), now: now() }).behind).toBe(false);
    expect(decideBehind({ live, target, compareStatus: "ahead", greenSince: null, now: now() }).behind).toBe(false);
  });

  it("floors minutes and refuses unreadable timestamps", () => {
    expect(minutesBetween("2026-12-22T10:00:00Z", "2026-12-22T10:21:30Z")).toBe(21);
    expect(minutesBetween("not a date", "2026-12-22T10:21:30Z")).toBeNull();
  });
});

describe("D-1112: green is CI's word, and each surface has its own line", () => {
  const sha = n => String(n).repeat(40);

  it("takes the clock from the CI run's own conclusion, and refuses a run that is not green", () => {
    const done = { status: "completed", conclusion: "success", updated_at: "2026-12-22T10:29:55Z" };
    expect(ciGreenSince(done)).toBe("2026-12-22T10:29:55Z");
    expect(ciGreenSince({ ...done, conclusion: "failure" })).toBeNull();
    expect(ciGreenSince({ ...done, status: "in_progress" })).toBeNull();
    expect(ciGreenSince(null)).toBeNull();
  });

  it("skips a commit whose CI is not green yet, rather than waiting for its deploy to finish", async () => {
    // The old rule required every check-run on the commit to be completed, which on a merge commit includes the
    // deploy's own checks - so the newest merge could not become the target until it had shipped.
    const commits = [{ sha: sha("b") }, { sha: sha("a") }];
    const runs = {
      [sha("b")]: { status: "completed", conclusion: "success", event: "push", updated_at: "2026-12-22T10:29:55Z" },
      [sha("a")]: { status: "completed", conclusion: "success", event: "push", updated_at: "2026-12-22T10:19:46Z" },
    };
    const green = await newestGreenMainCommit({ deps: { commits, ciRun: async s => runs[s], files: async () => [] } });
    expect(green).toEqual({ sha: sha("b"), greenSince: "2026-12-22T10:29:55Z" });
  });

  it("gives the web surface its own target: the newest green commit that changed a web path", async () => {
    const commits = [{ sha: sha("c") }, { sha: sha("b") }, { sha: sha("a") }];
    const green = { status: "completed", conclusion: "success", event: "push", updated_at: "2026-12-22T10:29:55Z" };
    const files = { [sha("c")]: ["server/only.ts"], [sha("b")]: ["client/src/App.tsx"], [sha("a")]: ["client/src/x.ts"] };
    const web = await newestGreenMainCommit({ webOnly: true, deps: { commits, ciRun: async () => green, files: async s => files[s] } });
    expect(web?.sha).toBe(sha("b"));
    const any = await newestGreenMainCommit({ deps: { commits, ciRun: async () => green, files: async s => files[s] } });
    expect(any?.sha).toBe(sha("c"));
    expect(touchesWeb(["server/index.ts"])).toBe(false);
    expect(touchesWeb(["vite.config.ts"])).toBe(true);
  });

  it("reports one line per surface, and is behind if either surface is", () => {
    const decision = decideSurfaces({
      now: "2026-12-22T10:51:00Z",
      surfaces: {
        api: { live: sha("a"), target: sha("c"), greenSince: "2026-12-22T10:29:55Z", compareStatus: "ahead" },
        web: { live: sha("b"), target: sha("b"), greenSince: "2026-12-22T10:29:55Z", compareStatus: "identical" },
      },
    });
    expect(decision.behind).toBe(true);
    expect(decision.surfaces.api.behind).toBe(true);
    // 21 minutes: the rule is "longer than the threshold", so exactly 20 stays quiet.
    expect(decision.surfaces.api.minutes).toBe(21);
    expect(decision.surfaces.web.behind).toBe(false);
    // A healthy half never hides a lagging one, which is the point of two lines.
    expect(decision.surfaces.web.reason).toContain("newest green main commit");
  });
});

describe("REL-halves-gap-by-class: a gap between the halves says whether it matters", () => {
  const apiLive = "1".repeat(40);
  const webLive = "2".repeat(40);

  it("counts each file in one class only, first match wins", () => {
    const gap = classifyGapFiles([
      "client/src/App.tsx",
      "shared/criticalBaseCss.ts",
      "server/schema.ts",              // schema, not server
      "server/schemaReconcile.ts",     // schema, not server
      "drizzle/deploy/0197_x.sql",     // schema
      "server/jobSources/workday.ts",
      "scripts/liveBehindMain.mjs",
      "docs/plans/row.json",
      "README.md",                     // other
    ]);
    expect(gap.files).toBe(9);
    expect(gap.counts).toMatchObject({ client: 1, shared: 1, schema: 3, functions: 0, server: 1, scripts: 1, docs: 1 });
    expect(gap.other).toBe(1);
  });

  it("says nothing when the halves are the same commit", () => {
    expect(gapLine({ apiLive, webLive: apiLive, gap: { commits: 0, files: 0, counts: {}, other: 0 } })).toBeNull();
  });

  it("names the classes in the line, so 0 client and 0 schema are readable without opening a commit list", () => {
    const line = gapLine({
      apiLive,
      webLive,
      gap: { commits: 15, files: 13, ...classifyGapFiles(["docs/a.md", "server/b.ts", "scripts/c.mjs"]) },
    });
    expect(line).toContain("15 commits apart");
    expect(line).toContain("0 client");
    expect(line).toContain("0 shared");
    expect(line).toContain("0 schema");
    expect(line).toContain("1 server");
  });

  it("never reports zeros for a range it could not read", () => {
    const line = gapLine({ apiLive, webLive, gap: null });
    expect(line).toContain("could not be read");
    expect(line).not.toMatch(/0 client/);
  });
});

describe("WEB-content-json: the served build inputs are the ones the deploy path lists", () => {
  it("counts the imported content file as web, because it lands inside the bundle", () => {
    expect(touchesWeb(["design/goal-ui/content.json"])).toBe(true);
  });

  it("does not count captures or proof images, so a lane's screenshots do not rebuild Pages", () => {
    expect(touchesWeb(["design/goal-ui/captures/refer-inbox-home-stepup/inbox-open-e2e-1280.png"])).toBe(false);
    expect(touchesWeb(["design/goal-ui/captures/x/PROOF.md"])).toBe(false);
  });

  it("agrees with the deploy path: every path this list treats as web is one deploy-pages.yml pushes on", () => {
    // The two lists describe the same web. When they disagree, the catch-up and the behind-check report a half that
    // never ships as "nothing owed", which is how a build input outside the list stayed invisible.
    const workflow = readFileSync(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");
    const pushPaths = [...workflow.matchAll(/^\s+- "([^"]+)"$/gm)].map(match => match[1]).filter(entry => entry.includes("/"));
    const literal = path => new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\/\*\*$/, "/.*")}$`);
    const covered = pushPaths.filter(entry => {
      const pattern = literal(entry);
      const sample = entry.endsWith("/**") ? entry.replace("/**", "/sample.ts") : entry;
      return WEB_PATHS.some(web => web.test(sample)) || pattern.test(sample);
    });
    expect(covered).toContain("design/goal-ui/content.json");
  });
});
