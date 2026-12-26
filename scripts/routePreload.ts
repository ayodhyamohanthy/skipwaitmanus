/**
 * Refs #2087, #2326: start Explore's static page graph beside the app entry, avoiding a second download
 * waterfall on slow networks. Adapted from unpublished PR #2102, head a40b911e, with CSS and path validation.
 * Vite's manifest owns the graph; dynamic imports, fonts and images never become route preload hints.
 * Refs #2344: the company shell also leaves out the landing-only font preloads.
 */
import { z } from "zod";

export const VITE_MANIFEST_PATH = ".vite/manifest.json";

/** Each module must match the public route's lazy import in client/src/App.tsx. */
export const ROUTE_PAGE_MODULES = Object.freeze({
  "/explore": "src/pages/Explore.tsx",
});

/**
 * Refs #2880: public snapshot routes with more than one lazy page level preload every level in load order.
 * /jobs answers with jobs.html (the crawler snapshot), then mounts JobExplorer which lazily loads
 * JobsResultsPage; without hints the heading waited two sequential slow-4G round trips after the entry.
 */
export const ROUTE_PAGE_LEVELS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "/jobs": Object.freeze(["src/pages/JobExplorer.tsx", "src/pages/jobs/JobsResultsPage.tsx"]),
});

/**
 * Refs #2178, #2664, #2665: these routes have no file of their own, so Cloudflare Pages served them the landing's
 * index.html with no page hint. On slow 4G /inbox fetched the entry, then UnifiedInbox, then GoalInbox one round trip
 * after another before its heading painted, /sign-in fetched the entry, then SignIn before the sign-in card painted,
 * and /requests fetched the entry, then MyRequests, then its API data before the next-step action was usable.
 * Each route lists its lazy page modules in load order; App.tsx and each page's own lazy import must match
 * (routePreload.test.ts). None is a public route, so its shell never collides with a snapshot.
 */
export const ROUTE_SHELL_MODULES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // PERF-phone-budget-2500-next: AppShell is a lazy component in App.tsx, so without its graph in the
  // shell the entry ran first and the route then waited a second download wave for the shell and its imports.
  "/inbox": Object.freeze(["src/components/AppShell.tsx", "src/pages/UnifiedInbox.tsx", "src/pages/goal/inbox/GoalInbox.tsx"]),
  "/referrer-home": Object.freeze(["src/components/AppShell.tsx", "src/pages/ReferrerHome.tsx"]),
  "/sign-in": Object.freeze(["src/pages/SignIn.tsx"]),
  "/requests": Object.freeze(["src/pages/MyRequests.tsx"]),
  // PERF-phone-budget-2500-next: /queue had no shell of its own, so the landing index.html served it with no
  // page hint and the queue waited for the entry, then MyCompanyInbox, then its data. Its own shell starts the
  // page chunk with the HTML.
  "/queue": Object.freeze(["src/pages/MyCompanyInbox.tsx"]),
  // PERF-referrer-routes-lcp: slow-4G LCP 4440–4724 ms at 390 and 4452–4572 ms at 1280 on the landing
  // fallback; the shell starts both lazy levels with the HTML (A/B in docs/qa/perf-referrer-routes-lcp.md).
  "/referrer/impact": Object.freeze(["src/pages/ReferrerImpact.tsx", "src/pages/goal/referrer/GoalReferrerImpact.tsx"]),
  // PERF-employer-routes-lcp: /employer/talent, /employer/billing and /post-opportunity were over the 4000 ms
  // slow-4G LCP budget on the landing fallback; each shell starts both lazy levels with the HTML
  // (A/B in docs/qa/perf-employer-routes-lcp.md). /employer/billing also starts its reads at page load
  // in client/index.html, because its LCP is the spend record painted after those answers arrive.
  "/employer/talent": Object.freeze(["src/pages/TalentDiscovery.tsx", "src/pages/goal/employer-talent/GoalEmployerTalent.tsx"]),
  "/employer/billing": Object.freeze(["src/pages/EmployerBilling.tsx", "src/pages/goal/employer-billing/GoalEmployerBilling.tsx"]),
  "/post-opportunity": Object.freeze(["src/pages/PostOpportunity.tsx", "src/pages/goal/post-opportunity/GoalPostOpportunity.tsx"]),
});

