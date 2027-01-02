import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..");

it("banded billing defaults off and reaches the server through the Worker", () => {
  expect(readFileSync(join(ROOT, ".env.example"), "utf8")).toMatch(/^BANDED_SALES_ENABLED=false$/m);
  expect(workerPassthroughKeys()).toContain("BANDED_SALES_ENABLED");
});

// BANDED-release (D-370 (6), D-383 (3)): production turns banded sales on through the reviewed
// release-time path, wrangler.jsonc `vars`, which deploy-api.yml ships only after exact-SHA green CI.
// Both readers accept only the exact string "true", so the manifest must carry exactly that.
it("production manifest turns banded sales on with the exact value both readers accept", () => {
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"BANDED_SALES_ENABLED"\s*:\s*"true"/);
});

it("BYOR release preserves the local defaults and production build inputs", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^BYOR_LINK_ENABLED=$/m);
  expect(example).toMatch(/^VITE_BYOR_LINK=$/m);
  const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
  const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
  expect(build).toMatch(/^\s+VITE_BYOR_LINK:\s+"true"$/m);
});

// SHARE-impact-card-release (D-106, D-426): production turns the referrer impact card on through the
// reviewed release-time paths (wrangler.jsonc `vars` for the API, the Pages build env for the web).
// Both readers accept only the exact string "true"; local examples stay false so a fresh clone is off.
it("impact card release turns both production switches on and keeps the local defaults off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^SHARE_IMPACT_CARD_ENABLED=false$/m);
  expect(example).toMatch(/^VITE_SHARE_IMPACT_CARD=false$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"SHARE_IMPACT_CARD_ENABLED"\s*:\s*"true"/);
  const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
  const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
  expect(build).toMatch(/^\s+VITE_SHARE_IMPACT_CARD:\s+"true"$/m);
  // The server key reaches the container; the web key is a build input only and never a Worker secret.
  expect(workerPassthroughKeys()).toContain("SHARE_IMPACT_CARD_ENABLED");
  expect(workerPassthroughKeys()).not.toContain("VITE_SHARE_IMPACT_CARD");
});

// COMPANY-claim-release (D-107, D-481): production turns Claim your company on through the reviewed
// release-time paths (wrangler.jsonc `vars` for the API, the Pages build env for the web). Both
// readers accept only the exact string "true"; local examples stay false so a fresh clone is off.
it("company claim release turns both production switches on and keeps the local defaults off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^COMPANY_CLAIM_ENABLED=false$/m);
  expect(example).toMatch(/^VITE_COMPANY_CLAIM=false$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"COMPANY_CLAIM_ENABLED"\s*:\s*"true"/);
  const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
  const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
  expect(build).toMatch(/^\s+VITE_COMPANY_CLAIM:\s+"true"$/m);
  // The server key reaches the container; the web key is a build input only and never a Worker secret.
  expect(workerPassthroughKeys()).toContain("COMPANY_CLAIM_ENABLED");
  expect(workerPassthroughKeys()).not.toContain("VITE_COMPANY_CLAIM");
});

// AGENT-release (D-444, D-534, D-544): production opens seeker agents and opt-in auto-send through the reviewed
// release-time path, wrangler.jsonc `vars`, with the exact "all" allow-all value (D-444 convention). .env.example
// keeps the switches and allow-list blank so a fresh clone is off; setting the switches back is the rollback.
it("agent release opens the agent portal and auto-send with the exact allow-all value", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^SKIPPIE_AGENT_ENABLED=$/m);
  expect(example).toMatch(/^SKIPPIE_AGENT_USER_IDS=$/m);
  expect(example).toMatch(/^SKIPPIE_AGENT_AUTOSEND_ENABLED=$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"SKIPPIE_AGENT_ENABLED"\s*:\s*"true"/);
  expect(vars).toMatch(/"SKIPPIE_AGENT_USER_IDS"\s*:\s*"all"/);
  expect(vars).toMatch(/"SKIPPIE_AGENT_AUTOSEND_ENABLED"\s*:\s*"true"/);
  for (const key of ["SKIPPIE_AGENT_ENABLED", "SKIPPIE_AGENT_USER_IDS", "SKIPPIE_AGENT_AUTOSEND_ENABLED"]) expect(workerPassthroughKeys()).toContain(key);
});

// SKIPPY-surface (D-540, D-481): production opens the seeker assistant to every signed-in account through
// the reviewed release-time path, wrangler.jsonc `vars` (the switch plus the exact "all" allow-all value,
// D-444 convention). .env.example stays blank so a fresh clone is off; setting the switch back is the rollback.
it("seeker Skippy release opens the assistant to every signed-in account and keeps local defaults off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^SKIPPIE_SEEKER_ENABLED=$/m);
  expect(example).toMatch(/^SKIPPIE_SEEKER_USER_IDS=$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"SKIPPIE_SEEKER_ENABLED"\s*:\s*"true"/);
  expect(vars).toMatch(/"SKIPPIE_SEEKER_USER_IDS"\s*:\s*"all"/);
  expect(vars).not.toMatch(/"SKIPPIE_PURCHASE_ENABLED"/);
  expect(workerPassthroughKeys()).toContain("SKIPPIE_SEEKER_ENABLED");
  expect(workerPassthroughKeys()).toContain("SKIPPIE_SEEKER_USER_IDS");
});

