import { mkdir, readdir, writeFile } from "node:fs/promises";
import { createServer as createPortProbe } from "node:net";
import path from "node:path";
import { apiReply, localBase, options, repoRequire, sourceIdentity } from "./fixture.mjs";

const args = options(["repo", "out", "phase", "port"]);
let port = Number(args.port ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Port must be 0 (dynamic) or a valid local port");
if (port === 0) {
  // Vite 7 treats port=0 as its default; obtain an ephemeral port without that fallback.
  const probe = createPortProbe();
  await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  if (!address || typeof address === "string") throw new Error("Could not select a local fixture port");
  port = address.port;
}
const runtime = path.join(args.out, "runtime", args.phase);
const envDir = path.join(runtime, "empty-env");
await mkdir(envDir, { recursive: true });
if ((await readdir(envDir)).length) throw new Error("Fixture envDir must remain empty");
// Vite gives inherited VITE_* values priority over envDir; strip them before loading config.
for (const key of Object.keys(process.env)) if (key.startsWith("VITE_")) delete process.env[key];
const require = repoRequire(args.repo);
const { createServer } = await import(require.resolve("vite"));
const identity = await sourceIdentity(args.repo);
const apiCounts = {};
const fixturePlugin = {
  name: "isolated-company-claim-fixture",
  enforce: "pre",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const send = (body, status = 200) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify(body));
      };
      if (req.method === "GET" && url.pathname === "/__fixture/status") {
        return send({ fixtureVersion: 1, ...identity, apiMode: "synthetic only", apiCounts, localClientFlag: true });
      }
      if (!url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD") return send({ error: "Non-fixture mutation blocked" }, 403);
        return next();
      }
      const key = `${req.method ?? "GET"} ${url.pathname}`;
      // Unknown paths are not copied into logs or counters.
      const reply = apiReply(req.method, url);
      if (reply) apiCounts[key] = (apiCounts[key] ?? 0) + 1;
      return send(reply?.body ?? { error: "No live API or provider access in this fixture" }, reply?.status ?? 403);
    });
  },
};
const server = await createServer({
  configFile: path.join(args.repo, "vite.config.ts"),
  mode: "test",
  envDir,
  cacheDir: path.join(runtime, "vite-cache"),
  plugins: [fixturePlugin],
  define: {
    "import.meta.env.VITE_COMPANY_CLAIM": JSON.stringify("true"),
    "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""),
    "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""),
    "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""),
    "import.meta.env.VITE_ANALYTICS_ENDPOINT": JSON.stringify(""),
    "import.meta.env.VITE_ANALYTICS_WEBSITE_ID": JSON.stringify(""),
  },
  server: {
    host: "127.0.0.1", port, strictPort: true, open: false, proxy: {},
    headers: {
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:*; worker-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self'",
    },
  },
});
await server.listen();
const address = server.httpServer?.address();
if (!address || typeof address === "string") { await server.close(); throw new Error("No local fixture address"); }
const base = localBase(`http://127.0.0.1:${address.port}`);
const info = { fixtureVersion: 1, ...identity, base, phase: args.phase, apiMode: "synthetic only", localClientFlag: true };
await writeFile(path.join(runtime, "server-info.json"), `${JSON.stringify(info, null, 2)}\n`);
console.log(JSON.stringify(info));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, async () => { await server.close(); process.exit(0); });
