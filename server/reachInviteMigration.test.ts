// REACH-invite-migration (D-450 (5), D-532): the static migration contract for the
// additive weekly invitation-arrival storage. The real-MySQL proof lives in
// e2e/reach-invite-migration.e2e.ts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { reachInviteArrivals, reachInviteChannelCoverage } from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";

const MIGRATION_PATH = join(__dirname, "..", "drizzle", "deploy", "0164_reach_invite_arrivals.sql");
const sql = readFileSync(MIGRATION_PATH, "utf8");
const withoutComments = sql.replace(/--.*$/gm, "");
const statements = new Map(withoutComments.split(";").map(text => text.trim()).filter(Boolean)
  .map(text => [text.match(/CREATE TABLE IF NOT EXISTS `(\w+)`/)?.[1] ?? "", text]));
const normalise = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();

const models: ReadonlyArray<[string, MySqlTable, Record<string, string>]> = [
  ["reachInviteArrivals", reachInviteArrivals, {
    canonicalPersonId: "int",
    channel: "varchar(32) CHARACTER SET ascii COLLATE ascii_bin",
    role: "varchar(16) CHARACTER SET ascii COLLATE ascii_bin",
    roleEvidence: "varchar(32) CHARACTER SET ascii COLLATE ascii_bin",
    arrivedAt: "datetime(3)",
  }],
  ["reachInviteChannelCoverage", reachInviteChannelCoverage, {
    channel: "varchar(32) CHARACTER SET ascii COLLATE ascii_bin",
    coveredFrom: "datetime(3)",
  }],
];

describe("REACH invite migration 0164", () => {
  it("is the one guarded, additive, non-destructive reach invite migration", () => {
    expect(MIGRATION_PATH).toMatch(/0164_reach_invite_arrivals\.sql$/);
    expect([...statements.keys()].sort()).toEqual(["reachInviteArrivals", "reachInviteChannelCoverage"]);
    for (const statement of statements.values()) {
      expect(statement).toMatch(/^CREATE TABLE IF NOT EXISTS/);
      expect(statement).toMatch(/ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin/);
    }
    expect(withoutComments).not.toMatch(/\b(?:DROP|ALTER|TRUNCATE|RENAME)\s+(?:TABLE|DATABASE|COLUMN|INDEX)\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bINSERT\s+INTO\b/i);
    expect(withoutComments).not.toMatch(/CURRENT_TIMESTAMP|\bNOW\s*\(/i);
  });

  it("declares only private canonical-arrival and coverage fields, with no contact or arbitrary text", () => {
    expect(getTableConfig(reachInviteArrivals).columns.map(column => column.name)).toEqual([
      "canonicalPersonId", "channel", "role", "roleEvidence", "arrivedAt",
    ]);
    expect(getTableConfig(reachInviteChannelCoverage).columns.map(column => column.name)).toEqual(["channel", "coveredFrom"]);
    for (const [name, table] of models.map(([name, value]) => [name, value] as const)) {
      for (const column of getTableConfig(table).columns) {
        expect(column.name, `${name}.${column.name}`).not.toMatch(/email|ip|query|token|text|metadata|url|agent|session|account|name|resume/i);
      }
    }
  });

  it.each(models)("%s declares exactly the migrated columns and types", (name, table, expected) => {
    const config = getTableConfig(table);
    expect(config.name).toBe(name);
    expect(Object.fromEntries(config.columns.map(column => [column.name, column.getSQLType()]))).toEqual(expected);
  });

  it("keys the canonical person once and keeps channel/role/evidence paired and case-exact", () => {
    const arrival = getTableConfig(reachInviteArrivals);
    const coverage = getTableConfig(reachInviteChannelCoverage);
    expect(arrival.primaryKeys.map(key => key.columns.map(column => column.name))).toEqual([["canonicalPersonId"]]);
    expect(coverage.primaryKeys.map(key => key.columns.map(column => column.name))).toEqual([["channel"]]);
    expect(arrival.foreignKeys.map(key => key.getName())).toEqual(["reach_invite_arrivals_person_fk"]);
    expect(coverage.foreignKeys).toEqual([]);
    expect(arrival.checks.map(check => check.name).sort()).toEqual([
      "reach_invite_arrivals_channel_ck", "reach_invite_arrivals_identity_ck", "reach_invite_arrivals_person_ck",
    ]);
    expect(coverage.checks.map(check => check.name)).toEqual(["reach_invite_channel_coverage_channel_ck"]);
    expect(withoutComments).toMatch(/reach_invite_arrivals_channel_arrived_idx/);
    expect(withoutComments).toMatch(/reach_invite_arrivals_arrived_person_idx/);
    expect(withoutComments).toMatch(/ON DELETE CASCADE ON UPDATE RESTRICT/);
  });

  it("matches the boot-readiness manifest exactly", () => {
    for (const [table, statement] of statements) {
      const desired = DESIRED_TABLES.find(item => item.table === table);
      expect(desired && normalise(desired.createSql), table).toBe(normalise(statement));
    }
    for (const [name, table] of models) {
      expect(DESIRED_COLUMNS.filter(item => item.table === name).map(item => item.column))
        .toEqual(getTableConfig(table).columns.map(column => column.name));
    }
    expect(DESIRED_INDEXES.filter(item => item.table === "reachInviteArrivals")).toEqual([
      { table: "reachInviteArrivals", name: "PRIMARY", columns: "`canonicalPersonId`" },
      { table: "reachInviteArrivals", name: "reach_invite_arrivals_channel_arrived_idx", columns: "`channel`,`arrivedAt`", nonUnique: true },
      { table: "reachInviteArrivals", name: "reach_invite_arrivals_arrived_person_idx", columns: "`arrivedAt`,`canonicalPersonId`", nonUnique: true },
    ]);
    expect(DESIRED_INDEXES.filter(item => item.table === "reachInviteChannelCoverage")).toEqual([
      { table: "reachInviteChannelCoverage", name: "PRIMARY", columns: "`channel`" },
    ]);
  });

  it("records its SHA-256 in the migration registry", () => {
    const checksum = createHash("sha256").update(sql).digest("hex");
    const kit = readFileSync(join(__dirname, "..", "docs", "KIT_V4_BUILD_PLAN.md"), "utf8");
    expect(kit).toContain(`0164 \`reach_invite_arrivals\``);
    expect(kit).toContain(checksum);
  });
});
