// Fictional local-MySQL terminal-state pixels. Never canonical or received-referral proof.
import { writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { referralRequests } from "../drizzle/schema";
import { getDb } from "../server/db";
import { trpcJson } from "../scripts/liveQaJourneyContracts.mjs";
import { attachResume, devSignIn, expect, expectCreated, isAskPost, sendAsk, test, writeAsk } from "./fixtures";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["localhost", "127.0.0.1"].includes(target.hostname)) throw Error("Seeker terminal fixtures refuse a non-local database");
process.env.DATABASE_URL = target.href;
const actorSchema = z.object({ id: z.number().int().positive() });
const createdSchema = z.object({ requestId: z.number().int().positive() });

for (const width of [320, 390, 1280]) {
  test(`fictional local seeker terminal states at ${width}px, not a real outcome`, async ({ context, page, baseURL, referrerPage }, info) => {
    if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") throw Error("Terminal fixture browser must stay on the local E2E origin");
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    await devSignIn(context, "Fictional Seeker Journey Fixture");
    const me = await context.request.get("/api/trpc/auth.me");
    expect(me.status()).toBe(200);
    const actor = actorSchema.parse(trpcJson(await me.json()));
    const db = await getDb();
    if (!db) throw Error("The migrated local E2E database is required");
    await page.goto("/ask");
    await writeAsk(page);
    await attachResume(page);
    const responsePromise = page.waitForResponse(response => isAskPost(response.request()));
    const sent = await sendAsk(page);
    expectCreated(sent.status);
    const { requestId } = createdSchema.parse(await (await responsePromise).json());
    const owned = and(eq(referralRequests.id, requestId), eq(referralRequests.jobSeekerId, actor.id));
    const original = (await db.select({ referrerId: referralRequests.referrerId }).from(referralRequests).where(owned).limit(1))[0];
    if (!original) throw Error("The new fixture request is missing");
    const referrerMe = await referrerPage.request.get("/api/trpc/auth.me");
    expect(referrerMe.status()).toBe(200);
    const referrerActor = actorSchema.parse(trpcJson(await referrerMe.json()));
    const captures: string[] = [];
    try {
      for (const [status, label] of [["intro_made", "Referred"], ["interview", "Interviewing"], ["offer", "Offer"], ["closed", "Closed"]] as const) {
        // Explicit fixture state only: no fabricated canonical transition, message or ATS receipt.
        await db.update(referralRequests).set({ status, referrerId: referrerActor.id }).where(owned);
        await page.goto(`/conversation/${requestId}`);
        await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        const capture = `fictional-local-${status}-${width}.png`;
        await page.screenshot({ path: info.outputPath(capture), fullPage: true });
        captures.push(capture);
        const tree = await page.locator("main").ariaSnapshot();
        expect(tree).toContain(label);
        await writeFile(info.outputPath(`fictional-local-${status}-${width}.yml`), tree);
      }
    } finally {
      await db.update(referralRequests).set({ status: "pending", referrerId: original.referrerId }).where(owned);
      const withdrawn = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
      expect(withdrawn.status(), "Withdraw only the fresh local fixture request").toBe(200);
      const mine = await context.request.get("/api/company-referrals/mine");
      expect(mine.status()).toBe(200);
      const rows = z.object({ requests: z.array(z.object({ id: z.number(), status: z.string() })) }).parse(await mine.json()).requests;
      expect(rows.find(row => row.id === requestId)?.status).toBe("withdrawn");
      await writeFile(info.outputPath(`fictional-local-terminal-${width}.json`), JSON.stringify({ source: "fictional local MySQL state fixtures", canonical: false, receivedReferralProved: false, width, captures, requestWithdrawn: true }, null, 2));
    }
  });
}
