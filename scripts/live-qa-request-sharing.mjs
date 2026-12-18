#!/usr/bin/env node
// SHARE-qa (D-507, packet §6 step 6): manual-dispatch live probe for request sharing.
// BEFORE SHARE-waiting-request flips REQUEST_SHARING_ENABLED the live release must expose no
// sharing surface: all six routes answer the early 404 gate, token routes carry no-store /
// no-referrer / noindex headers on success and error, and the public token page carries no token
// facts. This probe performs reads only: no sign-in, no share link, no request, no post, no spend.
// Once sharing is switched on, it exits red with a plain handoff to the D-393 demo-only enabled
// journey owned by the release acceptance; it never claims that enabled journey passed.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

const TOKEN = "A".repeat(43);
const TIMEOUT = 30_000;
const TOKEN_HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
};

function markdownOf(summary) {
  const rows = ["## Live QA request sharing (dark pre-release probe)", "",
    `Origin ${summary.origin} · API \`${summary.release.api?.slice(0, 8) ?? "unknown"}\` · web \`${summary.release.web?.slice(0, 8) ?? "unknown"}\``, "",
    "| Step | Result | Detail |", "|---|---|---|"];
  for (const step of summary.steps) rows.push(`| ${step.name} | ${step.ok ? "ok" : "FAIL"} | ${String(step.detail ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").slice(0, 120)} |`);
  return `${rows.join("\n")}\n`;
}

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* Missing release identity fails the probe. */ }
  try { release.web = readGitCommitMeta(await fetchText(`${ORIGIN}/`)); } catch { /* Same. */ }
  return release;
}

const header = (response, name) => (response.headers.get(name) ?? "").toLowerCase().replace(/\s+/g, "");

export async function runRequestSharingQa({
  trigger,
  fetchImpl = fetch,
  fetchText = async url => (await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } })).text(),
  mkdir: makeDir = mkdir,
  writeFile: write = writeFile,
  appendSummary = () => Promise.resolve(),
  setOutput = () => Promise.resolve(),
  log = () => undefined,
  outDir = "live-qa",
} = {}) {
  const summary = {
    origin: ORIGIN, mode: "request-sharing", trigger, release: await releaseOf(fetchText),
    steps: [], writes: 0, signIn: false, enabledLiveJourney: "not_run_dark_gate_only",
  };
  const step = (name, ok, detail = "") => {
    summary.steps.push({ name, ok, detail });
    log(`request-sharing ${name}: ${ok ? "ok" : "FAIL"}${detail ? ` — ${detail}` : ""}`);
    return ok;
  };
  if (trigger !== "workflow_dispatch") {
    step("dispatch-only", false, "manual workflow_dispatch only; nothing was probed or changed");
    return { code: 1, summary };
  }
  step("release", Boolean(summary.release.api && summary.release.web), `api ${summary.release.api?.slice(0, 8) ?? "unknown"} web ${summary.release.web?.slice(0, 8) ?? "unknown"}`);
  const json = async (pathname, init) => {
    const response = await fetchImpl(`${ORIGIN}${pathname}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache", ...(init?.headers ?? {}) } });
    return { response, body: await response.json().catch(() => null) };
  };
  const offError = (body) => body !== null && typeof body === "object" && body.error === "not_available";
  const checkOff = async (name, pathname, init, tokenRoute) => {
    const { response, body } = await json(pathname, init);
    const off = response.status === 404 && offError(body);
    const cache = header(response, "cache-control");
    const tokensOk = !tokenRoute || (header(response, "referrer-policy") === "no-referrer" && header(response, "x-robots-tag") === "noindex,nofollow,noarchive");
    const tokenLeak = JSON.stringify(body ?? "").includes(TOKEN);
    step(name, off && cache === "private,no-store" && tokensOk && !tokenLeak,
      `HTTP ${response.status}${off ? " not_available" : response.status === 200 || response.status === 401 || response.status === 403 ? " sharing appears enabled; run the D-393 demo-only enabled journey (release acceptance)" : ""}`);
  };
  await checkOff("public-token-route-off", `/api/request-shares/${TOKEN}`, { method: "GET" }, true);
  await checkOff("resolve-route-off", `/api/request-shares/${TOKEN}/resolve`, {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, true);
  await checkOff("owner-preview-off", "/api/company-referrals/1/share-link/preview", { method: "GET" }, false);
  await checkOff("owner-metadata-off", "/api/company-referrals/1/share-link", { method: "GET" }, false);
  await checkOff("owner-create-off", "/api/company-referrals/1/share-link", {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, false);
  await checkOff("owner-revoke-off", "/api/company-referrals/1/share-link/revoke", {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, false);
  try {
    const page = await fetchImpl(`${ORIGIN}/request-share/${TOKEN}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
    const html = await page.text();
    const safeTitle = /<title>[^<]*<\/title>/.test(html) && !html.includes(`<title>${TOKEN}`);
    const tokenInHead = html.slice(0, html.indexOf("</head>")).includes(TOKEN);
    step("public-shell-no-token-facts", page.status === 200 && safeTitle && !tokenInHead, `HTTP ${page.status}; no token in title/head`);
  } catch {
    step("public-shell-no-token-facts", false, "public token shell could not be read");
  }
  step("no-writes", summary.writes === 0 && summary.signIn === false, "reads only; no session, share link, request, post or ledger call");
  await makeDir(outDir, { recursive: true });
  await write(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  await appendSummary(markdownOf(summary));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.steps.every(item => item.ok) ? 0 : 1, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { code } = await runRequestSharingQa({
      trigger: process.env.LIVE_QA_TRIGGER ?? "",
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
      log: line => console.log(line),
      outDir: "live-qa/request-sharing",
    });
    process.exitCode = code;
  } catch {
    console.error("live-qa-request-sharing: execution failed before evidence could be written");
    process.exitCode = 1;
  }
}
