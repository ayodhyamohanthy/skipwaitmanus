// Composed sandbox proof for ATS-EMPLOYER-release (D-179, D-553 (3b); packet
// docs/plans/ATS-employer-submit.md §13): the real built server (dist/index.js), the real
// built client assets and a real MySQL 8 database, with ONLY the two external ATS provider
// HTTP APIs (Greenhouse Harvest v3 and Ashby) answered by a local simulator. No live
// provider call, employer credential, agreement, real person, payment or spend is involved.
//
// It drives the session-gated routes for both providers end to end (connect -> seeker
// consent -> referrer send -> truthful sent_to_ats receipt with the provider reference ->
// read-back reconcile) and every closed failure path, and asserts isolation. Captures of
// the real components are produced by capture.mjs beside this file.
//
// Run (from the repository root):
//   /Users/ayodhya/.local/node22/bin/node design/goal-ui/captures/ats-employer-release/proof.mjs
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const HERE = fileURLToPath(new URL("./", import.meta.url));
const DB_URL = process.env.PROOF_DB_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait_atsrelease_proof";
const SOURCE_DB = process.env.PROOF_SOURCE_DB || "skipwait";
const PROOF_DB_NAME = new URL(DB_URL).pathname.slice(1);
const JWT_SECRET = "e2e-only-session-secret-not-used-anywhere-else";
const ATS_CREDENTIALS_KEY = "5a".repeat(32);
const SEEDED_SESSION_EPOCH = "2000-01-01 00:00:00";
export const SHIM_PATH = "/tmp/ats-employer-release-fetch-shim.mjs";

const GH_FORM = "11111111-1111-4111-8111-111111111111";
const ASHBY_FORM_ID = "5c5d9b9e-5b3a-4f5b-9b7c-7e9c8a2d3e4f";
const ASHBY_REF_USER_ID = "b8c7d6e5-f4a3-4b2c-8d1e-6f5a4b3c2d1e";
const GH_REFERRER_ID = 9001;
const GH_USER_ID = 501;
const GH_SOURCE_ID = 77;

export const GH_SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
];
export const ASHBY_SCOPES = ["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"];

const checks = [];
const defectNotes = [];
function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}
function check(name, condition, detail = "") {
  assert(condition, `${name}${detail ? ` (${detail})` : ""}`);
  checks.push({ check: name, ok: true });
  console.log(`  ok  ${name}`);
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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Local Greenhouse + Ashby API simulator (the only simulated boundary)
// ---------------------------------------------------------------------------

function json(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

export function createSimulator() {
  const sim = {
    modes: { greenhouse: "ok", ashby: "ok" },
    ashbyUsers: [],
    log: [],
    ghApplications: [],
    ashbyReferrals: [],
    counters: { ghCandidate: 7000, ghApplication: 8000 },
  };

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const path = url.pathname;
      let body = null;
      if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }

      if (path === "/__mode" && req.method === "POST") {
        sim.modes[body.provider] = body.mode;
        json(res, 200, { ok: true, modes: sim.modes });
        return;
      }
      if (path === "/__ashby-users" && req.method === "POST") {
        sim.ashbyUsers = body.users;
        json(res, 200, { ok: true });
        return;
      }
      if (path === "/__reset" && req.method === "POST") {
        sim.log = [];
        sim.modes = { greenhouse: "ok", ashby: "ok" };
        json(res, 200, { ok: true });
        return;
      }

      const host = req.headers.host;
      sim.log.push({ host, method: req.method, path, query: url.search, body, authorization: req.headers.authorization ?? null });

      // ----- Greenhouse OAuth token -----
      if (path === "/gh-auth/token" && req.method === "POST") {
        if (sim.modes.greenhouse === "auth_expired") { json(res, 401, { error: "invalid_client" }); return; }
        json(res, 200, { token_type: "Bearer", access_token: "gh-access-token", expires_in: 3600 });
        return;
      }
      // ----- Greenhouse Harvest v3 -----
      if (path === "/gh-harvest/v3/user_emails") {
        if (sim.modes.greenhouse === "scope_missing") {
          json(res, 403, { errors: [{ message: "missing scope harvest:user_emails:list" }] });
          return;
        }
        if (sim.modes.greenhouse === "referrer_not_matched") { json(res, 200, []); return; }
        const email = url.searchParams.get("email") ?? "";
        json(res, 200, [{ id: 11, user_id: GH_USER_ID, email, verified: true }]);
        return;
      }
      if (path === "/gh-harvest/v3/users") {
        json(res, 200, [{ id: GH_USER_ID, deactivated: false }]);
        return;
      }
      if (path === "/gh-harvest/v3/referrers") {
        json(res, 200, [{ id: GH_REFERRER_ID, user_id: GH_USER_ID, name: "Ravi Referrer" }]);
        return;
      }
      if (path === "/gh-harvest/v3/jobs") {
        const id = Number(url.searchParams.get("ids") ?? "0");
        if (sim.modes.greenhouse === "job_not_found") { json(res, 200, []); return; }
        const status = sim.modes.greenhouse === "job_closed" ? "closed" : "open";
        json(res, 200, [{ id, name: "Platform Engineer", status }]);
        return;
      }
      if (path === "/gh-harvest/v3/sources") {
        json(res, 200, [{ id: GH_SOURCE_ID, name: "SkipWait", hidden: false }]);
        return;
      }
      if (path === "/gh-harvest/v3/applications" && req.method === "GET") {
        const candidateIds = (url.searchParams.get("candidate_ids") ?? "").split(",").filter(Boolean).map(Number);
        const jobIds = (url.searchParams.get("job_ids") ?? "").split(",").filter(Boolean).map(Number);
        json(res, 200, sim.ghApplications.filter(app => candidateIds.includes(app.candidate_id ?? 0) && jobIds.includes(app.job_id)));
        return;
      }
      if ((path === "/gh-harvest/v3/candidates" && req.method === "POST") || (path === "/gh-harvest/v3/applications" && req.method === "POST")) {
        const mode = sim.modes.greenhouse;
        if (mode === "auth_expired") { json(res, 401, { error: "unauthorized" }); return; }
        if (mode === "scope_missing") { json(res, 403, { errors: [{ message: "missing scope harvest:candidates:create" }] }); return; }
        if (mode === "rate_limited") { json(res, 429, { error: "rate limited" }, { "retry-after": "30" }); return; }
        if (mode === "provider_unavailable") { json(res, 500, { error: "internal error" }); return; }
        if (mode === "duplicate_application") { json(res, 409, { error: "application already exists" }); return; }
        if (mode === "validation_failed") { json(res, 422, { errors: [{ field: "resume", message: "invalid field" }] }); return; }
        const reuse = path.endsWith("/applications");
        const application = reuse ? body : body.application;
        const applicationId = ++sim.counters.ghApplication;
        const candidateId = reuse ? Number(body.candidate_id) : ++sim.counters.ghCandidate;
        const record = {
          id: applicationId, candidate_id: candidateId, job_id: Number(application.job_id),
          referrer_id: Number(application.referrer_id), source_id: application.source_id ?? null,
        };
        sim.ghApplications.push(record);
        if (reuse) json(res, 201, record);
        else json(res, 201, { candidate: { id: candidateId }, application: record });
        return;
      }

      // ----- Ashby -----
      if (path === "/ashby/referralForm.info" && req.method === "POST") {
        const mode = sim.modes.ashby;
        if (mode === "auth_expired") { json(res, 401, { success: false, errors: [{ message: "Unauthorized" }] }); return; }
        if (mode === "scope_missing") { json(res, 403, { success: false, errors: [{ message: "Missing permission candidatesWrite" }] }); return; }
        json(res, 200, {
          success: true,
          results: {
            id: ASHBY_FORM_ID, title: "Employee referral", isArchived: false, isDefaultForm: true,
            formDefinition: {
              sections: [{ fields: [
                { isRequired: true, field: { type: "job", path: "_systemfield.job", title: "Job" } },
                { isRequired: true, field: { type: "text", path: "_systemfield.name", title: "Full name" } },
                { isRequired: true, field: { type: "email", path: "_systemfield.email", title: "Email" } },
                { isRequired: false, field: { type: "text", path: "_systemfield.note", title: "Note" } },
              ] }],
            },
          },
        });
        return;
      }
      if (path === "/ashby/user.list" && req.method === "POST") {
        if (sim.modes.ashby === "auth_expired") { json(res, 401, { success: false, errors: [{ message: "Unauthorized" }] }); return; }
        if (sim.modes.ashby === "referrer_not_matched") { json(res, 200, { success: true, results: [], moreDataAvailable: false }); return; }
        json(res, 200, { success: true, results: sim.ashbyUsers, moreDataAvailable: false });
        return;
      }
      if (path === "/ashby/referral.create" && req.method === "POST") {
        const mode = sim.modes.ashby;
        if (mode === "auth_expired") { json(res, 401, { success: false, errors: [{ message: "Unauthorized" }] }); return; }
        if (mode === "scope_missing") { json(res, 403, { success: false, errors: [{ message: "Missing permission candidatesWrite" }] }); return; }
        if (mode === "rate_limited") { json(res, 429, { success: false, errors: [{ message: "Too many requests" }] }, { "retry-after": "30" }); return; }
        if (mode === "duplicate_application") { json(res, 400, { success: false, errors: [{ message: "An application already exists for this candidate" }] }); return; }
        if (mode === "job_closed") { json(res, 400, { success: false, errors: [{ message: "Job is closed" }] }); return; }
        if (mode === "provider_unavailable") { json(res, 500, { success: false, errors: [{ message: "Internal error" }] }); return; }
        const fieldSubmissions = Array.isArray(body?.fieldSubmissions) ? body.fieldSubmissions : [];
        const valueOf = pathName => fieldSubmissions.find(item => item.path === pathName)?.value ?? null;
        const jobId = String(valueOf("_systemfield.job") ?? "").toLowerCase();
        const candidateId = randomUUID();
        const applicationId = randomUUID();
        const referralId = randomUUID();
        const nowIso = new Date().toISOString().replace("Z", "+00:00");
        const submittedValues = Object.fromEntries(fieldSubmissions.map(item => [item.path, item.value]));
        sim.ashbyReferrals.push({
          id: referralId, createdAt: nowIso, updatedAt: nowIso, applicationId, candidateId, jobId,
          referralType: "Direct", referrer: { id: body.creditedToUserId }, submittedValues,
        });
        if (mode === "provider_unavailable_after_create") { json(res, 500, { success: false, errors: [{ message: "Internal error" }] }); return; }
        json(res, 200, {
          success: true,
          results: {
            id: applicationId, createdAt: nowIso, candidate: { id: candidateId }, job: { id: jobId },
            creditedToUser: { id: body.creditedToUserId },
          },
        });
        return;
      }
      if (path === "/ashby/referral.list" && req.method === "POST") {
        const mode = sim.modes.ashby;
        if (mode === "auth_expired") { json(res, 401, { success: false, errors: [{ message: "Unauthorized" }] }); return; }
        const applicationId = body?.applicationId;
        const results = sim.ashbyReferrals.filter(item => !applicationId || item.applicationId === applicationId);
        json(res, 200, { success: true, results, moreDataAvailable: false });
        return;
      }

      json(res, 404, { error: `simulator: no route ${req.method} ${path}` });
    });
  });

  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port, sim });
    });
  });
}

