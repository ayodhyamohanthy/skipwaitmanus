// GATE-one-tap-collision (owner, 1 Jan 2027): the One Tap stand-in and the release flags both append to $GITHUB_ENV in
// the same job, so ordering decides the value and a collision would be invisible in a green run. These tests pin the
// three things that keep that from happening: the two key sets do not overlap, the steps run in the safe order, and the
// run checks the value it actually has afterwards.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expectedClientId, standInProblems } from "./e2eOneTapStandIn.mjs";

const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
const runId = "53107436261";
const good = { runId, env: { E2E_ONE_TAP_CLIENT_ID: expectedClientId(runId), E2E_ONE_TAP_COOKIE_SECRET: "a".repeat(64) } };

describe("the One Tap stand-in survives every env step", () => {
  it("passes when the stand-in is this run's client id and a 64-hex secret", () => {
    expect(standInProblems(good)).toEqual([]);
  });

  it("fails when a later step overwrote the client id with another value", () => {
    const problems = standInProblems({ runId, env: { ...good.env, E2E_ONE_TAP_CLIENT_ID: "1234-real.apps.googleusercontent.com" } });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("overwrote it");
  });

  it("fails when the client id belongs to a different run", () => {
    expect(standInProblems({ runId, env: { ...good.env, E2E_ONE_TAP_CLIENT_ID: expectedClientId("999") } })).toHaveLength(1);
  });

  it("fails when the secret is not the generated 64 hex characters", () => {
    expect(standInProblems({ runId, env: { ...good.env, E2E_ONE_TAP_COOKIE_SECRET: "not-a-secret" } })).toHaveLength(1);
    expect(standInProblems({ runId, env: { ...good.env, E2E_ONE_TAP_COOKIE_SECRET: "" } })).toHaveLength(1);
  });

  it("fails when the stand-in step never ran, and when the run id is unknown", () => {
    expect(standInProblems({ runId, env: {} })).toHaveLength(2);
    expect(standInProblems({ runId: undefined, env: good.env })).toHaveLength(1);
  });
});

describe("the two env steps cannot collide", () => {
  const oneTap = workflow.indexOf("name: One Tap stand-ins for this run");
  const flags = workflow.indexOf("name: Release flags from wrangler.jsonc");
  const guard = workflow.indexOf("name: The One Tap stand-in survived every env step");
  const build = workflow.indexOf("- name: Build\n", flags);

  it("runs the One Tap step before the flags step, and checks afterwards", () => {
    expect(oneTap).toBeGreaterThan(0);
    expect(flags).toBeGreaterThan(oneTap);
    expect(guard).toBeGreaterThan(flags);
    expect(guard).toBeLessThan(build);
  });

  it("keeps the flags step to the rendering flags, never the One Tap keys", () => {
    const step = workflow.slice(flags, guard);
    for (const key of ["E2E_ONE_TAP_CLIENT_ID", "E2E_ONE_TAP_COOKIE_SECRET", "VITE_GOOGLE_ONE_TAP_CLIENT_ID"]) {
      expect(step).not.toContain(key);
    }
  });

  it("keeps the e2e build's own env block off the One Tap client id", () => {
    const block = workflow.slice(build, build + 2000);
    expect(block).not.toContain("VITE_GOOGLE_ONE_TAP_CLIENT_ID");
  });
});
