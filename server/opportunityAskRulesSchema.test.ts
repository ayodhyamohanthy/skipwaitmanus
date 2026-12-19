// RULES-schema (D-517): the Drizzle model and the boot reconcile describe exactly the additive DDL
// blueprint RULES-migration copies. Every expectation below is derived from that shared blueprint
// string, never restated as a fixture, so schema and migration cannot drift apart silently.
import { is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, expectTypeOf, it } from "vitest";
import { companyOpportunities, referralRequests } from "../drizzle/schema";
import {
  OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT,
  type OpportunityAskRuleAnswers,
  type OpportunityAskRules,
} from "../shared/opportunityAskRules";
import { DESIRED_COLUMNS, DESIRED_INDEXES } from "./schemaReconcile";

const dialect = new MySqlDialect();
const tables = { companyOpportunities, referralRequests } as const;

type BlueprintColumn = { table: string; column: string; type: string };
type BlueprintIndex = { table: string; name: string; columns: string[] };

/** Reads the three additive ALTER statements the migration must copy verbatim. */
function parseBlueprint(text: string): { columns: BlueprintColumn[]; indexes: BlueprintIndex[] } {
  const columns: BlueprintColumn[] = [], indexes: BlueprintIndex[] = [];
  for (const statement of text.split("\n")) {
    const table = /^ALTER TABLE `(\w+)`/.exec(statement)?.[1];
    if (!table) throw new Error(`Unexpected blueprint statement: ${statement}`);
    for (const match of statement.matchAll(/ADD COLUMN `(\w+)` (JSON|VARCHAR\(\d+\)|TINYINT) NULL/g)) {
      if (!match[1] || !match[2]) throw new Error(`Malformed blueprint column: ${statement}`);
      columns.push({ table, column: match[1], type: match[2] });
    }
    for (const match of statement.matchAll(/ADD UNIQUE KEY `(\w+)` \(([^)]+)\)/g)) {
      if (!match[1] || !match[2]) throw new Error(`Malformed blueprint index: ${statement}`);
      indexes.push({ table, name: match[1], columns: match[2].split(",").map(column => column.trim().replaceAll("`", "")) });
    }
  }
  return { columns, indexes };
}

const blueprint = parseBlueprint(OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT);

