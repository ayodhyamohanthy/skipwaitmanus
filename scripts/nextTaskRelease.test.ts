// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as core from "./nextTaskCore.mjs";
import * as text from "./nextTaskText.mjs";
import { releaseLights } from "./nextTaskReleaseCore.mjs";

const SHA = "a".repeat(40), API = "b".repeat(40), OLD = "c".repeat(40);
const NOW = Date.parse("2026-11-20T08:00:00Z");
const run = (conclusion = "success") => ({ head_sha: SHA, status: "completed", conclusion });
const requiredChecks = (overrides: Record<string, string> = {}) => [
  "typecheck", "unit + component + route tests", "production build", "Analyze (javascript-typescript)",
].map(name => ({ name, status: "completed", conclusion: overrides[name] ?? "success" }));
const evidence = () => ({
  mainCi: { state: "green", sha: SHA }, checks: run(), landed: "green",
  requiredChecks: requiredChecks(), failedNonRequired: [],
  deployApi: run(), deployWeb: run(), expectedApi: API, expectedWeb: SHA,
  liveApi: API, liveWeb: SHA, verified: { state: "success", sha: SHA },
  downIssues: [], incidents: [], jobs: { ok: true },
});
const lights = (extra = {}) => releaseLights({ ...evidence(), ...extra });
const task = (id: string, extra = {}) => ({ id, title: id, row: id, packet: "docs/plans/GATE-delivery.md", tier: 2,
  lane: id, branch: `agent/queue/${id}`, status: "todo", dependsOn: [], ...extra });
const landed = task("feature");
const fresh = task("next");
const input = (extra = {}) => ({
  tasks: [landed, fresh], mainCi: { state: "green", sha: SHA }, now: NOW, claimant: "GPT · newcomer",
  branches: new Map([[landed.branch, { tipMs: NOW - 4 * 3_600_000, tipSha: SHA, merged: false,
    markers: [{ verb: "Claim", id: landed.id, who: "GPT · builder" }] }]]),
  openPrs: new Map([[landed.branch, "https://github.com/example/repo/pull/1"]]),
  prCi: new Map([[landed.branch, { state: "green", sha: SHA }]]), mergedHeads: new Map(),
  release: lights(), ...extra,
});

