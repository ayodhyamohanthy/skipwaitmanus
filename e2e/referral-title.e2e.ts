import { copyFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Page, TestInfo } from "playwright/test";
import { catalogJobs, companies, companyDomains, companyJobSources, jobs, notifications, operationalActivityLogs, referralAttachments, referralRequests, savedRoles, tokenBalances, tokenTransactions, users } from "../drizzle/schema";
import * as db from "../server/db";
import { databaseReaders } from "../server/adminSupport";
import { devSignIn, expect, REASONS, REFERRER_COMPANY, resumePdfBuffer, SEEDED_REFERRER_EMAIL, test } from "./fixtures";
import { settleConsent } from "./consent";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("Referral title QA requires the isolated local e2e database");
process.env.DATABASE_URL = target.href;
const TITLE = "Staff Platform Engineer — Global reliability, distributed systems and developer experience";
// Deliberately different from the normalized snapshot, so a reader using jobs.title fails this journey.
const SOURCE_TITLE = `<b>${TITLE}</b>`;

async function capture(page: Page, info: TestInfo, name: string, width: number) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const artifact = info.outputPath(`${name}-${width}.png`);
  await page.screenshot({ path: artifact, fullPage: true });
  const destination = resolve(process.cwd(), "design/goal-ui/captures/xp-request-role-title");
  await mkdir(destination, { recursive: true });
  await copyFile(artifact, join(destination, `${name}-${width}.png`));
  await info.attach(`${name}-${width}`, { path: artifact, contentType: "image/png" });
}

