import assert from "node:assert/strict";
import { sha256 } from "./journey-preview.mjs";

export const AUTH_WARNING = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
export const HTTP_500 = "Failed to load resource: the server responded with a status of 500 (Internal Server Error)";
// main.tsx logs every React Query error; only the deliberately planned initial 500 may produce this line.
export const PLANNED_QUERY_ERROR_LOG = "[API Query Error] Error: We could not load your saved alerts";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function bounded(promise, name) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out waiting for ${name}`)), 8000); })]); }
  finally { clearTimeout(timer); }
}

// Same signed-in/auth.me/dev-auth and REST fixture shapes as scripts/kit-screens/capture.mjs.
// Only auth.me is admitted: another tRPC procedure must be explicitly reviewed.
export async function installNetwork(context, origin, fixture, buildFiles) {
  const identity = { openId: "fixture", loginMethod: "fixture", role: "user", createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z", ...fixture.signedIn };
  const report = { requests: [], requestCounts: {}, staticReadsVerified: 0, otherApiCounts: {}, violations: [], pageErrors: [], consoleErrors: [], allowedConsole: [], requestFailures: [] };
  const plans = [];
  const active = new Set();
  const records = new WeakMap();
  let rows = [];
  let offline = false;
  const json = (route, status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const reject = async (route, code) => { report.violations.push(code); await route.abort("blockedbyclient"); };

  context.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== origin || !/^\/api\/seeker-alerts(?:\/|$)/.test(url.pathname)) return;
    const raw = request.postData();
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { report.violations.push("non-json-alert-body"); }
    const record = { method: request.method(), path: url.pathname, body, offline, status: null };
    report.requests.push(record);
    const key = `${record.method} ${record.path}`;
    report.requestCounts[key] = (report.requestCounts[key] || 0) + 1;
    records.set(request, record);
    if (offline) report.violations.push("alert-request-while-offline");
  });
  context.on("requestfailed", request => {
    const url = new URL(request.url());
    report.requestFailures.push({ method: request.method(), path: url.origin === origin ? url.pathname : "<external>", code: request.failure()?.errorText || "unavailable" });
  });
  context.on("page", page => {
    page.on("pageerror", error => report.pageErrors.push(error.name));
    page.on("console", message => {
      if (message.type() !== "error") return;
      if (message.text() === AUTH_WARNING) report.allowedConsole.push({ code: "sdk-free-local-auth" });
      else if (message.text() === HTTP_500) {
        let pathname = "";
        try { const url = new URL(message.location().url); if (url.origin === origin) pathname = url.pathname; } catch {}
        const planned = report.requests.some(record => record.path === pathname && record.status === 500);
        (planned ? report.allowedConsole : report.consoleErrors).push({ code: "deliberate-http-500", path: pathname });
      } else if (message.text().startsWith(PLANNED_QUERY_ERROR_LOG) && report.requests.some(record => record.path === "/api/seeker-alerts" && record.status === 500)) {
        // The app's global query-error logger (main.tsx) reports the same planned 500 the browser logs above.
        report.allowedConsole.push({ code: "planned-query-load-error", path: "/api/seeker-alerts" });
      } else report.consoleErrors.push({ code: "unexpected-console-error", text: message.text().replace(/https?:\/\/\S+/g, "<url>").slice(0, 160) });
    });
  });
  await context.routeWebSocket("**/*", socket => { report.violations.push("unexpected-websocket"); socket.close(); });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return reject(route, "unexpected-outbound-request");
    const method = request.method();
    const key = `${method} ${url.pathname}`;
    if (!url.pathname.startsWith("/api/")) {
      const file = url.pathname === "/alerts" ? "/index.html" : url.pathname;
      if (method !== "GET" || !buildFiles.has(file)) return reject(route, "unexpected-local-resource");
      try {
        // Verify even an explicitly supplied local preview serves this exact
        // build. Never follow a redirect from it to an external provider.
        const response = await route.fetch({ maxRedirects: 0, timeout: 8000 });
        const body = await response.body();
        if (response.status() !== 200 || sha256(body) !== buildFiles.get(file)) return reject(route, "served-build-does-not-match-snapshot");
        report.staticReadsVerified += 1;
        return route.fulfill({ response, body });
      } catch { return reject(route, "local-static-read-failed"); }
    }
    if (/^\/api\/seeker-alerts(?:\/|$)/.test(url.pathname)) {
      const record = records.get(request);
      if (!record) return reject(route, "unrecorded-alert-request");
      const plan = plans[0];
      if ((!plan || plan.expected.method !== "GET") && method === "GET" && url.pathname === "/api/seeker-alerts" && !offline) {
        record.status = 200;
        return json(route, 200, { alerts: rows });
      }
      if (!plan) return reject(route, "unplanned-alert-write");
      try {
        assert.deepEqual({ method, path: url.pathname, body: record.body }, plan.expected);
        if (offline) throw new Error("offline write");
      } catch { return reject(route, `unexpected-alert-request:${plan.name}`); }
      plans.shift();
      active.add(plan);
      plan.arrived.resolve(record);
      const response = await plan.reply.promise;
      record.status = response.status;
      try {
        if (response.status < 400) plan.confirm?.();
        await json(route, response.status, response.body);
        plan.finished.resolve();
      } finally { active.delete(plan); }
      return;
    }
    report.otherApiCounts[key] = (report.otherApiCounts[key] || 0) + 1;
    if (method === "GET" && url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      if (names.some(name => name !== "auth.me")) return reject(route, "unexpected-trpc-procedure");
      const replies = names.map(() => ({ result: { data: { json: identity } } }));
      return json(route, 200, url.searchParams.get("batch") ? replies : replies[0]);
    }
    if (method === "GET" && url.pathname === "/api/dev-auth/session") return json(route, 200, { signedIn: true, account: identity });
    if (method === "GET" && url.pathname === "/api/auth/passkey/availability") return json(route, 200, { enabled: false });
    const hit = fixture.routes.find(item => item.method === method && item.path === url.pathname && item.path !== "/api/seeker-alerts");
    if (hit && method === "GET") return json(route, hit.status, hit.body);
    return reject(route, "unexpected-api-boundary");
  });
  return {
    report,
    setRows(value) { rows = structuredClone(value); },
    setOffline(value) { offline = value; },
    hold(name, method, path, body, response, confirm) {
      const plan = { name, expected: { method, path, body }, response, confirm, arrived: deferred(), reply: deferred(), finished: deferred() };
      plans.push(plan);
      return { received: () => bounded(plan.arrived.promise, name), release: async () => { plan.reply.resolve(response); await bounded(plan.finished.promise, `${name} response`); } };
    },
    count(method, pathname) { return report.requests.filter(record => (!method || record.method === method) && (!pathname || record.path === pathname)).length; },
    assertClean() {
      assert.equal(plans.length + active.size, 0, "Every planned reply must finish");
      for (const field of ["violations", "pageErrors", "consoleErrors", "requestFailures"]) assert.deepEqual(report[field], [], `Unexpected ${field}`);
    },
    cancel() { for (const plan of [...plans, ...active]) plan.reply.resolve({ status: 500, body: { error: "Journey cancelled" } }); },
  };
}
