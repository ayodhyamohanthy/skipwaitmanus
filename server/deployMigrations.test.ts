import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function lint(files: Record<string, string>): number {
  const dir = mkdtempSync(join(tmpdir(), "deploy-migrations-"));
  tempRoots.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  try { execFileSync("bash", ["scripts/lint-deploy-migrations.sh", dir], { stdio: "pipe" }); return 0; }
  catch (error) { return (error as { status: number }).status; }
}

describe("deploy-time migration gate", () => {
  it("accepts the repository's pending migrations", () => {
    expect(() => execFileSync("bash", ["scripts/lint-deploy-migrations.sh"], { stdio: "pipe" })).not.toThrow();
  });
  it("accepts guarded, idempotent SQL", () => {
    expect(lint({ "0100_ok.sql": "CREATE TABLE IF NOT EXISTS `a` (id int);\nSET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_NAME='a' AND COLUMN_NAME='b')=0, 'ALTER TABLE `a` ADD COLUMN `b` int', 'SELECT 1');\nPREPARE st FROM @s; EXECUTE st;\n" })).toBe(0);
  });
  it.each([
    ["0101_create.sql", "CREATE TABLE `a` (id int);"],
    ["0102_alter.sql", "ALTER TABLE `a` ADD COLUMN `b` int;"],
    ["0103_index.sql", "CREATE INDEX `i` ON `a` (`b`);"],
    ["0104_drop.sql", "DROP TABLE IF EXISTS `a`;"],
    ["0105_delete.sql", "DELETE FROM `a`;"],
    ["bad-name.sql", "SELECT 1;"],
  ])("rejects %s", (name, body) => {
    expect(lint({ [name]: body })).toBe(1);
  });
  it("rejects duplicate numeric prefixes", () => {
    expect(lint({
      "0106_first.sql": "CREATE TABLE IF NOT EXISTS `a` (id int);",
      "0106_second.sql": "CREATE TABLE IF NOT EXISTS `b` (id int);",
    })).toBe(1);
  });
  it("runs before the API deploy and blocks it on failure", () => {
    const workflow = readFileSync(".github/workflows/deploy-api.yml", "utf8");
    expect(workflow).toMatch(/migrate-db:\n[\s\S]*apply-deploy-migrations\.sh/);
    // DEPLOY-newest-tested: deploy also needs resolve-target, whose outputs it reads for the shipped commit.
    // DEPLOY-journeys-gate (31 Dec 2026): deploy also needs the job that carries the gate's verdict, so a migration
    // that ran is only ever followed by a deploy the gate cleared - or by a refusal, which skips the deploy.
    // REVERT-journeys-gate (owner, 31 Dec 2026): unchanged in intent - migrations run before the deploy and block it.
    expect(workflow).toMatch(/deploy:\n    needs: \[migrate-db, resolve-target\]/);
    expect(workflow).toContain("secrets.SKIPWAIT_NEWDB_PASSWORD");
  });
});

function runnerFixture() {
  const root = mkdtempSync(join(tmpdir(), "deploy-runner-"));
  tempRoots.push(root);
  const bin = join(root, "bin");
  const migrations = join(root, "migrations");
  const logs = join(root, "runner logs");
  for (const dir of [bin, migrations, logs]) mkdirSync(dir);
  writeFileSync(join(logs, "unrelated-sentinel"), "preserve me");
  const name = `9999_${root.slice(root.lastIndexOf("-") + 1).toLowerCase()}.sql`;
  writeFileSync(join(migrations, name), "CREATE TABLE IF NOT EXISTS `fixture_deploy` (id int);\n");
  writeFileSync(join(bin, "mysql"), String.raw`#!${process.execPath}
import { appendFileSync, existsSync, fstatSync, readFileSync, readdirSync, statSync, watch, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
const root = ${JSON.stringify(root)};
const logs = ${JSON.stringify(logs)};
const name = ${JSON.stringify(name)};
const database = process.argv.find(arg => /^fake_deploy_/.test(arg));
if (!database) throw new Error("mock mysql requires a fake database");
const queryIndex = process.argv.indexOf("-e");
const query = queryIndex < 0 ? null : process.argv[queryIndex + 1];
appendFileSync(join(root, database + ".queries"), (query ?? "MIGRATION") + "\n");
if (query === "SELECT 1") {
  const stderr = fstatSync(2);
  const dir = readdirSync(logs, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(logs, entry.name)).find(dir =>
    readdirSync(dir).some(file => {
      const stat = statSync(join(dir, file));
      return stat.dev === stderr.dev && stat.ino === stderr.ino;
    })
  );
  if (!dir) throw new Error("stderr is outside the private log directory");
  writeFileSync(join(root, database + ".directory"), dir);
  writeFileSync(join(root, database + ".permissions"), String(statSync(dir).mode & 0o777));
  if (database === "fake_deploy_connection") {
    writeSync(2, database + ":connection-failed\n");
    process.exit(1);
  }
  const signal = database.replace("fake_deploy_signal_", "");
  if (["SIGHUP", "SIGINT", "SIGTERM"].includes(signal)) process.kill(process.ppid, signal);
} else if (query?.startsWith("SELECT sha256")) {
  if (database === "fake_deploy_checksum") writeSync(1, "0".repeat(64) + "\n");
} else if (query?.startsWith("CREATE TABLE") || query?.startsWith("INSERT INTO")) {
  // The real runner owns the ledger statements; this fixture records them only.
} else if (query === null) {
  if (readFileSync(0, "utf8") !== "CREATE TABLE IF NOT EXISTS \u0060fixture_deploy\u0060 (id int);\n") throw new Error("unexpected SQL input");
  writeSync(1, database + ":stdout\n");
  writeSync(2, database + ":stderr\n");
  if (database.startsWith("fake_deploy_overlap_")) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { watcher.close(); reject(new Error("overlap barrier timed out")); }, 3000);
      const check = () => {
        const peer = database.endsWith("_left") ? database.replace(/_left$/, "_right") : database.replace(/_right$/, "_left");
        if (existsSync(join(root, peer + ".ready"))) { clearTimeout(timer); watcher.close(); resolve(); }
      };
      const watcher = watch(root, check);
      writeFileSync(join(root, database + ".ready"), "ready");
      check();
    });
  }
  const dir = readFileSync(join(root, database + ".directory"), "utf8");
  for (const suffix of ["out", "err"]) writeFileSync(join(root, database + "." + suffix), readFileSync(join(dir, name + "." + suffix)));
  if (database.includes("failure")) process.exit(1);
} else {
  throw new Error("unexpected mysql query: " + query);
}
`, { mode: 0o700 });
  return { root, bin, migrations, logs, name };
}

