// One-off composed proof for VOUCH-evidence release (D-572): real server (dist/index.js),
// real MySQL, real built client, simulated external boundaries only (ZeptoMail HTTP response
// and the OpenAI-compatible AI provider). Not committed; captures and PROOF.md are.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import mysql from "mysql2/promise";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { zipSync, strToU8 } from "fflate";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const DB_URL = process.env.PROOF_DB_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait_vouchproof";
const PROOF_DB_NAME = new URL(DB_URL).pathname.slice(1);
const JWT_SECRET = "e2e-only-session-secret-not-used-anywhere-else";
const CAPTURE_DIR = join(ROOT, "design/goal-ui/captures/vouch-evidence");
const EMAIL_STUB = "/tmp/vouch-proof-email-stub.mjs";
const SEEDED_SESSION_EPOCH = "2000-01-01 00:00:00";
const WIDTHS = [{ label: "1280", width: 1280, height: 900 }, { label: "390", width: 390, height: 844 }, { label: "320", width: 320, height: 568 }];
const BOTH_ROLES_NOT_NOW = /Not now|Maybe later|Skip/;

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function makeDocx() {
  const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const paragraphs = [
    "Vera Vouch",
    "Skills: TypeScript, Node.js, SQL and React.",
    "Built a billing reconciliation service and shipped payment APIs for six years.",
    "Led checkout migrations and reduced failed payments by 18%.",
  ];
  const body = paragraphs.map(line => `<w:p><w:r><w:t xml:space="preserve">${line}</w:t></w:r></w:p>`).join("");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(ROOT_RELS),
    "word/document.xml": strToU8(document),
  }));
}

const AI_BRIEF = {
  matched: [
    { requirement: "Builds TypeScript web services", evidence: "Resume shows six years building TypeScript services and payment APIs." },
    { requirement: "Works with SQL data stores", evidence: "Resume lists SQL and a billing reconciliation service." },
  ],
  gaps: ["The job post does not show a requirement this resume fails to address."],
};

const EMAIL_STUB_SOURCE = `import { appendFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
const require = createRequire(import.meta.url);
const dns = require("node:dns");
const realResolveMx = dns.promises.resolveMx.bind(dns.promises);
dns.promises.resolveMx = async hostname => hostname.endsWith(".prooffixture") ? [{ exchange: "mx." + hostname, priority: 10 }] : realResolveMx(hostname);
syncBuiltinESMExports();
const realFetch = globalThis.fetch.bind(globalThis);
const out = process.env.VOUCH_EMAIL_CAPTURE_FILE;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.zeptomail.com/")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (out) appendFileSync(out, JSON.stringify({
      to: body?.to?.[0]?.email_address?.address ?? "",
      subject: body?.subject ?? "",
      text: body?.textbody ?? "",
      at: Date.now(),
    }) + "\\n");
    return new Response(JSON.stringify({ request_id: "local-e2e-stub" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return realFetch(input, init);
};
`;

function startAiServer() {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        try { requests.push(JSON.parse(raw)); } catch { requests.push({ parseError: true, raw }); }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(AI_BRIEF) } }] }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port, requests });
    });
  });
}

