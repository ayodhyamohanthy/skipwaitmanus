import path from "node:path";
import { randomUUID } from "node:crypto";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { keyboardStep } from "./liveQaA11y.mjs";
import { VIEWPORTS, SCENARIOS, canonicalTarget, completenessProblems } from "./liveQaMeanwhile.mjs";
import { similarCompaniesResponseSchema, SIMILAR_SOURCE_MAX_AGE_MS } from "../shared/similarCompanies.ts";
import { companyDetailResponseSchema } from "../shared/companies.ts";
import { companyJobsResponseSchema } from "../shared/jobCatalog.ts";
import { jobMatchesLocation } from "../shared/jobLocation.ts";

const TIMEOUT = 30_000;
const visible = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT });
const normalize = text => text.trim().toLocaleLowerCase("en-US");
const foldTitle = value => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function matchesMeanwhileFilters(companies, { q = "", loc = "" }) {
  const tokens = foldTitle(q).split(/\s+/).filter(Boolean);
  return companies.every(company => company.jobs.every(job => tokens.every(token => foldTitle(job.title).includes(token))
    && (!loc || jobMatchesLocation(job.locations, loc))));
}

const json = response => response.json().catch(() => null);
const meanwhile = page => page.getByRole("region", { name: "Meanwhile", exact: true });
const primary = page => page.locator('main [data-g-primary="true"]');
const companyPath = slug => `/explore/${encodeURIComponent(slug)}`;
const similarPath = (slug, q = "", loc = "") => `/api/companies/${encodeURIComponent(slug)}/similar?${new URLSearchParams({ q, loc })}`;
const matchesSimilar = (url, slug, q, loc) => {
  try {
    const parsed = canonicalTarget(url);
    return parsed.pathname === `/api/companies/${encodeURIComponent(slug)}/similar` && parsed.searchParams.get("q") === q && parsed.searchParams.get("loc") === loc;
  } catch { return false; }
};

