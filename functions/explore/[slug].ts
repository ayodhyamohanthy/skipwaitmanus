// AGENT-READ-company-pages (D-443, D-445): /explore/<slug> answers a plain fetch with the company's real
// facts (name, blurb, whether verified employees have joined, open jobs, request link, JSON-LD) instead of
// the home page's HTML, so search engines, AI assistants and agents can read it. The app still mounts over
// it for people. Every failure falls back to exactly today's response; nothing here can break the page.
import { COMPANY_PAGE_SLUG, companyPageCompanySchema, companyPageJobsSchema, companyPageOpeningsSchema, renderCompanyPage, type CompanyPageJob, type CompanyPageOpening } from "../../shared/companyPageHtml";
import { companyDetailResponseSchema } from "../../shared/companies";
import { readPublicPageJson, type PublicPageRead, type PublicPageReadSchema } from "../../shared/publicPageRead";
import { bonusDetailResponseSchema, isFresh, sourceHostAllowed, type PublicBonus } from "../../shared/referralBonus";
import { z } from "zod";

/**
 * A Pages Function's own fetch to https://skipwait.me/api/... never reaches the API Worker (Cloudflare does not
 * run another Worker's route for a same-zone subrequest, so it answered 404 for every company on Dec 2). The
 * `API` service binding (wrangler.toml) calls the API Worker directly; the canonical URL it receives passes
 * src/worker.ts's host check. Without the binding, the configured origin is tried, and any failure serves the
 * page unchanged.
 */
const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx); index.html holds the landing page. */
export const APP_SHELL_PATH = "/app-shell";
/** Set by src/companySeoEdge.ts when the edge rewrites the company door itself: the template read needs
 *  only the pristine shell, not the company, jobs and openings renders this function replaces. */
export const EDGE_SHELL_REQUEST_HEADER = "x-skipwait-company-shell";
const PRISTINE_SHELL = /<div id="root">\s*<\/div>/;

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };

const COMPANY_READ_SCHEMA = z.object({ company: z.unknown() });
const ALIAS_READ_SCHEMA = z.object({ slug: z.string().regex(COMPANY_PAGE_SLUG) });
const READ_HEADERS = { "user-agent": "skipwait-company-page/1.0 (+https://skipwait.me/llms.txt)" };

async function readJson<T>(api: Fetcher | undefined, url: string, schema: PublicPageReadSchema<T>): Promise<PublicPageRead<T>> {
  return readPublicPageJson({ url, schema, fetcher: api, headers: READ_HEADERS });
}