/**
 * PERF-requests-usable-live: shared chunks a route shell leaves out of its modulepreload list.
 * /requests' 58-chunk graph (135 KB Brotli) competed with the entry on slow 4G; leaving the two
 * largest shared chunks (seo, schemas) to load after the entry measured 56 chunks / 92 KB and
 * 4/4 green at 390 (mean LCP 4008 -> 3890 ms, commit usable 3996 -> 3882 ms).
 * PERF-phone-budget-2500-next: the 2500 ms real-page budget measures when the page is usable, and a
 * skipped chunk is discovered only after the entry executes (1630 -> 2939 ms on /requests), so the
 * shells preload their whole static graph again; the entry is 35 KB gzip lighter after the i18n split.
 */
export const ROUTE_SHELL_SKIP_SHARED_CHUNKS: Readonly<Record<string, readonly string[]>> = Object.freeze({});

const assetFile = z.string().regex(/^assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/);
const moduleAsset = z.string().regex(/^assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/);
const styleAsset = z.string().regex(/^assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.css$/);
const manifestChunkSchema = z.object({
  file: assetFile,
  src: z.string().optional(),
  isEntry: z.boolean().optional(),
  isDynamicEntry: z.boolean().optional(),
  imports: z.array(z.string().min(1)).optional(),
  dynamicImports: z.array(z.string().min(1)).optional(),
  css: z.array(styleAsset).optional(),
  assets: z.array(assetFile).optional(),
  name: z.string().optional(),
});
export const viteManifestSchema = z.record(z.string(), manifestChunkSchema);
export type ViteManifest = z.infer<typeof viteManifestSchema>;
export type PagePreloadFiles = { readonly modules: readonly string[]; readonly styles: readonly string[] };

/** An existing broken manifest must fail before prerender writes any HTML. */
export function parseViteManifest(text: string): ViteManifest {
  try {
    const parsed = viteManifestSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(`routePreload: the Vite manifest does not match its schema (${parsed.error.issues[0]?.path.join(".") ?? "root"})`);
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("routePreload: the Vite manifest is not valid JSON");
    throw error;
  }
}

const pageNameOf = (pageModule: string): string => {
  const file = pageModule.slice(pageModule.lastIndexOf("/") + 1);
  return file.endsWith(".tsx") ? file.slice(0, -4) : file;
};

/**
 * Vite keys a dynamic entry by its source path, except a facade entry it emits under its chunk
 * key with only `name` (the /jobs JobExplorer entry does this). Match the emitted name only when
 * it is unique, so a rename or ambiguity still fails at build time instead of preloading nothing.
 */
function pageEntryKey(manifest: ViteManifest, pageModule: string): string {
  if (Object.hasOwn(manifest, pageModule)) return pageModule;
  const wanted = pageNameOf(pageModule);
  const matches = Object.entries(manifest)
    .filter(([, chunk]) => chunk.src === undefined && chunk.isDynamicEntry === true && chunk.name === wanted)
    .map(([key]) => key);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) throw new Error(`routePreload: ${pageModule} has more than one matching lazy page chunk`);
  return pageModule;
}

/** Page first, then transitive static imports, once per asset; the HTML already loads entry chunks. */
export function pagePreloadFiles(manifest: ViteManifest, pageModule: string, alreadyLoaded: ReadonlySet<string> = new Set(), options: { skipManifestPrefixes?: readonly string[]; allowInlinedPage?: boolean } = {}): PagePreloadFiles {
  const entryKey = pageEntryKey(manifest, pageModule);
  const page = Object.hasOwn(manifest, entryKey) ? manifest[entryKey] : undefined;
  if (!page) {
    if (options.allowInlinedPage) return { modules: [], styles: [] };
    throw new Error(`routePreload: ${pageModule} is not in the Vite manifest`);
  }
  if (!page.isDynamicEntry || page.isEntry || (page.src !== undefined && page.src !== pageModule)
    || (page.src === undefined && page.name !== pageNameOf(pageModule))) {
    throw new Error(`routePreload: ${pageModule} is not a matching lazy page chunk`);
  }
  const seen = new Set<string>();
  const modules = new Set<string>();
  const styles = new Set<string>();
  const skip = options.skipManifestPrefixes ?? [];
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    if (key !== entryKey && skip.some(prefix => key.startsWith(prefix))) return;
    const chunk = Object.hasOwn(manifest, key) ? manifest[key] : undefined;
    if (!chunk) throw new Error(`routePreload: ${pageModule} imports ${key}, which is not in the Vite manifest`);
    seen.add(key);
    const file = moduleAsset.parse(chunk.file);
    if (chunk.isEntry) return;
    modules.add(file);
    for (const css of chunk.css ?? []) styles.add(styleAsset.parse(css));
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(entryKey);
  return {
    modules: Array.from(modules).filter(file => !alreadyLoaded.has(file)),
    styles: Array.from(styles).filter(file => !alreadyLoaded.has(file)),
  };
}

