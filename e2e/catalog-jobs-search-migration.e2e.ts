import { expect, test } from "playwright/test";
import {
  addedColumns, addedIndexes, CATALOG, columnMetadata, indexMetadata, indexMetadata as indexes, migration, NEW_COLUMNS,
  NEW_INDEXES, rowsOf, tableNames, withDatabase, type ColumnRow,
} from "./catalog-jobs-search-migration.fixture";

// JOBS-search-scale-migration (D-501, packet docs/plans/JOBS-global-search.md
// section 4.3): real-MySQL proof for 0155. Six nullable columns and two named
// indexes on catalogJobs, with a complete read-only preflight before any DDL.
const EXPECTED_COLUMNS: ReadonlyArray<Omit<ColumnRow, "ORDINAL_POSITION">> = [
  { COLUMN_NAME: "dedupeKey", COLUMN_TYPE: "char(64)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" },
  { COLUMN_NAME: "employmentType", COLUMN_TYPE: "enum('full_time','part_time','contract','temporary','internship','unknown')", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" },
  { COLUMN_NAME: "salaryCurrency", COLUMN_TYPE: "char(3)", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" },
  { COLUMN_NAME: "salaryMax", COLUMN_TYPE: "int", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: null, COLLATION_NAME: null },
  { COLUMN_NAME: "salaryMin", COLUMN_TYPE: "int", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: null, COLLATION_NAME: null },
  { COLUMN_NAME: "salaryPeriod", COLUMN_TYPE: "enum('year','month','day','hour')", IS_NULLABLE: "YES", COLUMN_DEFAULT: null, EXTRA: "", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" },
];
const EXPECTED_INDEXES = [
  { INDEX_NAME: "catalog_jobs_dedupe_idx", NON_UNIQUE: 1, COLUMN_NAME: "dedupeKey", SEQ_IN_INDEX: 1, COLLATION: "A", SUB_PART: null, INDEX_TYPE: "BTREE", IS_VISIBLE: "YES", EXPRESSION: null },
  { INDEX_NAME: "catalog_jobs_title_fulltext", NON_UNIQUE: 1, COLUMN_NAME: "title", SEQ_IN_INDEX: 1, COLLATION: null, SUB_PART: null, INDEX_TYPE: "FULLTEXT", IS_VISIBLE: "YES", EXPRESSION: null },
] as const;
const legacy = (columns: ColumnRow[]) => columns.filter(column => !(NEW_COLUMNS as readonly string[]).includes(column.COLUMN_NAME));
const originalIndexes = (rows: Awaited<ReturnType<typeof indexMetadata>>) => rows.filter(row => !(NEW_INDEXES as readonly string[]).includes(row.INDEX_NAME));
const addedRowFields = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([key]) => !(NEW_COLUMNS as readonly string[]).includes(key)));
const sorted = <T extends { COLUMN_NAME: string }>(rows: T[]) => [...rows].sort((a, b) => a.COLUMN_NAME.localeCompare(b.COLUMN_NAME));

test("discovery finds exactly one nonempty catalog jobs search migration", () => {
  expect(migration().trim()).not.toBe("");
});

test("adds exactly the six nullable columns and two indexes, backfills nothing, and replays unchanged", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    expect(sorted(await addedColumns(fixture.db))).toEqual(EXPECTED_COLUMNS);
    expect(await addedIndexes(fixture.db)).toEqual(EXPECTED_INDEXES);
    expect(legacy(await columnMetadata(fixture.db, CATALOG)), "every existing column is untouched").toEqual(legacy(fixture.before.columns));
    expect(originalIndexes(await indexes(fixture.db, CATALOG)), "every existing index is untouched").toEqual(fixture.before.indexes);
    expect(await tableNames(fixture.db), "no table is created or dropped").toEqual(fixture.before.tables);

    const after = await rowsOf(fixture.db);
    expect(after.map(addedRowFields), "every legacy row and value is preserved").toEqual(fixture.before.rows);
    for (const row of after) {
      for (const column of NEW_COLUMNS) expect(row[column], `legacy row ${row.id} ${column}`).toBeNull();
    }

    await fixture.apply();
    expect(await rowsOf(fixture.db), "a replay rewrites nothing").toEqual(after);
    expect(sorted(await addedColumns(fixture.db))).toEqual(EXPECTED_COLUMNS);
    expect(await addedIndexes(fixture.db)).toEqual(EXPECTED_INDEXES);
  });
});

