// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { completenessProblems, PUSH_QA_AUDIENCES, PUSH_QA_VIEWPORTS, runPushQa } from "./live-qa-push.mjs";

const API = "a".repeat(40);
const WEB = "b".repeat(40);

function vapidPublicKey() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as { x?: string; y?: string };
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x ?? "", "base64url"), Buffer.from(jwk.y ?? "", "base64url")]).toString("base64url");
}

function passingSummary() {
  return {
    origin: "https://skipwait.me", mode: "push", release: { api: API, web: WEB }, stableRelease: true,
    state: { state: "available", vapidKeyId: "c".repeat(64) },
    signIn: {
      seeker: { ok: true, identityVerified: true, status: 200 },
      referrer: { ok: true, identityVerified: true, status: 200 },
    },
    steps: PUSH_QA_AUDIENCES.flatMap(audience => PUSH_QA_VIEWPORTS.map(viewport => ({
      audience, width: viewport.width, scenario: "settings-consent", status: 200, permission: "default",
      captures: [`push-${audience}-settings-${viewport.width}.png`], fails: [],
    }))),
    failureCode: null,
  };
}

const reply = (status: number, body: unknown) => ({ status, body });
function readFixture(overrides: Record<string, unknown> = {}) {
  return vi.fn(async (target: string) => {
    const responses: Record<string, unknown> = {
      "/api/health/ready": reply(200, { ok: true, state: "ready", commitSha: API }),
      "/": reply(200, `<meta name="git-commit" content="${WEB}">`),
      "/api/push/state": reply(200, { version: 1, state: "available", publicKey: vapidPublicKey(), vapidKeyId: "c".repeat(64) }),
      ...overrides,
    };
    const value = responses[target];
    if (value === undefined) throw new Error(`unexpected fixture read ${target}`);
    return structuredClone(value);
  });
}

async function runWith(overrides: Partial<Parameters<typeof runPushQa>[0]> = {}) {
  const persisted: string[] = [];
  const launch = vi.fn();
  const result = await runPushQa({
    passwords: { seeker: "seeker-demo-password", referrer: "referrer-demo-password" },
    dispatch: { actions: true, eventName: "workflow_dispatch" },
    read: readFixture(),
    launch,
    persist: async (_file: string, content: string) => { persisted.push(content); },
    makeDir: async () => undefined,
    ...overrides,
  });
  return { result, persisted, launch };
}

describe("push live QA completeness", () => {
  it("accepts only a full passing summary" , () => {
    expect(completenessProblems(passingSummary())).toEqual([]);
  });

  it("fails when any release, state, sign-in or viewport proof is missing", () => {
    const noRelease = passingSummary();
    noRelease.release = { api: "", web: WEB };
    expect(completenessProblems(noRelease)).toContain("API release SHA missing");

    const offState = passingSummary();
    offState.state = { state: "unavailable", vapidKeyId: "" } as never;
    expect(completenessProblems(offState)).toContain("push state is not available");

    const unverified = passingSummary();
    unverified.signIn.seeker = { ok: true, identityVerified: false, status: 200 };
    expect(completenessProblems(unverified)).toContain("seeker demo sign-in not verified");

    const missingStep = passingSummary();
    missingStep.steps = missingStep.steps.filter(step => !(step.audience === "referrer" && step.width === 320));
    expect(completenessProblems(missingStep)).toContain("missing referrer 320 settings evidence");
  });

  it.each([
    ["permission requested on load", { permission: "granted" }, "seeker 390 permission was requested on load"],
    ["missing capture", { captures: [] }, "seeker 390 capture missing"],
    ["recorded failure", { fails: ["horizontal-overflow"] }, "seeker 390 failed: horizontal-overflow"],
    ["non-200 state", { status: 0 }, "seeker 390 HTTP 0"],
  ])("fails on %s", (_label, patch, expected) => {
    const summary = passingSummary();
    const step = summary.steps.find(entry => entry.audience === "seeker" && entry.width === 390)!;
    Object.assign(step, patch);
    expect(completenessProblems(summary)).toContain(expected);
  });

  it("never treats a failed-closed run as complete", () => {
    const summary = passingSummary();
    summary.failureCode = "push_unavailable" as never;
    expect(completenessProblems(summary)).toContain("failed closed: push_unavailable");
  });
});

describe("push live QA run gates", () => {
  it("refuses outside a manual workflow_dispatch before reading or launching", async () => {
    const { result, persisted, launch } = await runWith({ dispatch: { actions: false, eventName: "schedule" } });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(launch).not.toHaveBeenCalled();
    expect(persisted.at(-1)).toContain("invalid_dispatch_context");
  });

  it("refuses without both demo passwords", async () => {
    const { result, launch } = await runWith({ passwords: { seeker: "seeker-demo-password", referrer: "" } });
    expect(result.summary.failureCode).toBe("demo_credentials_missing");
    expect(launch).not.toHaveBeenCalled();
  });

  it("refuses an unverified release identity", async () => {
    const read = readFixture({ "/api/health/ready": reply(200, { ok: true, state: "ready", commitSha: "not-a-sha" }) });
    const { result, launch } = await runWith({ read });
    expect(result.summary.failureCode).toBe("release_unavailable");
    expect(launch).not.toHaveBeenCalled();
  });

  it("fails closed with no sign-in or registration while push is off", async () => {
    const read = readFixture({ "/api/push/state": reply(200, { version: 1, state: "unavailable", reason: "disabled" }) });
    const { result, persisted, launch } = await runWith({ read });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("push_unavailable");
    expect(result.summary.state).toEqual({ state: "unavailable", reason: "disabled" });
    expect(result.summary.signIn).toEqual({ seeker: { ok: false, identityVerified: false, status: null }, referrer: { ok: false, identityVerified: false, status: null } });
    expect(launch).not.toHaveBeenCalled();
    expect(persisted.at(-1)).toContain("push_unavailable");
  });

  it("refuses malformed or unavailable state reads without launching a browser", async () => {
    for (const state of [reply(500, { error: "down" }), reply(200, { version: 1, state: "available", publicKey: "bad", vapidKeyId: "c".repeat(64) })]) {
      const read = readFixture({ "/api/push/state": state });
      const { result, launch } = await runWith({ read });
      expect(result.code).toBe(1);
      expect(["invalid_live_evidence", "push_state_unavailable"]).toContain(result.summary.failureCode);
      expect(launch).not.toHaveBeenCalled();
    }
  });
});
