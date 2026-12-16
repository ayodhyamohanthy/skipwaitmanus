import { Buffer } from "node:buffer";
import { z } from "zod";

const origin = "https://skipwait.me";
const elementKey = "element-6066-11e4-a52e-4f735466cecf";
const id = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,255}$/);
const elements = z.array(z.object({ [elementKey]: id }));
const envelope = z.object({ value: z.json() });
const masks = ["setValues", "getValues", "setCookies", "getCookies"];
const credentials = {
  browserstack: ["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY"],
  lambdatest: ["LT_USERNAME", "LT_ACCESS_KEY"],
};
class DeviceError extends Error {}
function requireProof(ok, message = "Device evidence unavailable") {
  if (!ok) throw new DeviceError(message);
}

export function missingSecrets(provider = "browserstack", env = {}) {
  requireProof(z.enum(["browserstack", "lambdatest"]).safeParse(provider).success, "Invalid device provider");
  const names = [...credentials[provider], "REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD"];
  return names.filter((key, i) => {
    const value = env?.[key];
    return typeof value !== "string" || !value.trim() || value.length > 256 || /[\p{Cc}\uE000-\uF8FF]/u.test(value) ||
      (i < 2 && /\s/.test(value)) || (i === 0 && value.includes(":"));
  });
}

function profile(provider, platform) {
  const bs = provider === "browserstack", apple = platform === "ios";
  const platformName = apple ? "iOS" : "Android", browserName = apple ? "Safari" : "Chrome";
  const [deviceName, version, model] = apple
    ? bs ? ["iPhone 16", "18", /^iPhone17,3$/i] : ["iPhone 15", "18", /^iPhone15,4$/i]
    : bs ? ["Samsung Galaxy S23 Ultra", "13.0", /^SM-S918\w*$/i] : ["Galaxy S24", "14", /^SM-S921\w*$/i];
  const common = { deviceName, video: false, appiumLogs: false };
  const options = bs ? {
    ...common, realMobile: "true", osVersion: version, consoleLogs: "disable", deviceLogs: false,
    networkLogs: false, debug: false, maskCommands: masks.join(","), maskBasicAuth: true,
  } : {
    ...common, isRealMobile: true, platformVersion: version, console: false, devicelog: false,
    network: false, visual: false, lambdaMaskCommands: masks,
  };
  return { apple, platformName, browserName, deviceName, version, model,
    hub: bs ? "https://hub-cloud.browserstack.com/wd/hub" : "https://mobile-hub.lambdatest.com/wd/hub",
    alwaysMatch: { platformName, browserName, [bs ? "bstack:options" : "lt:options"]: options } };
}

