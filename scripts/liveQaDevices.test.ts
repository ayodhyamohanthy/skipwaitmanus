import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { missingSecrets, withDevice } from "./liveQaDevices.mjs";

const env = {
  BROWSERSTACK_USERNAME: "fixture-bs", BROWSERSTACK_ACCESS_KEY: "fixture-bs-key",
  LT_USERNAME: "fixture-lt", LT_ACCESS_KEY: "fixture-lt-key",
  REVIEWER_SEEKER_PASSWORD: "fixture-seeker", REVIEWER_REFERRER_PASSWORD: "fixture-referrer",
};
const android = { platformName: "Android", browserName: "chrome", deviceName: "Samsung Galaxy S23 Ultra", realMobile: "true" };
const ios = { platformName: "iOS", browserName: "Safari", "appium:deviceName": "iPhone 16", isRealMobile: true };
const element = (id: string) => ({ "element-6066-11e4-a52e-4f735466cecf": id });
const reply = (value: object | string | boolean | number | null, status = 200) => Response.json({ value }, { status });
const denied = () => reply({ error: "unsupported operation", message: env.REVIEWER_SEEKER_PASSWORD }, 500);

type Body = { name?: string; url?: string; using?: string; value?: string; script?: string; text?: string };
type Intercept = (command: string, body: Body) => Response | undefined;
function hub(capabilities: object | null = android, intercept?: Intercept) {
  const calls: { command: string; body: Body; url: string; init: RequestInit }[] = [];
  let context = "WEBVIEW_42", current = "https://skipwait.me/reviewer-sign-in";
  const fetchImpl = async (url: string, init: RequestInit) => {
    const command = `${init.method} ${new URL(url).pathname.replace(/^\/wd\/hub(\/session\/fixture-id(?=\/))?/, "")}`;
    const body: Body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ command, body, url, init });
    const override = intercept?.(command, body);
    if (override) return override;
    if (command === "POST /session") return reply({ sessionId: "fixture-id", capabilities });
    if (command === "DELETE /session/fixture-id") return reply(null);
    if (command === "GET /url") return reply(current);
    if (command === "POST /url" && body.url) { current = body.url; return reply(null); }
    if (command === "GET /context") return reply(context);
    if (command === "POST /context" && body.name) { context = body.name; return reply(null); }
    if (command === "POST /elements") return reply([element("visible")]);
    if (command === "GET /element/visible/displayed") return reply(true);
    if (command === "POST /execute/sync") return reply({ answer: 42 });
    if (command === "POST /execute/async") return reply(false);
    if (["POST /element/visible/click", "POST /element/visible/value", "POST /back"].includes(command)) return reply(null);
    throw new Error("Unexpected command");
  };
  const commands = () => calls.map(call => call.command);
  const bodies = (name: string) => calls.filter(call => call.command === name).map(call => call.body);
  return { calls, commands, bodies, options: { env, fetchImpl, platform: capabilities === ios ? "ios" : "android" } };
}
const close = "DELETE /session/fixture-id";
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Offline tests only"); })); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("manual device cloud selection", () => {
  it("lists only missing names for the selected provider and both sandbox roles", () => {
    const roles = ["REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD"];
    expect(missingSecrets(undefined, {})).toEqual(["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY", ...roles]);
    expect(missingSecrets("lambdatest", {})).toEqual(["LT_USERNAME", "LT_ACCESS_KEY", ...roles]);
    expect(missingSecrets("browserstack", { ...env, LT_USERNAME: "", LT_ACCESS_KEY: "" })).toEqual([]);
    expect(missingSecrets("lambdatest", { ...env, BROWSERSTACK_USERNAME: "", BROWSERSTACK_ACCESS_KEY: "" })).toEqual([]);
  });

  it("rejects malformed credentials and invalid choices before making a request", async () => {
    const h = hub();
    for (const provider of [null, "", "auto", "BrowserStack", "__proto__", ["browserstack"]]) {
      expect(() => missingSecrets(provider, env)).toThrow(/provider/i);
      await expect(withDevice({ ...h.options, provider }, vi.fn())).rejects.toThrow();
    }
    for (const [key, bad] of Object.entries({ BROWSERSTACK_USERNAME: "u:v", BROWSERSTACK_ACCESS_KEY: "key\n",
      REVIEWER_SEEKER_PASSWORD: "  ", REVIEWER_REFERRER_PASSWORD: 4, LT_USERNAME: "", LT_ACCESS_KEY: "wrong\0" })) {
      const provider = key.startsWith("LT_") ? "lambdatest" : "browserstack";
      const options = { ...h.options, provider, env: { ...env, [key]: bad } };
      expect(missingSecrets(provider, options.env)).toEqual([key]);
      await expect(withDevice(options, vi.fn())).rejects.toThrow(key);
    }
    await expect(withDevice({ ...h.options, platform: "desktop" }, vi.fn())).rejects.toThrow();
    expect(h.calls).toHaveLength(0);
  });

  it.each([
    [undefined, "android", "Samsung Galaxy S23 Ultra", "13.0"],
    ["browserstack", "ios", "iPhone 16", "18"],
    ["lambdatest", "android", "Galaxy S24", "14"],
    ["lambdatest", "ios", "iPhone 15", "18"],
  ] as const)("requests one real, masked %s %s session with header-only Basic auth", async (provider, platform, deviceName, version) => {
    const bs = provider !== "lambdatest", apple = platform === "ios";
    const h = hub({ platformName: platform, browserName: apple ? "safari" : "chrome", deviceName, isRealMobile: true });
    const pair = bs ? [env.BROWSERSTACK_USERNAME, env.BROWSERSTACK_ACCESS_KEY] : [env.LT_USERNAME, env.LT_ACCESS_KEY];
    const host = bs ? "hub-cloud.browserstack.com" : "mobile-hub.lambdatest.com";
    const result = await withDevice({ ...h.options, platform, provider }, async () => "finished");
    expect(result).toBe("finished");
    expect(h.commands()).toEqual(["POST /session", close]);
    for (const { init, url } of h.calls) {
      expect(url.startsWith(`https://${host}/wd/hub/session`)).toBe(true);
      expect(new Headers(init.headers).get("authorization")).toBe(`Basic ${Buffer.from(pair.join(":")).toString("base64")}`);
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(String(init.body)).not.toContain("fixture-");
    }
    const masks = ["setValues", "getValues", "setCookies", "getCookies"];
    const privacy = { video: false, appiumLogs: false, deviceName };
    const options = bs ? { ...privacy, osVersion: version, realMobile: "true", consoleLogs: "disable", deviceLogs: false,
      networkLogs: false, debug: false, maskBasicAuth: true, maskCommands: masks.join(",") }
      : { ...privacy, platformVersion: version, isRealMobile: true, console: false, devicelog: false,
        network: false, visual: false, lambdaMaskCommands: masks };
    expect(h.calls[0].body).toMatchObject({ capabilities: { alwaysMatch: {
      platformName: apple ? "iOS" : "Android", browserName: apple ? "Safari" : "Chrome",
      [bs ? "bstack:options" : "lt:options"]: options,
    } } });
  });
});