// ADMIN-skippy-release (D-619, D-136, D-143, D-201, D-481): production opens read-only admin Skippy and the
// low-risk approval cards through wrangler.jsonc `vars`. .env.example stays blank and SKIPPIE_PURCHASE_ENABLED
// stays off (D-540); setting the switch back to false or removing it is the rollback.
it("admin Skippy release opens read-only admin Skippy and keeps purchase and local defaults off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^SKIPPIE_ADMIN_ENABLED=$/m);
  expect(example).toMatch(/^SKIPPIE_PURCHASE_ENABLED=$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"SKIPPIE_ADMIN_ENABLED"\s*:\s*"true"/);
  expect(vars).not.toMatch(/"SKIPPIE_PURCHASE_ENABLED"/);
  expect(workerPassthroughKeys()).toContain("SKIPPIE_ADMIN_ENABLED");
});

// QA-admin-demo-access (D-542, owner Dec 17 2026): production ships REVIEWER_ALLOW_ADMIN=true for the fixed
// admin@reviewer.skipwait.me demo through wrangler.jsonc `vars`. The hash is derived only by the protected
// reset from the owner's REVIEWER_ADMIN_PASSWORD secret, so without that secret the demo refuses; the local
// example stays blank and the plaintext never reaches the Worker or the container.
it("admin demo release ships the switch in production and keeps the plaintext workflow-only", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^REVIEWER_ALLOW_ADMIN=$/m);
  expect(example).toMatch(/^REVIEWER_ADMIN_PASSWORD=$/m);
  expect(example).toMatch(/^REVIEWER_ADMIN_PASSWORD_HASH=$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"REVIEWER_ALLOW_ADMIN"\s*:\s*"true"/);
  expect(vars).not.toMatch(/"REVIEWER_ADMIN_PASSWORD/);
  const forwarded = workerPassthroughKeys();
  expect(forwarded).toContain("REVIEWER_ALLOW_ADMIN");
  expect(forwarded).toContain("REVIEWER_ADMIN_PASSWORD_HASH");
  expect(forwarded).not.toContain("REVIEWER_ADMIN_PASSWORD");
  const reset = readFileSync(join(ROOT, ".github/workflows/reviewer-qa-passwords.yml"), "utf8");
  expect(reset).toContain("REVIEWER_ADMIN_PASSWORD");
  const deploy = readFileSync(join(ROOT, ".github/workflows/deploy-api.yml"), "utf8");
  expect(deploy).toContain("REVIEWER_ADMIN_PASSWORD: ${{ inputs.reset_reviewer_passwords == true && secrets.REVIEWER_ADMIN_PASSWORD || '' }}");
});

// NO-SHOW-ban (D-1141): the suspended demo identity's derived hash is read by the reviewer door in the API container
// via process.env[ACCOUNTS[role].hashEnv], which the literal-key config scan cannot see. Without it forwarded, the
// reset uploads REVIEWER_SUSPENDED_PASSWORD_HASH to the Worker and the container never receives it, so the suspended
// sign-in answers 401 "Email or password is not right." instead of the notice (device run 52070018097, 27 Dec 2026).
it("forwards the suspended demo hash to the container and keeps its plaintext workflow-only", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^REVIEWER_SUSPENDED_PASSWORD_HASH=$/m);
  expect(example).toMatch(/^REVIEWER_SUSPENDED_PASSWORD=$/m);
  const forwarded = workerPassthroughKeys();
  expect(forwarded).toContain("REVIEWER_SUSPENDED_PASSWORD_HASH");
  expect(forwarded).not.toContain("REVIEWER_SUSPENDED_PASSWORD");
  const deploy = readFileSync(join(ROOT, ".github/workflows/deploy-api.yml"), "utf8");
  expect(deploy).toContain("REVIEWER_SUSPENDED_PASSWORD: ${{ inputs.reset_reviewer_passwords == true && secrets.REVIEWER_SUSPENDED_PASSWORD || '' }}");
  const build = readFileSync(join(ROOT, "scripts", "build-deploy-secrets.mjs"), "utf8");
  expect(build).toContain("REVIEWER_SUSPENDED_PASSWORD_HASH");
});

// D-099-bonus-release (D-099, D-374, D-538): production turns the sourced referral-programme fact on
// through the reviewed release-time paths (wrangler.jsonc `vars` for the API, the Pages build env for
// the web). Both readers accept only the exact string "true"; local examples stay blank so a fresh
// clone is off, and the off path stays covered by the `enabled` seam in referralBonusRoutes.test.ts.
it("bonus release turns both production switches on and keeps the local defaults off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^BONUS_PAGES_ENABLED=$/m);
  expect(example).toMatch(/^VITE_BONUS_PAGES=$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"BONUS_PAGES_ENABLED"\s*:\s*"true"/);
  const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
  const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
  expect(build).toMatch(/^\s+VITE_BONUS_PAGES:\s+"true"$/m);
  // The server key reaches the container; the web key is a build input only and never a Worker secret.
  expect(workerPassthroughKeys()).toContain("BONUS_PAGES_ENABLED");
  expect(workerPassthroughKeys()).not.toContain("VITE_BONUS_PAGES");
});

