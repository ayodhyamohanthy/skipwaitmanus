import { chromium, request } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import mysql from "mysql2/promise";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const origin = "http://127.0.0.1:3122";
const db = { host: "127.0.0.1", port: 3306, user: "root", password: "e2e", database: "skipwait_adminskip" };
const pool = mysql.createPool({ ...db, connectionLimit: 3 });
const seed = JSON.parse(readFileSync("e2e/.auth/seed.json", "utf8"));
const adminCookie = seed.accounts["qa.admin@example.com"];
const seekerCookie = seed.accounts["qa.seeker@example.com"];
const outDir = "design/goal-ui/captures/admin-skippy/release-20261219";
mkdirSync(outDir, { recursive: true });

async function call(path, { method = "POST", body, cookie } = {}) {
  const res = await fetch(`${origin}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie: `app_session_id=${cookie}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
function expect(ok, label, extra = "") {
  if (!ok) throw new Error(`PROOF FAIL: ${label}${extra ? ` (${extra})` : ""}`);
}

// A second artificial local admin to prove the daily cap without touching the main capture account.
const admin2Email = `qa.admin2.${Date.now()}@example.com`;
const api2 = await request.newContext({ baseURL: origin });
const login2 = await api2.post("/api/dev-auth/login", { data: { name: "QA Admin Two", email: admin2Email } });
expect(login2.ok(), "second local admin dev login", String(login2.status()));
const state2 = await api2.storageState();
const admin2Cookie = state2.cookies.find(c => c.name === "app_session_id")?.value;
expect(admin2Cookie, "second admin cookie");
await pool.execute("UPDATE users SET role = 'admin' WHERE email = ?", [admin2Email]);

const guards = {
  signedOutAsk: (await call("/api/admin/skippie/ask", { body: { question: "hi" } })).status,
  seekerAsk: (await call("/api/admin/skippie/ask", { body: { question: "hi" }, cookie: seekerCookie })).status,
  seekerCard: (await call("/api/admin/skippie/cards/not-a-card/decision", { body: { decision: "approve" }, cookie: seekerCookie })).status,
};
expect(guards.signedOutAsk === 401, "signed-out ask 401", String(guards.signedOutAsk));
expect(guards.seekerAsk === 403, "non-admin ask 403", String(guards.seekerAsk));
expect(guards.seekerCard === 403, "non-admin card decision 403", String(guards.seekerCard));

const browser = await chromium.launch();
const widths = [];
async function runWidth(width, height, label, decision) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "app_session_id", value: adminCookie, domain: "127.0.0.1", path: "/" }]);
  const page = await context.newPage();
  await page.goto(`${origin}/admin/skippie`);
  await page.getByRole("heading", { name: "Ask Skippy about the platform." }).waitFor({ timeout: 20_000 });
  const input = page.getByLabel("Ask Skippy");
  const capture = async name => {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.screenshot({ path: join(outDir, name), fullPage: true, animations: "disabled" });
  };

  await input.fill("why did the money check fail?");
  const askP = page.waitForResponse(r => r.url().endsWith("/api/admin/skippie/ask") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Ask" }).click();
  const askRes = await askP;
  const askJson = await askRes.json();
  expect(askRes.status() === 200, `${label} ask 200`, String(askRes.status()));
  expect(Array.isArray(askJson.toolsUsed) && askJson.toolsUsed.includes("money_check"), `${label} used money_check`, JSON.stringify(askJson.toolsUsed));
  await page.getByText("Looked at: money_check").waitFor({ timeout: 20_000 });
  await capture(`admin-skippy-chat-${label}.png`);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  await input.fill("pr description for Admin Skippy release");
  const cardP = page.waitForResponse(r => r.url().endsWith("/api/admin/skippie/ask") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Ask" }).click();
  const cardRes = await cardP;
  const cardJson = await cardRes.json();
  expect(cardRes.status() === 200 && Array.isArray(cardJson.cards) && cardJson.cards.length === 1, `${label} card proposed`);
  const card = cardJson.cards[0];
  expect(card.action === "draft_pr_description", `${label} low-risk draft card`, String(card.action));
  await page.getByRole("region", { name: "Approval card" }).waitFor({ timeout: 10_000 });
  await capture(`admin-skippy-card-${label}.png`);
  await page.getByRole("button", { name: decision === "approve" ? "Approve" : "Deny" }).click();
  const expected = decision === "approve" ? "Draft ready. It was not posted anywhere." : "Denied. Nothing was done.";
  await page.getByText(expected).waitFor({ timeout: 10_000 });
  await capture(`admin-skippy-card-${decision}-${label}.png`);

  const again = await call(`/api/admin/skippie/cards/${card.id}/decision`, { body: { decision }, cookie: adminCookie });
  expect(again.status === 409 && again.json?.state === (decision === "approve" ? "approved" : "denied"), `${label} card one-use 409`, JSON.stringify(again));
  const wrongAdmin = await call(`/api/admin/skippie/cards/${card.id}/decision`, { body: { decision: "approve" }, cookie: admin2Cookie });
  expect(wrongAdmin.status === 404, `${label} wrong admin refused`, String(wrongAdmin.status));

  await context.close();
  widths.push({
    width, height, answerMode: askJson.mode, toolsUsed: askJson.toolsUsed, cardAction: card.action,
    decision, secondDecisionStatus: again.status, wrongAdminStatus: wrongAdmin.status,
    axeViolations: axe.violations.map(v => `${v.id}: ${v.nodes.length}`), overflow,
    files: [`admin-skippy-chat-${label}.png`, `admin-skippy-card-${label}.png`, `admin-skippy-card-${decision}-${label}.png`],
  });
}

await runWidth(1280, 900, "1280", "approve");
await runWidth(390, 844, "390", "deny");
await browser.close();

const toolProbes = [];
for (const [question, expected] of [
  ["which job is overdue", "job_runs"],
  ["parked payments", "parked_payments"],
  ["sentry errors", "sentry_issues"],
  ["what version is deployed", "deploy_health"],
]) {
  const res = await call("/api/admin/skippie/ask", { body: { question }, cookie: adminCookie });
  expect(res.status === 200 && res.json?.toolsUsed?.includes(expected), `tool probe ${expected}`, JSON.stringify(res));
  toolProbes.push({ question, status: res.status, toolsUsed: res.json.toolsUsed, mode: res.json.mode });
}

// Daily cap on the isolated sandbox admin: 40 accepted (deploy_health only), 41st is 429.
let capOk = 0;
for (let i = 0; i < 40; i++) {
  const res = await call("/api/admin/skippie/ask", { body: { question: "what version is deployed" }, cookie: admin2Cookie });
  expect(res.status === 200, `cap request ${i + 1} 200`, String(res.status));
  expect(res.json?.toolsUsed?.includes("deploy_health"), `cap request ${i + 1} deploy_health`);
  capOk++;
}
const overCap = await call("/api/admin/skippie/ask", { body: { question: "what version is deployed" }, cookie: admin2Cookie });
expect(overCap.status === 429, "41st request 429", String(overCap.status));

const [auditRows] = await pool.query(
  "SELECT action, outcome, COUNT(*) AS count FROM operationalActivityLogs WHERE action LIKE 'admin.skippie%' GROUP BY action, outcome ORDER BY action, outcome",
);
const audit = auditRows.map(r => ({ action: r.action, outcome: r.outcome, count: Number(r.count) }));
const has = (action, outcome) => audit.some(r => r.action === action && r.outcome === outcome && r.count > 0);
for (const [action, outcome] of [
  ["admin.skippie_ask", "success"], ["admin.skippie_denied", "denied"], ["admin.skippie_card_denied_access", "denied"],
  ["admin.skippie_card_proposed", "success"], ["admin.skippie_card_approved", "success"], ["admin.skippie_card_denied", "success"],
  ["admin.skippie_card_approved", "denied"],
]) expect(has(action, outcome), `audit row ${action}:${outcome}`);

const summary = {
  ranAt: new Date().toISOString(), origin, database: db.database, switch: "SKIPPIE_ADMIN_ENABLED=true",
  guards, toolProbes, widths, dailyCap: { accepted: capOk, overCapStatus: overCap.status }, audit,
  checks: {
    liveReadToolsAnswer: widths.every(w => w.toolsUsed.includes("money_check")),
    lowRiskCardOnly: widths.every(w => w.cardAction === "draft_pr_description"),
    oneUseCards: widths.every(w => w.secondDecisionStatus === 409),
    wrongAdminRefused: widths.every(w => w.wrongAdminStatus === 404),
    axeClean: widths.every(w => w.axeViolations.length === 0),
    noHorizontalOverflow: widths.every(w => w.overflow <= 0),
  },
};
writeFileSync(join(outDir, "proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
await pool.end();