describe("device proof and teardown", () => {
  it("rejects missing, contradictory, simulated and wrong-device capabilities before work, closing every acquired session", async () => {
    const work = vi.fn();
    for (const capabilities of [null, {}, { platformName: "android", browserName: "chrome" },
      { ...android, browserName: "firefox" }, { ...android, platformName: "linux" },
      { ...android, realMobile: "false" }, { ...android, "appium:isSimulator": true }, { ...android, deviceName: "Android Emulator" },
      { ...android, "lt:options": { isRealMobile: false } }, { ...android, deviceName: "Galaxy S24" },
      { ...android, "appium:deviceType": "simulator" }, { ...android, "appium:deviceUDID": "emulator-5554" },
      { ...android, "bstack:options": { video: true } }, { ...android, devicelog: "true" }, { ...android, maskCommands: "getValues" },
      { ...android, "appium:platformVersion": "14.0" }, { ...android, "appium:deviceModel": "SM-S921B" }]) {
      const h = hub(capabilities);
      await expect(withDevice(h.options, work)).rejects.toThrow();
      expect(h.commands()).toEqual(["POST /session", close]);
    }
    expect(work).not.toHaveBeenCalled();
  });

  it("checks the canonical page and mobile UA and width when a cloud omits real-device details", async () => {
    const ua = "Mozilla/5.0 (Linux; Android 13) Chrome/129.0.0.0 Mobile Safari/537.36";
    for (const proof of [{ ua, width: 390, mobile: true }, { ua, width: 1280, mobile: true },
      { ua: "desktop", width: 390, mobile: true }, { ua, width: 390, mobile: false }]) {
      const h = hub({ platformName: "Android", browserName: "chrome", realMobile: true }, cmd => cmd === "POST /execute/sync" ? reply(proof) : undefined);
      const ok = proof.width === 390 && proof.mobile && proof.ua === ua;
      const result = withDevice(h.options, async () => true);
      if (ok) await expect(result).resolves.toBe(true);
      else await expect(result).rejects.toThrow();
      expect(h.commands().at(-1)).toBe(close);
      expect(h.commands()[h.commands().indexOf("POST /execute/sync") - 1]).toBe("GET /url");
    }
  });

  it("never exposes error bodies, parse failures or transport details, even during creation and deletion", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const fault of ["create", "json", "fetch", "command", "delete", "work"]) {
      const h = hub(android, cmd => {
        if (cmd === "POST /session" && fault === "create") return reply({ sessionId: "fixture-id", error: "fixture-error" }, 500);
        if (cmd === "GET /url" && fault === "json") return new Response("fixture-malformed");
        if (cmd === "GET /url" && fault === "fetch") throw new Error(env.BROWSERSTACK_ACCESS_KEY);
        if ((fault === "command" && cmd === "POST /execute/async") || (fault === "delete" && cmd === close)) return denied();
      });
      const run = withDevice(h.options, async device => {
        await device.asyncScript("return 1");
        if (fault === "work") throw new Error(env.REVIEWER_SEEKER_PASSWORD);
      });
      await expect(run).rejects.toThrow(/^(?!.*fixture-).+$/);
      expect(h.commands().filter(c => c === close)).toHaveLength(1);
    }
    expect(log).not.toHaveBeenCalled();
  });
});

