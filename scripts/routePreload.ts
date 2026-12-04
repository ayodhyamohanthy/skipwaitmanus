/**
 * BUG-2087: a prerendered public page asks for its own page code while the main bundle downloads.
 *
 * Every page except the landing page is a lazy chunk. Without a hint, the browser learns that a page needs its
 * chunk, and the chunks that chunk imports, only after the main bundle has downloaded and run. On slow 4G that
 * puts a second round of downloads between the main bundle and the first paint (`/explore` measured an LCP of
 * 4,212 ms against a 4,000 ms budget). A `<link rel="modulepreload">` per chunk in the page's own HTML starts
 * those downloads at once, beside the main bundle.
 *
 * The chunk graph comes from Vite's build manifest (`build.manifest` in vite.config.ts), never from reading
 * built code: the manifest is the bundler's own typed record of each chunk's file and static imports.
 */
import { z } from "zod";

/** Where Vite writes its manifest inside the build output (`build.manifest: true`). */
export const VITE_MANIFEST_PATH = ".vite/manifest.json";

/**
 * Prerendered public routes whose page is a lazy chunk worth preloading, keyed by route, valued by the page's
 * module as Vite's manifest names it (relative to the client root). Each must match the route's `lazy(() =>
 * import(...))` in client/src/App.tsx; `routePreload.test.ts` checks that.
 */
export const ROUTE_PAGE_MODULES: Readonly<Record<string, string>> = Object.freeze({
  "/explore": "src/pages/Explore.tsx",
});

const manifestChunkSchema = z.object({
  // Every built file, scripts and also fonts and images, sits directly under assets/ with a hashed name.
  file: z.string().regex(/^assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/),
  src: z.string().optional(),
  isEntry: z.boolean().optional(),
  isDynamicEntry: z.boolean().optional(),
  imports: z.array(z.string()).optional(),
  dynamicImports: z.array(z.string()).optional(),
  css: z.array(z.string()).optional(),
  assets: z.array(z.string()).optional(),
  name: z.string().optional(),
});

export const viteManifestSchema = z.record(z.string(), manifestChunkSchema);
export type ViteManifest = z.infer<typeof viteManifestSchema>;

/** Parses the manifest text, failing loudly: a page silently losing its preload is the bug this file fixes. */
export function parseViteManifest(text: string): ViteManifest {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error("routePreload: the Vite manifest is not valid JSON"); }
  const parsed = viteManifestSchema.safeParse(json);
  if (!parsed.success) throw new Error(`routePreload: the Vite manifest does not match its schema (${parsed.error.issues[0]?.path.join(".") ?? "root"})`);
  return parsed.data;
}

/**
 * The JavaScript files a lazy page needs before it can render: its own chunk, then every chunk it statically
 * imports, transitively, in a stable order. Entry chunks are left out, because the page's own `<script>` already
 * loads them, and so is any file `alreadyLoaded` names (the shell's own modulepreloads).
 */
export function pagePreloadFiles(manifest: ViteManifest, pageModule: string, alreadyLoaded: ReadonlySet<string> = new Set()): string[] {
  const page = manifest[pageModule];
  if (!page) throw new Error(`routePreload: ${pageModule} is not in the Vite manifest`);
  if (!page.isDynamicEntry) throw new Error(`routePreload: ${pageModule} is not a lazy page chunk`);
  const files: string[] = [];
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`routePreload: ${pageModule} imports ${key}, which is not in the Vite manifest`);
    if (chunk.isEntry) return;
    if (chunk.file.endsWith(".js") && !alreadyLoaded.has(chunk.file)) files.push(chunk.file);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(pageModule);
  return files;
}

/** The asset files the shell HTML already loads (its module script and Vite's own modulepreloads). */
export function shellAssetFiles(html: string): Set<string> {
  return new Set(Array.from(html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g), match => match[1]));
}

/** One `<link rel="modulepreload">` per file, matching the `crossorigin` Vite gives its own preloads. */
export function modulePreloadLinks(files: ReadonlyArray<string>): string {
  return files.map(file => `<link rel="modulepreload" crossorigin href="/${file}">`).join("");
}

/** Adds the links at the end of the head, after the stylesheet and the main bundle's script tag. */
export function withModulePreloads(html: string, files: ReadonlyArray<string>): string {
  if (files.length === 0) return html;
  if (!html.includes("</head>")) throw new Error("routePreload: the page has no </head> to add its preloads to");
  return html.replace("</head>", () => `${modulePreloadLinks(files)}</head>`);
}
