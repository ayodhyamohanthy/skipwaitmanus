// SCHEMA-enum-stray-quote (D-1272): drizzle-kit's MySQL serializer runs handleEnumType on any column
// type that starts with lowercase "enum" (drizzle-kit bin.cjs handleEnumType), assuming the type is
// exactly enum('a','b'). A customType returning "enum('a','b') CHARACTER SET ... COLLATE ..." is
// mangled into enum('a','b'') CHARACTER SET ... COLLATE ..._b'), so the head schema push creates a
// malformed column and the e2e drift report lists it against the migrated column. CustomType enum
// definitions therefore spell ENUM(...) in uppercase, which the serializer passes through verbatim;
// MySQL normalizes COLUMN_TYPE back to lowercase enum(...).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("customType enum definitions survive drizzle-kit serialization", () => {
  it("spells every customType enum dataType ENUM(...) so drizzle-kit does not mangle it", () => {
    const source = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
    const lowercase = source.split("\n").filter(line => /dataType:\s*\(\)\s*=>\s*["'`]enum\(/.test(line));
    expect(lowercase).toEqual([]);
  });

  it("exports every enum column with its exact type and no mangled trailing quote", () => {
    const exported = execFileSync("pnpm", ["exec", "drizzle-kit", "export", "--dialect", "mysql", "--schema", "drizzle/schema.ts"], {
      cwd: root, encoding: "utf8", maxBuffer: 2_000_000, timeout: 120000,
    });
    expect(exported).not.toMatch(/Error:|Cannot find module/);
    expect(exported).not.toContain("'') CHARACTER SET");
    expect(exported).toContain("`channel` ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL");
    expect(exported).toContain("`recipientAlgorithm` ENUM('A256GCM') CHARACTER SET ascii COLLATE ascii_bin");
    expect(exported).toContain("`status` ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending'");
    expect(exported).toContain("`referralStage` ENUM('accepted','referred') CHARACTER SET ascii COLLATE ascii_bin NOT NULL");
  }, 150000);
});
