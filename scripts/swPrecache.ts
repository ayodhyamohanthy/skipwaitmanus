/**
 * Precache list for the service worker (offline cold start, #2881).
 *
 * The offline screen is a lazy route: `/offline` loads `src/pages/Offline.tsx`, which
 * dynamically imports the page chunk and its shared chunks. The worker can only render
 * that screen offline when every chunk in that closure is precached. Vite's build
 * manifest records the exact file graph, so read it there instead of pattern-matching
 * emitted filenames or following only static imports.
 */
export type SwManifestEntry = {
  file?: string;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
  isEntry?: boolean;
};

export function offlinePrecacheAssets({ html, manifest, offlineEntry = "src/pages/Offline.tsx" }: {
  html: string;
  manifest: Record<string, SwManifestEntry>;
  offlineEntry?: string;
}): string[] {
  const urls = new Set<string>();
  for (const url of Array.from(String(html ?? "").matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g), match => match[1])) urls.add(url);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("swPrecache: the Vite build manifest must be an object");
  }
  if (!manifest[offlineEntry]) {
    throw new Error(`swPrecache: the Vite build manifest has no ${offlineEntry} entry`);
  }
  const queue = [offlineEntry];
  const visited = new Set<string>();
  while (queue.length) {
    const key = queue.shift();
    if (key === undefined || visited.has(key)) continue;
    visited.add(key);
    const entry = manifest[key];
    if (!entry) throw new Error(`swPrecache: the Vite build manifest is missing ${key}`);
    if (typeof entry.file === "string" && entry.file.startsWith("assets/")) urls.add(`/${entry.file}`);
    for (const css of entry.css ?? []) {
      if (typeof css === "string" && css.startsWith("assets/")) urls.add(`/${css}`);
    }
    // The main app entry dynamically imports every route; only the offline route's own
    // dynamic imports (Offline -> GoalOffline) belong in the offline cache.
    const dependencies = [...(entry.imports ?? []), ...(entry.isEntry ? [] : entry.dynamicImports ?? [])];
    for (const dependency of dependencies) {
      if (typeof dependency === "string" && !visited.has(dependency)) queue.push(dependency);
    }
  }
  return Array.from(urls);
}
