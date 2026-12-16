import AxeBuilder from "@axe-core/playwright";
import { createHash, randomInt } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, type BrowserContext, type Locator, type Page, type TestInfo } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { z } from "zod";
import { workEmailFingerprintSecret, workEmailStorageKeys } from "../server/workEmailKey";
import { hashCode, otpCodeHashSecret } from "../server/workEmailOtp";
import { BOTH_ROLES_PROMPT_DISMISS_ACTION } from "../shared/bothRolesPrompt";

export const ORIGIN = "http://127.0.0.1:43163";
export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export interface BothRolesReleaseSourceHash { file: string; sha256: string }
const sha256 = (file: string) => createHash("sha256").update(readFileSync(join(ROOT, file))).digest("hex");

export function releaseSources(): BothRolesReleaseSourceHash[] {
  expect(readFileSync(join(ROOT, "shared/bothRolesPrompt.ts"), "utf8").split("export const BOTH_ROLES_PROMPT = true;")).toHaveLength(2);
  return ["shared/bothRolesPrompt.ts", "server/bothRolesPrompt.ts", "server/bothRolesPromptStore.ts",
    "server/workEmailOtp.ts", "server/workEmailKey.ts", "server/privateReferralRoutes.ts", "server/db.ts",
    "client/src/components/requests/BothRolesSheet.tsx", "client/src/pages/explore/useAskComposer.tsx",
    "e2e/both-roles-prompt-release.release.ts", "e2e/bothRolesPromptRelease.ts",
    "e2e/bothRolesPromptRelease.config.ts", "dist/index.js"]
    .map(file => ({ file, sha256: sha256(file) }));
}

/** Connect to the harness's one database; never initialize server/getDb in this worker. */
export async function localDatabase(): Promise<Connection> {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Set E2E_DATABASE_URL explicitly to the disposable loopback MySQL harness");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("E2E_DATABASE_URL must be a valid local MySQL URL"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const database = url.pathname.slice(1);
  if (url.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(host)
    || !url.username || !/^[a-zA-Z0-9_]+$/.test(database) || url.search || url.hash) {
    throw new Error("Both-roles release proof requires a named disposable database on loopback");
  }
  return mysql.createConnection({ host: host === "localhost" ? "127.0.0.1" : host, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database });
}

export async function startPreview(): Promise<() => Promise<void>> {
  const scratchRoot = dirname(ROOT.replace(/\/$/, ""));
  mkdirSync(scratchRoot, { recursive: true });
  const envDir = mkdtempSync(join(scratchRoot, "both-roles-release-env-"));
  let server: ViteDevServer | undefined;
  const close = async () => { try { await server?.close(); } finally { rmSync(envDir, { recursive: true }); } };
  try {
    server = await createServer({ configFile: join(ROOT, "vite.config.ts"), mode: "production", envDir,
      cacheDir: join(envDir, "vite-cache"),
      define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify("") },
      server: { host: "127.0.0.1", port: 43163, strictPort: true, open: false,
        proxy: { "/api": { target: "http://127.0.0.1:33163", changeOrigin: false } } } });
    await server.listen();
    return close;
  } catch (error) { await close(); throw error; }
}

export async function isolate(context: BrowserContext) {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    // This creates only a local WebAuthn challenge; no provider or sign-in action.
    if (url.pathname === "/api/auth/passkey/login/options" && route.request().method() === "POST") return route.continue();
    if (/^\/api\/(?:auth\/|chargebee\/|payments?\/|billing\/|checkout(?:\/|$)|work-email\/otp\/send$)/.test(url.pathname)) {
      throw new Error("Provider login and payment routes are forbidden in this release proof");
    }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, socket => {
    if (new URL(socket.url()).host === "127.0.0.1:43163") socket.connectToServer();
    else socket.close();
  });
}

/** Only send/delivery is simulated: the real verifier must consume this HMAC and mint its own receipt. */
export async function installDelivery(context: BrowserContext, db: Connection, domain: string,
  keys: { jwtSecret: string; workEmailHmacKey?: string }) {
  const env = { JWT_SECRET: keys.jwtSecret, WORK_EMAIL_HMAC_KEY: keys.workEmailHmacKey };
  const fingerprintSecret = workEmailFingerprintSecret(env);
  let code = "";
  let sends = 0;
  await context.route("**/api/work-email/otp/send", async route => {
    expect(route.request().method()).toBe("POST");
    const body = z.strictObject({ email: z.email() }).parse(route.request().postDataJSON());
    expect(body.email.endsWith(`@${domain}`), "only the fictional employer may receive a fixture code").toBe(true);
    code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const now = new Date();
    await db.execute("INSERT INTO workEmailOtpCodes (email, codeHash, attempts, expiresAt, createdAt) VALUES (?, ?, 0, ?, ?)",
      [workEmailStorageKeys(body.email, fingerprintSecret).write, hashCode(body.email, code, otpCodeHashSecret(env)), new Date(now.getTime() + 600_000), now]);
    sends += 1;
    await route.fulfill({ json: { sent: true } });
  });
  return { sends: () => sends, code: () => { if (!code) throw new Error("No local fixture code was delivered"); return code; },
    async assertConsumed(userId: number, email: string) {
      const key = workEmailStorageKeys(email, fingerprintSecret).write;
      const [rows] = await db.execute<RowDataPacket[]>(`SELECT
        (SELECT COUNT(*) FROM workEmailOtpCodes WHERE email=? AND consumedAt IS NOT NULL) AS codes,
        (SELECT COUNT(*) FROM workEmailOtpReceipts WHERE email=? AND userId=? AND purpose='work_email_enrollment' AND usedAt IS NOT NULL) AS receipts`, [key, key, userId]);
      expect(z.array(z.object({ codes: z.coerce.number(), receipts: z.coerce.number() })).parse(rows)).toEqual([{ codes: 1, receipts: 1 }]);
    } };
}