export function createMeanwhileBrowserVerifier({ read, summary, persist, makeDir, outDir, sanitize }) {
  const fail = code => { summary.failureCode ??= code; throw Error(code); };
  const metadata = new Map();
  const detail = async slug => {
    if (!metadata.has(slug)) {
      const response = await read(`/api/companies/${encodeURIComponent(slug)}`);
      const parsed = companyDetailResponseSchema.safeParse(response.body);
      if (response.status !== 200 || !parsed.success || parsed.data.company.slug !== slug) fail("invalid_live_evidence");
      metadata.set(slug, parsed.data.company);
    }
    return metadata.get(slug);
  };
  const evidence = async response => {
    const parsed = similarCompaniesResponseSchema.safeParse(response.body);
    if (response.status !== 200 || typeof response.cacheControl !== "string" || !response.cacheControl.split(",").some(value => normalize(value) === "no-store") || !parsed.success) fail("invalid_live_evidence");
    const target = await detail(summary.pair.target.slug), now = Date.now();
    if (target.referrerPresence !== "none") fail("invalid_live_evidence");
    for (const company of parsed.data.companies) {
      const actual = await detail(company.slug), synced = Date.parse(company.syncedAt);
      const sharedFunction = actual.functions.some(value => target.functions.some(other => normalize(value) === normalize(other)));
      if (company.slug === target.slug || actual.name !== company.name || actual.referrerPresence !== "present"
        || !normalize(target.industry) || normalize(actual.industry) !== normalize(target.industry)
        || !sharedFunction || synced > now || now - synced > SIMILAR_SOURCE_MAX_AGE_MS) fail("invalid_live_evidence");
    }
    return parsed.data;
  };
  const responseEvidence = async response => evidence({ status: response.status(), body: await json(response), cacheControl: response.headers()["cache-control"] ?? "" });
  const absent = async page => {
    await meanwhile(page).waitFor({ state: "hidden", timeout: TIMEOUT });
    if (await meanwhile(page).count() !== 0) throw Error("optional_section_retained");
  };
  const assertCompanies = async (page, payload) => {
    if (!payload.companies.length) throw Error("missing_live_suggestions");
    const region = meanwhile(page);
    await visible(region);
    if (await region.count() !== 1) throw Error("ambiguous_optional_section");
    let links = 0;
    for (const company of payload.companies) {
      const link = region.getByRole("link", { name: company.name, exact: true });
      await visible(link);
      if (await link.count() !== 1 || await link.getAttribute("href") !== companyPath(company.slug)) throw Error("company_link_mismatch");
      links++;
      for (const job of company.jobs) {
        const name = `${job.title}${job.locations.length ? `, ${job.locations.join(" · ")}` : ""} (opens in a new tab)`;
        const jobLink = region.getByRole("list", { name: `Open jobs at ${company.name}`, exact: true }).getByRole("link", { name, exact: true });
        await visible(jobLink);
        if (await jobLink.count() !== 1 || await jobLink.getAttribute("href") !== job.applyUrl || await jobLink.getAttribute("target") !== "_blank" || !(await jobLink.getAttribute("rel"))?.split(/\s+/).includes("noopener")) throw Error("job_link_mismatch");
        links++;
      }
    }
    if (await region.getByRole("link").count() !== links) throw Error("stale_optional_links");
  };
  const retainPrimary = async (page, original) => {
    await visible(primary(page));
    const current = await primary(page).evaluateAll(nodes => nodes.map(node => ({ tag: node.tagName, text: node.textContent?.trim(), href: node.getAttribute("href"), disabled: node.hasAttribute("disabled") })));
    if (current.length !== 1 || JSON.stringify(current[0]) !== JSON.stringify(original) || !await page.getByRole("heading", { level: 1, name: `Get referred at ${summary.pair.target.name}.`, exact: true }).isVisible()) throw Error("original_action_changed");
  };
  const keyboard = async (page, selector, activate) => {
    const result = await keyboardStep(page, { selector, activate });
    if (!result.ok) throw Error("keyboard_focus_failed");
    return { ok: result.ok, tabs: result.tabs };
  };
  const openFilters = async page => {
    const jobs = page.getByRole("region", { name: "Jobs from the company careers site", exact: true });
    const input = jobs.getByRole("searchbox", { name: "Title or team", exact: true });
    if (!await input.isVisible()) {
      const button = jobs.getByRole("button", { name: /^Filters/ });
      await visible(button);
      await button.press("Enter");
    }
    await visible(input);
    return { input, location: jobs.getByRole("combobox", { name: "Location", exact: true }) };
  };
  const filtered = async (page, q, loc, action) => {
    const response = page.waitForResponse(reply => matchesSimilar(reply.url(), summary.pair.target.slug, q, loc), { timeout: TIMEOUT });
    const results = await Promise.all([response, action()]);
    return responseEvidence(results[0]);
  };
  const navigate = async page => {
    const slug = summary.pair.target.slug;
    const similar = page.waitForResponse(reply => matchesSimilar(reply.url(), slug, "", ""), { timeout: TIMEOUT });
    const catalog = page.waitForResponse(reply => new URL(reply.url()).origin === ORIGIN && new URL(reply.url()).pathname === `/api/companies/${encodeURIComponent(slug)}/jobs`, { timeout: TIMEOUT });
    // Observe both before navigation; no response from a prior page/context can satisfy these promises.
    const [document, reply, jobs] = await Promise.all([page.goto(canonicalTarget(companyPath(slug)).href, { waitUntil: "domcontentloaded", timeout: TIMEOUT }), similar, catalog]);
    if (document?.status() !== 200 || canonicalTarget(page.url()).pathname !== companyPath(slug) || await page.locator('meta[name="git-commit"]').getAttribute("content") !== summary.release.web || jobs.status() !== 200) throw Error("canonical_page_unverified");
    if (await jobs.finished() || !companyJobsResponseSchema.safeParse(await json(jobs)).success) throw Error("catalog_read_unverified");
    await visible(primary(page));
    if (await primary(page).count() !== 1) throw Error("ambiguous_primary");
    const original = await primary(page).evaluate(node => ({ tag: node.tagName, text: node.textContent?.trim(), href: node.getAttribute("href"), disabled: node.hasAttribute("disabled") }));
    if (original.text !== "Ask for a referral" || original.disabled) throw Error("original_action_unavailable");
    const payload = await responseEvidence(reply);
    await assertCompanies(page, payload);
    return { original, payload };
  };
  const capture = async (page, step, suffix = "") => {
    await makeDir(outDir, { recursive: true });
    const name = `${step.audience}-${step.width}-${step.scenario}${suffix}`;
    await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true, mask: [page.getByText(/@/)] });
    step.captures.push(`${name}.png`);
    await persist(path.join(outDir, `${name}.yml`), sanitize(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
    step.snapshots.push(`${name}.yml`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) step.fails.push("Horizontal overflow");
  };
  return async function verify(context, audience) {
      for (const viewport of VIEWPORTS) for (const scenario of SCENARIOS) {
        const step = { audience, width: viewport.width, scenario, status: null, captures: [], snapshots: [], fails: [], faultInjected: ["error", "offline"].includes(scenario), keyboard: [] };
        summary.steps.push(step);
        const page = await context.newPage();
        let pageErrors = 0;
        page.on("pageerror", () => { pageErrors++; });
        try {
          await page.setViewportSize(viewport);
          const { original, payload } = await navigate(page);
          step.keyboard.push(await keyboard(page, 'main [data-g-primary="true"]'));
          step.status = 200;
          if (scenario === "title" || scenario === "location" || scenario === "empty") {
            const { input, location } = await openFilters(page);
            step.keyboard.push(await keyboard(page, 'input[aria-label="Title or team"]'));
            if (scenario === "title") {
              const token = payload.companies[0].jobs[0].title.trim().split(/\s+/u).find(value => value.length >= 2)?.slice(0, 200);
              if (!token) throw Error("title_filter_unavailable");
              const result = await filtered(page, token, "", () => input.fill(token));
              if (!matchesMeanwhileFilters(result.companies, { q: token })) throw Error("title_filter_mismatch");
              await assertCompanies(page, result);
              step.filter = { q: token, loc: "" };
            } else if (scenario === "location") {
              const values = await location.locator("option").evaluateAll(nodes => nodes.map(node => node.value).filter(Boolean));
              let selected = null;
              for (const value of values) {
                const result = await evidence(await read(similarPath(summary.pair.target.slug, "", value)));
                if (result.companies.length && matchesMeanwhileFilters(result.companies, { loc: value })) { selected = value; break; }
              }
              if (!selected) throw Error("location_filter_unavailable");
              step.keyboard.push(await keyboard(page, 'select[aria-label="Location"]'));
              const result = await filtered(page, "", selected, () => location.selectOption(selected));
              if (!matchesMeanwhileFilters(result.companies, { loc: selected })) throw Error("location_filter_mismatch");
              await assertCompanies(page, result);
              step.filter = { q: "", loc: selected };
            } else {
              const q = `skipwait-no-matching-role-${randomUUID()}`;
              const result = await filtered(page, q, "", () => input.fill(q));
              if (result.companies.length) throw Error("empty_result_unverified");
              await absent(page);
              step.realEmptyResponse = true;
            }
          } else if (scenario === "error") {
            let aborted = false;
            await page.route(`${ORIGIN}/api/companies/${encodeURIComponent(summary.pair.target.slug)}/similar?**`, async route => { aborted = true; await route.abort("failed"); });
            const failed = page.waitForEvent("requestfailed", { predicate: request => matchesSimilar(request.url(), summary.pair.target.slug, "", ""), timeout: TIMEOUT });
            const [document] = await Promise.all([page.reload({ waitUntil: "domcontentloaded", timeout: TIMEOUT }), failed]);
            if (document?.status() !== 200 || !aborted) throw Error("network_fault_unverified");
            await absent(page);
            step.faultObserved = true;
          } else if (scenario === "offline") {
            await context.setOffline(true);
            await page.waitForFunction(() => navigator.onLine === false, null, { timeout: TIMEOUT });
            await absent(page);
            step.faultObserved = true;
          } else if (scenario === "alternative") {
            const alternative = payload.companies[0];
            const selector = `main section a[href="${companyPath(alternative.slug)}"]`;
            step.keyboard.push(await keyboard(page, selector, "Enter"));
            await page.waitForURL(canonicalTarget(companyPath(alternative.slug)).href, { timeout: TIMEOUT });
            await visible(page.getByRole("heading", { name: `Get referred at ${alternative.name}.`, exact: true }));
            if (canonicalTarget(page.url()).pathname !== companyPath(alternative.slug) || await page.locator('meta[name="git-commit"]').getAttribute("content") !== summary.release.web) throw Error("alternative_navigation_unverified");
            step.destination = companyPath(alternative.slug);
            await capture(page, step, "-destination");
            await navigate(page);
          }
          if (canonicalTarget(page.url()).pathname !== companyPath(summary.pair.target.slug)
            || await page.locator('meta[name="git-commit"]').getAttribute("content") !== summary.release.web) throw Error("canonical_page_unverified");
          await retainPrimary(page, original);
        } catch { step.fails.push("Required real UI scenario was not proved"); }
        try { await capture(page, step); }
        catch { step.fails.push("Screenshot or accessible-tree evidence failed"); }
        if (pageErrors) step.fails.push("Page raised a runtime error");
        try { await context.setOffline(false); } catch { step.fails.push("Network reconnection failed"); }
        await page.close().catch(() => { step.fails.push("Page cleanup failed"); });
        await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
      }
  };
}
