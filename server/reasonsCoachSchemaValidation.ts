import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { REASONS_COACH_ENABLED, reasonsCoachControlSchema } from "../shared/reasonsCoach";
import { REASONS_COACH_STORAGE } from "../shared/reasonsCoachBudget";

interface ReasonsCoachSchemaReader { execute(query: SQL): Promise<readonly [object, object]> }
const integer = z.union([z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER))]);
const environmentRow = z.strictObject({ schemaName: z.string().min(1), lowerCaseTableNames: integer, foreignKeyChecks: integer, uniqueChecks: integer });
const tableRow = z.strictObject({ TABLE_NAME: z.string(), ENGINE: z.string().nullable(), TABLE_TYPE: z.string(), TABLE_COLLATION: z.string().nullable(), CREATE_OPTIONS: z.string() });
const columnRow = z.strictObject({ TABLE_NAME: z.string(), COLUMN_NAME: z.string(), COLUMN_TYPE: z.string(), IS_NULLABLE: z.enum(["YES", "NO"]),
  COLUMN_DEFAULT: z.union([z.string(), z.number().finite().transform(String)]).nullable(), EXTRA: z.string(), ORDINAL_POSITION: integer,
  DATETIME_PRECISION: integer.nullable(), CHARACTER_SET_NAME: z.string().nullable(), COLLATION_NAME: z.string().nullable(), GENERATION_EXPRESSION: z.string() });
const indexRow = z.strictObject({ TABLE_NAME: z.string(), INDEX_NAME: z.string(), COLUMN_NAME: z.string().nullable(), SEQ_IN_INDEX: integer,
  NON_UNIQUE: integer, SUB_PART: integer.nullable(), INDEX_TYPE: z.string(), COLLATION: z.string().nullable(), IS_VISIBLE: z.string(), EXPRESSION: z.string().nullable() });
const foreignKeyRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), COLUMN_NAME: z.string(), REFERENCED_TABLE_NAME: z.string(),
  REFERENCED_COLUMN_NAME: z.string(), ORDINAL_POSITION: integer, DELETE_RULE: z.string(), UPDATE_RULE: z.string(), MATCH_OPTION: z.string(),
  REFERENCED_TABLE_SCHEMA: z.string(), UNIQUE_CONSTRAINT_SCHEMA: z.string(), UNIQUE_CONSTRAINT_NAME: z.string(), POSITION_IN_UNIQUE_CONSTRAINT: integer });
const constraintRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), CONSTRAINT_TYPE: z.string(), ENFORCED: z.enum(["YES", "NO"]) });
const checkRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), CHECK_CLAUSE: z.string() });
const controlRow = z.strictObject({ id: z.number().int(), enabled: z.union([z.literal(0), z.literal(1)]).transform(value => value === 1),
  activePoolId: z.string().nullable(), policyRevision: z.number().int(), rootKeyCheck: z.string().nullable(), highWaterAt: z.string().nullable() }).pipe(reasonsCoachControlSchema);
const triggerRow = z.strictObject({ EVENT_OBJECT_TABLE: z.string(), TRIGGER_NAME: z.string() });
const partitionRow = z.strictObject({ TABLE_NAME: z.string(), PARTITION_NAME: z.string().nullable(), SUBPARTITION_NAME: z.string().nullable() });

