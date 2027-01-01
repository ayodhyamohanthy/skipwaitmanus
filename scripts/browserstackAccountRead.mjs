// BROWSERSTACK-ACCOUNT-READ (owner question, 1 Jan 2027): "are we spending a metered allowance?"
//
// Reads the account's own API and prints what it says. Read-only by construction: plan and build metadata only, no
// session is created, nothing is dispatched to a device, and no endpoint here can buy, extend or top up anything.
// Missing credentials fail before any request (D-428), naming the key and never the value.
//
// What it prints, in the account's own units: the plan and its parallel slots per product, the builds this lane has
// created with their durations (BrowserStack reports a build's duration in seconds, which is the metered unit), the
// per-day burn over the window the API returns, and a per-prefix split so "the device lane" and "everything else" are
// separable. App Automate is read even though there is no native app in a store: a non-zero App Automate figure would
// be a finding, so it is measured rather than assumed.
const API = "https://api.browserstack.com";

const credentials = (env = process.env) => {
  const username = (env.BROWSERSTACK_USERNAME ?? "").trim();
  const accessKey = (env.BROWSERSTACK_ACCESS_KEY ?? "").trim();
  const missing = [!username ? "BROWSERSTACK_USERNAME" : null, !accessKey ? "BROWSERSTACK_ACCESS_KEY" : null].filter(Boolean);
  if (missing.length) throw new Error(`account read: missing repository secret(s) ${missing.join(", ")}`);
  return { username, accessKey };
};

const authHeader = ({ username, accessKey }) => `Basic ${Buffer.from(`${username}:${accessKey}`).toString("base64")}`;

async function get(pathname, credentialsValue) {
  const response = await fetch(`${API}${pathname}`, {
    headers: { Authorization: authHeader(credentialsValue), Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 400);
  }
  return { path: pathname, status: response.status, body };
}

const minutes = seconds => Math.round((Number(seconds) || 0) / 60);

/** Builds are the metered record: each carries a duration in seconds. The API returns them newest first. */
export function summariseBuilds(builds, { prefixes = ["skipwait-devices-", "skipwait-matrix-"] } = {}) {
  const rows = (Array.isArray(builds) ? builds : [])
    .map(entry => entry?.automation_build ?? entry?.app_automation_build ?? entry)
    .filter(Boolean)
    .map(build => ({
      name: String(build.name ?? ""),
      status: String(build.status ?? ""),
      seconds: Number(build.duration ?? 0) || 0,
      sessions: Number(build.sessions_count ?? build.session_count ?? 0) || 0,
      createdAt: build.created_at ?? build.createdAt ?? null,
    }));
  const totalSeconds = rows.reduce((sum, row) => sum + row.seconds, 0);
  const byPrefix = prefixes.map(prefix => {
    const matching = rows.filter(row => row.name.startsWith(prefix));
    return {
      prefix,
      builds: matching.length,
      minutes: minutes(matching.reduce((sum, row) => sum + row.seconds, 0)),
    };
  });
  const byDay = new Map();
  for (const row of rows) {
    if (!row.createdAt) continue;
    const day = String(row.createdAt).slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + row.seconds);
  }
  return {
    builds: rows.length,
    minutes: minutes(totalSeconds),
    byPrefix,
    byDay: [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, seconds]) => ({ day, minutes: minutes(seconds) })),
    newest: rows.slice(0, 5),
  };
}

async function main() {
  const credentialsValue = credentials();
  const [automatePlan, appPlan, automateBuilds, appBuilds, livePlan] = await Promise.all([
    get("/automate/plan.json", credentialsValue),
    get("/app-automate/plan.json", credentialsValue),
    get("/automate/builds.json?limit=100", credentialsValue),
    get("/app-automate/builds.json?limit=10", credentialsValue),
    get("/live/plan.json", credentialsValue),
  ]);
  const report = {
    readAt: new Date().toISOString(),
    automatePlan: automatePlan.status === 200 ? automatePlan.body : { status: automatePlan.status, body: automatePlan.body },
    appAutomatePlan: appPlan.status === 200 ? appPlan.body : { status: appPlan.status, body: appPlan.body },
    livePlan: livePlan.status === 200 ? livePlan.body : { status: livePlan.status, body: livePlan.body },
    automateUsage: automateBuilds.status === 200 ? summariseBuilds(automateBuilds.body) : { status: automateBuilds.status },
    appAutomateUsage: appBuilds.status === 200 ? summariseBuilds(appBuilds.body) : { status: appBuilds.status },
  };
  console.log(JSON.stringify(report, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(`::error::account read: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
