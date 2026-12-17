// REACH-backend (D-429): the drizzle models and boot readiness describe exactly the 0132 tables the
// production migration created, so schema-dependent code never runs against a different shape.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { reachCollectionDays, reachCompanyDays, reachDailySearchers, reachResolutionReceipts } from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const migration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0132_reach_telemetry.sql"), "utf8").replace(/--.*$/gm, "");
const statements = new Map(migration.split(";").map(text => text.trim()).filter(Boolean).map(text => [text.match(/CREATE TABLE IF NOT EXISTS `(\w+)`/)?.[1] ?? "", text]));
const normalise = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();

const models: ReadonlyArray<[string, MySqlTable, Record<string, string>]> = [
  ["reachCompanyDays", reachCompanyDays, {
    dayUtc: "date", companyKey: "varchar(266) CHARACTER SET ascii COLLATE ascii_bin",
    resolvedSearches: "bigint unsigned", reachableSearches: "bigint unsigned", presentUnavailableSearches: "bigint unsigned",
    noReferrerSearches: "bigint unsigned", unknownSearches: "bigint unsigned",
  }],
  ["reachResolutionReceipts", reachResolutionReceipts, {
    actionId: "char(36) CHARACTER SET ascii COLLATE ascii_bin", dayUtc: "date",
    companyKey: "varchar(266) CHARACTER SET ascii COLLATE ascii_bin",
    evidence: "enum('reachable','present_unavailable','none','unknown')", expiresAt: "datetime(3)",
  }],
  ["reachDailySearchers", reachDailySearchers, {
    dayUtc: "date", companyKey: "varchar(266) CHARACTER SET ascii COLLATE ascii_bin",
    searcherHash: "char(64) CHARACTER SET ascii COLLATE ascii_bin", hashKeyEpoch: "char(64) CHARACTER SET ascii COLLATE ascii_bin",
  }],
  ["reachCollectionDays", reachCollectionDays, {
    dayUtc: "date", hashKeyEpoch: "char(64) CHARACTER SET ascii COLLATE ascii_bin",
    distinctState: "enum('ok','unavailable')", startedAt: "datetime(3)",
  }],
];

describe("REACH drizzle models match migration 0132", () => {
  it.each(models)("%s declares exactly the migrated columns and types", (name, table, expected) => {
    const config = getTableConfig(table);
    expect(config.name).toBe(name);
    expect(Object.fromEntries(config.columns.map(column => [column.name, column.getSQLType()]))).toEqual(expected);
    expect(config.foreignKeys).toEqual([]);
    for (const column of config.columns) expect(column.name).not.toMatch(/user|person|account|query|email|ip|agent|session|metadata|url/i);
  });

  it("keys every table as the migration does", () => {
    const keys = (table: MySqlTable) => getTableConfig(table).primaryKeys.map(key => key.columns.map(column => column.name));
    expect(keys(reachCompanyDays)).toEqual([["dayUtc", "companyKey"]]);
    expect(keys(reachResolutionReceipts)).toEqual([["actionId"]]);
    expect(keys(reachDailySearchers)).toEqual([["dayUtc", "companyKey", "searcherHash"]]);
    expect(keys(reachCollectionDays)).toEqual([["dayUtc"]]);
    const nullable = (table: MySqlTable) => getTableConfig(table).columns.filter(column => !column.notNull).map(column => column.name);
    expect([reachCompanyDays, reachResolutionReceipts, reachDailySearchers].map(nullable)).toEqual([[], [], []]);
    expect(nullable(reachCollectionDays)).toEqual(["hashKeyEpoch"]);
    expect(getTableConfig(reachCompanyDays).checks.map(check => check.name).sort()).toEqual(["reach_company_days_category_sum_ck", "reach_company_days_counts_safe_ck"]);
  });
});

describe("REACH boot readiness", () => {
  it.each([...statements.keys()])("requires %s exactly as 0132 creates it", table => {
    const desired = DESIRED_TABLES.find(item => item.table === table);
    expect(desired && normalise(desired.createSql)).toBe(normalise(statements.get(table) ?? ""));
  });

  it("requires every column and key the store reads", () => {
    for (const [table, model] of models.map(([name, value]) => [name, value] as const)) {
      const columns = DESIRED_COLUMNS.filter(item => item.table === table).map(item => item.column);
      expect(columns).toEqual(getTableConfig(model).columns.map(column => column.name));
    }
    const indexes = DESIRED_INDEXES.filter(item => item.table.startsWith("reach"));
    expect(indexes).toEqual([
      { table: "reachCompanyDays", name: "PRIMARY", columns: "`dayUtc`,`companyKey`" },
      { table: "reachCompanyDays", name: "reach_company_days_company_day_idx", columns: "`companyKey`,`dayUtc`", nonUnique: true },
      { table: "reachResolutionReceipts", name: "PRIMARY", columns: "`actionId`" },
      { table: "reachResolutionReceipts", name: "reach_resolution_receipts_expiry_action_idx", columns: "`expiresAt`,`actionId`", nonUnique: true },
      { table: "reachDailySearchers", name: "PRIMARY", columns: "`dayUtc`,`companyKey`,`searcherHash`" },
      { table: "reachDailySearchers", name: "reach_daily_searchers_day_hash_idx", columns: "`dayUtc`,`searcherHash`", nonUnique: true },
      { table: "reachCollectionDays", name: "PRIMARY", columns: "`dayUtc`" },
      { table: "reachInviteArrivals", name: "PRIMARY", columns: "`canonicalPersonId`" },
      { table: "reachInviteArrivals", name: "reach_invite_arrivals_channel_arrived_idx", columns: "`channel`,`arrivedAt`", nonUnique: true },
      { table: "reachInviteArrivals", name: "reach_invite_arrivals_arrived_person_idx", columns: "`arrivedAt`,`canonicalPersonId`", nonUnique: true },
      { table: "reachInviteChannelCoverage", name: "PRIMARY", columns: "`channel`" },
    ]);
  });
});