describe("RULES-schema Drizzle model matches the shared additive DDL blueprint", () => {
  it("reads all five additive columns and the one unique key from the blueprint itself", () => {
    expect(blueprint.columns).toEqual([
      { table: "companyOpportunities", column: "askRules", type: "JSON" },
      { table: "companyOpportunities", column: "askRulesVersion", type: "VARCHAR(64)" },
      { table: "referralRequests", column: "askRulesVersion", type: "VARCHAR(64)" },
      { table: "referralRequests", column: "askRuleAnswers", type: "JSON" },
      { table: "referralRequests", column: "declineRuleIndex", type: "TINYINT" },
    ]);
    expect(blueprint.indexes).toEqual([
      { table: "referralRequests", name: "referral_requests_opportunity_seeker_unique", columns: ["opportunityId", "jobSeekerId"] },
    ]);
  });

  it.each(blueprint.columns.map(column => [`${column.table}.${column.column}`, column] as const))(
    "%s is the exact nullable column the migration adds, with no default of its own", (_label, expected) => {
      const config = getTableConfig(tables[expected.table as keyof typeof tables]);
      const column = config.columns.find(item => item.name === expected.column);
      if (!column) throw new Error(`Missing column ${expected.table}.${expected.column}`);
      expect(column.getSQLType().toLowerCase()).toBe(expected.type.toLowerCase());
      expect(column.notNull).toBe(false);
      expect(column.hasDefault).toBe(false);
      expect(column.default).toBeUndefined();
      expect(column.defaultFn).toBeUndefined();
      expect(column.onUpdateFn).toBeUndefined();
      expect(column.generated).toBeUndefined();
      expect(DESIRED_COLUMNS).toContainEqual({ table: expected.table, column: expected.column, definition: `${expected.type} NULL` });
    });

  it.each(blueprint.indexes.map(index => [`${index.table}.${index.name}`, index] as const))(
    "%s is the exact unique index the migration adds, in blueprint column order", (_label, expected) => {
      const config = getTableConfig(tables[expected.table as keyof typeof tables]);
      const index = config.indexes.find(item => item.config.name === expected.name);
      if (!index) throw new Error(`Missing index ${expected.table}.${expected.name}`);
      expect(index.config.unique).toBe(true);
      const columns = index.config.columns.map(column => {
        if (!is(column, MySqlColumn)) throw new Error("Expected ordinary column index");
        return column.name;
      });
      expect(columns).toEqual(expected.columns);
      expect(DESIRED_INDEXES).toContainEqual({
        table: expected.table, name: expected.name, columns: expected.columns.map(column => `\`${column}\``).join(","),
      });
    });

  it("keeps the reconcile lists free of duplicate or non-unique declarations for the same key", () => {
    const declared = DESIRED_INDEXES.filter(index => index.table === "referralRequests"
      && (index.name === "referral_requests_opportunity_seeker_unique" || index.columns === "`opportunityId`,`jobSeekerId`"));
    expect(declared).toEqual([{ table: "referralRequests", name: "referral_requests_opportunity_seeker_unique", columns: "`opportunityId`,`jobSeekerId`" }]);
    expect(declared[0]?.nonUnique).toBeUndefined();
    for (const expected of blueprint.columns) {
      expect(DESIRED_COLUMNS.filter(item => item.table === expected.table && item.column === expected.column)).toHaveLength(1);
    }
  });

  it("types the stored rules, rules version and answers for the rows the later rows read", () => {
    expectTypeOf<typeof companyOpportunities.$inferSelect.askRules>().toEqualTypeOf<OpportunityAskRules | null>();
    expectTypeOf<typeof companyOpportunities.$inferSelect.askRulesVersion>().toEqualTypeOf<string | null>();
    expectTypeOf<typeof referralRequests.$inferSelect.askRulesVersion>().toEqualTypeOf<string | null>();
    expectTypeOf<typeof referralRequests.$inferSelect.askRuleAnswers>().toEqualTypeOf<OpportunityAskRuleAnswers | null>();
    expectTypeOf<typeof referralRequests.$inferSelect.declineRuleIndex>().toEqualTypeOf<number | null>();
  });

  it("keeps existing posts and asks writable without naming any new column", () => {
    const expiresAt = new Date("2027-01-14T00:00:00.000Z");
    const post = drizzle.mock().insert(companyOpportunities).values({
      ownerId: 7, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Backend engineer", expiresAt,
    }).toSQL();
    expect(post.params).toEqual([7, "example.com", "hiring_now", "Backend engineer", "2027-01-14 00:00:00.000"]);
    expect(post.sql).toContain("`askRules`, `askRulesVersion`");
    const ask = drizzle.mock().insert(referralRequests).values({
      jobId: 11, jobSeekerId: 13, personalPitch: "I ship payments systems.",
    }).toSQL();
    expect(ask.params).toEqual([11, 13, "I ship payments systems."]);
    expect(ask.sql).toContain("`askRulesVersion`, `askRuleAnswers`, `declineRuleIndex`");
  });

  it("round-trips stored rule JSON as given and a null decline index as SQL NULL", () => {
    const rules: OpportunityAskRules = [{ kind: "check", text: "Meet every must-have in the job post" }];
    const answers: OpportunityAskRuleAnswers = [{ kind: "check", met: true }];
    const post = drizzle.mock().insert(companyOpportunities).values({
      ownerId: 7, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Backend engineer",
      expiresAt: new Date("2027-01-14T00:00:00.000Z"), askRules: rules, askRulesVersion: "0123456789abcdef",
    }).toSQL();
    expect(post.params).toContain(JSON.stringify(rules));
    expect(post.params).toContain("0123456789abcdef");
    const ask = drizzle.mock().insert(referralRequests).values({
      jobId: 11, jobSeekerId: 13, personalPitch: "I ship payments systems.", askRuleAnswers: answers,
      askRulesVersion: "0123456789abcdef", declineRuleIndex: null,
    }).toSQL();
    expect(ask.params).toContain(JSON.stringify(answers));
    expect(ask.params).toContain("0123456789abcdef");
    expect(ask.params).toContain(null);
  });

  it("declares no SQL default expression, so no column can hide stale rules behind a default", () => {
    for (const expected of blueprint.columns) {
      const config = getTableConfig(tables[expected.table as keyof typeof tables]);
      const column = config.columns.find(item => item.name === expected.column);
      if (!column) throw new Error(`Missing column ${expected.table}.${expected.column}`);
      const value = column.default === undefined ? undefined : is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql : String(column.default);
      expect(value).toBeUndefined();
    }
  });
});
