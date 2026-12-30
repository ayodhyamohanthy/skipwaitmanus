// SEO-company-pages (D-430/D-537, D-497): the composed company-door proof on the released
// switch. It drives the real built server against the prepared MySQL 8 database with one
// synthetic directory company, a hidden company, an empty one, a failing source, a stale
// source, an expired snapshot and one worldwide snapshot. Fictional data only: no real
// person, provider call, request or payment is made. The browser journeys run signed out
// and use the existing composer; nothing is sent.
import { randomUUID } from "node:crypto";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect, test, type Page, type TestInfo } from "playwright/test";
import { dismissConsentBanner } from "./consent";
import { serializeCompanySeoSnapshot, type CompanySeoSnapshotInput } from "../server/companySeoSnapshot";
import { COMPANY_SEO_ENABLED, companySeoDocumentSchema } from "../shared/companySeo";
import { renderCompanySeoHtml } from "../shared/companySeoHtml";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname)) {
  throw new Error("Company SEO composed proof refuses a non-local MySQL database");
}

const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
const slugs = {
  listed: `seo-listed-${suffix}`,
  hidden: `seo-hidden-${suffix}`,
  empty: `seo-empty-${suffix}`,
  failing: `seo-failing-${suffix}`,
  stale: `seo-stale-${suffix}`,
  expired: `seo-expired-${suffix}`,
};
const domains = {
  listed: `seo-listed-${suffix}.com`,
  listedAlias: `seo-alias-${suffix}.com`,
  hidden: `seo-hidden-${suffix}.com`,
  empty: `seo-empty-${suffix}.com`,
  failing: `seo-failing-${suffix}.com`,
  stale: `seo-stale-${suffix}.com`,
  expired: `seo-expired-${suffix}.com`,
  worldwide: `seo-worldwide-${suffix}.com`,
};
const names = {
  listed: "Cedar SEO Fixture",
  hidden: "Hidden SEO Fixture",
  empty: "Empty SEO Fixture",
  failing: "Failing SEO Fixture",
  stale: "Stale SEO Fixture",
  expired: "Expired SEO Fixture",
  worldwide: "Worldwide SEO Fixture",
};
const openTitle = "Senior Platform Engineer";
const openTitleTwo = "Product Designer";
const closedCanary = `closed-catalog-canary-${suffix}`;
const privateCanary = `private-referral-canary-${suffix}`;
const worldwideTitle = "Staff Payments Engineer";
const worldwideJobUrl = `https://${domains.worldwide}/careers/role-1`;

let pool: Pool;
let companyIds: number[] = [];

function iso(ms: number): string { return new Date(ms).toISOString(); }
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

async function insertCompany(slug: string, name: string, domain: string, status: "listed" | "hidden"): Promise<number> {
  const now = new Date();
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO companies (slug,name,initials,industry,location,functions,blurb,status,sortOrder,createdAt,updatedAt)
     VALUES (?,?,?,'Technology','Remote','["Engineering"]','Fictional company SEO fixture.',?,0,?,?)`,
    [slug, name, name.slice(0, 2).toUpperCase(), status, now, now],
  );
  const id = result.insertId;
  companyIds.push(id);
  await pool.execute("INSERT INTO companyDomains (companyId,domain,isPrimary,createdAt) VALUES (?,?,1,?)", [id, domain, now]);
  return id;
}

async function insertSource(companyId: number, input: { provider: string; token: string; status: "verified" | "failing"; fetchedAt: Date }): Promise<number> {
  const [result] = await pool.execute<ResultSetHeader>(
    `INSERT INTO companyJobSources (companyId,provider,boardToken,evidenceUrl,verifiedAt,lastFetchedAt,lastCount,status,createdAt,updatedAt)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [companyId, input.provider, input.token, `https://${domains.listed}/careers`, input.fetchedAt, input.fetchedAt, 2, input.status, input.fetchedAt, input.fetchedAt],
  );
  return result.insertId;
}

