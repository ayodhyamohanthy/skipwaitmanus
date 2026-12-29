// ATS-EMPLOYER-release captures: every real UI state of the AtsSubmitCard (referrer) and
// AtsSubmitStatus (seeker) components, rendered by the real conversation pages from the real
// built server and MySQL at 1280 and 390. The external Greenhouse/Ashby APIs are answered by
// the same local simulator proof.mjs uses; no live provider call, credential, real person,
// payment or spend is involved. Writes results.json and <state>-<width>.png beside this file.
//
// Run (after `pnpm build` with ATS_EMPLOYER_SUBMIT_ENABLED = true):
//   /Users/ayodhya/.local/node22/bin/node design/goal-ui/captures/ats-employer-release/capture.mjs
import AxeBuilder from "@axe-core/playwright";
import mysql from "mysql2/promise";
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { remeasureBottomBarTargets } from "../../../../scripts/liveQaA11y.mjs";
import {
  cloneSchema, client, CONNECT_BODY, createSimulator, GH_SCOPES, seedCompany, seedJobAndRequest,
  seedPerson, setProfile, SHIM_PATH, SHIM_SOURCE, startServer,
} from "./proof.mjs";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const HERE = fileURLToPath(new URL("./", import.meta.url));
const DB_URL = process.env.PROOF_DB_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait_atsrelease_proof";
const JWT_SECRET = "e2e-only-session-secret-not-used-anywhere-else";
const WIDTHS = [{ label: "1280", width: 1280, height: 900 }, { label: "390", width: 390, height: 844 }];
const ASHBY_REF_USER_ID = "b8c7d6e5-f4a3-4b2c-8d1e-6f5a4b3c2d1e";

const results = [];
function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

async function stepUp(pool, cookie, email) {
  // Loopback shares one IP across widths and referrers; clear only this proof's own step-up counters
  // so the real per-IP window does not trip between capture runs (the product limiter has its own suite).
  await pool.execute("DELETE FROM workEmailOtpRateLimits WHERE limiterKey LIKE 'stepup-%'");
  const result = spawnSync("pnpm", ["exec", "tsx", "e2e/openReferralsStepUp.ts"], {
    cwd: ROOT, input: JSON.stringify({ cookie, email }), encoding: "utf8", timeout: 120_000,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: DB_URL, JWT_SECRET, VITE_APP_ID: "skipwait" },
  });
  assert(result.status === 0, `referrer step-up for ${email}: ${(result.stderr || result.stdout || "").slice(0, 500)}`);
  const last = JSON.parse((result.stdout || "").trim().split("\n").pop() || "{}");
  assert(last.deliveredTo === email, `step-up delivered to ${email}`);
}

function isLocalDevNoise(text) {
  return /Content Security Policy directive/.test(text)
    || /Applying inline style violates/.test(text)
    || /VITE_WORKOS_CLIENT_ID is not set/.test(text)
    || /Session management is unavailable right now/.test(text)
    || /Failed to load resource: the server responded with a status of 503/.test(text)
    || /Failed to load resource: the server responded with a status of 404/.test(text);
}

const overflowOf = page => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
/**
 * One failure line per violation, then a block per node: target, html, axe's failure summary, the checks'
 * measured data and the related nodes. A selector alone cannot say whether a target was too small or
 * something was covering it, and that ambiguity cost a night. Keep this shape identical in all six copies.
 */
