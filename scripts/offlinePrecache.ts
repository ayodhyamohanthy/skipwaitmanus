import type { Rollup } from "vite";

/** Entry assets and the offline route's complete dependency graph, never other lazy pages. */
export function collectOfflinePrecache(bundle: Rollup.OutputBundle, html: string): string[] {
  const urls = new Set<string>();
  const visited = new Set<string>();
  const offline = Object.values(bundle).filter(output => output.type === "chunk" && output.name === "Offline");
  if (offline.length !== 1) throw Error("Expected one Offline route in the browser bundle");

  const visit = (fileName: string, includeDynamic: boolean): void => {
    const output = bundle[fileName];
    if (!output) throw Error(`Offline precache dependency is missing: ${fileName}`);
    const key = `${includeDynamic}:${fileName}`;
    if (visited.has(key)) return;
    visited.add(key);
    urls.add(`/${fileName}`);
    if (output.type !== "chunk") return;
    for (const dependency of output.imports) visit(dependency, includeDynamic);
    // The offline screen imports the app entry for shared exports. Its other pages stay lazy.
    if (includeDynamic && !output.isEntry) for (const dependency of output.dynamicImports) visit(dependency, true);
    for (const asset of output.viteMetadata?.importedCss ?? []) visit(asset, false);
    for (const asset of output.viteMetadata?.importedAssets ?? []) visit(asset, false);
  };
  for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) visit(match[1].slice(1), false);
  for (const route of offline) visit(route.fileName, true);
  return Array.from(urls).sort();
}
