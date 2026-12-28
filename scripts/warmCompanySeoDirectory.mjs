#!/usr/bin/env node
// SEO-company-warm-priority (owner, 28 Dec 2026): the post-deploy half of the warm fix.
//
// A deploy leaves every API instance with an empty last-served store; a page open waits COMPANY_SEO_ANSWER_WAIT_MS and
// then answers "unavailable", which is the 503 the directory had all night. The process warms its own priority pages
// on start (server/companySeoWarm.ts), and this checks that it actually happened, from outside, seconds after the
// deploy: it reads the same public list the process reads, derives the same twenty pages in the same order
// (shared/companySeoWarmOrder.ts - the comparator below is a copy, and scripts/warmCompanySeoDirectory.test.ts fails if
// the two disagree), and asks for each one.
//
// No retries on purpose: the claim being tested is that these pages answer on a cold instance within seconds of the
// deploy, and a retry loop would hide the very gap it is checking. One GET per page, 200 and state "ready" required.
//
//   node scripts/warmCompanySeoDirectory.mjs [--base https://skipwait.me] [--count 20]

const DEFAULT_BASE = "https://skipwait.me";
const DEFAULT_COUNT = 20;
const PUBLICATION_PAGE_CAP = 100;

/** Same order as shared/companySeoWarmOrder.ts: most inventory first, then by slug. */
export function orderCompanySeoWarmSlugs(candidates) {
  return [...candidates]
    .sort((left, right) => right.jobs - left.jobs || (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0))
    .map(candidate => candidate.slug);
}

/** The pages the process warms first, derived from the public publications list. */
export async function readPrioritySlugs(base, { fetchImpl = fetch, count = DEFAULT_COUNT, maxPages = PUBLICATION_PAGE_CAP } = {}) {
  const candidates = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page += 1) {
    const url = `${base}/api/company-seo/publications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`;
    const response = await fetchImpl(url, { headers: { "cache-control": "no-cache" } });
    if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
    const body = await response.json();
    for (const publication of body?.publications ?? []) {
      const document = publication?.document;
      if (document?.identity?.kind !== "directory") continue;
      candidates.push({ slug: document.identity.slug, jobs: typeof document.total === "number" ? document.total : 0 });
    }
    cursor = body?.nextCursor ?? null;
    if (!cursor) break;
  }
  return orderCompanySeoWarmSlugs(candidates).slice(0, count);
}

/** One GET per page, timed. A page that is not 200 with state "ready" is a failure, and says what it answered. */
export async function checkDirectoryPages(base, slugs, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  const results = [];
  for (const slug of slugs) {
    const url = `${base}/api/company-seo/directory/${encodeURIComponent(slug)}`;
    const startedAt = now();
    let status = 0;
    let state = null;
    let detail = "";
    try {
      const response = await fetchImpl(url, { headers: { "cache-control": "no-cache" } });
      status = response.status;
      const text = await response.text();
      try { state = JSON.parse(text)?.state ?? null; } catch { state = null; }
      if (status !== 200 || state !== "ready") detail = text.slice(0, 160).replace(/\s+/g, " ");
    } catch (error) {
      detail = String(error).slice(0, 160);
    }
    results.push({ slug, url, status, state, ms: now() - startedAt, ok: status === 200 && state === "ready", detail });
  }
  return results;
}

export async function warmCompanySeoDirectory({ base = DEFAULT_BASE, count = DEFAULT_COUNT, fetchImpl = fetch, log = console.log } = {}) {
  const slugs = await readPrioritySlugs(base, { fetchImpl, count });
  if (slugs.length === 0) throw new Error("no published directory pages to check");
  const results = await checkDirectoryPages(base, slugs, { fetchImpl });
  const failed = results.filter(result => !result.ok);
  log(`company-seo warm check: ${results.length} pages, ${failed.length} not ready (base ${base})`);
  for (const result of results) {
    log(`  ${result.ok ? "ok  " : "FAIL"} ${result.slug} -> ${result.status} state=${result.state ?? "none"} ${result.ms}ms${result.detail ? ` ${result.detail}` : ""}`);
  }
  return { checked: results.length, failed: failed.length, results };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2);
  const valueOf = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const base = (valueOf("--base") ?? DEFAULT_BASE).replace(/\/$/, "");
  const count = Number(valueOf("--count") ?? DEFAULT_COUNT);
  const { checked, failed } = await warmCompanySeoDirectory({ base, count });
  if (failed > 0) {
    console.error(`::error::${failed} of ${checked} priority company pages did not answer 200 with state ready`);
    process.exit(1);
  }
  console.log(`all ${checked} priority company pages answered 200 with state ready`);
}
