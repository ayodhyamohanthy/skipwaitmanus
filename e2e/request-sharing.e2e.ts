// SHARE-qa (D-507, packet §6 step 6): composed request-sharing privacy and recovery journeys.
// Real MySQL (isolated database), the real request-sharing store/eligibility/routes with the
// switch forced on for this QA process only (never the shipped switch), and the real React UI
// served by Vite with only the same switch replaced in memory. No production activation, post,
// real-money QA or external provider call.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { and, eq, inArray } from "drizzle-orm";
import { expect, test } from "playwright/test";
import * as schema from "../drizzle/schema";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createRequestShareStore, type RequestShareDb } from "../server/requestShareStore";
import { registerRequestShareRoutes } from "../server/requestShareRoutes";
import { installReferrerSessionGate, type ReferrerSessionGateDeps } from "../server/referrerSessionGate";
import { settleConsent } from "./consent";

const CAPTURE_DIR = path.resolve(import.meta.dirname, "../design/goal-ui/captures/request-sharing");
const VITE_PORT = 3188;
const BASE_DB = "2026-12-05 12:34:56.123";
const NOW_DB = "2026-12-17 10:00:00.000";

const DDL = `
CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT 0,
  reviewReason VARCHAR(255) NULL, normalizedVerifiedEmail VARCHAR(320) NULL) ENGINE=InnoDB;
CREATE TABLE users (id INT NOT NULL PRIMARY KEY, openId VARCHAR(64) NULL, canonicalPersonId INT NULL,
  suspended BOOLEAN NOT NULL DEFAULT 0, email VARCHAR(320) NULL, name TEXT NULL) ENGINE=InnoDB;
CREATE TABLE verifiedLoginAliases (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, canonicalPersonId INT NOT NULL,
  canonicalUserId INT NOT NULL, normalizedVerifiedEmail VARCHAR(320) NULL, openId VARCHAR(64) NULL) ENGINE=InnoDB;
CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, name VARCHAR(160) NOT NULL,
  status ENUM('listed','hidden') NOT NULL DEFAULT 'listed') ENGINE=InnoDB;
CREATE TABLE companyDomains (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, companyId INT NOT NULL,
  domain VARCHAR(255) NOT NULL, UNIQUE KEY company_domains_domain_unique (domain)) ENGINE=InnoDB;
CREATE TABLE jobs (id INT NOT NULL PRIMARY KEY, company VARCHAR(160) NOT NULL, title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL, referralRoleTitle VARCHAR(180) NULL, isPrivateReferral BOOLEAN NOT NULL DEFAULT 0,
  targetRoleUrl VARCHAR(2048) NULL) ENGINE=InnoDB;
CREATE TABLE referralRequests (id INT NOT NULL PRIMARY KEY, jobId INT NOT NULL, jobSeekerId INT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending', waitingForCoverage BOOLEAN NOT NULL DEFAULT 0,
  coverageHeldAt DATETIME(3) NULL, createdAt DATETIME(3) NOT NULL, referrerId INT NULL,
  firstLookReferrerId INT NULL, firstLookUntil DATETIME(3) NULL, askRulesVersion VARCHAR(64) NULL,
  idempotencyKey VARCHAR(64) NULL) ENGINE=InnoDB;
CREATE TABLE profiles (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL,
  accountType VARCHAR(32) NULL, workEmailDomain VARCHAR(255) NULL, workEmailVerifiedAt DATETIME(3) NULL,
  workEmailBouncedAt DATETIME(3) NULL) ENGINE=InnoDB;
CREATE TABLE userBlocks (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, blockerUserId INT NOT NULL, blockedUserId INT NOT NULL) ENGINE=InnoDB;
CREATE TABLE referralTransitionEvents (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, referralRequestId INT NOT NULL,
  action VARCHAR(40) NOT NULL) ENGINE=InnoDB;
CREATE TABLE referralRequestPasses (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, referralRequestId INT NOT NULL,
  referrerId INT NOT NULL) ENGINE=InnoDB;
CREATE TABLE tokenTransactions (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, amount INT NOT NULL) ENGINE=InnoDB;
`;