// D-374 (owner, Nov 21: "Drop the bonus lead"): switching the fact on adds no public bonus page.
// /bonuses and /bonuses/:slug stay unknown routes (Pages answers 404), no sitemap names a bonus
// page, and the only client route is the administrator's /admin/bonuses.
it("bonus release keeps /bonuses a 404 and out of every sitemap (D-374)", async () => {
  const { isKnownRoute } = await import("../functions/_middleware");
  expect(isKnownRoute("/bonuses")).toBe(false);
  expect(isKnownRoute("/bonuses/example-works")).toBe(false);
  expect(isKnownRoute("/admin/bonuses")).toBe(true);
  expect(isKnownRoute("/explore/example-works")).toBe(true);
  const app = readFileSync(join(ROOT, "client/src/App.tsx"), "utf8");
  const bonusRoutes = [...app.matchAll(/<Route\s+path="([^"]*bonus[^"]*)"/gi)].map(match => match[1]);
  expect(bonusRoutes).toEqual(["/admin/bonuses"]);
  for (const sitemap of ["server/sitemapRoutes.ts", "functions/sitemap.xml.ts"]) {
    expect(readFileSync(join(ROOT, sitemap), "utf8"), sitemap).not.toMatch(/bonus/i);
  }
});

it("demo test billing defaults off and reaches the server through the Worker", () => {
  expect(readFileSync(join(ROOT, ".env.example"), "utf8")).toMatch(/^DEMO_TEST_BILLING_ENABLED=false$/m);
  expect(workerPassthroughKeys()).toContain("DEMO_TEST_BILLING_ENABLED");
});

it("group flags default off; only server keys reach the container", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  const forwarded = workerPassthroughKeys();
  for (const key of ["GROUP_PLAN_ENABLED", "GROUP_DELEGATED_SEND_ENABLED", "VITE_GROUP_PLAN"]) {
    expect(example).toMatch(new RegExp(`^${key}=false$`, "m"));
    expect(forwarded.includes(key)).toBe(key !== "VITE_GROUP_PLAN");
  }
});

it("keeps the referrer passkey test override out of deployment configuration", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^VITEST_REFERRER_PASSKEY_SIGNIN_ENABLED=false$/m);
  expect(example).not.toMatch(/^REFERRER_PASSKEY_SIGNIN_ENABLED=/m);
  for (const key of ["VITEST_REFERRER_PASSKEY_SIGNIN_ENABLED", "REFERRER_PASSKEY_SIGNIN_ENABLED"]) {
    expect(workerPassthroughKeys()).not.toContain(key);
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain(key);
    }
  }
});

describe("One Tap config contract", () => {
  it("declares a blank public audience and forwards it to the API container", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const values = [...example.matchAll(/^VITE_GOOGLE_ONE_TAP_CLIENT_ID=(.*)$/gm)].map(match => match[1]);
    expect(values).toEqual([""]);
    expect(workerPassthroughKeys()).toContain("VITE_GOOGLE_ONE_TAP_CLIENT_ID");
  });

  it("builds the browser with only the public repository variable", () => {
    const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
    const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
    const values = [...build.matchAll(/^\s+VITE_GOOGLE_ONE_TAP_CLIENT_ID:\s*(.+)$/gm)].map(match => match[1].trim());
    expect(values).toEqual(["${{ vars.VITE_GOOGLE_ONE_TAP_CLIENT_ID }}"]);
  });

  it("gives the API container the public One Tap audience through wrangler vars (D-538 release)", () => {
    const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
    const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
    const values = [...vars.matchAll(/"VITE_GOOGLE_ONE_TAP_CLIENT_ID"\s*:\s*"([^"]*)"/g)].map(match => match[1]);
    expect(values).toHaveLength(1);
    expect(values[0]).toMatch(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
  });

  it("keeps server aliases and prompt activation out of environment config", () => {
    const example = exampleKeys();
    const forwarded = workerPassthroughKeys();
    const deployed = [".github/workflows/deploy-pages.yml", "wrangler.jsonc", "wrangler.toml"]
      .map(file => readFileSync(join(ROOT, file), "utf8"));
    for (const key of ["GOOGLE_ONE_TAP_CLIENT_ID", "DEVICE_AUTO_PROMPT_ENABLED", "VITE_DEVICE_AUTO_PROMPT_ENABLED"]) {
      expect(example.has(key)).toBe(false);
      expect(forwarded).not.toContain(key);
      for (const config of deployed) expect(config).not.toMatch(new RegExp(`\\b${key}\\b`));
    }
  });
});

// Ambient toolchain keys that are never application config.
const AMBIENT = /^(CI|GITHUB_|NPM_|PATH|HOME|PWD|SHELL|TERM|LANG|TZ|VITEST_|NODE_OPTIONS|DOTENV_)/;

function exampleKeys(): Set<string> {
  const keys = new Set<string>();
  for (const line of readFileSync(join(ROOT, ".env.example"), "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (match) keys.add(match[1]);
  }
  return keys;
}

function sourceFiles(dirs: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (entry === "node_modules") continue;
      const stats = lstatSync(full);
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|html|mjs|cjs|jsonc?)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
        out.push(full);
      }
    }
  };
  for (const dir of dirs) {
    try { walk(join(ROOT, dir)); } catch { /* optional dir */ }
  }
  return out;
}

function referencedKeys(): { vite: Set<string>; env: Set<string> } {
  const vite = new Set<string>();
  const env = new Set<string>();
  const files = [
    ...sourceFiles(["client/src", "server", "src", "shared", "functions"]),
    join(ROOT, "client", "index.html"),
    join(ROOT, "vite.config.ts"),
  ];
  for (const file of files) {
    let text: string;
    try { text = readFileSync(file, "utf8"); } catch { continue; }
    const rel = relative(ROOT, file);
    if (rel === ".env.example") continue;
    for (const match of text.matchAll(/\bVITE_[A-Z][A-Z0-9_]*\b/g)) vite.add(match[0]);
    for (const match of text.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (!AMBIENT.test(match[1])) env.add(match[1]);
    }
    for (const match of text.matchAll(/process\.env\["([^"]+)"\]/g)) {
      if (!AMBIENT.test(match[1])) env.add(match[1]);
    }
  }
  return { vite, env };
}

