import { z } from "zod";

const moduleAsset = z.string().regex(/^assets\/[a-zA-Z0-9_.-]+\.js$/);
const styleAsset = z.string().regex(/^assets\/[a-zA-Z0-9_.-]+\.css$/);
const chunk = z.object({ file: z.string(), imports: z.array(z.string()).optional(), css: z.array(z.string()).optional() });
const buildManifest = z.record(z.string(), chunk);

/** Refs #2088: derive only ExploreCompany's static graph, never other lazy routes or guessed filenames. */
export function companyPagePreloads(value: object, shell = ""): string {
  const manifest = buildManifest.parse(value);
  const seen = new Set<string>();
  const modules = new Set<string>();
  const styles = new Set<string>();
  const visit = (key: string): void => {
    if (seen.has(key)) return;
    const entry = manifest[key];
    if (!entry) throw new Error(`Company page preload: missing build entry ${key}`);
    seen.add(key);
    modules.add(moduleAsset.parse(entry.file));
    for (const css of entry.css ?? []) styles.add(styleAsset.parse(css));
    for (const dependency of entry.imports ?? []) visit(dependency);
  };
  visit("src/pages/ExploreCompany.tsx");
  const alreadyInShell = (file: string): boolean => shell.includes(`src="/${file}"`) || shell.includes(`href="/${file}"`);
  return Array.from(modules).filter(file => !alreadyInShell(file)).map(file => `<link rel="modulepreload" crossorigin href="/${file}" />`).join("")
    + Array.from(styles).filter(file => !alreadyInShell(file)).map(file => `<link rel="stylesheet" href="/${file}" />`).join("");
}
