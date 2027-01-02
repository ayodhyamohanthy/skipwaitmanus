#!/usr/bin/env node
// QA-device-cloud: everything the real-device leg needs to know before it spends a minute of the plan.
//
//   node scripts/browserstack-devices.mjs plan --sessions 2
//       Refuse the run unless the account has a free parallel slot and enough minutes for that many sessions.
//   node scripts/browserstack-devices.mjs resolve --tier quick|full [--out e2e/devices/devices.json]
//       Pick the devices for this tier from the live device list, print the wave plan, and write the list the
//       Playwright config reads. Refuses when the plan cannot take the sessions or a device class is missing.
//   node scripts/browserstack-devices.mjs sessions <build-name>
//       Print this build's sessions and their dashboard links.
//
// Nothing here prints a credential, an account id, an email or a balance: only the numbers the decision needs
// (D-482 (1), D-065). Missing or rejected credentials fail closed with a plain message (D-428).
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://api.browserstack.com/automate";
/** A device session's journey takes about six minutes; ten leaves room for a slow queue. */
export const MINUTES_PER_SESSION = 10;

/**
 * The device classes every full run covers: a small and a large phone on each platform, and a tablet. Each class
 * lists the devices it prefers, in order; the resolver takes the first one the account actually offers.
 */
export const DEVICE_CLASSES = Object.freeze([
  Object.freeze({
    id: "ios-small", platform: "ios", engine: "webkit", browser: "safari", os: "ios",
    prefer: ["iPhone SE 2022", "iPhone SE 3rd", "iPhone 13 mini", "iPhone 12 mini", "iPhone SE 2020"],
    match: /iPhone (SE|1[23] mini)/i,
  }),
  Object.freeze({
    id: "ios-large", platform: "ios", engine: "webkit", browser: "safari", os: "ios",
    prefer: ["iPhone 16 Pro Max", "iPhone 15 Pro Max", "iPhone 16 Plus", "iPhone 14 Pro Max"],
    match: /iPhone .*(Pro Max|Plus)/i,
  }),
  Object.freeze({
    id: "android-small", platform: "android", engine: "chromium", browser: "chrome", os: "android",
    prefer: ["Samsung Galaxy S23", "Google Pixel 7", "Google Pixel 6", "Samsung Galaxy S22"],
    match: /^(?!.*(Ultra|Plus|Pro|Note|Fold|Flip)).*(Galaxy S|Pixel \d)/i,
  }),
  Object.freeze({
    id: "android-large", platform: "android", engine: "chromium", browser: "chrome", os: "android",
    prefer: ["Samsung Galaxy S23 Ultra", "Samsung Galaxy S24 Ultra", "Google Pixel 7 Pro", "Samsung Galaxy S22 Ultra"],
    match: /(Ultra|Pro|Plus)/i,
  }),
  Object.freeze({
    id: "tablet", platform: "ipados", engine: "webkit", browser: "safari", os: "ios",
    prefer: ["iPad 9th", "iPad 10th", "iPad Air 5", "iPad Pro 11 2022", "iPad 8th"],
    match: /iPad/i,
  }),
]);

/** The two devices a deploy checks: the shapes most people hold, one per platform. */
export const QUICK_CLASSES = Object.freeze(["ios-large", "android-large"]);

const integer = value => (Number.isFinite(Number(value)) ? Number(value) : null);

/** Sessions run one at a time, so the plan needs one slot and this many minutes. */
export function runSizing(sessionCount) {
  const sessions = Math.max(1, Number(sessionCount) || 1);
  return { sessions, minutes: sessions * MINUTES_PER_SESSION };
}

/**
 * The money verdict as a pure function: `ok` is false with a plain reason whenever the run must not start. Unknown
 * minute budgets pass only for a plan whose own name says it has no billing path.
 */