export const onRequest: PagesFunction<Env> = async context => {
  const slug = String(context.params.slug ?? "");
  if (!COMPANY_PAGE_SLUG.test(slug) || context.request.method !== "GET" || !context.env.ASSETS) return context.next();
  // PERF-explore-company-lcp (D-925): the edge renders the company document and head itself and rewrites
  // the pristine shell, so its template read must not wait on the company, jobs and openings API calls.
  if (context.request.headers.get(EDGE_SHELL_REQUEST_HEADER) === "1") {
    const shellResponse = await context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null);
    const html = shellResponse?.ok ? await shellResponse.text() : null;
    if (html && PRISTINE_SHELL.test(html)) {
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "company" },
      });
    }
  }
  // Through the binding the URL must be the canonical one the API Worker accepts.
  const apiOrigin = context.env.API ? DEFAULT_API_ORIGIN : context.env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const base = `${apiOrigin}/api/companies/${encodeURIComponent(slug)}`;

  const [shellResponse, companyRead, jobsRead, openingsRead, bonusRead] = await Promise.all([
    context.env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null),
    readJson(context.env.API, base, COMPANY_READ_SCHEMA),
    readJson(context.env.API, `${base}/jobs`, companyPageJobsSchema),
    readJson(context.env.API, `${base}/opportunities`, companyPageOpeningsSchema),
    readJson(context.env.API, `${apiOrigin}/api/company-bonuses/${encodeURIComponent(slug)}`, bonusDetailResponseSchema),
  ]);

  // Never trust a non-success answer enough to change the page's status: on Dec 2 an unreachable API answered 404
  // for every company and turned real company pages into 404s. Anything but a parsed company serves today's page.
  const body: unknown = companyRead.ok ? companyRead.data : null;
  const company = z.object({ company: companyPageCompanySchema }).safeParse(body);
  if (!shellResponse?.ok || !company.success || company.data.company.slug !== slug) {
    // EXPLORE-clean-slugs (0149): a company address that was renamed answers 301 to the address that
    // replaced it, so a link indexed or shared before the rename still lands on the company.
    const aliasRead = await readJson(context.env.API, `${apiOrigin}/api/companies/${encodeURIComponent(slug)}/alias`, ALIAS_READ_SCHEMA);
    if (aliasRead.ok && aliasRead.data.slug !== slug) {
      return new Response(null, {
        status: 301,
        headers: { location: new URL(`/explore/${aliasRead.data.slug}`, context.request.url).toString(), "cache-control": "public, max-age=300" },
      });
    }
    // DEPLOY-window-stale-page (owner, 22 Dec 2026): a container swap makes the company read answer 5xx for a
    // minute or two, and 45 of 316 company pages answered the failure page during a deploy that landed at 17:11.
    // A 5xx means "we could not read it just now", not "this company is gone", so the last rendered copy is
    // served instead - marked stale, and carrying the page's own "Jobs checked <date>" line. A 404 never serves a
    // stale copy: a company that has genuinely gone should say so.
    const unreadableNow = !companyRead.ok && (companyRead.status === undefined || companyRead.status >= 500);
    if (unreadableNow) {
      const stale = await readStaleCopy(context, slug);
      if (stale) return stale;
    }
    console.error(`[company-page] fell back for ${slug}: shell=${shellResponse?.status ?? "error"} company=${companyRead.ok ? 200 : companyRead.status ?? "error"}`);
    return context.next();
  }
  const jobs: CompanyPageJob[] | null = jobsRead.ok ? jobsRead.data : null;
  // RULES-ask (D-517): employee-posted roles and their rules, readable without JavaScript.
  const openings: CompanyPageOpening[] | null = openingsRead.ok ? openingsRead.data : null;
  // AGENT-READ-company-bonus (D-443, D-374): the published, fresh, same-domain bonus fact, else nothing.
  const bonus: PublicBonus | null = bonusRead.ok && bonusRead.data.state === "published"
    && isFresh(bonusRead.data.bonus.checkedAt, new Date())
    && sourceHostAllowed(bonusRead.data.bonus.sourceUrl, company.data.company.domains)
    ? bonusRead.data.bonus : null;

  // Reuse only the existing public response, never request cookies or personalized data. Incomplete
  // details still produce the established readable HTML, but cannot become a client placeholder.
  const detail = companyDetailResponseSchema.safeParse(body);
  const snapshot = detail.success && detail.data.company.slug === slug ? detail.data : undefined;
  const html = renderCompanyPage(await shellResponse.text(), company.data.company, jobs, snapshot, openings, bonus);
  if (!html) {
    console.error(`[company-page] fell back for ${slug}: app shell is not the expected template`);
    return context.next();
  }
  const response = new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300", "x-skipwait-snapshot": "company" },
  });
  await keepStaleCopy(context, slug, html);
  return response;
};

/** The cache key a slug's last-known-good page lives under: internal, never a public URL. */
const STALE_PREFIX = "https://skipwait.invalid/company-page-stale/";
const staleKeyFor = (slug: string) => new Request(`${STALE_PREFIX}${encodeURIComponent(slug)}`, { method: "GET" });
/** A day, so a swap an hour after the last visit still has something real to serve. */
const STALE_TTL_SECONDS = 86_400;

type StaleEnv = { waitUntil?: (promise: Promise<unknown>) => void };

/** Keeps the rendered page as the last-known-good copy. Best effort: a cache that refuses never breaks the page. */
async function keepStaleCopy(context: PagesFunction<Env> & StaleEnv, slug: string, html: string): Promise<void> {
  try {
    if (typeof caches === "undefined") return;
    const put = caches.default.put(staleKeyFor(slug), new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": `public, max-age=${STALE_TTL_SECONDS}` },
    }));
    if (context.waitUntil) context.waitUntil(put); else await put;
  } catch { /* a page that rendered is not made worse by a cache that refused */ }
}

/**
 * The last rendered copy for a slug, marked stale, or null when there is none.
 *
 * The page already says when its jobs were last checked, so a stale page tells the reader what it is. It is served
 * `no-store` so the edge does not turn one swap into a long-lived stale page.
 */
async function readStaleCopy(context: PagesFunction<Env>, slug: string): Promise<Response | null> {
  try {
    if (typeof caches === "undefined") return null;
    const hit = await caches.default.match(staleKeyFor(slug));
    if (!hit) return null;
    return new Response(await hit.text(), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-skipwait-stale": "1",
      },
    });
  } catch { return null; }
}
