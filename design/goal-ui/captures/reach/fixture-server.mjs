import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Local synthetic presentation only; never a public route, real identity or provider.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const require = createRequire(path.join(repo, "package.json"));
const { createServer: createViteServer } = await import(require.resolve("vite"));
const react = (await import(require.resolve("@vitejs/plugin-react"))).default;
const tailwindcss = (await import(require.resolve("@tailwindcss/vite"))).default;
const output = process.argv[2];
if (!output) throw new Error("Usage: node fixture-server.mjs <empty temporary output directory>");
const runtime = path.resolve(output);
await mkdir(path.join(runtime, "empty-env"), { recursive: true });
for (const key of Object.keys(process.env)) if (key.startsWith("VITE_")) delete process.env[key];
const AUTH = "\0reach-fixture-auth";
const REACH = "\0reach-fixture-contract";
const ENTRY = "/__reach-fixture/entry.tsx";
const utcMonday = value => {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
};
function report(weekStart) {
  const generatedAt = new Date().toISOString();
  const start = Date.parse(`${weekStart}T00:00:00.000Z`);
  const end = Math.min(start + 7 * 86_400_000, Date.parse(generatedAt));
  const weekEndExclusive = new Date(end).toISOString();
  return {
    version: 1, generatedAt, weekStart, weekEndExclusive,
    collectionStartedAt: `${weekStart}T00:00:00.000Z`, resolvedSearches: 10,
    reachableSearches: 6, presentUnavailableSearches: 2, noReferrerSearches: 1,
    unknownSearches: 1, reach: null, reachLowerBound: 0.6, reachUpperBound: 0.7,
    dailySignedInSearchers: [{ dayUtc: weekStart, count: 2 }], outreachState: "ok",
    topCompaniesWithoutReferrers: [{ companyKey: "directory:fixture-company", companyName: "Fixture Company", companySlug: "fixture-company", domain: "fixture.example", resolvedSearches: 3, noReferrerSearches: 1 }],
    invitationArrivals: {
      weekStart, weekEndExclusive, state: "ok",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: `${weekStart}T00:00:00.000Z` },
        { channel: "personal_referral_invite", covered: true, coveredFrom: `${weekStart}T00:00:00.000Z` },
      ],
      verifiedReferrersArrivedThroughInvite: 3, seekersArrivedThroughInvite: 5,
    },
  };
}
const plugin = {
  name: "reach-local-presentation-fixture", enforce: "pre",
  resolveId(id) {
    // Vite's alias plugin runs before user plugins on the raw id; match the
    // resolved paths too so every caller gets the synthetic auth/reach stub.
    if (id === "@/_core/auth" || id === path.join(repo, "client/src/_core/auth") || id === path.join(repo, "client/src/_core/auth.tsx")) return AUTH;
    if (id === "@shared/reach" || id === path.join(repo, "shared/reach") || id === path.join(repo, "shared/reach.ts")) return REACH;
    if (id === ENTRY) return ENTRY;
  },
  load(id) {
    if (id === AUTH) return `const auth = { isLoaded:true, isSignedIn:true, userId:"reach-fixture", getToken:async()=>null, openSignIn:()=>{}, signOut:async()=>{} }; export const useAuth=()=>auth; export const useUser=()=>({isLoaded:true,isSignedIn:true,user:null});`;
    if (id === REACH) return `export * from "/@fs/${repo}/shared/reach.ts"; export const REACH_TELEMETRY_ENABLED=true;`;
    if (id === ENTRY) return `import React from "react"; import {createRoot} from "react-dom/client"; import {QueryClient,QueryClientProvider} from "@tanstack/react-query"; import GoalAdminFlowHealth from "/@fs/${repo}/client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx"; import "/@fs/${repo}/client/src/index.css"; const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}}); createRoot(document.getElementById("root")).render(<QueryClientProvider client={client}><GoalAdminFlowHealth /></QueryClientProvider>);`;
  },
};
const vite = await createViteServer({
  configFile: false, root: repo, publicDir: path.join(repo, "client/public"),
  mode: "test", envDir: path.join(runtime, "empty-env"), cacheDir: path.join(runtime, "vite-cache"),
  plugins: [plugin, react(), tailwindcss()],
  resolve: { alias: { "@": path.join(repo, "client/src"), "@shared": path.join(repo, "shared") } },
  define: {
    "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""),
    "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""),
  },
  server: { middlewareMode: true, hmr: false },
});
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'self'");
  if (!["GET", "HEAD"].includes(request.method ?? "GET")) { response.writeHead(403).end(); return; }
  if (url.pathname.startsWith("/api/")) {
    response.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/admin/reach") {
      const week = url.searchParams.get("weekStart") ?? utcMonday(Date.now());
      if (week !== utcMonday(Date.now())) { response.writeHead(400).end(JSON.stringify({ error: "Fixture supports the current UTC week only" })); return; }
      response.end(JSON.stringify(report(week)));
    } else {
      // Prove the reach panel does not depend on another report succeeding.
      response.writeHead(503).end(JSON.stringify({ error: "Other report unavailable in this synthetic fixture" }));
    }
    return;
  }
  if (url.pathname === "/__reach-fixture") {
    const html = await vite.transformIndexHtml(url.pathname, `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Local synthetic Search reach fixture</title></head><body><div id="root"></div><script type="module" src="${ENTRY}"></script></body></html>`);
    response.setHeader("Content-Type", "text/html"); response.end(html); return;
  }
  vite.middlewares(request, response);
});
await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("No fixture loopback address");
const info = { version: 1, base: `http://127.0.0.1:${address.port}`, path: "/__reach-fixture", syntheticOnly: true };
await writeFile(path.join(runtime, "server.json"), `${JSON.stringify(info, null, 2)}\n`);
console.log(JSON.stringify(info));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => { server.close(); await vite.close(); process.exit(0); });
