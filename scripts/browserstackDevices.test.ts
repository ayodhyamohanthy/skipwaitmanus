// QA-device-cloud: the live device lane's pre-flight helpers. Red first for the three defects the 25 Dec runs showed:
// the sessions summary asked the provider for an endpoint it does not serve (HTTP 404 on every run), the Android SDK's
// browserstack.yml dropped this run's build name, and a missing demo password was found only after two device sessions
// had been allocated and used.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { androidYaml, main, missingDeviceSecrets, planVerdict, resolveDevices, sessionsForBuild } from "./browserstack-devices.mjs";

const root = path.resolve(__dirname, "..");
const workflow = readFileSync(path.join(root, ".github/workflows/live-qa-devices-live.yml"), "utf8");

const completeEnv = {
  BROWSERSTACK_USERNAME: "fixture-user",
  BROWSERSTACK_ACCESS_KEY: "fixture-key",
  REVIEWER_SEEKER_PASSWORD: "seeker-password-1234",
  REVIEWER_REFERRER_PASSWORD: "referrer-password-1234",
  REVIEWER_SUSPENDED_PASSWORD: "suspended-password-1234",
  NO_SHOW_EXPECTED: "on",
};

function fakeFetch(routes: Record<string, unknown>) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const key = url.replace("https://api.browserstack.com/automate", "");
    if (!(key in routes)) return new Response("not found", { status: 404 });
    return Response.json(routes[key]);
  };
  return { urls, fetchImpl };
}

describe("QA-device-cloud: the live lane refuses missing or malformed secrets before provider contact", () => {
  it("names every absent secret when nothing is set, without requiring the suspended password off", () => {
    expect(missingDeviceSecrets({})).toEqual([
      "BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY", "REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD",
    ]);
    expect(missingDeviceSecrets({ ...completeEnv, NO_SHOW_EXPECTED: "off" })).toEqual([]);
  });

  it("requires the suspended password only while NO_SHOW_EXPECTED is on", () => {
    const { REVIEWER_SUSPENDED_PASSWORD: _unused, ...withoutSuspended } = completeEnv;
    expect(missingDeviceSecrets(withoutSuspended)).toEqual(["REVIEWER_SUSPENDED_PASSWORD"]);
    expect(missingDeviceSecrets({ ...withoutSuspended, NO_SHOW_EXPECTED: "off" })).toEqual([]);
    expect(missingDeviceSecrets(completeEnv)).toEqual([]);
  });

  it("rejects malformed values by name: blank, control characters, over-long, and whitespace in the BrowserStack pair", () => {
    expect(missingDeviceSecrets({ ...completeEnv, REVIEWER_SEEKER_PASSWORD: "   " })).toEqual(["REVIEWER_SEEKER_PASSWORD"]);
    expect(missingDeviceSecrets({ ...completeEnv, REVIEWER_REFERRER_PASSWORD: "line\nbreak" })).toEqual(["REVIEWER_REFERRER_PASSWORD"]);
    expect(missingDeviceSecrets({ ...completeEnv, REVIEWER_SUSPENDED_PASSWORD: "x".repeat(257) })).toEqual(["REVIEWER_SUSPENDED_PASSWORD"]);
    expect(missingDeviceSecrets({ ...completeEnv, BROWSERSTACK_USERNAME: "user name" })).toEqual(["BROWSERSTACK_USERNAME"]);
    // A space inside a demo password is a valid password, not a malformed value.
    expect(missingDeviceSecrets({ ...completeEnv, REVIEWER_SEEKER_PASSWORD: "a pass phrase" })).toEqual([]);
  });

  it("runs the secret check before the step that first contacts the provider, and binds every password it masks", () => {
    const maskStep = workflow.indexOf("name: Mask the demo passwords and refuse the run before any device when one is missing");
    const resolveStep = workflow.indexOf("name: Resolve the devices and refuse the run when the plan cannot take it for free");
    const check = workflow.indexOf("missingDeviceSecrets(process.env)", maskStep);
    expect(maskStep).toBeGreaterThan(0);
    expect(resolveStep).toBeGreaterThan(maskStep);
    expect(check).toBeGreaterThan(maskStep);
    expect(check).toBeLessThan(resolveStep);
    for (const key of ["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY", "REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD", "REVIEWER_SUSPENDED_PASSWORD"]) {
      expect(workflow).toContain(`${key}: \${{ secrets.${key} }}`);
    }
    expect(workflow).toContain("::add-mask::");
  });

  it("gives the Android SDK config this run's build name, the same name the sessions summary reads", () => {
    const resolveStep = workflow.indexOf("name: Resolve the devices and refuse the run when the plan cannot take it for free");
    const resolveRun = workflow.indexOf("run: node scripts/browserstack-devices.mjs resolve", resolveStep);
    const resolveBlock = workflow.slice(resolveStep, resolveRun);
    expect(resolveBlock).toContain("DEVICE_BUILD_NAME: skipwait-devices-\${{ github.run_id }}");
    const yml = androidYaml([{ engine: "chromium", osVersion: "13.0", device: "Samsung Galaxy S23 Ultra" }], { buildName: "skipwait-devices-51737662633" });
    expect(yml).toContain("buildName: skipwait-devices-51737662633");
  });
});

