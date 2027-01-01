#!/usr/bin/env node
/**
 * The server halves of the build-time flags, taken from the file the deploy reads.
 *
 * CI-flags-one-source (owner, 1 Jan 2027). The e2e build now carries the fourteen client flags the Pages deploy serves,
 * so the perf budget times the page users get. Setting only the client half created a state that exists nowhere:
 * production serves both halves on, the rollback serves both off, and CI had the client asking for a surface the
 * server still refused. e2e/impact-card.e2e.ts caught it - "the ordinary CI and rollback state" asserted the home
 * makes no impact-card request, and it did.
 *
 * The server values come from `wrangler.jsonc`'s `vars`, which is the file the deployed Worker reads, so there is one
 * source and the workflow cannot disagree with it. The SET of flags is derived from the client flags in
 * deploy-pages.yml - the same list scripts/e2eBuildFlags.test.ts already guards - rather than typed out here:
 *   - a client flag that ends in `_ENABLED` is its own server key (`WEB_PUSH_ENABLED`);
 *   - a client flag without that suffix takes the `_ENABLED` twin (`SHARE_IMPACT_CARD` -> `SHARE_IMPACT_CARD_ENABLED`);
 *   - a client flag with no twin in wrangler.jsonc (`ONE_TAP_PAY_SIGNIN`, `SHARE_WIN_CARD`) is client-only and is
 *     reported as such rather than invented.
 *
 * `--from-wrangler` prints KEY=VALUE lines for $GITHUB_ENV. `--check FILE` compares a KEY=VALUE env file - the one
 * `node scripts/e2e-server.mjs env --out FILE` writes, which is exactly what the server receives - against
 * wrangler.jsonc and fails loudly on any difference, because a run must record what it actually got.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A JSONC document without its comments, parsed. wrangler.jsonc allows `//` and block comments; JSON does not. */
export function parseJsonc(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      out += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      out += character;
      continue;
    }
    const two = text.slice(index, index + 2);
    if (two === "//") {
      const end = text.indexOf("\n", index);
      index = end < 0 ? text.length : end - 1;
      continue;
    }
    if (two === "/*") {
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 1;
      continue;
    }
    out += character;
  }
  // A trailing comma before a closing brace or bracket is allowed in JSONC and not in JSON.
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** The literal `VITE_` flags in deploy-pages.yml's "Build web app" step: the client half the deploy serves. */
export function clientFlags(deployPages) {
  const start = deployPages.search(/^ {2}deploy:\n/m);
  if (start < 0) throw new Error("deploy-pages.yml has no deploy job");
  const rest = deployPages.slice(start + 1);
  const next = rest.search(/^ {2}[a-zA-Z0-9_-]+:\n/m);
  const block = next < 0 ? rest : rest.slice(0, next);
  const steps = block.split(/^ {6}- /m).slice(1);
  const build = steps.filter(step => /^ {8}run: \|\n {10}pnpm build$/m.test(step) || /^ {8}run: pnpm build$/m.test(step));
  if (build.length !== 1) throw new Error(`expected one \`pnpm build\` step in the deploy job, found ${build.length}`);
  const flags = new Map();
  for (const line of build[0].split("\n")) {
    const match = line.match(/^ {10}(VITE_[A-Z0-9_]+): "([^"$]*)"$/);
    if (match) flags.set(match[1].slice("VITE_".length), match[2]);
  }
  return flags;
}

/**
 * The server key for a client flag, or null when the deploy has no server half for it. A flag that already names its
 * server switch keeps it; anything else looks for the `_ENABLED` twin.
 */
export function serverKeyFor(flag, vars) {
  if (Object.prototype.hasOwnProperty.call(vars, flag)) return flag;
  const twin = `${flag}_ENABLED`;
  if (Object.prototype.hasOwnProperty.call(vars, twin)) return twin;
  return null;
}

/** The pairs CI must set on the server, and the client flags that have no server half. */
export function releaseFlags({ deployPages, wrangler }) {
  const client = clientFlags(deployPages);
  const { vars } = parseJsonc(wrangler);
  const pairs = [];
  const clientOnly = [];
  for (const [flag, value] of client) {
    const key = serverKeyFor(flag, vars);
    if (key === null) clientOnly.push(flag);
    else pairs.push({ client: flag, clientValue: value, server: key, serverValue: String(vars[key]) });
  }
  return { pairs, clientOnly };
}

/** A hard failure with a line a reader can act on, never a stack trace and never a quiet pass. */
function fail(message) {
  process.stderr.write(`::error title=release flags::${message}\n`);
  process.exit(1);
}

function main() {
  const mode = process.argv[2];
  const deployPages = readFileSync(join(root, ".github/workflows/deploy-pages.yml"), "utf8");
  const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  const { pairs, clientOnly } = releaseFlags({ deployPages, wrangler });

  if (mode === "--from-wrangler") {
    // stdout is $GITHUB_ENV in the workflow, so it carries KEY=VALUE lines and nothing else: a `::notice::` on stdout
    // is read as a malformed env file and fails the step ("Invalid format '::notice::...'"). Notices go to stderr.
    for (const pair of pairs) process.stdout.write(`${pair.server}=${pair.serverValue}\n`);
    if (clientOnly.length) process.stderr.write(`::notice::client-only flags with no server half: ${clientOnly.join(", ")}\n`);
    return;
  }

  if (mode === "--check") {
    const file = process.argv[3];
    if (!file) fail("--check was given no file to compare; nothing was verified");
    // CI-flags-received (owner, 1 Jan 2027): a guard whose failure mode is "no file, so nothing to compare, so exit
    // zero" is the skipped-step bug wearing a different hat - the reader sees green and the check never ran. Missing,
    // empty and unreadable input are all hard failures with a line saying which.
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      fail(`could not read the e2e server env file ${file} (${error.code ?? error.message}); nothing was verified`);
    }
    const received = new Map();
    for (const line of text.split("\n")) {
      const at = line.indexOf("=");
      if (at > 0) received.set(line.slice(0, at), line.slice(at + 1));
    }
    if (received.size === 0) fail(`the e2e server env file ${file} is empty; nothing was verified`);
    const problems = [];
    for (const pair of pairs) {
      if (!received.has(pair.server)) problems.push(`${pair.server} is not in the server's environment (wrangler.jsonc says "${pair.serverValue}")`);
      else if (received.get(pair.server) !== pair.serverValue) problems.push(`${pair.server} is "${received.get(pair.server)}" in the server's environment but "${pair.serverValue}" in wrangler.jsonc`);
    }
    if (problems.length) {
      for (const problem of problems) process.stderr.write(`::error title=release flags::${problem}\n`);
      process.exit(1);
    }
    process.stdout.write(`the e2e server received all ${pairs.length} release flags at wrangler.jsonc's values${clientOnly.length ? ` (client-only: ${clientOnly.join(", ")})` : ""}\n`);
    return;
  }

  throw new Error("usage: releaseFlagEnv.mjs --from-wrangler | --check FILE");
}

if (process.argv[1] && process.argv[1].endsWith("releaseFlagEnv.mjs")) {
  // A throw anywhere below is a failure of the guard itself, and a guard that errors must not read as a pass.
  try {
    main();
  } catch (error) {
    fail(`the flag check itself failed: ${error.message}`);
  }
}
