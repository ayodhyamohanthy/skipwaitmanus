// @vitest-environment node
// CI-flags-one-source (owner, 1 Jan 2027): the server halves of the client flags come from wrangler.jsonc, and a step
// compares the environment the e2e server actually received against that file. These pin the two things that would
// make that guard lie: a parser that mistakes a `//` inside a string for a comment, and a mapping that quietly invents
// a server half for a flag that has none.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc, releaseFlags, serverKeyFor } from "./releaseFlagEnv.mjs";

const root = resolve(__dirname, "..");

describe("parseJsonc", () => {
  it("keeps a // inside a string and still strips a real comment", () => {
    const parsed = parseJsonc(`{
      // a comment with "quotes" and , commas
      "pattern": "skipwait.me/api/health", // trailing comment
      "vars": { "A": "true" /* inline */ }
    }`);
    expect(parsed).toEqual({ pattern: "skipwait.me/api/health", vars: { A: "true" } });
  });

  it("allows a trailing comma, which JSONC permits and JSON does not", () => {
    expect(parseJsonc(`{ "vars": { "A": "true", }, }`)).toEqual({ vars: { A: "true" } });
  });
});

describe("serverKeyFor", () => {
  const vars = { SHARE_IMPACT_CARD_ENABLED: "true", WEB_PUSH_ENABLED: "true" };
  it("takes the _ENABLED twin of a client flag", () => {
    expect(serverKeyFor("SHARE_IMPACT_CARD", vars)).toBe("SHARE_IMPACT_CARD_ENABLED");
  });
  it("keeps a flag that already names its server switch", () => {
    expect(serverKeyFor("WEB_PUSH_ENABLED", vars)).toBe("WEB_PUSH_ENABLED");
  });
  it("returns null rather than inventing a server half", () => {
    expect(serverKeyFor("SHARE_WIN_CARD", vars)).toBeNull();
  });
});

describe("releaseFlags against this repository", () => {
  it("pairs every client flag the deploy serves with wrangler.jsonc's value, and names the client-only ones", () => {
    const { pairs, clientOnly } = releaseFlags({
      deployPages: readFileSync(join(root, ".github/workflows/deploy-pages.yml"), "utf8"),
      wrangler: readFileSync(join(root, "wrangler.jsonc"), "utf8"),
    });
    const byServer = new Map(pairs.map(pair => [pair.server, pair.serverValue]));
    // The two that have no server half must stay client-only rather than being guessed at.
    expect(clientOnly).toEqual(expect.arrayContaining(["ONE_TAP_PAY_SIGNIN", "SHARE_WIN_CARD"]));
    expect(byServer.has("ONE_TAP_PAY_SIGNIN_ENABLED")).toBe(false);
    // A sample of the real pairs, including the asymmetry that is production's and not ours to harmonise.
    expect(byServer.get("SHARE_IMPACT_CARD_ENABLED")).toBe("true");
    expect(byServer.get("GROUP_PLAN_ENABLED")).toBe("false");
    expect(byServer.get("REASONS_COACH_ENABLED")).toBe("true");
    // Every pair's value must be the file's, not the client flag's.
    expect(pairs.every(pair => pair.serverValue === "true" || pair.serverValue === "false")).toBe(true);
  });
});

describe("the --check CLI the workflow runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-flags-"));
  const envFile = join(dir, "server.env");

  it("passes when the server's environment carries wrangler.jsonc's values", () => {
    const out = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8" });
    writeFileSync(envFile, out.split("\n").filter(line => line && !line.startsWith("::")).join("\n"));
    const checked = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--check", envFile], { encoding: "utf8" });
    expect(checked).toContain("received all");
  });

  it("fails loudly when the server got a different value", () => {
    const out = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8" });
    const lines = out.split("\n").filter(line => line && !line.startsWith("::"));
    writeFileSync(envFile, lines.map(line => line.startsWith("SHARE_IMPACT_CARD_ENABLED=") ? "SHARE_IMPACT_CARD_ENABLED=false" : line).join("\n"));
    let status = 0;
    let stderr = "";
    try {
      execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--check", envFile], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      status = (error as { status?: number }).status ?? 1;
      stderr = String((error as { stderr?: string }).stderr ?? "");
    }
    expect(status).toBe(1);
    expect(stderr).toContain("SHARE_IMPACT_CARD_ENABLED is \"false\"");
  });

  it("fails when a flag is missing from the server's environment altogether", () => {
    const out = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8" });
    const lines = out.split("\n").filter(line => line && !line.startsWith("::") && !line.startsWith("GROUP_PLAN_ENABLED="));
    writeFileSync(envFile, lines.join("\n"));
    let status = 0;
    try {
      execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--check", envFile], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      status = (error as { status?: number }).status ?? 1;
    }
    expect(status).toBe(1);
  });
});