describe("QA-device-cloud: the sessions summary reads builds then sessions", () => {
  const builds = [
    { automation_build: { name: "skipwait-devices-51737662633", hashed_id: "build-hash-1" } },
    { automation_build: { name: "some-other-build", hashed_id: "build-hash-2" } },
  ];
  const sessions = [
    { automation_session: { name: "ask-and-accept iPhone 16 Pro Max", status: "passed", device: "iPhone 16 Pro Max", hashed_id: "ios-session", public_url: "https://automate.browserstack.com/dashboard/v2/sessions/ios-session" } },
    { automation_session: { name: "ask-and-accept Galaxy S23 Ultra", status: "failed", device: "Samsung Galaxy S23 Ultra", hashed_id: "android-session", public_url: "https://automate.browserstack.com/dashboard/v2/sessions/android-session" } },
  ];

  it("matches the build by exact name and lists its sessions", async () => {
    const { urls, fetchImpl } = fakeFetch({ "/builds.json?limit=100": builds, "/builds/build-hash-1/sessions.json?limit=100": sessions });
    const result = await sessionsForBuild("skipwait-devices-51737662633", { env: completeEnv, fetchImpl });
    expect(result.builds).toEqual([builds[0].automation_build]);
    expect(result.sessions.map(session => session.hashed_id)).toEqual(["ios-session", "android-session"]);
    expect(urls).toEqual([
      "https://api.browserstack.com/automate/builds.json?limit=100",
      "https://api.browserstack.com/automate/builds/build-hash-1/sessions.json?limit=100",
    ]);
  });

  it("does not ask for sessions when no build carries the name", async () => {
    const { urls, fetchImpl } = fakeFetch({ "/builds.json?limit=100": builds });
    const result = await sessionsForBuild("skipwait-devices-missing", { env: completeEnv, fetchImpl });
    expect(result).toEqual({ builds: [], sessions: [] });
    expect(urls).toEqual(["https://api.browserstack.com/automate/builds.json?limit=100"]);
  });

  it("prints the build link and one line per session with its id and dashboard link", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch({ "/builds.json?limit=100": builds, "/builds/build-hash-1/sessions.json?limit=100": sessions });
    const code = await main(["sessions", "skipwait-devices-51737662633"], { env: completeEnv, fetchImpl });
    expect(code).toBe(0);
    const printed = log.mock.calls.map(call => String(call[0])).join("\n");
    expect(printed).toContain("build skipwait-devices-51737662633: https://automate.browserstack.com/dashboard/v2/builds/build-hash-1");
    expect(printed).toContain("passed\tiPhone 16 Pro Max\tios-session\thttps://automate.browserstack.com/dashboard/v2/sessions/ios-session");
    expect(printed).toContain("failed\tSamsung Galaxy S23 Ultra\tandroid-session");
    log.mockRestore();
  });

  it("says plainly when the provider has no build with that name, never the old 404", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch({ "/builds.json?limit=100": [] });
    const code = await main(["sessions", "skipwait-devices-0"], { env: completeEnv, fetchImpl });
    expect(code).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain("no build named skipwait-devices-0");
    log.mockRestore();
  });
});

