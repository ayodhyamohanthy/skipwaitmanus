// Real local MySQL and two browser contexts; no hosted provider or canonical proof.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { users, sessionRevocations } from "../drizzle/schema";
import { devSignIn, expect, test } from "./fixtures";
import { settleConsent } from "./consent";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["localhost", "127.0.0.1"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("Device-session proof requires the local E2E database");
}
process.env.DATABASE_URL = target.href;
process.env.JWT_SECRET = process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else";
process.env.VITE_APP_ID = "skipwait";
const accountSchema = z.object({ signedIn: z.literal(true), account: z.object({ id: z.number().int().positive() }) });
const verdictSchema = z.object({ signedIn: z.boolean() });

for (const width of [375, 390]) {
  test(`signing out on a ${width}px phone preserves the same person's desktop session`, async ({ context, page, newContext, baseURL }, info) => {
    if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw new Error("Device-session browser must stay local");
    await page.setViewportSize({ width: 1280, height: 900 });
    await devSignIn(context, "Fictional Device Session Fixture");
    const current = await context.request.get("/api/dev-auth/session");
    expect(current.status()).toBe(200);
    const account = accountSchema.parse(await current.json()).account;
    const { getDb, revokeUserSessions } = await import("../server/db");
    const { sdk } = await import("../server/_core/sdk");
    const db = await getDb();
    if (!db) throw new Error("Local MySQL is required for device-session proof");
    const [owner] = await db.select({ openId: users.openId }).from(users).where(eq(users.id, account.id)).limit(1);
    if (!owner) throw new Error("The fictional local account is missing");
    const phone = await newContext();
    const phoneToken = await sdk.createSessionToken(owner.openId);
    await phone.addCookies([{ name: "app_session_id", value: phoneToken, url: baseURL }]);
    const phonePage = await phone.newPage();
    await phonePage.setViewportSize({ width, height: 844 });
    expect(accountSchema.parse(await (await phone.request.get("/api/dev-auth/session")).json()).account.id).toBe(account.id);
    await page.goto("/explore");
    await settleConsent(page);
    await phonePage.goto("/explore");
    await settleConsent(phonePage);
    await expect(page.getByRole("button", { name: "Account menu" }).first()).toBeVisible();
    await phonePage.getByRole("button", { name: "Account menu" }).first().click();
    const signedOut = phonePage.waitForResponse(response => response.url().endsWith("/api/dev-auth/logout") && response.request().method() === "POST");
    await phonePage.getByRole("menuitem", { name: "Sign out", exact: true }).click();
    expect((await signedOut).status()).toBe(200);
    expect(verdictSchema.parse(await (await phone.request.get("/api/dev-auth/session")).json()).signedIn).toBe(false);
    expect(accountSchema.parse(await (await context.request.get("/api/dev-auth/session")).json()).account.id).toBe(account.id);
    expect(await sdk.verifySession(phoneToken)).toBeNull();
    await phone.addCookies([{ name: "app_session_id", value: phoneToken, url: baseURL }]);
    expect(verdictSchema.parse(await (await phone.request.get("/api/dev-auth/session")).json()).signedIn).toBe(false);
    await phone.clearCookies();
    await page.reload();
    await expect(page.getByRole("button", { name: "Account menu" }).first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(`desktop-remains-signed-in-${width}.png`), fullPage: true });
    await phonePage.screenshot({ path: info.outputPath(`phone-signed-out-${width}.png`), fullPage: true });
    const receipts = await db.select().from(sessionRevocations).where(eq(sessionRevocations.userId, account.id));
    expect(receipts).toHaveLength(1);
    // Explicit security revocation still invalidates both the surviving device
    // and a freshly issued second device; ordinary logout never moved this cutoff.
    const replacement = await sdk.createSessionToken(owner.openId);
    await new Promise<void>(resolve => setTimeout(resolve, 1100));
    await revokeUserSessions(owner.openId);
    expect(await sdk.verifySession(replacement)).toBeNull();
    expect(verdictSchema.parse(await (await context.request.get("/api/dev-auth/session")).json()).signedIn).toBe(false);
  });
}