async function a11yViolations(page) {
  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  // QA-a11y-precision (#2014): a phone target-size finding caused only by the fixed bottom bar is remeasured clear of it.
  const measured = await remeasureBottomBarTargets(page, report.violations, AxeBuilder);
  const checks = (node) =>
    [...(node.any ?? []), ...(node.all ?? []), ...(node.none ?? [])];
  return measured.violations.map(violation => [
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

async function record(page, state, widthLabel, browserState) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  const overflow = await overflowOf(page);
  const a11y = await a11yViolations(page);
  const consoleErrors = [...browserState.consoleErrors];
  browserState.consoleErrors.length = 0;
  const file = `${state}-${widthLabel}.png`;
  await page.screenshot({ path: join(HERE, file), fullPage: true, animations: "disabled" });
  results.push({ state, width: Number(widthLabel), file, overflow, a11y, consoleErrors });
  console.log(`capture ${file}: overflow=${overflow} a11y=${a11y.length} consoleErrors=${consoleErrors.length}`);
  assert(overflow === 0, `${file} horizontal overflow ${overflow}px`);
  assert(a11y.length === 0, `${file} axe WCAG 2.2 AA: ${a11y.join("; ")}`);
  assert(consoleErrors.length === 0, `${file} console errors: ${consoleErrors.join(" | ")}`);
}

async function newBrowserContext(browser, width, cookie, origin, browserState) {
  const context = await browser.newContext({
    viewport: { width: width.width, height: width.height }, deviceScaleFactor: width.label === "390" ? 2 : 1, serviceWorkers: "block",
  });
  await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "all"); } catch { /* ignore */ } });
  await context.addCookies([{ name: "app_session_id", value: cookie, url: origin, httpOnly: true }]);
  context.on("page", page => {
    page.on("pageerror", error => browserState.consoleErrors.push(`pageerror: ${error.message}`));
    page.on("console", message => {
      if (message.type() !== "error") return;
      if (isLocalDevNoise(message.text())) return;
      browserState.consoleErrors.push(`console: ${message.text()}`);
    });
    page.on("response", response => {
      const status = response.status();
      if (status < 400) return;
      const path = new URL(response.url()).pathname;
      if (status === 404 && path === "/api/account/sessions") return;
      if (status === 503 && path === "/api/account/sessions") return;
      // Pre-existing, unrelated page probes that answer 404 by design: the giving-card probe for a
      // non-opted-in viewer and the outcome-report read while its own switch is off. Audited by
      // exact path here and recorded in results.json; every other 4xx/5xx fails the proof.
      if (status === 404 && (/^\/api\/giving-card\/request\/\d+$/.test(path) || /^\/api\/company-referrals\/\d+\/outcomes$/.test(path) || /^\/api\/company-referrals\/\d+\/preview$/.test(path))) {
        browserState.expectedProbes.push(`${status} ${response.request().method()} ${path}`);
        return;
      }
      browserState.consoleErrors.push(`${status} ${response.request().method()} ${path}`);
    });
  });
  return context;
}