for (const width of [1280, 390]) {
  test(`known referral title stays private and consistent through the real journey at ${width}`, async ({ context, page, referrerPage }, info) => {
    test.setTimeout(120_000);
    const fx = await db.getDb();
    if (!fx) throw new Error("Local e2e MySQL is unavailable");
    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const actor = await devSignIn(context, "Fictional Title Journey Seeker");
    const [seeker] = await fx.select({ id: users.id }).from(users).where(eq(users.email, actor.email));
    const [referrer] = await fx.select({ id: users.id }).from(users).where(eq(users.email, SEEDED_REFERRER_EMAIL));
    if (!seeker || !referrer) throw new Error("Missing journey identities");
    const beforeNotices = new Set((await fx.select({ id: notifications.id }).from(notifications).where(eq(notifications.userId, referrer.id))).map(row => row.id));
    let ownedCompanyId: number | undefined;
    let sourceId: number | undefined;
    let publicJobId: number | undefined;
    const startedAt = Date.now();
    try {
      let [company] = await fx.select({ id: companies.id, slug: companies.slug }).from(companies).innerJoin(companyDomains, eq(companyDomains.companyId, companies.id)).where(eq(companyDomains.domain, REFERRER_COMPANY)).limit(1);
      if (!company) {
        const [created] = await fx.insert(companies).values({ slug: `title-journey-${suffix}`, name: "Fictional Title Works", initials: "TW", industry: "Technology", location: "Remote", functions: '["Engineering"]', blurb: "Fictional local title journey company.", status: "listed" }).$returningId();
        if (!created) throw new Error("Company fixture insert failed");
        ownedCompanyId = created.id;
        await fx.insert(companyDomains).values({ companyId: created.id, domain: REFERRER_COMPANY, isPrimary: true });
        company = { id: created.id, slug: `title-journey-${suffix}` };
      }
      // The SEO directory describes only public web domains: this fixture also carries a
      // secondary public domain and the role's link on it, while acme.example stays the
      // primary domain that routes the request to the seeded referrer.
      const publicDomain = `title-journey-${suffix}.com`;
      await fx.insert(companyDomains).values({ companyId: company.id, domain: publicDomain, isPrimary: false });
      // A few seconds in the past: the DB timestamp has second precision and a rounded-up
      // check would read as future and fail the scan closed.
      const checkedAt = new Date(Date.now() - 30_000);
      const [source] = await fx.insert(companyJobSources).values({ companyId: company.id, provider: "greenhouse", boardToken: `title-${suffix}`, evidenceUrl: `https://${REFERRER_COMPANY}/careers`, status: "verified", verifiedAt: checkedAt, lastFetchedAt: checkedAt, lastCount: 1 }).$returningId();
      if (!source) throw new Error("Source fixture insert failed");
      sourceId = source.id;
      const [catalog] = await fx.insert(catalogJobs).values({ companyId: company.id, sourceId, externalId: `title-${suffix}`, title: SOURCE_TITLE, rawLocation: "Remote", locations: '["Remote"]', workMode: "remote", department: "Platform", jobFunction: "Engineering", level: 6, applyUrl: `https://careers.${publicDomain}/jobs/title-${suffix}`, snippet: "Build reliable infrastructure and useful tools for engineering teams.", publishedAt: checkedAt }).$returningId();
      if (!catalog) throw new Error("Catalog fixture insert failed");
      await page.setViewportSize({ width, height: 900 });
      await referrerPage.setViewportSize({ width, height: 900 });
      await page.goto(`/explore/${company.slug}`);
      await settleConsent(page);
      const section = page.getByRole("region", { name: "Jobs from the company careers site" });
      const role = section.locator("li").filter({ has: page.getByRole("heading", { name: SOURCE_TITLE, exact: true }) });
      await expect(role).toBeVisible();
      // Wait for the catalogue query so the pick is the existing catalogue job path.
      await expect(section.getByTestId("company-jobs-count")).toBeVisible();
      // The ask button names the role it asks about (a11y fix), so match the prefix within the row.
      await role.getByRole("button", { name: /^Ask for a referral/ }).click();
      const drawer = page.getByTestId("goal-drawer");
      await expect(drawer.getByRole("heading", { name: SOURCE_TITLE, exact: true })).toBeVisible();
      for (const [index, placeholder] of [/One result/, /Another result/, /A third reason/].entries()) await drawer.getByPlaceholder(placeholder).fill(REASONS[index]);
      await drawer.locator("input[type=file]").first().setInputFiles({ name: "fictional-title-resume.pdf", mimeType: "application/pdf", buffer: resumePdfBuffer() });
      const answered = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals");
      await drawer.getByRole("button", { name: "Send referral request", exact: true }).click();
      const response = await answered;
      expect(response.status()).toBe(201);
      const originalInput = response.request().postDataJSON();
      expect(originalInput.catalogJobId).toBe(catalog.id);
      const created = await response.json();
      const requestId = Number(created.requestId);
      expect(requestId).toBeGreaterThan(0);
      const [requestRow] = await fx.select().from(referralRequests).where(eq(referralRequests.id, requestId));
      const [stored] = await fx.select().from(jobs).where(eq(jobs.id, requestRow.jobId));
      expect(stored).toMatchObject({ title: SOURCE_TITLE, referralRoleTitle: TITLE, isPrivateReferral: true });
      const debits = () => fx.select().from(tokenTransactions).where(and(eq(tokenTransactions.userId, seeker.id), eq(tokenTransactions.kind, "credit_spend")));
      expect(await debits()).toHaveLength(1);
      await fx.update(catalogJobs).set({ title: "A later source title must not rewrite a sent request" }).where(eq(catalogJobs.id, catalog.id));
      const replayKey = response.request().headers()["idempotency-key"];
      if (!replayKey) throw new Error("The real composer did not send an idempotency key");
      const replay = await context.request.post("/api/company-referrals", { data: originalInput, headers: { "Idempotency-Key": replayKey } });
      expect(replay.ok(), await replay.text()).toBe(true);
      expect(await replay.json()).toMatchObject({ requestId, replayed: true });
      expect(await debits()).toHaveLength(1);
      expect((await fx.select().from(jobs).where(eq(jobs.id, requestRow.jobId)))[0].referralRoleTitle).toBe(TITLE);

      await referrerPage.goto("/queue");
      await settleConsent(referrerPage);
      await referrerPage.getByRole("listitem").filter({ hasText: TITLE }).click();
      await expect(referrerPage.getByRole("heading", { name: TITLE, exact: true })).toBeVisible();
      await expect(referrerPage.getByText("Identity and resume are shared after you accept", { exact: true })).toBeVisible();
      await capture(referrerPage, info, "queue-preview", width);
      const preview = await referrerPage.request.get(`/api/company-referrals/${requestId}/preview`);
      expect(preview.ok()).toBe(true);
      expect(JSON.stringify(await preview.json())).not.toMatch(/Fictional Title Journey Seeker|fileKey|\/api\/documents\//);
      const claim = await referrerPage.request.post(`/api/company-referrals/${requestId}/claim`);
      expect(claim.ok()).toBe(true);
      await referrerPage.goto(`/conversation/${requestId}`);
      await expect(referrerPage.getByText(TITLE, { exact: true }).first()).toBeVisible();
      await expect(referrerPage.getByText("Seeker · identity hidden", { exact: true })).toBeVisible();
      await capture(referrerPage, info, "claimed-private", width);
      await referrerPage.getByRole("button", { name: "Accept & connect", exact: true }).click();
      const accept = referrerPage.getByRole("group", { name: "Accept this request" });
      // D-511: the demo referrer has never worked with this seeker, so the honest answer is a profile match.
      await accept.getByRole("radio", { name: /^Profile match/ }).check();
      await accept.getByRole("checkbox").check();
      await accept.getByRole("button", { name: "Accept", exact: true }).click();
      await expect(referrerPage.getByText("Fictional Title Journey Seeker", { exact: true }).first()).toBeVisible();
      await expect(referrerPage.getByText(TITLE, { exact: true }).first()).toBeVisible();
      await capture(referrerPage, info, "referrer-accepted", width);
      await page.goto(`/conversation/${requestId}`);
      await expect(page.getByText(new RegExp(`^${TITLE} · SENT`, "i")).first()).toBeVisible();
      await capture(page, info, "seeker-accepted", width);
      await page.goto("/requests");
      await expect(page.getByText(TITLE, { exact: true }).first()).toBeVisible();
      await capture(page, info, "my-referrals", width);

      const [published] = await fx.insert(jobs).values({ title: `Genuine public role ${suffix}`, company: "Fictional Title Works QA", location: "Remote", seniority: "Senior", employmentType: "Full time", workMode: "Remote", description: "A genuine published control, not a private request target." }).$returningId();
      if (!published) throw new Error("Public control insert failed");
      publicJobId = published.id;
      const dbPublicRows = await db.listJobs({});
      expect(dbPublicRows.some(job => job.id === stored.id)).toBe(false);
      expect(dbPublicRows.some(job => job.id === published.id)).toBe(true);
      const publicList = await context.request.get("/api/jobs");
      const publicRows = (await publicList.json()).jobs;
      expect(publicRows.some((job: { id: number }) => job.id === stored.id)).toBe(false);
      expect(publicRows.some((job: { id: number }) => job.id === published.id)).toBe(true);
      expect(JSON.stringify(publicRows)).not.toMatch(/referralRoleTitle|isPrivateReferral/);
      const rpc = await context.request.get(`/api/trpc/jobs.list?input=${encodeURIComponent(JSON.stringify({ json: { query: TITLE } }))}`);
      expect(rpc.ok()).toBe(true);
      expect(JSON.stringify(await rpc.json())).not.toContain(TITLE);
      const refusedSave = await context.request.put(`/api/saved-roles/${stored.id}`);
      expect(refusedSave.status()).toBe(404);
      expect((await context.request.put(`/api/saved-roles/${published.id}`)).ok()).toBe(true);
      await fx.insert(savedRoles).values({ jobSeekerId: seeker.id, jobId: stored.id });
      expect((await db.listSavedRoles(seeker.id)).map(job => job.jobId)).toEqual([published.id]);
      expect((await db.listReferralRequests(seeker.id)).find(row => row.id === requestId)?.jobTitle).toBe(TITLE);
      expect((await db.listJobSeekerCompanyReferrals(seeker.id)).find(row => row.id === requestId)?.title).toBe(TITLE);
      expect((await db.listReferralLedger()).find(row => row.id === requestId)?.jobTitle).toBe(TITLE);
      expect((await databaseReaders.requests(seeker.id)).find(row => row.id === requestId)?.title).toBe(TITLE);
      await fx.update(jobs).set({ referralRoleTitle: null }).where(eq(jobs.id, stored.id));
      expect((await db.listJobSeekerCompanyReferrals(seeker.id)).find(row => row.id === requestId)?.title).toBe(SOURCE_TITLE);
      await fx.update(jobs).set({ referralRoleTitle: TITLE }).where(eq(jobs.id, stored.id));

      if (width === 1280) {
        const [resume] = await fx.insert(referralAttachments).values({ ownerId: seeker.id, fileName: "race-resume.pdf", fileKey: `title-race/${suffix}/resume`, mimeType: "application/pdf", fileSize: 10 }).$returningId();
        if (!resume) throw new Error("Race attachment fixture insert failed");
        // FIRST-REQUEST-FREE: this account already has one request, so the second one needs a card. Marked on the row the
        // first request created, and the update must match exactly one wallet or the race below fails for the wrong reason.
        const marked = await fx.update(tokenBalances).set({ cardValidatedAt: new Date() }).where(eq(tokenBalances.userId, seeker.id));
        expect(Number(marked[0]?.affectedRows ?? 0), "the seeker's wallet carries the card").toBe(1);
        const input = { catalogJobId: catalog.id, attachmentIds: [resume.id], idempotencyKey: `title-race-${suffix}`, personalPitch: REASONS.join("\n") };
        const raced = await Promise.all([db.createCompanyReferralRequest(seeker.id, input), db.createCompanyReferralRequest(seeker.id, input)]);
        expect(raced[0].requestId).toBe(raced[1].requestId);
        expect(raced.filter(result => result.replayed)).toHaveLength(1);
        const rows = await fx.select().from(referralRequests).where(and(eq(referralRequests.jobSeekerId, seeker.id), eq(referralRequests.idempotencyKey, input.idempotencyKey)));
        expect(rows).toHaveLength(1);
        expect(await debits()).toHaveLength(2);
        const [job] = await fx.select().from(jobs).where(eq(jobs.id, rows[0].jobId));
        expect(job).toMatchObject({ referralRoleTitle: "A later source title must not rewrite a sent request", isPrivateReferral: true });
      }
      info.annotations.push({ type: "referral-title proof", description: `Known catalog title through queue/claim/accept/both conversations/list at ${width}; replay one debit; public REST/tRPC/save isolation; no real account, provider or payment.` });
      expect(Date.now() - startedAt).toBeLessThan(120_000);
    } finally {
      const ownedRequests = await fx.select({ jobId: referralRequests.jobId }).from(referralRequests).where(eq(referralRequests.jobSeekerId, seeker.id));
      const noticeIds = (await fx.select({ id: notifications.id }).from(notifications).where(eq(notifications.userId, referrer.id))).map(row => row.id).filter(id => !beforeNotices.has(id));
      if (noticeIds.length) await fx.delete(notifications).where(inArray(notifications.id, noticeIds));
      await fx.delete(operationalActivityLogs).where(eq(operationalActivityLogs.actorUserId, seeker.id));
      await fx.delete(users).where(eq(users.id, seeker.id));
      const jobIds = [...ownedRequests.map(row => row.jobId), ...(publicJobId ? [publicJobId] : [])];
      if (jobIds.length) await fx.delete(jobs).where(inArray(jobs.id, jobIds));
      if (sourceId) await fx.delete(companyJobSources).where(eq(companyJobSources.id, sourceId));
      if (ownedCompanyId) await fx.delete(companies).where(eq(companies.id, ownedCompanyId));
    }
  });
}
