import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// JOBS-search-scale-migration (D-501, packet docs/plans/JOBS-global-search.md
// section 4.3): the deterministic half of the 0155 contract. The real-MySQL
// half is e2e/catalog-jobs-search-migration.e2e.ts.
const COLUMNS = [
  ["employmentType", "ENUM(''full_time'',''part_time'',''contract'',''temporary'',''internship'',''unknown'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL"],
  ["salaryMin", "INT NULL DEFAULT NULL"],
  ["salaryMax", "INT NULL DEFAULT NULL"],
  ["salaryCurrency", "CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL"],
  ["salaryPeriod", "ENUM(''year'',''month'',''day'',''hour'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL"],
  ["dedupeKey", "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL"],
] as const;
const INDEXES = [
  ["catalog_jobs_title_fulltext", "ALTER TABLE `catalogJobs` ADD FULLTEXT INDEX `catalog_jobs_title_fulltext` (`title`)"],
  ["catalog_jobs_dedupe_idx", "ALTER TABLE `catalogJobs` ADD INDEX `catalog_jobs_dedupe_idx` (`dedupeKey`)"],
] as const;
const REFUSALS = ["catalog_jobs_search_table_mismatch", "catalog_jobs_search_title_mismatch", "catalog_jobs_search_column_mismatch", "catalog_jobs_search_index_mismatch"] as const;

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_catalog_jobs_search\.sql$/.test(name));
  expect(files, "one drizzle/deploy/NNNN_catalog_jobs_search.sql").toEqual(["0155_catalog_jobs_search.sql"]);
  return readFileSync(new URL(files[0]!, directory), "utf8");
}

/** Inline comments removed, so a word in prose is never read as a statement. */
function statements(sql: string) {
  return sql.replace(/^--.*$/gm, "");
}

describe("0155 catalog jobs search migration (JOBS-search-scale-migration, D-501)", () => {
  it("is present, nonempty and reads the existing catalogJobs table only", () => {
    const sql = migration();
    expect(sql.trim()).not.toBe("");
    const body = statements(sql);
    expect(body).not.toMatch(/CREATE\s+TABLE|DROP\s+TABLE|DROP\s+INDEX|DROP\s+COLUMN|TRUNCATE|RENAME\s+TABLE/);
    expect(body).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/);
    expect(body.match(/ALTER TABLE/g)).toHaveLength(COLUMNS.length + INDEXES.length);
  });

  it("declares exactly the six nullable columns and the two named indexes from the locked contract", () => {
    const body = statements(migration());
    for (const [name, definition] of COLUMNS) {
      expect(body, `column ${name}`).toContain(`'ALTER TABLE \`catalogJobs\` ADD COLUMN \`${name}\` ${definition}'`);
    }
    for (const [name, statement] of INDEXES) {
      expect(body, `index ${name}`).toContain(`'${statement}'`);
    }
    // No seventh column or third catalog_jobs_ index is added.
    expect(body.match(/ALTER TABLE \`catalogJobs\` ADD COLUMN/g)).toHaveLength(6);
    expect(body.match(/ADD FULLTEXT INDEX/g)).toHaveLength(1);
    expect(body.match(/ADD INDEX/g)).toHaveLength(1);
  });

  it("preflights the existing table, title, every existing target column and index before any DDL", () => {
    const body = statements(migration());
    const preflight = body.indexOf("SET @cjs_table_ok");
    const firstAlter = body.indexOf("ALTER TABLE `catalogJobs` ADD COLUMN");
    expect(preflight).toBeGreaterThanOrEqual(0);
    expect(firstAlter).toBeGreaterThan(preflight);

    expect(body).toContain("TABLE_NAME = 'catalogJobs'");
    expect(body).toContain("TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'");
    expect(body).toContain("COLUMN_NAME = 'title'");
    expect(body).toContain("COLUMN_TYPE = 'varchar(300)'");
    expect(body).toContain("CHARACTER_SET_NAME = 'utf8mb4'");
    expect(body).toContain("IS_NULLABLE = 'NO'");
    expect(body).toContain("IS_VISIBLE = 'YES'");
    expect(body).toContain("SUB_PART IS NULL");
    expect(body).toContain("EXPRESSION IS NULL");
    expect(body).toContain("INDEX_TYPE = 'FULLTEXT'");
    expect(body).toContain("INDEX_TYPE = 'BTREE'");

    for (const column of ["employmentType", "salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod", "dedupeKey"]) {
      expect(body, `preflight column ${column}`).toContain(`'${column}'`);
    }
    for (const name of REFUSALS) expect(body, `refusal ${name}`).toContain(`'${name}'`);
    for (const index of ["catalog_jobs_title_fulltext", "catalog_jobs_dedupe_idx"]) expect(body).toContain(index);
  });

  it("guards every DDL behind a preflight-selected statement and never runs bare DDL", () => {
    const body = statements(migration());
    const lines = body.split("\n").filter(line => /ALTER TABLE|CREATE (?:UNIQUE )?INDEX|FULLTEXT INDEX/.test(line));
    for (const line of lines) {
      expect(line, "DDL only inside a guarded dynamic string").toMatch(/^SET @ddl = IF\(/);
    }
    expect(body.match(/\bPREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;/g)).toHaveLength(9);
    expect(body).toContain("SET @ddl = IF(@cjs_mismatch = '', 'SELECT 1',");
    expect(body).toContain("'SELECT ', @cjs_mismatch, ' FROM information_schema.TABLES'");
  });

  it("adds only the missing pieces so a compatible partial install resumes and a retry adds nothing", () => {
    const body = statements(migration());
    for (const [name] of COLUMNS) {
      expect(body).toMatch(new RegExp(`SET @cjs_col_exists = \\(SELECT COUNT\\(\\*\\) FROM information_schema\\.COLUMNS WHERE TABLE_SCHEMA = DATABASE\\(\\) AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = '${name}'\\);\\nSET @ddl = IF\\(@cjs_col_exists = 0, .*ADD COLUMN \\\`${name}\\\``));
    }
    for (const [name] of INDEXES) {
      expect(body).toMatch(new RegExp(`SET @cjs_idx_exists = \\(SELECT COUNT\\(\\*\\) FROM information_schema\\.STATISTICS WHERE TABLE_SCHEMA = DATABASE\\(\\) AND TABLE_NAME = 'catalogJobs' AND INDEX_NAME = '${name}'\\);\\nSET @ddl = IF\\(@cjs_idx_exists = 0, .*${name}`));
    }
  });

  it("backfills nothing: every target column is nullable with DEFAULT NULL and legacy rows stay NULL", () => {
    const body = statements(migration());
    for (const [, definition] of COLUMNS) {
      expect(definition).toContain("NULL DEFAULT NULL");
      expect(definition).not.toMatch(/NOT NULL|DEFAULT '|DEFAULT [0-9]/);
    }
    expect(body).not.toMatch(/\bUPDATE\b|\bINSERT\b|\bDELETE\b/);
  });
});