async function main() {
  writeFileSync(SHIM_PATH, SHIM_SOURCE);
  await cloneSchema();
  const url = new URL(DB_URL);
  const pool = await mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), database: url.pathname.slice(1), connectionLimit: 4,
  });
  const simulator = await createSimulator();
  const server = await startServer(`http://127.0.0.1:${simulator.port}`);
  const origin = server.origin;
  const { call, signIn } = client(origin);
  const sim = simulator.sim;
  const postSim = async (path, payload) => {
    const send = () => fetch(`http://127.0.0.1:${simulator.port}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    try { return await send(); } catch { await new Promise(resolve => setTimeout(resolve, 150)); return send(); }
  };
  const setMode = (provider, mode) => postSim("/__mode", { provider, mode });
  const ashbyUsers = [];

  const browser = await chromium.launch();
  const browserState = { consoleErrors: [], expectedProbes: [] };
  try {
    for (const width of WIDTHS) {
      console.log(`\n=== width ${width.label}`);
      const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
      let ghJobCounter = 460000 + Math.floor(Math.random() * 10000);

      const open = async (cookie, label) => {
        const context = await newBrowserContext(browser, width, cookie, origin, browserState);
        const page = await context.newPage();
        page.on("dialog", dialog => dialog.dismiss());
        return { context, page, label };
      };

      // -------------------------------------------------------------------
      // Greenhouse world: awaiting -> consented -> ready -> sent, then
      // withdrawn, failed and reconcile states.
      // -------------------------------------------------------------------
      const ghDomain = `grove-${suffix}.example.com`;
      const ghName = `Grove Probe ${width.label}`;
      await seedCompany(pool, { slug: `atsrel-gh-${suffix}`.slice(0, 48), name: ghName, domain: ghDomain });
      const ghRep = await seedPerson(pool, { signIn }, "Gwen Rep", `rep.gh.${suffix}@${ghDomain}`);
      await setProfile(pool, ghRep.userId, { accountType: "employer", company: ghName, workEmailDomain: ghDomain, verified: true });
      const ghSeeker = await seedPerson(pool, { signIn }, "Asha Rao", `asha.gh.${suffix}@mail.test`);
      await setProfile(pool, ghSeeker.userId, { accountType: "job_seeker" });
      const ghReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref.gh.${suffix}@${ghDomain}`);
      await setProfile(pool, ghReferrer.userId, { accountType: "referrer", company: ghName, workEmailDomain: ghDomain, verified: true });
      await stepUp(pool, ghReferrer.cookie, ghReferrer.email);
      const ghConn = await call("POST", "/api/employer/ats/connections", ghRep.cookie, CONNECT_BODY.greenhouse);
      assert(ghConn.status === 201 && ghConn.json.connection.status === "active", "greenhouse connection");

      const addGhRequest = async () => {
        const jobId = ++ghJobCounter;
        return seedJobAndRequest(pool, {
          companyDomain: ghDomain, targetRoleUrl: `https://job-boards.greenhouse.io/groveprobe/jobs/${jobId}`,
          title: "Platform Engineer", seekerId: ghSeeker.userId, referrerId: ghReferrer.userId,
          pitch: "I led billing systems and would bring that to Grove Probe's payments team.",
          email: ghSeeker.email, phone: "+91 90000 00000", resumeName: "Asha_Rao_Resume.pdf",
        });
      };
      const seekerUi = await open(ghSeeker.cookie, "seeker");
      const referrerUi = await open(ghReferrer.cookie, "referrer");
      const sectionText = (page, label) => page.locator(`section[aria-label="${label}"]`);

      // 1. awaiting -> consented -> ready -> sent
      const r1 = await addGhRequest();
      await seekerUi.page.goto(`${origin}/conversation/${r1.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(seekerUi.page, "ATS sharing").getByText("Your referrer can send your application into").waitFor({ timeout: 30_000 });
      await record(seekerUi.page, "seeker-awaiting-consent", width.label, browserState);
      await sectionText(seekerUi.page, "ATS sharing").getByRole("button", { name: "Allow sending my application" }).click();
      await sectionText(seekerUi.page, "ATS sharing").getByText("You allowed your referrer to send these fields").waitFor({ timeout: 15_000 });
      await record(seekerUi.page, "seeker-consented", width.label, browserState);

      await referrerUi.page.goto(`${origin}/conversation/${r1.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(referrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).waitFor({ timeout: 30_000 });
      await record(referrerUi.page, "referrer-ready-to-send", width.label, browserState);
      await sectionText(referrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).click();
      await sectionText(referrerUi.page, "ATS referral").getByText(/^Sent to .+ Greenhouse as your referral/).waitFor({ timeout: 30_000 });
      await record(referrerUi.page, "referrer-sent-to-ats", width.label, browserState);

      await seekerUi.page.reload({ waitUntil: "domcontentloaded" });
      await sectionText(seekerUi.page, "ATS sharing").getByText("Your referrer sent your application to").waitFor({ timeout: 30_000 });
      await record(seekerUi.page, "seeker-sent-to-ats", width.label, browserState);

      // 2. withdrawn
      const r2 = await addGhRequest();
      await seekerUi.page.goto(`${origin}/conversation/${r2.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(seekerUi.page, "ATS sharing").getByRole("button", { name: "Allow sending my application" }).click();
      await sectionText(seekerUi.page, "ATS sharing").getByRole("button", { name: "Withdraw permission" }).waitFor({ timeout: 15_000 });
      await sectionText(seekerUi.page, "ATS sharing").getByRole("button", { name: "Withdraw permission" }).click();
      await sectionText(seekerUi.page, "ATS sharing").getByText("You withdrew your permission").waitFor({ timeout: 15_000 });
      await record(seekerUi.page, "seeker-withdrawn", width.label, browserState);

      // 3. failed (job closed)
      const r3 = await addGhRequest();
      await call("POST", `/api/company-referrals/${r3.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email", "phone", "resume", "note"] });
      await setMode("greenhouse", "job_closed");
      await referrerUi.page.goto(`${origin}/conversation/${r3.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(referrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).click();
      await sectionText(referrerUi.page, "ATS referral").getByText("Greenhouse didn't accept this referral: the job is no longer open.").waitFor({ timeout: 30_000 });
      await record(referrerUi.page, "referrer-failed", width.label, browserState);
      await seekerUi.page.goto(`${origin}/conversation/${r3.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(seekerUi.page, "ATS sharing").getByText("The job is no longer open").waitFor({ timeout: 30_000 });
      await record(seekerUi.page, "seeker-failed", width.label, browserState);

      // 4. reconcile pending (ambiguous provider 5xx)
      const r4 = await addGhRequest();
      await call("POST", `/api/company-referrals/${r4.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email", "phone", "resume", "note"] });
      await setMode("greenhouse", "provider_unavailable");
      await referrerUi.page.goto(`${origin}/conversation/${r4.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(referrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).click();
      await sectionText(referrerUi.page, "ATS referral").getByText("We're checking this submission with Greenhouse.").waitFor({ timeout: 30_000 });
      await record(referrerUi.page, "referrer-reconcile-pending", width.label, browserState);
      await seekerUi.page.goto(`${origin}/conversation/${r4.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(seekerUi.page, "ATS sharing").getByText(/We’re checking this submission with Grove Probe/).waitFor({ timeout: 30_000 });
      await record(seekerUi.page, "seeker-reconcile-pending", width.label, browserState);
      await setMode("greenhouse", "ok");
      await seekerUi.context.close();
      await referrerUi.context.close();

      // -------------------------------------------------------------------
      // Ashby world: ready -> sent for the second attributed provider.
      // -------------------------------------------------------------------
      const ashDomain = `ash-${suffix}.example.com`;
      const ashName = `Ash Probe ${width.label}`;
      await seedCompany(pool, { slug: `atsrel-ash-${suffix}`.slice(0, 48), name: ashName, domain: ashDomain });
      const ashRep = await seedPerson(pool, { signIn }, "Abe Rep", `rep.ash.${suffix}@${ashDomain}`);
      await setProfile(pool, ashRep.userId, { accountType: "employer", company: ashName, workEmailDomain: ashDomain, verified: true });
      const ashSeeker = await seedPerson(pool, { signIn }, "Asha Rao", `asha.ash.${suffix}@mail.test`);
      await setProfile(pool, ashSeeker.userId, { accountType: "job_seeker" });
      const ashReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref.ash.${suffix}@${ashDomain}`);
      await setProfile(pool, ashReferrer.userId, { accountType: "referrer", company: ashName, workEmailDomain: ashDomain, verified: true });
      await stepUp(pool, ashReferrer.cookie, ashReferrer.email);
      ashbyUsers.push({ id: ASHBY_REF_USER_ID, email: ashReferrer.email, isEnabled: true });
      await postSim("/__ashby-users", { users: ashbyUsers });
      const ashConn = await call("POST", "/api/employer/ats/connections", ashRep.cookie, CONNECT_BODY.ashby);
      assert(ashConn.status === 201 && ashConn.json.connection.status === "active", "ashby connection");
      const ashJobUuid = randomUUID().toLowerCase();
      const rAsh = await seedJobAndRequest(pool, {
        companyDomain: ashDomain, targetRoleUrl: `https://jobs.ashbyhq.com/ashprobe/${ashJobUuid}`,
        title: "Platform Engineer", seekerId: ashSeeker.userId, referrerId: ashReferrer.userId,
        pitch: "I led billing systems and would bring that to Ash Probe's payments team.",
        email: ashSeeker.email, phone: null, resumeName: null,
      });
      await call("POST", `/api/company-referrals/${rAsh.requestId}/ats-consent`, ashSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
      const ashReferrerUi = await open(ashReferrer.cookie, "ashby-referrer");
      await ashReferrerUi.page.goto(`${origin}/conversation/${rAsh.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(ashReferrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Ashby" }).waitFor({ timeout: 30_000 });
      await record(ashReferrerUi.page, "referrer-ashby-ready-to-send", width.label, browserState);
      await sectionText(ashReferrerUi.page, "ATS referral").getByRole("button", { name: "Send referral to Ashby" }).click();
      await sectionText(ashReferrerUi.page, "ATS referral").getByText(/^Sent to .+ Ashby as your referral/).waitFor({ timeout: 30_000 });
      await record(ashReferrerUi.page, "referrer-ashby-sent-to-ats", width.label, browserState);
      const ashSeekerUi = await open(ashSeeker.cookie, "ashby-seeker");
      await ashSeekerUi.page.goto(`${origin}/conversation/${rAsh.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(ashSeekerUi.page, "ATS sharing").getByText(/Your referrer sent your application to .+ Ashby as their referral/).waitFor({ timeout: 30_000 });
      await record(ashSeekerUi.page, "seeker-ashby-sent-to-ats", width.label, browserState);
      await ashReferrerUi.context.close();
      await ashSeekerUi.context.close();

      // -------------------------------------------------------------------
      // Empty / unsupported / not-matched states.
      // -------------------------------------------------------------------
      const plainDomain = `plain-${suffix}.example.com`;
      const plainName = `Plain Probe ${width.label}`;
      await seedCompany(pool, { slug: `atsrel-plain-${suffix}`.slice(0, 48), name: plainName, domain: plainDomain });
      const plainSeeker = await seedPerson(pool, { signIn }, "Asha Rao", `asha.plain.${suffix}@mail.test`);
      await setProfile(pool, plainSeeker.userId, { accountType: "job_seeker" });
      const plainReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref.plain.${suffix}@${plainDomain}`);
      await setProfile(pool, plainReferrer.userId, { accountType: "referrer", company: plainName, workEmailDomain: plainDomain, verified: true });
      await stepUp(pool, plainReferrer.cookie, plainReferrer.email);
      const rPlain = await seedJobAndRequest(pool, {
        companyDomain: plainDomain, targetRoleUrl: "https://careers.example.test/jobs/1", title: "Platform Engineer",
        seekerId: plainSeeker.userId, referrerId: plainReferrer.userId,
        pitch: "I led billing systems and would bring that to the team.", email: plainSeeker.email, phone: null, resumeName: null,
      });
      const plainRefUi = await open(plainReferrer.cookie, "plain-referrer");
      await plainRefUi.page.goto(`${origin}/conversation/${rPlain.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(plainRefUi.page, "ATS referral").getByText("has not connected an ATS here yet").waitFor({ timeout: 30_000 });
      await record(plainRefUi.page, "referrer-not-connected", width.label, browserState);
      const plainSeekerUi = await open(plainSeeker.cookie, "plain-seeker");
      await plainSeekerUi.page.goto(`${origin}/conversation/${rPlain.requestId}`, { waitUntil: "domcontentloaded" });
      await plainSeekerUi.page.getByText("Accepted").first().waitFor({ timeout: 30_000 });
      await plainSeekerUi.page.waitForTimeout(800);
      assert(await sectionText(plainSeekerUi.page, "ATS sharing").count() === 0, "seeker sees no ATS sharing block when no ATS is connected");
      await record(plainSeekerUi.page, "seeker-not-connected", width.label, browserState);
      await plainRefUi.context.close();
      await plainSeekerUi.context.close();

      // Unsupported provider: a Lever connection (source-tag only, never labeled a referral).
      const leverDomain = `lever-${suffix}.example.com`;
      const leverName = `Lever Probe ${width.label}`;
      await seedCompany(pool, { slug: `atsrel-lever-${suffix}`.slice(0, 48), name: leverName, domain: leverDomain });
      const leverRep = await seedPerson(pool, { signIn }, "Lee Rep", `rep.lever.${suffix}@${leverDomain}`);
      await setProfile(pool, leverRep.userId, { accountType: "employer", company: leverName, workEmailDomain: leverDomain, verified: true });
      const leverSeeker = await seedPerson(pool, { signIn }, "Asha Rao", `asha.lever.${suffix}@mail.test`);
      await setProfile(pool, leverSeeker.userId, { accountType: "job_seeker" });
      const leverReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref.lever.${suffix}@${leverDomain}`);
      await setProfile(pool, leverReferrer.userId, { accountType: "referrer", company: leverName, workEmailDomain: leverDomain, verified: true });
      await stepUp(pool, leverReferrer.cookie, leverReferrer.email);
      const leverConn = await call("POST", "/api/employer/ats/connections", leverRep.cookie, {
        provider: "lever", workspaceId: "leverprobe", scopes: [], agreementVersion: "ats-employer-v1", credential: "lever-fixture",
      });
      assert(leverConn.status === 201 && leverConn.json.connection.capability === "source_tag_only", "lever connection is source-tag only");
      const rLever = await seedJobAndRequest(pool, {
        companyDomain: leverDomain, targetRoleUrl: "https://jobs.lever.co/leverprobe/1", title: "Platform Engineer",
        seekerId: leverSeeker.userId, referrerId: leverReferrer.userId,
        pitch: "I led billing systems and would bring that to the team.", email: leverSeeker.email, phone: null, resumeName: null,
      });
      const leverRefUi = await open(leverReferrer.cookie, "lever-referrer");
      await leverRefUi.page.goto(`${origin}/conversation/${rLever.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(leverRefUi.page, "ATS referral").getByText("cannot record an attributed referral").waitFor({ timeout: 30_000 });
      await record(leverRefUi.page, "referrer-unsupported-provider", width.label, browserState);
      await leverRefUi.context.close();

      // Referrer whose verified work email does not match the company's provider record.
      const mismatchDomain = `mismatch-${suffix}.example.com`;
      const mismatchName = `Mismatch Probe ${width.label}`;
      await seedCompany(pool, { slug: `atsrel-mis-${suffix}`.slice(0, 48), name: mismatchName, domain: mismatchDomain });
      const misRep = await seedPerson(pool, { signIn }, "Mia Rep", `rep.mis.${suffix}@${mismatchDomain}`);
      await setProfile(pool, misRep.userId, { accountType: "employer", company: mismatchName, workEmailDomain: mismatchDomain, verified: true });
      const misSeeker = await seedPerson(pool, { signIn }, "Asha Rao", `asha.mis.${suffix}@mail.test`);
      await setProfile(pool, misSeeker.userId, { accountType: "job_seeker" });
      const misReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref.mis.${suffix}@${mismatchDomain}`);
      await setProfile(pool, misReferrer.userId, { accountType: "referrer", company: mismatchName, workEmailDomain: mismatchDomain, verified: true });
      await stepUp(pool, misReferrer.cookie, misReferrer.email);
      const misConn = await call("POST", "/api/employer/ats/connections", misRep.cookie, CONNECT_BODY.greenhouse);
      assert(misConn.status === 201, "mismatch company greenhouse connection");
      // In the provider's (simulated) workspace this referrer's verified email matches no user/referrer.
      const rMis = await seedJobAndRequest(pool, {
        companyDomain: mismatchDomain, targetRoleUrl: `https://job-boards.greenhouse.io/groveprobe/jobs/${++ghJobCounter}`, title: "Platform Engineer",
        seekerId: misSeeker.userId, referrerId: misReferrer.userId,
        pitch: "I led billing systems and would bring that to the team.", email: misSeeker.email, phone: null, resumeName: null,
      });
      await call("POST", `/api/company-referrals/${rMis.requestId}/ats-consent`, misSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
      await setMode("greenhouse", "referrer_not_matched");
      const misRefUi = await open(misReferrer.cookie, "mismatch-referrer");
      await misRefUi.page.goto(`${origin}/conversation/${rMis.requestId}`, { waitUntil: "domcontentloaded" });
      await sectionText(misRefUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).waitFor({ timeout: 30_000 });
      await sectionText(misRefUi.page, "ATS referral").getByRole("button", { name: "Send referral to Greenhouse" }).click();
      await sectionText(misRefUi.page, "ATS referral").getByText(/We couldn't confirm your employee record at/).waitFor({ timeout: 30_000 });
      await record(misRefUi.page, "referrer-referrer-not-matched", width.label, browserState);
      await misRefUi.context.close();
      await setMode("greenhouse", "ok");
    }

    writeFileSync(join(HERE, "results.json"), JSON.stringify({
      ranAt: new Date().toISOString(),
      environment: "real built server + real MySQL 8 + real built client; Greenhouse/Ashby provider HTTP answered by the local proof simulator",
      expectedProbesAudited: browserState.expectedProbes,
      states: results,
    }, null, 2) + "\n");
    console.log(`\nPASS: ${results.length} captures with 0 overflow, 0 axe findings, 0 console errors`);
  } finally {
    await browser.close();
    server.child.kill("SIGTERM");
    simulator.server.close();
    await pool.end();
  }
}

main().catch(error => {
  console.error(`\nFAIL: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