function workerPassthroughKeys(): string[] {
  const text = readFileSync(join(ROOT, "src", "worker.ts"), "utf8");
  const block = text.match(/CONTAINER_ENV_KEYS\s*=\s*\[(.*?)\]/s)?.[1] ?? "";
  return [...block.matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map(m => m[1]);
}

// A key can be consumed by a test gate, a CI build, a deploy manifest, or a build-time
// `%VITE_*%` substitution rather than by runtime code, so the consumer side is the whole
// tree minus prose, vendored output, and the example files that declare the contract.
// This file itself is excluded so it cannot certify its own keys as consumed.
function consumerFiles(): string[] {
  // Vendored toolchains are never config consumers, and walking them dominates
  // the runtime: a stray Python venv/ in the tree is 1,309 files that this
  // check used to read as utf8 on every run.
  const skippedDirs = new Set([
    "node_modules", ".git", "dist", "build", "coverage", ".wrangler", ".vercel",
    "venv", ".venv", ".claude", ".workbuddy-ai", ".pnpm-store", ".cache",
  ]);
  // Binary fixtures cannot carry a config key, and decoding them as utf8 only
  // to regex them is pure cost: artifacts/ holds PNGs and backups/ a .gz.
  const binaryFile = /\.(png|jpe?g|gif|ico|webp|avif|gz|zip|woff2?|ttf|otf|eot|mp4|webm|pdf)$/i;
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (skippedDirs.has(entry)) continue;
      const full = join(dir, entry);
      // lstat, not stat: following a symlink here can pull an unrelated tree
      // (or a cycle) into the walk, and a linked path is not this repo's source.
      const stats = lstatSync(full);
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) walk(full);
      else if (!/\.(md|txt|snap|log)$/i.test(entry) && !binaryFile.test(entry) && !entry.startsWith(".env") && full !== __filename) out.push(full);
    }
  };
  walk(ROOT);
  return out;
}

// The consumer set is every non-prose file in the tree, so the check has to stay
// O(total bytes) rather than O(keys x total bytes): scanning each file once for
// the ~40 keys in .env.example re-reads pnpm-lock.yaml and drizzle/meta/*.json
// dozens of times and took 11.5s, close enough to the timeout to flake under
// parallel load. Harvest the identifier-shaped tokens in one pass instead and
// test membership. Equivalent for keys matching /^[A-Z0-9_]+$/, which the loop
// below already requires.
const KEY_SHAPED_TOKEN = /\b[A-Z][A-Z0-9_]*\b/g;

function consumedKeys(): Set<string> {
  const consumed = new Set<string>();
  const texts = consumerFiles().map(file => {
    try { return readFileSync(file, "utf8"); } catch { return ""; }
  });
  const present = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(KEY_SHAPED_TOKEN)) present.add(match[0]);
  }
  for (const key of exampleKeys()) {
    if (!/^[A-Z0-9_]+$/.test(key)) continue;
    if (present.has(key)) consumed.add(key);
  }
  return consumed;
}

describe("config contract", () => {
  it("declares every referenced key in .env.example", () => {
    const example = exampleKeys();
    const { vite, env } = referencedKeys();
    const missing = [...vite, ...env].filter(key => !example.has(key));
    expect(missing, `undeclared config keys (add to .env.example): ${missing.join(", ")}`).toEqual([]);
  });

  it("declares nothing in .env.example that no file consumes", () => {
    const consumed = consumedKeys();
    const dead = [...exampleKeys()].filter(key => !consumed.has(key));
    expect(dead, `.env.example advertises keys nothing reads (wire it through its boundary, or delete it): ${dead.join(", ")}`).toEqual([]);
  });

  it("forwards every container env key declared for the Worker", () => {
    const example = exampleKeys();
    const missing = workerPassthroughKeys().filter(key => !example.has(key));
    expect(missing, `worker passthrough keys missing from .env.example: ${missing.join(", ")}`).toEqual([]);
  });

  it("keeps every plaintext reviewer password workflow-only, never in the container", () => {
    const example = exampleKeys();
    const forwarded = new Set(workerPassthroughKeys());
    for (const key of ["REVIEWER_SEEKER_PASSWORD", "REVIEWER_REFERRER_PASSWORD", "REVIEWER_EMPLOYER_PASSWORD", "REVIEWER_ADMIN_PASSWORD"]) {
      expect(example.has(key), `missing workflow-only declaration: ${key}`).toBe(true);
      expect(forwarded.has(key), `plaintext must not reach the container: ${key}`).toBe(false);
    }
  });

  it("forwards runtime server secrets that must reach the container", () => {
    // Regression: PROMO_GRANTS_ENABLED and TRUST_CLOUDFLARE_CONNECTING_IP were
    // read server-side but silently dropped at the Worker→container boundary.
    const forwarded = new Set(workerPassthroughKeys());
    for (const key of ["PROMO_GRANTS_ENABLED", "TRUST_CLOUDFLARE_CONNECTING_IP"]) {
      expect(forwarded.has(key), `container passthrough missing ${key}`).toBe(true);
    }
  });

  // Regression (FND-5): a key the server reads but the Worker never forwards
  // silently keeps its default in production, because a Cloudflare Container
  // inherits no Worker binding on its own. "Read implies forwarded" is the
  // contract; the allowlist below is only for keys the platform sets itself,
  // and each entry carries the reason it cannot come from the Worker.
  it("forwards every key the server reads, or allowlists it with a reason", () => {
    const platformOwned = new Map([
      ["PORT", "the container runtime sets it (Dockerfile), never app config"],
      ["NODE_ENV", "the container runtime sets it for the production image"],
    ]);
    const { env } = referencedKeys();
    const forwarded = new Set(workerPassthroughKeys());
    const missing = [...env]
      .filter(key => !forwarded.has(key) && !platformOwned.has(key))
      .sort();
    expect(
      missing,
      `keys read on the server but never forwarded to the container: ${missing.join(", ")} — add each to CONTAINER_ENV_KEYS in src/worker.ts, or allowlist it here with the reason the platform sets it`
    ).toEqual([]);
    // An allowlist entry nothing reads any more would silently excuse the next
    // key that reuses the name, so it is a defect too.
    const stale = [...platformOwned.keys()].filter(key => !env.has(key)).sort();
    expect(stale, `allowlisted keys nothing reads any more (drop them): ${stale.join(", ")}`).toEqual([]);
  });
});

