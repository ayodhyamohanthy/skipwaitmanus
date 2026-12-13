import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { is } from "drizzle-orm";
import { MySqlTable, getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import * as schema from "../drizzle/schema";

// drizzle-kit (push, generate, export) serializes every column default with JSON.stringify. A JavaScript
// BigInt default such as `.default(BigInt(0))` crashes it ("Do not know how to serialize a BigInt"), which
// broke the e2e journeys database setup on every pull request after 0133. Use `sql\`0\`` instead.

describe("drizzle schema stays serializable by drizzle-kit", () => {
  const tables = Object.values(schema).filter((value): value is MySqlTable => is(value, MySqlTable));

  it("finds the schema's tables", () => {
    expect(tables.length).toBeGreaterThan(50);
  });

  it("has no column default that JSON.stringify cannot serialize", () => {
    const broken: string[] = [];
    for (const table of tables) {
      const config = getTableConfig(table);
      for (const column of config.columns) {
        if (!column.hasDefault || column.default === undefined) continue;
        try {
          JSON.stringify(column.default);
        } catch {
          broken.push(`${config.name}.${column.name}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it("actually exports settlement columns, collated ENUM, defaults and constraints through drizzle-kit", () => {
    const exported = execFileSync("pnpm", ["exec", "drizzle-kit", "export", "--dialect", "mysql", "--schema", "drizzle/schema.ts"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", maxBuffer: 2_000_000, timeout: 120000,
    });
    expect(exported).not.toMatch(/Error:|Cannot find module|Do not know how to serialize/);
    const statements = exported.split(";").map(value => value.trim());
    const creates = statements.filter(value => value.startsWith("CREATE TABLE `feedbackScreenshotOperations` ("));
    expect(creates).toHaveLength(1);
    const ddl = creates[0] ?? "", config = getTableConfig(schema.feedbackScreenshotOperations);
    for (const column of config.columns) expect(ddl).toContain(`\`${column.name}\` ${column.getSQLType()}`);
    expect(ddl).toContain("ENUM('completed','no_such_upload','never_admitted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    expect(ddl).toContain("`createdAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)");
    expect(ddl).toContain("`updatedAt` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)");
    for (const check of config.checks) expect(ddl).toContain(`CONSTRAINT \`${check.name}\` CHECK(`);
    expect(ddl).toContain("CONSTRAINT `feedback_operation_object_key_unique` UNIQUE(`objectKey`)");
    expect(statements).toContainEqual(expect.stringContaining("ADD CONSTRAINT `feedback_operation_upload_fk` FOREIGN KEY (`uploadId`) REFERENCES `feedbackScreenshotUploads`(`uploadId`) ON DELETE restrict"));
  }, 150000);
});