const SEED = `
INSERT INTO canonicalPeople (id) VALUES (10),(20),(21),(30),(40),(50),(60),(61),(62);
INSERT INTO users (id,openId,canonicalPersonId,email,name) VALUES
  (1,'seeker_1',10,'seeker@example.test','QA Seeker'),
  (2,'referrer_2',20,'referrer@acme.example','QA Referrer'),
  (3,'other_3',30,'other@beta.example','Other Referrer'),
  (4,'blocked_4',40,'blocked@example.test','Blocked Person'),
  (5,'alias_5',10,'alias@example.test','QA Seeker Alias'),
  (6,'own_6',50,'own@acme.example','Own Employer Seeker'),
  (7,'owner_7',60,'owner7@example.test','Owner Seven'),
  (8,'owner_8',61,'owner8@example.test','Owner Eight'),
  (9,'owner_9',62,'owner9@example.test','Owner Nine');
INSERT INTO verifiedLoginAliases (canonicalPersonId,canonicalUserId,normalizedVerifiedEmail,openId) VALUES
  (10,1,'seeker@example.test','seeker_1'),(10,5,'alias@example.test','alias_5'),
  (20,2,'referrer@acme.example','referrer_2'),(30,3,'other@beta.example','other_3'),
  (40,4,'blocked@example.test','blocked_4'),(50,6,'own@acme.example','own_6'),
  (60,7,'owner7@example.test','owner_7'),(61,8,'owner8@example.test','owner_8'),(62,9,'owner9@example.test','owner_9');
INSERT INTO profiles (userId,accountType,workEmailDomain,workEmailVerifiedAt) VALUES
  (2,'referrer','acme.example','2026-11-01 00:00:00.000'),
  (3,'referrer','beta.example','2026-11-01 00:00:00.000'),
  (6,'referrer','acme.example','2026-11-01 00:00:00.000');
INSERT INTO companies (id,name,status) VALUES
  (71,'Acme','listed'),(72,'Beta','listed'),(73,'Delta','listed'),
  (74,'Move Source','listed'),(75,'Move Target','listed'),(76,'Rename Co','listed');
INSERT INTO companyDomains (companyId,domain) VALUES
  (71,'acme.example'),(71,'acme-alt.example'),(72,'beta.example'),
  (73,'delta.example'),(73,'delta-move.example'),(74,'move.example'),(75,'target.example'),(76,'rename.example');
INSERT INTO jobs (id,company,title,description,referralRoleTitle,isPrivateReferral,targetRoleUrl) VALUES
  (201,'acme.example','Private target','Private referral request routed from a Target Role URL.','Senior Platform Engineer',1,'https://private.example/job/201'),
  (202,'acme.example','Private target','Private referral request routed from a Target Role URL.','Open referral request',1,'https://private.example/job/202'),
  (203,'acme.example','Private target','Private referral request routed from a Target Role URL.','Product Designer',1,'https://private.example/job/203'),
  (204,'delta.example','Private target','Private referral request routed from a Target Role URL.','Data Engineer',1,'https://private.example/job/204'),
  (205,'delta-move.example','Private target','Private referral request routed from a Target Role URL.','Site Reliability Engineer',1,'https://private.example/job/205'),
  (206,'move.example','Private target','Private referral request routed from a Target Role URL.','Security Engineer',1,'https://private.example/job/206'),
  (207,'rename.example','Private target','Private referral request routed from a Target Role URL.','Product Manager',1,'https://private.example/job/207');
INSERT INTO referralRequests (id,jobId,jobSeekerId,status,waitingForCoverage,coverageHeldAt,createdAt,referrerId,firstLookReferrerId,firstLookUntil,askRulesVersion,idempotencyKey) VALUES
  (1,201,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-1'),
  (2,201,1,'pending',1,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-2'),
  (3,201,1,'pending',1,'${BASE_DB}','${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-3'),
  (4,202,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-4'),
  (5,201,5,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-5'),
  (6,201,6,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-6'),
  (7,203,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-7'),
  (8,204,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-8'),
  (9,205,7,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-9'),
  (10,206,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-10'),
  (11,201,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-11'),
  (12,207,8,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-12'),
  (13,201,8,'pending',1,NULL,'2026-09-01 00:00:00.000',NULL,NULL,NULL,NULL,'native-request-13'),
  (14,201,9,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-14'),
  (15,201,7,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-15'),
  (16,201,1,'pending',0,NULL,'${BASE_DB}',NULL,NULL,NULL,NULL,'native-request-16');
INSERT INTO tokenTransactions (userId,amount) VALUES (1,42);
INSERT INTO referralRequestPasses (referralRequestId,referrerId) VALUES (15,2);
`;

let pool: Pool;
let db: RequestShareDb;
let apiServer: ReturnType<express.Express["listen"]>;
let apiBase = "";
let viteChild: ChildProcess | undefined;
let viteConfigFile = "";
let viteOrigin = "";
let databaseName = "";

function workCodeProof(req: express.Request): boolean {
  const header = req.headers["x-qa-amr"];
  if (header === "work_email_otp") return true;
  return /(?:^|;\s*)qa_amr=work_email_otp(?:;|$)/.test(req.headers.cookie ?? "");
}

function cookieUser(req: express.Request): number | undefined {
  const header = req.headers["x-qa-user"];
  if (typeof header === "string" && /^[1-9]\d*$/.test(header)) return Number(header);
  const raw = req.headers.cookie ?? "";
  const match = /(?:^|;\s*)qa_user=([1-9]\d*)/.exec(raw);
  return match ? Number(match[1]) : undefined;
}

function readJson(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({})) as Promise<Record<string, unknown>>;
}