// A mobile UA alone is easy to emulate. Require the provider's real-device verdict first.
async function verifyPhone(caps, expected, device) {
  const actual = z.looseObject({ platformName: z.string(), browserName: z.string() }).safeParse(caps);
  requireProof(actual.success);
  let real = false, named = false;
  const normalize = name => name.toLowerCase().replace(/^samsung /, "");
  for (const source of [caps, caps["appium:options"], caps["bstack:options"], caps["lt:options"]]) {
    if (source === undefined) continue;
    requireProof(z.looseObject({}).safeParse(source).success);
    for (const [key, value] of Object.entries(source)) {
      const field = key.split(":").at(-1).toLowerCase();
      if (/^(realmobile|isrealmobile|realdevice|isrealdevice)$/.test(field)) {
        requireProof(value === true || value === "true");
        real = true;
      }
      if (/^(is)?(emulator|simulator|virtualdevice)$/.test(field)) requireProof(value === false || value === "false");
      if (/^(device(type|udid)?|udid|avd)$/.test(field)) requireProof(!/emulator|simulator|virtual|sdk_gphone/i.test(value));
      if (/^(video|debug|visual|appiumlogs|devicelogs?|network(logs)?|console(logs)?)$/.test(field)) {
        requireProof([false, "false", "disable", "disabled", "off"].includes(value), "Device recording is not disabled");
      }
      if (field === "maskbasicauth") requireProof(value === true || value === "true");
      if (field === "maskcommands" || field === "lambdamaskcommands") {
        const commands = typeof value === "string" ? value.split(/,\s*/) : value;
        requireProof(Array.isArray(commands) && masks.every(mask => commands.includes(mask)), "Device masking unavailable");
      }
      if (field === "platformname") requireProof(value.toLowerCase() === expected.platformName.toLowerCase());
      if (field === "browsername") requireProof(value.toLowerCase() === expected.browserName.toLowerCase());
      if (field === "platformversion" || field === "osversion") requireProof(String(value).split(".")[0] === expected.version.split(".")[0]);
      if (field === "devicename" || field === "devicemodel" || field === "model") {
        requireProof(typeof value === "string" && (normalize(value) === normalize(expected.deviceName) || expected.model.test(value)));
        named = true;
      }
    }
  }
  requireProof(real);
  if (named) return;
  await device.go("/reviewer-sign-in");
  const proof = await device.execute(`return { ua: navigator.userAgent, width: innerWidth,
    mobile: navigator.userAgentData?.mobile ?? navigator.maxTouchPoints > 0 }`);
  const mobile = z.object({ ua: z.string(), width: z.number().min(280).max(600), mobile: z.literal(true) });
  requireProof(mobile.safeParse(proof).success && !/simulator|emulator/i.test(proof.ua) && (expected.apple
    ? /iPhone.*Version\/.*Mobile\/.*Safari\//.test(proof.ua) && !/CriOS|FxiOS|EdgiOS/.test(proof.ua)
    : /Android.*Chrome\/.*Mobile/.test(proof.ua) && !/EdgA|SamsungBrowser/.test(proof.ua)));
}