function runMigration(fixture: ReturnType<typeof runnerFixture>, database: string) {
  return new Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn("bash", ["scripts/apply-deploy-migrations.sh"], {
      env: {
        PATH: `${fixture.bin}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
        TMPDIR: fixture.logs,
        DB_HOST: "127.0.0.1", DB_USER: "fixture_user", DB_NAME: database, MYSQL_PWD: "fixture-password",
        DEPLOY_MIGRATIONS_DIR: fixture.migrations,
        GITHUB_STEP_SUMMARY: join(fixture.root, `${database}.summary`), GITHUB_SHA: "fixture-commit",
      },
      timeout: 15000,
      killSignal: "SIGKILL",
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

function expectPrivateLogsCleaned(fixture: ReturnType<typeof runnerFixture>, database: string) {
  const dir = readFileSync(join(fixture.root, `${database}.directory`), "utf8");
  expect(dirname(dir)).toBe(fixture.logs);
  expect(readFileSync(join(fixture.root, `${database}.permissions`), "utf8")).toBe(String(0o700));
  expect(readdirSync(fixture.logs)).toEqual(["unrelated-sentinel"]);
  expect(readFileSync(join(fixture.logs, "unrelated-sentinel"), "utf8")).toBe("preserve me");
  return dir;
}

describe("deploy migration runner log isolation", () => {
  it.each(["success", "failure"])("isolates overlapping %s runs with the same migration basename", async outcome => {
    const fixture = runnerFixture();
    const databases = ["left", "right"].map(side => `fake_deploy_overlap_${outcome}_${side}`);
    const results = await Promise.all(databases.map(database => runMigration(fixture, database)));
    const dirs = results.map((result, index) => {
      const database = databases[index];
      expect(result.status, result.stdout + result.stderr).toBe(outcome === "success" ? 0 : 3);
      expect(result.signal).toBeNull();
      expect(result.stdout).toContain(`${database}:${outcome === "success" ? "stdout" : "stderr"}`);
      expect(result.stdout).not.toContain(index === 0 ? databases[1] : databases[0]);
      expect(readFileSync(join(fixture.root, `${database}.out`), "utf8")).toBe(`${database}:stdout\n`);
      expect(readFileSync(join(fixture.root, `${database}.err`), "utf8")).toBe(`${database}:stderr\n`);
      const queries = readFileSync(join(fixture.root, `${database}.queries`), "utf8");
      expect(queries.includes("INSERT INTO schemaDeployMigrations")).toBe(outcome === "success");
      return expectPrivateLogsCleaned(fixture, database);
    });
    expect(new Set(dirs).size).toBe(2);
  });

  it.each([
    ["connection", 2, "Database unreachable", "database unreachable"],
    ["failure", 3, "Migration failed", "9999_"],
    ["checksum", 4, "Migration changed after apply", "changed after it was applied"],
  ] as const)("preserves %s diagnostics and exit %s, then removes only its logs", async (mode, status, title, summary) => {
    const fixture = runnerFixture();
    const database = `fake_deploy_${mode}`;
    const result = await runMigration(fixture, database);
    expect(result.status, result.stdout + result.stderr).toBe(status);
    expect(result.signal).toBeNull();
    expect(result.stdout).toContain(`::error title=${title}::`);
    if (mode !== "checksum") expect(result.stdout).toContain(`${database}:${mode === "connection" ? "connection-failed" : "stderr"}`);
    expect(readFileSync(join(fixture.root, `${database}.summary`), "utf8")).toContain(summary);
    expect(readFileSync(join(fixture.root, `${database}.queries`), "utf8")).not.toContain("INSERT INTO schemaDeployMigrations");
    expectPrivateLogsCleaned(fixture, database);
  });

  it.each([["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]] as const)("cleans its private logs on %s", async (signal, status) => {
    const fixture = runnerFixture();
    const database = `fake_deploy_signal_${signal}`;
    const result = await runMigration(fixture, database);
    expect(result.status, result.stdout + result.stderr).toBe(status);
    expect(result.signal).toBeNull();
    expect(result.stdout).not.toContain("migration gate passed");
    expectPrivateLogsCleaned(fixture, database);
  });
});