// QA-sandbox-email-transport (D-516/D-482): the protected namespace is server routing configuration wired
// through the release secrets path to the container; the Testmail API key is Actions-only.
describe("sandbox email transport config contract (D-516)", () => {
  it("declares both Testmail names blank in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^TESTMAIL_NAMESPACE=$/m);
    expect(example).toMatch(/^TESTMAIL_API_KEY=$/m);
  });

  it("forwards only TESTMAIL_NAMESPACE to the API container", () => {
    const forwarded = workerPassthroughKeys();
    expect(forwarded).toContain("TESTMAIL_NAMESPACE");
    expect(forwarded).not.toContain("TESTMAIL_API_KEY");
  });

  it("passes the namespace through the deploy workflow and never names the API key there", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/deploy-api.yml"), "utf8");
    expect(workflow).toContain("TESTMAIL_NAMESPACE: ${{ secrets.TESTMAIL_NAMESPACE }}");
    expect(workflow).not.toMatch(/\bTESTMAIL_API_KEY\b/);
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain("TESTMAIL_API_KEY");
    }
  });
});

// PUSH-backend (D-427/D-435): the three push keys are blank server contracts forwarded to the container;
// every one stays out of client builds and Wrangler vars until the release provisions them.
describe("browser push config contract", () => {
  const keys = ["PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY", "PUSH_ENDPOINT_ENCRYPTION_KEY"];
  it("declares each push key blank in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const key of keys) expect(example).toMatch(new RegExp(`^${key}=$`, "m"));
  });
  it("forwards each push key to the API container only", () => {
    const forwarded = workerPassthroughKeys();
    for (const key of keys) {
      expect(forwarded).toContain(key);
      expect(key.startsWith("VITE_")).toBe(false);
      for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
        expect(readFileSync(join(ROOT, file), "utf8")).not.toContain(key);
      }
    }
  });
});

// ALERTS-channels (D-571): the WhatsApp Business Cloud API provider keys are blank server contracts
// forwarded to the container; every one stays out of client builds and Wrangler vars until the
// owner-gated release provisions them.
describe("alert channels WhatsApp config contract", () => {
  const keys = [
    "WHATSAPP_CLOUD_API_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
    "WHATSAPP_ALERT_TEMPLATE_NAME", "WHATSAPP_VERIFY_TEMPLATE_NAME", "WHATSAPP_MONTHLY_MESSAGE_CAP",
  ];
  it("declares each WhatsApp key blank in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const key of keys) expect(example).toMatch(new RegExp(`^${key}=$`, "m"));
  });
  it("forwards each WhatsApp key to the API container only", () => {
    const forwarded = workerPassthroughKeys();
    for (const key of keys) {
      expect(forwarded).toContain(key);
      expect(key.startsWith("VITE_")).toBe(false);
      for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
        expect(readFileSync(join(ROOT, file), "utf8")).not.toContain(key);
      }
    }
  });
});

// REASONS-coach-provider-route (packet §4.3): coach-only private keys stay blank by default and
// reach the API container; no coach provider config is a VITE_* key or a free-funding boolean.
describe("reasons coach provider config contract", () => {
  const keys = [
    "REASONS_COACH_PROVIDER_URL", "REASONS_COACH_PROVIDER_API_KEY", "REASONS_COACH_MODEL",
    "REASONS_COACH_FUNDING_POOL_ID", "REASONS_COACH_HMAC_KEY",
  ];
  it("declares each coach-only key blank in .env.example and no free-funding boolean", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const key of keys) expect(example).toMatch(new RegExp(`^${key}=$`, "m"));
    // RELEASE-nine-switches (owner, 23 Dec 2026): the coach is a declared switch now, so the flag is
    // in .env.example like the other eight. The funding booleans stay forbidden, below.
    expect(example).toMatch(/^REASONS_COACH_ENABLED=$/m);
    expect(example).not.toMatch(/^(VITE_)?REASONS_COACH_[A-Z_]*FREE[A-Z_]*=/m);
  });
  it("forwards every coach key to the API container only", () => {
    const forwarded = workerPassthroughKeys();
    for (const key of keys) {
      expect(forwarded).toContain(key);
      expect(key.startsWith("VITE_")).toBe(false);
      for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
        expect(readFileSync(join(ROOT, file), "utf8")).not.toContain(key);
      }
    }
  });
});

