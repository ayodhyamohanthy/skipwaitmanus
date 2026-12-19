import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { groupPlanCheckExpression } from "./groupPlanCheckExpression";
import { GROUP_PLAN_SCHEMA, groupPlanSqlType } from "./groupPlanSchemaMetadata";

export interface GroupPlanSchemaReader { execute(query: SQL): Promise<readonly [object, object]> }
export interface GroupPlanSchemaCheck { key: string; ok: boolean }
const integer = z.union([z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^\d+$/).transform(Number).pipe(z.number().safe())]);
const tableRow = z.strictObject({ TABLE_NAME: z.string(), ENGINE: z.string().nullable(), TABLE_TYPE: z.string() });
const columnRow = z.strictObject({ TABLE_NAME: z.string(), COLUMN_NAME: z.string(), COLUMN_TYPE: z.string(),
  IS_NULLABLE: z.enum(["YES", "NO"]), COLUMN_DEFAULT: z.union([z.string(), z.number().finite().transform(String)]).nullable(),
  EXTRA: z.string(), ORDINAL_POSITION: integer, DATETIME_PRECISION: integer.nullable(),
  CHARACTER_SET_NAME: z.string().nullable(), COLLATION_NAME: z.string().nullable() });
const indexRow = z.strictObject({ TABLE_NAME: z.string(), INDEX_NAME: z.string(), COLUMN_NAME: z.string().nullable(),
  SEQ_IN_INDEX: integer, NON_UNIQUE: integer, SUB_PART: integer.nullable() });
const foreignKeyRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), COLUMN_NAME: z.string(),
  REFERENCED_TABLE_NAME: z.string(), REFERENCED_COLUMN_NAME: z.string(), ORDINAL_POSITION: integer,
  DELETE_RULE: z.string(), UPDATE_RULE: z.string() });
const checkRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), ENFORCED: z.enum(["YES", "NO"]), CHECK_CLAUSE: z.string() });
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
// In MySQL RESTRICT and NO ACTION both reject immediately (there is no deferred
// constraint mode); an omitted ON UPDATE is reported as NO ACTION by MySQL 8.
const restricted = (action: string) => action === "RESTRICT" || action === "NO ACTION";
const names = sql.join(GROUP_PLAN_SCHEMA.map(table => sql`${table.name.toLowerCase()}`), sql`, `);

// 0128 is already migrated. These bounded, parsed information_schema reads never
// repair or mutate storage, and a failed/unsupported definition keeps readiness off.
export async function validateGroupPlanSchema(db: GroupPlanSchemaReader): Promise<GroupPlanSchemaCheck[]> {
  const [rawTables] = await db.execute(sql`SELECT TABLE_NAME,ENGINE,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const tables = z.array(tableRow).max(32).parse(rawTables);
  const [rawColumns] = await db.execute(sql`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,ORDINAL_POSITION,DATETIME_PRECISION,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const columns = z.array(columnRow).max(512).parse(rawColumns);
  const [rawIndexes] = await db.execute(sql`SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const indexes = z.array(indexRow).max(1024).parse(rawIndexes);
  const [rawForeignKeys] = await db.execute(sql`SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,k.ORDINAL_POSITION,r.DELETE_RULE,r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND LOWER(k.TABLE_NAME) IN (${names}) AND k.REFERENCED_TABLE_NAME IS NOT NULL`);
  const foreignKeys = z.array(foreignKeyRow).max(256).parse(rawForeignKeys);
  const [rawChecks] = await db.execute(sql`SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,t.ENFORCED,c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND LOWER(t.TABLE_NAME) IN (${names})`);
  const constraints = z.array(checkRow).max(256).parse(rawChecks);

  return GROUP_PLAN_SCHEMA.flatMap(expected => {
    const matchingTables = tables.filter(row => same(row.TABLE_NAME, expected.name));
    const table = matchingTables[0];
    const tableColumns = columns.filter(row => same(row.TABLE_NAME, expected.name));
    return [
      { key: `table:${expected.name}`, ok: matchingTables.length === 1 && table !== undefined && same(table.ENGINE ?? "", "InnoDB") && table.TABLE_TYPE === "BASE TABLE" },
      { key: `definition:${expected.name}.columns`, ok: tableColumns.length === expected.columns.length },
      ...expected.columns.map(column => {
        const matches = tableColumns.filter(row => same(row.COLUMN_NAME, column.name));
        const actual = matches[0];
        return { key: `definition:${expected.name}.${column.name}`, ok: matches.length === 1 && actual !== undefined
          && groupPlanSqlType(actual.COLUMN_TYPE) === groupPlanSqlType(column.type) && actual.IS_NULLABLE === column.nullable
          && actual.COLUMN_DEFAULT === column.defaultValue && actual.EXTRA.toLowerCase() === column.extra
          && actual.ORDINAL_POSITION === column.ordinal
          && actual.DATETIME_PRECISION === (column.precision === null ? null : Number(column.precision))
          && (column.characterSet === null || same(actual.CHARACTER_SET_NAME ?? "", column.characterSet))
          && (column.collation === null || same(actual.COLLATION_NAME ?? "", column.collation)) };
      }),
      ...expected.indexes.map(index => {
        const actual = indexes.filter(row => same(row.TABLE_NAME, expected.name) && same(row.INDEX_NAME, index.name)).sort((left, right) => left.SEQ_IN_INDEX - right.SEQ_IN_INDEX);
        return { key: `definition:${expected.name}.${index.name}`, ok: actual.length === index.columns.length && index.columns.every((column, position) => {
          const row = actual[position];
          return row !== undefined && same(row.COLUMN_NAME ?? "", column) && row.SEQ_IN_INDEX === position + 1
            && row.NON_UNIQUE === (index.unique ? 0 : 1) && row.SUB_PART === null;
        }) };
      }),
      ...expected.foreignKeys.map(key => {
        const actual = foreignKeys.filter(row => same(row.TABLE_NAME, expected.name) && same(row.CONSTRAINT_NAME, key.name)).sort((left, right) => left.ORDINAL_POSITION - right.ORDINAL_POSITION);
        return { key: `definition:${expected.name}.${key.name}`, ok: actual.length === key.columns.length && key.columns.every((column, position) => {
          const row = actual[position], referenced = key.referencedColumns[position];
          return row !== undefined && referenced !== undefined && same(row.COLUMN_NAME, column) && row.ORDINAL_POSITION === position + 1
            && same(row.REFERENCED_TABLE_NAME, key.referencedTable) && same(row.REFERENCED_COLUMN_NAME, referenced)
            && restricted(row.DELETE_RULE) && restricted(row.UPDATE_RULE);
        }) };
      }),
      ...expected.checks.map(check => {
        const actual = constraints.filter(row => same(row.TABLE_NAME, expected.name) && same(row.CONSTRAINT_NAME, check.name));
        const expression = groupPlanCheckExpression(check.expression), row = actual[0];
        return { key: `check:${expected.name}.${check.name}`, ok: actual.length === 1 && row !== undefined && row.ENFORCED === "YES"
          && expression !== null && groupPlanCheckExpression(row.CHECK_CLAUSE) === expression };
      }),
    ];
  });
}