// DEVICE-PLAN: the account's own plan name is "automate mobile", which the free-plan rule already accepts with no
// minute balance. A plan that reports minutes is decided by the balance, whatever it is called, and a billing marker
// still refuses - so the name can never outrank a reading.
describe("the money verdict on the account's own plan", () => {
  const base = { parallel_sessions_max_allowed: 2, automate_plan: "Automate Mobile" };

  it("accepts the account's plan, which reports no minute balance", () => {
    const verdict = planVerdict(base, 5);
    expect(verdict.ok).toBe(true);
    expect(verdict.reason).toContain("no billing path");
  });

  it("lets a finite balance win over the plan name", () => {
    const verdict = planVerdict({ ...base, automate_minutes_left: 12 }, 5);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain("12 minutes left");
  });

  it("refuses a plan it cannot read, and any plan carrying a billing marker", () => {
    expect(planVerdict({ ...base, automate_plan: "Automate Pro" }, 5).ok).toBe(false);
    expect(planVerdict({ ...base, billing_cycle: "monthly" }, 5).ok).toBe(false);
  });
});

// DEVICE-CDP-VERSIONS: the provider's Playwright CDP endpoint refuses older iOS outright (iPhone SE 2022 on iOS 15,
// "Invalid Command", matrix run 53185686466), so a small iPhone comes from a version the transport serves.
describe("resolving a device the transport can start", () => {
  const pool = [
    { id: 1, device: "iPhone SE 2022", os: "ios", version: "15", realMobile: true },
    { id: 2, device: "iPhone SE 3rd", os: "ios", version: "17", realMobile: true },
    { id: 3, device: "iPhone 16 Pro Max", os: "ios", version: "18", realMobile: true },
    { id: 4, device: "iPad 9th", os: "ipados", version: "18", realMobile: true },
    { id: 5, device: "Samsung Galaxy S23", os: "android", version: "13.0", realMobile: true },
    { id: 6, device: "Samsung Galaxy S23 Ultra", os: "android", version: "13.0", realMobile: true },
  ];

  it("picks the newest-supported small iPhone rather than the oldest one offered", () => {
    const { resolved, missing } = resolveDevices(pool);
    const small = resolved.find(entry => entry.id === "ios-small");
    expect(small?.device).toBe("iPhone SE 3rd");
    expect(missing).toEqual([]);
  });

  it("still resolves the class when only an old device exists, so the matrix can record it as unavailable", () => {
    const { resolved } = resolveDevices([pool[0]]);
    expect(resolved.find(entry => entry.id === "ios-small")?.device).toBe("iPhone SE 2022");
  });

  // DEVICE-MATRIX-ios-small-fallback: the account's real list offers a modern large iPhone next to an old small
  // iPhone, so the modern-iOS filter must be applied per class, not to the whole webkit pool (issue #8067).
  const accountPool = [
    { id: 1, device: "iPhone SE 2022", os: "ios", version: "15", realMobile: true },
    { id: 2, device: "iPhone 16 Pro Max", os: "ios", version: "27", realMobile: true },
    { id: 3, device: "iPad 9th", os: "ipados", version: "18", realMobile: true },
    { id: 4, device: "Samsung Galaxy S23", os: "android", version: "13.0", realMobile: true },
    { id: 5, device: "Samsung Galaxy S23 Ultra", os: "android", version: "13.0", realMobile: true },
  ];

  it("resolves the old small iPhone in a pool that also offers a modern large iPhone, keeping every class", () => {
    const { resolved, missing } = resolveDevices(accountPool);
    expect(resolved.find(entry => entry.id === "ios-small")?.device).toBe("iPhone SE 2022");
    expect(resolved.find(entry => entry.id === "ios-large")?.device).toBe("iPhone 16 Pro Max");
    expect(resolved.find(entry => entry.id === "tablet")?.device).toBe("iPad 9th");
    expect(missing).toEqual([]);
  });

  it("prefers a startable modern base iPhone for the small class when the account offers one", () => {
    const withBase = [...accountPool, { id: 6, device: "iPhone 15", os: "ios", version: "18", realMobile: true }];
    const { resolved, missing } = resolveDevices(withBase);
    expect(resolved.find(entry => entry.id === "ios-small")?.device).toBe("iPhone 15");
    expect(resolved.find(entry => entry.id === "ios-large")?.device).toBe("iPhone 16 Pro Max");
    expect(missing).toEqual([]);
  });

  it("keeps a class in missing when the account offers no device for it at all", () => {
    const noTablet = accountPool.filter(entry => entry.id !== 3);
    expect(resolveDevices(noTablet).missing).toEqual(["tablet"]);
    const onlyLargeIphone = accountPool.filter(entry => entry.id !== 1);
    expect(resolveDevices(onlyLargeIphone).missing).toEqual(["ios-small"]);
  });
});
