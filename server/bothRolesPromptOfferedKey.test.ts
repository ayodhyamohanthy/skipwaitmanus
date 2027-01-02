// BOTH-ROLES-OFFERED-UNIQUE (1 Jan 2027): the offered receipt's uniqueness is a database constraint, not a rule the
// write path is trusted to keep. These pin the four things that make that true: the key's shape, the column and the
// unique index in the schema, the guarded migration that puts them in a real database, and the insert that turns a
// second offer into a no-op instead of an error.
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, expect, it } from "vitest";
import { operationalActivityLogs } from "../drizzle/schema";
import { BOTH_ROLES_PROMPT_OFFERED_ACTION, bothRolesOfferedActiveKey } from "../shared/bothRolesPrompt";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const compact = (text: string) => text.replace(/--.*$/gm, "").replaceAll("`", "").replace(/\s+/g, " ").trim();

describe("the offered receipt's person key", () => {
  it("is one key for every account of one canonical person, and a different key for another person", () => {
    const person = { personId: 42, userIds: [7, 8] };
    expect(bothRolesOfferedActiveKey(person)).toBe(`${BOTH_ROLES_PROMPT_OFFERED_ACTION}:person:42`);
    // The whole point: whichever account writes, the key is the person's, so the second write cannot land.
    expect(bothRolesOfferedActiveKey({ personId: 42, userIds: [8] })).toBe(bothRolesOfferedActiveKey(person));
    expect(bothRolesOfferedActiveKey({ personId: 43, userIds: [9] })).not.toBe(bothRolesOfferedActiveKey(person));
  });

  it("falls back to the account when the person has no canonical identity yet", () => {
    expect(bothRolesOfferedActiveKey({ personId: null, userIds: [7] })).toBe(`${BOTH_ROLES_PROMPT_OFFERED_ACTION}:user:7`);
    expect(bothRolesOfferedActiveKey({ personId: null, userIds: [8] })).not.toBe(bothRolesOfferedActiveKey({ personId: null, userIds: [7] }));
  });

  it("is null when there is no person and no account, and never longer than the column", () => {
    expect(bothRolesOfferedActiveKey({ personId: null, userIds: [] })).toBeNull();
    // int ids max out at 10 digits; the column is varchar(80) and the longest shape must fit with room.
    const longest = bothRolesOfferedActiveKey({ personId: 2_147_483_647, userIds: [] });
    expect(longest).not.toBeNull();
    expect((longest ?? "").length).toBeLessThanOrEqual(80);
    expect(longest?.startsWith(BOTH_ROLES_PROMPT_OFFERED_ACTION)).toBe(true);
  });
});

describe("the column and the index that enforce it", () => {
  it("declares a nullable activeKey with a unique index on operationalActivityLogs", () => {
    const text = compact(source("../drizzle/schema.ts"));
    expect(text).toContain('export const operationalActivityLogs = mysqlTable("operationalActivityLogs"');
    // Anchored to this table's own column order (activeKey sits before metadata), so the same declaration in
    // privacyRequests cannot satisfy the assertion.
    expect(text).toContain('activeKey: varchar("activeKey", { length: 80 }), metadata: text("metadata")');
    expect(text).toContain('uniqueIndex("operational_activity_active_key_unique").on(table.activeKey)');
    // The three plain indexes the table already had must survive: this change adds, it does not replace.
    expect(text).toContain('index("operational_activity_created_idx").on(table.createdAt)');
    expect(text).toContain('index("operational_activity_actor_idx").on(table.actorUserId)');
    expect(text).toContain('index("operational_activity_action_idx").on(table.action)');
  });

  it("adds it through a guarded, additive deploy migration that changes no rows", () => {
    const sql = compact(source("../drizzle/deploy/0198_operational_activity_offered_unique_key.sql"));
    expect(sql).toContain("ALTER TABLE operationalActivityLogs ADD COLUMN activeKey varchar(80) NULL");
    expect(sql).toContain("ALTER TABLE operationalActivityLogs ADD UNIQUE INDEX operational_activity_active_key_unique (activeKey)");
    // Guarded on information_schema, so a re-run is a no-op rather than an error.
    expect(sql.match(/information_schema\.COLUMNS/g)).toHaveLength(2);
    expect(sql.match(/information_schema\.STATISTICS/g)).toHaveLength(1);
    // Storage only: no row is read, written or removed, and no other table is touched.
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|TRUNCATE)\b/i);
    expect(sql.match(/ALTER TABLE/g)).toHaveLength(2);
    expect(sql).not.toMatch(/ALTER TABLE (?!operationalActivityLogs)/);
  });
});

describe("the write that can no longer double-count", () => {
  it("sets the key and turns a duplicate into a no-op rather than an error", () => {
    const adapter = source("./bothRolesPromptStore.ts");
    expect(adapter).toContain("const activeKey = bothRolesOfferedActiveKey(scope);");
    expect(adapter).toContain(".onDuplicateKeyUpdate({ set: { activeKey: sql`${operationalActivityLogs.activeKey}` } })");
    // The key rides the offered insert only. The dismissal receipts keep their own replay read and no key.
    expect(adapter.match(/activeKey,/g)).toHaveLength(1);
  });

  it("renders ON DUPLICATE KEY UPDATE for that insert on this drizzle version", () => {
    // The idiom is only a no-op if drizzle emits the clause; a plain insert would raise a duplicate-key error the
    // caller has to interpret, which is the thing this change exists to remove.
    const sql = drizzle.mock().insert(operationalActivityLogs).values({
      actorUserId: 7, action: BOTH_ROLES_PROMPT_OFFERED_ACTION, outcome: "success", resourceType: "both_roles_prompt",
      resourceId: "person:42", activeKey: `${BOTH_ROLES_PROMPT_OFFERED_ACTION}:person:42`, metadata: "{}",
    }).onDuplicateKeyUpdate({ set: { activeKey: operationalActivityLogs.activeKey } }).toSQL();
    expect(sql.sql.toLowerCase()).toContain("on duplicate key update");
    expect(sql.sql.toLowerCase()).toContain("activekey");
  });
});
