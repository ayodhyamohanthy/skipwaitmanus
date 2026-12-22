// BUG-4520: the offline cold start loads the cached /offline page. The Offline route
// lazily imports GoalOffline (a dynamic import), which statically imports its own chunks
// (pageTitle, refresh-cw, GoalNextStep, ...). The service worker must precache that whole
// graph, or the cached /offline shell fails its dynamic import offline and shows the error
// boundary. The entry also mounts global lazy components even on /offline. Precache
// those and their static dependencies, not the entry's other lazy routes (BUG-4773).
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// App, AuthProvider and DeferredChrome can mount as soon as the worker takes control.
const STARTUP_CHUNK = /^\.\/(?:AppToaster|DeviceAutoPrompt|InstallPrompt|InstallBar|WebPushControls|InstalledAppBadge)-[\w-]+\.js$/;

/** Every asset URL the service worker should precache for the offline cold start. */
export function collectSwPrecacheAssets(publicRoot: string): string[] {
  const assetsDir = path.join(publicRoot, "assets");
  const html = fs.existsSync(path.join(publicRoot, "index.html")) ? fs.readFileSync(path.join(publicRoot, "index.html"), "utf8") : "";
  const urls = new Set<string>(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1]));
  const entryQueue = Array.from(urls).filter(url => url.endsWith(".js")).map(url => path.basename(url));
  const offlineQueue = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter(file => /^Offline-.*\.js$/.test(file)) : [];
  const seen = new Set<string>();
  // Finish the entry graph first so shared chunks never pull in unrelated lazy routes.
  while (entryQueue.length || offlineQueue.length) {
    const queue = entryQueue.length ? entryQueue : offlineQueue;
    const name = queue.pop();
    if (!name || seen.has(name) || !fs.existsSync(path.join(assetsDir, name))) continue;
    seen.add(name);
    urls.add(`/assets/${name}`);
    const code = fs.readFileSync(path.join(assetsDir, name), "utf8");
    // Read real imports, including bare side effects and nested import() calls, not string lookalikes.
    const visit = (node: ts.Node): void => {
      const dynamic = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const source = dynamic ? node.arguments[0]
        : ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : undefined;
      if (source && ts.isStringLiteral(source) && source.text.startsWith("./") && source.text.endsWith(".js")) {
        if (!dynamic || queue === offlineQueue || STARTUP_CHUNK.test(source.text)) queue.push(source.text.slice(2));
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(name, code, ts.ScriptTarget.Latest));
  }
  return Array.from(urls);
}