test("an empty installation receives the shape and a legacy-shape insert stays NULL in the new columns", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    expect(sorted(await addedColumns(fixture.db))).toEqual(EXPECTED_COLUMNS);
    expect(await addedIndexes(fixture.db)).toEqual(EXPECTED_INDEXES);
    expect(await rowsOf(fixture.db)).toEqual([]);
    await fixture.db.query("INSERT INTO `companies` (`id`,`preserved`) VALUES (1,0x01); INSERT INTO `companyJobSources` (`id`,`companyId`,`preserved`) VALUES (1,1,0x11)");
    await fixture.db.query(
      "INSERT INTO `catalogJobs` (`companyId`,`sourceId`,`externalId`,`title`,`locations`,`level`,`applyUrl`) VALUES (1,1,'legacy-1','Data Engineer','[]',3,'https://acme.example.test/jobs/201')",
    );
    const [inserted] = await rowsOf(fixture.db);
    expect(inserted).toMatchObject({ id: 1, externalId: "legacy-1", title: "Data Engineer", workMode: "unknown", snippet: "" });
    for (const column of NEW_COLUMNS) expect(inserted![column], `legacy-shape insert ${column}`).toBeNull();
  }, { seed: false });
});

test("values round-trip, NULL and duplicate dedupeKey are accepted, and a replay keeps them", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await fixture.db.query(
      "UPDATE `catalogJobs` SET `employmentType`='full_time',`salaryMin`=1200000,`salaryMax`=2400000,`salaryCurrency`='INR',`salaryPeriod`='year',`dedupeKey`=? WHERE `id`=1",
      ["a".repeat(64)],
    );
    await fixture.db.query(
      "UPDATE `catalogJobs` SET `employmentType`='unknown',`salaryCurrency`='USD',`salaryPeriod`='hour',`dedupeKey`=? WHERE `id`=2",
      ["a".repeat(64)],
    );
    expect(await rowsOf(fixture.db)).toMatchObject([
      { id: 1, employmentType: "full_time", salaryMin: 1200000, salaryMax: 2400000, salaryCurrency: "INR", salaryPeriod: "year", dedupeKey: "a".repeat(64) },
      { id: 2, employmentType: "unknown", salaryMin: null, salaryMax: null, salaryCurrency: "USD", salaryPeriod: "hour", dedupeKey: "a".repeat(64) },
    ]);
    await fixture.db.query(
      "INSERT INTO `catalogJobs` (`companyId`,`sourceId`,`externalId`,`title`,`locations`,`level`,`applyUrl`) VALUES (1,1,'dup-null-1','NULL dedupe one','[]',3,'https://acme.example.test/jobs/202'),(1,1,'dup-null-2','NULL dedupe two','[]',3,'https://acme.example.test/jobs/203')",
    );
    const once = await rowsOf(fixture.db);
    expect(once).toHaveLength(4);
    expect(once.slice(2).map(row => row.dedupeKey)).toEqual([null, null]);
    await fixture.apply();
    expect(await rowsOf(fixture.db), "a replay never drops or rewrites an added value").toEqual(once);
  });
});

test("FULLTEXT MATCH on title finds real rows after apply, and a non-matching term finds none", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    const [matches] = await fixture.db.query(
      "SELECT `id` FROM `catalogJobs` WHERE MATCH(`title`) AGAINST ('Engineer' IN BOOLEAN MODE) ORDER BY `id`",
    );
    expect(matches).toEqual([{ id: 1 }, { id: 2 }]);
    const [other] = await fixture.db.query(
      "SELECT `id` FROM `catalogJobs` WHERE MATCH(`title`) AGAINST ('Nurse' IN BOOLEAN MODE) ORDER BY `id`",
    );
    expect(other).toEqual([]);
    expect((await addedIndexes(fixture.db)).find(row => row.INDEX_NAME === "catalog_jobs_title_fulltext")?.INDEX_TYPE).toBe("FULLTEXT");
  });
});

for (const [label, prepare] of [
  ["only employmentType", `ALTER TABLE \`catalogJobs\` ADD COLUMN \`employmentType\` ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL`],
  ["all six columns and the dedupe index", `ALTER TABLE \`catalogJobs\` ADD COLUMN \`employmentType\` ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL, ADD COLUMN \`salaryCurrency\` CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL, ADD COLUMN \`dedupeKey\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL, ADD INDEX \`catalog_jobs_dedupe_idx\` (\`dedupeKey\`)`],
] as const) {
  test(`an interrupted compatible install (${label}) adds only what is missing`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(prepare);
      await fixture.apply();
      expect(sorted(await addedColumns(fixture.db))).toEqual(EXPECTED_COLUMNS);
      expect(await addedIndexes(fixture.db)).toEqual(EXPECTED_INDEXES);
      await fixture.apply();
      expect(sorted(await addedColumns(fixture.db))).toEqual(EXPECTED_COLUMNS);
      expect(await addedIndexes(fixture.db)).toEqual(EXPECTED_INDEXES);
    });
  });
}

