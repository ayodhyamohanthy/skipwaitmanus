// Local proof only: no source edits, production settings, provider calls or secrets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const candidate = process.env.MOBILE_V2_CANDIDATE !== "0";
const gitSHA = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const sha = text => createHash("sha256").update(text).digest("hex");
const targets = [
  { file: "client/src/pages/Home.tsx", from: "<HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />", to: "<HomeView mobileLandingEnabled={true} />",
    flagFile: "shared/landingContent.ts", declaration: "export const MOBILE_LANDING_V2 = false;" },
  { file: "client/src/pages/goal/sign-in/GoalSignInPage.tsx", from: "mobileSignInEnabled = MOBILE_SIGNIN_V2", to: "mobileSignInEnabled = true",
    flagFile: "client/src/pages/goal/sign-in/GoalSignInPage.tsx", declaration: "export const MOBILE_SIGNIN_V2 = false;" },
].map(target => {
  const source = readFileSync(resolve(root, target.file), "utf8");
  assert.equal(source.split(target.from).length - 1, 1, `Expected exactly one target: ${target.file}`);
  assert.ok(readFileSync(resolve(root, target.flagFile), "utf8").includes(target.declaration), `Disk switch must remain false: ${target.flagFile}`);
  return { ...target, sourceSHA256: sha(source), matches: 0, transformed: false };
});

const proof = () => ({ gitSHA, candidate, mode: "production", origin: "http://127.0.0.1:4311",
  authentication: "signed-out; controlled transport simulations only", diskSwitchesFalse: targets.every(target =>
    readFileSync(resolve(root, target.flagFile), "utf8").includes(target.declaration)),
  transforms: targets.map(({ file, from, to, sourceSHA256, matches, transformed }) =>
    ({ file, from, to, sourceSHA256, matches, transformed })) });

const server = await createServer({
  configFile: resolve(root, "vite.config.ts"), mode: "production",
  // Do not load the repository's local .env files into this proof server.
  envDir: fileURLToPath(new URL(".", import.meta.url)),
  define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify("") },
  plugins: [{
    name: "mobile-v2-release-memory-only", enforce: "pre",
    transform(code, id) {
      const target = targets.find(item => resolve(root, item.file) === id.split("?")[0]);
      if (!target) return;
      assert.equal(sha(code), target.sourceSHA256, `Source drifted during capture: ${target.file}`);
      target.matches = code.split(target.from).length - 1;
      assert.equal(target.matches, 1, `Transform target mismatch: ${target.file}`);
      target.transformed = candidate;
      return candidate ? { code: code.replace(target.from, target.to), map: null } : undefined;
    },
    configureServer(vite) {
      vite.middlewares.use("/__mobile-v2-proof", (_request, response) => {
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        response.end(JSON.stringify(proof()));
      });
    },
  }],
  server: { host: "127.0.0.1", port: 4311, strictPort: true, open: false,
    proxy: { "/api": { target: "http://127.0.0.1:34161", changeOrigin: false } } },
});
await server.listen();
console.log(JSON.stringify({ ...proof(), ready: true }));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => { await server.close(); process.exit(0); });