function canonical(url) {
  requireProof(typeof url === "string" && url.startsWith(`${origin}/`), "Unsafe device page");
  const path = url.slice(origin.length).split(/[?#]/, 1)[0];
  requireProof(/^\/[\w./~-]*$/.test(path) && !path.includes("//") && !/\/\.{1,2}(\/|$)/.test(path) &&
    !/(?:^|[./_-])(admin|billing|checkout)(?:[./_-]|$)/i.test(path) && !/[\p{Cc}\\]/u.test(url), "Unsafe device path");
}

const chooser = `@package='android' or contains(@package,'intentresolver') or @package='com.samsung.android.app.sharelive'`;
const shareAndroid = `//*[(${chooser}) and (contains(@resource-id,'chooser') or @text='Share via' or @text='Share with')]`;
const passkeyAndroid = `//*[(@package='com.google.android.gms' or contains(@package,'credentialmanager') or @package='com.android.systemui') and (contains(@text,'passkey') or contains(@text,'Passkey'))]`;
const shareIOS = `//*[not(ancestor::XCUIElementTypeWebView) and (@name='ActivityListView' or @name='ShareSheet' or starts-with(@name,'com.apple.UIKit.activity.'))]`;
const passkeyIOS = `//XCUIElementTypeStaticText[not(ancestor::XCUIElementTypeWebView) and (contains(@label,'passkey') or contains(@label,'Passkey'))]`;

async function native(kind, apple, command, visible) {
  requireProof(["share", "passkey", "receive"].includes(kind) && !(apple && kind === "receive"), "Unsupported native check");
  const previous = await command("/context");
  requireProof(typeof previous === "string" && /^(WEBVIEW([_.:-].+)?|CHROMIUM)$/.test(previous), "Web context unavailable");
  const switchTo = async name => {
    await command("/context", { name });
    requireProof(await command("/context") === name, "Device context switch failed");
  };
  try {
    await switchTo("NATIVE_APP");
    const passkey = kind === "passkey";
    await visible(apple ? (passkey ? passkeyIOS : shareIOS) : (passkey ? passkeyAndroid : shareAndroid), "xpath");
    if (!apple && kind !== "receive") return void await command("/back", {});
    const target = apple ? `//XCUIElementTypeButton[not(ancestor::XCUIElementTypeWebView) and @name='Cancel']`
      : `//*[(${chooser}) and @text='SkipWait']`;
    await command(`/element/${await visible(target, "xpath")}/click`, {});
  } finally {
    await switchTo(previous);
  }
}

function webDevice(command, apple) {
  const checkPage = async () => canonical(await command("/url"));
  async function visible(value, using = "css selector") {
    requireProof(typeof value === "string" && value.trim(), "Invalid device selector");
    const deadline = Date.now() + 12_000;
    for (let attempt = 0; attempt < 30 && Date.now() < deadline; attempt++) {
      if (using === "css selector") await checkPage();
      const matches = elements.safeParse(await command("/elements", { using, value }));
      requireProof(matches.success, "Invalid element response");
      for (const match of matches.data) {
        const key = match[elementKey];
        if (await command(`/element/${key}/displayed`) === true) return key;
        if (Date.now() >= deadline) break;
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new DeviceError("Visible device control unavailable");
  }
  async function act(selector, action, body) {
    const key = await visible(selector);
    await checkPage();
    await command(`/element/${key}/${action}`, body);
  }
  const execute = mode => async (script, ...args) => {
    requireProof(typeof script === "string", "Invalid device script");
    await checkPage();
    return command(`/execute/${mode}`, { script, args });
  };
  return {
    async go(path) {
      requireProof(typeof path === "string" && path.startsWith("/"), "Relative device path required");
      const url = origin + path;
      canonical(url);
      await command("/url", { url });
      await checkPage();
    },
    execute: execute("sync"), asyncScript: execute("async"),
    async wait(selector) { await visible(selector); },
    click: selector => act(selector, "click", {}),
    async fill(selector, value) {
      requireProof(typeof value === "string", "Text required");
      await act(selector, "value", { text: value });
    },
    native: kind => native(kind, apple, command, visible),
  };
}

export async function withDevice({ provider = "browserstack", platform, env, fetchImpl = fetch }, work) {
  const missing = missingSecrets(provider, env);
  requireProof(!missing.length, `Missing or invalid secrets: ${missing.join(", ")}`);
  requireProof(platform === "android" || platform === "ios", "Invalid device platform");
  const expected = profile(provider, platform);
  const [username, key] = credentials[provider].map(name => env[name]);
  const authorization = `Basic ${Buffer.from(`${username}:${key}`).toString("base64")}`;
  const passwords = [env.REVIEWER_SEEKER_PASSWORD, env.REVIEWER_REFERRER_PASSWORD];
  let session;
  async function request(method, path, body) {
    try {
      const encoded = JSON.stringify(body);
      if (session && encoded) {
        // A reviewer password belongs only in the masked element send-keys command.
        const sensitive = path.endsWith("/value") ? [username, key] : [username, key, ...passwords];
        requireProof(!sensitive.some(value => encoded.includes(JSON.stringify(value).slice(1, -1)) ||
          encoded.includes(encodeURIComponent(value))));
      }
      const response = await fetchImpl(expected.hub + path, {
        method, redirect: "error", signal: AbortSignal.timeout(path === "/session" ? 90_000 : 30_000),
        headers: { Authorization: authorization, "Content-Type": "application/json" }, body: encoded,
      });
      const raw = await response.json();
      // Capture the handle before validating any other part of a partial creation response.
      if (path === "/session") session = id.safeParse(raw?.value?.sessionId ?? raw?.sessionId).data;
      const parsed = envelope.safeParse(raw);
      // A successful script can itself return a page object with an `error` field.
      const script = path.endsWith("/execute/sync") || path.endsWith("/execute/async");
      requireProof(response.ok && parsed.success && !raw.error && (script || !parsed.data.value?.error));
      return parsed.data.value;
    } catch {
      throw new DeviceError(method === "DELETE" ? "Device cleanup failed" : "Device command failed");
    }
  }
  try {
    const created = await request("POST", "/session", { capabilities: { alwaysMatch: expected.alwaysMatch } });
    requireProof(session && created.sessionId === session, "Device session unavailable");
    const command = (path, body) => request(body === undefined ? "GET" : "POST", `/session/${session}${path}`, body);
    const device = webDevice(command, expected.apple);
    await verifyPhone(created.capabilities, expected, device);
    return await work(device);
  } catch (error) {
    throw error instanceof DeviceError ? error : new DeviceError("Device journey failed");
  } finally {
    if (session) await request("DELETE", `/session/${session}`);
  }
}
