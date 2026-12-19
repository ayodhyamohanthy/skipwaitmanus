#!/usr/bin/env node
// DEVICE-SIGNIN-seeker-release (D-437 (3)): proves the seeker passkey journey on skipwait.me before the founder's
// real-device check. Signs in as the public demo seeker (password from the repository secret, never logged), uses
// Chrome's virtual authenticator, and walks: add a passkey -> sign out -> sign in through autofill -> sign out ->
// sign in with "Use a saved passkey" -> remove the passkey. It leaves no passkey behind. Manual dispatch only.
import { mkdir, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNTS, ORIGIN, redactor } from "./live-qa-signed-in.mjs";

export const PASSKEY_STEPS = Object.freeze(["sign-in", "offer", "add", "sign-out", "autofill-sign-in", "button-sign-in", "remove"]);
export const VIEWPORTS = Object.freeze([{ label: "desktop", width: 1280, height: 900 }, { label: "phone", width: 375, height: 812 }]);

/** A step result line for the run summary; never carries a password, cookie or credential id. */
export function stepLine(viewport, step, ok, detail = "") {
  return `| ${viewport} | ${step} | ${ok ? "pass" : "FAIL"} | ${String(detail).replace(/\|/g, "/").slice(0, 200)} |`;
}

async function listStatus(context) {
  const response = await context.request.get(`${ORIGIN}/api/auth/passkey/list`, { failOnStatusCode: false });
  const body = response.ok() ? await response.json().catch(() => null) : null;
  return { status: response.status(), count: Array.isArray(body?.credentials) ? body.credentials.length : null };
}

async function signOut(page, context) {
  await page.goto("about:blank");
  await context.request.post(`${ORIGIN}/api/auth/workos/logout`, { failOnStatusCode: false });
  await context.clearCookies();
}

export async function runPasskeyJourney({ launch, password, outDir, log = console.log }) {
  const lines = ["| Viewport | Step | Result | Detail |", "|---|---|---|---|"];
  let failed = false;
  const browser = await launch();
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      // The cookie bar is a fixed overlay; record the essential-only choice first so it never covers a button.
      await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ } });
      const page = await context.newPage();
      const pageText = async () => (await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
      const record = async (step, ok, detail) => {
        lines.push(stepLine(viewport.label, step, ok, detail));
        log(`${viewport.label} ${step}: ${ok ? "pass" : "FAIL"} ${detail ?? ""}`);
        await page.screenshot({ path: path.join(outDir, `${viewport.label}-${PASSKEY_STEPS.indexOf(step) + 1}-${step}.png`) }).catch(() => {});
        if (!ok) { failed = true; throw new Error(`${viewport.label} ${step} failed: ${await pageText()}`); }
      };
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      try {
        const signIn = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS.seeker.email, password }, failOnStatusCode: false, maxRedirects: 0 });
        await page.goto(`${ORIGIN}/explore`, { waitUntil: "networkidle" });
        await record("sign-in", signIn.status() === 200, `status ${signIn.status()}`);
        const before = await listStatus(context);
        if (before.count) { await record("offer", true, `skipped: the demo seeker already holds ${before.count} passkey(s)`); }
        else await record("offer", await page.getByText("Sign in faster next time").isVisible().catch(() => false), "one-time offer inside the app");
        await page.goto(`${ORIGIN}/sign-in?passkeys=manage`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "Add a passkey on this device" }).click();
        await page.getByText("Passkey saved.").first().waitFor({ timeout: 20_000 });
        const added = await listStatus(context);
        await record("add", added.status === 200 && (added.count ?? 0) >= 1, `list ${added.status}, ${added.count} passkey(s)`);
        await signOut(page, context);
        const out = await listStatus(context);
        await record("sign-out", out.status === 401 || out.status === 403, `list answers ${out.status}`);
        await page.goto(`${ORIGIN}/sign-in`);
        await page.waitForURL(url => !url.pathname.startsWith("/sign-in"), { timeout: 20_000 }).catch(() => {});
        const auto = await listStatus(context);
        await record("autofill-sign-in", auto.status === 200, `landed on ${new URL(page.url()).pathname}, list ${auto.status}`);
        await signOut(page, context);
        await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: false });
        await page.goto(`${ORIGIN}/sign-in`, { waitUntil: "networkidle" });
        await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: true });
        // D-440: the saved-passkey button sits behind "More ways to sign in" on the default layout.
        const more = page.getByRole("button", { name: "More ways to sign in" });
        if (await more.count()) await more.first().click();
        await page.getByRole("button", { name: /Use a saved passkey/ }).click();
        await page.waitForURL(url => !url.pathname.startsWith("/sign-in"), { timeout: 20_000 }).catch(() => {});
        const button = await listStatus(context);
        await record("button-sign-in", button.status === 200, `landed on ${new URL(page.url()).pathname}, list ${button.status}`);
      } catch (error) {
        failed = true;
        lines.push(stepLine(viewport.label, "stopped", false, `${error.message} | page: ${await pageText()}`));
      } finally {
        // Remove through the page first (the step people take), then make sure through the API that nothing is left.
        let removedInPage = false;
        try {
          await page.goto(`${ORIGIN}/sign-in?passkeys=manage`, { waitUntil: "networkidle" });
          for (let i = 0; i < 5 && await page.getByRole("button", { name: /^Remove / }).first().isVisible().catch(() => false); i++) {
            await page.getByRole("button", { name: /^Remove / }).first().click({ timeout: 10_000 });
            await page.getByRole("button", { name: "Confirm removal" }).click({ timeout: 10_000 });
            await page.getByText("Passkey removed.").waitFor({ timeout: 15_000 });
            removedInPage = true;
          }
        } catch (error) { lines.push(stepLine(viewport.label, "remove-in-page", false, `${error.message.split("\n")[0]} | page: ${await pageText()}`)); }
        const list = await context.request.get(`${ORIGIN}/api/auth/passkey/list`, { failOnStatusCode: false });
        const ids = list.ok() ? ((await list.json().catch(() => ({}))).credentials ?? []).map(c => c.id) : [];
        for (const credentialId of ids) await context.request.post(`${ORIGIN}/api/auth/passkey/revoke`, { data: { credentialId }, failOnStatusCode: false });
        const left = await listStatus(context);
        const clean = left.status === 200 ? left.count === 0 : left.status === 403;
        lines.push(stepLine(viewport.label, "remove", removedInPage && clean, `${removedInPage ? "removed in the page" : "page removal failed"}; ${left.status === 200 ? `${left.count} passkey(s) left` : `list ${left.status}`}`));
        if (!(removedInPage && clean)) failed = true;
        await context.close();
      }
    }
  } catch (error) {
    failed = true;
    log(`passkey journey stopped: ${error.message}`);
  } finally { await browser.close(); }
  return { code: failed ? 1 : 0, markdown: `## Seeker passkey journey on ${ORIGIN}\n\n${lines.join("\n")}\n` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const password = process.env.REVIEWER_SEEKER_PASSWORD ?? "";
  const redact = redactor([password]);
  const outDir = "live-qa";
  if (!password) { console.error("live-qa-passkey: REVIEWER_SEEKER_PASSWORD is not set"); process.exit(2); }
  await mkdir(outDir, { recursive: true });
  const { chromium } = await import("playwright");
  const { code, markdown } = await runPasskeyJourney({ launch: () => chromium.launch(), password, outDir, log: line => console.log(redact(line)) });
  await writeFile(path.join(outDir, "summary.json"), JSON.stringify({ kind: "passkey", code }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, redact(markdown));
  console.log(redact(markdown));
  process.exit(code);
}