async function api(pathname: string, options: { user?: number; workCode?: boolean; method?: "GET" | "POST"; body?: unknown; headers?: Record<string, string> } = {}) {
  const method = options.method ?? "GET";
  return fetch(`${apiBase}${pathname}`, {
    method,
    headers: {
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(method === "POST" ? { "sec-fetch-site": "same-origin" } : {}),
      ...(options.user === undefined ? {} : { "x-qa-user": String(options.user) }),
      ...(options.workCode ? { "x-qa-amr": "work_email_otp" } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function countLinks(): Promise<number> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM requestShareLinks");
  return Number(rows[0]?.total ?? 0);
}

async function ledgerRows(): Promise<Array<{ id: number; userId: number; amount: number }>> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT id,userId,amount FROM tokenTransactions ORDER BY id");
  return rows.map(row => ({ id: Number(row.id), userId: Number(row.userId), amount: Number(row.amount) }));
}

function tokenOf(created: Record<string, unknown>): string {
  const url = typeof created.url === "string" ? created.url : "";
  const match = /^https:\/\/skipwait\.me\/request-share\/([A-Za-z0-9_-]{43})$/.exec(url);
  if (!match?.[1]) throw new Error(`Expected a canonical share URL, got ${url.slice(0, 80)}`);
  return match[1];
}

async function previewAndCreate(requestId: number, user = 1) {
  const previewResponse = await api(`/api/company-referrals/${requestId}/share-link/preview`, { user });
  expect(previewResponse.status).toBe(200);
  const preview = await readJson(previewResponse);
  const createdResponse = await api(`/api/company-referrals/${requestId}/share-link`, {
    user, method: "POST", body: { operationId: randomUUID(), publicationDigest: preview.publicationDigest },
  });
  expect(createdResponse.status).toBe(201);
  const created = await readJson(createdResponse);
  return { preview, created, token: tokenOf(created) };
}

test.beforeAll(async () => {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Sharing QA requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" as const };
  databaseName = `sw_share_qa_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await admin.end();
  pool = mysql.createPool({ ...options, database: databaseName, connectionLimit: 8 });
  await pool.query(DDL);
  await pool.query(SEED);
  for (const file of ["0134_request_sharing.sql", "0160_request_share_publications.sql"]) {
    await pool.query(readFileSync(new URL(`../drizzle/deploy/${file}`, import.meta.url), "utf8"));
  }
  db = drizzle(pool) as unknown as RequestShareDb;
  const store = createRequestShareStore(db);
  const app = express();
  app.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    let data = "";
    req.on("data", chunk => { data += String(chunk); });
    req.on("end", () => {
      if (data.length > 262_144) return res.status(413).json({ error: "invalid_input" });
      if (data) {
        try { (req as express.Request & { body?: unknown }).body = JSON.parse(data); }
        catch { return res.status(400).json({ error: "invalid_input" }); }
      } else (req as express.Request & { body?: unknown }).body = {};
      next();
    });
  });
  app.get("/api/qa/health", (_req, res) => { res.json({ ok: true }); });
  const resolveQaIdentity = async (req: express.Request) => {
    const id = cookieUser(req);
    if (id === undefined) return undefined;
    return { account: { id, openId: `qa_${id}` }, ...(workCodeProof(req) ? { sessionAmr: "work_email_otp" as const } : {}) };
  };
  // D-057/D-245: the real referrer session gate in front of the resolve route proves the token
  // alone is never proof; only a work-email-code session continues to normal private review.
  installReferrerSessionGate(app, {
    resolveIdentity: resolveQaIdentity,
    gate: {
      store: { latestProof: async () => undefined } as unknown as ReferrerSessionGateDeps["store"],
      verifySessionCookie: async () => null,
      getAccountByOpenId: async () => undefined,
      getProfile: async () => undefined,
    },
  });
  registerRequestShareRoutes(app, {
    resolveIdentity: async req => { const id = cookieUser(req); return id === undefined ? null : { account: { id } }; },
    store: () => store,
    enabled: () => true,
  });
  apiServer = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => apiServer.once("listening", () => resolve()));
  apiBase = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;
  mkdirSync(CAPTURE_DIR, { recursive: true });
  // Vite runs in its own process (Playwright's in-worker ESM hooks break its React loader), using a
  // temporary copy of the repo config with only the QA switch plugin and API proxy appended.
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const baseSource = readFileSync(path.join(repoRoot, "vite.config.ts"), "utf8");
  const marker = "export default defineConfig(({ mode }) => ({";
  if (!baseSource.includes(marker) || !/\}\)\);\s*$/.test(baseSource)) throw new Error("vite.config.ts shape changed for SHARE-qa");
  const configFile = path.join(repoRoot, `.tmp-share-qa-vite-${randomUUID().replaceAll("-", "")}.config.ts`);
  const injected = baseSource
    .replace(marker, "const __shareQaBase = defineConfig(({ mode }) => ({")
    .replace(/\}\)\);\s*$/, `}));
const __shareQaPlugin = {
  name: "request-sharing-qa-switch",
  enforce: "pre",
  transform(code, id) {
    if (!id.split("?")[0].endsWith("/shared/requestSharing.ts")) return;
    const off = "export const REQUEST_SHARING_ENABLED = false;";
    const on = "export const REQUEST_SHARING_ENABLED = true;";
    if (code.includes(on)) return;
    if (!code.includes(off)) throw new Error("REQUEST_SHARING_ENABLED switch not found for isolated QA");
    return { code: code.replace(off, on), map: null };
  },
};
export default (env) => {
  const config = __shareQaBase(env);
  return {
    ...config,
    plugins: [...(config.plugins ?? []), __shareQaPlugin],
    server: {
      ...(config.server ?? {}),
      host: "127.0.0.1",
      port: ${VITE_PORT},
      strictPort: true,
      proxy: { "/api": { target: process.env.SHARE_QA_API_BASE, changeOrigin: false } },
    },
  };
};
`);
  writeFileSync(configFile, injected);
  viteConfigFile = configFile;
  viteOrigin = `http://127.0.0.1:${VITE_PORT}`;
  const viteLog: string[] = [];
  viteChild = spawn("pnpm", ["exec", "vite", "--config", configFile, "--host", "127.0.0.1", "--port", String(VITE_PORT), "--strictPort"], {
    cwd: repoRoot, env: { ...process.env, SHARE_QA_API_BASE: apiBase, NODE_ENV: "development" }, stdio: ["ignore", "pipe", "pipe"],
  });
  viteChild.stdout?.on("data", chunk => { viteLog.push(String(chunk)); });
  viteChild.stderr?.on("data", chunk => { viteLog.push(String(chunk)); });
  let ready = false;
  for (let attempt = 0; attempt < 160; attempt += 1) {
    if (viteChild.exitCode !== null) throw new Error(`Vite QA server exited: ${viteLog.join("").slice(-1200)}`);
    try {
      const response = await fetch(`${viteOrigin}/`);
      if (response.ok) { ready = true; break; }
    } catch { /* still starting */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error(`Vite QA server did not start: ${viteLog.join("").slice(-1200)}`);
});

test.afterAll(async () => {
  viteChild?.kill("SIGTERM");
  if (viteConfigFile) rmSync(viteConfigFile, { force: true });
  await new Promise<void>(resolve => apiServer?.close(() => resolve()) ?? resolve());
  if (pool) await pool.end();
  if (databaseName) {
    const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
    const admin = await mysql.createConnection({ host: url.hostname, port: Number(url.port || 3306),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) });
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``);
    await admin.end();
  }
});

