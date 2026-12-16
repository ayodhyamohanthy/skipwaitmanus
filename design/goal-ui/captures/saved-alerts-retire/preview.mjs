// Local fictional Saved-alert baseline only. No backend or provider is contacted.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const taskDir = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const publicDir = path.join(root, "dist/public");
const fixture = JSON.parse(await readFile(path.join(taskDir, "fixtures/populated.json"), "utf8"));
const identity = {
  openId: "fixture",
  loginMethod: "fixture",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  lastSignedIn: "2026-10-08T00:00:00.000Z",
  ...fixture.signedIn,
};
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
};
function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1:16393");
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname.startsWith("/api/trpc/") && req.method === "GET") {
        const body = url.pathname.slice("/api/trpc/".length).split(",").map(name => ({ result: { data: { json: name === "auth.me" ? identity : null } } }));
        return json(res, 200, url.searchParams.get("batch") ? body : body[0]);
      }
      if (url.pathname === "/api/dev-auth/session" && req.method === "GET") return json(res, 200, { signedIn: true, account: identity });
      if (url.pathname === "/api/auth/passkey/availability" && req.method === "GET") return json(res, 200, { enabled: false });
      if (url.pathname === "/api/seeker-alerts" && req.method === "POST") return json(res, 500, { error: "We could not save this alert" });
      const route = fixture.routes.find(item => item.method === req.method && item.path === url.pathname);
      return route ? json(res, route.status, route.body) : json(res, 404, { error: "Not available in the fictional baseline preview" });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "Local preview reads only" });
    const requested = path.resolve(publicDir, "." + decodeURIComponent(url.pathname));
    if (requested !== publicDir && !requested.startsWith(publicDir + path.sep)) return json(res, 404, { error: "Not found" });
    let file = requested;
    try { if (!(await stat(file)).isFile()) file = path.join(publicDir, "index.html"); }
    catch { file = path.join(publicDir, "index.html"); }
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Local preview failed");
    if (!res.headersSent) json(res, 500, { error: "Local preview failed" });
    else res.end();
  }
});
server.listen(16393, "127.0.0.1", () => console.log(JSON.stringify({ url: "http://127.0.0.1:16393/alerts", pid: process.pid, root, mode: "fictional local APIs; no writes" })));