describe("D-212 release lights are evidence, never guesses", () => {
  it("prints seven named green lights and both independently deployed identities", () => {
    const result = lights();
    expect(result.lights.map(l => [l.number, l.state])).toEqual([1, 2, 3, 4, 5, 6, 7].map(n => [n, "green"]));
    const rendered = text.renderReleaseLights(result);
    expect(rendered).toContain(SHA);
    expect(rendered).toContain(`API serves api-runtime ${API}; rollout age is unknown`);
    expect(rendered).toContain("7. No open incident: green");
  });

  it.each([
    [1, { mainCi: { state: "red", sha: SHA } }], [2, { requiredChecks: requiredChecks({ typecheck: "failure" }) }], [3, { landed: "red" }],
    [4, { deployApi: run("failure") }], [4, { deployWeb: run("failure") }],
    [5, { verified: { state: "failure", sha: SHA } }], [5, { liveApi: OLD, liveApiIsAncestor: false }], [5, { liveWeb: OLD }],
    [6, { downIssues: [{ number: 7 }] }], [6, { jobs: { ok: false } }], [7, { incidents: [{ number: 8 }] }],
  ])("classifies light %s red from its own failed evidence", (number, extra) => {
    expect(lights(extra).lights.find(l => l.number === number)?.state).toBe("red");
  });

  it("REL-light2: light 2 is green with a note when the required checks passed and a non-required job failed", () => {
    const failed = "queue checks (no two pull requests claim the same decision id)";
    const result = lights({ requiredChecks: requiredChecks(), failedNonRequired: [failed] });
    expect(result.lights[1]).toMatchObject({ label: "Required CI", state: "green" });
    expect(result.lights[1].detail).toContain(`required checks green; non-required failed: ${failed}`);
  });

  it.each([
    ["a failed required check", requiredChecks({ typecheck: "failure" }), "red"],
    ["a timed-out required check", [{ name: "production build", status: "completed", conclusion: "timed_out" }], "red"],
    ["a pending required check", [{ name: "typecheck", status: "in_progress", conclusion: null }], "unknown"],
    ["a missing required check", [], "unknown"],
  ])("REL-light2: %s sets light 2 %s", (_why, requiredChecks, expected) => {
    expect(lights({ requiredChecks }).lights[1].state).toBe(expected);
  });

  it("REL-light2: an unreadable required-check read is unknown, not red from the workflow conclusion", () => {
    const result = lights({ checks: run("failure"), requiredChecks: null, failedNonRequired: null });
    expect(result.lights[1].state).toBe("unknown");
  });

  const rollout = { liveApi: OLD, liveApiIsAncestor: true, now: NOW };
  const deployedAgo = (ms: number) => ({ ...run(), created_at: new Date(NOW - ms).toISOString() });

  it.each([
    [3_599_999, "unknown", "rolling out, 59 min"],
    [3_600_000, "red", "rollout stalled, 60 min"],
  ] as const)("an ancestor at %i ms is %s", (elapsed, state, reason) => {
    const result = lights({ ...rollout, deployApi: deployedAgo(elapsed) });
    expect(result.lights[4]).toMatchObject({ state, detail: expect.stringContaining(`${reason} into a 60 min window`) });
    expect(result.lights[4].detail).toContain(`ancestor ${OLD} of api-runtime ${API}`);
    expect(core.releaseLandingHold(result)?.lights ?? []).toEqual(state === "red" ? [5] : []);
  });

  // PICKER-release-ahead-grace (D-1210, #5368): Deploy API serves its target before acceptance moves the marker.
  const ahead = { liveApi: OLD, liveApiIsAncestor: false, liveApiAheadInDeploy: true, now: NOW };
  const runningAgo = (ms: number) => ({ ...deployedAgo(ms), status: "in_progress", conclusion: null });

  it.each([
    [12 * 60_000, "unknown", "rolling out, 12 min"],
    [3_599_999, "unknown", "rolling out, 59 min"],
    [3_600_000, "red", "rollout stalled, 60 min"],
  ] as const)("a live API ahead of the marker while Deploy API runs, at %i ms, is %s", (elapsed, state, reason) => {
    const result = lights({ ...ahead, deployApi: runningAgo(elapsed) });
    expect(result.lights[4]).toMatchObject({ state, detail: expect.stringContaining(`${reason} into a 60 min window`) });
    expect(result.lights[4].detail).toContain(`API serves ${OLD}, ahead of api-runtime ${API} while Deploy API is still running`);
    expect(core.releaseLandingHold(result)?.lights ?? []).toEqual(state === "red" ? [5] : []);
  });

  it.each([
    ["the deploy has finished", { ...ahead, deployApi: deployedAgo(12 * 60_000) }],
    ["the deploy failed", { ...ahead, deployApi: { ...deployedAgo(12 * 60_000), conclusion: "failure" } }],
    ["no Deploy API run is known", { ...ahead, deployApi: undefined }],
    ["it is not proven inside the running deploy", { ...ahead, liveApiAheadInDeploy: false, deployApi: runningAgo(12 * 60_000) }],
    ["the proof is unreadable", { ...ahead, liveApiAheadInDeploy: undefined, deployApi: runningAgo(12 * 60_000) }],
  ])("a live API the marker does not contain stays red at once when %s", (_why, extra) => {
    const result = lights(extra);
    expect(result.lights[4]).toMatchObject({ state: "red", detail: expect.stringContaining(`API serves ${OLD}, which api-runtime ${API} does not contain`) });
    expect(core.releaseLandingHold(result)?.lights).toContain(5);
  });

  it("an ahead rollout with no readable age is unknown, never green", () => {
    const result = lights({ ...ahead, deployApi: { ...runningAgo(0), created_at: "invalid" } });
    expect(result.lights[4]).toMatchObject({ state: "unknown", detail: expect.stringContaining("rollout age is unknown") });
    expect(core.releaseLandingHold(result)).toBeNull();
  });

  it.each([undefined, "invalid", new Date(NOW + 1).toISOString()])("does not infer a rollout age from %s", created_at => {
    const result = lights({ ...rollout, deployApi: { ...run(), created_at } });
    expect(result.lights[4]).toMatchObject({ state: "unknown", detail: expect.stringContaining("rollout age is unknown") });
    expect(core.releaseLandingHold(result)).toBeNull();
  });

  it.each([{ expectedWeb: OLD }, { verified: { state: "failure", sha: SHA } }])
  ("a confirmed web or verification failure still holds during API grace: %o", failure => {
    const result = lights({ ...rollout, deployApi: deployedAgo(12 * 60_000), ...failure });
    expect(result.lights[4]).toMatchObject({ state: "red", detail: expect.stringContaining("rolling out, 12 min into a 60 min window") });
    expect(core.releaseLandingHold(result)).toMatchObject({ sha: SHA, lights: [5] });
  });

  it("all unreadable evidence is unknown, not green or a landing hold", () => {
    const result = releaseLights({});
    expect(result.lights.map(l => l.state)).toEqual(Array(7).fill("unknown"));
    expect(core.releaseLandingHold(result)).toBeNull();
  });

  it("ignores an old verification failure and does not equate in-progress with a breach", () => {
    expect(lights({ verified: { state: "failure", sha: OLD } }).lights[4].state).toBe("unknown");
    expect(lights({ deployApi: { ...run(), status: "in_progress", conclusion: null } }).lights[3].state).toBe("unknown");
  });

  it("a confirmed red component wins over a different unknown component", () => {
    expect(lights({ downIssues: null, jobs: { ok: false } }).lights[5].state).toBe("red");
    expect(lights({ incidents: [{ number: 8 }], liveWeb: null }).lights[6].state).toBe("red");
    expect(core.releaseLandingHold(lights({ incidents: [{ number: 8 }], liveWeb: null }))).toBeNull();
  });
});