async function startServer(port, aiPort, emailFile) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("WORKOS_") || key.startsWith("VITE_WORKOS_") || key.startsWith("R2_") || key.startsWith("BUILT_IN_FORGE_")
      || key === "AI_PROVIDER_BASE_URL" || key === "AI_PROVIDER_API_KEY" || key === "AI_MODEL"
      || key === "ZEPTOMAIL_API_KEY" || key === "ZEPTOMAIL_FROM_EMAIL" || key === "RESEND_API_KEY"
      || key === "NODE_OPTIONS" || key === "VOUCH_EMAIL_CAPTURE_FILE") delete env[key];
  }
  Object.assign(env, {
    NODE_ENV: "test", PORT: String(port), DATABASE_URL: DB_URL, JWT_SECRET, VITE_APP_ID: "skipwait",
    BILLING_ENV: "test", TZ: "UTC",
    CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder", CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
    ZEPTOMAIL_API_KEY: "e2e-placeholder", ZEPTOMAIL_FROM_EMAIL: "noreply@skipwait.me",
    AI_PROVIDER_BASE_URL: `http://127.0.0.1:${aiPort}/v1`, AI_PROVIDER_API_KEY: "e2e-placeholder", AI_MODEL: "gpt-5.4-mini",
    NODE_OPTIONS: `--import=file://${EMAIL_STUB}`, VOUCH_EMAIL_CAPTURE_FILE: emailFile,
  });
  const child = spawn(process.execPath, ["dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", chunk => { log += String(chunk); });
  child.stderr?.on("data", chunk => { log += String(chunk); });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${origin}/api/dev-auth/session`);
      if (response.ok) { ready = true; break; }
    } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) {
    child.kill("SIGTERM");
    throw new Error(`VOUCH proof server did not start on ${origin}: ${log.slice(-2000)}`);
  }
  return { origin, child, output: () => log };
}

const overflowOf = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/**
 * One failure line per violation, then a block per node: target, html, axe's failure summary, the checks'
 * measured data and the related nodes. A selector alone cannot say whether a target was too small or
 * something was covering it, and that ambiguity cost a night. Keep this shape identical in all six copies.
 */
async function a11yViolations(page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const checks = (node) =>
    [...(node.any ?? []), ...(node.all ?? []), ...(node.none ?? [])];
  return result.violations.map(violation => [
    `${violation.id} (${violation.impact}): ${violation.nodes.map(node => node.target.join(" ")).join(" | ")}`,
    ...violation.nodes.map(node => {
      const own = checks(node);
      const related = [...new Set(own.flatMap(check => (check.relatedNodes ?? []).map(item => (item.target ?? []).join(" ")).filter(Boolean)))];
      const data = own.filter(check => check.data !== undefined).map(check => `${check.id}: ${JSON.stringify(check.data)}`);
      return [
        `  target: ${node.target.join(" ")}`,
        `  html: ${node.html}`,
        `  why: ${(node.failureSummary ?? "").replace(/\s+/g, " ").trim()}`,
        ...(data.length ? [`  data: ${data.join(" ; ")}`] : []),
        ...(related.length ? [`  related: ${related.join(" | ")}`] : []),
      ].join("\n");
    }),
  ].join("\n"));
}
async function capture(page, name) {
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`), fullPage: true, animations: "disabled" });
}

function isLocalDevNoise(text) {
  return /Content Security Policy directive/.test(text)
    || /VITE_WORKOS_CLIENT_ID is not set/.test(text)
    || /Session management is unavailable right now/.test(text)
    || /Failed to load resource: the server responded with a status of 503/.test(text)
    || /Failed to load resource: the server responded with a status of 404/.test(text);
}

function watch(context, state, label) {
  context.on("page", page => {
    page.on("pageerror", error => state.breakage.push(`${label} pageerror: ${error.message}`));
    page.on("console", message => {
      if (message.type() !== "error") return;
      if (isLocalDevNoise(message.text())) { state.ignoredNoise += 1; return; }
      state.consoleErrors.push(`${label} console: ${message.text()}`);
    });
    page.on("response", response => {
      if (response.status() === 404) state.notFound.push(`${label} 404 ${response.request().method()} ${response.url()}`);
      if (response.status() < 500) return;
      if (["/api/sessions", "/api/account/sessions"].includes(new URL(response.url()).pathname)) { state.ignoredNoise += 1; return; }
      state.breakage.push(`${label} ${response.status()} ${response.request().method()} ${response.url()}`);
    });
  });
}

