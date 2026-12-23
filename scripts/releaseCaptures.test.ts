// GATE-release-captures (D-346 (6), docs/plans/D-344-unblock.md row 4): the
// route resolution behind CI's release captures. The route table lives in
// scripts/release-captures.mjs (moved there when the goal surface flag module
// was removed, D-332), and these tests resolve every open release row on the
// queue against it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANARY_IDS,
  SELF_TEST_FILES,
  SURFACE_ROUTES,
  VIEWPORTS,
  captureIds,
  capturePlan,
  fillRoute,
  personaOf,
  releaseIdOfBranch,
  releaseIdOfTask,
  routesOf,
  shotFile,
} from "./release-captures.mjs";

const root = join(__dirname, "..");
const assignments = JSON.parse(readFileSync(join(root, "docs/plans/assignments.json"), "utf8")) as { tasks: Array<{ id: string; status: string; branch?: string }> };
const tasks = assignments.tasks;
const surfaces = SURFACE_ROUTES;

describe("the surface route table", () => {
  it("declares the goal surfaces with route patterns or the signed-in home alias", () => {
    expect(Object.keys(surfaces)).toContain("home");
    expect(surfaces.home).toEqual(["/"]);
    expect(surfaces["home-signed-in"]).toEqual([]);
    expect(surfaces["sign-in"]).toEqual(["/sign-in", "/forgot-password", "/reset-password", "/reviewer-sign-in"]);
    expect(surfaces.policy).toContain("/privacy");
    expect(surfaces.discovery).toEqual(["/explore", "/wall", "/jobs"]);
  });
});

describe("every open release row resolves to routes CI can capture", () => {
  const open = tasks.filter(task => /^D-048-R-/.test(task.id) && task.status !== "done");

  it("finds the open release rows on the queue", () => {
    expect(open.length).toBeGreaterThan(0);
  });

  for (const task of open) {
    it(`${task.id} resolves to a declared surface with concrete paths`, () => {
      const id = releaseIdOfTask(task.id, surfaces);
      expect(id, `${task.id} names no declared surface`).not.toBeNull();
      const routes = routesOf(id as string, surfaces);
      expect(routes.length).toBeGreaterThan(0);
      for (const route of routes) {
        expect(route.path.startsWith("/"), route.path).toBe(true);
        expect(route.path, `${route.pattern} kept a parameter`).not.toMatch(/:/);
      }
      if (task.branch) expect(releaseIdOfBranch(task.branch, tasks, surfaces)).toBe(id);
    });
  }

  it("resolves every declared surface, so any future release row is covered too", () => {
    for (const id of Object.keys(surfaces)) {
      const routes = routesOf(id, surfaces);
      expect(routes.length, id).toBeGreaterThan(0);
      for (const route of routes) expect(route.path, `${id} ${route.pattern}`).not.toMatch(/:/);
      expect(["visitor", "seeker", "referrer", "admin"]).toContain(personaOf(id));
    }
  });
});

describe("route and session resolution", () => {
  it("fills every parameter with a synthetic value and refuses an unknown one", () => {
    expect(fillRoute("/explore/:slug")).toBe("/explore/acme-example");
    expect(fillRoute("/refer/:companySlug/:vanityAlias")).toBe("/refer/acme-example/release-capture");
    expect(fillRoute("/admin/approvals/:kind/:id")).toBe("/admin/approvals/company/1");
    expect(() => fillRoute("/x/:unknownParam")).toThrow(/unknownParam/);
  });

  it("captures the signed-in home variant on home's own route", () => {
    expect(routesOf("home-signed-in", surfaces)).toEqual([{ pattern: "/", path: "/" }]);
    expect(personaOf("home-signed-in")).toBe("seeker");
    expect(personaOf("home")).toBe("visitor");
  });

  it("signs each surface in as the person who meets it", () => {
    expect(personaOf("sign-in")).toBe("visitor");
    expect(personaOf("pricing")).toBe("visitor");
    expect(personaOf("referrer-home")).toBe("referrer");
    expect(personaOf("email-review")).toBe("referrer");
    expect(personaOf("admin-money")).toBe("admin");
    expect(personaOf("admin")).toBe("admin");
    expect(personaOf("inbox")).toBe("seeker");
    expect(() => personaOf("not-a-surface", surfaces)).toThrow(/not-a-surface/);
  });

  it("refuses an id the map does not declare", () => {
    expect(() => routesOf("not-a-surface", surfaces)).toThrow(/not-a-surface/);
    expect(() => capturePlan(["not-a-surface"], surfaces)).toThrow(/not-a-surface/);
  });

  it("names each capture file once per surface and viewport", () => {
    expect(VIEWPORTS.map(v => [v.width, v.height, v.deviceScaleFactor])).toEqual([[1280, 900, 1], [390, 844, 2]]);
    expect(shotFile("/")).toBe("root");
    expect(shotFile("/admin/approvals/company/1")).toBe("admin-approvals-company-1");
    for (const id of Object.keys(surfaces)) {
      const files = capturePlan([id], surfaces).map(shot => shot.file);
      expect(new Set(files).size, id).toBe(files.length);
    }
  });

  it("plans one shot per route with its persona", () => {
    expect(capturePlan(["sign-in"], surfaces)).toEqual([
      { id: "sign-in", persona: "visitor", pattern: "/sign-in", path: "/sign-in", file: "sign-in" },
      { id: "sign-in", persona: "visitor", pattern: "/forgot-password", path: "/forgot-password", file: "forgot-password" },
      { id: "sign-in", persona: "visitor", pattern: "/reset-password", path: "/reset-password", file: "reset-password" },
      { id: "sign-in", persona: "visitor", pattern: "/reviewer-sign-in", path: "/reviewer-sign-in", file: "reviewer-sign-in" },
    ]);
  });
});

