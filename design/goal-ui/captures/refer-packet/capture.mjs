#!/usr/bin/env node
// Local fictional HTTP responses over the real conversation route. No provider or production access.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "vite";
import { apiFixture } from "../mobile-device-native-release/fixtures.mjs";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const output = resolve(process.argv[2] || fileURLToPath(new URL(".", import.meta.url)));
const scratch = mkdtempSync("/private/tmp/refer-packet-proof-");
const packetPath = resolve(root, "shared/referralPacket.ts");
const careersPath = resolve(root, "shared/careersSite.ts");
const packetSource = readFileSync(packetPath, "utf8");
assert.match(packetSource, /export const REFERRAL_PACKET_ENABLED = true;/);
const name = "Alexandria Ananya Fernández-Washington";
const jobUrl = "https://careers.native-fixture.example/jobs/platform-engineer-infrastructure-reliability-and-developer-experience";
const note = "Built reliable infrastructure for distributed services.\nLed an on-call rotation and incident recovery.\nThird original reason remains in the request.";
const request = {
  id: 601, title: "Platform Engineer", candidateMessage: note, candidateName: name,
  companyDomain: "native-fixture.example", companyName: "Native Fixture", companyInitials: "NF",
  jobFunction: "Engineering", targetRoleUrl: jobUrl, status: "approved", referrerId: 9,
  attachments: [{ id: 9, fileName: "Fictional_Resume.pdf", mimeType: "application/pdf", url: "/api/documents/9" }],
};
const report = {
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  fixtureOnly: true, productionEnabled: true, physicalClipboardProof: false,
  sourceHash: createHash("sha256").update(packetSource).digest("hex"), browser: "", captures: [], cases: [],
};
mkdirSync(output, { recursive: true });
const vite = await createServer({
  configFile: resolve(root, "vite.config.ts"), mode: "production", envDir: scratch,
  envPrefix: "REFER_PACKET_PROOF_UNUSED_", cacheDir: resolve(scratch, "vite-cache"),
  define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": '""', "import.meta.env.VITE_SENTRY_DSN": '""', "import.meta.env.VITE_CLARITY_PROJECT_ID": '""' },
  plugins: [{ name: "referral-packet-proof-only", enforce: "pre", transform(source, id) {
    const path = id.split("?")[0];
    if (path === packetPath) return { code: source.replace("export const REFERRAL_PACKET_ENABLED = true;", 'export const REFERRAL_PACKET_ENABLED = new URLSearchParams(location.search).get("packet-proof") !== "off";'), map: null };
    if (path === careersPath) return { code: source.replace("export const CAREERS_SITE_ENABLED = false;", "export const CAREERS_SITE_ENABLED = true;"), map: null };
  } }],
  server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false,
    fs: { allow: [root, realpathSync(resolve(root, "node_modules"))] } },
});
let browser;
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);
  assert.ok(overflow <= 0, `${label}: horizontal overflow ${overflow}`);
  const bytes = await page.screenshot({ path: resolve(output, `${label}.png`), fullPage: true, animations: "disabled" });
  report.captures.push({ name: label, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), horizontalOverflow: overflow,
    sha256: createHash("sha256").update(bytes).digest("hex") });
}
try {
  await vite.listen();
  const address = vite.httpServer.address();
  assert.ok(address && typeof address !== "string");
  browser = await chromium.launch({ headless: true });
  report.browser = browser.version();
  for (const width of [1280, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: width === 1280 ? 800 : width === 390 ? 664 : 568 },
      locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
    const fixture = apiFixture("referrer");
    const state = { kind: "accepted", copies: [], writes: [], unmocked: [], errors: [] };
    await context.addInitScript(() => {
      localStorage.setItem("skipwait:cookie-consent", "necessary");
      localStorage.setItem("sw:language-consent", "1");
      window.__packetProof = { copies: [], denied: false };
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => {
        if (window.__packetProof.denied) throw new DOMException("Fixture denied", "NotAllowedError");
        window.__packetProof.copies.push(text);
      } } });
    });
    await context.route("**/*", async route => {
      const incoming = route.request();
      const url = new URL(incoming.url());
      if (url.hostname !== "127.0.0.1") return route.abort("blockedbyclient");
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (incoming.method() !== "GET") state.writes.push({ path: url.pathname, method: incoming.method() });
      if (url.pathname.startsWith("/api/trpc/")) return json(url.pathname.slice("/api/trpc/".length).split(",")
        .map(procedure => ({ result: { data: { json: procedure === "auth.me" ? fixture.signedIn : null } } })));
      if (url.pathname === "/api/company-referrals/mine") return json({ requests: [] });
      if (url.pathname === "/api/company-referrals/601/preview") return json({ error: "Not an unaccepted preview" }, 404);
      if (url.pathname === "/api/company-referrals/601") {
        if (state.kind === "denied") return json({ error: "This thread is no longer available." }, 404);
        return json({ request: { ...request,
          ...(state.kind === "pending" ? { status: "pending", candidateName: null, attachments: [{ availability: "after_claim" }] } : {}),
          ...(state.kind === "revoked" ? { attachments: [{ ...request.attachments[0], url: null }] } : {}),
          ...(state.kind === "missing" ? { candidateName: null, candidateMessage: null, targetRoleUrl: null } : {}),
        } });
      }
      if (url.pathname === "/api/company-referrals/601/conversation") return json({ messages: [], referenceId: null });
      // OUTCOME-tracking (D-426) is on since 2026-12-17: the accepted conversation reads the private outcome state.
      if (url.pathname === "/api/company-referrals/601/outcomes") return json({ own: null, partner: null, revision: 0, canReport: true });
      if (url.pathname === "/api/careers-site") return json({ company: { name: "Native Fixture", domain: "native-fixture.example" },
        careersUrl: "https://careers.native-fixture.example/", checkedAt: "2026-12-05T12:00:00.000Z" });
      if (url.pathname === "/api/notifications/unread-count") return json({ count: 0 });
      if (url.pathname === "/api/notifications") return json({ notifications: [], unreadCount: 0 });
      if (url.pathname === "/api/account/preferences") return json({ preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
      if (url.pathname === "/api/account/signup-language" && incoming.method() === "POST") {
        return route.fulfill({ status: 204, body: "" });
      }
      const hit = fixture.routes.get(url.pathname);
      if (hit) return json(hit.body, hit.status);
      state.unmocked.push(url.pathname);
      return json({ error: "Not provided by local fixture" }, 404);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => state.errors.push(error.name));
    const visit = async enabled => {
      await page.goto(`http://127.0.0.1:${address.port}/conversation/601?packet-proof=${enabled ? "on" : "off"}`, { waitUntil: "networkidle", timeout: 90000 });
      if (state.kind === "denied") await page.getByRole("alert").filter({ hasText: "This thread isn’t available." }).waitFor();
      else await page.getByTestId("goal-referrer-conversation").waitFor();
      await page.evaluate(() => document.fonts.ready);
    };
    await visit(false);
    assert.equal(await page.getByRole("heading", { name: "Referral packet" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Mark as referred", exact: true }).count(), 1);
    await capture(page, `off-${width}`);
    await visit(true);
    const packet = page.getByRole("region", { name: "Referral packet", exact: true });
    await packet.waitFor();
    await page.getByRole("link", { name: /Open Native Fixture’s careers page/ }).waitFor();
    assert.equal(await page.locator("[data-g-primary]").count(), 1);
    for (const control of await packet.getByRole("button").all()) {
      const box = await control.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= (width < 641 ? 44 : 32));
    }
    await capture(page, `accepted-${width}`);
    const copyName = packet.getByRole("button", { name: "Copy full name", exact: true });
    await copyName.focus();
    await page.keyboard.press("Enter");
    await packet.getByRole("status").filter({ hasText: "Full name copied." }).waitFor();
    await copyName.click();
    await page.waitForFunction(() => window.__packetProof.copies.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__packetProof.copies), [name, name]);
    const axe = await new AxeBuilder({ page }).include('[data-testid="goal-referrer-conversation"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(axe.violations.map(item => ({ id: item.id, impact: item.impact })), []);
    report.cases.push({ name: `accepted-${width}`, copyByKeyboard: true, repeatedCopy: true, primaryActions: 1, axeViolations: 0 });
    if (width === 390) {
      await page.evaluate(() => { window.__packetProof.denied = true; });
      await packet.getByRole("button", { name: "Copy job link", exact: true }).click();
      await packet.getByRole("status").filter({ hasText: "Select the text and copy it manually" }).waitFor();
      assert.equal(await packet.getByText(jobUrl, { exact: true }).count(), 1);
      await capture(page, "copy-denied-390");
      await context.setOffline(true);
      await packet.waitFor({ state: "detached" });
      await capture(page, "offline-390");
      await context.setOffline(false);
      await packet.waitFor();
      for (const kind of ["pending", "revoked", "denied", "missing"]) {
        state.kind = kind;
        await visit(true);
        if (kind === "missing") {
          await packet.waitFor();
          // No shared field means no field copy button; the résumé link and its endorsement draft remain.
          assert.equal(await packet.getByRole("button", { name: /^Copy (full name|job link|seeker)/ }).count(), 0);
          assert.equal(await packet.getByRole("link", { name: /Download résumé/ }).count(), 1);
          assert.equal(await packet.getByRole("button", { name: "Copy endorsement note", exact: true }).count(), 1);
        } else assert.equal(await packet.count(), 0, kind);
        await capture(page, `${kind}-390`);
        report.cases.push({ name: kind, packetVisible: kind === "missing" });
      }
    }
    assert.ok(state.writes.every(write => write.method === "POST" && write.path === "/api/account/signup-language"), "No referral, message or money writes");
    assert.deepEqual(state.errors, []);
    assert.deepEqual(state.unmocked, []);
    await context.close();
  }
  assert.equal(readFileSync(packetPath, "utf8"), packetSource);
  writeFileSync(resolve(output, "local-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await vite.close();
  rmSync(scratch, { recursive: true, force: true });
}
