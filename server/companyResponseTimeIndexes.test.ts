import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESIRED_INDEXES } from "./schemaReconcile";
import { COMPANY_RESPONSE_TIME_ENABLED } from "../shared/companyResponseTime";

const migration = () => readFileSync(new URL("../drizzle/deploy/0166_company_response_time_indexes.sql", import.meta.url), "utf8");
const schema = () => readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
const compact = (text: string) => text.replace(/--.*$/gm, "").replaceAll("`", "").replace(/\s+/g, " ").trim();

describe("company response time index migration (SEEKER-wait-index-migration)", () => {
  it("reserves 0166 as the next free deploy number and adds only two guarded indexes", () => {
    const migrations = readdirSync(new URL("../drizzle/deploy/", import.meta.url)).filter(name => /^\d{4}_.*\.sql$/.test(name)).sort();
    expect(migrations.filter(name => name.startsWith("0166_"))).toEqual(["0166_company_response_time_indexes.sql"]);
    const position = migrations.indexOf("0166_company_response_time_indexes.sql");
    expect(position).toBeGreaterThan(0);
    expect(migrations.filter(name => name < "0166_")).toHaveLength(position);
    const sql = compact(migration());
    expect(sql.match(/ALTER TABLE/g)).toHaveLength(2);
    expect(sql.match(/information_schema\.STATISTICS/g)).toHaveLength(2);
    expect(sql.match(/SELECT 1/g)).toHaveLength(2);
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|TRUNCATE|CREATE TABLE|ADD COLUMN)\b/i);
    expect(sql).not.toMatch(/COVERING|FORCE INDEX|USE INDEX|IGNORE INDEX/i);
  });

  it("creates the visibility-leading request index and the action/time-leading event index", () => {
    const sql = compact(migration());
    expect(sql).toContain("ALTER TABLE referralRequests ADD INDEX referral_requests_coverage_visible_idx (coverageVisibleAt, id)");
    expect(sql).toContain("ALTER TABLE referralTransitionEvents ADD INDEX referral_transition_action_created_idx (action, createdAt, referralRequestId)");
    expect(sql).toContain("TABLE_NAME = 'referralRequests' AND INDEX_NAME = 'referral_requests_coverage_visible_idx'");
    expect(sql).toContain("TABLE_NAME = 'referralTransitionEvents' AND INDEX_NAME = 'referral_transition_action_created_idx'");
    expect(sql).not.toContain("referral_requests_coverage_held_idx");
    expect(sql).not.toContain("referral_transition_operation_unique");
  });

  it("keeps both Drizzle schema and schemaReconcile mirrors exact and additive", () => {
    const text = compact(schema());
    expect(text).toContain('index("referral_requests_coverage_held_idx").on(table.coverageHeldAt), index("referral_requests_coverage_visible_idx").on(table.coverageVisibleAt, table.id)');
    expect(text).toContain('uniqueIndex("referral_transition_revision_unique").on(table.referralRequestId, table.resultingRevision), index("referral_transition_action_created_idx").on(table.action, table.createdAt, table.referralRequestId)');
    expect(DESIRED_INDEXES.filter(index => index.table === "referralRequests").map(index => index.name)).toContain("referral_requests_coverage_visible_idx");
    expect(DESIRED_INDEXES.filter(index => index.table === "referralTransitionEvents").map(index => index.name)).toContain("referral_transition_action_created_idx");
    expect(DESIRED_INDEXES).toContainEqual({ table: "referralRequests", name: "referral_requests_coverage_visible_idx", columns: "`coverageVisibleAt`,`id`", nonUnique: true });
    expect(DESIRED_INDEXES).toContainEqual({ table: "referralTransitionEvents", name: "referral_transition_action_created_idx", columns: "`action`,`createdAt`,`referralRequestId`", nonUnique: true });
    expect(COMPANY_RESPONSE_TIME_ENABLED).toBe(false);
  });
});