async function insertCatalogJob(companyId: number, sourceId: number, input: { externalId: string; title: string; applyUrl: string; closedAt?: Date }): Promise<void> {
  const now = new Date();
  await pool.execute(
    `INSERT INTO catalogJobs (companyId,sourceId,externalId,title,rawLocation,locations,workMode,department,jobFunction,level,applyUrl,snippet,publishedAt,createdAt,updatedAt,firstSeenAt,lastSeenAt,closedAt)
     VALUES (?,?,?,?,?,?,'remote','Platform','Engineering',5,?,'Fixture role.',?,?,?,?,?,?)`,
    [companyId, sourceId, input.externalId, input.title, "Remote", '["Remote"]', input.applyUrl,
      new Date(now.getTime() - HOUR), now, now, now, now, input.closedAt ?? null],
  );
}

async function insertSnapshotRow(domain: string, companyId: number | null, input: CompanySeoSnapshotInput, nowMs: number): Promise<void> {
  const serialized = serializeCompanySeoSnapshot(input, nowMs);
  const payload = serialized.payload;
  await pool.execute(
    `INSERT INTO companySeoSnapshots (domain,companyId,schemaVersion,refreshGeneration,generation,payload,digest,checkedAt,expiresAt,generatedAt,contentLastmod,updatedAt)
     VALUES (?,?,1,1,1,?,?,?,?,?,NULL,?)`,
    [domain, companyId, serialized.json, serialized.digest, new Date(payload.checkedAt), new Date(payload.validUntil),
      new Date(payload.generatedAt), new Date(nowMs)],
  );
}

function directorySnapshotInput(slugValue: string, domain: string, name: string, ms: { checked: number; generated: number; expires: number }, title: string): CompanySeoSnapshotInput {
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug: slugValue, domain },
    canonicalPath: `/explore/${slugValue}`, name, officialWebsite: `https://${domain}`,
    jobs: [{
      id: "public-role-1", sourceKey: "greenhouse-1", title, locations: ["Remote"], level: 5,
      jobFunction: "Engineering", publishedAt: null, applyUrl: `https://${domain}/careers/role-1`,
    }],
    sources: [{ key: "greenhouse-1", provider: "greenhouse", boardUrl: `https://job-boards.greenhouse.io/${slugValue}`, checkedAt: iso(ms.checked) }],
    checkedAt: iso(ms.checked), total: 1, truncated: false, generatedAt: iso(ms.generated), validUntil: iso(ms.expires),
  };
}