export function planVerdict(plan, sessionCount = 1) {
  const { sessions, minutes: needed } = runSizing(sessionCount);
  const parallel = integer(plan?.parallel_sessions_max_allowed ?? plan?.team_parallel_sessions_max_allowed);
  if (parallel === null || parallel < 1) return { ok: false, parallel, minutes: null, sessions, reason: "the plan reports no parallel session slot" };
  const minutes = integer(plan?.automate_minutes_left ?? plan?.minutes_left ?? plan?.plan?.automate_minutes_left);
  if (minutes !== null) {
    return minutes >= needed
      ? { ok: true, parallel, minutes, sessions, reason: `${minutes} minutes left, ${needed} needed for ${sessions} session(s) in ${Math.ceil(sessions / parallel)} wave(s)` }
      : { ok: false, parallel, minutes, sessions, reason: `only ${minutes} minutes left; ${sessions} session(s) need ${needed}` };
  }
  const name = String(plan?.automate_plan ?? plan?.plan_name ?? "").trim().toLowerCase();
  // "Automate Mobile" is the student plan this account runs on (D-482): real mobile devices, no billing path. Any
  // marker of a paid state (an overage, a top-up, a billing profile) refuses the run instead.
  const paid = Object.keys(plan ?? {}).some(key => /overage|topup|top_up|billing|invoice|autopay|auto_pay/i.test(key));
  const free = !paid && /free|student|open ?source|trial|automate mobile/.test(name);
  return free
    ? { ok: true, parallel, minutes: null, sessions, reason: `plan "${name || "unnamed"}" reports no minute balance and has no billing path` }
    : { ok: false, parallel, minutes: null, sessions, reason: `the plan reports neither a minute balance nor a free/student name ("${name || "unnamed"}")` };
}

/** The device names the account offers, from the provider's own list. */
export function availableDevices(payload) {
  const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.devices) ? payload.devices : null;
  if (!rows) throw new Error("the provider's device list could not be read");
  const seen = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const name = String(row.device ?? row.device_name ?? row.name ?? "").trim();
    const os = String(row.os ?? row.platform ?? row.os_name ?? "").trim().toLowerCase();
    const real = row.realMobile === true || row.real_mobile === true || row.realMobile === "true";
    if (!name || !real) continue;
    if (!/^(ios|android|ipados)/.test(os)) continue;
    const version = String(row.os_version ?? row.osVersion ?? row.version ?? "").trim();
    const key = `${name}|${os}`;
    if (!seen.has(key) || (version && version > (seen.get(key).version ?? ""))) seen.set(key, { device: name, os, version });
  }
  return [...seen.values()];
}

/** One device per class: the preferred name when the account lists it, else the closest match by class pattern. */
/**
 * The oldest iOS the provider's Playwright CDP endpoint will start. iOS 15 on an iPhone SE 2022 was refused outright
 * ("Could not start Mobile Browser ... Invalid Command", matrix run 53185686466, 3 seconds, no page read), while iOS 18
 * and 27 devices started normally, so a small iPhone is picked from the versions the transport actually serves. The
 * preference is applied per class, never to the whole webkit pool: a class whose offered devices are all older than
 * this still resolves to its device (the matrix records it as unavailable), instead of every class going missing. When
 * no modern small iPhone matches, a modern base iPhone (not the large Pro Max/Plus class) is used for ios-small if the
 * account offers one.
 */
export const MIN_CDP_IOS_MAJOR = 16;

const iosMajor = entry => {
  const version = String(entry.version ?? entry.osVersion ?? "").trim();
  const major = Number.parseInt(version.split(".")[0], 10);
  return Number.isFinite(major) ? major : null;
};

/** The preferred device of one class inside a pool of that platform's devices: an exact prefer name, else the pattern. */
function pickForClass(pool, group) {
  const named = group.prefer.map(preference => pool.find(entry => entry.device.toLowerCase() === preference.toLowerCase())).find(Boolean);
  return named ?? pool.find(entry => group.match.test(entry.device));
}

/** A startable modern iPhone small enough for the small class: a base model (iPhone 15/14/16), never Pro Max or Plus. */
function pickModernBaseIphone(pool) {
  return pool.find(entry => /^iPhone\b/i.test(entry.device) && !/Pro Max|Plus/i.test(entry.device));
}

export function resolveDevices(devices, classes = DEVICE_CLASSES) {
  const resolved = [];
  const missing = [];
  for (const group of classes) {
    const all = devices.filter(entry => entry.os.startsWith(group.platform) || (group.platform === "ipados" && entry.os.startsWith("ios") && /iPad/i.test(entry.device)));
    const modern = group.engine === "webkit" ? all.filter(entry => (iosMajor(entry) ?? MIN_CDP_IOS_MAJOR) >= MIN_CDP_IOS_MAJOR) : all;
    // The modern preference is per class: a modern member of the class wins, else a modern base iPhone for the small
    // class, else the class's older device so the matrix records it as unavailable instead of losing the whole run.
    const pattern = pickForClass(modern, group)
      ?? (group.id === "ios-small" ? pickModernBaseIphone(modern) : undefined)
      ?? pickForClass(all, group);
    if (!pattern) { missing.push(group.id); continue; }
    resolved.push({
      id: group.id,
      engine: group.engine,
      browser: group.browser,
      os: group.os,
      osVersion: pattern.version || undefined,
      device: pattern.device,
    });
  }
  return { resolved, missing };
}