for (const [label, ddl, name] of [
  ["an incompatible title length", "ALTER TABLE `catalogJobs` MODIFY `title` VARCHAR(301) NOT NULL", "catalog_jobs_search_title_mismatch"],
  ["a nullable title", "ALTER TABLE `catalogJobs` MODIFY `title` VARCHAR(300) NULL", "catalog_jobs_search_title_mismatch"],
  ["a non-utf8mb4 title", "ALTER TABLE `catalogJobs` MODIFY `title` VARCHAR(300) CHARACTER SET ascii COLLATE ascii_bin NOT NULL", "catalog_jobs_search_title_mismatch"],
  ["an incompatible employmentType", "ALTER TABLE `catalogJobs` ADD COLUMN `employmentType` VARCHAR(30) NULL", "catalog_jobs_search_column_mismatch"],
  ["a required salaryMin", "ALTER TABLE `catalogJobs` ADD COLUMN `salaryMin` INT NOT NULL DEFAULT 0", "catalog_jobs_search_column_mismatch"],
  ["a bigint salaryMax", "ALTER TABLE `catalogJobs` ADD COLUMN `salaryMax` BIGINT NULL", "catalog_jobs_search_column_mismatch"],
  ["a non-ascii dedupeKey", "ALTER TABLE `catalogJobs` ADD COLUMN `dedupeKey` CHAR(64) NULL", "catalog_jobs_search_column_mismatch"],
  ["a wider salaryPeriod", "ALTER TABLE `catalogJobs` ADD COLUMN `salaryPeriod` ENUM('year','month','day','hour','week') CHARACTER SET ascii COLLATE ascii_bin NULL", "catalog_jobs_search_column_mismatch"],
  ["a BTREE index where FULLTEXT is required", "ALTER TABLE `catalogJobs` ADD INDEX `catalog_jobs_title_fulltext` (`title`)", "catalog_jobs_search_index_mismatch"],
  ["a FULLTEXT index across two columns", "ALTER TABLE `catalogJobs` ADD FULLTEXT INDEX `catalog_jobs_title_fulltext` (`title`,`externalId`)", "catalog_jobs_search_index_mismatch"],
  ["a prefix dedupe index", "ALTER TABLE `catalogJobs` ADD COLUMN `dedupeKey` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL, ADD INDEX `catalog_jobs_dedupe_idx` (`dedupeKey`(10))", "catalog_jobs_search_index_mismatch"],
  ["a unique dedupe index", "ALTER TABLE `catalogJobs` ADD COLUMN `dedupeKey` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL, ADD UNIQUE INDEX `catalog_jobs_dedupe_idx` (`dedupeKey`)", "catalog_jobs_search_index_mismatch"],
] as const) {
  test(`incompatible metadata is refused before any DDL, never rewritten: ${label}`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(ddl);
      const before = {
        columns: await columnMetadata(fixture.db, CATALOG),
        indexes: await indexMetadata(fixture.db, CATALOG),
        rows: await rowsOf(fixture.db),
      };
      const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
      expect(refusal, "the preflight refuses before any write").toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(String(refusal?.sqlMessage)).toContain(name);
      expect(await columnMetadata(fixture.db, CATALOG), "no column is added when the preflight refuses").toEqual(before.columns);
      expect(await indexMetadata(fixture.db, CATALOG), "no index is added when the preflight refuses").toEqual(before.indexes);
      expect(await rowsOf(fixture.db), "no row changes").toEqual(before.rows);
    });
  });
}

test("a missing catalogJobs table is refused before any DDL and creates nothing", async () => {
  await withDatabase(async fixture => {
    const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
    expect(refusal).toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
    expect(String(refusal?.sqlMessage)).toContain("catalog_jobs_search_table_mismatch");
    expect(await tableNames(fixture.db)).toEqual([]);
  }, { prepare: false });
});

test("a non-InnoDB catalogJobs table is refused before any DDL", async () => {
  await withDatabase(async fixture => {
    await fixture.db.query(
      "CREATE TABLE `catalogJobs` (`id` int NOT NULL AUTO_INCREMENT, `title` varchar(300) NOT NULL, PRIMARY KEY (`id`)) ENGINE=MyISAM DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
    );
    const before = await columnMetadata(fixture.db, CATALOG);
    const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
    expect(refusal).toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
    expect(String(refusal?.sqlMessage)).toContain("catalog_jobs_search_table_mismatch");
    expect(await columnMetadata(fixture.db, CATALOG)).toEqual(before);
  }, { prepare: false });
});
