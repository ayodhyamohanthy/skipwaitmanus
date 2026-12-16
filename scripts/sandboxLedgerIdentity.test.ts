import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const script = path.resolve("scripts/db-copy.sh");
const directories: string[] = [];
function runCheck(identity = "1", target = "skipwait") {
  const dir = mkdtempSync(path.join(tmpdir(), "sandbox-ledger-read-"));
  directories.push(dir);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const calls = path.join(dir, "calls");
  writeFileSync(path.join(bin, "mysqldump"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
  writeFileSync(path.join(bin, "mysql"), `#!/bin/sh
printf '%s\\n' "$*" >> "$CHECK_CALLS"
case "$*" in
  *"COUNT(*) FROM users"*) printf '%s\\n' "$CHECK_IDENTITY" ;;
  *) printf '%s\\n' 'job_seeker 2026-12 3 1 2' ;;
esac
`, { mode: 0o755 });
  const result = spawnSync("bash", [script, "sandbox-ledger-check"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, OLD_HOST: "unused-old",
      OLD_USER: "fixture", OLD_NAME: "unused", OLD_PWD: "fixture-old-password",
      NEW_HOST: "fixture-new", NEW_USER: "fixture", NEW_PWD: "fixture-new-password",
      TARGET_DB: target, CHECK_CALLS: calls, CHECK_IDENTITY: identity },
  });
  let commands = "";
  try { commands = readFileSync(calls, "utf8"); } catch { /* A target refusal makes no DB call. */ }
  return { ...result, commands };
}
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("sandbox ledger identity receipt", () => {
  it("uses only read-only transactions on the current server and prints no account email or credentials", () => {
    const result = runCheck();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("sandbox seeker identity confirmed");
    expect(result.commands.match(/START TRANSACTION READ ONLY/g)).toHaveLength(2);
    expect(result.commands.match(/ROLLBACK/g)).toHaveLength(2);
    expect(result.commands).not.toMatch(/unused-old|INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE/i);
    expect(result.commands).toContain("u.id = 128");
    expect(result.stdout + result.stderr).not.toMatch(/@|fixture-.*password/);
  });
  it.each(["0", "2", "", "not-a-verdict"])("refuses an unconfirmed identity (%s) before reading ledger details", identity => {
    const result = runCheck(identity);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("REFUSING: reported account is not confirmed as the sandbox seeker");
    expect(result.commands).not.toContain("tokenBalances");
  });
  it("refuses the rehearsal database before connecting", () => {
    const result = runCheck("1", "skipwait_rehearsal");
    expect(result.status).toBe(2);
    expect(result.commands).toBe("");
  });
  it("is exposed as an explicit manual mode using the existing secret transport", () => {
    const workflow = readFileSync(path.resolve(".github/workflows/db-rehearsal.yml"), "utf8");
    expect(workflow).toContain("sandbox-ledger-check");
    expect(workflow).toContain("NEW_PWD: ${{ secrets.SKIPWAIT_NEWDB_PASSWORD }}");
  });
});