test.beforeAll(async () => {
  const now = new Date();
  pool = mysql.createPool({
    host: target.hostname, port: Number(target.port || 3306),
    user: decodeURIComponent(target.username), password: decodeURIComponent(target.password),
    database: decodeURIComponent(target.pathname.slice(1)), connectionLimit: 4, timezone: "Z",
  });
  await pool.query("SELECT 1");

  // 1. A listed directory company with one verified catalogue source and two open jobs.
  const listedId = await insertCompany(slugs.listed, names.listed, domains.listed, "listed");
  await pool.execute("INSERT INTO companyDomains (companyId,domain,isPrimary,createdAt) VALUES (?,?,0,?)", [listedId, domains.listedAlias, now]);
  // A few seconds in the past: the DB timestamp has second precision, and a rounded-up
  // value would read as a future check and fail closed as stale.
  const fetchedAt = new Date(now.getTime() - 30_000);
  const listedSource = await insertSource(listedId, { provider: "greenhouse", token: `seo-${suffix}`, status: "verified", fetchedAt });
  await insertCatalogJob(listedId, listedSource, { externalId: `open-1-${suffix}`, title: openTitle, applyUrl: `https://${domains.listed}/careers/open-1` });
  await insertCatalogJob(listedId, listedSource, { externalId: `open-2-${suffix}`, title: openTitleTwo, applyUrl: `https://${domains.listed}/careers/open-2` });
  await insertCatalogJob(listedId, listedSource, { externalId: `closed-${suffix}`, title: closedCanary, applyUrl: `https://${domains.listed}/careers/closed`, closedAt: now });

  // A legacy private referral target must never reach any public channel.
  await pool.execute(
    `INSERT INTO jobs (title,isPrivateReferral,company,location,seniority,employmentType,workMode,description,publishedAt,createdAt,updatedAt)
     VALUES (?,1,?,?,?,?,?,?,?,?,?)`,
    [privateCanary, names.listed, "Remote", "Senior", "Full-time", "Remote", "Private referral target.", now, now, now],
  );

  // 2. Hidden directory company: never described and never a worldwide fallback.
  await insertCompany(slugs.hidden, names.hidden, domains.hidden, "hidden");
  // 3. Listed company with no readable source: a healthy empty document, not indexable.
  await insertCompany(slugs.empty, names.empty, domains.empty, "listed");
  // 4. Listed company whose verified source keeps failing, and 5. whose source is stale.
  const failingId = await insertCompany(slugs.failing, names.failing, domains.failing, "listed");
  await insertSource(failingId, { provider: "greenhouse", token: `fail-${suffix}`, status: "failing", fetchedAt: now });
  const staleId = await insertCompany(slugs.stale, names.stale, domains.stale, "listed");
  await insertSource(staleId, { provider: "greenhouse", token: `stale-${suffix}`, status: "verified", fetchedAt: new Date(Date.now() - 8 * HOUR) });

  // 6. Retained expired evidence for a failing source: historical integrity only.
  const expiredId = await insertCompany(slugs.expired, names.expired, domains.expired, "listed");
  await insertSource(expiredId, { provider: "greenhouse", token: `expired-${suffix}`, status: "failing", fetchedAt: now });
  await insertSnapshotRow(domains.expired, expiredId, directorySnapshotInput(
    slugs.expired, domains.expired, names.expired,
    { checked: Date.now() - 8 * HOUR, generated: Date.now() - 8 * HOUR, expires: Date.now() - 7 * HOUR }, `Expired Role ${suffix}`,
  ), Date.now() - 8 * HOUR);

  // 7. A current worldwide snapshot published from a proven-domain read's shape.
  const nowMs = Date.now();
  await insertSnapshotRow(domains.worldwide, null, {
    version: 1, state: "ready", identity: { kind: "worldwide", domain: domains.worldwide },
    canonicalPath: `/companies/${domains.worldwide}`, name: names.worldwide, officialWebsite: `https://${domains.worldwide}`,
    jobs: [{
      id: "public-role-1", sourceKey: "greenhouse-1", title: worldwideTitle, locations: ["Remote"], level: 4,
      jobFunction: "Engineering", publishedAt: null, applyUrl: worldwideJobUrl,
    }],
    sources: [{ key: "greenhouse-1", provider: "greenhouse", boardUrl: `https://job-boards.greenhouse.io/seo-world-${suffix}`, checkedAt: iso(nowMs - 10 * MINUTE) }],
    checkedAt: iso(nowMs - 10 * MINUTE), total: 1, truncated: false, generatedAt: iso(nowMs), validUntil: iso(nowMs + 5 * HOUR),
  }, nowMs);
});

test.afterAll(async () => {
  try {
    const ownDomains = Object.values(domains);
    await pool.query("DELETE FROM companySeoSnapshots WHERE domain IN (?)", [ownDomains]);
    if (companyIds.length) await pool.query("DELETE FROM companies WHERE id IN (?)", [companyIds]);
    await pool.execute("DELETE FROM jobs WHERE title = ?", [privateCanary]);
  } finally {
    await pool?.end();
    companyIds = [];
  }
});