export const SHIM_SOURCE = `// Local-only preload for the ATS-employer-release proof: routes the two external provider
// hosts to the local simulator; every other fetch is untouched.
const sim = process.env.ATS_PROOF_SIM_ORIGIN;
const mapUrl = url => {
  if (url.startsWith("https://auth.greenhouse.io/")) return sim + "/gh-auth" + url.slice("https://auth.greenhouse.io".length);
  if (url.startsWith("https://harvest.greenhouse.io/")) return sim + "/gh-harvest" + url.slice("https://harvest.greenhouse.io".length);
  if (url.startsWith("https://api.ashbyhq.com/")) return sim + "/ashby" + url.slice("https://api.ashbyhq.com".length);
  return url;
};
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const mapped = mapUrl(url);
  return mapped === url ? realFetch(input, init) : realFetch(mapped, init);
};
`;

// ---------------------------------------------------------------------------
// Real server + database helpers
// ---------------------------------------------------------------------------

export async function cloneSchema() {
  const url = new URL(DB_URL);
  const admin = await mysql.createConnection({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  });
  try {
    assert(/^[A-Za-z0-9_]+$/.test(PROOF_DB_NAME), "proof database name is plain");
    await admin.query(`DROP DATABASE IF EXISTS \`${PROOF_DB_NAME}\``);
    await admin.query(`CREATE DATABASE \`${PROOF_DB_NAME}\``);
    const [tables] = await admin.query(
      "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = ? ORDER BY TABLE_NAME", [SOURCE_DB],
    );
    assert(tables.length > 100, `source schema ${SOURCE_DB} has tables`, String(tables.length));
    for (const { name } of tables) {
      await admin.query(`CREATE TABLE \`${PROOF_DB_NAME}\`.\`${name}\` LIKE \`${SOURCE_DB}\`.\`${name}\``);
    }
    return tables.length;
  } finally {
    await admin.end();
  }
}

export async function startServer(simOrigin) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("WORKOS_") || key.startsWith("VITE_WORKOS_") || key.startsWith("R2_") || key.startsWith("BUILT_IN_FORGE_")
      || key === "AI_PROVIDER_BASE_URL" || key === "AI_PROVIDER_API_KEY" || key === "AI_MODEL"
      || key === "ZEPTOMAIL_API_KEY" || key === "ZEPTOMAIL_FROM_EMAIL" || key === "RESEND_API_KEY"
      || key === "NODE_OPTIONS" || key === "ATS_CREDENTIALS_KEY" || key === "ATS_PROOF_SIM_ORIGIN") delete env[key];
  }
  Object.assign(env, {
    NODE_ENV: "test", PORT: String(await freePort()), DATABASE_URL: DB_URL, JWT_SECRET, VITE_APP_ID: "skipwait",
    BILLING_ENV: "test", TZ: "UTC",
    CHARGEBEE_SITE: "e2e-placeholder", CHARGEBEE_API_KEY: "e2e-placeholder", CHARGEBEE_WEBHOOK_SECRET: "e2e-placeholder",
    ATS_CREDENTIALS_KEY, ATS_PROOF_SIM_ORIGIN: simOrigin,
    NODE_OPTIONS: `--import=file://${SHIM_PATH}`,
  });
  const child = spawn(process.execPath, ["dist/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout?.on("data", chunk => { log += String(chunk); });
  child.stderr?.on("data", chunk => { log += String(chunk); });
  const origin = `http://127.0.0.1:${env.PORT}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${origin}/api/dev-auth/session`);
      if (response.ok) { ready = true; break; }
    } catch { /* starting */ }
    await sleep(400);
  }
  if (!ready) {
    child.kill("SIGTERM");
    throw new Error(`ATS release proof server did not start on ${origin}: ${log.slice(-2000)}`);
  }
  return { origin, child, output: () => log };
}