// ATS-EMPLOYER-store (D-179/D-553): the credential vault key stays blank locally, reaches the
// API container only, and is never a client build input or Wrangler var.
describe("employer ATS credential vault config contract", () => {
  it("declares the vault key blank in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^ATS_CREDENTIALS_KEY=$/m);
  });
  it("forwards the vault key to the API container only", () => {
    const key = "ATS_CREDENTIALS_KEY";
    expect(workerPassthroughKeys()).toContain(key);
    expect(key.startsWith("VITE_")).toBe(false);
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain(key);
    }
  });
});

// FIRSTVISIT-email-steps-release (D-619, packet docs/plans/FINAL-dark-releases.md §1): the release flips the one
// email-steps switch on in the production manifest while the local example stays false; it is forwarded to the API
// container so setting the production value back to false is the one-line rollback.
describe("first-visit email steps switch is released in production and reaches the container", () => {
  it("keeps the local example false, declares the production switch true and forwards it to the container", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^FIRSTVISIT_EMAIL_STEPS_ENABLED=false$/m);
    const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
    const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
    expect(vars).toMatch(/"FIRSTVISIT_EMAIL_STEPS_ENABLED"\s*:\s*"true"/);
    expect(workerPassthroughKeys()).toContain("FIRSTVISIT_EMAIL_STEPS_ENABLED");
  });
});

// FIRSTVISIT-preference-routing-release (D-619, D-481, D-220): production turns preference-first routing on
// through the reviewed release-time path, wrangler.jsonc `vars`; the local example stays false so a fresh
// clone is off and setting the switch back to false is the rollback. The key reaches the API container.
describe("preference routing release turns the switch on in production and keeps the local default off", () => {
  it("declares the switch false locally, true in production, and forwards it to the container", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^REFERRER_PREFERENCE_ROUTING_ENABLED=false$/m);
    const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
    const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
    expect(vars).toMatch(/"REFERRER_PREFERENCE_ROUTING_ENABLED"\s*:\s*"true"/);
    expect(workerPassthroughKeys()).toContain("REFERRER_PREFERENCE_ROUTING_ENABLED");
  });
});

// REVERIFY-enforce-release (D-494, D-724): production turns the 30-day work-email stale-routing stop on through
// wrangler.jsonc vars; the local example stays false so a fresh clone keeps the dry run and setting it false is the rollback.
it("REVERIFY-enforce-release turns the stale-routing stop on in production and keeps the local default off", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^REVERIFY_ENFORCE=false$/m);
  const manifest = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8");
  const vars = manifest.match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
  expect(vars).toMatch(/"REVERIFY_ENFORCE"\s*:\s*"true"/);
  expect(workerPassthroughKeys()).toContain("REVERIFY_ENFORCE");
});

// ANALYTICS-mixpanel-consent (D-715): the Mixpanel project token is a public client build input,
// declared blank in .env.example so a fresh clone and an unset build load no third-party script;
// the Mixpanel secret stays out of the repo and the key is never a server or Worker value.
describe("mixpanel consent-gated journey sink config contract (D-715)", () => {
  it("declares VITE_MIXPANEL_TOKEN blank in .env.example and no Mixpanel secret", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^VITE_MIXPANEL_TOKEN=$/m);
    expect(example).not.toMatch(/^MIXPANEL_(SECRET|SERVICE_ACCOUNT|API_KEY)=/m);
    expect(readFileSync(join(ROOT, "client/src/lib/mixpanelConfig.ts"), "utf8")).toContain("VITE_MIXPANEL_TOKEN");
  });

  it("keeps the client token out of the Worker and the API container", () => {
    expect(workerPassthroughKeys()).not.toContain("VITE_MIXPANEL_TOKEN");
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain("VITE_MIXPANEL_TOKEN");
    }
  });

  // ANALYTICS-mixpanel-release (D-823, D-481): the Pages build env reads the public project token from
  // the owner's repository variable; an unset variable expands empty and the sink never loads. No token
  // literal, secret or Worker pass-through is added, and .env.example stays blank.
  it("ANALYTICS-mixpanel-release: the Pages build env reads the public token from a repository variable", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^VITE_MIXPANEL_TOKEN=$/m);
    expect(example).not.toMatch(/^MIXPANEL_(SECRET|SERVICE_ACCOUNT|API_KEY)=/m);
    const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
    const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
    const tokenLines = build.split("\n").filter(line => /VITE_MIXPANEL_TOKEN\s*:/.test(line));
    expect(tokenLines).toHaveLength(1);
    expect(tokenLines[0]).toMatch(/^\s+VITE_MIXPANEL_TOKEN:\s*\$\{\{\s*vars\.VITE_MIXPANEL_TOKEN\s*\}\}\s*$/);
    expect(workerPassthroughKeys()).not.toContain("VITE_MIXPANEL_TOKEN");
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain("VITE_MIXPANEL_TOKEN");
    }
  });
});

// AUTH-one-tap-pay-release (D-095 item 1, D-481, D-766): production turns the one-tap pay sign-in return on
// through the Pages build env. The local example stays empty so a fresh clone is off; removing the line or
// setting "false" is the rollback. The flag is a client build input only and never a Worker secret.
it("one-tap pay sign-in release turns the Pages build flag on and keeps the local default empty", () => {
  const example = readFileSync(join(ROOT, ".env.example"), "utf8");
  expect(example).toMatch(/^VITE_ONE_TAP_PAY_SIGNIN=$/m);
  const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
  const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
  expect(build).toMatch(/^\s+VITE_ONE_TAP_PAY_SIGNIN:\s+"true"$/m);
  expect(workerPassthroughKeys()).not.toContain("VITE_ONE_TAP_PAY_SIGNIN");
});

