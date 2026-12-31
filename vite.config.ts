import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import { resolveCompanyTypeaheadFlag } from "./vite.typeahead-flag";
import { collectSwPrecacheAssets } from "./scripts/swPrecache";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";

// =============================================================================
// Manus Debug Collector - Vite Plugin
// Writes browser logs directly to files, trimmed when exceeding size limit
// =============================================================================

const PROJECT_ROOT = import.meta.dirname;
const LOG_DIR = path.join(PROJECT_ROOT, ".manus-logs");
const MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024; // 1MB per log file
const TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6); // Trim to 60% to avoid constant re-trimming

type LogSource = "browserConsole" | "networkRequests" | "sessionReplay";

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function trimLogFile(logPath: string, maxSize: number) {
  try {
    if (!fs.existsSync(logPath) || fs.statSync(logPath).size <= maxSize) {
      return;
    }

    const lines = fs.readFileSync(logPath, "utf-8").split("\n");
    const keptLines: string[] = [];
    let keptBytes = 0;

    // Keep newest lines (from end) that fit within 60% of maxSize
    const targetSize = TRIM_TARGET_BYTES;
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(`${lines[i]}\n`, "utf-8");
      if (keptBytes + lineBytes > targetSize) break;
      keptLines.unshift(lines[i]);
      keptBytes += lineBytes;
    }

    fs.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
    /* ignore trim errors */
  }
}

function writeToLogFile(source: LogSource, entries: unknown[]) {
  if (entries.length === 0) return;

  ensureLogDir();
  const logPath = path.join(LOG_DIR, `${source}.log`);

  // Format entries with timestamps
  const lines = entries.map((entry) => {
    const ts = new Date().toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });

  // Append to log file
  fs.appendFileSync(logPath, `${lines.join("\n")}\n`, "utf-8");

  // Trim if exceeds max size
  trimLogFile(logPath, MAX_LOG_SIZE_BYTES);
}

/**
 * Vite plugin to collect browser debug logs
 * - POST /__manus__/logs: Browser sends logs, written directly to files
 * - Files: browserConsole.log, networkRequests.log, sessionReplay.log
 * - Auto-trimmed when exceeding 1MB (keeps newest entries)
 */