/** browserstack.yml for the provider's Node SDK, which is the only Playwright route that runs Android Chrome. */
export function androidYaml(devices, { buildName = "skipwait-devices" } = {}) {
  const platforms = devices
    .filter(device => device.engine === "chromium")
    .map(device => [
      "  - browserName: chrome",
      device.osVersion ? `    osVersion: "${device.osVersion}"` : null,
      `    deviceName: ${device.device}`,
    ].filter(Boolean).join("\n"));
  if (!platforms.length) return null;
  return [
    "projectName: skipwait-live-devices",
    `buildName: ${buildName}`,
    "debug: false",
    // The SDK accepts disable | errors | warnings | info | verbose - "disabled" made every session die at connect with
    // "browserstack.console must be 'disable', 'errors', 'warnings', 'info' or 'verbose'" (run 51246342049).
    "consoleLogs: disable",
    "networkLogs: false",
    "video: false",
    // The journeys are against the public production URL, so nothing needs a local tunnel, and Test Observability is
    // off: this lane reports through the run log and the provider's own sessions, not a second dashboard.
    "local: false",
    "testObservability: false",
    "platforms:",
    ...platforms,
    "",
  ].join("\n");
}

/**
 * The secrets this lane cannot run without, by name only (D-482 / FINAL-open-all §4.1: missing or malformed stops
 * the run before provider contact). The suspended-account journey is required only while NO_SHOW_EXPECTED is `on`
 * (D-1165), so its password is required only then.
 */
export function missingDeviceSecrets(env = {}) {
  const required = ["BROWSERSTACK_USERNAME", "BROWSERSTACK_ACCESS_KEY", "REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD"];
  if ((env?.NO_SHOW_EXPECTED ?? "").trim() === "on") required.push("REVIEWER_SUSPENDED_PASSWORD");
  return required.filter((name, index) => {
    const value = env?.[name];
    if (typeof value !== "string" || !value.trim() || value.length > 256 || /[\p{Cc}\uE000-\uF8FF]/u.test(value)) return true;
    // The BrowserStack pair is a username and key, never whitespace-bearing; a demo password may hold a space.
    return index < 2 && /\s/.test(value);
  });
}

function authorization(env) {
  const username = (env.BROWSERSTACK_USERNAME ?? "").trim();
  const accessKey = (env.BROWSERSTACK_ACCESS_KEY ?? "").trim();
  const missing = [!username ? "BROWSERSTACK_USERNAME" : null, !accessKey ? "BROWSERSTACK_ACCESS_KEY" : null].filter(Boolean);
  if (missing.length) throw new Error(`missing repository secret(s) ${missing.join(", ")}`);
  return `Basic ${Buffer.from(`${username}:${accessKey}`).toString("base64")}`;
}

async function readJson(url, env, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Authorization: authorization(env), Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 401 || response.status === 403) throw new Error(`the provider rejected the stored credentials (HTTP ${response.status})`);
  if (!response.ok) throw new Error(`the provider answered HTTP ${response.status}`);
  return response.json();
}

const readPlan = (env, fetchImpl) => readJson(`${API}/plan.json`, env, fetchImpl);
const readDevices = (env, fetchImpl) => readJson(`${API}/devices.json?realMobile=true`, env, fetchImpl).catch(() => readJson(`${API}/devices.json`, env, fetchImpl));

/**
 * A build's sessions from Automate's REST API: the provider has no `/sessions.json?build=` filter (it answered HTTP
 * 404 on every run), so the builds list is read, matched by exact build name, and each matching build's sessions are
 * read by its hashed id. Sessions of a build renamed or re-created are still found as long as the name matches.
 */