test.describe("request sharing composed privacy and recovery journeys (isolated MySQL)", () => {
  test("preview, create, public read, resolve, revoke and cap/replay rules keep the ledger and private facts untouched", async () => {
    const ledgerBefore = await ledgerRows();
    const preview = await api("/api/company-referrals/1/share-link/preview", { user: 1 });
    expect(preview.status).toBe(200);
    const facts = await readJson(preview);
    expect(facts).toEqual({
      companyName: "Acme", roleTitle: "Senior Platform Engineer",
      text: "Anyone at Acme who can refer me for Senior Platform Engineer? I'm on SkipWait.",
      publicationDigest: facts.publicationDigest,
    });
    expect(String(facts.publicationDigest)).toMatch(/^[a-f0-9]{64}$/);

    // D-507: a changed preview digest takes no cap slot and creates no link.
    const linksBefore = await countLinks();
    const changed = await api("/api/company-referrals/1/share-link", {
      user: 1, method: "POST", body: { operationId: randomUUID(), publicationDigest: "0".repeat(64) },
    });
    expect(changed.status).toBe(409);
    expect(await readJson(changed)).toEqual({ error: "preview_changed" });
    expect(await countLinks()).toBe(linksBefore);

    const operationId = randomUUID();
    const createdResponse = await api("/api/company-referrals/1/share-link", {
      user: 1, method: "POST", body: { operationId, publicationDigest: facts.publicationDigest },
    });
    expect(createdResponse.status).toBe(201);
    const created = await readJson(createdResponse);
    expect(created).toMatchObject({ state: "created", companyName: "Acme", roleTitle: "Senior Platform Engineer", text: facts.text });
    const token = tokenOf(created);
    expect(await countLinks()).toBe(linksBefore + 1);

    const replay = await api("/api/company-referrals/1/share-link", {
      user: 1, method: "POST", body: { operationId, publicationDigest: facts.publicationDigest },
    });
    expect(replay.status).toBe(200);
    const replayBody = await readJson(replay);
    expect(replayBody.state).toBe("already_created");
    expect(replayBody.url).toBeUndefined();
    expect(JSON.stringify(replayBody)).not.toContain(token);
    expect(await countLinks()).toBe(linksBefore + 1);

    const active = await api("/api/company-referrals/1/share-link", {
      user: 1, method: "POST", body: { operationId: randomUUID(), publicationDigest: facts.publicationDigest },
    });
    expect(active.status).toBe(409);
    expect(await readJson(active)).toEqual({ error: "link_active" });
    expect(await countLinks()).toBe(linksBefore + 1);

    // Public landing: safe facts and security headers only; no token, note, name or resume.
    const landing = await api(`/api/request-shares/${token}`);
    expect(landing.status).toBe(200);
    expect(await readJson(landing)).toEqual({ state: "open", companyName: "Acme", roleTitle: "Senior Platform Engineer" });
    expect(landing.headers.get("cache-control")).toBe("private, no-store");
    expect(landing.headers.get("referrer-policy")).toBe("no-referrer");
    expect(landing.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    const landingText = JSON.stringify(await readJson(landing));
    for (const canary of [token, "seeker@example.test", "Private referral request routed", "Private target"]) {
      expect(landingText).not.toContain(canary);
    }
    const blockedViewerLanding = await api(`/api/request-shares/${token}`, { user: 3 });
    expect(blockedViewerLanding.status).toBe(200);

    // Resolve requires a signed-in viewer and the same verified company.
    expect((await api(`/api/request-shares/${token}/resolve`, { method: "POST", body: {} })).status).toBe(401);
    const wrongCompany = await api(`/api/request-shares/${token}/resolve`, { user: 3, workCode: true, method: "POST", body: {} });
    expect(await readJson(wrongCompany)).toEqual({ state: "not_available" });
    expect((await api(`/api/request-shares/${token}/resolve`, { user: 2, method: "POST", body: {} })).status).toBe(403);
    const workCodeBlocked = await api(`/api/request-shares/${token}/resolve`, { user: 2, method: "POST", body: {} });
    expect(workCodeBlocked.status).toBe(403);
    expect((await readJson(workCodeBlocked)).code).toBe("work_email_code_required");
    const sameCompany = await api(`/api/request-shares/${token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} });
    expect(await readJson(sameCompany)).toEqual({ state: "review", nextHref: "/queue?request=1" });

    const metadata = await api("/api/company-referrals/1/share-link", { user: 1 });
    expect(metadata.status).toBe(200);
    const metadataBody = await readJson(metadata);
    expect(metadataBody).toMatchObject({ state: "active", canCreate: false, publicationCurrent: true });
    expect(JSON.stringify(metadataBody)).not.toContain(token);

    // Revoke closes the token immediately and is idempotent.
    expect(await readJson(await api("/api/company-referrals/1/share-link/revoke", { user: 1, method: "POST", body: {} }))).toEqual({ revoked: true });
    expect((await api(`/api/request-shares/${token}`)).status).toBe(404);
    expect(await readJson(await api(`/api/request-shares/${token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "not_available" });
    expect(await readJson(await api("/api/company-referrals/1/share-link/revoke", { user: 1, method: "POST", body: {} }))).toEqual({ revoked: false });
    expect((await api(`/api/request-shares/${token}`)).status).toBe(404);

    // Public reads/resolve and share management move no ledger, request status or transition row.
    expect(await ledgerRows()).toEqual(ledgerBefore);
    const [requestRow] = await pool.query<RowDataPacket[]>("SELECT status FROM referralRequests WHERE id=1");
    expect(requestRow[0]?.status).toBe("pending");
    const [events] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM referralTransitionEvents");
    expect(Number(events[0]?.total ?? 0)).toBe(0);
  });

  test("waiting, held, reconfirm, pass, blocked, missing-role and own-employer states are honest and safe", async () => {
    // Waiting and held share the same token and answer dynamically from the current request state.
    const waiting = await previewAndCreate(2);
    expect(await readJson(await api(`/api/request-shares/${waiting.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "waiting" });
    await pool.query("UPDATE referralRequests SET coverageHeldAt=? WHERE id=2", [NOW_DB]);
    expect(await readJson(await api(`/api/request-shares/${waiting.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "held" });

    const reconfirm = await previewAndCreate(13, 8);
    expect(await readJson(await api(`/api/request-shares/${reconfirm.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "awaiting_reconfirm" });

    // A prior pass by the viewer keeps the request waiting for someone else.
    const passed = await previewAndCreate(15, 7);
    expect(await readJson(await api(`/api/request-shares/${passed.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "waiting" });

    // Missing/generic role becomes the safe label, never raw private text.
    const missingRole = await previewAndCreate(4);
    expect(missingRole.preview.roleTitle).toBe("an open role");
    expect(missingRole.created.roleTitle).toBe("an open role");
    expect(missingRole.created.text).toBe("Anyone at Acme who can refer me for an open role? I'm on SkipWait.");

    // Own-employer request refuses sharing.
    const ownEmployer = await api("/api/company-referrals/6/share-link/preview", { user: 6 });
    expect(ownEmployer.status).toBe(409);

    // Strict two-way block: anonymous public facts stay open, but a blocked viewer cannot resolve it.
    const blockedShare = await previewAndCreate(14, 9);
    await pool.query("INSERT INTO userBlocks (blockerUserId,blockedUserId) VALUES (2,9),(9,2)");
    const blockedLanding = await api(`/api/request-shares/${blockedShare.token}`, { user: 2 });
    expect(blockedLanding.status).toBe(404);
    expect(await readJson(await api(`/api/request-shares/${blockedShare.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "not_available" });
    await pool.query("DELETE FROM userBlocks WHERE (blockerUserId=2 AND blockedUserId=9) OR (blockerUserId=9 AND blockedUserId=2)");
  });

  test("D-507: a company rename or secondary-domain move closes the token and shows publicationCurrent false", async () => {
    // Secondary-domain move: delta-move.example is a secondary domain of Delta; move it to another listed company.
    const movedShare = await previewAndCreate(9, 7);
    expect(movedShare.preview).toMatchObject({ companyName: "Delta", roleTitle: "Site Reliability Engineer" });
    expect(await readJson(await api("/api/company-referrals/9/share-link", { user: 7 }))).toMatchObject({ state: "active", publicationCurrent: true });
    await pool.query("UPDATE companyDomains SET companyId=75 WHERE domain='delta-move.example'");
    expect((await api(`/api/request-shares/${movedShare.token}`)).status).toBe(404);
    expect(await readJson(await api(`/api/request-shares/${movedShare.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "not_available" });
    expect(await readJson(await api("/api/company-referrals/9/share-link", { user: 7 }))).toMatchObject({ state: "active", publicationCurrent: false });

    // Company rename.
    const renameShare = await previewAndCreate(12, 8);
    expect(renameShare.preview).toMatchObject({ companyName: "Rename Co", roleTitle: "Product Manager" });
    expect(await readJson(await api("/api/company-referrals/12/share-link", { user: 8 }))).toMatchObject({ state: "active", publicationCurrent: true });
    await pool.query("UPDATE companies SET name='Rename Co Updated' WHERE id=76");
    expect((await api(`/api/request-shares/${renameShare.token}`)).status).toBe(404);
    expect(await readJson(await api(`/api/request-shares/${renameShare.token}/resolve`, { user: 2, workCode: true, method: "POST", body: {} }))).toEqual({ state: "not_available" });
    expect(await readJson(await api("/api/company-referrals/12/share-link", { user: 8 }))).toMatchObject({ state: "active", publicationCurrent: false });
  });

  test("owner share sheet, created link and public landing render at 1280/390/320 from the real store, then resolve to review", async ({ browser }) => {
    const createdToken = { value: "" };
    const owner = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    try {
      await owner.addCookies([{ name: "qa_user", value: "1", url: viteOrigin }]);
      await owner.route("**/*", async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== viteOrigin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (/^\/api\/company-referrals\/\d+\/share-link(?:\/preview|\/revoke)?$/.test(url.pathname) || /^\/api\/request-shares\//.test(url.pathname)) return route.continue();
        if (url.pathname.startsWith("/api/trpc/auth.me")) {
          const me = { id: 1, openId: "seeker_1", name: "QA Seeker", email: "seeker@example.test", role: "user" };
          const reply = { result: { data: { json: me } } };
          return json(url.searchParams.get("batch") === "1" ? [reply] : reply);
        }
        if (url.pathname === "/api/company-referrals/mine") {
          const now = new Date().toISOString();
          return json({ requests: [{
            id: 11, title: "Senior Platform Engineer", targetRoleUrl: null, companyDomain: "acme.example",
            companyName: "Acme", companyInitials: "AC", compensation: null, status: "pending", referrerId: null,
            referrerName: null, referrerTitle: null, queueStatus: "available_for_review", waitingForCoverage: false,
            awaitingReconfirm: false, coverageVisibleAt: now, heldForReferrer: false, unclaimedAssignment: false,
            referrerMessage: null, unreadMessageCount: 0, createdAt: now, updatedAt: now, attachmentCount: 0, expiresAt: null,
          }], hasEverAsked: true, slots: { plan: "free", planLabel: "Free", open: 1, cap: 2, full: false, nextPlan: null } });
        }
        if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
        if (request.method() === "GET") return json({});
        return json({ error: "Unexpected mutation in QA" }, 405);
      });
      const page = await owner.newPage();
      await page.goto(`${viteOrigin}/requests`);
      await settleConsent(page);
      await expect(page.getByRole("heading", { name: "Get your referrals answered." })).toBeVisible();
      await page.getByRole("button", { name: "Share this request" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Share this request" })).toBeVisible();
      const previewText = "Anyone at Acme who can refer me for Senior Platform Engineer? I'm on SkipWait.";
      await expect(dialog.getByText(previewText, { exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-preview-1280.png") });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-preview-390.png") });
      await page.setViewportSize({ width: 320, height: 568 });
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-preview-320.png") });
      await page.setViewportSize({ width: 1280, height: 900 });
      await dialog.getByRole("button", { name: "Create share link" }).click();
      await expect(dialog.getByLabel("Share text")).toHaveValue(previewText);
      const urlValue = await dialog.getByLabel("Share link").inputValue();
      expect(urlValue).toMatch(/^https:\/\/skipwait\.me\/request-share\/[A-Za-z0-9_-]{43}$/);
      createdToken.value = urlValue.split("/").pop() ?? "";
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-created-1280.png") });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-created-390.png") });
      await dialog.getByRole("button", { name: "Close share sheet" }).click();
      await page.getByRole("button", { name: "Share this request" }).click();
      await expect(dialog.getByText(/Your share link is active until/)).toBeVisible();
      await expect(dialog.getByLabel("Share link")).toHaveCount(0);
      await dialog.getByRole("button", { name: "Revoke link" }).click();
      await expect(dialog.getByRole("button", { name: "Create share link" })).toBeVisible();
      await dialog.getByRole("button", { name: "Create share link" }).click();
      await expect(dialog.getByLabel("Share link")).toBeVisible();
      createdToken.value = (await dialog.getByLabel("Share link").inputValue()).split("/").pop() ?? "";
      await dialog.getByRole("button", { name: "Close share sheet" }).click();
    } finally { await owner.close(); }

    const publicContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    try {
      await publicContext.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== viteOrigin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (/^\/api\/request-shares\//.test(url.pathname)) return route.continue();
        if (url.pathname.startsWith("/api/trpc/auth.me")) {
          const reply = { result: { data: { json: null } } };
          return json(url.searchParams.get("batch") === "1" ? [reply] : reply);
        }
        if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
        return json({});
      });
      const page = await publicContext.newPage();
      await page.goto(`${viteOrigin}/request-share/${createdToken.value}`);
      await expect(page.getByRole("heading", { name: "Senior Platform Engineer" })).toBeVisible();
      await expect(page.getByText("Acme", { exact: true })).toBeVisible();
      await expect(page.getByText("Only verified Acme employees can see and decide on this request. Your name and files stay private until you accept. Nothing is promised until a verified employee decides.")).toBeVisible();
      expect(await page.title()).toBe("Referral request · SkipWait");
      expect(await page.title()).not.toContain(createdToken.value);
      const signIn = page.getByRole("link", { name: "Continue with work email" });
      await expect(signIn).toHaveAttribute("href", /returnTo=%2Frequest-share%2F/);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-landing-1280.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(CAPTURE_DIR, "share-landing-390.png"), fullPage: true });
    } finally { await publicContext.close(); }

    const referrer = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      await referrer.addCookies([{ name: "qa_user", value: "2", url: viteOrigin }, { name: "qa_amr", value: "work_email_otp", url: viteOrigin }]);
      await referrer.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== viteOrigin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (/^\/api\/request-shares\//.test(url.pathname)) return route.continue();
        if (url.pathname.startsWith("/api/trpc/auth.me")) {
          const me = { id: 2, openId: "referrer_2", name: "QA Referrer", email: "referrer@acme.example", role: "user" };
          const reply = { result: { data: { json: me } } };
          return json(url.searchParams.get("batch") === "1" ? [reply] : reply);
        }
        if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
        return json({});
      });
      const page = await referrer.newPage();
      await page.goto(`${viteOrigin}/request-share/${createdToken.value}`);
      await page.getByRole("button", { name: "Continue to review" }).click();
      await page.waitForURL(`${viteOrigin}/queue?request=11`);
      expect(new URL(page.url()).pathname).toBe("/queue");
      expect(new URL(page.url()).searchParams.get("request")).toBe("11");
    } finally { await referrer.close(); }
  });

  test("real-server composed journey: share resolves to normal inbox/decision, documents stay locked until acceptance and after revocation, delivery debits once, decline/withdraw amounts stay exact", async () => {
    const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/skipwait") {
      throw new Error("Sharing QA requires the prepared local skipwait e2e database");
    }
    const previousDatabaseUrl = process.env.DATABASE_URL;
    const previousBanded = process.env.BANDED_SALES_ENABLED;
    process.env.DATABASE_URL = url.href;
    process.env.BANDED_SALES_ENABLED = "false";
    const serverDb = await import("../server/db");
    const fxDb = await serverDb.getDb();
    if (!fxDb) throw new Error("Local e2e MySQL is unavailable");
    const now = new Date();
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const domain = `share-qa-${suffix}.example`;
    const userIds: number[] = [];
    const askIds: number[] = [];
    let companyId: number | undefined;
    let jobId: number | undefined;
    const personIds: number[] = [];
    let attachmentId: number | undefined;
    try {
      const [person] = await fxDb.insert(schema.canonicalPeople).values({
        normalizedVerifiedEmail: `qa-share-seeker-${suffix}@example.invalid`, suspended: false, reviewReason: null, sessionsValidAfter: now,
      }).$returningId();
      personIds.push(person.id);
      const [referrerPerson] = await fxDb.insert(schema.canonicalPeople).values({
        normalizedVerifiedEmail: null, suspended: false, reviewReason: null, sessionsValidAfter: now,
      }).$returningId();
      personIds.push(referrerPerson.id);
      const [seeker] = await fxDb.insert(schema.users).values({
        openId: `qa-share-seeker-${suffix}`, canonicalPersonId: person.id, name: "QA Share Seeker",
        email: `qa-share-seeker-${suffix}@example.invalid`, loginMethod: "test_seed", suspended: false,
      }).$returningId();
      const [referrer] = await fxDb.insert(schema.users).values({
        openId: `qa-share-ref-${suffix}`, canonicalPersonId: referrerPerson.id, name: "QA Share Referrer",
        email: `qa-share-ref@${domain}`, loginMethod: "test_seed", suspended: false,
      }).$returningId();
      userIds.push(seeker.id, referrer.id);
      await fxDb.insert(schema.verifiedLoginAliases).values([
        { provider: "test", subject: `qa-share-seeker-${suffix}`, openId: `qa-share-seeker-${suffix}`,
          canonicalPersonId: person.id, canonicalUserId: seeker.id,
          normalizedVerifiedEmail: `qa-share-seeker-${suffix}@example.invalid`, verifiedAt: now },
        { provider: "test", subject: `qa-share-ref-${suffix}`, openId: `qa-share-ref-${suffix}`,
          canonicalPersonId: referrerPerson.id, canonicalUserId: referrer.id,
          normalizedVerifiedEmail: `qa-share-ref@${domain}`, verifiedAt: now },
      ]);
      await fxDb.insert(schema.profiles).values({ userId: seeker.id, accountType: "job_seeker", company: "Fictional Other Employer" });
      await fxDb.insert(schema.profiles).values({
        userId: referrer.id, accountType: "referrer", workEmail: `qa-share-ref@${domain}`, workEmailDomain: domain,
        workEmailVerifiedAt: now, paused: false, referralCapacity: 5, notifyNewAsk: true,
      });
      const [company] = await fxDb.insert(schema.companies).values({
        slug: `share-qa-${suffix}`, name: `Share QA Co ${suffix}`, initials: "SQ", industry: "Technology", location: "Remote",
        functions: '["Engineering"]', blurb: "Fictional composed sharing QA company.", status: "listed",
      }).$returningId();
      companyId = company.id;
      await fxDb.insert(schema.companyDomains).values({ companyId: company.id, domain, isPrimary: true });
      const [job] = await fxDb.insert(schema.jobs).values({
        company: domain, title: "QA Share Role", location: "Remote", seniority: "Mid", employmentType: "Full-time",
        workMode: "Remote", description: "Fictional QA job for the composed sharing journey.",
        referralRoleTitle: "Platform Engineer", isPrivateReferral: true, targetRoleUrl: `https://careers.${domain}/jobs/1`,
      }).$returningId();
      jobId = job.id;
      const createdAt = new Date(now.getTime() - 3 * 60_000);
      const askRows: number[] = [];
      for (let index = 0; index < 3; index += 1) {
        const [ask] = await fxDb.insert(schema.referralRequests).values({
          jobId: job.id, jobSeekerId: seeker.id, personalPitch: `Fictional composed sharing QA request ${index + 1}.`,
          status: "pending", idempotencyKey: `share-qa-${suffix}-${index + 1}`, waitingForCoverage: true,
          coverageQueuedAt: new Date(createdAt.getTime() + index * 1000), createdAt: new Date(createdAt.getTime() + index * 1000),
          updatedAt: new Date(createdAt.getTime() + index * 1000),
        }).$returningId();
        askIds.push(ask.id);
        askRows.push(ask.id);
      }
      const [firstAsk, secondAsk, thirdAsk] = askRows;
      if (!firstAsk || !secondAsk || !thirdAsk) throw new Error("Composed QA asks were not seeded");
      const [attachment] = await fxDb.insert(schema.referralAttachments).values({
        ownerId: seeker.id, referralRequestId: firstAsk, fileName: "fictional-resume.pdf",
        fileKey: `share-qa/${suffix}/resume`, mimeType: "application/pdf", fileSize: 20,
      }).$returningId();
      attachmentId = attachment.id;
      await fxDb.insert(schema.tokenBalances).values({
        userId: seeker.id, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3,
        monthlyCreditsRemaining: 3, monthlyCycleKey: currentMonthlyCycleKey(now), cardValidatedAt: now,
      });

      const shareStore = createRequestShareStore(fxDb as unknown as RequestShareDb);
      const tokens = new Map<number, string>();
      for (const requestId of askRows) {
        const preview = await shareStore.preview({ userId: seeker.id, requestId });
        expect(preview).toMatchObject({ companyName: `Share QA Co ${suffix}`, roleTitle: "Platform Engineer" });
        const created = await shareStore.create({ userId: seeker.id, requestId, operationId: randomUUID(), publicationDigest: preview.publicationDigest });
        expect(created.state).toBe("created");
        if (created.state !== "created") throw new Error("Share link was not created");
        const token = created.url.split("/request-share/")[1] ?? "";
        tokens.set(requestId, token);
      }
      const firstToken = tokens.get(firstAsk) ?? "";
      expect(await shareStore.publicRead({ token: firstToken })).toMatchObject({
        publication: { state: "open", companyName: `Share QA Co ${suffix}`, roleTitle: "Platform Engineer" },
      });
      expect((await shareStore.resolve({ token: firstToken, viewerUserId: referrer.id })).response).toEqual({ state: "waiting" });

      // Normal company availability hands the waiting ask to the verified employee and debits once under delivery key.
      const opened = await serverDb.openCompanyReferralAvailability(referrer.id, { slotCount: 3 });
      expect(opened.allocatedRequestIds.slice().sort((a, b) => a - b)).toEqual(askRows.slice().sort((a, b) => a - b));
      const spendsOf = () => fxDb.select().from(schema.tokenTransactions).where(and(eq(schema.tokenTransactions.userId, seeker.id), eq(schema.tokenTransactions.kind, "credit_spend")));
      const spends = await spendsOf();
      expect(spends).toHaveLength(3);
      expect(new Set(spends.map(row => row.idempotencyKey))).toEqual(new Set(askRows.map(id => `ask-delivery:${id}#1`)));
      expect(spends.every(row => row.tokenCount === -1)).toBe(true);
      expect(await serverDb.openCompanyReferralAvailability(referrer.id, { slotCount: 1 })).toMatchObject({ allocatedCount: 0 });
      expect(await spendsOf()).toHaveLength(3);
      expect((await fxDb.select().from(schema.tokenBalances).where(eq(schema.tokenBalances.userId, seeker.id)))[0]).toMatchObject({ monthlyCreditsRemaining: 0, balance: 0 });

      // A work-email-code session sees the normal private inbox and review continuation after the public landing.
      expect((await shareStore.resolve({ token: firstToken, viewerUserId: referrer.id })).response).toEqual({
        state: "review", nextHref: `/queue?request=${firstAsk}`,
      });
      const inbox = await serverDb.listCompanyReferralInbox(referrer.id);
      expect(inbox.map(row => row.id)).toEqual(expect.arrayContaining(askRows));

      // An assigned ask shows no seeker identity or documents; claiming grants none either; acceptance grants access.
      const allocated = await serverDb.getClaimedCompanyReferralDetail(referrer.id, firstAsk);
      expect(allocated).toMatchObject({ id: firstAsk, candidateName: null, documentAccessActive: false });
      expect(allocated?.attachments.map(row => row.id)).toContain(attachment.id);
      expect(await serverDb.getAccessibleReferralAttachment(referrer.id, attachment.id)).toBeUndefined();
      await serverDb.claimCompanyReferralRequest(referrer.id, firstAsk);
      const beforeAccept = await serverDb.getClaimedCompanyReferralDetail(referrer.id, firstAsk);
      expect(beforeAccept).toMatchObject({ id: firstAsk, candidateName: null, documentAccessActive: false });
      expect(await serverDb.getAccessibleReferralAttachment(referrer.id, attachment.id)).toBeUndefined();
      const approved = await serverDb.oneClickReviewReferralRequest(referrer.id, {
        requestId: firstAsk, decision: "approved", vouchBasis: "known_work",
      });
      expect(approved).toMatchObject({ status: "approved" });
      const afterAccept = await serverDb.getClaimedCompanyReferralDetail(referrer.id, firstAsk);
      expect(afterAccept).toMatchObject({ candidateName: "QA Share Seeker", documentAccessActive: true });
      expect((await serverDb.getAccessibleReferralAttachment(referrer.id, attachment.id))?.fileName).toBe("fictional-resume.pdf");
      await fxDb.update(schema.referralDocumentAccessGrants)
        .set({ revokedAt: new Date(), revokeReason: "qa_revoked" })
        .where(and(eq(schema.referralDocumentAccessGrants.referralRequestId, firstAsk), eq(schema.referralDocumentAccessGrants.referrerId, referrer.id)));
      expect(await serverDb.getAccessibleReferralAttachment(referrer.id, attachment.id)).toBeUndefined();
      expect((await serverDb.getClaimedCompanyReferralDetail(referrer.id, firstAsk))?.documentAccessActive).toBe(false);

      // A decline after claim keeps the delivery charge spent and writes no refund row.
      await serverDb.claimCompanyReferralRequest(referrer.id, secondAsk);
      expect(await serverDb.oneClickReviewReferralRequest(referrer.id, { requestId: secondAsk, decision: "declined", declineReason: "role_not_a_fit" }))
        .toMatchObject({ status: "passed", declineReason: "role_not_a_fit" });
      expect(await fxDb.select({ reason: schema.referralRequestPasses.reason }).from(schema.referralRequestPasses)
        .where(and(eq(schema.referralRequestPasses.referralRequestId, secondAsk), eq(schema.referralRequestPasses.referrerId, referrer.id))))
        .toEqual([{ reason: "role_not_a_fit" }]);
      // A claimed ask can no longer be withdrawn, so its delivery charge stays spent with no refund row.
      await serverDb.claimCompanyReferralRequest(referrer.id, thirdAsk);
      await expect(serverDb.withdrawCompanyReferralRequest(seeker.id, thirdAsk)).rejects.toThrow(/already claimed/i);
      expect(await spendsOf()).toHaveLength(3);
      const refundsOf = () => fxDb.select().from(schema.tokenTransactions).where(and(
        eq(schema.tokenTransactions.userId, seeker.id), eq(schema.tokenTransactions.kind, "withdrawal_refund"),
      ));
      expect(await refundsOf()).toHaveLength(0);

      // An allocated ask nobody claimed can still be withdrawn and returns exactly the one credit it spent.
      const refundRequest = async (label: string) => {
        const [ask] = await fxDb.insert(schema.referralRequests).values({
          jobId: job.id, jobSeekerId: seeker.id, personalPitch: `Fictional ${label} QA request.`,
          status: "pending", idempotencyKey: `share-qa-${suffix}-${label}`, waitingForCoverage: true,
          coverageQueuedAt: new Date(now.getTime() + 1000), createdAt: new Date(now.getTime() + 1000), updatedAt: now,
        }).$returningId();
        askIds.push(ask.id);
        return ask.id;
      };
      await fxDb.update(schema.tokenBalances).set({ monthlyCreditsRemaining: 1 }).where(eq(schema.tokenBalances.userId, seeker.id));
      const unclaimedAsk = await refundRequest("unclaimed");
      expect(await serverDb.tryDeliverWaitingAsk(unclaimedAsk, Date.now())).toMatchObject({ outcome: "delivered", creditSpent: true });
      expect(await spendsOf()).toHaveLength(4);
      expect(await serverDb.withdrawCompanyReferralRequest(seeker.id, unclaimedAsk)).toMatchObject({ withdrawn: true, creditRefunded: true, status: "withdrawn" });
      const refunds = await refundsOf();
      expect(refunds).toHaveLength(1);
      expect(refunds[0]).toMatchObject({ tokenCount: 1, kind: "withdrawal_refund" });
      expect((await fxDb.select().from(schema.tokenBalances).where(eq(schema.tokenBalances.userId, seeker.id)))[0]).toMatchObject({ monthlyCreditsRemaining: 1 });
      expect(await spendsOf()).toHaveLength(4);

      // A never-delivered waiting ask withdraws with no charge and leaves its credit untouched.
      const waitingAsk = await refundRequest("waiting");
      expect(await serverDb.withdrawCompanyReferralRequest(seeker.id, waitingAsk)).toMatchObject({ withdrawn: true, creditRefunded: false, status: "withdrawn" });
      expect(await spendsOf()).toHaveLength(4);
      expect(await refundsOf()).toHaveLength(1);
      expect((await fxDb.select().from(schema.tokenBalances).where(eq(schema.tokenBalances.userId, seeker.id)))[0]).toMatchObject({ monthlyCreditsRemaining: 1 });
      const [waitingRow] = await fxDb.select({ status: schema.referralRequests.status }).from(schema.referralRequests).where(eq(schema.referralRequests.id, waitingAsk));
      expect(waitingRow?.status).toBe("withdrawn");
    } finally {
      if (askIds.length) {
        const links = await fxDb.select({ id: schema.requestShareLinks.id }).from(schema.requestShareLinks).where(inArray(schema.requestShareLinks.requestId, askIds));
        const linkIds = links.map(row => row.id);
        if (linkIds.length) await fxDb.delete(schema.requestSharePublications).where(inArray(schema.requestSharePublications.linkId, linkIds));
        await fxDb.delete(schema.requestShareLinks).where(inArray(schema.requestShareLinks.requestId, askIds));
      }
      if (personIds.length) await fxDb.delete(schema.requestShareQuotas).where(inArray(schema.requestShareQuotas.canonicalPersonId, personIds));
      await fxDb.delete(schema.operationalActivityLogs).where(eq(schema.operationalActivityLogs.companyDomain, domain));
      if (personIds.length) {
        const pushEvents = await fxDb.select({ id: schema.webPushEvents.id }).from(schema.webPushEvents)
          .where(inArray(schema.webPushEvents.canonicalPersonId, personIds));
        const pushEventIds = pushEvents.map(row => row.id);
        if (pushEventIds.length) await fxDb.delete(schema.webPushDeliveries).where(inArray(schema.webPushDeliveries.eventId, pushEventIds));
        await fxDb.delete(schema.webPushEvents).where(inArray(schema.webPushEvents.canonicalPersonId, personIds));
        await fxDb.delete(schema.webPushSubscriptions).where(inArray(schema.webPushSubscriptions.canonicalPersonId, personIds));
        await fxDb.delete(schema.webPushRecipients).where(inArray(schema.webPushRecipients.canonicalPersonId, personIds));
      }
      if (userIds.length) {
        await fxDb.delete(schema.users).where(inArray(schema.users.id, userIds));
      }
      if (attachmentId !== undefined) await fxDb.delete(schema.referralAttachments).where(eq(schema.referralAttachments.id, attachmentId));
      if (jobId !== undefined) await fxDb.delete(schema.jobs).where(eq(schema.jobs.id, jobId));
      if (companyId !== undefined) await fxDb.delete(schema.companies).where(eq(schema.companies.id, companyId));
      if (personIds.length) await fxDb.delete(schema.canonicalPeople).where(inArray(schema.canonicalPeople.id, personIds));
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      if (previousBanded === undefined) delete process.env.BANDED_SALES_ENABLED;
      else process.env.BANDED_SALES_ENABLED = previousBanded;
    }
  });
});