function vitePluginManusDebugCollector(): Plugin {
  return {
    name: "manus-debug-collector",

    transformIndexHtml(html) {
      if (process.env.NODE_ENV === "production") {
        return html;
      }
      return {
        html,
        tags: [
          {
            tag: "script",
            attrs: {
              src: "/__manus__/debug-collector.js",
              defer: true,
            },
            injectTo: "head",
          },
        ],
      };
    },

    configureServer(server: ViteDevServer) {
      // POST /__manus__/logs: Browser sends logs (written directly to files)
      server.middlewares.use("/__manus__/logs", (req, res, next) => {
        if (req.method !== "POST") {
          return next();
        }

        const handlePayload = (payload: any) => {
          // Write logs directly to files
          if (payload.consoleLogs?.length > 0) {
            writeToLogFile("browserConsole", payload.consoleLogs);
          }
          if (payload.networkRequests?.length > 0) {
            writeToLogFile("networkRequests", payload.networkRequests);
          }
          if (payload.sessionEvents?.length > 0) {
            writeToLogFile("sessionReplay", payload.sessionEvents);
          }

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        };

        const reqBody = (req as { body?: unknown }).body;
        if (reqBody && typeof reqBody === "object") {
          try {
            handlePayload(reqBody);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
          return;
        }

        let body = "";
        req.on("data", (chunk) => {
          body += chunk.toString();
        });

        req.on("end", () => {
          try {
            const payload = JSON.parse(body);
            handlePayload(payload);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
        });
      });
    },
  };
}

/**
 * ANALYTICS-dead-placeholder (issue #102): Vite's env hook leaves an undefined placeholder in
 * the built HTML. The optional Umami loader reads these two values and returns early when they
 * are empty, so an unset build ships empty strings instead of dead analytics placeholders.
 * Real values are already substituted by Vite and stay untouched.
 */
export function stripUnsetAnalyticsPlaceholders(html: string): string {
  return html.replaceAll("%VITE_ANALYTICS_ENDPOINT%", "").replaceAll("%VITE_ANALYTICS_WEBSITE_ID%", "");
}

function analyticsPlaceholderPlugin(): Plugin {
  return {
    name: "skipwait-analytics-placeholders",
    transformIndexHtml(html) {
      return stripUnsetAnalyticsPlaceholders(html);
    },
  };
}

const productionPlugins = [react(), tailwindcss(), gitCommitMetaPlugin(), analyticsPlaceholderPlugin(), swBuildStampPlugin()];
const developmentPlugins = [
  ...productionPlugins,
  jsxLocPlugin(),
  vitePluginManusRuntime(),
  vitePluginManusDebugCollector(),
];

/**
 * DEPLOY-web-own-target (D-1312, issue #5774): the build's own commit sha. The target env deploy-pages.yml sets
 * (VITE_GIT_COMMIT_SHA / TARGET_SHA, the web's own newest green merge) wins over commit-sha.txt (the API build's
 * file) and git HEAD, so a client-only web deploy stamps its own target into the git-commit meta and the
 * __SW_BUILD__ cache stamp. Null when none of them names a commit.
 */
export function buildCommitSha({ env = process.env, commitShaFile = () => null as string | null, gitHead = () => null as string | null }: { env?: Record<string, string | undefined>; commitShaFile?: () => string | null; gitHead?: () => string | null } = {}): string | null {
  for (const raw of [env.VITE_GIT_COMMIT_SHA, env.TARGET_SHA]) {
    const target = String(raw || "").trim();
    if (/^[0-9a-f]{40}$/.test(target)) return target;
  }
  try {
    const fromFile = commitShaFile()?.trim();
    if (fromFile) return fromFile;
  } catch { /* no commit-sha.txt (a Pages checkout) */ }
  try {
    return gitHead()?.trim() || null;
  } catch { return null; }
}

/** Bakes the deployed commit into the git-commit meta tag (dev: live HEAD). */
function gitCommitMetaPlugin(): Plugin {
  const sha = buildCommitSha({
    commitShaFile: () => fs.readFileSync(path.join(PROJECT_ROOT, "commit-sha.txt"), "utf8"),
    gitHead: () => execSync("git rev-parse --short HEAD", { cwd: PROJECT_ROOT }).toString(),
  }) ?? "dev";
  return {
    name: "skipwait-git-commit-meta",
    transformIndexHtml(html) {
      if (html.includes("%VITE_GIT_COMMIT_SHA%")) return html.replaceAll("%VITE_GIT_COMMIT_SHA%", sha);
      return html;
    },
  };
}

/** Stamps the worker's cache name with the build so every deploy gets a fresh shell cache and an update prompt. */
function swBuildStampPlugin(): Plugin {
  const stamp = (buildCommitSha({
    commitShaFile: () => fs.readFileSync(path.join(PROJECT_ROOT, "commit-sha.txt"), "utf8"),
    gitHead: () => execSync("git rev-parse --short HEAD", { cwd: PROJECT_ROOT }).toString(),
  }) ?? String(Date.now())).slice(0, 12);
  return {
    name: "skipwait-sw-build-stamp",
    apply: "build",
    closeBundle() {
      const file = path.resolve(PROJECT_ROOT, "dist/public/sw.js");
      if (!fs.existsSync(file)) return;
      // Precache what the offline screen needs to render: the entry assets plus the lazy
      // Offline chunk and the chunks it imports (including its dynamic GoalOffline import),
      // so a first visit followed by no signal still works (BUG-4520).
      const root = path.resolve(PROJECT_ROOT, "dist/public");
      const urls = collectSwPrecacheAssets(root);
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("__SW_BUILD__", stamp).replace("[]/*__SW_ASSETS__*/", JSON.stringify(urls)));
    },
  };
}

export default defineConfig(({ mode }) => ({
  define: {
    // D-174-seeker-journey-build.typeahead-flip: the only define this row adds. Feeds the
    // env-gated switch from the pure resolver - on for Workers Builds branch previews and
    // for CI builds of main since the 2026-11-18 flip (vite.typeahead-flag.ts:26 returns
    // "true" for main; deploy-pages.yml:160 sets VITE_COMPANY_TYPEAHEAD: "true";
    // .env.example:304-310 records the same); the resolver keeps the explicit
    // VITE_COMPANY_TYPEAHEAD=false rollback.
    "import.meta.env.VITE_COMPANY_TYPEAHEAD": JSON.stringify(resolveCompanyTypeaheadFlag(process.env)),
  },
  plugins: mode === "development" ? developmentPlugins : productionPlugins,
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(import.meta.dirname, "client", "src") },
      { find: "@shared", replacement: path.resolve(import.meta.dirname, "shared") },
      { find: "@assets", replacement: path.resolve(import.meta.dirname, "attached_assets") },
    ],
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    manifest: true,
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // PERF-phone-budget-2500-next: the icon-per-chunk split and the many tiny shared goal modules
        // cost each route 10-20 extra HTTP/1.1 requests; one icons chunk and one common goal chunk cut
        // those waves for a few extra KB of brotli (the modules are already on most signed-in routes).
        // PERF-phone-budget-2500-next (28 Dec): /explore still preloaded 26 chunks and paid a request
        // queue wave per small module. The explore-only first-paint modules now meet in one
        // explore-common chunk, the search hand-off shared with the landing in search-common, and the
        // requests-only modules (previously dragged into every route by goal-common) in requests-common.
        manualChunks(id) {
          if (id.includes("lucide-react/dist/esm/icons/")) return "icons";
          const exploreCommon = [
            "/shared/locationSearch.ts",
            "/client/src/lib/preferredLocation.ts",
            "/client/src/lib/useLocationDefault.ts",
            "/shared/locationDefault.ts",
            "/client/src/lib/explorePrefetch.ts",
            "/client/src/lib/abortSignals.ts",
            "/client/src/lib/companyDirectory.ts",
            "/client/src/pages/explore/findModel.ts",
            "/client/src/pages/explore/useCompanySearch.ts",
            "/client/src/pages/explore/universalSearch.ts",
            "/shared/discoveredJobs.ts",
            "/client/src/pages/explore/discoveryHandoff.ts",
            "/shared/jobLinkHosts.ts",
            "/client/src/lib/searchRequest.ts",
            "/client/src/components/goal/useIsDesktop.ts",
          ];
          if (exploreCommon.some(suffix => id.endsWith(suffix))) return "explore-common";
          const searchCommon = [
            "/shared/search.ts",
            "/shared/referralUrl.ts",
            "/client/src/lib/askPrefill.ts",
            "/client/src/lib/askPrefillTtl.ts",
            "/shared/extensionHandoff.ts",
          ];
          if (searchCommon.some(suffix => id.endsWith(suffix))) return "search-common";
          const requestsCommon = [
            "/shared/referralCircles.ts",
            "/shared/requestSharing.ts",
            "/shared/ownEmployer.ts",
            "/shared/askInvites.ts",
            "/shared/openAskSlots.ts",
            "/client/src/components/requests/requestsApi.ts",
            "/client/src/components/requests/askView.ts",
            "/client/src/components/thread/threadModel.ts",
            "/client/src/lib/flags.ts",
          ];
          if (requestsCommon.some(suffix => id.endsWith(suffix))) return "requests-common";
          // PERF-phone-budget-2500-next: referrer-home's data boundary and the thank-you wall contract it
          // parses meet in one chunk (9 -> 8 preloads) and land on no other perf route.
          const referrerCommon = [
            "/client/src/components/referrer-home/referrerData.ts",
            "/shared/landedJourney.ts",
          ];
          if (referrerCommon.some(suffix => id.endsWith(suffix))) return "referrer-common";
          const common = [
            "/client/src/components/goal/GoalListRow.tsx",
            "/client/src/components/goal/GoalStates.tsx",
            "/client/src/components/goal/GoalStatus.tsx",
            "/client/src/components/goal/GoalNum.tsx",
            "/client/src/components/goal/GoalNextStep.tsx",
            "/client/src/components/goal/GoalFilterChip.tsx",
            "/client/src/components/goal/useOnlineStatus.ts",
            "/client/src/components/goal/GoalLanguageConsent.tsx",
            "/client/src/components/goal/GoalVerifiedMark.tsx",
            "/client/src/hooks/useReferrerAccess.ts",
            "/client/src/hooks/usePersistFn.ts",
            "/client/src/hooks/useSlowLoad.ts",
            "/client/src/lib/pageTitle.ts",
            "/client/src/lib/goalFlags.ts",
            "/client/src/lib/journeyEvents.ts",
            "/client/src/lib/creditsPrefetch.ts",
            "/client/src/lib/skippyAccess.ts",
            "/client/src/pages/explore/SkippyEntry.tsx",
            "/client/src/pages/goal/pageTitle.ts",
            "/shared/moneyCopy.ts",
            "/shared/planFamily.ts",
            "/shared/planCatalog.ts",
            "/shared/referral.ts",
            "/shared/earlyBirdOffer.ts",
            "/shared/jobFunctions.ts",
            "/shared/jobLocation.ts",
            "/shared/jobCatalog.ts",
            "/shared/signedInRouteMeta.ts",
            "/shared/landingMeta.ts",
            "/shared/openToReferrals.ts",
            "/shared/skippyAccess.ts",
            // Transitive deps that Rollup otherwise merges into requests-common and so drags every route
            // into that chunk: entry needs alerts (referrerSignIn) and clientRouteFlags, and the landing
            // and /requests already load planEntitlements as its own chunk.
            "/shared/alerts.ts",
            "/shared/clientRouteFlags.ts",
            "/shared/planEntitlements.ts",
          ];
          return common.some(suffix => id.endsWith(suffix)) ? "goal-common" : undefined;
        },
      },
    },
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1",
    ],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
}));
