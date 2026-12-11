import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { prepareE2eWorkerEnvironment } from "./e2eWorkerEnvironment.mjs";

describe("prepareE2eWorkerEnvironment", () => {
  it("defaults absent modes to test without changing the caller's process environment", () => {
    const before = { NODE_ENV: process.env.NODE_ENV, BILLING_ENV: process.env.BILLING_ENV };
    const environment = {};
    prepareE2eWorkerEnvironment(environment);
    expect(environment).toEqual({ NODE_ENV: "test", BILLING_ENV: "test" });
    expect({ NODE_ENV: process.env.NODE_ENV, BILLING_ENV: process.env.BILLING_ENV }).toEqual(before);
  });

  it("treats only undefined as absent", () => {
    const environment = { NODE_ENV: undefined, BILLING_ENV: undefined };
    prepareE2eWorkerEnvironment(environment);
    expect(environment).toEqual({ NODE_ENV: "test", BILLING_ENV: "test" });
  });

  it("does not write already explicit test modes", () => {
    const environment = Object.freeze({ NODE_ENV: "test", BILLING_ENV: "test" });
    expect(() => prepareE2eWorkerEnvironment(environment)).not.toThrow();
    expect(environment).toEqual({ NODE_ENV: "test", BILLING_ENV: "test" });
  });

  it.each([{ NODE_ENV: "test" }, { BILLING_ENV: "test" }])("fills only the absent peer of %j", environment => {
    prepareE2eWorkerEnvironment(environment);
    expect(environment).toEqual({ NODE_ENV: "test", BILLING_ENV: "test" });
  });

  it.each(["production", "development", "staging", "", " test", "TEST"])("refuses NODE_ENV=%j without any assignment", value => {
    const environment = { NODE_ENV: value };
    const before = { ...environment };
    expect(() => prepareE2eWorkerEnvironment(environment)).toThrow("NODE_ENV");
    expect(environment).toEqual(before);
  });

  it.each(["live", "production", "development", "", " test", "TEST"])("refuses BILLING_ENV=%j before defaulting NODE_ENV", value => {
    const environment = { BILLING_ENV: value };
    const before = { ...environment };
    expect(() => prepareE2eWorkerEnvironment(environment)).toThrow("BILLING_ENV");
    expect(environment).toEqual(before);
  });

  it.each([
    { NODE_ENV: "production", BILLING_ENV: "live" },
    { NODE_ENV: "production", BILLING_ENV: "test" },
    { NODE_ENV: "test", BILLING_ENV: "live" },
  ])("never overwrites explicit modes on refusal: %j", environment => {
    const before = { ...environment };
    expect(() => prepareE2eWorkerEnvironment(environment)).toThrow();
    expect(environment).toEqual(before);
  });

  it("does not read or change database, provider or other configuration", () => {
    const environment: NodeJS.ProcessEnv = {};
    const protectedKeys = ["DATABASE_URL", "E2E_DATABASE_URL", "WORKOS_API_KEY", "CHARGEBEE_API_KEY", "R2_ACCESS_KEY_ID", "JWT_SECRET"];
    for (const key of protectedKeys) {
      Object.defineProperty(environment, key, { enumerable: true, get() { throw new Error(`Unexpected read of ${key}`); } });
    }
    const before = Object.getOwnPropertyDescriptors(environment);
    prepareE2eWorkerEnvironment(environment);
    expect(environment.NODE_ENV).toBe("test");
    expect(environment.BILLING_ENV).toBe("test");
    for (const key of protectedKeys) expect(Object.getOwnPropertyDescriptor(environment, key)).toEqual(before[key]);
  });
});

function importConfiguration(environment: NodeJS.ProcessEnv = {}, afterImport = "") {
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    await import("./e2e/playwright.config.ts");
    ${afterImport}
    console.log(JSON.stringify({ NODE_ENV: process.env.NODE_ENV, BILLING_ENV: process.env.BILLING_ENV }));
  `], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...environment },
    encoding: "utf8",
    // Real Playwright/tsx/Vite imports need headroom on shared CI/developer machines.
    timeout: 60_000,
  });
}

describe("Playwright worker environment", () => {
  it("initializes the runner before collecting journeys or importing application code", () => {
    const result = importConfiguration();
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(JSON.stringify({ NODE_ENV: "test", BILLING_ENV: "test" }));
  }, 75_000);

  it("keeps test modes through later in-process Vite development and build configuration", () => {
    const result = importConfiguration({}, `
      const { createServer, resolveConfig } = await import("vite");
      const server = await createServer({
        configFile: false, envDir: false, logLevel: "silent",
        // Exercise Vite initialization without watching this large tree or opening a socket.
        server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] },
      });
      try { await resolveConfig({ configFile: false, envDir: false, logLevel: "silent" }, "build"); }
      finally { await server.close(); }
    `);
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(JSON.stringify({ NODE_ENV: "test", BILLING_ENV: "test" }));
  }, 75_000);

  it.each([
    { NODE_ENV: "production" },
    { BILLING_ENV: "live" },
  ])("refuses unsafe modes when the actual configuration is imported: %j", environment => {
    const result = importConfiguration(environment);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("E2E worker refuses a non-test");
  }, 75_000);

  it("calls the helper before defineConfig rather than deferring initialization to a test or web server", () => {
    const path = new URL("../e2e/playwright.config.ts", import.meta.url);
    const source = ts.createSourceFile(path.pathname, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const prepare = source.statements.findIndex(statement => ts.isExpressionStatement(statement)
      && ts.isCallExpression(statement.expression) && ts.isIdentifier(statement.expression.expression)
      && statement.expression.expression.text === "prepareE2eWorkerEnvironment" && statement.expression.arguments.length === 0);
    const configure = source.statements.findIndex(statement => ts.isExportAssignment(statement)
      && ts.isCallExpression(statement.expression) && ts.isIdentifier(statement.expression.expression)
      && statement.expression.expression.text === "defineConfig");
    expect(prepare).toBeGreaterThanOrEqual(0);
    expect(configure).toBeGreaterThan(prepare);
  });
});