describe("web commands", () => {
  it("navigates locally, polls visible CSS matches, types only by element send-keys and forwards both W3C script results", async () => {
    let count = 0;
    const h = hub(android, cmd => {
      if (cmd === "POST /elements") return reply(count++ ? [element("hidden"), element("visible")] : []);
      if (cmd === "GET /element/hidden/displayed") return reply(false);
    });
    const result = await withDevice(h.options, async device => {
      await device.go("/sign-in?intent=referrer");
      await device.wait("form");
      await device.fill("#password", env.REVIEWER_SEEKER_PASSWORD);
      await device.click("button[type=submit]");
      return [await device.execute("return arguments[0]", 1, "test"), await device.asyncScript("arguments[1](false)", 2)];
    });
    expect(result).toEqual([{ answer: 42 }, false]);
    expect(h.bodies("POST /url")).toEqual([{ url: "https://skipwait.me/sign-in?intent=referrer" }]);
    expect(h.bodies("POST /elements")).toEqual(["form", "form", "#password", "button[type=submit]"].map(value => ({ using: "css selector", value })));
    expect(h.bodies("POST /element/visible/click")).toHaveLength(1);
    expect(h.calls.filter(c => JSON.stringify(c.body).includes(env.REVIEWER_SEEKER_PASSWORD)).map(c => c.command)).toEqual(["POST /element/visible/value"]);
    expect(h.bodies("POST /element/visible/value")[0].text).toBe(env.REVIEWER_SEEKER_PASSWORD);
    expect(h.bodies("POST /execute/sync")).toEqual([{ script: "return arguments[0]", args: [1, "test"] }]);
    expect(h.bodies("POST /execute/async")).toEqual([{ script: "arguments[1](false)", args: [2] }]);
  });

  it("blocks absolute, normalized and restricted destinations and checks final navigation", async () => {
    const h = hub();
    await withDevice(h.options, async device => {
      for (const path of ["https://skipwait.me/", "//other.test", "/\\other.test", "/x/../admin", "/%61dmin", "/billing",
        "/admin-review", "/api/admin/log", "/employer/billing", "/CHECKOUT", "/api/chargebee/gift-checkout"]) {
        await expect(device.go(path)).rejects.toThrow();
      }
    });
    expect(h.bodies("POST /url")).toHaveLength(0);
    const redirected = hub(android, cmd => cmd === "GET /url" ? reply("https://skipwait.me.evil.test/") : undefined);
    await expect(withDevice(redirected.options, device => device.go("/"))).rejects.toThrow();
  });

  it("keeps secrets out of URLs, selectors and script commands, even nested in arguments", async () => {
    const h = hub();
    const blocked = await withDevice(h.options, async device => {
      const commands = [() => device.go(`/ask?q=${env.REVIEWER_SEEKER_PASSWORD}`),
        () => device.click(`[title='${env.REVIEWER_REFERRER_PASSWORD}']`),
        () => device.execute(`return '${env.BROWSERSTACK_ACCESS_KEY}'`),
        () => device.asyncScript("return 1", [{ input: env.REVIEWER_SEEKER_PASSWORD }]),
        () => device.fill("#password", env.BROWSERSTACK_ACCESS_KEY)];
      for (const attempt of commands) if (!await attempt().then(() => false, () => true)) return false;
      return true;
    });
    expect(blocked).toBe(true);
    expect(h.calls.some(c => JSON.stringify(c.body).includes("fixture-"))).toBe(false);
  });

  it("returns a page result with an error field while rejecting malformed and unsuccessful driver replies", async () => {
    const h = hub(android, cmd => cmd === "POST /execute/sync" ? reply({ error: "empty" }) : undefined);
    await expect(withDevice(h.options, device => device.execute("return {error:'empty'}"))).resolves.toEqual({ error: "empty" });
    for (const response of [Response.json({}), denied()]) {
      const failed = hub(android, cmd => cmd === "POST /execute/sync" ? response : undefined);
      await expect(withDevice(failed.options, device => device.execute("return true"))).rejects.toThrow();
      expect(failed.commands().at(-1)).toBe(close);
    }
  });

  it("rechecks origin immediately before typing or executing scripts and never repeats an ambiguous click", async () => {
    let moved = false;
    const h = hub(android, cmd => {
      if (cmd === "GET /element/visible/displayed") moved = true;
      if (moved && cmd === "GET /url") return reply("https://skipwait.me@other.test/");
    });
    await withDevice(h.options, async device => {
      await expect(device.fill("input", env.REVIEWER_REFERRER_PASSWORD)).rejects.toThrow();
      await expect(device.execute("return 1")).rejects.toThrow();
      await expect(device.asyncScript("return 1")).rejects.toThrow();
    });
    expect(h.commands().some(c => /\/value|execute/.test(c))).toBe(false);
    const failed = hub(android, cmd => cmd.endsWith("/click") ? denied() : undefined);
    await expect(withDevice(failed.options, device => device.click("button"))).rejects.toThrow();
    expect(failed.bodies("POST /element/visible/click")).toHaveLength(1);
  });
});