test("directory lookup serves sourced jobs, honest other states and the eligible sitemap", async ({ request }) => {
  expect(COMPANY_SEO_ENABLED, "this proof runs on the released switch").toBe(true);

  const listed = await request.get(`/api/company-seo/directory/${slugs.listed}`);
  expect(listed.status()).toBe(200);
  const document = companySeoDocumentSchema.parse(await listed.json());
  expect(document).toMatchObject({
    version: 1, state: "ready", indexable: true,
    identity: { kind: "directory", slug: slugs.listed, domain: domains.listed },
    canonicalPath: `/explore/${slugs.listed}`, name: names.listed, presence: "none",
  });
  if (document.state === "not_found") throw new Error("the listed company must publish a ready document");
  expect(document.jobs.map(job => job.title).sort()).toEqual([openTitle, openTitleTwo].sort());
  expect(document).toMatchObject({ total: 2, truncated: false });
  expect(JSON.stringify(document)).not.toContain(closedCanary);
  expect(JSON.stringify(document)).not.toContain(privateCanary);

  // The JS-disabled initial HTML carries the same truthful facts and links.
  const rendered = renderCompanySeoHtml(document, Date.now());
  expect(rendered.metadata.title).toBe(`How to get a referral at ${names.listed}`);
  expect(rendered.metadata.canonicalUrl).toBe(`https://skipwait.me/explore/${slugs.listed}`);
  expect(rendered.metadata.robots).toBe("index,follow");
  expect(rendered.rootHtml).toContain(`How to get a referral at ${names.listed}`);
  expect(rendered.rootHtml).toContain(openTitle);
  expect(rendered.rootHtml).toContain(`https://${domains.listed}/careers/open-1`);
  expect(rendered.rootHtml).not.toContain(closedCanary);
  expect(rendered.rootHtml).not.toContain(privateCanary);

  // Alias domain and primary domain both resolve to the stored canonical directory path.
  const alias = await request.get(`/api/company-seo/worldwide/${domains.listedAlias}`, { maxRedirects: 0 });
  expect(alias.status()).toBe(308);
  expect(alias.headers().location).toBe(`/explore/${slugs.listed}`);
  const primary = await request.get(`/api/company-seo/worldwide/${domains.listed}`, { maxRedirects: 0 });
  expect(primary.status()).toBe(308);
  expect(primary.headers().location).toBe(`/explore/${slugs.listed}`);

  // Hidden identity and its domain answer a real 404 not_found document.
  for (const path of [`/api/company-seo/directory/${slugs.hidden}`, `/api/company-seo/worldwide/${domains.hidden}`, "/api/company-seo/directory/never-a-company"]) {
    const missing = await request.get(path);
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toMatchObject({ state: "not_found", indexable: false });
  }

  // Healthy empty: 200, not indexable, omitted from the sitemap.
  const empty = await request.get(`/api/company-seo/directory/${slugs.empty}`);
  expect(empty.status()).toBe(200);
  expect(await empty.json()).toMatchObject({ state: "empty", indexable: false, jobs: [], total: 0 });

  // COMPANY-seo-thin-page (owner, 22 Dec 2026): a failing, stale or expired source answers its own page at 200 with
  // no-store, never a healthy empty list and no longer the 503 apology that fired 83 alerts between 17 and 22 Dec.
  // The document is still state "unavailable", indexable false and total null, so a thin page is countable in our
  // own logs and can never pass for a real one. Only a directory read that throws is still a 503, pinned below.
  for (const path of [`/api/company-seo/directory/${slugs.failing}`, `/api/company-seo/directory/${slugs.stale}`]) {
    const unavailable = await request.get(path);
    expect(unavailable.status()).toBe(200);
    expect(unavailable.headers()["cache-control"]).toBe("no-store");
    expect(unavailable.headers()["retry-after"]).toBeUndefined();
    expect(await unavailable.json()).toMatchObject({ state: "unavailable", jobs: [], total: null, indexable: false });
  }

  // COMPANY-seo-stale-copy (owner, 27 Dec 2026): the expired slug has a stored copy, and a copy we hold is the page we
  // serve. It answers as a document with its jobs, marked as past its validity and never indexable, and it is still
  // no-store - the apology is only for a company we genuinely have nothing for.
  const expired = await request.get(`/api/company-seo/directory/${slugs.expired}`);
  expect(expired.status()).toBe(200);
  expect(expired.headers()["cache-control"]).toBe("no-store");
  const expiredDocument = companySeoDocumentSchema.parse(await expired.json());
  expect(expiredDocument).toMatchObject({ state: "ready", listingsStale: true, indexable: false });
  expect(JSON.stringify(expiredDocument)).toContain(`Expired Role ${suffix}`);

  // The stored worldwide document serves its own source-backed job and canonical path.
  const worldwide = await request.get(`/api/company-seo/worldwide/${domains.worldwide}`);
  expect(worldwide.status()).toBe(200);
  expect(await worldwide.json()).toMatchObject({
    state: "ready", indexable: true, canonicalPath: `/companies/${domains.worldwide}`,
    identity: { kind: "worldwide", domain: domains.worldwide }, total: 1,
  });

  // The publication feed lists only current ready documents.
  const feed = await request.get("/api/company-seo/publications");
  expect(feed.status()).toBe(200);
  const page = await feed.json() as { version: number; publications: Array<{ document: { canonicalPath: string; state: string } }>; nextCursor: string | null };
  expect(page.version).toBe(1);
  const paths = page.publications.map(publication => publication.document.canonicalPath);
  expect(paths).toContain(`/explore/${slugs.listed}`);
  expect(paths).toContain(`/companies/${domains.worldwide}`);
  for (const absent of [slugs.hidden, slugs.empty, slugs.failing, slugs.stale, slugs.expired]) {
    expect(paths).not.toContain(`/explore/${absent}`);
  }
  expect(JSON.stringify(page)).not.toContain(closedCanary);
  expect(JSON.stringify(page)).not.toContain(privateCanary);

  // /sitemap.xml is the sitemap index; the page URLs live in /sitemap-pages.xml (D-545).
  const index = await request.get("/sitemap.xml");
  expect(index.status()).toBe(200);
  const indexXml = await index.text();
  const host = new URL(index.url()).host;
  expect(indexXml).toContain("<sitemapindex");
  expect(indexXml).toContain(`<loc>https://${host}/sitemap-pages.xml</loc>`);
  expect(indexXml).toContain(`<loc>https://${host}/sitemap-jobs.xml</loc>`);
  // Both sitemap surfaces publish the same eligible set; only ready canonical doors appear.
  const sitemap = await request.get("/sitemap-pages.xml");
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  expect(xml).toContain(`https://skipwait.me/explore/${slugs.listed}`);
  expect(xml).toContain(`https://skipwait.me/companies/${domains.worldwide}`);
  for (const absent of [slugs.hidden, slugs.empty, slugs.failing, slugs.stale, slugs.expired]) {
    expect(xml).not.toContain(`/explore/${absent}`);
  }
  expect(xml).not.toContain(privateCanary);
  expect(xml).not.toContain(closedCanary);
});