async function record(page, state, name, widthLabel) {
  // Measure and capture from the top of the page so the sticky phone bottom bar is not over a
  // control the journey just scrolled into view (a scroll-position artefact, not a layout defect).
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  const overflow = await overflowOf(page);
  const a11y = await a11yViolations(page);
  const consoleErrors = [...state.consoleErrors];
  state.results.push({ state: name, width: widthLabel, overflow, a11y, consoleErrors });
  await capture(page, `${name}-${widthLabel}`);
  console.log(`capture ${name}-${widthLabel}: overflow=${overflow} a11y=${a11y.length} consoleErrors=${consoleErrors.length}`);
  assert(overflow === 0, `${name}-${widthLabel} horizontal overflow ${overflow}px`);
  assert(a11y.length === 0, `${name}-${widthLabel} axe WCAG 2.2 AA: ${a11y.join("; ")}`);
  assert(consoleErrors.length === 0, `${name}-${widthLabel} console errors: ${consoleErrors.join(" | ")}`);
}

async function dismissBothRolesIfShown(page) {
  const notNow = page.getByRole("button", { name: BOTH_ROLES_NOT_NOW });
  try {
    await notNow.first().waitFor({ state: "visible", timeout: 1500 });
    await notNow.first().click();
  } catch { /* not shown */ }
}

async function readEmails(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
}

async function insert(pool, sql, values) {
  const [result] = await pool.execute(sql, values);
  return result.insertId;
}

async function stepUp(cookie, email) {
  const result = spawnSync("pnpm", ["exec", "tsx", "e2e/openReferralsStepUp.ts"], {
    cwd: ROOT,
    input: JSON.stringify({ cookie, email }),
    encoding: "utf8",
    timeout: 90_000,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: DB_URL, JWT_SECRET, VITE_APP_ID: "skipwait" },
  });
  assert(result.status === 0, `referrer step-up failed: ${(result.stderr || result.stdout || "").slice(0, 600)}`);
  const last = JSON.parse((result.stdout || "").trim().split("\n").pop() || "{}");
  assert(last.deliveredTo === email, `step-up deliveredTo=${last.deliveredTo}`);
}

