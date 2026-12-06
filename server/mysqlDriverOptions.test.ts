import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("production MySQL BIGINT transport", () => {
  it("retains unsafe integers as strings without changing safe numeric results", async () => {
    const module = await import("./mysqlDriverOptions");
    expect(module.MYSQL_INTEGER_OPTIONS).toEqual({ supportBigNumbers: true, bigNumberStrings: false });
    expect(Object.isFrozen(module.MYSQL_INTEGER_OPTIONS)).toBe(true);
    const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    expect(source).toContain('import { MYSQL_INTEGER_OPTIONS } from "./mysqlDriverOptions"');
    expect(source).toMatch(/mysql\.createPool\(\{\s*\.\.\.MYSQL_INTEGER_OPTIONS,/);
  });
});