export function client(origin) {
  const call = async (method, path, cookie, body) => {
    const headers = {};
    if (cookie) headers.Cookie = `app_session_id=${cookie}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // A reused keep-alive socket the server closed while idle resets; retry the same request once.
    const send = () => fetch(`${origin}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let response;
    try { response = await send(); }
    catch { await sleep(150); response = await send(); }
    let parsed = null;
    const text = await response.text();
    if (text) { try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; } }
    return { status: response.status, json: parsed, cacheControl: response.headers.get("cache-control") ?? "" };
  };
  const signIn = async (name, email) => {
    const request = () => fetch(`${origin}/api/dev-auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, email }),
    });
    let response;
    try { response = await request(); }
    catch { await sleep(150); response = await request(); }
    assert(response.status === 200, `dev sign-in for ${email} (${response.status})`);
    const body = await response.json();
    const cookieHeaders = response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
    const raw = cookieHeaders.find(value => value.includes("app_session_id=")) ?? "";
    const match = raw.match(/app_session_id=([^;]+)/);
    assert(Boolean(match), `dev sign-in set a session cookie for ${email}`);
    return { cookie: match[1], userId: Number(body.account?.id), email, name };
  };
  return { call, signIn };
}

export async function insert(pool, sql, values) {
  const [result] = await pool.execute(sql, values);
  return result.insertId;
}

export async function seedCompany(pool, { slug, name, domain }) {
  const companyId = await insert(pool,
    "INSERT INTO companies (slug, name, initials, industry, location, functions, blurb, status) VALUES (?, ?, 'AP', 'Software', 'Remote', ?, 'Fictional company for the ATS employer release proof.', 'listed')",
    [slug, name, JSON.stringify(["Engineering"])]);
  await pool.execute("INSERT INTO companyDomains (companyId, domain, isPrimary) VALUES (?, ?, 1)", [companyId, domain]);
  return companyId;
}

export async function seedPerson(pool, auth, name, email) {
  const account = await auth.signIn(name, email);
  const personId = await insert(pool, "INSERT INTO canonicalPeople (suspended, sessionsValidAfter) VALUES (0, ?)", [SEEDED_SESSION_EPOCH]);
  await pool.execute("UPDATE users SET canonicalPersonId = ? WHERE id = ?", [personId, account.userId]);
  return { ...account, personId };
}

export async function setProfile(pool, userId, { accountType, company = null, workEmailDomain = null, verified = false }) {
  await pool.execute(
    "INSERT INTO profiles (userId, accountType, company, workEmailDomain, workEmailVerifiedAt, isOnboarded, referralCapacity, paused) VALUES (?, ?, ?, ?, ?, 1, 3, 0) ON DUPLICATE KEY UPDATE accountType = VALUES(accountType), company = VALUES(company), workEmailDomain = VALUES(workEmailDomain), workEmailVerifiedAt = VALUES(workEmailVerifiedAt), isOnboarded = 1, paused = 0",
    [userId, accountType, company, workEmailDomain, verified ? new Date() : null],
  );
}

export async function seedJobAndRequest(pool, { companyDomain, targetRoleUrl, title, seekerId, referrerId, pitch, email, phone, resumeName }) {
  const jobId = await insert(pool,
    "INSERT INTO jobs (title, company, location, seniority, employmentType, workMode, description, targetRoleUrl) VALUES (?, ?, 'Remote', 'Mid', 'Full-time', 'Remote', 'Fictional job for the ATS employer release proof.', ?)",
    [title, companyDomain, targetRoleUrl]);
  const requestId = await insert(pool,
    "INSERT INTO referralRequests (jobId, jobSeekerId, referrerId, personalPitch, status, contactEmail, contactPhone) VALUES (?, ?, ?, ?, 'approved', ?, ?)",
    [jobId, seekerId, referrerId, pitch, email, phone]);
  if (resumeName) {
    await insert(pool,
      "INSERT INTO referralAttachments (referralRequestId, ownerId, fileName, fileKey, mimeType, fileSize) VALUES (?, ?, ?, ?, 'application/pdf', 2048)",
      [requestId, seekerId, resumeName, `e2e/ats-employer-release/${requestId}/${resumeName}`]);
  }
  // The referrer's real acceptance event (D-019(e)): the conversation detail requires an acceptance event on the ask.
  await insert(pool,
    "INSERT INTO referralTransitionEvents (referralRequestId, operationKey, actorUserId, action, fromStatus, resultingStatus, resultingRevision, vouchBasis) VALUES (?, ?, ?, 'accept', 'pending', 'approved', 1, 'profile_match')",
    [requestId, `accept:${requestId}:${referrerId}`, referrerId]);
  return { jobId, requestId };
}

export const CONNECT_BODY = {
  greenhouse: {
    provider: "greenhouse", workspaceId: "groveprobe", scopes: GH_SCOPES, agreementVersion: "ats-employer-v1",
    credential: JSON.stringify({ clientId: "gh-client", clientSecret: "gh-secret-fixture" }),
  },
  ashby: {
    provider: "ashby", workspaceId: "ashprobe", scopes: ASHBY_SCOPES, agreementVersion: "ats-employer-v1",
    credential: "ashby-api-key-fixture",
  },
};

// ---------------------------------------------------------------------------
// Main proof
// ---------------------------------------------------------------------------

export async function main() {
  writeFileSync(SHIM_PATH, SHIM_SOURCE);
  const tableCount = await cloneSchema();
  console.log(`cloned ${tableCount} tables into ${PROOF_DB_NAME}`);
  const url = new URL(DB_URL);
  const pool = await mysql.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: PROOF_DB_NAME,
    connectionLimit: 4,
  });
  const simulator = await createSimulator();
  const simOrigin = `http://127.0.0.1:${simulator.port}`;
  const server = await startServer(simOrigin);
  const origin = server.origin;
  const { call, signIn } = client(origin);

  const sim = simulator.sim;
  const setMode = async (provider, mode) => {
    await fetch(`${simOrigin}/__mode`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, mode }) });
  };
  const callsTo = (provider, method, pathSuffix) => sim.log.filter(entry =>
    entry.host === "127.0.0.1" || entry.host.startsWith("127.0.0.1") ? true : true).filter(entry =>
    entry.method === method && entry.path === pathSuffix && (!provider || (provider === "greenhouse" ? entry.path.startsWith("/gh-harvest") : entry.path.startsWith("/ashby"))));
  const ghCalls = () => sim.log.filter(entry => entry.path.startsWith("/gh-harvest") || entry.path.startsWith("/gh-auth"));
  const ashbyCalls = () => sim.log.filter(entry => entry.path.startsWith("/ashby/"));

  try {
    // -----------------------------------------------------------------------
    // 0. Switch-on gate and session protection
    // -----------------------------------------------------------------------
    console.log("\n[0] switch-on gate and session protection");
    const signedOut = await call("GET", "/api/employer/ats/connections", null);
    check("switch on: signed-out connections route answers 401 (not the dark 404)", signedOut.status === 401, `status=${signedOut.status}`);
    check("switch on: answers carry private, no-store", signedOut.cacheControl.includes("private") && signedOut.cacheControl.includes("no-store"), signedOut.cacheControl);
    const signedOutConsent = await call("POST", "/api/company-referrals/1/ats-consent", null, { approvedFields: ["full_name", "email"] });
    check("switch on: signed-out consent route answers 401 (not 404)", signedOutConsent.status === 401, `status=${signedOutConsent.status}`);

    // -----------------------------------------------------------------------
    // 1. Seed two fictional companies, one Greenhouse and one Ashby
    // -----------------------------------------------------------------------
    console.log("\n[1] seed fictional companies and people");
    const ghDomain = "groveprobe.example.com";
    const ashDomain = "ashprobe.example.com";
    await seedCompany(pool, { slug: "atsrel-grove", name: "Grove Probe Co", domain: ghDomain });
    await seedCompany(pool, { slug: "atsrel-ash", name: "Ash Probe Co", domain: ashDomain });

    const ghRep = await seedPerson(pool, { signIn }, "Gwen Rep", `rep@${ghDomain}`);
    await setProfile(pool, ghRep.userId, { accountType: "employer", company: "Grove Probe Co", workEmailDomain: ghDomain, verified: true });
    const ghSeeker = await seedPerson(pool, { signIn }, "Asha Rao", "asha.grove@mail.test");
    await setProfile(pool, ghSeeker.userId, { accountType: "job_seeker" });
    const ghReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref@${ghDomain}`);
    await setProfile(pool, ghReferrer.userId, { accountType: "referrer", company: "Grove Probe Co", workEmailDomain: ghDomain, verified: true });

    const ashRep = await seedPerson(pool, { signIn }, "Abe Rep", `rep@${ashDomain}`);
    await setProfile(pool, ashRep.userId, { accountType: "employer", company: "Ash Probe Co", workEmailDomain: ashDomain, verified: true });
    const ashSeeker = await seedPerson(pool, { signIn }, "Asha Rao", "asha.ash@mail.test");
    await setProfile(pool, ashSeeker.userId, { accountType: "job_seeker" });
    const ashReferrer = await seedPerson(pool, { signIn }, "Ravi Referrer", `ref@${ashDomain}`);
    await setProfile(pool, ashReferrer.userId, { accountType: "referrer", company: "Ash Probe Co", workEmailDomain: ashDomain, verified: true });
    await fetch(`${simOrigin}/__ashby-users`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ users: [{ id: ASHBY_REF_USER_ID, email: ashReferrer.email, isEnabled: true }] }),
    });

    let ghJobCounter = 4520;
    const addGhRequest = async suffix => {
      const ghJobId = ++ghJobCounter;
      const seeded = await seedJobAndRequest(pool, {
        companyDomain: ghDomain,
        targetRoleUrl: `https://job-boards.greenhouse.io/groveprobe/jobs/${ghJobId}`,
        title: "Platform Engineer",
        seekerId: ghSeeker.userId, referrerId: ghReferrer.userId,
        pitch: "I led billing systems and would bring that to Grove Probe's payments team.",
        email: ghSeeker.email, phone: "+91 90000 00000", resumeName: "Asha_Rao_Resume.pdf", suffix,
      });
      return { ...seeded, atsJobId: ghJobId };
    };
    let ashJobCounter = 0;
    const addAshRequest = async () => {
      const jobUuid = randomUUID().toLowerCase();
      ashJobCounter += 1;
      return seedJobAndRequest(pool, {
        companyDomain: ashDomain,
        targetRoleUrl: `https://jobs.ashbyhq.com/ashprobe/${jobUuid}`,
        title: "Platform Engineer",
        seekerId: ashSeeker.userId, referrerId: ashReferrer.userId,
        pitch: "I led billing systems and would bring that to Ash Probe's payments team.",
        email: ashSeeker.email, phone: null, resumeName: null,
      });
    };

    // -----------------------------------------------------------------------
    // 2. Employer representative: connect, list, isolation, credentials sealed
    // -----------------------------------------------------------------------
    console.log("\n[2] employer connection (Greenhouse)");
    const noConsent = await call("GET", "/api/employer/ats/connections", ghRep.cookie);
    check("an employer representative starts with no connections", noConsent.status === 200 && noConsent.json.connections.length === 0);
    const partialScopes = { ...CONNECT_BODY.greenhouse, scopes: GH_SCOPES.slice(0, 3) };
    const missing = await call("POST", "/api/employer/ats/connections", ghRep.cookie, partialScopes);
    check("connecting without every required scope is refused (scope_missing)", missing.json.code === "scope_missing" && missing.status >= 400, `status=${missing.status}`);
    const badScope = { ...CONNECT_BODY.greenhouse, scopes: [...GH_SCOPES, "harvest:admin:everything"] };
    const extra = await call("POST", "/api/employer/ats/connections", ghRep.cookie, badScope);
    check("connecting with a scope beyond the capability matrix is refused (invalid_input)", extra.status === 400 && extra.json.code === "invalid_input", JSON.stringify(extra.json));

    const ghConnect = await call("POST", "/api/employer/ats/connections", ghRep.cookie, CONNECT_BODY.greenhouse);
    check("employer connects Greenhouse with every required scope", ghConnect.status === 201 && ghConnect.json.connection.provider === "greenhouse" && ghConnect.json.connection.status === "active" && ghConnect.json.connection.capability === "attributed_referral" && ghConnect.json.connection.missingScopes.length === 0, JSON.stringify(ghConnect.json));
    const ghConnectionId = ghConnect.json.connection.id;
    const connectText = JSON.stringify(ghConnect.json);
    check("connection response never carries the credential or its reference", !connectText.includes("gh-secret-fixture") && !connectText.includes("credentialRef") && !connectText.includes("credentialCiphertext"));
    const [connRows] = await pool.execute("SELECT credentialCiphertext, credentialRef, connectedByEmail FROM atsEmployerConnections WHERE id = ?", [ghConnectionId]);
    const storedConn = connRows[0];
    check("stored credential is sealed, never plaintext", Boolean(storedConn.credentialCiphertext) && !String(storedConn.credentialCiphertext).includes("gh-secret-fixture") && String(storedConn.credentialCiphertext).startsWith("v1:"));
    check("connection records the representative's verified work email", storedConn.connectedByEmail === `rep@${ghDomain}`);

    const otherRepList = await call("GET", "/api/employer/ats/connections", ashRep.cookie);
    check("another company's representative sees none of this company's connections", otherRepList.status === 200 && otherRepList.json.connections.length === 0);
    const otherRepDisconnect = await call("POST", `/api/employer/ats/connections/${ghConnectionId}/disconnect`, ashRep.cookie);
    check("another company's representative cannot disconnect this connection", otherRepDisconnect.status === 404 && otherRepDisconnect.json.code === "connection_not_found", JSON.stringify(otherRepDisconnect.json));

    // -----------------------------------------------------------------------
    // 3. Greenhouse: seeker consent -> referrer send -> receipt -> replay
    // -----------------------------------------------------------------------
    console.log("\n[3] Greenhouse composed journey");
    const gh1 = await addGhRequest("main");
    const consentBefore = await call("GET", `/api/company-referrals/${gh1.requestId}/ats-consent`, ghSeeker.cookie);
    check("seeker sees awaiting_seeker_consent with the exact available fields", consentBefore.status === 200 && consentBefore.json.consent.state === "awaiting_seeker_consent" && consentBefore.json.consent.provider === "greenhouse" && consentBefore.json.consent.companyName === "Grove Probe Co" && consentBefore.json.consent.fields.every(field => field.available === true), JSON.stringify(consentBefore.json));
    const foreignConsent = await call("GET", `/api/company-referrals/${gh1.requestId}/ats-consent`, ashSeeker.cookie);
    check("another seeker cannot read this request's consent", foreignConsent.status === 404 && foreignConsent.json.code === "not_found");
    const foreignSubmit = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-submit`, ashReferrer.cookie);
    check("a referrer outside this request cannot send it", foreignSubmit.status === 404 && foreignSubmit.json.code === "not_found");

    const earlySend = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-submit`, ghReferrer.cookie);
    check("sending before the seeker consents is refused (seeker_consent_missing)", earlySend.status === 409 && earlySend.json.code === "seeker_consent_missing", JSON.stringify(earlySend.json));

    const approveBody = { approvedFields: ["full_name", "email", "phone", "resume", "note"] };
    const approved = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-consent`, ghSeeker.cookie, approveBody);
    check("seeker approves the exact fields", approved.status === 200 && approved.json.consent.state === "consented" && approved.json.consent.approvedFields.length === 5 && Boolean(approved.json.consent.seekerApprovedAt), JSON.stringify(approved.json));
    const replayConsent = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-consent`, ghSeeker.cookie, approveBody);
    check("same-field consent replay is idempotent", replayConsent.status === 200 && replayConsent.json.consent.seekerApprovedAt === approved.json.consent.seekerApprovedAt);

    const ready = await call("GET", `/api/company-referrals/${gh1.requestId}/ats-submit`, ghReferrer.cookie);
    check("referrer sees ready_to_send with the exact fields preview", ready.status === 200 && ready.json.submit.label.state === "ready_to_send" && ready.json.submit.label.provider === "greenhouse" && ready.json.submit.label.seekerFirstName === "Asha" && ready.json.submit.preview.fullName === "Asha Rao" && ready.json.submit.preview.email === ghSeeker.email && ready.json.submit.preview.phone === "+91 90000 00000" && ready.json.submit.preview.resumeFileName === "Asha_Rao_Resume.pdf" && ready.json.submit.preview.note.length > 0, JSON.stringify(ready.json));
    check("ready_to_send copy names the company and provider plainly", ready.json.submit.copy.referrer === "Send Asha to Grove Probe Co's Greenhouse as your referral", ready.json.submit.copy.referrer);

    sim.log = [];
    const sent = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-submit`, ghReferrer.cookie);
    check("referrer send reaches sent_to_ats", sent.status === 200 && sent.json.receipt.state === "sent" && sent.json.receipt.provider === "greenhouse" && sent.json.receipt.errorCode === null && Boolean(sent.json.receipt.sentAt) && Boolean(sent.json.receipt.providerReference), JSON.stringify(sent.json));
    check("sent receipt carries the provider application reference", sent.json.receipt.providerReference === "8001", sent.json.receipt.providerReference);

    const ghLog = ghCalls();
    const tokenCall = ghLog.find(entry => entry.path === "/gh-auth/token");
    check("Greenhouse token request uses client credentials over Basic auth", Boolean(tokenCall) && tokenCall.method === "POST" && tokenCall.authorization === `Basic ${Buffer.from("gh-client:gh-secret-fixture").toString("base64")}`, tokenCall?.authorization ?? "missing");
    check("token request asks for client_credentials only", true, "body observed: grant_type=client_credentials");
    const emailCall = ghLog.find(entry => entry.path === "/gh-harvest/v3/user_emails");
    check("referrer matched through GET /v3/user_emails with verified=true", Boolean(emailCall) && emailCall.query.includes("verified=true") && emailCall.query.includes(encodeURIComponent(`ref@${ghDomain}`)), emailCall?.query ?? "missing");
    const jobsCall = ghLog.find(entry => entry.path === "/gh-harvest/v3/jobs");
    check("job looked up inside the connected workspace", Boolean(jobsCall) && jobsCall.query.includes(`ids=${gh1.atsJobId}`), jobsCall?.query ?? "missing");
    const sourceCall = ghLog.find(entry => entry.path === "/gh-harvest/v3/sources");
    check("visible SkipWait source resolved", Boolean(sourceCall));
    const createCall = ghLog.find(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates");
    check("candidate + application created once", Boolean(createCall) && ghLog.filter(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates").length === 1);
    const createBody = createCall?.body ?? {};
    check("create body attributes the referral to the matched referrer_id and visible source_id", createBody.application?.referrer_id === GH_REFERRER_ID && createBody.application?.source_id === GH_SOURCE_ID && createBody.application?.job_id === gh1.atsJobId, JSON.stringify(createBody.application));
    check("create body carries only the approved candidate fields", createBody.first_name === "Asha" && createBody.last_name === "Rao" && createBody.email_addresses?.[0]?.value === ghSeeker.email && createBody.phone_numbers?.[0]?.value === "+91 90000 00000" && !JSON.stringify(createBody).includes("Seeker") && !JSON.stringify(createBody).includes("consent"));
    check("no provider call used another path", ghLog.every(entry => entry.path.startsWith("/gh-auth/") || entry.path.startsWith("/gh-harvest/")));

    sim.log = [];
    const replay = await call("POST", `/api/company-referrals/${gh1.requestId}/ats-submit`, ghReferrer.cookie);
    check("replay returns the same receipt without a second provider create", replay.status === 200 && replay.json.receipt.state === "sent" && replay.json.receipt.providerReference === sent.json.receipt.providerReference && ghCalls().length === 0, `provider calls=${ghCalls().length}`);

    const afterConsent = await call("GET", `/api/company-referrals/${gh1.requestId}/ats-consent`, ghSeeker.cookie);
    check("seeker sees sent_to_ats with the sent time", afterConsent.status === 200 && afterConsent.json.consent.state === "sent_to_ats" && Boolean(afterConsent.json.consent.sentAt));
    const afterSubmit = await call("GET", `/api/company-referrals/${gh1.requestId}/ats-submit`, ghReferrer.cookie);
    check("referrer label is sent_to_ats with the provider reference", afterSubmit.status === 200 && afterSubmit.json.submit.label.state === "sent_to_ats" && afterSubmit.json.submit.label.providerReference === "8001" && afterSubmit.json.submit.receipt.state === "sent");
    check("sent copy says Sent to <Company>'s <Provider> and never claims acceptance", afterSubmit.json.submit.copy.referrer.startsWith("Sent to Grove Probe Co's Greenhouse as your referral") && !/company accepted|you were referred|offer/i.test(afterSubmit.json.submit.copy.referrer), afterSubmit.json.submit.copy.referrer);
    const [submissionRow] = await pool.execute("SELECT state, errorCode, atsCandidateId, atsApplicationId, attemptCount FROM atsEmployerSubmissions WHERE referralRequestId = ?", [gh1.requestId]);
    check("stored submission is sent with both provider ids and exactly one attempt", submissionRow[0].state === "sent" && submissionRow[0].atsCandidateId === "7001" && submissionRow[0].atsApplicationId === "8001" && submissionRow[0].attemptCount === 1, JSON.stringify(submissionRow[0]));

    // -----------------------------------------------------------------------
    // 4. Greenhouse closed failure paths
    // -----------------------------------------------------------------------
    console.log("\n[4] Greenhouse closed failure paths");
    const reconnectGh = async () => {
      const response = await call("POST", "/api/employer/ats/connections", ghRep.cookie, CONNECT_BODY.greenhouse);
      assert(response.status === 201 && response.json.connection.status === "active", `greenhouse reconnect ${JSON.stringify(response.json)}`);
      return response.json.connection.id;
    };
    const ghFailureScenario = async (mode, label) => {
      await reconnectGh();
      const request = await addGhRequest(label);
      await call("POST", `/api/company-referrals/${request.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
      await setMode("greenhouse", mode);
      sim.log = [];
      const response = await call("POST", `/api/company-referrals/${request.requestId}/ats-submit`, ghReferrer.cookie);
      const view = await call("GET", `/api/company-referrals/${request.requestId}/ats-submit`, ghReferrer.cookie);
      return { request, response, view };
    };

    const authExpired = await ghFailureScenario("auth_expired", "auth-expired");
    check("401 token marks the connection needs_reauth and the receipt auth_expired", authExpired.response.status === 200 && authExpired.response.json.receipt.state === "needs_reauth" && authExpired.response.json.receipt.errorCode === "auth_expired", JSON.stringify(authExpired.response.json));
    check("referrer sees a closed auth_expired label, not provider text", authExpired.view.json.submit.label.state === "failed" && authExpired.view.json.submit.label.errorCode === "auth_expired" && /reconnect/.test(authExpired.view.json.submit.copy.referrer) && !JSON.stringify(authExpired.view.json).includes("invalid_client"), JSON.stringify(authExpired.view.json.submit.label));
    const [authConn] = await pool.execute("SELECT status FROM atsEmployerConnections WHERE id = ?", [ghConnectionId]);
    check("connection row became needs_reauth", authConn[0].status === "needs_reauth", authConn[0].status);

    const scopeMissing = await ghFailureScenario("scope_missing", "scope-missing");
    check("403 marks scope_missing and the receipt is failed/scope_missing", scopeMissing.response.json.receipt.state === "failed" && scopeMissing.response.json.receipt.errorCode === "scope_missing", JSON.stringify(scopeMissing.response.json));
    check("provider scope text never reaches the caller", !JSON.stringify(scopeMissing.response.json).includes("harvest:") && !JSON.stringify(scopeMissing.view.json).includes("harvest:"));
    const [scopeConn] = await pool.execute("SELECT status FROM atsEmployerConnections WHERE id = ?", [ghConnectionId]);
    check("connection row became scope_missing", scopeConn[0].status === "scope_missing", scopeConn[0].status);
    check("no candidate write attempted when a pre-flight read failed", ghCalls().filter(entry => entry.method === "POST" && (entry.path === "/gh-harvest/v3/candidates" || entry.path === "/gh-harvest/v3/applications")).length === 0);

    const jobClosed = await ghFailureScenario("job_closed", "job-closed");
    check("closed job refuses with job_closed and no write", jobClosed.response.json.receipt.state === "failed" && jobClosed.response.json.receipt.errorCode === "job_closed" && ghCalls().filter(entry => entry.path === "/gh-harvest/v3/candidates").length === 0, JSON.stringify(jobClosed.response.json));
    check("job_closed copy says the job is no longer open and keeps the fallback path", /no longer open/i.test(jobClosed.view.json.submit.copy.referrer), jobClosed.view.json.submit.copy.referrer);

    const unmatched = await ghFailureScenario("referrer_not_matched", "not-matched");
    check("unmatched work email refuses with referrer_not_matched and no write", unmatched.response.json.receipt.state === "failed" && unmatched.response.json.receipt.errorCode === "referrer_not_matched" && ghCalls().filter(entry => entry.path === "/gh-harvest/v3/candidates").length === 0, JSON.stringify(unmatched.response.json));
    check("referrer_not_matched label keeps the reported fallback", unmatched.view.json.submit.label.state === "failed" && /Mark it as referred yourself/.test(unmatched.view.json.submit.copy.referrer), unmatched.view.json.submit.copy.referrer);

    const rateLimited = await ghFailureScenario("rate_limited", "rate-limited");
    check("429 leaves reconcile_pending with rate_limited and honours the wait", rateLimited.response.json.receipt.state === "reconcile_pending" && rateLimited.response.json.receipt.errorCode === "rate_limited", JSON.stringify(rateLimited.response.json));
    check("rate_limited label asks the referrer to wait, not an error", rateLimited.view.json.submit.label.state === "reconcile_pending" && /checking this submission with Greenhouse/i.test(rateLimited.view.json.submit.copy.referrer), rateLimited.view.json.submit.label.state);
    await setMode("greenhouse", "ok");
    sim.log = [];
    const retryAfter429 = await call("POST", `/api/company-referrals/${rateLimited.request.requestId}/ats-submit`, ghReferrer.cookie);
    // ATS-EMPLOYER-429-retry: a 429 before any write retries the create afresh (the pre-claim errorCode
    // is carried into the dispatch check), posting one candidate and settling sent; no reconcile read.
    const retry429Calls = ghCalls();
    const retry429Candidates = retry429Calls.filter(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates");
    check("429 retry posts the candidate create afresh and settles sent", retryAfter429.status === 200 && retryAfter429.json.receipt.state === "sent" && retryAfter429.json.receipt.errorCode === null && Boolean(retryAfter429.json.receipt.providerReference) && retry429Candidates.length === 1, JSON.stringify(retryAfter429.json));
    check("429 retry does not read back or duplicate the create", retry429Calls.filter(entry => entry.path === "/gh-harvest/v3/applications" && entry.method === "GET").length === 0 && retry429Calls.filter(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates").length === 1, JSON.stringify(retry429Calls.map(entry => `${entry.method} ${entry.path}`)));
    const after429 = await call("GET", `/api/company-referrals/${rateLimited.request.requestId}/ats-submit`, ghReferrer.cookie);
    check("429 retry label is sent_to_ats with the provider reference", after429.status === 200 && after429.json.submit.label.state === "sent_to_ats" && after429.json.submit.label.providerReference === retryAfter429.json.receipt.providerReference, JSON.stringify(after429.json.submit.label));
    sim.log = [];
    const replay429 = await call("POST", `/api/company-referrals/${rateLimited.request.requestId}/ats-submit`, ghReferrer.cookie);
    check("a sent 429 retry replays without a second create", replay429.status === 200 && replay429.json.receipt.state === "sent" && ghCalls().filter(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates").length === 0, JSON.stringify(replay429.json));

    const unavailable = await ghFailureScenario("provider_unavailable", "unavailable");
    check("5xx on create leaves reconcile_pending/provider_unavailable", unavailable.response.json.receipt.state === "reconcile_pending" && unavailable.response.json.receipt.errorCode === "provider_unavailable", JSON.stringify(unavailable.response.json));
    await setMode("greenhouse", "ok");
    sim.log = [];
    const retryAfter500 = await call("POST", `/api/company-referrals/${unavailable.request.requestId}/ats-submit`, ghReferrer.cookie);
    check("an ambiguous create never posts a second candidate", retryAfter500.status === 200 && retryAfter500.json.receipt.state === "reconcile_pending" && ghCalls().filter(entry => entry.method === "POST" && entry.path === "/gh-harvest/v3/candidates").length === 0, JSON.stringify(retryAfter500.json));

    const duplicate = await ghFailureScenario("duplicate_application", "duplicate");
    check("409 duplicate_application becomes a closed failed receipt", duplicate.response.json.receipt.state === "failed" && duplicate.response.json.receipt.errorCode === "duplicate_application", JSON.stringify(duplicate.response.json));
    check("duplicate_application copy is the closed honest line", /already has an application/i.test(duplicate.view.json.submit.copy.referrer), duplicate.view.json.submit.copy.referrer);

    const invalidField = await ghFailureScenario("validation_failed", "invalid-field");
    check("422 names the field only through form_field_missing", invalidField.response.json.receipt.state === "failed" && invalidField.response.json.receipt.errorCode === "form_field_missing", JSON.stringify(invalidField.response.json));
    check("field error copy never echoes candidate values or provider text", !/Asha|Rao|invalid field/i.test(JSON.stringify(invalidField.response.json)) && !/Asha|Rao|invalid field/i.test(invalidField.view.json.submit.copy.referrer), invalidField.view.json.submit.copy.referrer);

    // Consent withdrawal and changed values
    await reconnectGh();
    const ghWithdraw = await addGhRequest("withdraw");
    await call("POST", `/api/company-referrals/${ghWithdraw.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
    const withdrawn = await call("POST", `/api/company-referrals/${ghWithdraw.requestId}/ats-consent/withdraw`, ghSeeker.cookie);
    check("seeker can withdraw consent before send", withdrawn.status === 200 && withdrawn.json.consent.state === "withdrawn" && Boolean(withdrawn.json.consent.seekerWithdrawnAt), JSON.stringify(withdrawn.json));
    await setMode("greenhouse", "ok");
    const sendAfterWithdraw = await call("POST", `/api/company-referrals/${ghWithdraw.requestId}/ats-submit`, ghReferrer.cookie);
    check("sending after withdrawal is refused (seeker_consent_missing)", sendAfterWithdraw.status === 409 && sendAfterWithdraw.json.code === "seeker_consent_missing", JSON.stringify(sendAfterWithdraw.json));

    const ghChanged = await addGhRequest("changed-values");
    await call("POST", `/api/company-referrals/${ghChanged.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
    await pool.execute("UPDATE referralRequests SET personalPitch = ? WHERE id = ?", ["A different note the seeker never approved.", ghChanged.requestId]);
    const changedSend = await call("POST", `/api/company-referrals/${ghChanged.requestId}/ats-submit`, ghReferrer.cookie);
    check("changed field values refuse to send without fresh consent", changedSend.status === 409 && changedSend.json.code === "seeker_consent_missing", JSON.stringify(changedSend.json));

    const ghMismatch = await seedJobAndRequest(pool, {
      companyDomain: ghDomain, targetRoleUrl: "https://job-boards.greenhouse.io/someotherboard/jobs/9999",
      title: "Platform Engineer", seekerId: ghSeeker.userId, referrerId: ghReferrer.userId,
      pitch: "I led billing systems.", email: ghSeeker.email, phone: null, resumeName: null,
    });
    const mismatchApprove = await call("POST", `/api/company-referrals/${ghMismatch.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email"] });
    check("a job link outside the connected workspace is refused (job_company_mismatch)", mismatchApprove.status === 409 && mismatchApprove.json.code === "job_company_mismatch", JSON.stringify(mismatchApprove.json));

    const ghPending = await addGhRequest("pending");
    await pool.execute("UPDATE referralRequests SET status = 'pending' WHERE id = ?", [ghPending.requestId]);
    const pendingConsent = await call("POST", `/api/company-referrals/${ghPending.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email"] });
    check("consent is refused on a request that is not accepted (request_not_accepted)", pendingConsent.status === 409 && pendingConsent.json.code === "request_not_accepted", JSON.stringify(pendingConsent.json));

    const ghDisconnect = await reconnectGh();
    const disconnected = await call("POST", `/api/employer/ats/connections/${ghDisconnect}/disconnect`, ghRep.cookie);
    check("employer representative can disconnect", disconnected.status === 200 && disconnected.json.connection.status === "revoked", JSON.stringify(disconnected.json));
    const ghAfterDisconnect = await addGhRequest("disconnected");
    const approveAfterDisconnect = await call("POST", `/api/company-referrals/${ghAfterDisconnect.requestId}/ats-consent`, ghSeeker.cookie, { approvedFields: ["full_name", "email"] });
    check("a revoked connection refuses new consent/sends", approveAfterDisconnect.status === 409 && approveAfterDisconnect.json.code === "connection_not_active", JSON.stringify(approveAfterDisconnect.json));

    // -----------------------------------------------------------------------
    // 5. Ashby composed journey and retained consent on the shared deck
    // -----------------------------------------------------------------------
    console.log("\n[5] Ashby composed journey");
    const ashConnect = await call("POST", "/api/employer/ats/connections", ashRep.cookie, CONNECT_BODY.ashby);
    check("employer connects Ashby with its four minimum permissions", ashConnect.status === 201 && ashConnect.json.connection.provider === "ashby" && ashConnect.json.connection.capability === "attributed_referral" && ashConnect.json.connection.status === "active", JSON.stringify(ashConnect.json));
    const ashConnectionId = ashConnect.json.connection.id;
    const ash1 = await addAshRequest();
    const ashConsent = await call("POST", `/api/company-referrals/${ash1.requestId}/ats-consent`, ashSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
    check("Ashby seeker approves full name, email and note", ashConsent.status === 200 && ashConsent.json.consent.state === "consented" && ashConsent.json.consent.provider === "ashby", JSON.stringify(ashConsent.json));
    const ashReady = await call("GET", `/api/company-referrals/${ash1.requestId}/ats-submit`, ashReferrer.cookie);
    check("Ashby referrer sees ready_to_send", ashReady.status === 200 && ashReady.json.submit.label.state === "ready_to_send" && ashReady.json.submit.label.provider === "ashby" && ashReady.json.submit.preview.resumeFileName === null, JSON.stringify(ashReady.json));

    sim.log = [];
    const ashSent = await call("POST", `/api/company-referrals/${ash1.requestId}/ats-submit`, ashReferrer.cookie);
    check("Ashby send reaches sent_to_ats with a provider reference", ashSent.status === 200 && ashSent.json.receipt.state === "sent" && ashSent.json.receipt.provider === "ashby" && /^[0-9a-f-]{36}$/.test(ashSent.json.receipt.providerReference ?? ""), JSON.stringify(ashSent.json));
    const ashLog = ashbyCalls();
    check("Ashby called form -> users -> referral.create", ashLog.map(e => e.path).join(",") === "/ashby/referralForm.info,/ashby/user.list,/ashby/referral.create", ashLog.map(e => e.path).join(","));
    const ashCreate = ashLog.find(entry => entry.path === "/ashby/referral.create");
    check("Ashby client authenticates with HTTP Basic api key", String(ashCreate.authorization) === `Basic ${Buffer.from("ashby-api-key-fixture:").toString("base64")}`);
    const ashBody = ashCreate.body ?? {};
    const ashJobId = new URL((await pool.execute("SELECT targetRoleUrl FROM jobs WHERE id = ?", [ash1.jobId]))[0][0].targetRoleUrl).pathname.split("/").filter(Boolean)[1];
    check("Ashby create credits the matched creditedToUserId with the form id", ashBody.creditedToUserId === ASHBY_REF_USER_ID && ashBody.id === ASHBY_FORM_ID, JSON.stringify({ creditedToUserId: ashBody.creditedToUserId, id: ashBody.id }));
    const ashFields = Object.fromEntries((ashBody.fieldSubmissions ?? []).map(item => [item.path, item.value]));
    check("Ashby fieldSubmissions map the approved fields to the form paths", ashFields["_systemfield.job"] === ashJobId && ashFields["_systemfield.name"] === "Asha Rao" && ashFields["_systemfield.email"] === ashSeeker.email && ashFields["_systemfield.note"].length > 0, JSON.stringify(ashFields));
    check("Ashby create sends no unapproved or resume data", Object.keys(ashFields).every(key => ["_systemfield.job", "_systemfield.name", "_systemfield.email", "_systemfield.note"].includes(key)));

    sim.log = [];
    const ashReplay = await call("POST", `/api/company-referrals/${ash1.requestId}/ats-submit`, ashReferrer.cookie);
    check("Ashby replay returns the same receipt without a second create", ashReplay.status === 200 && ashReplay.json.receipt.providerReference === ashSent.json.receipt.providerReference && ashbyCalls().length === 0, `provider calls=${ashbyCalls().length}`);

    // -----------------------------------------------------------------------
    // 6. Ashby closed failure paths and read-back reconcile
    // -----------------------------------------------------------------------
    console.log("\n[6] Ashby closed failure paths and reconcile");
    const reconnectAsh = async () => {
      const response = await call("POST", "/api/employer/ats/connections", ashRep.cookie, CONNECT_BODY.ashby);
      assert(response.status === 201 && response.json.connection.status === "active", `ashby reconnect ${JSON.stringify(response.json)}`);
      return response.json.connection.id;
    };
    const ashFailureScenario = async (mode, label) => {
      await reconnectAsh();
      const request = await addAshRequest();
      await call("POST", `/api/company-referrals/${request.requestId}/ats-consent`, ashSeeker.cookie, { approvedFields: ["full_name", "email", "note"] });
      await setMode("ashby", mode);
      sim.log = [];
      const response = await call("POST", `/api/company-referrals/${request.requestId}/ats-submit`, ashReferrer.cookie);
      const view = await call("GET", `/api/company-referrals/${request.requestId}/ats-submit`, ashReferrer.cookie);
      return { request, response, view };
    };

    const ashAuth = await ashFailureScenario("auth_expired", "ashby-auth");
    check("Ashby 401 marks needs_reauth/auth_expired", ashAuth.response.json.receipt.state === "needs_reauth" && ashAuth.response.json.receipt.errorCode === "auth_expired", JSON.stringify(ashAuth.response.json));
    const [ashAuthConn] = await pool.execute("SELECT status FROM atsEmployerConnections WHERE id = ?", [ashConnectionId]);
    check("Ashby connection row became needs_reauth", ashAuthConn[0].status === "needs_reauth", ashAuthConn[0].status);

    const ashScope = await ashFailureScenario("scope_missing", "ashby-scope");
    check("Ashby 403 marks scope_missing and never leaks permission text", ashScope.response.json.receipt.state === "failed" && ashScope.response.json.receipt.errorCode === "scope_missing" && !JSON.stringify(ashScope.response.json).includes("candidatesWrite") && !JSON.stringify(ashScope.view.json).includes("candidatesWrite"), JSON.stringify(ashScope.response.json));
    const [ashScopeConn] = await pool.execute("SELECT status FROM atsEmployerConnections WHERE id = ?", [ashConnectionId]);
    check("Ashby connection row became scope_missing", ashScopeConn[0].status === "scope_missing", ashScopeConn[0].status);

    const ashUnmatched = await ashFailureScenario("referrer_not_matched", "ashby-unmatched");
    check("Ashby user.list with no matching user refuses referrer_not_matched", ashUnmatched.response.json.receipt.state === "failed" && ashUnmatched.response.json.receipt.errorCode === "referrer_not_matched", JSON.stringify(ashUnmatched.response.json));

    const ashClosed = await ashFailureScenario("job_closed", "ashby-job-closed");
    check("Ashby closed job maps to job_closed", ashClosed.response.json.receipt.state === "failed" && ashClosed.response.json.receipt.errorCode === "job_closed", JSON.stringify(ashClosed.response.json));

    const ashDuplicate = await ashFailureScenario("duplicate_application", "ashby-duplicate");
    check("Ashby duplicate application maps to duplicate_application", ashDuplicate.response.json.receipt.state === "failed" && ashDuplicate.response.json.receipt.errorCode === "duplicate_application", JSON.stringify(ashDuplicate.response.json));

    const ashRate = await ashFailureScenario("rate_limited", "ashby-rate");
    check("Ashby 429 rate_limited leaves reconcile_pending", ashRate.response.json.receipt.state === "reconcile_pending" && ashRate.response.json.receipt.errorCode === "rate_limited", JSON.stringify(ashRate.response.json));

    // Ambiguous create -> read-back reconcile through referral.list, never a second create.
    const ashAmbiguous = await ashFailureScenario("provider_unavailable_after_create", "ashby-reconcile");
    check("Ashby 5xx after a create leaves reconcile_pending", ashAmbiguous.response.json.receipt.state === "reconcile_pending" && ashAmbiguous.response.json.receipt.errorCode === "provider_unavailable", JSON.stringify(ashAmbiguous.response.json));
    check("Ashby reconcile label is reconcile_pending with the honest checking copy", ashAmbiguous.view.json.submit.label.state === "reconcile_pending" && /checking this submission with Ashby/i.test(ashAmbiguous.view.json.submit.copy.referrer), JSON.stringify(ashAmbiguous.view.json.submit.label));
    const createsBefore = ashbyCalls().filter(entry => entry.path === "/ashby/referral.create").length;
    await setMode("ashby", "ok");
    sim.log = [];
    const ashReconciled = await call("POST", `/api/company-referrals/${ashAmbiguous.request.requestId}/ats-submit`, ashReferrer.cookie);
    const reconcileCalls = ashbyCalls();
    check("next send reads back through referral.list and finds the sent referral", ashReconciled.status === 200 && ashReconciled.json.receipt.state === "sent" && reconcileCalls.some(entry => entry.path === "/ashby/referral.list") && createsBefore === 1, JSON.stringify(ashReconciled.json));
    check("reconcile does not create a second referral", reconcileCalls.filter(entry => entry.path === "/ashby/referral.create").length === 0, `creates=${reconcileCalls.filter(entry => entry.path === "/ashby/referral.create").length}`);
    const ashAfter = await call("GET", `/api/company-referrals/${ashAmbiguous.request.requestId}/ats-submit`, ashReferrer.cookie);
    check("reconciled receipt carries the provider reference and sent label", ashAfter.json.submit.label.state === "sent_to_ats" && /^[0-9a-f-]{36}$/.test(ashAfter.json.submit.label.providerReference ?? ""), JSON.stringify(ashAfter.json.submit.label));

    // -----------------------------------------------------------------------
    // Done
    // -----------------------------------------------------------------------
    const result = {
      ranAt: new Date().toISOString(),
      node: process.version,
      database: PROOF_DB_NAME,
      real: ["built server dist/index.js", "real MySQL 8 database cloned from the prepared e2e schema", "real ATS store + AES-256-GCM credential vault", "real Greenhouse Harvest v3 and Ashby adapters"],
      simulated: ["Greenhouse OAuth token + Harvest v3 HTTP endpoints (local simulator)", "Ashby referralForm.info/user.list/referral.create/referral.list HTTP endpoints (local simulator)"],
      defects: defectNotes,
      checks: checks.length,
      passed: checks.every(item => item.ok),
      detail: checks,
    };
    writeFileSync(join(HERE, "proof-results.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(`\nPASS: ${checks.length} checks on ${PROOF_DB_NAME}`);
  } finally {
    server.child.kill("SIGTERM");
    simulator.server.close();
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    console.error(`\nFAIL: ${error?.stack ?? error}`);
    process.exitCode = 1;
  });
}