// Byte-exact MySQL 8 canonical forms independently fixed by immutable migration 0138.
// A representation change refuses readiness for review; grouping/literals never flatten.
const principalCheck = "(regexp_like(`principal`,_utf8mb4\\'^(person|account):[1-9][0-9]{0,9}$\\',_utf8mb4\\'c\\') and (ascii(right(`principal`,1)) between 48 and 57) and (cast(substring_index(`principal`,_utf8mb4\\':\\',-(1)) as unsigned) <= 2147483647))";
export const REASONS_COACH_CANONICAL_CHECKS: Readonly<Record<string, string>> = {
  coach_control_singleton_ck: "(`id` = 1)",
  coach_control_enabled_ck: "(`enabled` in (0,1))",
  coach_control_binding_ck: "(((`enabled` = 0) and (`activePoolId` is null) and (`policyRevision` = 0) and (`rootKeyCheck` is null) and (`highWaterAt` is null)) or ((`activePoolId` is not null) and (`policyRevision` > 0) and (`rootKeyCheck` is not null) and (`highWaterAt` is not null)))",
  coach_pool_spent_ck: "(`consumedMicros` <= `lifetimeCeilingMicros`)",
  coach_pool_authorized_ck: "((`state` <> _utf8mb4\\'authorized\\') or ((`policyRevision` > 0) and (`policyJson` is not null) and (`fundingEvidenceRef` is not null) and (`hardStopEvidenceRef` is not null) and (`expiresAt` is not null)))",
  coach_pool_policy_ck: "((`policyJson` is null) or (json_type(`policyJson`) = _utf8mb4\\'OBJECT\\'))",
  coach_global_count_ck: "(`requestCount` <= 200)",
  coach_global_spent_ck: "(`consumedMicros` <= `ceilingMicros`)",
  coach_user_count_ck: "(`requestCount` <= 5)",
  coach_user_principal_ck: principalCheck,
  coach_receipt_principal_ck: principalCheck,
  coach_receipt_version_ck: "((`inputVersion` = 1) and (`hmacVersion` = 1) and (`policyRevision` > 0) and (`accountId` > 0))",
  coach_receipt_day_ck: "(cast(`reservedAt` as date) = `dayUtc`)",
  coach_receipt_time_ck: "(((`dispatchedAt` is null) or (`dispatchedAt` >= `reservedAt`)) and ((`completedAt` is null) or (`completedAt` >= coalesce(`dispatchedAt`,`reservedAt`))))",
  coach_receipt_state_ck: "(((`state` = _utf8mb4\\'reserved\\') and (`completedAt` is null)) or ((`state` in (_utf8mb4\\'succeeded\\',_utf8mb4\\'failed\\')) and (`dispatchedAt` is not null) and (`completedAt` is not null)) or (`state` = _utf8mb4\\'unknown\\'))",
};

