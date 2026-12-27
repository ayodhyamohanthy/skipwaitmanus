// Static asset serving for the built SPA (dist/public), matching what Cloudflare Pages serves
// in production: clean URLs (`/explore` -> `explore.html`, the prerendered route shell) and
// compressed delivery (brotli/gzip) for text assets. The local e2e server and the container
// use this path, so the phone speed budget measures the same bytes a visitor receives.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import { parse as parseCookieHeader } from "cookie";
import type { NextFunction, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import { isSecureRequest } from "./cookies";

const COMPRESSIBLE = new Set([".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".xml", ".map", ".webmanifest"]);
const MIN_COMPRESS_BYTES = 1024;
const CACHE_LIMIT = 256;
type Cached = { mtimeMs: number; size: number; br?: Buffer; gzip?: Buffer };
const cache = new Map<string, Cached>();

/** True when the request's Accept-Encoding allows this encoding (q=0 refuses it). */
export function acceptsEncoding(req: Request, encoding: "br" | "gzip"): boolean {
  const header = String(req.headers["accept-encoding"] ?? "");
  for (const part of header.split(",")) {
    const [rawName, ...params] = part.trim().toLowerCase().split(";");
    if (rawName !== encoding) continue;
    const q = params.map(param => param.trim()).find(param => param.startsWith("q="));
    if (q && Number(q.slice(2)) === 0) return false;
    return true;
  }
  return false;
}

/** Serve one file compressed when the client accepts br/gzip; returns false when it cannot. */
export function sendCompressed(req: Request, res: Response, filePath: string): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (!COMPRESSIBLE.has(path.extname(filePath).toLowerCase())) return false;
  const encoding = acceptsEncoding(req, "br") ? "br" : acceptsEncoding(req, "gzip") ? "gzip" : null;
  if (!encoding) return false;
  let stat;
  try { stat = statSync(filePath); } catch { return false; }
  if (!stat.isFile() || stat.size < MIN_COMPRESS_BYTES) return false;
  let entry = cache.get(filePath);
  if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
    if (cache.size >= CACHE_LIMIT) cache.clear();
    entry = { mtimeMs: stat.mtimeMs, size: stat.size };
    cache.set(filePath, entry);
  }
  let body = entry[encoding];
  if (!body) {
    try {
      // PERF-phone-budget-2500-next: the build writes quality-11 .br and .gz siblings beside each text
      // asset, so a request serves the precompressed bytes without compressing on the event loop.
      const prePath = `${filePath}.${encoding === "br" ? "br" : "gz"}`;
      let precompressed: Buffer | null = null;
      try {
        const preStat = statSync(prePath);
        if (preStat.isFile() && preStat.size > 0) precompressed = readFileSync(prePath);
      } catch { /* no precompressed sibling: compress below */ }
      if (precompressed) {
        body = precompressed;
      } else {
        const raw = readFileSync(filePath);
        body = encoding === "br"
          ? brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } })
          : gzipSync(raw, { level: 6 });
        entry[encoding] = body;
      }
    } catch {
      return false;
    }
  }
  res.type(path.extname(filePath));
  res.setHeader("Content-Encoding", encoding);
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("Content-Length", String(body.length));
  // Vite's hashed assets under /assets/ never change for a given URL; HTML shells stay revalidated.
  res.setHeader("Cache-Control", filePath.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "public, max-age=0");
  res.status(200);
  if (req.method === "HEAD") res.end(); else res.end(body);
  return true;
}

function requestPathname(req: Request): { pathname: string; search: string } | null {
  const raw = req.url ?? "/";
  const query = raw.indexOf("?");
  const pathname = query >= 0 ? raw.slice(0, query) : raw;
  const search = query >= 0 ? raw.slice(query) : "";
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes("\0") || decoded.split("/").includes("..")) return null;
  return { pathname: decoded, search };
}

/** The signed-in hint cookie the early prefetch script reads (never auth: the server still enforces the session). */
export const SIGNED_IN_HINT_COOKIE = "sw_signed_in";

/**
 * PERF-phone-budget-2500-next: marks the browser as signed in (or clears the mark) on HTML responses so the
 * early route-data prefetch starts on a first visit with a session cookie, exactly as the app's localStorage
 * mark does on a later visit. The cookie holds only "1" and never authenticates anything.
 */
export function signedInHintCookie(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const parsed = requestPathname(req);
  if (!parsed) return next();
  const isHtml = parsed.pathname === "/" || !path.extname(parsed.pathname) || parsed.pathname.endsWith(".html");
  if (!isHtml) return next();
  const cookies = parseCookieHeader(req.headers.cookie ?? "");
  const options = { httpOnly: false, path: "/", sameSite: "lax" as const, secure: isSecureRequest(req) };
  if (cookies[COOKIE_NAME]) res.cookie(SIGNED_IN_HINT_COOKIE, "1", { ...options, maxAge: 365 * 24 * 60 * 60 * 1000 });
  else if (cookies[SIGNED_IN_HINT_COOKIE]) res.clearCookie(SIGNED_IN_HINT_COOKIE, options);
  next();
}

/** Cloudflare Pages clean URLs: `/explore` serves `explore.html`; `/` serves `index.html`. */
export function cleanUrlHtml(distPath: string) {
  const root = path.resolve(distPath);
  return (req: Request, _res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const parsed = requestPathname(req);
    if (!parsed) return next();
    const { pathname, search } = parsed;
    if (pathname === "/") { req.url = `/index.html${search}`; return next(); }
    if (path.extname(pathname)) return next();
    const candidate = path.resolve(root, `.${pathname}.html`);
    if (!candidate.startsWith(root + path.sep)) return next();
    try {
      if (statSync(candidate).isFile()) req.url = `${pathname}.html${search}`;
    } catch { /* no route file for this path */ }
    next();
  };
}

/** Serve compressible static files with br/gzip; falls through to express.static otherwise. */
export function compressedStatic(distPath: string) {
  const root = path.resolve(distPath);
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const parsed = requestPathname(req);
    if (!parsed) return next();
    const filePath = path.resolve(root, `.${parsed.pathname}`);
    if (!filePath.startsWith(root + path.sep)) return next();
    if (sendCompressed(req, res, filePath)) return;
    next();
  };
}
