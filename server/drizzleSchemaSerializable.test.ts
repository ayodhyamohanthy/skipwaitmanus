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
});
