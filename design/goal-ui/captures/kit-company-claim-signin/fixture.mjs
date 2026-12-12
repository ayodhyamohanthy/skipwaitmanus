import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const evidenceRoot = path.dirname(fileURLToPath(import.meta.url));
export const sourceFiles = [
  "client/src/pages/CompanyClaim.tsx",
  "client/src/components/SeekerSignIn.tsx",
  "client/src/components/seeker-sign-in/PasswordForm.tsx",
  "client/src/components/seeker-sign-in/CheckEmailStep.tsx",
  "client/src/index.css",
];
export const states = ["methods", "password", "create", "check-email", "invalid-credentials", "busy"];
export const viewports = [
  { width: 1280, height: 900, isMobile: false, hasTouch: false },
  { width: 390, height: 844, isMobile: true, hasTouch: true },
  { width: 320, height: 740, isMobile: true, hasTouch: true },
];
export const fixtures = "Signed out; all API calls synthetic; external HTTP blocked; no provider navigation";
export const viewportPolicy = "Actual 1280x900, 390x844 and 320x740 viewports; full-page images do not resize the viewport";
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
export const repoRequire = repo => createRequire(path.join(repo, "package.json"));
export const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export function options(allowed) {
  const result = { repo: path.resolve(evidenceRoot, "../../../.."), out: evidenceRoot, phase: "candidate" };
  const seen = new Set();
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.slice(2);
    const value = args[index + 1];
    if (!args[index]?.startsWith("--") || !allowed.includes(key) || seen.has(key) || !value || value.startsWith("--")) {
      throw new Error(`Expected unique value options: ${allowed.map(name => `--${name}`).join(", ")}`);
    }
    seen.add(key);
    result[key] = value;
  }
  result.repo = path.resolve(result.repo);
  result.out = path.resolve(result.out);
  if (!["before", "candidate"].includes(result.phase)) throw new Error("Phase must be before or candidate");
  return result;
}

export function localBase(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Base must be an uncredentialed http://127.0.0.1:<port> origin");
  }
  return url.origin;
}

export async function sourceIdentity(repo) {
  const sourceHashes = {};
  for (const file of sourceFiles) sourceHashes[file] = sha256(await readFile(path.join(repo, file)));
  return { sourceSha: git(repo, ["rev-parse", "HEAD"]), sourceHashes };
}

// Never inspect, forward or log a submitted body. These are presentation fixtures only.
export function apiReply(method, url) {
  if (method === "GET" && url.pathname.startsWith("/api/trpc/")) {
    const replies = url.pathname.slice("/api/trpc/".length).split(",").map(() => ({ result: { data: { json: null } } }));
    return { status: 200, body: url.searchParams.has("batch") ? replies : replies[0] };
  }
  if (method === "GET" && url.pathname === "/api/dev-auth/session") return { status: 200, body: { signedIn: false } };
  if (method === "GET" && url.pathname === "/api/auth/passkey/availability") return { status: 200, body: { enabled: false } };
  if (method === "POST" && url.pathname === "/api/auth/password/sign-up") return { status: 200, body: { ok: true, step: "check_email" } };
  if (method === "POST" && url.pathname === "/api/auth/password/sign-in") return {
    status: 401,
    body: { ok: false, code: "invalid_credentials", message: "That email and password don't match. Try again, or reset your password." },
  };
  return null;
}
