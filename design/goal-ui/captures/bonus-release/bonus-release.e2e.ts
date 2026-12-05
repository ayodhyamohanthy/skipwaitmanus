import { adminCompanyCreateSchema, adminCompanyResponseSchema } from "../../../../shared/companies";
import { REFERRAL_BONUS_HONESTY } from "../../../../shared/moneyCopy";
import { BONUS_REPORT_LIMIT_MESSAGE, BONUS_SOURCE_DOMAIN_ERROR, bonusDetailResponseSchema, bonusListResponseSchema } from "../../../../shared/referralBonus";
import { devSignIn, expect, test, uniqueSuffix } from "../../../../e2e/fixtures";
import { ORIGIN, capture, isolate, openCompany, signInAdmin, startPreview, stopPreview } from "./bonusReleaseHarness";

test.beforeAll(startPreview);
test.afterAll(stopPreview);

for (const sample of [
  { width: 1280, height: 900, currency: "INR", amount: "50000", figure: "Up to ₹50,000", upTo: true },
  { width: 390, height: 844, currency: "USD", amount: "2000", figure: "$2,000", upTo: false },
  { width: 320, height: 720, currency: "JPY", amount: "100000", figure: "¥100,000", upTo: false },
]) {
  test(`sourced employer fact lifecycle at ${sample.width}px (${sample.currency})`, async ({ context, page, newContext, referrerPage }) => {
    test.setTimeout(180_000);
    const viewport = { width: sample.width, height: sample.height };
    await page.setViewportSize(viewport);
    await referrerPage.setViewportSize(viewport);
    await isolate(context);
    await isolate(referrerPage.context());
    const admin = await newContext();
    await isolate(admin);
    await signInAdmin(admin);
    const suffix = uniqueSuffix();
    const companyInput = adminCompanyCreateSchema.parse({
      name: `Example Bonus QA ${suffix}`, slug: `bonus-qa-${suffix}`, initials: "EQ",
      industry: "Technology", location: "Remote", functions: ["Engineering"],
      blurb: "Fictional employer used only for local release verification.",
      primaryDomain: `bonus-${suffix}.example`, status: "listed",
    });
    const created = await admin.request.post("/api/admin/companies", { data: companyInput });
    expect(created.status()).toBe(201);
    const company = adminCompanyResponseSchema.parse(await created.json()).company;
    const adminPage = await admin.newPage();
    await adminPage.setViewportSize(viewport);
    const row = adminPage.locator("li").filter({ has: adminPage.getByText(company.name, { exact: true }) });
    const fact = page.getByLabel("Employer referral programme", { exact: true });
    const sourceUrl = `https://careers.${company.primaryDomain}/referral-programme`;
    const checked = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(checked));
    try {
      await openCompany(page, company.slug, company.name);
      await expect(fact).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Ask for a referral", exact: true }).first()).toBeVisible();
      await capture(page, "absent", sample.width);
      expect((await context.request.get("/api/admin/company-bonus-reports")).status()).toBe(401);

      await adminPage.goto("/admin/bonuses");
      await row.getByRole("button", { name: "Edit", exact: true }).click();
      await row.getByLabel("Amount", { exact: true }).fill(sample.amount);
      await row.getByLabel("Currency", { exact: true }).fill(sample.currency);
      await row.getByLabel("Up to this amount", { exact: true }).setChecked(sample.upTo);
      await row.getByLabel("Checked on", { exact: true }).fill(checked);
      const source = row.getByLabel("Source on the company's own site", { exact: true });
      await source.fill(`https://lookalike-${company.primaryDomain}/programme`);
      const refused = adminPage.waitForResponse(response => response.request().method() === "PUT"
        && new URL(response.url()).pathname === `/api/admin/company-bonuses/${company.id}`);
      await row.getByRole("button", { name: "Save figure", exact: true }).click();
      expect((await refused).status()).toBe(400);
      await expect(row.getByRole("alert")).toHaveText(BONUS_SOURCE_DOMAIN_ERROR(company.name));
      await source.fill(sourceUrl);
      const saved = adminPage.waitForResponse(response => response.request().method() === "PUT"
        && new URL(response.url()).pathname === `/api/admin/company-bonuses/${company.id}`);
      await row.getByRole("button", { name: "Save figure", exact: true }).click();
      expect((await saved).status()).toBe(200);
      await expect(row.getByLabel("Amount", { exact: true })).toHaveCount(0);
      await capture(adminPage, "admin-published", sample.width, row);

      await openCompany(page, company.slug, company.name);
      await expect(fact).toContainText(`${company.name}'s own referral programme: ${sample.figure}`);
      await expect(fact).toContainText(`checked ${date}`);
      await expect(fact.getByText(REFERRAL_BONUS_HONESTY, { exact: true })).toBeVisible();
      await expect(fact.getByRole("link", { name: `careers.${company.primaryDomain}`, exact: true })).toHaveAttribute("href", sourceUrl);
      await expect(fact.locator("[data-g-primary]")).toHaveCount(0);
      await expect(page).not.toHaveTitle(/bonus/i);
      const publicRead = await context.request.get("/api/company-bonuses", { headers: { "Cache-Control": "no-cache" } });
      expect(publicRead.status()).toBe(200);
      expect(bonusListResponseSchema.parse(await publicRead.json()).bonuses.some(item => item.company.slug === company.slug)).toBe(true);
      await capture(page, "published", sample.width);
      const signIn = fact.getByRole("link", { name: "Sign in to report a wrong figure", exact: true });
      await expect(signIn).toHaveAttribute("href", `/sign-in?returnTo=${encodeURIComponent(`/explore/${company.slug}`)}`);
      await signIn.focus();
      await signIn.press("Enter");
      await expect(page).toHaveURL(`${ORIGIN}/sign-in?returnTo=${encodeURIComponent(`/explore/${company.slug}`)}`);

      await page.goto("/explore");
      await expect(page.getByRole("list", { name: "Companies", exact: true })).toBeVisible();
      await expect(fact).toHaveCount(0);
      await expect(page.getByText(/own referral programme:|Sign in to report a wrong figure/)).toHaveCount(0);
      await openCompany(referrerPage, company.slug, company.name);
      await expect(referrerPage.getByLabel("Employer referral programme", { exact: true })).toContainText(sample.figure);
      await expect(referrerPage.getByRole("button", { name: "Report a wrong figure", exact: true })).toBeVisible();
      await capture(referrerPage, "referrer", sample.width);

      const member = await newContext();
      await isolate(member);
      await devSignIn(member, "Example Bonus Reporter");
      expect((await member.request.get("/api/admin/company-bonuses")).status()).toBe(403);
      expect((await member.request.get("/api/admin/company-bonus-reports")).status()).toBe(403);
      const memberPage = await member.newPage();
      await memberPage.setViewportSize(viewport);
      await openCompany(memberPage, company.slug, company.name);
      const report = memberPage.getByRole("button", { name: "Report a wrong figure", exact: true });
      await report.focus();
      await report.press("Enter");
      await memberPage.getByRole("combobox", { name: "Reason", exact: true }).selectOption("source_gone");
      const note = `Synthetic release check ${suffix}`;
      await memberPage.getByLabel("Note (optional)", { exact: true }).fill(note);
      const reported = memberPage.waitForResponse(response => response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/company-bonuses/${company.slug}/reports`);
      await memberPage.getByRole("button", { name: "Send report", exact: true }).click();
      expect((await reported).status()).toBe(201);
      await expect(memberPage.getByRole("status").filter({ hasText: `Thank you. We will check ${company.name}'s page.` })).toBeVisible();
      await capture(memberPage, "reported", sample.width);
      for (let additional = 0; additional < 4; additional += 1) {
        expect((await member.request.post(`/api/company-bonuses/${company.slug}/reports`, {
          data: { reason: "figure_changed", note: null, suggestedSourceUrl: null },
        })).status()).toBe(201);
      }
      await openCompany(memberPage, company.slug, company.name);
      await memberPage.getByRole("button", { name: "Report a wrong figure", exact: true }).click();
      const limited = memberPage.waitForResponse(response => response.status() === 429
        && new URL(response.url()).pathname === `/api/company-bonuses/${company.slug}/reports`);
      await memberPage.getByRole("button", { name: "Send report", exact: true }).click();
      expect((await limited).status()).toBe(429);
      await expect(memberPage.getByRole("alert")).toHaveText(BONUS_REPORT_LIMIT_MESSAGE);
      await expect(memberPage.getByText(`Thank you. We will check ${company.name}'s page.`, { exact: true })).toHaveCount(0);
      await capture(memberPage, "report-limit", sample.width);

      await adminPage.reload();
      const ownReport = adminPage.locator("li").filter({ has: adminPage.getByText(note, { exact: true }) });
      const decided = adminPage.waitForResponse(response => response.request().method() === "POST"
        && /^\/api\/admin\/company-bonus-reports\/\d+\/decision$/.test(new URL(response.url()).pathname));
      await ownReport.getByRole("button", { name: "Fixed", exact: true }).click();
      expect((await decided).status()).toBe(200);
      await expect(ownReport).toHaveCount(0);

      // Abort only this optional read; the shared fixture still rejects all real 5xx/page errors.
      await page.route("**/api/company-bonuses", route => route.abort("failed"));
      const failed = page.waitForEvent("requestfailed", request => new URL(request.url()).pathname === "/api/company-bonuses");
      await page.goto(`/explore/${company.slug}`);
      await failed;
      await expect(fact).toHaveCount(0);
      await capture(page, "optional-read-failed", sample.width);
      await page.getByRole("button", { name: "Ask for a referral", exact: true }).first().click();
      await expect(page.getByTestId("goal-drawer").getByLabel("Job link", { exact: true })).toBeVisible();
      await page.unroute("**/api/company-bonuses");

      await row.getByRole("button", { name: "Edit", exact: true }).click();
      await row.getByRole("button", { name: "Withdraw", exact: true }).click();
      const withdrawn = adminPage.waitForResponse(response => response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/admin/company-bonuses/${company.id}/withdraw`);
      await row.getByRole("button", { name: "Confirm withdraw", exact: true }).click();
      expect((await withdrawn).status()).toBe(200);
      const detail = await context.request.get(`/api/company-bonuses/${company.slug}`, { headers: { "Cache-Control": "no-cache" } });
      expect(detail.status()).toBe(200);
      expect(bonusDetailResponseSchema.parse(await detail.json()).state).toBe("not_published");
      const list = await context.request.get("/api/company-bonuses", { headers: { "Cache-Control": "no-cache" } });
      expect(list.status()).toBe(200);
      expect(bonusListResponseSchema.parse(await list.json()).bonuses.some(item => item.company.slug === company.slug)).toBe(false);
      await openCompany(page, company.slug, company.name); // Full navigation resets React Query; routing disables HTTP cache.
      await expect(fact).toHaveCount(0);
      await capture(page, "withdrawn", sample.width);
    } finally {
      // Only this test's company is touched. Keep private reports/audit receipts for diagnosis.
      try {
        const withdrawn = await admin.request.post(`/api/admin/company-bonuses/${company.id}/withdraw`);
        expect([200, 404]).toContain(withdrawn.status());
      } finally {
        const hidden = await admin.request.patch(`/api/admin/companies/${company.id}`, { data: { status: "hidden" } });
        expect(hidden.status()).toBe(200);
        expect(adminCompanyResponseSchema.parse(await hidden.json()).company.status).toBe("hidden");
      }
    }
  });
}