async function capture(page: Page, info: TestInfo, name: string, width: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const artifact = info.outputPath(`${name}-${width}.png`);
  await page.screenshot({ path: artifact, fullPage: true });
  await info.attach(`${name}-${width}`, { path: artifact, contentType: "image/png" });
}

for (const width of [1280, 390]) {
  test(`directory company door uses the existing composer at ${width}`, async ({ page }, info) => {
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(`/explore/${slugs.listed}`);
    await expect(page.getByRole("heading", { level: 1, name: `How to get a referral at ${names.listed}` })).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(`^How to get a referral at ${names.listed}`));
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://skipwait.me/explore/${slugs.listed}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index,follow");
    const section = page.getByRole("region", { name: "Jobs from the company careers site" });
    await expect(section.getByRole("heading", { name: openTitle, exact: true })).toBeVisible();
    await expect(section.getByRole("heading", { name: openTitleTwo, exact: true })).toBeVisible();
    await expect(section.getByText(closedCanary)).toHaveCount(0);
    // Wait for the catalogue query so the pick is the existing catalogue job path.
    await expect(section.getByTestId("company-jobs-count")).toBeVisible();
    await capture(page, info, "directory-door", width);

    const row = section.locator("li").filter({ has: page.getByRole("heading", { name: openTitle, exact: true }) });
    await row.getByRole("button", { name: "Ask for a referral" }).click();
    const drawer = page.getByTestId("goal-drawer");
    await expect(drawer.getByRole("heading", { name: openTitle, exact: true })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Change job" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: `View posting for ${openTitle}` })).toHaveAttribute("href", `https://${domains.listed}/careers/open-1`);
    expect(pageErrors).toEqual([]);
  });

  test(`worldwide company door and directory redirect work at ${width}`, async ({ page }, info) => {
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });

    // The live discovery/board lookup is an external provider call; answer it as degraded so this
    // journey proves the stored source-checked document and its fallback jobs deterministically.
    await page.route("**/api/discovered-companies/jobs**", route => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        state: "degraded", company: { name: names.worldwide, domain: domains.worldwide }, source: null,
        jobs: [], offset: 0, nextOffset: null, matched: 0, total: 0,
        facets: { locations: {}, workModes: {}, levels: {}, functions: {} }, checkedAt: new Date().toISOString(),
      }),
    }));

    // A worldwide document carries its source-backed role into the existing request composer.
    await page.goto(`/companies/${domains.worldwide}`);
    await expect(page.getByRole("heading", { level: 1, name: `Get referred at ${names.worldwide}` })).toBeVisible();
    await expect(page).toHaveTitle(new RegExp(`^How to get a referral at ${names.worldwide}`));
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://skipwait.me/companies/${domains.worldwide}`);
    await expect(page.getByRole("heading", { name: worldwideTitle, exact: true })).toBeVisible();
    // D-562 (#3031): the job title is the link to the original posting; no separate per-job careers-site link.
    await expect(page.getByRole("link", { name: worldwideTitle, exact: true })).toHaveAttribute("href", worldwideJobUrl);
    await expect(page.getByRole("link", { name: /careers site for/ })).toHaveCount(0);
    await capture(page, info, "worldwide-door", width);
    await page.getByRole("button", { name: `Request a referral for ${worldwideTitle}` }).click();
    await expect(page).toHaveURL(/\/ask/);
    await expect(page.getByLabel(/^Job link/)).toHaveValue(worldwideJobUrl);

    // A domain the directory owns redirects to its stored slug and opens the directory door.
    await page.goto(`/companies/${domains.listed}`);
    await expect(page).toHaveURL(new RegExp(`/explore/${slugs.listed}$`));
    await expect(page.getByRole("heading", { level: 1, name: `How to get a referral at ${names.listed}` })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
}

