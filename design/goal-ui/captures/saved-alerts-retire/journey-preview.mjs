import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

export function localOrigin(value) {
  const url = new URL(value);
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Only loopback HTTP previews are allowed");
  assert.ok(url.port && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash, "Pass a loopback origin with an explicit port");
  return url.origin;
}

export async function buildSnapshot(publicDir, sourceTime) {
  const entries = [];
  async function visit(directory) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) entries.push({ path: "/" + path.relative(publicDir, file).split(path.sep).join("/"), sha256: sha256(await readFile(file)) });
      else throw new Error("Build snapshot must contain regular files and directories only");
    }
  }
  await visit(publicDir);
  assert.ok(entries.some(entry => entry.path === "/index.html"), "Supply the primary's completed local build");
  const chunks = entries.filter(entry => /\/GoalAlerts-[^/]+\.js$/.test(entry.path));
  assert.ok(chunks.length > 0, "The local build must contain the real GoalAlerts route chunk");
  for (const chunk of chunks) assert.ok((await stat(path.join(publicDir, chunk.path.slice(1)))).mtimeMs >= sourceTime, "GoalAlerts build is older than SavedAlerts source; rebuild first");
  return { paths: new Set(entries.map(entry => entry.path)), hashes: new Map(entries.map(entry => [entry.path, entry.sha256])), sha256: sha256(JSON.stringify(entries)), fileCount: entries.length,
    inspected: entries.filter(entry => entry.path === "/index.html" || /\/GoalAlerts-[^/]+\.js$/.test(entry.path)) };
}

// This is a new, owned server. An occupied port rejects; no existing process is stopped.
export async function startPreview(publicDir, snapshot, port) {
  assert.ok(Number.isInteger(port) && port > 1023 && port < 65536, "Invalid preview port");
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", `http://127.0.0.1:${port}`);
      const asset = url.pathname === "/alerts" ? "/index.html" : url.pathname;
      if (!["GET", "HEAD"].includes(request.method) || !snapshot.paths.has(asset)) {
        response.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        return response.end("No API or unlisted resource is available in this local preview");
      }
      const bytes = await readFile(path.join(publicDir, asset.slice(1)));
      response.writeHead(200, { "Content-Type": types[path.extname(asset)] || "application/octet-stream", "Cache-Control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : bytes);
    } catch {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("Local preview failed");
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) };
}