export const REASONS_COACH_SCHEMA = Object.entries(REASONS_COACH_STORAGE.tables).map(([name, table]) => ({ name, ...table,
  columnMetadata: Object.entries(table.columns).map(([name, definition], position) => {
    const match = /^(.*?) (NOT NULL|NULL)(?: DEFAULT (NULL|'[^']*'|\d+))?$/.exec(definition);
    if (!match?.[1] || !match[2]) throw new Error("Invalid coach column manifest");
    const fullType = match[1], textual = /^(char|varchar|enum)\(/.test(fullType), value = match[3];
    return { name, type: fullType.replace(/ CHARACTER SET ascii COLLATE ascii_bin$/, ""), nullable: match[2] === "NULL" ? "YES" : "NO",
      ordinal: position + 1, defaultValue: value === undefined || value === "NULL" ? null : value.replace(/^'|'$/g, ""),
      precision: fullType === "datetime(3)" ? 3 : null, charset: textual ? "ascii" : null, collation: textual ? "ascii_bin" : null };
  }),
}));
const tableNames = sql.join(REASONS_COACH_SCHEMA.map(table => sql`${table.name.toLowerCase()}`), sql`, `);

/** SELECT-only. An absent dark installation is optional; partial/drifted storage is not healthy.
 * Never seeds or repairs control, changes counters, or issues DDL. Store calls with enabled=true. */
export async function validateReasonsCoachSchema(db: ReasonsCoachSchemaReader, enabled: boolean = REASONS_COACH_ENABLED): Promise<Array<{ key: string; ok: boolean }>> {
  const [rawTables] = await db.execute(sql`SELECT TABLE_NAME,ENGINE,TABLE_TYPE,TABLE_COLLATION,CREATE_OPTIONS FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${tableNames})`);
  const tables = z.array(tableRow).max(5).parse(rawTables);
  if (!enabled && tables.length === 0) return [];
  const [rawEnvironment] = await db.execute(sql`SELECT DATABASE() AS schemaName,@@lower_case_table_names AS lowerCaseTableNames,@@foreign_key_checks AS foreignKeyChecks,@@unique_checks AS uniqueChecks`);
  const environment = z.array(environmentRow).length(1).parse(rawEnvironment)[0];
  if (!environment) throw new Error("Coach metadata environment missing");
  const sameTable = (left: string, right: string) => environment.lowerCaseTableNames === 0 ? left === right : left.toLowerCase() === right.toLowerCase();
  const [rawColumns] = await db.execute(sql`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,ORDINAL_POSITION,DATETIME_PRECISION,CHARACTER_SET_NAME,COLLATION_NAME,GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${tableNames})`);
  const columns = z.array(columnRow).max(128).parse(rawColumns);
  const [rawIndexes] = await db.execute(sql`SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART,INDEX_TYPE,COLLATION,IS_VISIBLE,EXPRESSION FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${tableNames})`);
  const indexes = z.array(indexRow).max(64).parse(rawIndexes);
  const [rawForeignKeys] = await db.execute(sql`SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,k.ORDINAL_POSITION,k.REFERENCED_TABLE_SCHEMA,k.POSITION_IN_UNIQUE_CONSTRAINT,r.DELETE_RULE,r.UPDATE_RULE,r.MATCH_OPTION,r.UNIQUE_CONSTRAINT_SCHEMA,r.UNIQUE_CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND LOWER(k.TABLE_NAME) IN (${tableNames}) AND k.REFERENCED_TABLE_NAME IS NOT NULL`);
  const foreignKeys = z.array(foreignKeyRow).max(16).parse(rawForeignKeys);
  const [rawConstraints] = await db.execute(sql`SELECT TABLE_NAME,CONSTRAINT_NAME,CONSTRAINT_TYPE,ENFORCED FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${tableNames})`);
  const constraints = z.array(constraintRow).max(64).parse(rawConstraints);
  const [rawChecks] = await db.execute(sql`SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND LOWER(t.TABLE_NAME) IN (${tableNames})`);
  const checkDefinitions = z.array(checkRow).max(32).parse(rawChecks);
  const [rawTriggers] = await db.execute(sql`SELECT EVENT_OBJECT_TABLE,TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND LOWER(EVENT_OBJECT_TABLE) IN (${tableNames})`);
  const triggers = z.array(triggerRow).max(64).parse(rawTriggers);
  const [rawPartitions] = await db.execute(sql`SELECT TABLE_NAME,PARTITION_NAME,SUBPARTITION_NAME FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${tableNames}) AND (PARTITION_NAME IS NOT NULL OR SUBPARTITION_NAME IS NOT NULL)`);
  const partitions = z.array(partitionRow).max(64).parse(rawPartitions);
  const results = [{ key: "definition:reasonsCoach.environment", ok: [0, 1, 2].includes(environment.lowerCaseTableNames) && environment.foreignKeyChecks === 1 && environment.uniqueChecks === 1 }];
  results.push({ key: "definition:reasonsCoach.sideEffects", ok: triggers.length === 0 && partitions.length === 0 });
  for (const table of REASONS_COACH_SCHEMA) {
    const belongs = (row: { TABLE_NAME: string }) => sameTable(row.TABLE_NAME, table.name);
    const actualTables = tables.filter(belongs), actual = actualTables[0];
    results.push({ key: `table:${table.name}`, ok: actualTables.length === 1 && actual !== undefined && actual.ENGINE === "InnoDB"
      && actual.TABLE_TYPE === "BASE TABLE" && actual.TABLE_COLLATION === "ascii_bin" && actual.CREATE_OPTIONS === "" });
    const actualColumns = columns.filter(belongs);
    results.push({ key: `definition:${table.name}.columns`, ok: actualColumns.length === table.columnMetadata.length });
    for (const column of table.columnMetadata) {
      const matching = actualColumns.filter(row => row.COLUMN_NAME === column.name), row = matching[0];
      results.push({ key: `definition:${table.name}.${column.name}`, ok: matching.length === 1 && row !== undefined && row.COLUMN_TYPE === column.type
        && row.IS_NULLABLE === column.nullable && row.COLUMN_DEFAULT === column.defaultValue && row.EXTRA === "" && row.GENERATION_EXPRESSION === ""
        && row.ORDINAL_POSITION === column.ordinal && row.DATETIME_PRECISION === column.precision && row.CHARACTER_SET_NAME === column.charset && row.COLLATION_NAME === column.collation });
    }
    const actualIndexes = indexes.filter(belongs);
    results.push({ key: `definition:${table.name}.indexes`, ok: actualIndexes.length === table.indexes.reduce((sum, index) => sum + index.columns.length, 0) });
    for (const index of table.indexes) {
      const rows = actualIndexes.filter(row => row.INDEX_NAME === index.name).sort((a, b) => a.SEQ_IN_INDEX - b.SEQ_IN_INDEX);
      results.push({ key: `definition:${table.name}.${index.name}`, ok: rows.length === index.columns.length && index.columns.every((column, position) => {
        const row = rows[position];
        return row !== undefined && row.SEQ_IN_INDEX === position + 1 && row.COLUMN_NAME === column && row.NON_UNIQUE === (index.unique ? 0 : 1)
          && row.SUB_PART === null && row.INDEX_TYPE === "BTREE" && row.COLLATION === "A" && row.IS_VISIBLE === "YES" && row.EXPRESSION === null;
      }) });
    }
    const actualForeignKeys = foreignKeys.filter(belongs);
    results.push({ key: `definition:${table.name}.foreignKeys`, ok: actualForeignKeys.length === table.foreignKeys.reduce((sum, key) => sum + key.columns.length, 0) });
    for (const key of table.foreignKeys) {
      const rows = actualForeignKeys.filter(row => row.CONSTRAINT_NAME === key.name).sort((a, b) => a.ORDINAL_POSITION - b.ORDINAL_POSITION);
      results.push({ key: `definition:${table.name}.${key.name}`, ok: rows.length === key.columns.length && key.columns.every((column, position) => {
        const row = rows[position];
        return row !== undefined && row.ORDINAL_POSITION === position + 1 && row.COLUMN_NAME === column && sameTable(row.REFERENCED_TABLE_NAME, key.table)
          && row.REFERENCED_COLUMN_NAME === key.references[position] && row.DELETE_RULE === key.onDelete && row.UPDATE_RULE === key.onUpdate && row.MATCH_OPTION === "NONE"
          && row.REFERENCED_TABLE_SCHEMA === environment.schemaName && row.UNIQUE_CONSTRAINT_SCHEMA === environment.schemaName
          && row.UNIQUE_CONSTRAINT_NAME === "PRIMARY" && row.POSITION_IN_UNIQUE_CONSTRAINT === position + 1;
      }) });
    }
    const expectedConstraints = [...table.indexes.filter(index => index.unique).map(index => ({ name: index.name, type: index.name === "PRIMARY" ? "PRIMARY KEY" : "UNIQUE" })),
      ...table.foreignKeys.map(key => ({ name: key.name, type: "FOREIGN KEY" })), ...Object.keys(table.checks).map(name => ({ name, type: "CHECK" }))];
    const actualConstraints = constraints.filter(belongs);
    results.push({ key: `definition:${table.name}.constraints`, ok: actualConstraints.length === expectedConstraints.length && expectedConstraints.every(expected => {
      const rows = actualConstraints.filter(row => row.CONSTRAINT_NAME === expected.name);
      return rows.length === 1 && rows[0]?.CONSTRAINT_TYPE === expected.type && rows[0].ENFORCED === "YES";
    }) });
    const actualChecks = checkDefinitions.filter(belongs);
    results.push({ key: `definition:${table.name}.checks`, ok: actualChecks.length === Object.keys(table.checks).length });
    for (const name of Object.keys(table.checks)) {
      const rows = actualChecks.filter(row => row.CONSTRAINT_NAME === name), expected = REASONS_COACH_CANONICAL_CHECKS[name];
      results.push({ key: `check:${table.name}.${name}`, ok: rows.length === 1 && expected !== undefined && rows[0]?.CHECK_CLAUSE === expected });
    }
  }
  // Do not query a missing/malformed table. A failed requirement already denies storage.
  if (results.some(result => !result.ok)) return results;
  const [rawControl] = await db.execute(sql`SELECT id,enabled,activePoolId,policyRevision,rootKeyCheck,CONCAT(DATE_FORMAT(highWaterAt,'%Y-%m-%dT%H:%i:%s.'),LEFT(DATE_FORMAT(highWaterAt,'%f'),3),'Z') AS highWaterAt FROM reasonsCoachControl LIMIT 2`);
  results.push({ key: "singleton:reasonsCoachControl", ok: z.array(controlRow).length(1).safeParse(rawControl).success });
  return results;
}