export async function facts(db: Connection, userId: number) {
  const [rows] = await db.execute<RowDataPacket[]>(`SELECT
    (SELECT COUNT(*) FROM referralRequests WHERE jobSeekerId=?) AS requests,
    (SELECT MIN(id) FROM referralRequests WHERE jobSeekerId=?) AS firstRequestId,
    (SELECT COUNT(*) FROM referralAttachments WHERE ownerId=? AND referralRequestId IS NOT NULL) AS attached,
    (SELECT COUNT(*) FROM operationalActivityLogs WHERE actorUserId=? AND action=?) AS dismissals,
    (SELECT COUNT(*) FROM profiles WHERE userId=? AND workEmailVerifiedAt IS NOT NULL) AS verified`,
  [userId, userId, userId, userId, BOTH_ROLES_PROMPT_DISMISS_ACTION, userId]);
  return z.array(z.object({ requests: z.coerce.number(), firstRequestId: z.number().nullable(), attached: z.coerce.number(),
    dismissals: z.coerce.number(), verified: z.coerce.number() })).length(1).parse(rows)[0];
}

export async function requestState(db: Connection, userId: number, requestId: number) {
  const [rows] = await db.execute<RowDataPacket[]>(`SELECT r.jobId, r.referrerId, r.status, r.personalPitch,
    r.waitingForCoverage, j.company FROM referralRequests r INNER JOIN jobs j ON j.id=r.jobId
    WHERE r.jobSeekerId=? AND r.id=?`, [userId, requestId]);
  return z.array(z.strictObject({ jobId: z.number().int().positive(), referrerId: z.number().nullable(), status: z.string(),
    personalPitch: z.string(), waitingForCoverage: z.union([z.literal(0), z.literal(1)]), company: z.string() })).length(1).parse(rows)[0];
}

/** Only geometry and rule names leave the browser; no account IDs, inputs, cookies or receipts. */
export async function capture(page: Page, info: TestInfo, name: string, controls: Locator[]) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const png = await page.screenshot({ path: info.outputPath(`both-roles-${name}.png`), fullPage: false, animations: "disabled" });
  const layout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
    overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth }));
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  const axe = await new AxeBuilder({ page }).include(await page.getByTestId("both-roles-sheet").count()
    ? '[data-testid="both-roles-sheet"]' : '[data-skipwait-screen="ask"]').analyze();
  const violations = axe.violations.map(item => ({ rule: item.id, impact: item.impact, nodes: item.nodes.length }));
  writeFileSync(info.outputPath(`both-roles-${name}-layout.json`), JSON.stringify({ layout, boxes, violations,
    png: { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } }, null, 2) + "\n");
  expect(layout.overflow, "no horizontal overflow").toBeLessThanOrEqual(0);
  expect({ width: layout.width, height: layout.height }).toEqual(page.viewportSize());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([layout.width, layout.height]);
  expect(violations, "axe accessibility violations").toEqual([]);
  for (let index = 0; index < controls.length; index += 1) {
    await expect(controls[index]).toBeVisible();
    await expect(controls[index]).toBeInViewport({ ratio: 1 });
    const box = boxes[index];
    if (!box) throw new Error("A required control has no layout box");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(layout.width);
    if (layout.width <= 390) {
      expect(box.width, "phone target width").toBeGreaterThanOrEqual(44);
      expect(box.height, "phone target height").toBeGreaterThanOrEqual(44);
    }
  }
}

export async function receipt(info: TestInfo, journey: "dismissal" | "verification", sources: BothRolesReleaseSourceHash[], checks: string[], viewport: { width: number; height: number }) {
  const sourceUnchanged = sources.every(source => sha256(source.file) === source.sha256);
  const path = info.outputPath("both-roles-release-receipt.json");
  writeFileSync(path, JSON.stringify({ journey, viewport, sources, sourceUnchanged, checks,
    real: ["local dev sign-in", "MySQL directory and request eligibility", "composer and resume upload", "request creation", "prompt read",
      ...(journey === "verification" ? ["work-email OTP verification", "account-bound receipt consumption and enrollment"] : ["durable dismissal and replay"])],
    simulated: ["job-link preview", ...(journey === "verification" ? ["work-email send, DNS and delivery; local HMAC code fixture"] : [])],
    trace: "off", activationProof: false, gaps: ["production/provider email", "canonical deployed release", "physical device and assistive technology", "supported-language coverage", "24-hour Sentry watch"] }, null, 2) + "\n");
  await info.attach("both-roles-release-receipt", { path, contentType: "application/json" });
  expect(sourceUnchanged, "the proof never changes its source or built API").toBe(true);
}
