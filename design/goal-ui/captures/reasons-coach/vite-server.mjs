#!/usr/bin/env node
// Test-only Vite server for REASONS-coach-ui-qa. The shared source switch stays
// false; this server replaces it only for local `?coach-proof=on` requests so
// the real /ask and explore AskDrawer mounts can be exercised with fixtures.
// Never used by production, never writes to the working tree.
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const coachPath = resolve(root, "shared/reasonsCoach.ts");
const source = readFileSync(coachPath, "utf8");
if (!source.includes('export const REASONS_COACH_ENABLED = runtimeFlag("REASONS_COACH_ENABLED", false);')) {
  console.error("reasons-coach proof server: shared/reasonsCoach.ts is not the expected default-off source");
  process.exit(1);
}
const scratch = mkdtempSync(join(tmpdir(), "reasons-coach-proof-"));
const vite = await createServer({
  configFile: resolve(root, "vite.config.ts"),
  mode: "production",
  envDir: scratch,
  envPrefix: "REASONS_COACH_PROOF_UNUSED_",
  cacheDir: resolve(scratch, "vite-cache"),
  define: {
    "import.meta.env.VITE_WORKOS_CLIENT_ID": '""',
    "import.meta.env.VITE_SENTRY_DSN": '""',
    "import.meta.env.VITE_CLARITY_PROJECT_ID": '""',
  },
  plugins: [{
    name: "reasons-coach-proof-only",
    enforce: "pre",
    transform(text, id) {
      if (id.split("?")[0] !== coachPath) return null;
      return {
        code: text.replace(
          'export const REASONS_COACH_ENABLED = runtimeFlag("REASONS_COACH_ENABLED", false);',
          // PERF-explore-lcp: the drawer's chunk loads on first interaction, after the app's own navigation; the proof flag is the page's initial URL.
          'export const REASONS_COACH_ENABLED = new URL(performance.getEntriesByType("navigation")[0]?.name ?? location.href).searchParams.get("coach-proof") === "on";',
        ),
        map: null,
      };
    },
  }],
  server: {
    host: "127.0.0.1",
    port: 0,
    strictPort: true,
    open: false,
    hmr: false,
    fs: { allow: [root, realpathSync(resolve(root, "node_modules"))] },
  },
});
await vite.listen();
const address = vite.httpServer?.address();
if (!address || typeof address === "string") {
  console.error("reasons-coach proof server: Vite did not bind a port");
  process.exit(1);
}
console.log(`READY http://127.0.0.1:${address.port}`);
const close = async () => {
  try { await vite.close(); } finally {
    rmSync(scratch, { recursive: true, force: true });
    process.exit(0);
  }
};
process.on("SIGTERM", () => void close());
process.on("SIGINT", () => void close());