describe("which surfaces a pull request captures", () => {
  it("reads a release row's surface from its branch through the queue, never the branch text alone", () => {
    expect(releaseIdOfBranch("agent/queue/d048-r-employer-billing", tasks, surfaces)).toBe("employer-billing");
    expect(releaseIdOfBranch("agent/queue/d048-r-sign-in", tasks, surfaces)).toBe("sign-in");
    expect(releaseIdOfBranch("agent/queue/gate-release-captures", tasks, surfaces)).toBeNull();
    expect(releaseIdOfBranch("agent/queue/d048-r-not-on-the-queue", tasks, surfaces)).toBeNull();
    expect(releaseIdOfBranch("", tasks, surfaces)).toBeNull();
    expect(releaseIdOfTask("D-048-R4", surfaces)).toBeNull();
  });

  const base = { surfaces, tasks, changedFiles: ["client/src/pages/Foo.tsx"] };

  it("captures nothing for a pull request that releases nothing", () => {
    expect(captureIds({ ...base, branch: "agent/queue/some-feature" })).toEqual([]);
  });

  it("captures the release row's surface once, in map order", () => {
    expect(captureIds({ ...base, branch: "agent/queue/d048-r-inbox" })).toEqual(["inbox"]);
  });

  it("captures the canary surfaces when the pull request changes the capture tooling itself", () => {
    expect(SELF_TEST_FILES).toEqual(["scripts/release-captures.mjs", "e2e/release-captures.e2e.ts"]);
    for (const id of CANARY_IDS) expect(surfaces).toHaveProperty(id);
    expect(new Set(CANARY_IDS.map(id => personaOf(id))).size).toBe(CANARY_IDS.length);
    expect(captureIds({ ...base, branch: "agent/queue/gate-release-captures", changedFiles: ["e2e/release-captures.e2e.ts"] })).toEqual([...CANARY_IDS].sort((a, b) => Object.keys(surfaces).indexOf(a) - Object.keys(surfaces).indexOf(b)));
  });
});

describe("each open release id resolves to a full capture plan", () => {
  const open = tasks.filter(task => /^D-048-R-/.test(task.id) && task.status !== "done");

  for (const task of open) {
    it(`${task.id} plans one uniquely named shot per route, as one persona`, () => {
      const id = releaseIdOfTask(task.id, surfaces) as string;
      const shots = capturePlan([id], surfaces);
      expect(shots.map(shot => shot.pattern)).toEqual(routesOf(id, surfaces).map(route => route.pattern));
      expect(new Set(shots.map(shot => shot.persona))).toEqual(new Set([personaOf(id, surfaces)]));
      for (const shot of shots) expect(shot.file).toMatch(/^[A-Za-z0-9-]+$/);
      if (task.branch) {
        expect(captureIds({ surfaces, tasks, branch: task.branch, changedFiles: [] })).toEqual([id]);
      }
    });
  }

  it("the canaries are captured as four different people", () => {
    expect(CANARY_IDS.map(id => personaOf(id, surfaces)).sort()).toEqual(["admin", "referrer", "seeker", "visitor"]);
  });
});

describe("the CI planner command", () => {
  const run = (branch: string) => {
    const out = execFileSync("node", ["scripts/release-captures.mjs", "plan"], {
      cwd: root,
      encoding: "utf8",
      // HEAD as its own base: nothing changed, so only the branch decides.
      env: { ...process.env, CAPTURE_BRANCH: branch, CAPTURE_BASE_REF: "HEAD", GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "" },
    });
    return out.split("\n");
  };

  it("plans the release row's surface for its branch", () => {
    const task = tasks.find(t => /^D-048-R-/.test(t.id) && t.status !== "done" && t.branch)!;
    const id = releaseIdOfTask(task.id, surfaces) as string;
    const lines = run(task.branch!);
    expect(lines).toContain("capture=true");
    expect(lines).toContain(`ids=${id}`);
    expect(lines).toContain(`matrix=${JSON.stringify([id])}`);
  });

  it("plans nothing for a branch that is not a release row", () => {
    const lines = run("agent/queue/some-feature");
    expect(lines).toContain("capture=false");
    expect(lines).toContain("ids=");
    expect(lines).toContain("matrix=[]");
  });
});