describe("D-212 confirmed release failures hold landings, not branch work", () => {
  it("the control board really offers the unrelated landing", () => {
    expect(core.pickNextTask(input())).toMatchObject({ kind: "land", task: { id: "feature" } });
  });

  it.each([4, 5, 6, 7])("red light %s withholds landing but still offers a build", number => {
    const release = lights();
    release.lights[number - 1].state = "red";
    const picked = core.pickNextTask(input({ release }));
    expect(picked).toMatchObject({ kind: "build", task: { id: "next" }, releaseHold: { sha: SHA } });
    expect(text.renderPick(picked, { who: "GPT · newcomer", date: "2026-11-20" })).toContain("landings only");
  });

  it("unknown and lights 1-3 alone add no release landing hold", () => {
    for (const number of [1, 2, 3, 5]) {
      const release = lights();
      release.lights[number - 1].state = number === 5 ? "unknown" : "red";
      expect(core.pickNextTask(input({ release })).kind).toBe("land");
    }
  });

  it("holds a continued landing too and refuses a restricted unrelated landing", () => {
    const release = lights({ verified: { state: "failure", sha: SHA } });
    expect(core.pickNextTask(input({ release, claimant: "GPT · builder" })).kind).not.toBe("continue");
    expect(core.pickNextTask(input({ release, only: "feature" }))).toMatchObject({ kind: "ineligible" });
  });

  it("only an explicit main-registry incident fix gets priority and may land", () => {
    const fix = task("repair", { note: "Fixes incident: #8" });
    const release = lights({ incidents: [{ number: 8 }] });
    expect(core.pickNextTask(input({ tasks: [landed, fresh, fix], release })))
      .toMatchObject({ kind: "build", task: { id: "repair" }, releaseFix: true });
    const b = input().branches.get(landed.branch);
    expect(core.pickNextTask(input({ tasks: [landed, fix], release,
      branches: new Map([[fix.branch, { ...b, markers: [{ verb: "Claim", id: fix.id, who: "GPT · builder" }] }]]),
      openPrs: new Map([[fix.branch, "https://github.com/example/repo/pull/2"]]),
      prCi: new Map([[fix.branch, { state: "green", sha: SHA }]]),
    }))).toMatchObject({ kind: "land", task: { id: "repair" }, releaseFix: true });
    expect(core.pickNextTask(input({ tasks: [landed, fresh, task("fix-incident-8")], release })).task.id).toBe("next");
  });

  it("never grants an incident fix permission to skip dependencies or red main", () => {
    const release = lights({ incidents: [{ number: 8 }] });
    const fix = task("repair", { note: "Fixes incident: #8", dependsOn: [fresh.id] });
    expect(core.pickNextTask(input({ tasks: [landed, fresh, fix], release })).task.id).toBe("next");
    expect(core.pickNextTask(input({ release, mainCi: { state: "red", sha: SHA } })).kind).toBe("fix-main");
  });

  it("returns an honest release wait only when no branch work remains", () => {
    expect(core.pickNextTask(input({ tasks: [landed], release: lights({ jobs: { ok: false } }) })))
      .toMatchObject({ kind: "wait", releaseHold: { sha: SHA } });
  });
});
