// BUG-4520: the offline cold start loads the cached /offline page. The Offline route
// lazily imports GoalOffline (a dynamic import), which statically imports its own chunks
// (pageTitle, refresh-cw, GoalNextStep, ...). The service worker must precache that whole
// graph, or the cached /offline shell fails its dynamic import offline and shows the error
// boundary. The entry JS also has dynamic imports for every other route, so only the
// Offline graph's dynamic imports are followed; entry JS chunks are traversed for their
// static imports only.
import fs from "node:fs";
import path from "node:path";

const STATIC_IMPORT = /\bfrom\s*["']\.\/([^"']+\.js)["']/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["']\.\/([^"']+\.js)["']\s*\)/g;

/** Every asset URL the service worker should precache for the offline cold start. */
export function collectSwPrecacheAssets(publicRoot: string): string[] {
  const assetsDir = path.join(publicRoot, "assets");
  const html = fs.existsSync(path.join(publicRoot, "index.html")) ? fs.readFileSync(path.join(publicRoot, "index.html"), "utf8") : "";
  const urls = new Set<string>(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1]));
  const entryNames = new Set(Array.from(urls).filter(url => url.endsWith(".js")).map(url => path.basename(url)));
  const queue = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter(file => /^Offline-.*\.js$/.test(file)) : [];
  for (const name of Array.from(entryNames)) queue.push(name);
  const seen = new Set<string>();
  while (queue.length) {
    const name = queue.pop()!;
    if (seen.has(name) || !fs.existsSync(path.join(assetsDir, name))) continue;
    seen.add(name);
    urls.add(`/assets/${name}`);
    const code = fs.readFileSync(path.join(assetsDir, name), "utf8");
    for (const match of Array.from(code.matchAll(STATIC_IMPORT))) queue.push(match[1]);
    if (!entryNames.has(name)) {
      for (const match of Array.from(code.matchAll(DYNAMIC_IMPORT))) queue.push(match[1]);
    }
  }
  return Array.from(urls);
}