test("hidden, empty, failing and expired doors explain themselves without a dead end", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto(`/explore/${slugs.hidden}`);
  // The consent notice covers page content until it is answered, so the marker hit-test below needs the page a real
  // visitor has after answering it - not a bare page. It mounts once above every route and remembers the answer.
  await dismissConsentBanner(page);
  await expect(page.getByText("This door doesn’t lead anywhere.")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow");

  await page.goto(`/explore/${slugs.empty}`);
  await expect(page.getByRole("heading", { level: 1, name: `How to get a referral at ${names.empty}` })).toBeVisible();
  // EXPLORE-empty-source-copy (D-31750): the empty fixture has no source (sources: []), so the hydrated page keeps
  // the server-rendered no-source sentence and offers no dead Retry.
  // HARNESS-empty-door-diagnosis (30 Dec 2026): a red shard that says only "element(s) not found" cannot say
  // whether the door answered unavailable, timed out, or rendered another sentence - which is what cost a night.
  // The failure message now carries the read's status, its timing and which sentences are on the page.
  const noSourceSentence = page.getByText(`We can’t read ${names.empty}’s job list yet. Its jobs may be on its own careers site.`);
  const unavailableSentence = page.getByText("We couldn’t check the careers sources. This does not mean there are no jobs.");
  const seoRead = await page.evaluate(async (slug: string) => {
    const started = performance.now();
    try {
      const response = await fetch(`/api/company-seo/directory/${slug}`, { cache: "no-store" });
      const body = (await response.json().catch(() => null)) as { state?: string; reason?: string | null } | null;
      return { status: response.status, ms: Math.round(performance.now() - started), state: body?.state ?? null, reason: body?.reason ?? null };
    } catch (error) {
      return { status: null, ms: Math.round(performance.now() - started), state: null, reason: error instanceof Error ? error.message : String(error) };
    }
  }, slugs.empty);
  const rendered = { noSource: await noSourceSentence.count(), unavailable: await unavailableSentence.count() };
  await expect(noSourceSentence, `empty door read ${JSON.stringify(seoRead)} and rendered ${JSON.stringify(rendered)}`).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry careers check" })).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow");

  for (const slug of [slugs.failing, slugs.stale]) {
    await page.goto(`/explore/${slug}`);
    await expect(page.getByText("We couldn’t check the careers sources. This does not mean there are no jobs.")).toBeVisible();
    await expect(page.getByRole("link", { name: /All companies/ })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow");
  }

  // COMPANY-seo-stale-copy: the expired door is no longer an apology. The copy we hold is served with its jobs and
  // says when they were last checked, still noindex and still with a way forward - no dead end.
  //
  // Read at 390 as well as 1280 (owner, 27 Dec 2026): the marker is one more line in the jobs section, and a narrow
  // hero plus a longer footer line is exactly where a copy fix breaks layout. A suite that only looks at 1280 is how
  // a narrow-screen defect ships green.
  //
  // Known gap, stated rather than chased: the twenty-four-hour boundary where a copy is old enough to go back to a
  // 503 is not covered end to end here. It is covered in two halves - shared/companySeo.test.ts refuses a document one
  // millisecond past COMPANY_SEO_STALE_MAX_AGE_MS, and company-seo-store.e2e.ts:198 covers the store handing back an
  // expired snapshot - and the join between them is a line of code rather than a behaviour. If this harness ever gets
  // a fixture past the limit, that is the case to add.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(`/explore/${slugs.expired}`);
    await expect(page.getByRole("heading", { level: 1, name: `How to get a referral at ${names.expired}` })).toBeVisible();
    // COMPANY-seo-stale-copy: the marker comes from the document, not from whichever read filled the list, so a door
    // serving an expired copy says when its listings were last checked. The schema refuses this marker on a document
    // still inside its validity, so a current page cannot carry it.
    const marker = page.getByTestId("company-jobs-stale");
    await expect(marker).toContainText("Listings last checked");
    await expect(marker).toBeVisible();
    // Answered above, and answered again here for the width that reloads first: the hit test below is only honest
    // when nothing of the notice is left over the page.
    await dismissConsentBanner(page);
    // Visible is not enough at 390: a line pushed out of the section or overlapped by the ask bar reads as absent.
    const markerBox = await marker.boundingBox();
    expect(markerBox).not.toBeNull();
    expect(markerBox!.width).toBeGreaterThan(0);
    expect(markerBox!.x).toBeGreaterThanOrEqual(0);
    expect(markerBox!.x + markerBox!.width).toBeLessThanOrEqual(width + 1);
    // Vertical is the one that actually breaks at 390: the fixed ask bar sits over the bottom of the page, so a line
    // fully inside the viewport horizontally can still be underneath it and unreadable. Ask what a tap would hit at
    // the marker's centre rather than trusting the boxes - and scroll it in first, so "below the fold" is not
    // mistaken for "covered".
    await marker.scrollIntoViewIfNeeded();
    const hit = await marker.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + Math.min(rect.height / 2, 8);
      const top = document.elementFromPoint(x, y);
      return { isSelf: !!top && (top === el || el.contains(top)), hitTag: top ? top.tagName : null, hitText: top ? (top.textContent || "").slice(0, 40) : null };
    });
    expect(hit, `elementFromPoint at the marker centre hit ${hit.hitTag} (${hit.hitText})`).toMatchObject({ isSelf: true });
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow");
    await expect(page.getByRole("link", { name: /All companies/ })).toBeVisible();
  }
});
