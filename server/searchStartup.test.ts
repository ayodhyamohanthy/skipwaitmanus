import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Importing the entry point starts listeners, schema recovery and scheduled work.
const source = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");

describe("search startup warmup wiring", () => {
  it("starts one non-awaited warmup after billing validation and schema recovery, before listening", () => {
    expect(source).toMatch(/import\s*\{\s*warmJobPlaceResolver\s*\}\s*from\s*["']\.\.\/jobPlaces["']/);
    const bootStart = source.indexOf("async function startServer()");
    expect(bootStart).toBeGreaterThan(-1);
    const boot = source.slice(bootStart);
    const validation = boot.indexOf("validateBillingEnvironment();");
    const warmup = boot.indexOf("warmJobPlaceResolver();");
    const listening = boot.indexOf("server.listen(");
    expect(validation).toBeGreaterThan(-1);
    expect(warmup).toBeGreaterThan(validation);
    expect(listening).toBeGreaterThan(warmup);
    expect(boot).toMatch(/startSchemaReconcileRecovery\(\);\s*warmJobPlaceResolver\(\);/);
    expect(Array.from(source.matchAll(/\bwarmJobPlaceResolver\(\)/g))).toHaveLength(1);
  });
});
