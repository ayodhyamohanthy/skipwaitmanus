// PAYFORWARD-ui-release (D-476): local synthetic presentation for the /landed
// Pay-It-Forward insider card. Serves the real GoalLanded + PayForwardInsiderCard
// components through Vite with a fictional signed-in seeker and fictional API
// answers. Never a public route, real identity, real payment or provider call.
// The shared switch override exists only in this fixture so the dark card can
// be captured; the repository switch stays false until the release row flips it.
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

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
const AUTH = "\0payforward-fixture-auth";
const PAYFORWARD = "\0payforward-fixture-contract";
const ENTRY = "/__payforward-fixture/entry.tsx";

const HIRE = {
  id: 41, title: "Frontend Engineer", targetRoleUrl: null,
  companyDomain: "quillmint.ai", companyName: "Quillmint", companyInitials: "Q",
  compensation: null, status: "closed", referrerId: 9,
  referrerName: "Asha Rao", referrerTitle: "Engineering Manager", queueStatus: null,
  waitingForCoverage: false, awaitingReconfirm: false, coverageVisibleAt: null,
  heldForReferrer: false, unclaimedAssignment: false, referrerMessage: null, unreadMessageCount: 0,
  createdAt: "2026-12-10T09:00:00.000Z", updatedAt: "2026-12-18T09:00:00.000Z",
  attachmentCount: 1, expiresAt: null,
};
const JOURNEY_STATE = {
  referralRequestId: 41,
  thankYouMessage: "Thank you for taking a chance on me — I really appreciate you opening the door.",
  shareOnWall: true, payForward: "yes", delivered: true,
};

const plugin = {
  name: "payforward-local-presentation-fixture", enforce: "pre",
  resolveId(id) {
    // Vite's alias plugin runs before user plugins on the raw id; match the
    // resolved paths too so every caller gets the synthetic auth/contract stub.
    if (id === "@/_core/auth" || id === path.join(repo, "client/src/_core/auth") || id === path.join(repo, "client/src/_core/auth.tsx")) return AUTH;
    if (id === "@shared/payForwardInsider" || id === path.join(repo, "shared/payForwardInsider") || id === path.join(repo, "shared/payForwardInsider.ts")) return PAYFORWARD;
    if (id === ENTRY) return ENTRY;
  },
  load(id) {
    if (id === AUTH) return `const auth = { isLoaded: true, isSignedIn: true, userId: "payforward-fixture", getToken: async () => null, openSignIn: () => {}, signOut: async () => {} }; export const useAuth = () => auth; export const useUser = () => ({ isLoaded: true, isSignedIn: true, user: null }); export const SignInButton = ({ children }) => children;`;
    if (id === PAYFORWARD) return `export * from "/@fs/${repo}/shared/payForwardInsider.ts"; export const PAY_FORWARD_INSIDER_ENABLED = true;`;
    if (id === ENTRY) return `import React from "react"; import { createRoot } from "react-dom/client"; import { QueryClient, QueryClientProvider } from "@tanstack/react-query"; import GoalLanded from "/@fs/${repo}/client/src/pages/goal/seeker-small/GoalLanded.tsx"; import "/@fs/${repo}/client/src/index.css"; const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }); createRoot(document.getElementById("root")).render(<QueryClientProvider client={client}><GoalLanded /></QueryClientProvider>);`;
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
  // Pre-bundle the real /landed graph so Vite never discovers a dependency and
  // reloads mid-capture (the runtime optimizer otherwise reloads once).
  optimizeDeps: {
    include: [
      "react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "@tanstack/react-query", "wouter", "lucide-react", "@radix-ui/react-slot",
      "@radix-ui/react-dialog", "@radix-ui/react-popover", "@radix-ui/react-dropdown-menu",
      "@simplewebauthn/browser", "@microsoft/clarity", "clsx", "tailwind-merge", "zod",
    ],
  },
});
const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'; form-action 'self'");
  if (url.pathname.startsWith("/api/")) {
    response.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/company-referrals/mine") {
      response.end(JSON.stringify({ requests: [HIRE], hasEverAsked: true, slots: null }));
      return;
    }
    if (url.pathname === "/api/landed/journey" && request.method === "POST") {
      response.end(JSON.stringify({ state: JOURNEY_STATE }));
      return;
    }
    if (url.pathname === "/api/account/pay-forward-insider" && request.method === "GET") {
      if (url.searchParams.get("requestId") === "41") {
        response.end(JSON.stringify({ eligible: true }));
      } else {
        response.writeHead(400).end(JSON.stringify({ error: "Choose your own completed referral request" }));
      }
      return;
    }
    response.writeHead(503).end(JSON.stringify({ error: "Other endpoint unavailable in this synthetic fixture" }));
    return;
  }
  if (!["GET", "HEAD"].includes(request.method ?? "GET")) { response.writeHead(403).end(); return; }
  if (url.pathname === "/__payforward-fixture") {
    const html = await vite.transformIndexHtml(url.pathname, `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Local synthetic /landed Pay-It-Forward fixture</title></head><body><div id="root"></div><script type="module" src="${ENTRY}"></script></body></html>`);
    response.setHeader("Content-Type", "text/html"); response.end(html); return;
  }
  vite.middlewares(request, response);
});
await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("No fixture loopback address");
const info = { version: 1, base: `http://127.0.0.1:${address.port}`, path: "/__payforward-fixture", syntheticOnly: true };
await writeFile(path.join(runtime, "server.json"), `${JSON.stringify(info, null, 2)}\n`);
console.log(JSON.stringify(info));
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => { server.close(); await vite.close(); process.exit(0); });