// ANALYTICS-clarity-release (D-490 A5/D-481/D-881): the public Clarity project id comes from the
// owner's repository secret; an unset secret expands empty and Clarity never loads. The release
// comment beside the line records the rollback (remove the secret or the line), .env.example stays
// blank, and no Clarity secret or Worker/container value is added.
describe("clarity replay release config contract (D-490 A5, D-481, D-881)", () => {
  it("declares VITE_CLARITY_PROJECT_ID blank in .env.example and no Clarity secret", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^VITE_CLARITY_PROJECT_ID=$/m);
    expect(example).not.toMatch(/^CLARITY_(SECRET|SERVICE_ACCOUNT|API_KEY)=/m);
    expect(readFileSync(join(ROOT, "client/src/lib/clarityConfig.ts"), "utf8")).toContain("VITE_CLARITY_PROJECT_ID");
  });

  it("keeps the client project id out of the Worker and the API container", () => {
    expect(workerPassthroughKeys()).not.toContain("VITE_CLARITY_PROJECT_ID");
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      expect(readFileSync(join(ROOT, file), "utf8")).not.toContain("VITE_CLARITY_PROJECT_ID");
    }
  });

  it("the Pages build env reads the public project id from the repository secret with its rollback comment", () => {
    const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
    const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
    const lines = build.split("\n");
    const idLines = lines.filter(line => /VITE_CLARITY_PROJECT_ID\s*:/.test(line));
    expect(idLines).toHaveLength(1);
    expect(idLines[0]).toMatch(/^\s+VITE_CLARITY_PROJECT_ID:\s*\$\{\{\s*secrets\.VITE_CLARITY_PROJECT_ID\s*\}\}\s*$/);
    const index = lines.findIndex(line => /VITE_CLARITY_PROJECT_ID\s*:/.test(line));
    const comment = lines.slice(Math.max(0, index - 3), index).join("\n");
    expect(comment).toMatch(/ANALYTICS-clarity-release/);
    expect(comment).toMatch(/D-490 A5\/D-481\/D-881/);
    expect(comment).toMatch(/Rollback: remove the secret or the line/);
  });
});

// ANALYTICS-umami-consent (D-4702/D-481): the optional Umami loader is off until the owner provisions
// Umami and sets both repository variables; the Pages build env reads them from repository variables,
// an unset variable expands empty and the loader returns early (after the consent gate too). .env.example
// stays blank and no Umami secret or Worker/container value is added.
describe("umami analytics consent build config contract (D-4702, D-481)", () => {
  it("keeps both Umami keys blank in .env.example and no Umami secret", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^VITE_ANALYTICS_ENDPOINT=$/m);
    expect(example).toMatch(/^VITE_ANALYTICS_WEBSITE_ID=$/m);
    expect(example).not.toMatch(/^UMAMI_(SECRET|API_KEY|PASSWORD)=/m);
  });

  it("keeps both build inputs out of the Worker and the API container", () => {
    const keys = workerPassthroughKeys();
    expect(keys).not.toContain("VITE_ANALYTICS_ENDPOINT");
    expect(keys).not.toContain("VITE_ANALYTICS_WEBSITE_ID");
    for (const file of ["wrangler.jsonc", "wrangler.toml"]) {
      const manifest = readFileSync(join(ROOT, file), "utf8");
      expect(manifest).not.toContain("VITE_ANALYTICS_ENDPOINT");
      expect(manifest).not.toContain("VITE_ANALYTICS_WEBSITE_ID");
    }
  });

  it("the Pages build env reads both values from repository variables with the release comment", () => {
    const pages = readFileSync(join(ROOT, ".github/workflows/deploy-pages.yml"), "utf8");
    const build = pages.match(/- name: Build web app\n([\s\S]*?)(?=\n      - name:|\n      # REL-rollback-skew)/)?.[1] ?? "";
    const lines = build.split("\n");
    const expected: Array<[string, RegExp]> = [
      ["VITE_ANALYTICS_ENDPOINT", /^\s+VITE_ANALYTICS_ENDPOINT:\s*\$\{\{\s*vars\.VITE_ANALYTICS_ENDPOINT\s*\}\}\s*$/],
      ["VITE_ANALYTICS_WEBSITE_ID", /^\s+VITE_ANALYTICS_WEBSITE_ID:\s*\$\{\{\s*vars\.VITE_ANALYTICS_WEBSITE_ID\s*\}\}\s*$/],
    ];
    for (const [key, pattern] of expected) {
      const matching = lines.filter(line => new RegExp(`${key}\\s*:`).test(line));
      expect(matching).toHaveLength(1);
      expect(matching[0]).toMatch(pattern);
    }
    const index = lines.findIndex(line => /^\s+VITE_ANALYTICS_ENDPOINT\s*:/.test(line));
    const comment = lines.slice(Math.max(0, index - 4), index).join("\n");
    expect(comment).toMatch(/ANALYTICS-umami-consent/);
    expect(comment).toMatch(/D-4702/);
    expect(comment).toMatch(/Rollback: clear the repository variables or remove the lines/);
  });
});

// JOBS-company-registries-wire (D-609, JOBS-engine §3.18): the owner's free UK Companies House API key is a
// server-only Worker secret. It is declared blank in .env.example and forwarded to the container like
// USAJOBS_API_KEY; without it Companies House stays no_key and the other registries still answer.
describe("company registry config contract (JOBS-company-registries-wire, D-609)", () => {
  it("declares COMPANIES_HOUSE_API_KEY blank in .env.example and never as a VITE_ key", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^COMPANIES_HOUSE_API_KEY=$/m);
    expect(example).not.toMatch(/^VITE_COMPANIES_HOUSE_API_KEY=/m);
  });

  it("forwards COMPANIES_HOUSE_API_KEY to the container", () => {
    expect(workerPassthroughKeys()).toContain("COMPANIES_HOUSE_API_KEY");
  });
});

