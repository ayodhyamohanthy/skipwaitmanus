import { describe, expect, it } from "vitest";
import { ciGreenSince, decideBehind, decideSurfaces, minutesBetween, newestGreenMainCommit, targetContainsLive, touchesWeb } from "./liveBehindMain.mjs";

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
