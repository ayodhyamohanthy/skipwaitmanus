import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SUPPLY_REWARD_V2_ENABLED, supplyRewardStatusSchema } from "../shared/supplyReward";

const source = () => readFileSync(new URL("../drizzle/deploy/0141_supply_reward_grants.sql", import.meta.url), "utf8");
const compact = (text: string) => text.replace(/--.*$/gm, "").replaceAll("`", "").replace(/\s+/g, " ").trim();

describe("supply reward SQL-first storage", () => {
  it("creates only the empty additive table; the release switch is on in its own row", () => {
    const sql = compact(source());
    expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(1);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS supplyRewardGrants (");
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|TRUNCATE)\s+(?:INTO|TABLE|FROM|supplyRewardGrants)\b/i);
    expect(SUPPLY_REWARD_V2_ENABLED).toBe(true);
  });

  it("pins every field, signed identity, default, nullable receipt and millisecond date", () => {
    const sql = compact(source());
    for (const name of ["id", "inviterCanonicalPersonId", "inviterUserId", "joinerCanonicalPersonId", "joinerUserId", "invitationId"]) {
      expect(sql).toContain(`${name} INT NOT NULL`);
    }
    expect(sql).toContain("id INT NOT NULL AUTO_INCREMENT");
    for (const name of ["companyKey", "companyDomain"]) {
      expect(sql).toContain(`${name} VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`);
    }
    expect(sql).toContain(`status ENUM(${supplyRewardStatusSchema.options.map(value => `'${value}'`).join(",")}) NOT NULL DEFAULT 'pending_first_decision'`);
    expect(sql).toContain("grantedMonthKey VARCHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL");
    expect(sql).toContain("unitsGranted INT NOT NULL DEFAULT 3");
    expect(sql).toContain("unitsRemaining INT NOT NULL DEFAULT 0");
    expect(sql).toContain("unlockTransitionEventId INT NULL");
    for (const name of ["unlockedAt", "expiresAt"]) expect(sql).toContain(`${name} DATETIME(3) NULL`);
    expect(sql).toContain("createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)");
    expect(sql).toContain("updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)");
  });

  it("independently fences companies, joiners and invitation replay with bounded named keys", () => {
    const sql = compact(source());
    for (const columns of ["inviterCanonicalPersonId, companyKey", "joinerCanonicalPersonId", "invitationId"]) {
      expect(sql).toMatch(new RegExp(`UNIQUE KEY [a-z_]+ \\(${columns}\\)`));
    }
    expect(sql).toContain("KEY supply_reward_available_idx (inviterCanonicalPersonId, status, expiresAt)");
    expect(sql).toContain("KEY supply_reward_month_idx (inviterCanonicalPersonId, grantedMonthKey)");
    for (const [name, column, table] of [
      ["inviter_person", "inviterCanonicalPersonId", "canonicalPeople"],
      ["inviter_user", "inviterUserId", "users"],
      ["joiner_person", "joinerCanonicalPersonId", "canonicalPeople"],
      ["joiner_user", "joinerUserId", "users"],
      ["invitation", "invitationId", "companyCoverageInvitations"],
    ]) expect(sql).toContain(`CONSTRAINT supply_reward_${name}_fk FOREIGN KEY (${column}) REFERENCES ${table} (id) ON DELETE CASCADE ON UPDATE RESTRICT`);
    expect(sql.match(/FOREIGN KEY \(/g)).toHaveLength(5);
    expect(sql).not.toMatch(/FOREIGN KEY \(unlockTransitionEventId\)/);
    for (const name of sql.matchAll(/(?:CONSTRAINT|KEY) (supply_reward_\w+)/g)) expect(name[1].length).toBeLessThanOrEqual(64);
  });

  it("checks complete existing definitions before CREATE and refuses drift without repairs", () => {
    const sql = compact(source());
    for (const table of ["TABLES", "COLUMNS", "STATISTICS", "KEY_COLUMN_USAGE", "REFERENTIAL_CONSTRAINTS", "TABLE_CONSTRAINTS"]) {
      expect(sql).toContain(`information_schema.${table}`);
    }
    expect(sql).toContain("COALESCE(@supply_reward_valid, 0)");
    expect(sql).toContain("JSON_EXTRACT(''supplyRewardGrants incompatible with D-473''");
    expect(sql.indexOf("EXECUTE supply_reward_stmt")).toBeLessThan(sql.indexOf("CREATE TABLE IF NOT EXISTS"));
    expect(sql).toContain("SUB_PART IS NULL");
    expect(sql).toContain("IS_VISIBLE = 'YES'");
  });
});