/**
 * PERF-tokenised-entry: tokenised entry routes have a Pages Function route, so no literal <route>.html can
 * catch them and static _redirects do not apply. Each confirmed route gets its own bare shell (token-*.html)
 * that its Pages handler serves instead of the landing fallback; no private link data is ever written here.
 */
export const TOKEN_ROUTE_SHELLS: Readonly<Record<string, { readonly file: string; readonly modules: readonly string[] }>> = Object.freeze({
  fast: Object.freeze({ file: "token-fast.html", modules: Object.freeze(["src/pages/FastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"]) }),
  refer: Object.freeze({ file: "token-refer.html", modules: Object.freeze(["src/pages/VanityFastTrackLink.tsx", "src/pages/goal/links/GoalPrivateLinkLanding.tsx"]) }),
  "share-card": Object.freeze({ file: "token-share-card.html", modules: Object.freeze(["src/pages/ShareCard.tsx", "src/pages/goal/links/GoalShareCard.tsx"]) }),
});

/** A route with several lazy levels: each level's static graph in load order, once per asset. */
export function routePreloadFiles(manifest: ViteManifest, pageModules: readonly string[], alreadyLoaded: ReadonlySet<string> = new Set(), options: { skipManifestPrefixes?: readonly string[]; allowInlinedPage?: boolean } = {}): PagePreloadFiles {
  if (pageModules.length === 0) throw new Error("routePreload: the route names no page module");
  const modules = new Set<string>();
  const styles = new Set<string>();
  for (const pageModule of pageModules) {
    const files = pagePreloadFiles(manifest, pageModule, alreadyLoaded, options);
    for (const file of files.modules) modules.add(file);
    for (const file of files.styles) styles.add(file);
  }
  return { modules: Array.from(modules), styles: Array.from(styles) };
}

/** Vite emits double-quoted absolute asset URLs for the entry script, modulepreloads and stylesheets. */
export function shellAssetFiles(html: string): Set<string> {
  return new Set(Array.from(html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g), match => match[1]));
}

/** Validate again at the HTML boundary, deduplicate shell assets, and append only script/style hints. */
export function withPagePreloads(html: string, files: PagePreloadFiles): string {
  const loaded = shellAssetFiles(html);
  const modules = Array.from(new Set(files.modules.map(file => moduleAsset.parse(file)))).filter(file => !loaded.has(file));
  const styles = Array.from(new Set(files.styles.map(file => styleAsset.parse(file)))).filter(file => !loaded.has(file));
  if (modules.length === 0 && styles.length === 0) return html;
  if (!html.includes("</head>")) throw new Error("routePreload: the page has no </head> to add its preloads to");
  const links = modules.map(file => `<link rel="modulepreload" crossorigin href="/${file}" />`).join("")
    + styles.map(file => `<link rel="stylesheet" href="/${file}" />`).join("");
  return html.replace("</head>", () => `${links}</head>`);
}

/**
 * PERF-phone-budget-2500-next: the early route reads are also preloaded as high-priority fetch links so the
 * preload scanner starts them with the HTML, before the modulepreload graph takes the HTTP/1.1 connections.
 * sw-prefetch.js then takes each preloaded answer once instead of starting a duplicate request.
 */
const AUTH_ME_PREFETCH_URL = "/api/trpc/auth.me?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D%7D";
type DataPreload = { readonly href: string; readonly credentials: "anonymous" | "use-credentials" };
const ROUTE_DATA_PRELOADS: Readonly<Record<string, readonly DataPreload[]>> = Object.freeze({
  "/": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
  ],
  "/explore": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
    { href: "/api/companies", credentials: "anonymous" },
    { href: "/api/locations/default", credentials: "anonymous" },
  ],
  "/requests": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
    { href: "/api/company-referrals/mine", credentials: "use-credentials" },
    { href: "/api/open-referrals/seeker/interests", credentials: "use-credentials" },
    { href: "/api/skippie/access", credentials: "use-credentials" },
    { href: "/api/credits/summary?role=job_seeker", credentials: "use-credentials" },
    { href: "/api/trust/score-summary", credentials: "use-credentials" },
  ],
  "/queue": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
    { href: "/api/company-referrals/access", credentials: "use-credentials" },
    { href: "/api/company-referrals/inbox?scope=new", credentials: "use-credentials" },
    { href: "/api/company-referrals/inbox?scope=saved", credentials: "use-credentials" },
    { href: "/api/referrer/home", credentials: "use-credentials" },
    { href: "/api/referrer-preferences", credentials: "use-credentials" },
    { href: "/api/credits/summary?role=job_seeker", credentials: "use-credentials" },
    { href: "/api/trust/score-summary", credentials: "use-credentials" },
  ],
  "/inbox": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
    { href: "/api/company-referrals/mine", credentials: "use-credentials" },
    { href: "/api/company-referrals/access", credentials: "use-credentials" },
    { href: "/api/company-referrals/inbox?scope=new", credentials: "use-credentials" },
    { href: "/api/company-referrals/inbox?scope=completed", credentials: "use-credentials" },
    { href: "/api/credits/summary?role=job_seeker", credentials: "use-credentials" },
    { href: "/api/trust/score-summary", credentials: "use-credentials" },
  ],
  "/referrer-home": [
    { href: AUTH_ME_PREFETCH_URL, credentials: "use-credentials" },
    { href: "/api/referrer/home-bundle", credentials: "use-credentials" },
    { href: "/api/company-referrals/access", credentials: "use-credentials" },
    { href: "/api/credits/summary?role=job_seeker", credentials: "use-credentials" },
    { href: "/api/trust/score-summary", credentials: "use-credentials" },
  ],
});