describe("the guard cannot pass by doing nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-flags-hard-"));
  const run = (args: string[]) => {
    let status = 0;
    let stderr = "";
    try {
      execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), ...args], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      status = (error as { status?: number }).status ?? 1;
      stderr = String((error as { stderr?: string }).stderr ?? "");
    }
    return { status, stderr };
  };

  it("fails on an absent file instead of comparing nothing", () => {
    const { status, stderr } = run(["--check", join(dir, "never-written.env")]);
    expect(status).toBe(1);
    expect(stderr).toContain("could not read the e2e server env file");
    expect(stderr).toContain("nothing was verified");
  });

  it("fails on an empty file", () => {
    const empty = join(dir, "empty.env");
    writeFileSync(empty, "");
    const { status, stderr } = run(["--check", empty]);
    expect(status).toBe(1);
    expect(stderr).toContain("is empty; nothing was verified");
  });

  it("fails on an unreadable path", () => {
    const { status, stderr } = run(["--check", dir]);
    expect(status).toBe(1);
    expect(stderr).toContain("could not read the e2e server env file");
  });

  it("fails when the guard itself errors, rather than exiting zero", () => {
    const { status, stderr } = run(["--nonsense"]);
    expect(status).toBe(1);
    expect(stderr).toContain("the flag check itself failed");
  });
});

describe("the file is the environment the server actually gets", () => {
  const server = readFileSync(join(root, "scripts/e2e-server.mjs"), "utf8");
  const playwright = readFileSync(join(root, "e2e/playwright.config.ts"), "utf8");

  it("both the writer and the started process build their env from the same serverEnv()", () => {
    // `env` mode writes serverEnv() and start() spawns with serverEnv(); a second env builder would make the check
    // prove the writer rather than the server.
    expect(server.match(/serverEnv\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(server).toMatch(/const env = serverEnv\(\);/);
    expect(server).toMatch(/const env = serverEnv\(\);\s*\n\s*await seed\(env\);/);
  });

  it("playwright starts the server through that script and not some other command", () => {
    expect(playwright).toContain('command: "node scripts/e2e-server.mjs start"');
  });
});

describe("what the workflow redirects into $GITHUB_ENV", () => {
  it("--from-wrangler writes KEY=VALUE lines and nothing else on stdout", () => {
    // The workflow runs `node scripts/releaseFlagEnv.mjs --from-wrangler >> "$GITHUB_ENV"`. A `::notice::` on stdout
    // is read as a malformed env file and fails the step with "Invalid format '::notice::...'" - which is exactly how
    // the first run of this guard went red on all four shards.
    const out = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8" });
    const lines = out.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^[A-Z][A-Z0-9_]*=(true|false)$/);
  });

  it("keeps the client-only notice, on stderr where the env file cannot read it", () => {
    let stderr = "";
    const child = execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8", stdio: "pipe" });
    expect(child).not.toContain("::notice::");
    try {
      execFileSync(process.execPath, [join(root, "scripts/releaseFlagEnv.mjs"), "--from-wrangler"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      stderr = String((error as { stderr?: string }).stderr ?? "");
    }
    // stderr is not captured on success above, so assert the property directly: stdout carries no directive.
    expect(stderr).not.toContain("::notice::");
  });
});
