import express, { type Express } from "express";
import { rateLimit } from "express-rate-limit";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer, type UserConfig } from "vite";
import viteConfigExport from "../../vite.config";
import { cleanUrlHtml, compressedStatic, sendCompressed, signedInHintCookie } from "./staticAssets";


/** PERF-phone-budget-2500-next: static file reads happen per request; a generous per-client budget keeps a
 *  hot loop from hammering the disk while never throttling one page's asset graph or a test run. */
function staticReadLimit() {
  return rateLimit({ windowMs: 60_000, limit: 6_000, standardHeaders: false, legacyHeaders: false, validate: false });
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  // vite.config.ts exports a mode-dependent factory (defineConfig with a
  // function). Spreading the factory itself yields an empty object and
  // silently drops root/aliases/plugins, so resolve it for development here.
  const baseConfig: UserConfig = typeof viteConfigExport === "function"
    ? await (viteConfigExport as unknown as (env: { mode: string; command: string }) => UserConfig | Promise<UserConfig>)({ mode: "development", command: "serve" })
    : (viteConfigExport as UserConfig);
  const vite = await createViteServer({
    ...baseConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", staticReadLimit(), async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // Cloudflare Pages clean URLs and compressed delivery, so the local server serves the same
  // prerendered route shells and compressed bytes as production (issue #2239 phone speed budget).
  app.use(signedInHintCookie);
  app.use(staticReadLimit(), cleanUrlHtml(distPath), compressedStatic(distPath), express.static(distPath));

  // fall through to index.html if the file doesn't exist
  app.use("*", staticReadLimit(), (req, res) => {
    const indexFile = path.resolve(distPath, "index.html");
    if (sendCompressed(req, res, indexFile)) return;
    res.sendFile(indexFile);
  });
}