export function routeDataPreloadLinks(routePath: string): string {
  const entries = ROUTE_DATA_PRELOADS[routePath];
  if (!entries?.length) return "";
  return entries.map(({ href, credentials }) =>
    `<link rel="preload" as="fetch" fetchpriority="high" crossorigin="${credentials}" href="${href}" />`
  ).join("");
}

export function withRouteDataPreloads(html: string, routePath: string): string {
  const links = routeDataPreloadLinks(routePath);
  if (!links) return html;
  // Put the data preloads before the stylesheet, entry and modulepreload graph so the preload scanner
  // starts them on the first connections instead of queueing them behind dozens of script downloads.
  const charset = /<meta[^>]*\bcharset=[^>]*>/i.exec(html);
  if (charset && charset.index >= 0) {
    const at = charset.index + charset[0].length;
    return `${html.slice(0, at)}${links}${html.slice(at)}`;
  }
  if (!html.includes("<head>")) throw new Error("routePreload: the page has no <head> for its data preloads");
  return html.replace("<head>", () => `<head>${links}`);
}

/**
 * Refs #2344: index.html preloads the landing's headline font for the landing's own LCP. Only the landing pages
 * use it (`.sw-landing` in client/src/index.css), so on a company page those two files only take a slow phone's
 * bandwidth from the stylesheet and the app script that every first paint waits for.
 */
const LANDING_FONT_PRELOAD = /[ \t]*<link\b[^>]*\brel="preload"[^>]*\bhref="\/brand\/landing\/fonts\/[^"]+"[^>]*>[ \t]*\r?\n?/g;

export function withoutLandingFontPreloads(html: string): string {
  return html.replace(LANDING_FONT_PRELOAD, "");
}

/**
 * PERF-prerender-remount-lcp: prerendered public pages reveal once Instrument Sans is ready, so their
 * HTML starts the latin woff2 files with the page instead of waiting for the render-blocking CSS.
 * Only the entry files Vite lists in its manifest assets are preloaded; the .woff fallback and the
 * other families are left alone.
 * PERF-phone-budget-2500-next: only the body (400) and display/heading (600) weights are preloaded;
 * 500 and 700 load on demand from the stylesheet, keeping 34 KB off the first HTML wave.
 */
const BRAND_FONT_ASSET = /^assets\/instrument-sans-latin-(400|600)-normal-[A-Za-z0-9_-]+\.woff2$/;

const brandFontWeight = (file: string): number => {
  const match = BRAND_FONT_ASSET.exec(file);
  return match ? Number(match[1]) : 0;
};

/** Preload links for the Instrument Sans latin weights, in weight order, skipping files the page already links. */
export function brandFontPreloadLinks(manifest: ViteManifest | null, html: string): string {
  const assets = manifest?.["index.html"]?.assets ?? [];
  const loaded = shellAssetFiles(html);
  const files = Array.from(new Set(assets))
    .filter(file => BRAND_FONT_ASSET.test(file) && !loaded.has(file))
    .sort((a, b) => brandFontWeight(a) - brandFontWeight(b));
  return files.map(file => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${assetFile.parse(file)}" />`).join("");
}

/** Add the brand-font preload links before `</head>`; a page with no matching manifest assets is unchanged. */
export function withBrandFontPreloads(html: string, manifest: ViteManifest | null): string {
  const links = brandFontPreloadLinks(manifest, html);
  if (!links) return html;
  if (!html.includes("</head>")) throw new Error("routePreload: the page has no </head> to add its font preloads to");
  return html.replace("</head>", () => `${links}</head>`);
}