async function main() {
  writeFileSync(EMAIL_STUB, EMAIL_STUB_SOURCE);
  const emailFile = `/tmp/vouch-proof-emails-${process.pid}.jsonl`;
  if (existsSync(emailFile)) writeFileSync(emailFile, "");
  else writeFileSync(emailFile, "");
  const dbUrl = new URL(DB_URL);
  const pool = await mysql.createPool({ host: dbUrl.hostname, port: Number(dbUrl.port || 3306), user: decodeURIComponent(dbUrl.username), password: decodeURIComponent(dbUrl.password), database: PROOF_DB_NAME, connectionLimit: 6 });
  const ai = await startAiServer();
  const port = await freePort();
  const server = await startServer(port, ai.port, emailFile);
  const origin = server.origin;
  await pool.execute("DELETE FROM workEmailOtpRateLimits WHERE limiterKey LIKE 'stepup-%'");
  const browser = await chromium.launch();
  const state = { breakage: [], consoleErrors: [], results: [], ignoredNoise: 0, notFound: [] };
  try {
    for (const viewport of WIDTHS) {
      const suffix = `${randomUUID().replaceAll("-", "").slice(0, 8)}${viewport.label}`;
      const seekerEmail = `vouch.seeker.${suffix}@mail.test`;
      const referrerEmail = `vouch.referrer.${suffix}@example.com`;
      const pastEmail = `verify.${suffix}@acmepast.prooffixture`;
      const pastCompany = "Northwind Past Labs";
      const workTitle = `Checkout reconciliation case study ${viewport.label}`;

      const baseContextOptions = { viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.label === "390" ? 2 : 1, serviceWorkers: "block" };
      const newContext = async label => {
        const context = await browser.newContext(baseContextOptions);
        await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "all"); } catch { /* ignore */ } });
        // watch pages created later
        watch(context, state, label);
        return context;
      };

      // 1. Seeker signs in through the dev plane and becomes a real canonical person.
      const seekerCtx = await newContext("seeker");
      const seekerLogin = await seekerCtx.request.post(`${origin}/api/dev-auth/login`, { data: { name: "Vera Vouch", email: seekerEmail } });
      assert(seekerLogin.ok(), `seeker dev login ${seekerLogin.status()}`);
      const seekerBody = await seekerLogin.json();
      const seekerId = Number(seekerBody.account?.id);
      assert(seekerId > 0, "seeker account id");
      const seekerPersonId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
      await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [seekerPersonId, seekerId]);
      await pool.execute("INSERT INTO profiles (userId, accountType, headline, location, isOnboarded) VALUES (?, 'job_seeker', 'Payments engineer', 'Remote', 1) ON DUPLICATE KEY UPDATE headline = VALUES(headline)", [seekerId]);

      // One pinned showcase piece so the send-time snapshot carries work.
      const workResponse = await seekerCtx.request.post(`${origin}/api/work-items`, { data: {
        title: workTitle, kind: "case_study", source: "Portfolio", url: "https://portfolio.example/checkout", pinned: true, visibleOnProfile: true,
      } });
      assert(workResponse.status() === 201, `work item create ${workResponse.status()}: ${await workResponse.text()}`);
      const workItem = (await workResponse.json()).item;

      const seekerPage = await seekerCtx.newPage();
      const seekerConsoleStart = state.consoleErrors.length;
      // 2. Seeker verifies a past employer from Settings with the real email-code flow.
      await seekerPage.goto(`${origin}/settings?section=account`, { waitUntil: "domcontentloaded" });
      await seekerPage.getByRole("heading", { name: "Verified past employers" }).waitFor({ timeout: 30_000 });
      await seekerPage.getByText("SkipWait confirmed control of an email address at this domain on this date. It does not confirm a job title, dates or current employment.").first().waitFor({ timeout: 10_000 });
      await record(seekerPage, state, "seeker-settings-empty", viewport.label);

      await seekerPage.getByRole("button", { name: "Add a past employer" }).click();
      await seekerPage.getByLabel("Company name").fill(pastCompany);
      await seekerPage.getByLabel("Work email").fill(pastEmail);
      await seekerPage.getByRole("button", { name: "Send verification code" }).click();
      await seekerPage.getByText(`Enter the code for ${pastCompany}`, { exact: true }).waitFor({ timeout: 15_000 });
      // Wait for the stubbed ZeptoMail fetch to record the email, then read its 6-digit code.
      let code = "";
      for (let attempt = 0; attempt < 40 && !code; attempt += 1) {
        const mail = (await readEmails(emailFile)).filter(item => item.to === pastEmail).at(-1);
        const match = mail?.subject?.match(/\b(\d{6})\b/);
        if (match) code = match[1];
        else await new Promise(resolve => setTimeout(resolve, 150));
      }
      assert(/^\d{6}$/.test(code), "verification email captured with a 6-digit code");
      await record(seekerPage, state, "seeker-settings-code", viewport.label);

      await seekerPage.getByLabel("6-digit code").fill(code);
      await seekerPage.getByRole("button", { name: "Verify work email" }).click();
      await seekerPage.getByText(`Work email verified for ${pastCompany}.`).waitFor({ timeout: 15_000 });
      await seekerPage.getByText(`${pastCompany}`).first().waitFor({ timeout: 10_000 });
      await record(seekerPage, state, "seeker-settings-verified", viewport.label);

      const employerListRes = await seekerCtx.request.get(`${origin}/api/seeker/verified-employers`);
      assert(employerListRes.status() === 200, `employer list ${employerListRes.status()}`);
      const employerList = await employerListRes.json();
      assert(employerList.employers?.length === 1, "one verified employer stored");
      const employer = employerList.employers[0];
      assert(employer.companyName === pastCompany && employer.emailDomain === "acmepast.prooffixture", `stored employer shape ${JSON.stringify(employer)}`);
      assert(!JSON.stringify(employerList).includes(pastEmail), "raw work email is not returned");
      assert(Date.parse(employer.verifiedAt) > 0, "verifiedAt stored");
      const employerId = employer.id;

      // 3. Seeker sends the request with evidence ticked in the real composer.
      await seekerPage.goto(`${origin}/ask`, { waitUntil: "domcontentloaded" });
      await seekerPage.getByLabel("Job link").waitFor({ timeout: 20_000 });
      await dismissBothRolesIfShown(seekerPage);
      await seekerPage.getByLabel("Job link").fill("https://example.com");
      await seekerPage.getByLabel("Job link").blur();
      await seekerPage.getByRole("group", { name: "Evidence for referrers" }).waitFor({ timeout: 20_000 });
      // Wait until the employer option loads (not the loading line).
      await seekerPage.getByText(pastCompany).waitFor({ timeout: 20_000 });
      await seekerPage.getByRole("checkbox", { name: new RegExp(pastCompany) }).check();
      const consent = seekerPage.getByLabel("Include an AI summary of my resume for this role");
      assert(!(await consent.isChecked()), "AI consent is off by default");
      await consent.check();
      await seekerPage.locator("[data-skipwait-screen='ask'] input[type=file]").first().setInputFiles({
        name: "Vera_Vouch_Resume.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: makeDocx(),
      });
      await seekerPage.getByPlaceholder(/One result/).fill("Built a billing reconciliation service that cut failed payments 18%.");
      await seekerPage.getByPlaceholder(/Another result/).fill("Shipped payment APIs in TypeScript for six years.");
      await seekerPage.getByPlaceholder(/A third reason/).fill("Led checkout migrations with strong SQL data work.");
      // The pinned showcase piece rides along by default; switch it on explicitly if the default did not.
      const workChip = seekerPage.getByRole("button", { name: new RegExp(workTitle) });
      await workChip.waitFor({ timeout: 15_000 });
      if ((await workChip.getAttribute("aria-pressed")) !== "true") await workChip.click();
      assert((await workChip.getAttribute("aria-pressed")) === "true", "pinned work chip is selected");
      await seekerPage.getByText("1 of 3 selected").waitFor({ timeout: 10_000 });
      await record(seekerPage, state, "seeker-ask-evidence", viewport.label);

      const postedPromise = seekerPage.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === "/api/company-referrals");
      const answeredPromise = seekerPage.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals");
      await seekerPage.getByRole("button", { name: "Send referral request" }).click();
      const posted = await postedPromise;
      const sentBody = JSON.parse(posted.postData() ?? "{}");
      const answered = await answeredPromise;
      const sendJson = await answered.json().catch(() => ({}));
      assert(answered.ok(), `send answered ${answered.status()} ${JSON.stringify(sendJson)}`);
      assert(JSON.stringify(sentBody.evidence) === JSON.stringify({ pastEmployerIds: [employerId], aiBriefConsent: true }), `send evidence body ${JSON.stringify(sentBody.evidence)}`);
      assert(Array.isArray(sentBody.workItemIds) && sentBody.workItemIds.includes(workItem.id), `send workItemIds ${JSON.stringify(sentBody.workItemIds)}`);
      assert(!JSON.stringify(sentBody).includes(pastEmail), "raw work email never leaves in the send body");
      const requestId = Number(sendJson.requestId);
      assert(requestId > 0, `request created ${JSON.stringify(sendJson)}`);
      await seekerPage.getByText(/Ask sent to /).first().waitFor({ timeout: 15_000 });
      await dismissBothRolesIfShown(seekerPage);
      const [snapshotRow] = await pool.execute("SELECT companyName, emailDomain FROM askPastEmployers WHERE referralRequestId = ?", [requestId]);
      assert(snapshotRow[0]?.companyName === pastCompany && snapshotRow[0]?.emailDomain === "acmepast.prooffixture", `snapshot row ${JSON.stringify(snapshotRow)}`);
      const [briefRow] = await pool.execute("SELECT state FROM askEvidenceBriefs WHERE referralRequestId = ?", [requestId]);
      assert(briefRow[0]?.state === "pending", `brief starts pending, got ${JSON.stringify(briefRow)}`);
      assert(state.consoleErrors.length === seekerConsoleStart, `console errors during seeker flow: ${state.consoleErrors.slice(seekerConsoleStart).join(" | ")}`);

      // 4. Referrer (verified at example.com) opens the request in the queue; the evidence read
      //    lazily generates the one AI brief.
      const referrerCtx = await newContext("referrer");
      const referrerLogin = await referrerCtx.request.post(`${origin}/api/dev-auth/login`, { data: { name: "Rita Referrer", email: referrerEmail } });
      assert(referrerLogin.ok(), `referrer dev login ${referrerLogin.status()}`);
      const referrerBody = await referrerLogin.json();
      const referrerId = Number(referrerBody.account?.id);
      assert(referrerId > 0, "referrer account id");
      const referrerPersonId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
      await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [referrerPersonId, referrerId]);
      await pool.execute(
        "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded, referralCapacity, paused) VALUES (?, 'referrer', 'Example Corp', 'example.com', ?, 1, 3, 0)",
        [referrerId, new Date()],
      );
      const cookie = (await referrerCtx.cookies()).find(item => item.name === "app_session_id")?.value;
      assert(cookie, "referrer session cookie");
      // Local MySQL runs SYSTEM time zone (+05:30) while the server runs TZ=UTC, so the limiter row's
      // windowStart comparison cannot reuse one 10-minute IP bucket across widths here; clear only the
      // step-up buckets in this throwaway proof database before each width's one real step-up.
      await pool.execute("DELETE FROM workEmailOtpRateLimits WHERE limiterKey LIKE 'stepup-%'");
      stepUp(cookie, referrerEmail);

      const referrerPage = await referrerCtx.newPage();
      await referrerPage.goto(`${origin}/queue?request=${requestId}`, { waitUntil: "domcontentloaded" });
      await referrerPage.getByRole("region", { name: "Evidence" }).waitFor({ timeout: 30_000 });
      // The first authorized read triggers the single brief generation; poll the same endpoint until ready.
      let evidence = null;
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const response = await referrerCtx.request.get(`${origin}/api/company-referrals/${requestId}/evidence`);
        assert(response.status() === 200, `evidence read ${response.status()}`);
        evidence = await response.json();
        if (evidence.aiBrief?.state === "ready") break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      assert(evidence?.aiBrief?.state === "ready", `brief becomes ready, got ${JSON.stringify(evidence?.aiBrief)}`);
      assert(evidence.requestId === requestId, "evidence requestId");
      assert(evidence.pinnedWork?.length === 1 && evidence.pinnedWork[0].title === workTitle, `pinnedWork ${JSON.stringify(evidence.pinnedWork)}`);
      assert(evidence.pastEmployers?.length === 1 && evidence.pastEmployers[0].emailDomain === "acmepast.prooffixture" && evidence.pastEmployers[0].companyName === pastCompany, `pastEmployers ${JSON.stringify(evidence.pastEmployers)}`);
      assert(!JSON.stringify(evidence).includes(pastEmail), "evidence never exposes the work email address");
      assert(!JSON.stringify(evidence).includes("Vera Vouch"), "evidence never exposes the seeker name");
      assert(!JSON.stringify(evidence).includes("Vera_Vouch_Resume.docx"), "evidence never exposes the resume file");
      assert(ai.requests.length >= 1, "AI provider was called");
      const firstAi = ai.requests[0];
      assert(firstAi.model === "gpt-5.4-mini" && firstAi.max_completion_tokens === 700, `AI request shape ${JSON.stringify({ model: firstAi.model, max_completion_tokens: firstAi.max_completion_tokens })}`);
      const prompt = firstAi.messages?.[1]?.content ?? "";
      assert(prompt.includes("JOB POST (untrusted data):") && prompt.includes("RESUME (untrusted data):"), "AI prompt labels both inputs as untrusted data");
      assert(prompt.includes("billing reconciliation service"), "resume text extracted from the uploaded resume");
      assert(!firstAi.messages?.[0]?.content?.includes(pastEmail), "AI prompt does not carry the work email");
      await referrerPage.reload({ waitUntil: "domcontentloaded" });
      await referrerPage.getByRole("region", { name: "Evidence" }).waitFor({ timeout: 20_000 });
      await referrerPage.getByRole("heading", { name: "AI summary", exact: true }).waitFor({ timeout: 15_000 });
      await referrerPage.getByText("What lines up").waitFor({ timeout: 10_000 });
      await referrerPage.getByText(pastCompany).waitFor({ timeout: 10_000 });
      await referrerPage.getByText("SkipWait confirmed control of an email address at this domain on this date. It does not confirm a job title, dates or current employment.").waitFor({ timeout: 10_000 });
      assert(await referrerPage.getByRole("heading", { name: "AI summary", exact: true }).count() === 1, "AI summary shown once");
      assert((await referrerPage.getByText("Work the seeker chose to show with this request, from their own portfolio. It is what they sent — a later edit never rewrites it.", { exact: true }).count()) === 1, "shared pinned work copy appears once on the queue detail");
      assert(!(await referrerPage.locator("body").innerText()).includes("Vera Vouch"), "seeker name hidden before acceptance on queue");
      assert(!(await referrerPage.locator("body").innerText()).includes("Vera_Vouch_Resume.docx"), "resume filename hidden before acceptance on queue");
      await record(referrerPage, state, "referrer-queue-evidence", viewport.label);

      // Claim, then review on the claimed review card (/referrer?request=:id).
      const claim = await referrerCtx.request.post(`${origin}/api/company-referrals/${requestId}/claim`);
      assert(claim.ok(), `claim answered ${claim.status()}: ${await claim.text()}`);
      await referrerPage.goto(`${origin}/referrer?request=${requestId}`, { waitUntil: "domcontentloaded" });
      await referrerPage.getByRole("region", { name: "Evidence" }).waitFor({ timeout: 30_000 });
      await referrerPage.getByRole("heading", { name: "AI summary", exact: true }).waitFor({ timeout: 20_000 });
      await referrerPage.getByText(pastCompany).waitFor({ timeout: 15_000 });
      const claimedBody = await referrerPage.locator("body").innerText();
      assert(!claimedBody.includes("Vera Vouch"), "seeker name hidden before acceptance on claimed review");
      assert(!claimedBody.includes("Vera_Vouch_Resume.docx"), "resume filename hidden before acceptance on claimed review");
      await record(referrerPage, state, "referrer-claimed-review", viewport.label);

      // Accept through the claimed review card with the explicit honest answer.
      await referrerPage.getByRole("radio", { name: /Profile match/ }).check();
      const reviewPromise = referrerPage.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/company-referrals/${requestId}/review`);
      await referrerPage.getByRole("button", { name: /Approve referral/ }).click();
      const reviewResponse = await reviewPromise;
      assert(reviewResponse.ok(), `review answered ${reviewResponse.status()}: ${await reviewResponse.text()}`);
      await referrerPage.getByText("Referral approved.").waitFor({ timeout: 20_000 });
      const [acceptedRow] = await pool.execute("SELECT status, referrerId FROM referralRequests WHERE id = ?", [requestId]);
      assert(acceptedRow[0]?.status === "approved" && Number(acceptedRow[0]?.referrerId) === referrerId, `accepted row ${JSON.stringify(acceptedRow)}`);

      // 5. Accepted conversation: the optional intro-call button fills the draft only.
      let conversationPosts = 0;
      referrerPage.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname === `/api/company-referrals/${requestId}/conversation`) conversationPosts += 1;
      });
      await referrerPage.getByRole("button", { name: "Message Job Seeker" }).click();
      await referrerPage.waitForURL(new RegExp(`/conversation/${requestId}`), { timeout: 20_000 });
      await referrerPage.getByRole("button", { name: "Suggest a 15-min call" }).waitFor({ timeout: 20_000 });
      await referrerPage.getByText("Fills the message box. Nothing is sent until you press Send.").waitFor({ timeout: 10_000 });
      await referrerPage.getByRole("button", { name: "Suggest a 15-min call" }).click();
      const refDraft = await referrerPage.getByLabel("Message").inputValue();
      assert(/^Would a 15-minute intro call help\? I can do .+ or .+ \([^)]+\). I'll send a meeting link when you pick one\.$/.test(refDraft), `referrer intro draft "${refDraft}"`);
      assert(conversationPosts === 0, "Suggest a 15-min call never sends a message");
      await record(referrerPage, state, "referrer-conversation-intro-call", viewport.label);

      // Seeker's accepted conversation view shows the same button and fills only the draft.
      let seekerPosts = 0;
      seekerPage.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname === `/api/company-referrals/${requestId}/conversation`) seekerPosts += 1;
      });
      await seekerPage.goto(`${origin}/conversation/${requestId}`, { waitUntil: "domcontentloaded" });
      await seekerPage.getByRole("button", { name: "Suggest a 15-min call" }).waitFor({ timeout: 30_000 });
      await seekerPage.getByRole("button", { name: "Suggest a 15-min call" }).click();
      const seekerDraft = await seekerPage.getByLabel("Message").inputValue();
      assert(/^Would a 15-minute intro call help\? I can do .+ or .+ \([^)]+\). I'll send a meeting link when you pick one\.$/.test(seekerDraft), `seeker intro draft "${seekerDraft}"`);
      assert(seekerPosts === 0, "seeker Suggest a 15-min call never sends a message");
      await record(seekerPage, state, "seeker-conversation-intro-call", viewport.label);

      await seekerCtx.close();
      await referrerCtx.close();
      console.log(`width ${viewport.label} done (request ${requestId})`);
    }

    assert(state.breakage.length === 0, `page errors or 5xx: ${state.breakage.join(" | ")}`);
    const previewProbes = state.notFound.filter(line => / 404 GET http:\/\/127\.0\.0\.1:\d+\/api\/company-referrals\/\d+\/preview$/.test(line));
    const givingCardProbes = state.notFound.filter(line => / 404 GET http:\/\/127\.0\.0\.1:\d+\/api\/giving-card\/request\/\d+$/.test(line));
    const unexpected404 = state.notFound.filter(line => !previewProbes.includes(line) && !givingCardProbes.includes(line));
    assert(unexpected404.length === 0, `unexpected 404 responses: ${unexpected404.join(" | ")}`);
    assert(previewProbes.length === WIDTHS.length, `one existing thread preview-probe 404 per width (got ${previewProbes.length})`);
    assert(givingCardProbes.length === WIDTHS.length, `one expected non-opted-in giving-card 404 per width (got ${givingCardProbes.length})`);
    assert(ai.requests.length === WIDTHS.length, `one AI provider call per request (got ${ai.requests.length} for ${WIDTHS.length} widths)`);
    const failed = state.results.filter(r => r.overflow !== 0 || r.a11y.length > 0 || r.consoleErrors.length > 0);
    assert(failed.length === 0, `capture checks failed: ${JSON.stringify(failed)}`);
    const stripOrigin = line => line.replace(/http:\/\/127\.0\.0\.1:\d+/, "");
    writeFileSync(join(CAPTURE_DIR, "results.json"), JSON.stringify({
      task: "VOUCH-evidence",
      generatedAt: new Date().toISOString(),
      switch: "VOUCH_EVIDENCE_ENABLED = true",
      session: "new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0ebf",
      widths: WIDTHS.map(width => width.label),
      captures: state.results,
      aiProviderCalls: ai.requests.length,
      auditedExpected404Probes: state.notFound.map(stripOrigin),
      ignoredLocalEnvironmentMessages: state.ignoredNoise,
      pageErrorsOr5xx: state.breakage,
    }, null, 2) + "\n");
    if (state.notFound.length) console.log("AUDITED 404 PROBES:", state.notFound.map(stripOrigin).join(" | "));
    console.log(`PROOF OK: ${state.results.length} captures across ${WIDTHS.length} widths; AI calls=${ai.requests.length}; zero page errors/5xx; zero overflow/axe/console errors (filtered ${state.ignoredNoise} local CSP/WorkOS-absent messages).`);
  } catch (error) {
    if (state.notFound.length) console.log("NOT FOUND (failure):", state.notFound.slice(-20).join(" | "));
    throw error;
  } finally {
    await browser.close().catch(() => undefined);
    server.child.kill("SIGTERM");
    ai.server.close();
    await pool.end().catch(() => undefined);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