describe("native evidence after the UI action", () => {
  it.each([[android, "share"], [android, "passkey"], [ios, "share"], [ios, "passkey"], [android, "receive"]] as const)(
    "checks specific OS controls and restores the exact web context for $1", async (caps, kind) => {
      const h = hub(caps);
      await withDevice(h.options, device => device.native(kind));
      const lookups = h.bodies("POST /elements");
      expect(lookups.every(body => body.using === "xpath")).toBe(true);
      expect(lookups[0].value).toMatch(kind === "passkey" ? /passkey/i : /share|chooser|activitylist/i);
      if (kind === "receive") expect(lookups[1].value).toMatch(/@text\s*=\s*['"]SkipWait['"]/);
      if (caps === ios) expect(lookups[1].value).toMatch(/Cancel/);
      const back = caps === android && kind !== "receive";
      expect(h.bodies("POST /back")).toHaveLength(back ? 1 : 0);
      expect(h.bodies("POST /element/visible/click")).toHaveLength(back ? 0 : 1);
      expect(h.bodies("POST /context")).toEqual([{ name: "NATIVE_APP" }, { name: "WEBVIEW_42" }]);
      expect(h.commands().some(c => /source|screenshot|execute/.test(c))).toBe(false);
    });

  it("fails closed on unsupported contexts, missing controls, invalid kinds and failed restoration", async () => {
    vi.useFakeTimers();
    for (const mode of ["unsupported", "unchanged", "missing", "target", "restore", "iosReceive", "invalid"]) {
      const h = hub(mode === "iosReceive" ? ios : android, (cmd, body) => {
        if (cmd === "POST /context" && mode === "unsupported") return denied();
        if (cmd === "POST /context" && mode === "unchanged") return reply(null);
        if (cmd === "POST /context" && mode === "restore" && body.name === "WEBVIEW_42") return denied();
        if (cmd === "POST /elements" && (mode === "missing" || body.value?.includes("SkipWait"))) return reply([]);
      });
      const kind = mode === "invalid" ? "approve" : ["iosReceive", "target"].includes(mode) ? "receive" : "passkey";
      const rejected = expect(withDevice(h.options, device => device.native(kind))).rejects.toThrow();
      await vi.runAllTimersAsync();
      await rejected;
      expect(h.commands().at(-1)).toBe(close);
      expect(h.bodies("POST /element/visible/click")).toHaveLength(0);
      if (mode !== "restore") expect(h.bodies("POST /back")).toHaveLength(0);
      if (h.bodies("POST /context").length) expect(h.bodies("POST /context").at(-1)).toEqual({ name: "WEBVIEW_42" });
    }
  });
});

describe("the device journey's /explore search field (issue #5446)", () => {
  const source = readFileSync(path.join(__dirname, "..", "e2e/devices/journeys.ts"), "utf8");

  it("matches the production typeahead combobox by role and accessible name, not the placeholder that never matched", () => {
    expect(source).toContain('getByRole("combobox", { name: /job title, company or job link/i })');
    expect(source).not.toContain("getByPlaceholder(/job title, a company/i)");
  });

  it("keeps the non-typeahead search field as fallbacks and uses the shared locator in company-search", () => {
    expect(source).toContain('getByRole("searchbox", { name: /job title, company or job link/i })');
    expect(source).toContain('input[type="search"]');
    expect(source).toContain("const searchField = searchFieldLocator(page);");
  });
});