export async function sessionsForBuild(buildName, { env = process.env, fetchImpl = fetch } = {}) {
  const name = (buildName ?? "").trim();
  if (!name) throw new Error("sessions needs the build name");
  const builds = await readJson(`${API}/builds.json?limit=100`, env, fetchImpl);
  const matching = (Array.isArray(builds) ? builds : [])
    .map(entry => entry?.automation_build)
    .filter(build => build && build.name === name && build.hashed_id);
  const sessions = [];
  for (const build of matching) {
    const list = await readJson(`${API}/builds/${encodeURIComponent(build.hashed_id)}/sessions.json?limit=100`, env, fetchImpl);
    for (const entry of Array.isArray(list) ? list : []) {
      if (entry?.automation_session) sessions.push(entry.automation_session);
    }
  }
  return { builds: matching, sessions };
}

function refuse(message) {
  console.log(`::error::Real-device run refused: ${message}. Nothing was dispatched and nothing can be charged.`);
  return 1;
}

export async function main(argv, { env = process.env, fetchImpl = fetch } = {}) {
  const [command, ...rest] = argv;
  const flag = name => {
    const index = rest.indexOf(name);
    return index === -1 ? undefined : rest[index + 1];
  };
  if (command === "sessions") {
    const buildName = rest[0];
    if (!buildName) throw new Error("sessions needs the build name");
    const { builds, sessions } = await sessionsForBuild(buildName, { env, fetchImpl });
    if (!builds.length) {
      console.log(`no build named ${buildName} in the provider's recent builds`);
      return 0;
    }
    for (const build of builds) {
      console.log(`build ${build.name}: https://automate.browserstack.com/dashboard/v2/builds/${build.hashed_id}`);
    }
    const rows = sessions.map(session => [
      session.status ?? "unknown", session.device ?? "", session.hashed_id ?? "", session.public_url ?? "", session.name ?? "",
    ].join("\t"));
    console.log(rows.length ? rows.join("\n") : `no session found for build ${buildName}`);
    return 0;
  }
  if (command === "plan") {
    const sessions = Number(flag("--sessions") ?? 1);
    const plan = await readPlan(env, fetchImpl);
    console.log(`plan fields: ${Object.keys(plan ?? {}).sort().join(",")}`);
    const verdict = planVerdict(plan, sessions);
    console.log(`device plan: ${verdict.ok ? "ok" : "REFUSED"} - ${verdict.reason}`);
    return verdict.ok ? 0 : refuse(verdict.reason);
  }
  if (command === "resolve") {
    const tier = flag("--tier") === "full" ? "full" : "quick";
    const classes = tier === "full" ? DEVICE_CLASSES : DEVICE_CLASSES.filter(group => QUICK_CLASSES.includes(group.id));
    const plan = await readPlan(env, fetchImpl);
    console.log(`plan fields: ${Object.keys(plan ?? {}).sort().join(",")}`);
    const { resolved, missing } = resolveDevices(availableDevices(await readDevices(env, fetchImpl)), classes);
    if (missing.length) return refuse(`the account offers no device for ${missing.join(", ")}`);
    const verdict = planVerdict(plan, resolved.length);
    console.log(`device plan: ${verdict.ok ? "ok" : "REFUSED"} - ${verdict.reason}`);
    if (!verdict.ok) return refuse(verdict.reason);
    for (const device of resolved) console.log(`  ${device.id}: ${device.device}${device.osVersion ? ` (OS ${device.osVersion})` : ""} - ${device.browser}`);
    // BrowserStack's Playwright CDP endpoint serves WebKit devices; Android Chrome needs the Node SDK. The two lists
    // are written separately so neither path has to guess.
    const webkit = resolved.filter(device => device.engine === "webkit");
    const chromium = resolved.filter(device => device.engine === "chromium");
    const out = flag("--out");
    if (out) {
      await mkdir(path.dirname(out), { recursive: true });
      await writeFile(out, `${JSON.stringify({ tier, devices: webkit }, null, 2)}\n`);
      console.log(`webkit device list written to ${out} (${webkit.length})`);
    }
    const ymlPath = flag("--android-yml");
    if (ymlPath) {
      const yml = androidYaml(chromium, { buildName: (env.DEVICE_BUILD_NAME ?? "").trim() || "skipwait-devices" });
      if (yml) {
        await writeFile(ymlPath, yml);
        console.log(`android sdk config written to ${ymlPath} (${chromium.length})`);
      } else {
        console.log("no android device in this tier; the SDK path is skipped");
      }
    }
    return 0;
  }
  throw new Error(`unknown command "${command ?? ""}": use plan, resolve or sessions`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.log(`::error::Real-device run refused: ${(error && error.message) || error}. Nothing was dispatched and nothing can be charged.`);
    process.exitCode = 1;
  }
}