// NO-SHOW-ban (D-1141): the ladder ran dark until it had been proven against production, and it is on
// there now by the reviewed release change below (owner, 24 Dec 2026). This contract holds that
// decision: the local default stays off, production carries the switch explicitly, and no build-time
// mirror exists that could disagree with the server. Reversing it means setting the wrangler value to
// "false" and updating this test, so the switch cannot drift on or off by accident.
describe("no-show ban release contract (NO-SHOW-ban, D-1141)", () => {
  it("defaults the switch off in .env.example and has no build-time mirror", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    expect(example).toMatch(/^NO_SHOW_BAN_ENABLED=false$/m);
    // The warning asks the server (/api/no-show/state); a build-time mirror could disagree with the
    // rule, so there must not be one.
    expect(example).not.toMatch(new RegExp(`^${["VITE", "NO", "SHOW", "BAN"].join("_")}=`, "m"));
  });

  it("turns it on in production by this reviewed change, and by no build path", () => {
    const vars = readFileSync(join(ROOT, "wrangler.jsonc"), "utf8").match(/"vars"\s*:\s*\{(.*?)\}/s)?.[1] ?? "";
    // NO-SHOW-ban-release (owner, 24 Dec 2026): production sets the switch explicitly. Reversing the release means
    // setting this to "false" and updating this test in the same change, so it cannot drift either way unnoticed.
    expect(vars).toMatch(/"NO_SHOW_BAN_ENABLED"\s*:\s*"true"/);
    const pages = readFileSync(join(ROOT, ".github", "workflows", "deploy-pages.yml"), "utf8");
    expect(pages).not.toMatch(new RegExp(`${["VITE", "NO", "SHOW", "BAN"].join("_")}\\s*:`));
  });

  it("forwards the server key to the container and never a build key", () => {
    const keys = workerPassthroughKeys();
    expect(keys).toContain("NO_SHOW_BAN_ENABLED");
    expect(keys).not.toContain(["VITE", "NO", "SHOW", "BAN"].join("_"));
  });

  it("carries the warning on the session query from the same read as the rule", () => {
    const routers = readFileSync(join(ROOT, "server", "routers.ts"), "utf8");
    expect(routers).toMatch(/noShowBan: noShowBanEnabled\(\)/);
    expect(routers).not.toMatch(/process\.env\.NO_SHOW_BAN_ENABLED/);
  });

  it("answers the warning from the server, so the copy and the rule cannot disagree", () => {
    const routes = readFileSync(join(ROOT, "server", "noShowRoutes.ts"), "utf8");
    const stateRoute = routes.indexOf('app.get("/api/no-show/state"');
    const gate = routes.indexOf("if (!noShowBanEnabled()) return;");
    // The state route is registered before the gate, so it always answers; everything else is after.
    expect(stateRoute).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(stateRoute).toBeLessThan(gate);
    expect(routes).toMatch(/res\.json\(\{ enabled: noShowBanEnabled\(\) \}\)/);
  });

  it("reads the switch in one module, and only that module reads the variable", () => {
    const gate = readFileSync(join(ROOT, "server", "noShowGate.ts"), "utf8");
    expect(gate).toMatch(/process\.env\.NO_SHOW_BAN_ENABLED === "true"/);
    for (const file of ["server/noShowRoutes.ts", "server/noShowLapseJob.ts", "server/_core/index.ts"]) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect(text, file).not.toMatch(/process\.env\.NO_SHOW_BAN_ENABLED/);
      expect(text, file).toMatch(/noShowBanEnabled/);
    }
  });
});

// BEDROCK-ai-provider-release (D-481): the Bedrock provider reads its configuration through the `env` parameter
// defaulting to process.env (server/_core/bedrock.ts:44-50), so the literal process.env scan above never sees
// these keys. Pin the six keys it reads to both contracts: declared blank in .env.example, and forwarded to the
// API container by src/worker.ts CONTAINER_ENV_KEYS. Leaving them blank keeps the current fallback.
describe("Bedrock provider config contract (D-481)", () => {
  const bedrockSource = readFileSync(join(ROOT, "server", "_core", "bedrock.ts"), "utf8");
  const bedrockKeys = [...new Set([...bedrockSource.matchAll(/\benv\.(AWS_[A-Z0-9_]+|BEDROCK_[A-Z0-9_]+)/g)].map(match => match[1]))].sort();
  const expectedKeys = [
    "AWS_ACCESS_KEY_ID",
    "AWS_REGION",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "BEDROCK_MODEL_ID",
    "BEDROCK_REGION",
  ];

  it("reads exactly the six Bedrock configuration keys from server/_core/bedrock.ts", () => {
    expect(bedrockKeys).toEqual(expectedKeys);
  });

  it("declares every Bedrock key blank in .env.example", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    for (const key of expectedKeys) {
      expect(example, `missing blank declaration in .env.example: ${key}`).toMatch(new RegExp(`^${key}=$`, "m"));
    }
  });

  it("forwards every Bedrock key to the API container", () => {
    const forwarded = new Set(workerPassthroughKeys());
    for (const key of expectedKeys) {
      expect(forwarded.has(key), `container passthrough missing ${key}`).toBe(true);
    }
  });
});
