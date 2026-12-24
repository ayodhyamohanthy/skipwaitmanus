import { describe, expect, it } from "vitest";
import { buildInfoFrom } from "./writeBuildInfo.mjs";

const AT = "2026-12-23T05:00:00.000Z";

describe("build-info stamp", () => {
  it("records the VITE_* values the build actually saw, sorted", () => {
    const info = buildInfoFrom({ VITE_GROUP_PLAN: "false", VITE_WEB_PUSH_ENABLED: "true", PATH: "/usr/bin" }, AT);
    expect(Object.keys(info.vite)).toEqual(["VITE_GROUP_PLAN", "VITE_WEB_PUSH_ENABLED"]);
    expect(info.vite.VITE_GROUP_PLAN).toBe("false");
    expect(info.vite.VITE_WEB_PUSH_ENABLED).toBe("true");
    expect(info.vite).not.toHaveProperty("PATH");
    expect(info.viteCount).toBe(2);
  });

  it("keeps secret-shaped names as evidence but never prints their values", () => {
    const info = buildInfoFrom({ VITE_MIXPANEL_TOKEN: "abc123", VITE_SENTRY_DSN: "https://k@o/1" }, AT);
    expect(info.vite.VITE_MIXPANEL_TOKEN).toBe("<redacted: secret-shaped name>");
    expect(JSON.stringify(info)).not.toContain("abc123");
    expect(info.vite.VITE_SENTRY_DSN).toBe("https://k@o/1");
  });

  it("carries the target sha, the run and the ref, and an unset value is null not a guess", () => {
    const info = buildInfoFrom({ TARGET_SHA: "a".repeat(40), GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2", GITHUB_WORKFLOW: "Deploy Web (Cloudflare Pages)", GITHUB_REF: "refs/heads/main" }, AT);
    expect(info).toMatchObject({ targetSha: "a".repeat(40), runId: "123", runAttempt: "2", workflow: "Deploy Web (Cloudflare Pages)", ref: "refs/heads/main", builtAt: AT });
    expect(buildInfoFrom({}, AT)).toMatchObject({ targetSha: null, runId: null, ref: null, viteCount: 0, vite: {} });
  });
});
