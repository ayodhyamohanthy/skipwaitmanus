import { getTableName, is, SQL, sql } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect } from "drizzle-orm/mysql-core";
import { z } from "zod";
import { userFeedback, feedbackScreenshotUploads, feedbackScreenshotOperations, feedbackStatusWrites, boardDiscoveryCandidates, boardDiscoveryMonths, boardDiscoveryCursors, boardDiscoverySources, seekerTalentHides, CATALOG_JOB_TITLE_FULLTEXT_INDEX } from "../drizzle/schema";
import { GIVE_FEEDBACK_ENABLED } from "../shared/feedback";
import { getDb } from "./db";
import { validateBandedSchema } from "./bandedSchemaValidation";
import { validateGroupPlanSchema } from "./groupPlanSchema";
import { GROUP_PLAN_COLUMNS, GROUP_PLAN_FOREIGN_KEYS, GROUP_PLAN_INDEXES, GROUP_PLAN_TABLES } from "./groupPlanSchemaMetadata";
import { feedbackSchemaCheckExpression } from "./feedbackSchemaCheckExpression";
import { REASONS_COACH_ENABLED } from "../shared/reasonsCoach";
import { REASONS_COACH_SCHEMA, validateReasonsCoachSchema } from "./reasonsCoachSchemaValidation";
import { PUSH_STORAGE_BLUEPRINT } from "../shared/pushNotificationStorage";
import { WEB_PUSH_ENABLED } from "../shared/pushNotifications";
import { ERASURE_COMPLETION_ENABLED } from "../shared/privacyErasure";
import { validatePrivacyErasureRecoverySchema } from "./privacyErasureRecoverySchema";

const feedbackDialect = new MySqlDialect();
const feedbackSql = (value: SQL) => {
  const result = feedbackDialect.sqlToQuery(value);
  if (result.params.length) throw new Error("Feedback schema metadata cannot contain parameters");
  return result.sql;
};
const feedbackSqlType = (value: string) => value.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2 ? part
  : part.toLowerCase().replace(/\bint\(\d+\)/g, "int").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1")).join("").trim();

// Separate, explicitly optional group: these are contracts, not row consumers.
// Do not add them to the always-required DESIRED_* groups or generalize their exemption.
// The immutable deploy SQL is independently compared with every declaration in tests.
const feedbackSchemaMetadata = (table: Parameters<typeof getTableConfig>[0]) => {
  const config = getTableConfig(table);
  const columns = config.columns.map((column, position) => {
    const fullType = column.getSQLType();
    const textType = /^(?:varchar|char|text|enum)\b/i.test(fullType);
    const characterSet = /CHARACTER SET (\w+)/i.exec(fullType)?.[1] ?? (textType ? "utf8mb4" : null);
    const collation = /COLLATE (\w+)/i.exec(fullType)?.[1] ?? (textType ? "utf8mb4_unicode_ci" : null);
    const rawDefault = column.default === undefined ? null : is(column.default, SQL) ? feedbackSql(column.default)
      : typeof column.default === "string" ? `'${column.default}'` : String(column.default);
    const [defaultExpression, updateExpression] = rawDefault?.split(/ ON UPDATE /i) ?? [];
    const generatedDefault = defaultExpression?.toLowerCase().startsWith("current_timestamp(") ?? false;
    return { name: column.name, type: fullType.replace(/ CHARACTER SET \w+ COLLATE \w+/i, "").replace(/^boolean$/i, "tinyint(1)"),
      nullable: column.notNull ? "NO" : "YES", ordinal: position + 1,
      defaultValue: column.default === undefined ? null : generatedDefault ? defaultExpression?.toLowerCase() ?? null
        : typeof column.default === "boolean" ? (column.default ? "1" : "0") : String(column.default),
      extra: "autoIncrement" in column && column.autoIncrement === true ? "auto_increment" : generatedDefault
        ? `default_generated${updateExpression ? ` on update ${updateExpression.toLowerCase()}` : ""}` : "",
      characterSet, collation, precision: /^datetime\((\d+)\)$/i.test(fullType) ? 3 : null,
      definition: `${fullType} ${column.notNull ? "NOT NULL" : "NULL"}${"autoIncrement" in column && column.autoIncrement === true ? " AUTO_INCREMENT" : ""}${rawDefault === null ? "" : ` DEFAULT ${rawDefault}`}` };
  });
  const indexes = [
    ...config.columns.filter(column => column.primary).map(column => ({ name: "PRIMARY", columns: [column.name], unique: true })),
    ...config.indexes.map(index => ({ name: index.config.name, unique: Boolean(index.config.unique), columns: index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Feedback schema requires ordinary column indexes");
      return column.name;
    }) })),
  ];
  const foreignKeys = config.foreignKeys.map(key => {
    const reference = key.reference(), column = reference.columns[0], target = reference.foreignColumns[0];
    if (!column || !target || reference.columns.length !== 1 || reference.foreignColumns.length !== 1) throw new Error("Feedback FK must be scalar");
    return { name: key.getName(), column: column.name, referencedTable: getTableName(reference.foreignTable), referencedColumn: target.name,
      deleteRule: (key.onDelete ?? "restrict").toUpperCase(), updateRule: (key.onUpdate ?? "restrict").toUpperCase() };
  });
  return { name: config.name, columns, indexes, foreignKeys, checks: config.checks.map(check => ({ name: check.name, expression: feedbackSql(check.value) })) };
};
export const FEEDBACK_SCHEMA = [userFeedback, feedbackScreenshotUploads, feedbackStatusWrites].map(feedbackSchemaMetadata);
export const FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA = [feedbackScreenshotOperations].map(feedbackSchemaMetadata);

interface FeedbackSchemaReader { execute(query: SQL): Promise<readonly [object, object]> }
const feedbackInteger = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)]);
const feedbackTableRow = z.strictObject({ TABLE_NAME: z.string(), ENGINE: z.string().nullable(), TABLE_TYPE: z.string(), TABLE_COLLATION: z.string().nullable() });
const feedbackColumnRow = z.strictObject({ TABLE_NAME: z.string(), COLUMN_NAME: z.string(), COLUMN_TYPE: z.string(),
  IS_NULLABLE: z.enum(["YES", "NO"]), COLUMN_DEFAULT: z.union([z.string(), z.number().finite().transform(String)]).nullable(),
  EXTRA: z.string(), ORDINAL_POSITION: feedbackInteger, DATETIME_PRECISION: feedbackInteger.nullable(),
  CHARACTER_SET_NAME: z.string().nullable(), COLLATION_NAME: z.string().nullable() });
const feedbackIndexRow = z.strictObject({ TABLE_NAME: z.string(), INDEX_NAME: z.string(), COLUMN_NAME: z.string().nullable(),
  SEQ_IN_INDEX: feedbackInteger, NON_UNIQUE: feedbackInteger, SUB_PART: feedbackInteger.nullable() });
const feedbackForeignKeyRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), COLUMN_NAME: z.string(),
  REFERENCED_TABLE_NAME: z.string(), REFERENCED_COLUMN_NAME: z.string(), ORDINAL_POSITION: feedbackInteger,
  DELETE_RULE: z.string(), UPDATE_RULE: z.string() });
const feedbackCheckRow = z.strictObject({ TABLE_NAME: z.string(), CONSTRAINT_NAME: z.string(), ENFORCED: z.enum(["YES", "NO"]), CHECK_CLAUSE: z.string() });
const feedbackSame = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

// SELECT-only metadata validation; never queries feedback rows or issues DDL.
// Every string column has explicit collation, so a utf8mb4 table may inherit any
// utf8mb4 default. CHECK definitions are compared through a bounded AST grammar.
export async function validateFeedbackSchema(db: FeedbackSchemaReader, enabled: boolean = GIVE_FEEDBACK_ENABLED): Promise<Array<{ key: string; ok: boolean }>> {
  return validateFeedbackSchemaGroup(db, FEEDBACK_SCHEMA, enabled);
}
export async function validateFeedbackUploadSettlementSchema(db: FeedbackSchemaReader, enabled: boolean = GIVE_FEEDBACK_ENABLED): Promise<Array<{ key: string; ok: boolean }>> {
  return validateFeedbackSchemaGroup(db, FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA, enabled);
}
async function validateFeedbackSchemaGroup(db: FeedbackSchemaReader, schema: typeof FEEDBACK_SCHEMA, enabled: boolean): Promise<Array<{ key: string; ok: boolean }>> {
  const feedbackNames = sql.join(schema.map(table => sql`${table.name.toLowerCase()}`), sql`, `);
  const [rawTables] = await db.execute(sql`SELECT TABLE_NAME,ENGINE,TABLE_TYPE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${feedbackNames})`);
  const tables = z.array(feedbackTableRow).max(schema.length).parse(rawTables);
  if (tables.length === 0 && !enabled) return [];
  const [rawColumns] = await db.execute(sql`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,ORDINAL_POSITION,DATETIME_PRECISION,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${feedbackNames})`);
  const columns = z.array(feedbackColumnRow).max(128).parse(rawColumns);
  const [rawIndexes] = await db.execute(sql`SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${feedbackNames})`);
  const indexes = z.array(feedbackIndexRow).max(128).parse(rawIndexes);
  const [rawForeignKeys] = await db.execute(sql`SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,k.ORDINAL_POSITION,r.DELETE_RULE,r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND LOWER(k.TABLE_NAME) IN (${feedbackNames}) AND k.REFERENCED_TABLE_NAME IS NOT NULL`);
  const foreignKeys = z.array(feedbackForeignKeyRow).max(16).parse(rawForeignKeys);
  const [rawChecks] = await db.execute(sql`SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,t.ENFORCED,c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND LOWER(t.TABLE_NAME) IN (${feedbackNames})`);
  const constraints = z.array(feedbackCheckRow).max(64).parse(rawChecks);
  return schema.flatMap(expected => {
    const matching = tables.filter(row => feedbackSame(row.TABLE_NAME, expected.name)), actualTable = matching[0];
    const belongs = (row: { TABLE_NAME: string }) => feedbackSame(row.TABLE_NAME, expected.name);
    return [
      { key: `table:${expected.name}`, ok: matching.length === 1 && actualTable !== undefined && feedbackSame(actualTable.ENGINE ?? "", "InnoDB")
        && actualTable.TABLE_TYPE === "BASE TABLE" && actualTable.TABLE_COLLATION?.startsWith("utf8mb4_") === true },
      { key: `definition:${expected.name}.columns`, ok: columns.filter(belongs).length === expected.columns.length },
      ...expected.columns.map(column => {
        const matches = columns.filter(row => belongs(row) && feedbackSame(row.COLUMN_NAME, column.name)), actual = matches[0];
        const actualDefault = column.extra.startsWith("default_generated") ? actual?.COLUMN_DEFAULT?.toLowerCase() ?? null : actual?.COLUMN_DEFAULT;
        return { key: `definition:${expected.name}.${column.name}`, ok: matches.length === 1 && actual !== undefined
          && feedbackSqlType(actual.COLUMN_TYPE) === feedbackSqlType(column.type) && actual.IS_NULLABLE === column.nullable
          && actualDefault === column.defaultValue && actual.EXTRA.toLowerCase() === column.extra && actual.ORDINAL_POSITION === column.ordinal
          && actual.DATETIME_PRECISION === column.precision && actual.CHARACTER_SET_NAME === column.characterSet && actual.COLLATION_NAME === column.collation };
      }),
      { key: `definition:${expected.name}.indexes`, ok: indexes.filter(belongs).length === expected.indexes.reduce((sum, index) => sum + index.columns.length, 0) },
      ...expected.indexes.map(index => {
        const actual = indexes.filter(row => belongs(row) && feedbackSame(row.INDEX_NAME, index.name)).sort((left, right) => left.SEQ_IN_INDEX - right.SEQ_IN_INDEX);
        return { key: `definition:${expected.name}.${index.name}`, ok: actual.length === index.columns.length && index.columns.every((column, position) => {
          const row = actual[position];
          return row !== undefined && feedbackSame(row.COLUMN_NAME ?? "", column) && row.SEQ_IN_INDEX === position + 1 && row.NON_UNIQUE === (index.unique ? 0 : 1) && row.SUB_PART === null;
        }) };
      }),
      { key: `definition:${expected.name}.foreignKeys`, ok: foreignKeys.filter(belongs).length === expected.foreignKeys.length },
      ...expected.foreignKeys.map(key => {
        const matches = foreignKeys.filter(row => belongs(row) && feedbackSame(row.CONSTRAINT_NAME, key.name)), actual = matches[0];
        return { key: `definition:${expected.name}.${key.name}`, ok: matches.length === 1 && actual !== undefined && actual.ORDINAL_POSITION === 1
          && feedbackSame(actual.COLUMN_NAME, key.column) && feedbackSame(actual.REFERENCED_TABLE_NAME, key.referencedTable)
          && feedbackSame(actual.REFERENCED_COLUMN_NAME, key.referencedColumn) && actual.DELETE_RULE === key.deleteRule
          && (actual.UPDATE_RULE === key.updateRule || key.updateRule === "RESTRICT" && actual.UPDATE_RULE === "NO ACTION") };
      }),
      { key: `definition:${expected.name}.checks`, ok: constraints.filter(belongs).length === expected.checks.length },
      ...expected.checks.map(check => {
        const actual = constraints.filter(row => belongs(row) && feedbackSame(row.CONSTRAINT_NAME, check.name));
        const expectedExpression = feedbackSchemaCheckExpression(check.expression), row = actual[0];
        return { key: `check:${expected.name}.${check.name}`, ok: actual.length === 1 && row !== undefined && row.ENFORCED === "YES"
          && expectedExpression !== null && feedbackSchemaCheckExpression(row.CHECK_CLAUSE) === expectedExpression };
      }),
    ];
  });
}

// PUSH-backend (D-427/D-435, 0143): read-only readiness for the four locked
// push tables. SELECT-only metadata reads; a failed or drifted definition keeps
// readiness off. Supplemental ENUM guards are required but their AST is not
// re-derived here; the migration's own strict guard owns that exact text.
const PUSH_SUPPLEMENTAL_CHECKS: Readonly<Record<string, readonly string[]>> = {
  webPushSubscriptions: ["web_push_subscriptions_enum_ck"],
  webPushEvents: ["web_push_events_enum_ck"],
  webPushDeliveries: ["web_push_deliveries_enum_ck"],
};
const pushNormalizedType = (sqlType: string) => feedbackSqlType(sqlType.replace(/\s+CHARACTER SET \w+\s+COLLATE \w+/i, ""));
export async function validatePushSchema(db: FeedbackSchemaReader): Promise<Array<{ key: string; ok: boolean }>> {
  const schema = Object.values(PUSH_STORAGE_BLUEPRINT);
  const names = sql.join(schema.map(table => sql`${table.tableName.toLowerCase()}`), sql`, `);
  const [rawTables] = await db.execute(sql`SELECT TABLE_NAME,ENGINE,TABLE_TYPE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const tables = z.array(feedbackTableRow).max(schema.length).parse(rawTables);
  const [rawColumns] = await db.execute(sql`SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,ORDINAL_POSITION,DATETIME_PRECISION,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const columns = z.array(feedbackColumnRow).max(128).parse(rawColumns);
  const [rawIndexes] = await db.execute(sql`SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX,NON_UNIQUE,SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (${names})`);
  const indexes = z.array(feedbackIndexRow).max(128).parse(rawIndexes);
  const [rawForeignKeys] = await db.execute(sql`SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,k.ORDINAL_POSITION,r.DELETE_RULE,r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND LOWER(k.TABLE_NAME) IN (${names}) AND k.REFERENCED_TABLE_NAME IS NOT NULL`);
  const foreignKeys = z.array(feedbackForeignKeyRow).max(32).parse(rawForeignKeys);
  const [rawChecks] = await db.execute(sql`SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,t.ENFORCED,c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND LOWER(t.TABLE_NAME) IN (${names})`);
  const constraints = z.array(feedbackCheckRow).max(64).parse(rawChecks);
  return schema.flatMap(expected => {
    const matchingTables = tables.filter(row => feedbackSame(row.TABLE_NAME, expected.tableName));
    const belongs = (row: { TABLE_NAME: string }) => feedbackSame(row.TABLE_NAME, expected.tableName);
    const expectedColumns = Object.entries(expected.columns).map(([name, column], position) => ({ name, ...column, ordinal: position + 1 }));
    const expectedIndexes = [
      { name: "PRIMARY", columns: expected.primaryKey, unique: true },
      ...expected.indexes,
    ];
    const expectedChecks = [
      ...expected.checks.map(check => ({ name: check.name, expression: check.expression as string | null })),
      ...(PUSH_SUPPLEMENTAL_CHECKS[expected.tableName] ?? []).map(name => ({ name, expression: null })),
    ];
    return [
      { key: `push:table:${expected.tableName}`, ok: matchingTables.length === 1 && matchingTables[0] !== undefined
        && feedbackSame(matchingTables[0].ENGINE ?? "", "InnoDB") && matchingTables[0].TABLE_TYPE === "BASE TABLE" },
      { key: `push:definition:${expected.tableName}.columns`, ok: columns.filter(belongs).length === expectedColumns.length },
      ...expectedColumns.map(column => {
        const matches = columns.filter(row => belongs(row) && feedbackSame(row.COLUMN_NAME, column.name));
        const actual = matches[0];
        const expectedType = pushNormalizedType(column.sqlType);
        const ascii = /COLLATE ascii_bin$/i.test(column.sqlType);
        return { key: `push:definition:${expected.tableName}.${column.name}`, ok: matches.length === 1 && actual !== undefined
          && feedbackSqlType(actual.COLUMN_TYPE) === expectedType && actual.IS_NULLABLE === (column.nullable ? "YES" : "NO")
          && actual.COLUMN_DEFAULT === (column.default ?? null) && actual.EXTRA.toLowerCase() === ""
          && actual.ORDINAL_POSITION === column.ordinal
          && actual.DATETIME_PRECISION === (expectedType === "datetime(3)" ? 3 : null)
          && (!ascii || (actual.CHARACTER_SET_NAME === "ascii" && actual.COLLATION_NAME === "ascii_bin")) };
      }),
      { key: `push:definition:${expected.tableName}.indexes`, ok: indexes.filter(belongs).length === expectedIndexes.reduce((sum, index) => sum + index.columns.length, 0) },
      ...expectedIndexes.map(index => {
        const actual = indexes.filter(row => belongs(row) && feedbackSame(row.INDEX_NAME, index.name)).sort((left, right) => left.SEQ_IN_INDEX - right.SEQ_IN_INDEX);
        return { key: `push:definition:${expected.tableName}.${index.name}`, ok: actual.length === index.columns.length && index.columns.every((column, position) => {
          const row = actual[position];
          return row !== undefined && feedbackSame(row.COLUMN_NAME ?? "", column) && row.SEQ_IN_INDEX === position + 1
            && row.NON_UNIQUE === (index.unique ? 0 : 1) && row.SUB_PART === null;
        }) };
      }),
      { key: `push:definition:${expected.tableName}.foreignKeys`, ok: foreignKeys.filter(belongs).length === expected.foreignKeys.length },
      ...expected.foreignKeys.map(key => {
        const matches = foreignKeys.filter(row => belongs(row) && feedbackSame(row.CONSTRAINT_NAME, key.name));
        const actual = matches[0];
        return { key: `push:definition:${expected.tableName}.${key.name}`, ok: matches.length === 1 && actual !== undefined && actual.ORDINAL_POSITION === 1
          && feedbackSame(actual.COLUMN_NAME, key.columns[0] ?? "") && feedbackSame(actual.REFERENCED_TABLE_NAME, key.targetTable)
          && feedbackSame(actual.REFERENCED_COLUMN_NAME, key.targetColumns[0] ?? "")
          && actual.DELETE_RULE === key.onDelete
          && (actual.UPDATE_RULE === key.onUpdate || key.onUpdate === "RESTRICT" && actual.UPDATE_RULE === "NO ACTION") };
      }),
      { key: `push:definition:${expected.tableName}.checks`, ok: constraints.filter(belongs).length === expectedChecks.length },
      ...expectedChecks.map(check => {
        const actual = constraints.filter(row => belongs(row) && feedbackSame(row.CONSTRAINT_NAME, check.name));
        const row = actual[0];
        const normalizedExpected = check.expression === null ? null : feedbackSchemaCheckExpression(check.expression);
        return { key: `push:check:${expected.tableName}.${check.name}`, ok: actual.length === 1 && row !== undefined && row.ENFORCED === "YES"
          && (check.expression === null || (normalizedExpected !== null && feedbackSchemaCheckExpression(row.CHECK_CLAUSE) === normalizedExpected)) };
      }),
    ];
  });
}

// 0137: derive complete read-only declarations from the migrated Drizzle models.
// Independent immutable-SQL tests check this model boundary. These definitions
// join the existing SELECT-only readiness checks; none is executed as DDL.
const boardDiscoveryDialect = new MySqlDialect();
const boardDiscoverySql = (value: SQL) => {
  const query = boardDiscoveryDialect.sqlToQuery(value);
  if (query.params.length) throw new Error("Board-discovery schema metadata cannot contain parameters");
  return query.sql;
};
const boardDiscoverySchema = [boardDiscoveryCandidates, boardDiscoveryMonths, boardDiscoveryCursors, boardDiscoverySources].map(table => {
  const config = getTableConfig(table);
  const columns = config.columns.map(column => {
    const defaultValue = column.default === undefined ? null : is(column.default, SQL) ? boardDiscoverySql(column.default)
      : typeof column.default === "string" ? `'${column.default.replaceAll("'", "''")}'` : String(column.default);
    return { table: config.name, column: column.name,
      definition: `${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}${"autoIncrement" in column && column.autoIncrement === true ? " AUTO_INCREMENT" : ""}${defaultValue === null ? "" : ` DEFAULT ${defaultValue}`}` };
  });
  const primaryKeys = [...config.columns.filter(column => column.primary).map(column => [column.name]),
    ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
  const quotedColumns = (names: string[]) => names.map(name => `\`${name}\``).join(",");
  const indexes = [...primaryKeys.map(names => ({ table: config.name, name: "PRIMARY", columns: quotedColumns(names), nonUnique: false })),
    ...config.indexes.map(index => ({ table: config.name, name: index.config.name, nonUnique: !index.config.unique,
      columns: quotedColumns(index.config.columns.map(column => {
        if (!is(column, MySqlColumn)) throw new Error("Board-discovery schema requires ordinary column indexes");
        return column.name;
      })) }))];
  const foreignKeys = config.foreignKeys.flatMap(key => {
    const reference = key.reference();
    return reference.columns.map((column, position) => {
      const target = reference.foreignColumns[position];
      if (!target) throw new Error("Board-discovery schema FK is incomplete");
      return { table: config.name, column: column.name, referencedTable: getTableName(reference.foreignTable), referencedColumn: target.name };
    });
  });
  const definitions = [
    ...columns.map(column => `\`${column.column}\` ${column.definition}`),
    ...indexes.map(index => index.name === "PRIMARY" ? `PRIMARY KEY (${index.columns})` : `${index.nonUnique ? "" : "UNIQUE "}KEY ${index.name} (${index.columns})`),
    ...config.foreignKeys.map(key => {
      const reference = key.reference();
      return `CONSTRAINT ${key.getName()} FOREIGN KEY (${quotedColumns(reference.columns.map(column => column.name))}) REFERENCES ${getTableName(reference.foreignTable)} (${quotedColumns(reference.foreignColumns.map(column => column.name))}) ON DELETE ${(key.onDelete ?? "restrict").toUpperCase()} ON UPDATE ${(key.onUpdate ?? "restrict").toUpperCase()}`;
    }),
    ...config.checks.map(check => `CONSTRAINT ${check.name} CHECK (${boardDiscoverySql(check.value)})`),
  ];
  return { table: config.name, columns, indexes, foreignKeys,
    createSql: `CREATE TABLE IF NOT EXISTS ${config.name} (\n  ${definitions.join(",\n  ")}\n) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` };
});

// Required schema metadata only. Versioned deploy migrations own every DDL write.
export const DESIRED_TABLES: Array<{ table: string; createSql: string }> = [
  // TRUST-scoring-backend (0146, D-478 v1.1): declaration metadata only; the deploy SQL owns the DDL.
  { table: "trustScoreSnapshots", createSql: `CREATE TABLE IF NOT EXISTS trustScoreSnapshots (
  id INT NOT NULL AUTO_INCREMENT,
  personId INT NOT NULL,
  role ENUM('referrer','seeker') NOT NULL,
  scoringVersion INT NOT NULL,
  revision INT NOT NULL,
  confirmedReferrals INT NOT NULL,
  corroboratedInterviews INT NOT NULL,
  offersOrHires INT NULL,
  acceptedClaims INT NULL,
  completedClaims INT NULL,
  lapsedClaims INT NULL,
  reviewedTotal INT NULL,
  repliedWithin3Days INT NULL,
  decidedRequests INT NULL,
  waitingRequests INT NULL,
  pitchReadinessScore TINYINT NULL,
  interviewYieldPct TINYINT NULL,
  perInterviewRatio DECIMAL(8,1) NULL,
  completionRatePct TINYINT NULL,
  timelyResponsePct TINYINT NULL,
  referralAcceptancePct TINYINT NULL,
  score TINYINT NULL,
  band ENUM('building_record','needs_check','establishing','strong_signal','standout') NOT NULL,
  checkLowInterviewYield TINYINT(1) NOT NULL DEFAULT 0,
  checkHighClaimLapse TINYINT(1) NOT NULL DEFAULT 0,
  checkLowTimelyReply TINYINT(1) NOT NULL DEFAULT 0,
  checkWeakPitchReadiness TINYINT(1) NOT NULL DEFAULT 0,
  computedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY trust_snapshot_person_role_uq (personId, role),
  CONSTRAINT trust_snapshot_person_fk FOREIGN KEY (personId)
    REFERENCES canonicalPeople (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci` },
  // SHARE-storage (0134, 0160): declaration metadata only; runtime never executes these CREATEs.
  { table: "requestShareQuotas", createSql: `CREATE TABLE IF NOT EXISTS requestShareQuotas (
  canonicalPersonId INT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (canonicalPersonId),
  CONSTRAINT requestShareQuotas_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareQuotas_person_ck CHECK (canonicalPersonId > 0)
) ENGINE=InnoDB` },
  { table: "requestShareLinks", createSql: `CREATE TABLE IF NOT EXISTS requestShareLinks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  canonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  activeRequestKey VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('active','revoked','expired') NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY requestShareLinks_tokenHash_uq (tokenHash),
  UNIQUE KEY requestShareLinks_activeRequest_uq (activeRequestKey),
  UNIQUE KEY requestShareLinks_operation_uq (canonicalPersonId, operationId),
  KEY requestShareLinks_person_created_idx (canonicalPersonId, createdAt, id),
  KEY requestShareLinks_request_idx (requestId, id),
  KEY requestShareLinks_expiry_idx (state, expiresAt, id),
  CONSTRAINT requestShareLinks_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_ids_ck CHECK (requestId > 0 AND canonicalPersonId > 0),
  CONSTRAINT requestShareLinks_expiry_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 7 DAY)),
  CONSTRAINT requestShareLinks_lifecycle_ck CHECK (
    (state = 'active' AND activeRequestKey IS NOT NULL
      AND activeRequestKey = CONCAT('share:', requestId) AND revokedAt IS NULL)
    OR (state = 'revoked' AND activeRequestKey IS NULL
      AND revokedAt IS NOT NULL AND revokedAt >= createdAt)
    OR (state = 'expired' AND activeRequestKey IS NULL AND revokedAt IS NULL)
  )
) ENGINE=InnoDB` },
  { table: "requestSharePublications", createSql: `CREATE TABLE IF NOT EXISTS requestSharePublications (
  linkId INT UNSIGNED NOT NULL,
  companyId INT NOT NULL,
  publicationDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (linkId),
  CONSTRAINT requestSharePublications_link_fk FOREIGN KEY (linkId)
    REFERENCES requestShareLinks (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestSharePublications_ids_ck CHECK (companyId > 0),
  CONSTRAINT requestSharePublications_digest_ck CHECK (CHAR_LENGTH(publicationDigest) = 64)
) ENGINE=InnoDB` },
  // DRIVE-backend (0139, D-177 / D-476): shareable team referral drives.
  { table: "referralDrives", createSql: `CREATE TABLE IF NOT EXISTS referralDrives (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  canonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  companyDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  teamSummary VARCHAR(2000) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  state ENUM('active','closed','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  publishAttestation TINYINT UNSIGNED NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  publishedAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  closedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralDrives_slug_uq (slug),
  UNIQUE KEY referralDrives_operation_uq (canonicalPersonId, operationId),
  KEY referralDrives_domain_state_idx (companyDomain, state, expiresAt, id),
  KEY referralDrives_person_idx (canonicalPersonId, createdAt, id),
  CONSTRAINT referralDrives_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDrives_person_ck CHECK (canonicalPersonId > 0),
  CONSTRAINT referralDrives_attestation_ck CHECK (publishAttestation = 1),
  CONSTRAINT referralDrives_ttl_ck CHECK (publishedAt >= createdAt AND expiresAt = DATE_ADD(publishedAt, INTERVAL 30 DAY)),
  CONSTRAINT referralDrives_state_ck CHECK (
    (state = 'active' AND closedAt IS NULL)
    OR (state IN ('closed', 'expired') AND (closedAt IS NULL OR closedAt >= publishedAt))
  )
) ENGINE=InnoDB` },
  { table: "referralDriveRoles", createSql: `CREATE TABLE IF NOT EXISTS referralDriveRoles (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  driveId INT UNSIGNED NOT NULL,
  position TINYINT UNSIGNED NOT NULL,
  title VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  provenance ENUM('career_portal_confirmed','employee_shared') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  roleUrl VARCHAR(2048) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralDriveRoles_drive_pos_uq (driveId, position),
  CONSTRAINT referralDriveRoles_drive_fk FOREIGN KEY (driveId)
    REFERENCES referralDrives (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveRoles_pos_ck CHECK (position >= 1 AND position <= 10),
  CONSTRAINT referralDriveRoles_url_ck CHECK (
    (provenance = 'career_portal_confirmed' AND roleUrl IS NOT NULL AND roleUrl LIKE 'https://%')
    OR (provenance = 'employee_shared' AND (roleUrl IS NULL OR roleUrl LIKE 'https://%'))
  )
) ENGINE=InnoDB` },
  { table: "referralDriveCoHosts", createSql: `CREATE TABLE IF NOT EXISTS referralDriveCoHosts (
  driveId INT UNSIGNED NOT NULL,
  canonicalPersonId INT NOT NULL,
  verifiedDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  joinedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (driveId, canonicalPersonId),
  KEY referralDriveCoHosts_person_idx (canonicalPersonId, joinedAt, driveId),
  CONSTRAINT referralDriveCoHosts_drive_fk FOREIGN KEY (driveId)
    REFERENCES referralDrives (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveCoHosts_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveCoHosts_person_ck CHECK (canonicalPersonId > 0)
) ENGINE=InnoDB` },
  // CIRCLE-backend (0165, D-476): Trusted Referral Circles storage.
  { table: "referralCircles", createSql: `CREATE TABLE IF NOT EXISTS referralCircles (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  kind ENUM('friends','alumni','cohort','community','layoff_pod') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ownerCanonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  inviteCodeHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  inviteRevokedAt DATETIME(3) NULL,
  inviteOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralCircles_operation_uq (ownerCanonicalPersonId, operationId),
  UNIQUE KEY referralCircles_invite_uq (inviteCodeHash),
  KEY referralCircles_owner_idx (ownerCanonicalPersonId, createdAt, id),
  CONSTRAINT referralCircles_person_fk FOREIGN KEY (ownerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircles_person_ck CHECK (ownerCanonicalPersonId > 0),
  CONSTRAINT referralCircles_name_ck CHECK (CHAR_LENGTH(name) >= 1),
  CONSTRAINT referralCircles_invite_hash_ck CHECK (
    inviteCodeHash IS NULL OR REGEXP_LIKE(inviteCodeHash, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c')
  ),
  CONSTRAINT referralCircles_invite_ck CHECK (
    (inviteCodeHash IS NOT NULL AND inviteRevokedAt IS NULL)
    OR (inviteCodeHash IS NULL AND inviteRevokedAt IS NOT NULL AND inviteOperationId IS NOT NULL)
  ),
  CONSTRAINT referralCircles_time_ck CHECK (
    updatedAt >= createdAt AND (inviteRevokedAt IS NULL OR inviteRevokedAt >= createdAt)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "referralCircleMembers", createSql: `CREATE TABLE IF NOT EXISTS referralCircleMembers (
  circleId INT UNSIGNED NOT NULL,
  canonicalPersonId INT NOT NULL,
  role ENUM('owner','member') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  joinOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  leaveOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  joinedAt DATETIME(3) NOT NULL,
  leftAt DATETIME(3) NULL,
  PRIMARY KEY (circleId, canonicalPersonId),
  UNIQUE KEY referralCircleMembers_join_uq (canonicalPersonId, joinOperationId),
  UNIQUE KEY referralCircleMembers_leave_uq (canonicalPersonId, leaveOperationId),
  KEY referralCircleMembers_circle_idx (circleId, leftAt, joinedAt, canonicalPersonId),
  KEY referralCircleMembers_person_idx (canonicalPersonId, leftAt, circleId),
  CONSTRAINT referralCircleMembers_circle_fk FOREIGN KEY (circleId)
    REFERENCES referralCircles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircleMembers_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircleMembers_ids_ck CHECK (circleId > 0 AND canonicalPersonId > 0),
  CONSTRAINT referralCircleMembers_ops_ck CHECK (
    CHAR_LENGTH(joinOperationId) = 36 AND (leaveOperationId IS NULL OR CHAR_LENGTH(leaveOperationId) = 36)
  ),
  CONSTRAINT referralCircleMembers_lifecycle_ck CHECK (
    leftAt IS NULL OR (leftAt >= joinedAt AND leaveOperationId IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  // REFERRAL-proof-link (0170, D-556/D-558/D-569): hash-only two-sided proof links.
  { table: "referralProofLinks", createSql: `CREATE TABLE IF NOT EXISTS referralProofLinks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  companyId INT NOT NULL,
  companyName VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  roleTitle VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  referralStage ENUM('accepted','referred') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referralAt DATETIME(3) NOT NULL,
  seekerCanonicalPersonId INT NOT NULL,
  referrerCanonicalPersonId INT NOT NULL,
  createdByCanonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  liveRequestKey VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('awaiting_consent','active','revoked','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  seekerConsentAt DATETIME(3) NULL,
  referrerConsentAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralProofLinks_tokenHash_uq (tokenHash),
  UNIQUE KEY referralProofLinks_liveRequest_uq (liveRequestKey),
  UNIQUE KEY referralProofLinks_operation_uq (createdByCanonicalPersonId, operationId),
  KEY referralProofLinks_request_idx (requestId, id),
  KEY referralProofLinks_seeker_idx (seekerCanonicalPersonId, createdAt, id),
  KEY referralProofLinks_referrer_idx (referrerCanonicalPersonId, createdAt, id),
  KEY referralProofLinks_expiry_idx (state, expiresAt, id),
  CONSTRAINT referralProofLinks_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralProofLinks_company_fk FOREIGN KEY (companyId)
    REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralProofLinks_seeker_fk FOREIGN KEY (seekerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralProofLinks_referrer_fk FOREIGN KEY (referrerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralProofLinks_creator_fk FOREIGN KEY (createdByCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralProofLinks_ids_ck CHECK (requestId > 0 AND companyId > 0 AND seekerCanonicalPersonId > 0 AND referrerCanonicalPersonId > 0 AND createdByCanonicalPersonId > 0),
  CONSTRAINT referralProofLinks_parties_ck CHECK (seekerCanonicalPersonId <> referrerCanonicalPersonId AND (createdByCanonicalPersonId = seekerCanonicalPersonId OR createdByCanonicalPersonId = referrerCanonicalPersonId)),
  CONSTRAINT referralProofLinks_hash_ck CHECK (CHAR_LENGTH(tokenHash) = 64 AND CHAR_LENGTH(operationId) = 36),
  CONSTRAINT referralProofLinks_text_ck CHECK (CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(roleTitle) >= 1),
  CONSTRAINT referralProofLinks_expiry_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 90 DAY)),
  CONSTRAINT referralProofLinks_lifecycle_ck CHECK (
    (state = 'awaiting_consent' AND liveRequestKey = CONCAT('proof:', requestId) AND revokedAt IS NULL
      AND ((seekerConsentAt IS NOT NULL AND referrerConsentAt IS NULL) OR (seekerConsentAt IS NULL AND referrerConsentAt IS NOT NULL)))
    OR (state = 'active' AND liveRequestKey = CONCAT('proof:', requestId) AND revokedAt IS NULL
      AND seekerConsentAt IS NOT NULL AND referrerConsentAt IS NOT NULL)
    OR (state = 'revoked' AND liveRequestKey IS NULL AND revokedAt IS NOT NULL AND revokedAt >= createdAt)
    OR (state = 'expired' AND liveRequestKey IS NULL AND revokedAt IS NULL)
  ),
  CONSTRAINT referralProofLinks_time_ck CHECK (
    referralAt <= createdAt
    AND (seekerConsentAt IS NULL OR seekerConsentAt >= createdAt)
    AND (referrerConsentAt IS NULL OR referrerConsentAt >= createdAt)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  // ATS-EMPLOYER-store (0174, D-179/D-553): employer ATS connections and submission receipts.
  { table: "atsEmployerConnections", createSql: `CREATE TABLE IF NOT EXISTS atsEmployerConnections (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  companyId INT NOT NULL,
  provider ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  workspaceId VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  companyDomain VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  scopesJson TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  connectedByUserId INT NOT NULL,
  connectedByEmail VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  consentAgreedAt DATETIME(3) NOT NULL,
  agreementVersion VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  status ENUM('active','needs_reauth','scope_missing','revoked') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  lastVerifiedAt DATETIME(3) NOT NULL,
  credentialRef VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  credentialCiphertext TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY atsEmployerConnections_scope_uq (companyId, provider, workspaceId),
  UNIQUE KEY atsEmployerConnections_credentialRef_uq (credentialRef),
  UNIQUE KEY atsEmployerConnections_identity_uq (id, companyId, provider),
  KEY atsEmployerConnections_company_status_idx (companyId, provider, status, id),
  KEY atsEmployerConnections_connected_by_idx (connectedByUserId, companyId),
  CONSTRAINT atsEmployerConnections_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT atsEmployerConnections_connected_by_fk FOREIGN KEY (connectedByUserId) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT atsEmployerConnections_ids_ck CHECK (companyId > 0 AND connectedByUserId > 0),
  CONSTRAINT atsEmployerConnections_text_ck CHECK (CHAR_LENGTH(workspaceId) >= 1 AND CHAR_LENGTH(workspaceId) <= 200 AND CHAR_LENGTH(companyDomain) >= 1 AND CHAR_LENGTH(companyDomain) <= 253 AND CHAR_LENGTH(scopesJson) >= 2 AND CHAR_LENGTH(connectedByEmail) >= 3 AND CHAR_LENGTH(connectedByEmail) <= 254 AND CHAR_LENGTH(agreementVersion) >= 1 AND CHAR_LENGTH(agreementVersion) <= 80 AND (credentialRef IS NULL OR (CHAR_LENGTH(credentialRef) >= 1 AND CHAR_LENGTH(credentialRef) <= 200))),
  CONSTRAINT atsEmployerConnections_credential_ck CHECK ((status = 'revoked' AND credentialRef IS NULL AND credentialCiphertext IS NULL) OR (status <> 'revoked' AND credentialRef IS NOT NULL AND credentialCiphertext IS NOT NULL)),
  CONSTRAINT atsEmployerConnections_time_ck CHECK (updatedAt >= createdAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "atsEmployerSubmissions", createSql: `CREATE TABLE IF NOT EXISTS atsEmployerSubmissions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  companyId INT NOT NULL,
  connectionId INT UNSIGNED NOT NULL,
  referralRequestId INT NOT NULL,
  provider ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  atsJobId VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  atsCandidateId VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  atsApplicationId VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  atsReferralId VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  idempotencyKeyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  fieldsDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('queued','sending','sent','failed','needs_reauth','reconcile_pending') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  errorCode ENUM('auth_expired','connection_not_active','duplicate_application','form_field_missing','job_closed','job_company_mismatch','job_not_found','permission_denied','provider_unavailable','provider_unsupported','rate_limited','referrer_not_matched','request_not_accepted','scope_missing','seeker_consent_missing','validation_failed') CHARACTER SET ascii COLLATE ascii_bin NULL,
  attemptCount INT NOT NULL DEFAULT 0,
  referrerActionAt DATETIME(3) NOT NULL,
  seekerApprovedAt DATETIME(3) NOT NULL,
  approvedFieldsJson TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  seekerWithdrawnAt DATETIME(3) NULL,
  leaseOwner VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  nextAttemptAt DATETIME(3) NULL,
  sentAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY atsEmployerSubmissions_request_uq (referralRequestId),
  UNIQUE KEY atsEmployerSubmissions_idempotency_uq (idempotencyKeyHash),
  KEY atsEmployerSubmissions_connection_company_idx (connectionId, companyId, provider),
  KEY atsEmployerSubmissions_company_state_idx (companyId, state, updatedAt, id),
  CONSTRAINT atsEmployerSubmissions_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT atsEmployerSubmissions_connection_fk FOREIGN KEY (connectionId, companyId, provider) REFERENCES atsEmployerConnections (id, companyId, provider) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT atsEmployerSubmissions_ids_ck CHECK (companyId > 0 AND connectionId > 0 AND referralRequestId > 0),
  CONSTRAINT atsEmployerSubmissions_provider_ck CHECK (provider IN ('greenhouse','ashby')),
  CONSTRAINT atsEmployerSubmissions_hash_ck CHECK (CHAR_LENGTH(idempotencyKeyHash) = 64 AND CHAR_LENGTH(fieldsDigest) = 64),
  CONSTRAINT atsEmployerSubmissions_text_ck CHECK (CHAR_LENGTH(atsJobId) >= 1 AND CHAR_LENGTH(atsJobId) <= 200 AND CHAR_LENGTH(approvedFieldsJson) >= 2 AND (atsCandidateId IS NULL OR (CHAR_LENGTH(atsCandidateId) >= 1 AND CHAR_LENGTH(atsCandidateId) <= 200)) AND (atsApplicationId IS NULL OR (CHAR_LENGTH(atsApplicationId) >= 1 AND CHAR_LENGTH(atsApplicationId) <= 200)) AND (atsReferralId IS NULL OR (CHAR_LENGTH(atsReferralId) >= 1 AND CHAR_LENGTH(atsReferralId) <= 200)) AND (leaseOwner IS NULL OR (CHAR_LENGTH(leaseOwner) >= 1 AND CHAR_LENGTH(leaseOwner) <= 64))),
  CONSTRAINT atsEmployerSubmissions_attempts_ck CHECK (attemptCount >= 0),
  CONSTRAINT atsEmployerSubmissions_lease_ck CHECK ((leaseOwner IS NULL AND leaseExpiresAt IS NULL) OR (leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)),
  CONSTRAINT atsEmployerSubmissions_consent_ck CHECK (seekerWithdrawnAt IS NULL OR seekerWithdrawnAt >= seekerApprovedAt),
  CONSTRAINT atsEmployerSubmissions_state_ck CHECK ((state = 'sent' AND errorCode IS NULL AND sentAt IS NOT NULL AND (atsApplicationId IS NOT NULL OR atsReferralId IS NOT NULL)) OR (state = 'failed' AND errorCode IS NOT NULL AND sentAt IS NULL) OR (state = 'queued' AND errorCode IS NULL AND sentAt IS NULL) OR (state = 'sending' AND errorCode IS NULL AND sentAt IS NULL) OR (state IN ('reconcile_pending','needs_reauth') AND sentAt IS NULL)),
  CONSTRAINT atsEmployerSubmissions_time_ck CHECK (updatedAt >= createdAt AND (sentAt IS NULL OR (sentAt >= createdAt AND sentAt <= updatedAt)))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  // VOUCH-storage (0173, D-572): four additive evidence tables.
  { table: "seekerVerifiedEmployers", createSql: `CREATE TABLE IF NOT EXISTS seekerVerifiedEmployers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  companyName VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  emailDomain VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  verifiedAt DATETIME(3) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY seekerVerifiedEmployers_user_domain_uq (userId, emailDomain),
  KEY seekerVerifiedEmployers_user_created_idx (userId, createdAt, id),
  CONSTRAINT seekerVerifiedEmployers_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT seekerVerifiedEmployers_ids_ck CHECK (userId > 0),
  CONSTRAINT seekerVerifiedEmployers_text_ck CHECK (CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255),
  CONSTRAINT seekerVerifiedEmployers_time_ck CHECK (verifiedAt >= createdAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "seekerEmployerVerificationCodes", createSql: `CREATE TABLE IF NOT EXISTS seekerEmployerVerificationCodes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  userId INT NOT NULL,
  verificationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  emailDomain VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  companyName VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  codeHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expiresAt DATETIME(3) NOT NULL,
  consumedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY seekerEmployerVerificationCodes_verificationId_uq (verificationId),
  KEY seekerEmployerVerificationCodes_user_created_idx (userId, createdAt, id),
  KEY seekerEmployerVerificationCodes_email_created_idx (email, createdAt, id),
  CONSTRAINT seekerEmployerVerificationCodes_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT seekerEmployerVerificationCodes_ids_ck CHECK (userId > 0),
  CONSTRAINT seekerEmployerVerificationCodes_text_ck CHECK (CHAR_LENGTH(verificationId) = 36 AND CHAR_LENGTH(email) >= 3 AND CHAR_LENGTH(email) <= 320 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255 AND CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(codeHash) = 64),
  CONSTRAINT seekerEmployerVerificationCodes_attempts_ck CHECK (attempts >= 0 AND attempts <= 5),
  CONSTRAINT seekerEmployerVerificationCodes_expiry_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 10 MINUTE)),
  CONSTRAINT seekerEmployerVerificationCodes_consumed_ck CHECK (consumedAt IS NULL OR consumedAt >= createdAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "askPastEmployers", createSql: `CREATE TABLE IF NOT EXISTS askPastEmployers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  referralRequestId INT NOT NULL,
  companyName VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  emailDomain VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  verifiedAt DATETIME(3) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY askPastEmployers_request_domain_uq (referralRequestId, emailDomain),
  KEY askPastEmployers_request_position_idx (referralRequestId, position, id),
  CONSTRAINT askPastEmployers_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT askPastEmployers_ids_ck CHECK (referralRequestId > 0),
  CONSTRAINT askPastEmployers_text_ck CHECK (CHAR_LENGTH(companyName) >= 1 AND CHAR_LENGTH(companyName) <= 160 AND CHAR_LENGTH(emailDomain) >= 1 AND CHAR_LENGTH(emailDomain) <= 255),
  CONSTRAINT askPastEmployers_position_ck CHECK (position >= 0 AND position <= 2),
  CONSTRAINT askPastEmployers_time_ck CHECK (verifiedAt <= createdAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "askEvidenceBriefs", createSql: `CREATE TABLE IF NOT EXISTS askEvidenceBriefs (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  referralRequestId INT NOT NULL,
  state ENUM('pending','ready','unavailable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  briefJson TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  attempts INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY askEvidenceBriefs_request_uq (referralRequestId),
  CONSTRAINT askEvidenceBriefs_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT askEvidenceBriefs_ids_ck CHECK (referralRequestId > 0),
  CONSTRAINT askEvidenceBriefs_attempts_ck CHECK (attempts >= 0 AND attempts <= 3),
  CONSTRAINT askEvidenceBriefs_brief_ck CHECK ((state = 'ready' AND briefJson IS NOT NULL AND CHAR_LENGTH(briefJson) >= 1) OR (state IN ('pending','unavailable') AND briefJson IS NULL)),
  CONSTRAINT askEvidenceBriefs_time_ck CHECK (updatedAt >= createdAt)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  ...GROUP_PLAN_TABLES,
  ...boardDiscoverySchema.map(table => ({ table: table.table, createSql: table.createSql })),
  // OPEN-schema (0131): declaration metadata only, never executed by reconciliation.
  { table: "openReferralConsents", createSql: `CREATE TABLE IF NOT EXISTS openReferralConsents (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policyVersion VARCHAR(32) NOT NULL,
  consent BOOLEAN NOT NULL,
  source ENUM('after_request','settings') NOT NULL,
  jobFunction VARCHAR(60) NULL,
  levelBand ENUM('early','mid','senior','executive') NULL,
  preferenceKind ENUM('remote','region') NULL,
  countryCode CHAR(2) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY open_consent_person_id (canonicalPersonId,id),
  UNIQUE KEY open_consent_replay (canonicalPersonId,idempotencyKey),
  CONSTRAINT open_consent_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_actor_fk FOREIGN KEY (actorUserId) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_fields_ck CHECK (
    (consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL)
    OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND
      ((preferenceKind = 'remote' AND countryCode IS NULL) OR (preferenceKind = 'region' AND countryCode IS NOT NULL)))
  )
)` },
  { table: "openReferralTargets", createSql: `CREATE TABLE IF NOT EXISTS openReferralTargets (
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  PRIMARY KEY (consentId,companyId,catalogJobId),
  KEY open_target_company (companyId,consentId),
  CONSTRAINT open_target_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT
)` },
  { table: "openReferralWeekCounters", createSql: `CREATE TABLE IF NOT EXISTS openReferralWeekCounters (
  referrerPersonId INT NOT NULL,
  weekStart DATE NOT NULL,
  used INT NOT NULL DEFAULT 0,
  PRIMARY KEY (referrerPersonId,weekStart),
  CONSTRAINT open_week_person_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_week_used_ck CHECK (used >= 0 AND used <= 5)
)` },
  { table: "openReferralCardGrants", createSql: `CREATE TABLE IF NOT EXISTS openReferralCardGrants (
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (tokenHash),
  KEY open_card_expiry (expiresAt),
  CONSTRAINT open_card_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT
)` },
  { table: "openReferralInterests", createSql: `CREATE TABLE IF NOT EXISTS openReferralInterests (
  id INT NOT NULL AUTO_INCREMENT,
  publicRef CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  cardTokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('open','accepted','closed') NOT NULL DEFAULT 'open',
  openSlot TINYINT GENERATED ALWAYS AS (CASE WHEN state = 'open' THEN 1 ELSE NULL END) STORED,
  referralRequestId INT NULL,
  closedReason ENUM('declined','expired','revoked','role_closed','access_lost') NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_interest_public_ref (publicRef),
  UNIQUE KEY open_interest_replay (referrerPersonId,idempotencyKey),
  UNIQUE KEY open_interest_pair (referrerPersonId,seekerPersonId,openSlot),
  UNIQUE KEY open_interest_request (referralRequestId),
  KEY open_interest_seeker (seekerPersonId,state,id),
  KEY open_interest_expiry (state,expiresAt,id),
  CONSTRAINT open_interest_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_self_ck CHECK (referrerPersonId <> seekerPersonId),
  CONSTRAINT open_interest_window_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 14 DAY)),
  CONSTRAINT open_interest_state_ck CHECK (
    (state = 'open' AND referralRequestId IS NULL AND decidedAt IS NULL AND closedReason IS NULL)
    OR (state = 'accepted' AND referralRequestId IS NOT NULL AND decidedAt IS NOT NULL AND closedReason IS NULL)
    OR (state = 'closed' AND referralRequestId IS NULL AND decidedAt IS NOT NULL AND closedReason IS NOT NULL)
  )
)` },
  { table: "openReferralOutbox", createSql: `CREATE TABLE IF NOT EXISTS openReferralOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  eventKey VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  eventName ENUM('consent_granted','consent_revoked','cards_viewed','interest_created','interest_accepted','interest_closed','request_created') NOT NULL,
  consentId INT NOT NULL,
  interestId INT NULL,
  createdAt DATETIME(3) NOT NULL,
  deliveredAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_outbox_event (eventKey),
  KEY open_outbox_pending (deliveredAt,id),
  CONSTRAINT open_outbox_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_outbox_interest_fk FOREIGN KEY (interestId) REFERENCES openReferralInterests(id) ON DELETE RESTRICT
)` },
  // REACH (0132, D-429): declaration metadata copied from the deploy migration; reconcile only SELECTs.
  { table: "reachCompanyDays", createSql: `CREATE TABLE IF NOT EXISTS \`reachCompanyDays\` ( \`dayUtc\` DATE NOT NULL, \`companyKey\` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`resolvedSearches\` BIGINT UNSIGNED NOT NULL DEFAULT 0, \`reachableSearches\` BIGINT UNSIGNED NOT NULL DEFAULT 0, \`presentUnavailableSearches\` BIGINT UNSIGNED NOT NULL DEFAULT 0, \`noReferrerSearches\` BIGINT UNSIGNED NOT NULL DEFAULT 0, \`unknownSearches\` BIGINT UNSIGNED NOT NULL DEFAULT 0, CONSTRAINT \`reach_company_days_pk\` PRIMARY KEY (\`dayUtc\`, \`companyKey\`), KEY \`reach_company_days_company_day_idx\` (\`companyKey\`, \`dayUtc\`), CONSTRAINT \`reach_company_days_counts_safe_ck\` CHECK ( \`resolvedSearches\` <= 9007199254740991 AND \`reachableSearches\` <= 9007199254740991 AND \`presentUnavailableSearches\` <= 9007199254740991 AND \`noReferrerSearches\` <= 9007199254740991 AND \`unknownSearches\` <= 9007199254740991 ), CONSTRAINT \`reach_company_days_category_sum_ck\` CHECK ( CAST(\`reachableSearches\` AS DECIMAL(20, 0)) + CAST(\`presentUnavailableSearches\` AS DECIMAL(20, 0)) + CAST(\`noReferrerSearches\` AS DECIMAL(20, 0)) + CAST(\`unknownSearches\` AS DECIMAL(20, 0)) = CAST(\`resolvedSearches\` AS DECIMAL(20, 0)) ) ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "reachResolutionReceipts", createSql: `CREATE TABLE IF NOT EXISTS \`reachResolutionReceipts\` ( \`actionId\` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`dayUtc\` DATE NOT NULL, \`companyKey\` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`evidence\` ENUM('reachable', 'present_unavailable', 'none', 'unknown') NOT NULL, \`expiresAt\` DATETIME(3) NOT NULL, CONSTRAINT \`reach_resolution_receipts_pk\` PRIMARY KEY (\`actionId\`), KEY \`reach_resolution_receipts_expiry_action_idx\` (\`expiresAt\`, \`actionId\`) ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "reachDailySearchers", createSql: `CREATE TABLE IF NOT EXISTS \`reachDailySearchers\` ( \`dayUtc\` DATE NOT NULL, \`companyKey\` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`searcherHash\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`hashKeyEpoch\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, CONSTRAINT \`reach_daily_searchers_pk\` PRIMARY KEY (\`dayUtc\`, \`companyKey\`, \`searcherHash\`), KEY \`reach_daily_searchers_day_hash_idx\` (\`dayUtc\`, \`searcherHash\`) ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "reachCollectionDays", createSql: `CREATE TABLE IF NOT EXISTS \`reachCollectionDays\` ( \`dayUtc\` DATE NOT NULL, \`hashKeyEpoch\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL, \`distinctState\` ENUM('ok', 'unavailable') NOT NULL, \`startedAt\` DATETIME(3) NOT NULL, CONSTRAINT \`reach_collection_days_pk\` PRIMARY KEY (\`dayUtc\`) ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "reachInviteArrivals", createSql: `CREATE TABLE IF NOT EXISTS \`reachInviteArrivals\` (\`canonicalPersonId\` INT NOT NULL, \`channel\` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`role\` VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`roleEvidence\` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`arrivedAt\` DATETIME(3) NOT NULL, CONSTRAINT \`reach_invite_arrivals_pk\` PRIMARY KEY (\`canonicalPersonId\`), KEY \`reach_invite_arrivals_channel_arrived_idx\` (\`channel\`, \`arrivedAt\`), KEY \`reach_invite_arrivals_arrived_person_idx\` (\`arrivedAt\`, \`canonicalPersonId\`), CONSTRAINT \`reach_invite_arrivals_person_fk\` FOREIGN KEY (\`canonicalPersonId\`) REFERENCES \`canonicalPeople\` (\`id\`) ON DELETE CASCADE ON UPDATE RESTRICT, CONSTRAINT \`reach_invite_arrivals_person_ck\` CHECK (\`canonicalPersonId\` > 0), CONSTRAINT \`reach_invite_arrivals_channel_ck\` CHECK (\`channel\` IN ('company_coverage_invite', 'personal_referral_invite')), CONSTRAINT \`reach_invite_arrivals_identity_ck\` CHECK ((\`channel\` = 'company_coverage_invite' AND \`role\` = 'referrer' AND \`roleEvidence\` = 'verified_work_email') OR (\`channel\` = 'personal_referral_invite' AND \`role\` = 'seeker' AND \`roleEvidence\` = 'verified_primary_email'))) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  { table: "reachInviteChannelCoverage", createSql: `CREATE TABLE IF NOT EXISTS \`reachInviteChannelCoverage\` (\`channel\` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`coveredFrom\` DATETIME(3) NULL, CONSTRAINT \`reach_invite_channel_coverage_pk\` PRIMARY KEY (\`channel\`), CONSTRAINT \`reach_invite_channel_coverage_channel_ck\` CHECK (\`channel\` IN ('company_coverage_invite', 'personal_referral_invite'))) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` },
  // D-057 (0129): declaration metadata only. reconcileSchema executes SELECTs, never these CREATEs.
  { table: "identityEmailOwners", createSql: `CREATE TABLE IF NOT EXISTS identityEmailOwners (
    normalizedVerifiedEmail varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    canonicalPersonId int NOT NULL,
    canonicalUserId int NOT NULL,
    createdAt datetime(3) NOT NULL,
    PRIMARY KEY (normalizedVerifiedEmail),
    KEY identity_email_owners_person_idx (canonicalPersonId),
    KEY identity_email_owners_user_idx (canonicalUserId),
    CONSTRAINT identity_email_owners_person_fk FOREIGN KEY (canonicalPersonId)
      REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT identity_email_owners_user_fk FOREIGN KEY (canonicalUserId)
      REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT identity_email_owners_ids_ck CHECK (canonicalPersonId > 0 AND canonicalUserId > 0),
    CONSTRAINT identity_email_owners_email_ck CHECK (
      normalizedVerifiedEmail = LOWER(normalizedVerifiedEmail)
      AND CHAR_LENGTH(normalizedVerifiedEmail) = CHAR_LENGTH(TRIM(normalizedVerifiedEmail))
      AND REGEXP_LIKE(normalizedVerifiedEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c')),
    CONSTRAINT identity_email_owners_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000')
  ) ENGINE=InnoDB` },
  { table: "referrerContinuityIntents", createSql: `CREATE TABLE IF NOT EXISTS referrerContinuityIntents (
    intentId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    operationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version tinyint unsigned NOT NULL,
    sourcePersonId int NOT NULL,
    sourceUserId int NOT NULL,
    sessionKeyDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    sourceRevocationEpoch bigint unsigned NOT NULL,
    expectedEmploymentVersion int unsigned NOT NULL,
    purpose enum('personal_login','employment_change','employment_gap') NOT NULL,
    targetKind enum('google','password','work_email_otp','gap') NOT NULL,
    targetEmail varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    expectedWorkosUserId varchar(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    resetTokenDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    workEmailDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    workEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
    receiptDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    stateDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    state enum('pending','proven','committed','cancelled','expired') NOT NULL,
    attempts smallint unsigned NOT NULL,
    proof json NULL,
    result json NULL,
    createdAt datetime(3) NOT NULL,
    expiresAt datetime(3) NOT NULL,
    consumedAt datetime(3) NULL,
    cancelledAt datetime(3) NULL,
    expiredAt datetime(3) NULL,
    PRIMARY KEY (intentId),
    UNIQUE KEY continuity_intents_state_unique (stateDigest),
    UNIQUE KEY continuity_intents_operation_unique (sourceUserId, operationId),
    UNIQUE KEY continuity_intents_reset_unique (resetTokenDigest),
    UNIQUE KEY continuity_intents_receipt_unique (receiptDigest),
    KEY continuity_intents_owner_idx (sourcePersonId, sourceUserId, createdAt),
    KEY continuity_intents_due_idx (state, expiresAt),
    CONSTRAINT continuity_intents_person_fk FOREIGN KEY (sourcePersonId)
      REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT continuity_intents_user_fk FOREIGN KEY (sourceUserId)
      REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT continuity_intents_scalars_ck CHECK (version = 1 AND sourcePersonId > 0 AND sourceUserId > 0
      AND sourceRevocationEpoch <= 9007199254740991),
    CONSTRAINT continuity_intents_uuid_ck CHECK (
      REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
      AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
    CONSTRAINT continuity_intents_digest_ck CHECK (
      REGEXP_LIKE(sessionKeyDigest, '^[a-f0-9]{64}$', 'c') AND REGEXP_LIKE(stateDigest, '^[a-f0-9]{64}$', 'c')
      AND (resetTokenDigest IS NULL OR REGEXP_LIKE(resetTokenDigest, '^[a-f0-9]{64}$', 'c'))
      AND (receiptDigest IS NULL OR REGEXP_LIKE(receiptDigest, '^[a-f0-9]{64}$', 'c'))
      AND (workEmailFingerprint IS NULL OR REGEXP_LIKE(workEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))),
    CONSTRAINT continuity_intents_email_ck CHECK (targetEmail IS NULL OR (
      targetEmail = LOWER(targetEmail) AND CHAR_LENGTH(targetEmail) = CHAR_LENGTH(TRIM(targetEmail))
      AND REGEXP_LIKE(targetEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c'))),
    CONSTRAINT continuity_intents_subject_ck CHECK (expectedWorkosUserId IS NULL
      OR REGEXP_LIKE(expectedWorkosUserId, '^[A-Za-z0-9_-]{1,255}$', 'c')),
    CONSTRAINT continuity_intents_domain_ck CHECK (workEmailDomain IS NULL
      OR REGEXP_LIKE(workEmailDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c')),
    CONSTRAINT continuity_intents_target_ck CHECK (
      (purpose = 'personal_login' AND targetKind = 'google' AND targetEmail IS NOT NULL
        AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
      OR (purpose = 'personal_login' AND targetKind = 'password' AND targetEmail IS NOT NULL
        AND (expectedWorkosUserId IS NULL) = (resetTokenDigest IS NULL)
        AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
      OR (purpose = 'employment_change' AND targetKind = 'work_email_otp' AND workEmailDomain IS NOT NULL
        AND workEmailFingerprint IS NOT NULL AND targetEmail IS NULL AND expectedWorkosUserId IS NULL AND resetTokenDigest IS NULL)
      OR (purpose = 'employment_gap' AND targetKind = 'gap' AND targetEmail IS NULL AND expectedWorkosUserId IS NULL
        AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)),
    CONSTRAINT continuity_intents_json_ck CHECK ((proof IS NULL OR JSON_TYPE(proof) = 'OBJECT')
      AND (result IS NULL OR JSON_TYPE(result) = 'OBJECT')),
    CONSTRAINT continuity_intents_state_ck CHECK (
      state IN ('pending','proven','committed','cancelled','expired')
      AND (state <> 'pending' OR proof IS NULL)
      AND (state NOT IN ('proven','committed') OR proof IS NOT NULL)
      AND (state = 'committed') = (result IS NOT NULL)
      AND (state = 'committed') = (consumedAt IS NOT NULL)
      AND (state = 'cancelled') = (cancelledAt IS NOT NULL)
      AND (state = 'expired') = (expiredAt IS NOT NULL)),
    CONSTRAINT continuity_intents_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000'
      AND COALESCE(TIMESTAMPDIFF(MICROSECOND, createdAt, expiresAt) = 600000000, FALSE)
      AND sourceRevocationEpoch <= TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00.000', createdAt) / 1000
      AND (consumedAt IS NULL OR consumedAt >= createdAt AND consumedAt < expiresAt)
      AND (cancelledAt IS NULL OR cancelledAt >= createdAt AND cancelledAt < expiresAt)
      AND (expiredAt IS NULL OR expiredAt >= expiresAt))
  ) ENGINE=InnoDB` },
  { table: "referrerEmploymentEvents", createSql: `CREATE TABLE IF NOT EXISTS referrerEmploymentEvents (
    canonicalPersonId int NOT NULL,
    canonicalUserId int NOT NULL,
    employmentVersion int unsigned NOT NULL,
    operationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    intentId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version tinyint unsigned NOT NULL,
    kind enum('verified','moved','gap') NOT NULL,
    previousCompanyDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    nextCompanyDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    previousWorkEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
    nextWorkEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
    previousVerifiedAt datetime(3) NULL,
    verifiedAt datetime(3) NULL,
    endedAt datetime(3) NULL,
    createdAt datetime(3) NOT NULL,
    PRIMARY KEY (canonicalPersonId, employmentVersion),
    UNIQUE KEY employment_events_operation_unique (canonicalPersonId, operationId),
    UNIQUE KEY employment_events_intent_unique (intentId),
    KEY employment_events_user_idx (canonicalUserId, employmentVersion),
    CONSTRAINT employment_events_person_fk FOREIGN KEY (canonicalPersonId)
      REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT employment_events_user_fk FOREIGN KEY (canonicalUserId)
      REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT employment_events_intent_fk FOREIGN KEY (intentId)
      REFERENCES referrerContinuityIntents (intentId) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT employment_events_scalars_ck CHECK (version = 1 AND employmentVersion >= 1
      AND canonicalPersonId > 0 AND canonicalUserId > 0),
    CONSTRAINT employment_events_uuid_ck CHECK (
      REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
      AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
    CONSTRAINT employment_events_fingerprints_ck CHECK (
      (previousWorkEmailFingerprint IS NULL OR REGEXP_LIKE(previousWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))
      AND (nextWorkEmailFingerprint IS NULL OR REGEXP_LIKE(nextWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))),
    CONSTRAINT employment_events_domains_ck CHECK (
      (previousCompanyDomain IS NULL OR REGEXP_LIKE(previousCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))
      AND (nextCompanyDomain IS NULL OR REGEXP_LIKE(nextCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))),
    CONSTRAINT employment_events_previous_ck CHECK (
      (previousCompanyDomain IS NULL AND previousWorkEmailFingerprint IS NULL AND previousVerifiedAt IS NULL)
      OR (previousCompanyDomain IS NOT NULL AND previousWorkEmailFingerprint IS NOT NULL AND previousVerifiedAt IS NOT NULL)),
    CONSTRAINT employment_events_next_ck CHECK (
      (nextCompanyDomain IS NULL AND nextWorkEmailFingerprint IS NULL AND verifiedAt IS NULL)
      OR (nextCompanyDomain IS NOT NULL AND nextWorkEmailFingerprint IS NOT NULL AND verifiedAt IS NOT NULL)),
    CONSTRAINT employment_events_kind_ck CHECK (
      (kind = 'verified' AND previousCompanyDomain IS NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NULL)
      OR (kind = 'moved' AND previousCompanyDomain IS NOT NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)
      OR (kind = 'gap' AND nextCompanyDomain IS NULL
        AND ((previousCompanyDomain IS NULL AND endedAt IS NULL)
          OR (previousCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)))),
    CONSTRAINT employment_events_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000'
      AND (previousVerifiedAt IS NULL OR previousVerifiedAt >= '1000-01-01 00:00:00.000' AND previousVerifiedAt <= createdAt)
      AND (verifiedAt IS NULL OR verifiedAt >= '1000-01-01 00:00:00.000' AND verifiedAt <= createdAt))
  ) ENGINE=InnoDB` },
  // D-099 slice A (D-374, 0127): one sourced referral-bonus figure per company and
  // the reports filed about it. Mirrors drizzle/deploy/0127_company_referral_bonuses.sql.
  { table: "companyReferralBonuses", createSql: `CREATE TABLE IF NOT EXISTS \`companyReferralBonuses\` (\`id\` int AUTO_INCREMENT NOT NULL, \`companyId\` int NOT NULL, \`amountMinor\` bigint NOT NULL, \`currency\` char(3) NOT NULL, \`upTo\` boolean NOT NULL DEFAULT FALSE, \`scopeNote\` varchar(120) NULL, \`sourceUrl\` varchar(2048) NOT NULL, \`checkedAt\` datetime NOT NULL, \`status\` enum('published','withdrawn') NOT NULL DEFAULT 'published', \`updatedByUserId\` int NOT NULL, \`createdAt\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`companyReferralBonuses_id\` PRIMARY KEY (\`id\`), UNIQUE INDEX \`company_referral_bonuses_company_unique\` (\`companyId\`), CONSTRAINT \`company_referral_bonuses_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE) ENGINE=InnoDB` },
  { table: "companyBonusReports", createSql: `CREATE TABLE IF NOT EXISTS \`companyBonusReports\` (\`id\` int AUTO_INCREMENT NOT NULL, \`companyId\` int NOT NULL, \`reporterUserId\` int NOT NULL, \`reason\` enum('figure_changed','source_gone','not_this_company','new_source','other') NOT NULL, \`note\` varchar(280) NULL, \`suggestedSourceUrl\` varchar(2048) NULL, \`status\` enum('open','fixed','dismissed') NOT NULL DEFAULT 'open', \`createdAt\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP, \`reviewedAt\` datetime NULL, \`reviewedByUserId\` int NULL, CONSTRAINT \`companyBonusReports_id\` PRIMARY KEY (\`id\`), INDEX \`company_bonus_reports_status_idx\` (\`status\`,\`createdAt\`), INDEX \`company_bonus_reports_reporter_idx\` (\`reporterUserId\`,\`createdAt\`), CONSTRAINT \`company_bonus_reports_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE) ENGINE=InnoDB` },
  // BANDED-schema: validation metadata only; deploy 0123 before readiness lands.
  { table: "bandedReferralBalances", createSql: `CREATE TABLE IF NOT EXISTS \`bandedReferralBalances\` (\`id\` int AUTO_INCREMENT NOT NULL PRIMARY KEY, \`userId\` int NOT NULL, \`level\` enum('early','mid','senior','executive') NOT NULL, \`includedRemaining\` int unsigned NOT NULL DEFAULT 0, \`includedCycleKey\` varchar(128) NULL, \`includedExpiresAt\` timestamp NULL, \`purchasedRemaining\` int unsigned NOT NULL DEFAULT 0, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`banded_balances_user_level_unique\` (\`userId\`,\`level\`), CONSTRAINT \`banded_balances_included_cycle\` CHECK (\`includedRemaining\` = 0 OR (\`includedCycleKey\` IS NOT NULL AND \`includedExpiresAt\` IS NOT NULL))) ENGINE=InnoDB` },
  { table: "bandedFoundingCounters", createSql: `CREATE TABLE IF NOT EXISTS \`bandedFoundingCounters\` (\`site\` enum('test','live') NOT NULL, \`planId\` enum('early_to_mid','mid_to_senior','senior_to_executive') NOT NULL, \`issuedCount\` int unsigned NOT NULL DEFAULT 0, \`reservedCount\` int unsigned NOT NULL DEFAULT 0, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (\`site\`,\`planId\`), CONSTRAINT \`banded_founding_counter_cap\` CHECK (\`issuedCount\` + \`reservedCount\` <= CASE \`planId\` WHEN 'early_to_mid' THEN 500 WHEN 'mid_to_senior' THEN 250 WHEN 'senior_to_executive' THEN 100 ELSE 0 END)) ENGINE=InnoDB` },
  { table: "bandedFoundingMemberships", createSql: `CREATE TABLE IF NOT EXISTS \`bandedFoundingMemberships\` (\`id\` int AUTO_INCREMENT NOT NULL PRIMARY KEY, \`site\` enum('test','live') NOT NULL, \`planId\` enum('early_to_mid','mid_to_senior','senior_to_executive') NOT NULL, \`userId\` int NULL, \`checkoutIntentId\` varchar(96) NOT NULL, \`subscriptionId\` varchar(80) NULL, \`status\` enum('reserved','issued','released') NOT NULL DEFAULT 'reserved', \`issuedSequence\` int unsigned NULL, \`expiresAt\` timestamp NOT NULL, \`issuedAt\` timestamp NULL, \`releasedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL, FOREIGN KEY (\`site\`,\`planId\`) REFERENCES \`bandedFoundingCounters\` (\`site\`,\`planId\`), UNIQUE INDEX \`banded_founding_checkout_unique\` (\`site\`,\`checkoutIntentId\`), UNIQUE INDEX \`banded_founding_subscription_unique\` (\`site\`,\`subscriptionId\`), UNIQUE INDEX \`banded_founding_sequence_unique\` (\`site\`,\`planId\`,\`issuedSequence\`), INDEX \`banded_founding_expiry_idx\` (\`status\`,\`expiresAt\`), CONSTRAINT \`banded_founding_sequence_cap\` CHECK (\`issuedSequence\` IS NULL OR \`issuedSequence\` BETWEEN 1 AND CASE \`planId\` WHEN 'early_to_mid' THEN 500 WHEN 'mid_to_senior' THEN 250 WHEN 'senior_to_executive' THEN 100 ELSE 0 END), CONSTRAINT \`banded_founding_state\` CHECK ((\`status\` = 'reserved' AND \`issuedSequence\` IS NULL AND \`issuedAt\` IS NULL AND \`releasedAt\` IS NULL) OR (\`status\` = 'issued' AND \`issuedSequence\` IS NOT NULL AND \`issuedAt\` IS NOT NULL AND \`releasedAt\` IS NULL) OR (\`status\` = 'released' AND \`issuedSequence\` IS NULL AND \`issuedAt\` IS NULL AND \`releasedAt\` IS NOT NULL))) ENGINE=InnoDB` },
  { table: "bandedCheckoutIntents", createSql: `CREATE TABLE IF NOT EXISTS \`bandedCheckoutIntents\` (\`id\` int AUTO_INCREMENT NOT NULL, \`site\` enum('test','live') NOT NULL, \`checkoutIntentId\` varchar(96) NOT NULL, \`userId\` int NULL, \`kind\` enum('plan','referral') NOT NULL, \`planId\` enum('early_to_mid','mid_to_senior','senior_to_executive') NULL, \`billingRoute\` enum('IN','INTL') NOT NULL, \`currency\` enum('INR','USD') NOT NULL, \`expectedTotal\` int unsigned NOT NULL, \`fingerprint\` varchar(64) NOT NULL, \`cart\` json NOT NULL, \`hostedPageId\` varchar(128) NULL, \`invoiceId\` varchar(128) NULL, \`subscriptionId\` varchar(80) NULL, \`status\` enum('creating','pending','fulfilled','requires_review','cancelled') NOT NULL DEFAULT 'creating', \`failureReason\` varchar(255) NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, \`expiresAt\` timestamp NOT NULL, \`replayDeadline\` timestamp NOT NULL, \`lastCheckedAt\` timestamp NULL, \`fulfilledAt\` timestamp NULL, CONSTRAINT \`bandedCheckoutIntents_id\` PRIMARY KEY (\`id\`), CONSTRAINT \`banded_intents_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL, UNIQUE INDEX \`banded_intents_checkout_unique\` (\`site\`,\`checkoutIntentId\`), UNIQUE INDEX \`banded_intents_hosted_page_unique\` (\`site\`,\`hostedPageId\`), UNIQUE INDEX \`banded_intents_invoice_unique\` (\`site\`,\`invoiceId\`), INDEX \`banded_intents_reconcile_idx\` (\`status\`,\`lastCheckedAt\`,\`createdAt\`), INDEX \`banded_intents_recovery_idx\` (\`userId\`,\`site\`,\`createdAt\`), CONSTRAINT \`banded_intents_expected_total_positive\` CHECK (\`expectedTotal\` > 0)) ENGINE=InnoDB` },
  { table: "seekerAgentGrants", createSql: `CREATE TABLE IF NOT EXISTS \`seekerAgentGrants\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`name\` varchar(120) NOT NULL, \`keyPrefix\` varchar(16) NOT NULL, \`keyHash\` varchar(64) NOT NULL, \`canLookup\` boolean NOT NULL DEFAULT true, \`canDraft\` boolean NOT NULL DEFAULT true, \`canSend\` boolean NOT NULL DEFAULT false, \`autoSend\` boolean NOT NULL DEFAULT false, \`maxCreditsPerAsk\` int NOT NULL, \`maxCreditsPerDay\` int NOT NULL, \`maxCreditsPerWeek\` int NOT NULL, \`maxAsksPerDay\` int NOT NULL, \`expiresAt\` timestamp NOT NULL, \`revokedAt\` timestamp NULL, \`lastUsedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, \`paymentScopes\` JSON NULL, \`allowPaidBalanceSpend\` boolean NOT NULL DEFAULT FALSE, \`maxReferralsPerGrant\` int NOT NULL DEFAULT 0, \`paidReferralsSpent\` int NOT NULL DEFAULT 0, \`allowedBands\` JSON NULL, \`allowedPlanIds\` JSON NULL, CONSTRAINT \`seekerAgentGrants_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_agent_grants_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`seeker_agent_grants_key_hash_unique\`(\`keyHash\`), INDEX \`seeker_agent_grants_user_idx\`(\`userId\`))` },
  { table: "seekerAgentControls", createSql: `CREATE TABLE IF NOT EXISTS \`seekerAgentControls\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`pausedAt\` timestamp NULL, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`seekerAgentControls_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_agent_controls_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`seeker_agent_controls_user_unique\`(\`userId\`))` },
  { table: "seekerAgentDrafts", createSql: `CREATE TABLE IF NOT EXISTS \`seekerAgentDrafts\` (\`id\` int AUTO_INCREMENT NOT NULL, \`grantId\` int NOT NULL, \`userId\` int NOT NULL, \`companySlug\` varchar(48) NOT NULL, \`targetRoleUrl\` varchar(2048) NOT NULL, \`note\` varchar(2000) NOT NULL DEFAULT '', \`jobLevel\` int NOT NULL, \`creditCost\` int NOT NULL, \`status\` ENUM('draft','discarded') NOT NULL DEFAULT 'draft', \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`seekerAgentDrafts_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_agent_drafts_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`seeker_agent_drafts_grant_idx\`(\`grantId\`,\`createdAt\`), INDEX \`seeker_agent_drafts_user_idx\`(\`userId\`,\`createdAt\`))` },
  { table: "seekerAgentEvents", createSql: `CREATE TABLE IF NOT EXISTS \`seekerAgentEvents\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`grantId\` int NULL, \`agentName\` varchar(120) NOT NULL, \`action\` varchar(48) NOT NULL, \`outcome\` ENUM('success','denied','failure') NOT NULL, \`detail\` varchar(600) NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`seekerAgentEvents_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_agent_events_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`seeker_agent_events_grant_idx\`(\`grantId\`,\`createdAt\`), INDEX \`seeker_agent_events_user_idx\`(\`userId\`,\`createdAt\`))` },
  { table: "askOrigins", createSql: `CREATE TABLE IF NOT EXISTS \`askOrigins\` (\`referralRequestId\` int NOT NULL, \`channel\` ENUM('skippy','agent') NOT NULL, \`agentGrantId\` int NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`askOrigins_referralRequestId\` PRIMARY KEY(\`referralRequestId\`), CONSTRAINT \`ask_origins_request_fk\` FOREIGN KEY (\`referralRequestId\`) REFERENCES \`referralRequests\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`ask_origins_grant_fk\` FOREIGN KEY (\`agentGrantId\`) REFERENCES \`seekerAgentGrants\` (\`id\`) ON DELETE SET NULL, INDEX \`ask_origins_channel_idx\`(\`channel\`,\`createdAt\`))` },
  { table: "billingReviewOutbox", createSql: `CREATE TABLE IF NOT EXISTS \`billingReviewOutbox\` (
 \`id\` int AUTO_INCREMENT NOT NULL PRIMARY KEY,
 \`obligationKey\` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 \`payload\` text NULL,
 \`conflictDigest\` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 \`envelope\` text NULL,
 \`submissionState\` varchar(20) NOT NULL DEFAULT 'never_submitted',
 \`updatedAt\` timestamp(3) NOT NULL,
 \`status\` varchar(16) NOT NULL DEFAULT 'pending',
 \`attempts\` int NOT NULL DEFAULT 0,
 \`nextAttemptAt\` timestamp(3) NOT NULL,
 \`leaseOwner\` varchar(64) NULL,
 \`leaseUntil\` timestamp(3) NULL,
 \`firstAttemptAt\` timestamp(3) NULL,
 \`acceptedAt\` timestamp(3) NULL,
 \`providerMessageId\` varchar(255) NULL,
 \`lastError\` varchar(80) NULL,
 \`createdAt\` timestamp(3) NOT NULL,
 UNIQUE INDEX \`billing_review_obligation_unique\` (\`obligationKey\`),
 INDEX \`billing_review_due_idx\` (\`status\`, \`nextAttemptAt\`, \`id\`)
) ENGINE=InnoDB` },
  { table: "aiToolCallLogs", createSql: `CREATE TABLE IF NOT EXISTS \`aiToolCallLogs\` (\`id\` int AUTO_INCREMENT NOT NULL, \`tool\` varchar(64) NOT NULL, \`model\` varchar(128) NOT NULL, \`tokensIn\` int NOT NULL, \`tokensOut\` int NOT NULL, \`costUsdMicros\` bigint NULL, \`planFamilyId\` varchar(32) NULL, \`userId\` int NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`aiToolCallLogs_id\` PRIMARY KEY(\`id\`), INDEX \`ai_tool_call_log_tool_idx\`(\`tool\`,\`createdAt\`))` },
  { table: "askCosts", createSql: `CREATE TABLE IF NOT EXISTS \`askCosts\` (\`id\` int AUTO_INCREMENT NOT NULL, \`referralRequestId\` int NOT NULL, \`jobLevel\` int NOT NULL, \`creditCost\` int NOT NULL, \`source\` varchar(40) NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`askCosts_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`ask_costs_request_fk\` FOREIGN KEY (\`referralRequestId\`) REFERENCES \`referralRequests\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`ask_costs_request_unique\`(\`referralRequestId\`))` },
  { table: "seekerLevels", createSql: `CREATE TABLE IF NOT EXISTS \`seekerLevels\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`level\` int NOT NULL, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`seekerLevels_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_levels_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`seeker_levels_user_unique\`(\`userId\`))` },
  { table: "askWorkItems", createSql: `CREATE TABLE IF NOT EXISTS \`askWorkItems\` (\`id\` int AUTO_INCREMENT NOT NULL, \`referralRequestId\` int NOT NULL, \`workItemId\` int NULL, \`title\` varchar(160) NOT NULL, \`kind\` ENUM('case_study','project','article','code','other') NOT NULL DEFAULT 'other', \`source\` varchar(80) NULL, \`url\` varchar(2048) NULL, \`position\` int NOT NULL DEFAULT 0, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`askWorkItems_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`ask_work_items_request_fk\` FOREIGN KEY (\`referralRequestId\`) REFERENCES \`referralRequests\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`ask_work_items_piece_fk\` FOREIGN KEY (\`workItemId\`) REFERENCES \`workItems\` (\`id\`) ON DELETE SET NULL, UNIQUE INDEX \`ask_work_items_request_piece_unique\`(\`referralRequestId\`,\`workItemId\`), INDEX \`ask_work_items_request_idx\`(\`referralRequestId\`,\`position\`))` },
  { table: "referralRequestSaves", createSql: `CREATE TABLE IF NOT EXISTS \`referralRequestSaves\` (\`id\` int AUTO_INCREMENT NOT NULL, \`referralRequestId\` int NOT NULL, \`referrerId\` int NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`referralRequestSaves_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`referral_request_save_request_referrer_unique\`(\`referralRequestId\`,\`referrerId\`), INDEX \`referral_request_save_referrer_idx\`(\`referrerId\`,\`createdAt\`), INDEX \`referral_request_save_request_idx\`(\`referralRequestId\`))` },
  { table: "referralRequestPasses", createSql: `CREATE TABLE IF NOT EXISTS \`referralRequestPasses\` (\`id\` int AUTO_INCREMENT NOT NULL, \`referralRequestId\` int NOT NULL, \`referrerId\` int NOT NULL, \`reason\` ENUM('role_not_a_fit','cannot_support','timing') NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`referralRequestPasses_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`referral_request_pass_request_referrer_unique\`(\`referralRequestId\`,\`referrerId\`), INDEX \`referral_request_pass_referrer_idx\`(\`referrerId\`,\`createdAt\`))` },
  { table: "workEmailOtpRateLimits", createSql: `CREATE TABLE IF NOT EXISTS \`workEmailOtpRateLimits\` (\`id\` int AUTO_INCREMENT NOT NULL, \`limiterKey\` varchar(96) NOT NULL, \`windowStart\` timestamp NOT NULL, \`hitCount\` int NOT NULL DEFAULT 1, \`expiresAt\` timestamp NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`workEmailOtpRateLimits_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`work_email_otp_rate_window_unique\`(\`limiterKey\`,\`windowStart\`), INDEX \`work_email_otp_rate_expiry_idx\`(\`expiresAt\`))` },
  { table: "employerPaymentFulfillments", createSql: `CREATE TABLE IF NOT EXISTS \`employerPaymentFulfillments\` (\`id\` int AUTO_INCREMENT NOT NULL, \`provider\` varchar(32) NOT NULL, \`providerOrderId\` varchar(255) NOT NULL, \`providerPaymentId\` varchar(255), \`userId\` int NOT NULL, \`pack\` ENUM('starter','growth','scale') NOT NULL, \`amount\` int NOT NULL, \`currency\` varchar(3) NOT NULL, \`status\` ENUM('creating','provider_create_in_progress','pending','processing','credited','requires_review','expired','canceled') NOT NULL DEFAULT 'creating', \`attemptCount\` int NOT NULL DEFAULT 0, \`lastError\` varchar(500), \`creditedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`employerPaymentFulfillments_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`employer_payment_provider_order_unique\`(\`provider\`,\`providerOrderId\`), UNIQUE INDEX \`employer_payment_provider_payment_unique\`(\`provider\`,\`providerPaymentId\`), INDEX \`employer_payment_user_status_idx\`(\`userId\`,\`status\`))` },
  { table: "employerAccounts", createSql: `CREATE TABLE IF NOT EXISTS \`employerAccounts\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`companyName\` varchar(160) NOT NULL, \`billingEmail\` varchar(320) NOT NULL, \`credits\` int NOT NULL DEFAULT 0, \`budgetMonthlyUsdCents\` int NOT NULL DEFAULT 0, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`employerAccounts_id\` PRIMARY KEY(\`id\`))` },
  { table: "employerTalentRefs", createSql: `CREATE TABLE IF NOT EXISTS \`employerTalentRefs\` (\`id\` int AUTO_INCREMENT NOT NULL, \`employerUserId\` int NOT NULL, \`seekerProfileUserId\` int NOT NULL, \`publicRef\` varchar(64) NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`employerTalentRefs_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`employer_talent_refs_public_unique\` UNIQUE(\`publicRef\`), CONSTRAINT \`employer_talent_refs_pair_unique\` UNIQUE(\`employerUserId\`,\`seekerProfileUserId\`), INDEX \`employer_talent_refs_scope_idx\` (\`employerUserId\`,\`publicRef\`))` },
  { table: "employerTalentIntroRequests", createSql: `CREATE TABLE IF NOT EXISTS \`employerTalentIntroRequests\` (\`id\` int AUTO_INCREMENT NOT NULL, \`employerUserId\` int NOT NULL, \`seekerProfileUserId\` int NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`employerTalentIntroRequests_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`employer_talent_intro_pair_unique\` UNIQUE(\`employerUserId\`,\`seekerProfileUserId\`))` },
  // AUDIT-talent-own-employer (0156, D-490 B6): a seeker's "hide me from" list. Additive, empty; no backfill.
  { table: "seekerTalentHides", createSql: `CREATE TABLE IF NOT EXISTS seekerTalentHides (
  id INT NOT NULL AUTO_INCREMENT,
  seekerUserId INT NOT NULL,
  companyId INT NULL,
  companyKey VARCHAR(255) NOT NULL,
  companyName VARCHAR(160) NOT NULL,
  companyDomain VARCHAR(255) NULL,
  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY seeker_talent_hides_seeker_company_unique (seekerUserId,companyKey),
  KEY seeker_talent_hides_company_idx (companyId),
  CONSTRAINT seeker_talent_hides_seeker_fk FOREIGN KEY (seekerUserId) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT seeker_talent_hides_company_fk FOREIGN KEY (companyId) REFERENCES companies (id) ON DELETE RESTRICT
)` },
  { table: "profileUnlocks", createSql: `CREATE TABLE IF NOT EXISTS \`profileUnlocks\` (\`id\` int AUTO_INCREMENT NOT NULL, \`employerUserId\` int NOT NULL, \`seekerProfileUserId\` int NOT NULL, \`unlockedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`creditsSpent\` int NOT NULL, CONSTRAINT \`profileUnlocks_id\` PRIMARY KEY(\`id\`))` },
  { table: "partnerModules", createSql: `CREATE TABLE IF NOT EXISTS \`partnerModules\` (\`id\` int AUTO_INCREMENT NOT NULL, \`partnerName\` varchar(160) NOT NULL, \`category\` ENUM('interview_prep','resume_vetting','skill_assessment','other') NOT NULL, \`headline\` varchar(255) NOT NULL, \`description\` text NOT NULL, \`targetRoles\` text, \`ctaLabel\` varchar(80) NOT NULL, \`ctaUrl\` varchar(1024) NOT NULL, \`isActive\` boolean NOT NULL DEFAULT true, \`impressions\` int NOT NULL DEFAULT 0, \`clicks\` int NOT NULL DEFAULT 0, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`partnerModules_id\` PRIMARY KEY(\`id\`))` },
  { table: "userFollows", createSql: `CREATE TABLE IF NOT EXISTS \`userFollows\` (\`id\` int AUTO_INCREMENT NOT NULL, \`followerUserId\` int NOT NULL, \`followingUserId\` int NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`userFollows_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`user_follows_pair_unique\`(\`followerUserId\`, \`followingUserId\`), INDEX \`user_follows_following_idx\`(\`followingUserId\`))` },
  { table: "promoCreditGrants", createSql: `CREATE TABLE IF NOT EXISTS \`promoCreditGrants\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`role\` ENUM('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`tokenCount\` int NOT NULL, \`creditsRemaining\` int NOT NULL, \`status\` ENUM('active','exhausted','expired','revoked') NOT NULL DEFAULT 'active', \`source\` varchar(40) NOT NULL DEFAULT 'first_paid_invoice', \`providerRef\` varchar(255) NULL, \`grantedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`expiresAt\` timestamp NOT NULL, \`consumedAt\` timestamp NULL, \`revokedAt\` timestamp NULL, \`revokedReason\` varchar(255) NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`promoCreditGrants_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`promo_grant_user_role_unique\`(\`userId\`,\`role\`), INDEX \`promo_grant_user_status_idx\`(\`userId\`,\`role\`,\`status\`))` },
  { table: "giftSubscriptionFulfillments", createSql: `CREATE TABLE IF NOT EXISTS \`giftSubscriptionFulfillments\` (\`id\` int AUTO_INCREMENT NOT NULL, \`giftId\` varchar(150) NOT NULL, \`provider\` varchar(32) NOT NULL DEFAULT 'chargebee', \`buyerUserId\` int NULL, \`receiverEmail\` varchar(70) NULL, \`recipientUserId\` int NULL, \`role\` ENUM('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`plan\` ENUM('pro','max') NULL, \`currency\` varchar(3) NULL, \`amount\` int NULL, \`subscriptionId\` varchar(80) NULL, \`providerStatus\` varchar(20) NULL, \`fulfillmentStatus\` ENUM('pending','credited','conflict','expired','cancelled') NOT NULL DEFAULT 'pending', \`failureReason\` varchar(255) NULL, \`creditedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`giftSubscriptionFulfillments_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`gift_fulfillment_gift_unique\`(\`giftId\`), INDEX \`gift_fulfillment_receiver_idx\`(\`receiverEmail\`,\`fulfillmentStatus\`), INDEX \`gift_fulfillment_buyer_idx\`(\`buyerUserId\`,\`createdAt\`), INDEX \`gift_fulfillment_subscription_idx\`(\`subscriptionId\`))` },
  { table: "safetyReports", createSql: `CREATE TABLE IF NOT EXISTS \`safetyReports\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`reporterUserId\` int NOT NULL, \`reason\` varchar(80) NOT NULL, \`details\` text NULL, \`referralRequestId\` int NULL, \`reportedUserId\` int NULL, \`urgent\` boolean NOT NULL DEFAULT false, \`status\` ENUM('open','under_review','resolved','dismissed') NOT NULL DEFAULT 'open', \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`safetyReports_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`safety_reports_reporter_fk\` FOREIGN KEY (\`reporterUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`safety_reports_reporter_idx\`(\`reporterUserId\`), INDEX \`safety_reports_status_idx\`(\`status\`))` },
  { table: "companySuggestions", createSql: `CREATE TABLE IF NOT EXISTS \`companySuggestions\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`submitterUserId\` int NOT NULL, \`companyName\` varchar(160) NOT NULL, \`website\` varchar(512) NULL, \`jobFunction\` varchar(32) NULL, \`role\` ENUM('seeker','employee') NOT NULL DEFAULT 'seeker', \`status\` ENUM('open','under_review','approved','dismissed') NOT NULL DEFAULT 'open', \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`companySuggestions_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`company_suggestions_submitter_fk\` FOREIGN KEY (\`submitterUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`company_suggestions_submitter_idx\`(\`submitterUserId\`), INDEX \`company_suggestions_status_idx\`(\`status\`))` },
  { table: "workItems", createSql: `CREATE TABLE IF NOT EXISTS \`workItems\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`title\` varchar(160) NOT NULL, \`kind\` ENUM('case_study','project','article','code','other') NOT NULL DEFAULT 'other', \`source\` varchar(80) NULL, \`url\` varchar(2048) NULL, \`pinned\` boolean NOT NULL DEFAULT false, \`visibleOnProfile\` boolean NOT NULL DEFAULT false, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`workItems_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`work_items_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`work_items_user_idx\`(\`userId\`))` },
  { table: "askDrafts", createSql: `CREATE TABLE IF NOT EXISTS \`askDrafts\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`companySlug\` varchar(64) NOT NULL, \`targetRoleUrl\` varchar(2048) NOT NULL, \`note\` varchar(600) NOT NULL DEFAULT '', \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`askDrafts_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`ask_drafts_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`ask_drafts_user_unique\`(\`userId\`))` },
  { table: "dataExports", createSql: `CREATE TABLE IF NOT EXISTS \`dataExports\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`status\` varchar(16) NOT NULL DEFAULT 'requested', \`activeKey\` varchar(40) NULL, \`fileName\` varchar(120) NULL, \`byteSize\` int NOT NULL DEFAULT 0, \`zipData\` longblob NULL, \`failureNote\` varchar(200) NULL, \`requestedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`readyAt\` timestamp NULL DEFAULT NULL, \`expiresAt\` timestamp NULL DEFAULT NULL, CONSTRAINT \`dataExports_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`data_exports_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`data_exports_active_unique\`(\`activeKey\`), INDEX \`data_exports_user_idx\`(\`userId\`, \`requestedAt\`))` },
  { table: "moderationEvents", createSql: `CREATE TABLE IF NOT EXISTS \`moderationEvents\` (\`id\` int AUTO_INCREMENT NOT NULL, \`reportId\` int NOT NULL, \`actorKind\` varchar(12) NOT NULL, \`actorUserId\` int NULL, \`kind\` varchar(32) NOT NULL, \`note\` varchar(600) NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`moderationEvents_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`moderation_events_report_fk\` FOREIGN KEY (\`reportId\`) REFERENCES \`safetyReports\` (\`id\`) ON DELETE CASCADE, INDEX \`moderation_events_report_idx\`(\`reportId\`, \`createdAt\`))` },
  { table: "moderationEvidence", createSql: `CREATE TABLE IF NOT EXISTS \`moderationEvidence\` (\`id\` int AUTO_INCREMENT NOT NULL, \`reportId\` int NOT NULL, \`seq\` int NOT NULL, \`sender\` varchar(10) NOT NULL, \`body\` text NOT NULL, \`sentAt\` timestamp NOT NULL, \`capturedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`moderationEvidence_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`moderation_evidence_report_fk\` FOREIGN KEY (\`reportId\`) REFERENCES \`safetyReports\` (\`id\`) ON DELETE CASCADE, INDEX \`moderation_evidence_report_idx\`(\`reportId\`, \`seq\`))` },
  { table: "accountPreferences", createSql: `CREATE TABLE IF NOT EXISTS \`accountPreferences\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`timeZone\` varchar(64) NULL, \`dateFormat\` varchar(8) NULL, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`accountPreferences_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`account_preferences_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`account_preferences_user_unique\`(\`userId\`))` },
  { table: "seekerAlerts", createSql: `CREATE TABLE IF NOT EXISTS \`seekerAlerts\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`companyDomain\` varchar(255) NOT NULL, \`paused\` boolean NOT NULL DEFAULT false, \`notifiedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`seekerAlerts_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`seeker_alerts_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`seeker_alerts_user_domain_unique\`(\`userId\`,\`companyDomain\`), INDEX \`seeker_alerts_user_idx\`(\`userId\`), INDEX \`seeker_alerts_domain_idx\`(\`companyDomain\`))` },
  { table: "assistantConnections", createSql: `CREATE TABLE IF NOT EXISTS \`assistantConnections\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`provider\` ENUM('chatgpt','claude','custom') NOT NULL, \`appName\` varchar(160) NOT NULL, \`scopes\` text NOT NULL, \`status\` ENUM('connected','declined','expired','revoked') NOT NULL DEFAULT 'connected', \`connectedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`lastUsedAt\` timestamp NULL, \`revokedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`assistantConnections_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`assistant_connections_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`assistant_connections_user_idx\`(\`userId\`), INDEX \`assistant_connections_status_idx\`(\`status\`))` },
  { table: "assistantTokens", createSql: `CREATE TABLE IF NOT EXISTS \`assistantTokens\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`name\` varchar(160) NOT NULL, \`tokenHash\` varchar(128) NOT NULL, \`prefix\` varchar(16) NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`lastUsedAt\` timestamp NULL, \`revokedAt\` timestamp NULL, CONSTRAINT \`assistantTokens_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`assistant_tokens_user_name_unique\`(\`userId\`,\`name\`), CONSTRAINT \`assistant_tokens_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`assistant_tokens_user_idx\`(\`userId\`))` },
  { table: "developerApps", createSql: `CREATE TABLE IF NOT EXISTS \`developerApps\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`name\` varchar(160) NOT NULL, \`kind\` ENUM('web_app','agent_mcp','server_integration') NOT NULL, \`description\` text NOT NULL, \`website\` varchar(512) NULL, \`redirectUrls\` text NOT NULL, \`scopes\` text NOT NULL, \`status\` ENUM('test','in_review','live','rejected','suspended') NOT NULL DEFAULT 'test', \`rejectReasons\` text NULL, \`webhookUrl\` varchar(512) NULL, \`clientId\` varchar(64) NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`developerApps_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`developer_apps_client_id_unique\`(\`clientId\`), CONSTRAINT \`developer_apps_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`developer_apps_user_idx\`(\`userId\`), INDEX \`developer_apps_status_idx\`(\`status\`))` },
  { table: "assistantApprovals", createSql: `CREATE TABLE IF NOT EXISTS \`assistantApprovals\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`userId\` int NOT NULL, \`connectionId\` int NULL, \`kind\` ENUM('ask_send','credit_spend','checkout_prepare') NOT NULL, \`status\` ENUM('pending','approved','declined','expired') NOT NULL DEFAULT 'pending', \`provider\` varchar(80) NOT NULL, \`companyDomain\` varchar(255) NULL, \`role\` varchar(180) NULL, \`note\` text NULL, \`creditCount\` int NULL, \`slotCount\` int NULL, \`grantId\` int NULL, \`expiresAt\` timestamp NOT NULL, \`decidedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`assistantApprovals_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`assistant_approvals_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`assistant_approvals_connection_fk\` FOREIGN KEY (\`connectionId\`) REFERENCES \`assistantConnections\` (\`id\`) ON DELETE SET NULL, CONSTRAINT \`assistant_approvals_grant_fk\` FOREIGN KEY (\`grantId\`) REFERENCES \`seekerAgentGrants\` (\`id\`) ON DELETE SET NULL, INDEX \`assistant_approvals_user_idx\`(\`userId\`), INDEX \`assistant_approvals_status_idx\`(\`status\`), INDEX \`assistant_approvals_expiry_idx\`(\`expiresAt\`), INDEX \`assistant_approvals_grant_idx\`(\`grantId\`,\`createdAt\`))` },
  { table: "oauthClients", createSql: `CREATE TABLE IF NOT EXISTS \`oauthClients\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`clientId\` varchar(64) NOT NULL, \`clientName\` varchar(160) NOT NULL, \`redirectUris\` text NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE INDEX \`oauthClients_clientId_unique\`(\`clientId\`))` },
  { table: "oauthAuthCodes", createSql: `CREATE TABLE IF NOT EXISTS \`oauthAuthCodes\` (\`id\` int AUTO_INCREMENT PRIMARY KEY, \`codeHash\` varchar(64) NOT NULL, \`clientId\` varchar(64) NOT NULL, \`userId\` int NOT NULL, \`redirectUri\` varchar(512) NOT NULL, \`codeChallenge\` varchar(64) NOT NULL, \`expiresAt\` timestamp NOT NULL, \`usedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE INDEX \`oauthAuthCodes_codeHash_unique\`(\`codeHash\`), CONSTRAINT \`oauth_auth_codes_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, INDEX \`oauth_auth_codes_user_idx\`(\`userId\`), INDEX \`oauth_auth_codes_expiry_idx\`(\`expiresAt\`))` },
  { table: "companies", createSql: `CREATE TABLE IF NOT EXISTS \`companies\` (\`id\` int AUTO_INCREMENT NOT NULL, \`slug\` varchar(48) NOT NULL, \`name\` varchar(160) NOT NULL, \`initials\` varchar(4) NOT NULL, \`industry\` varchar(80) NOT NULL, \`location\` varchar(80) NOT NULL, \`functions\` text NOT NULL, \`blurb\` varchar(240) NOT NULL, \`status\` enum('listed','hidden') NOT NULL DEFAULT 'listed', \`sortOrder\` int NOT NULL DEFAULT 0, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`companies_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`companies_slug_unique\`(\`slug\`), INDEX \`companies_status_sort_idx\`(\`status\`,\`sortOrder\`))` },
  { table: "companyDomains", createSql: `CREATE TABLE IF NOT EXISTS \`companyDomains\` (\`id\` int AUTO_INCREMENT NOT NULL, \`companyId\` int NOT NULL, \`domain\` varchar(255) NOT NULL, \`isPrimary\` boolean NOT NULL DEFAULT false, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`companyDomains_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`companyDomains_companyId_companies_id_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\`(\`id\`) ON DELETE CASCADE ON UPDATE RESTRICT, UNIQUE INDEX \`company_domains_domain_unique\`(\`domain\`), INDEX \`company_domains_company_idx\`(\`companyId\`))` },
  { table: "jobRuns", createSql: `CREATE TABLE IF NOT EXISTS \`jobRuns\` (\`id\` int AUTO_INCREMENT NOT NULL, \`jobName\` varchar(64) NOT NULL, \`windowKey\` varchar(32) NOT NULL, \`status\` enum('running','succeeded','failed') NOT NULL DEFAULT 'running', \`attempt\` int NOT NULL DEFAULT 1, \`leaseOwner\` varchar(64) NOT NULL, \`startedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`leaseExpiresAt\` timestamp NOT NULL, \`finishedAt\` timestamp NULL, \`processedCount\` int NOT NULL DEFAULT 0, \`failedCount\` int NOT NULL DEFAULT 0, \`error\` varchar(500) NULL, CONSTRAINT \`jobRuns_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`job_runs_job_window_unique\`(\`jobName\`,\`windowKey\`), INDEX \`job_runs_job_started_idx\`(\`jobName\`,\`startedAt\`))` },
  // Kit credit ledger (0089): carried-over and welcome credit grants.
  { table: "planCreditGrants", createSql: `CREATE TABLE IF NOT EXISTS \`planCreditGrants\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`role\` enum('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`source\` enum('carryover','welcome','trial') NOT NULL, \`grantKey\` varchar(64) NOT NULL, \`planId\` varchar(32) NULL, \`subscriptionId\` varchar(80) NULL, \`cycleKey\` varchar(16) NULL, \`tokenCount\` int NOT NULL, \`creditsRemaining\` int NOT NULL, \`status\` enum('active','exhausted','expired','revoked') NOT NULL DEFAULT 'active', \`grantedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`expiresAt\` timestamp NULL, \`closedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`planCreditGrants_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`plan_credit_grants_grant_key_unique\`(\`grantKey\`), INDEX \`plan_credit_grants_user_status_idx\`(\`userId\`,\`role\`,\`status\`), INDEX \`plan_credit_grants_status_expiry_idx\`(\`status\`,\`expiresAt\`), CONSTRAINT \`plan_credit_grants_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  // Subscription management (0090): billing customers, receipts, cancellation feedback.
  { table: "billingCustomers", createSql: `CREATE TABLE IF NOT EXISTS \`billingCustomers\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`role\` enum('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`provider\` varchar(32) NOT NULL DEFAULT 'chargebee', \`site\` enum('test','live') NOT NULL, \`providerCustomerId\` varchar(80) NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`billingCustomers_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`billing_customers_provider_customer_unique\`(\`provider\`,\`site\`,\`providerCustomerId\`), UNIQUE INDEX \`billing_customers_owner_unique\`(\`userId\`,\`role\`,\`provider\`,\`site\`), CONSTRAINT \`billing_customers_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  { table: "billingInvoices", createSql: `CREATE TABLE IF NOT EXISTS \`billingInvoices\` (\`id\` int AUTO_INCREMENT NOT NULL, \`provider\` varchar(32) NOT NULL DEFAULT 'chargebee', \`site\` enum('test','live') NOT NULL, \`providerInvoiceId\` varchar(80) NOT NULL, \`userId\` int NOT NULL, \`role\` enum('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`kind\` enum('subscription','credit_pack') NOT NULL, \`subscriptionId\` varchar(80) NULL, \`planId\` varchar(32) NULL, \`billingPeriod\` enum('monthly','yearly','30d','90d') NULL, \`tokenCount\` int NULL, \`amount\` int NOT NULL, \`amountRefunded\` int NOT NULL DEFAULT 0, \`currency\` varchar(3) NOT NULL, \`status\` enum('paid','refunded','partially_refunded','payment_due','not_paid','voided') NOT NULL, \`paidAt\` timestamp NULL, \`resourceVersion\` bigint NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`billingInvoices_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`billing_invoices_provider_invoice_unique\`(\`provider\`,\`site\`,\`providerInvoiceId\`), INDEX \`billing_invoices_owner_paid_idx\`(\`userId\`,\`role\`,\`paidAt\`), CONSTRAINT \`billing_invoices_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  { table: "subscriptionCancellationFeedback", createSql: `CREATE TABLE IF NOT EXISTS \`subscriptionCancellationFeedback\` (\`id\` int AUTO_INCREMENT NOT NULL, \`userId\` int NOT NULL, \`role\` enum('job_seeker','referrer') NOT NULL DEFAULT 'job_seeker', \`subscriptionId\` varchar(80) NOT NULL, \`reason\` enum('got_job','too_expensive','not_using','missing_feature','other') NOT NULL, \`outcome\` enum('cancelled','paused') NOT NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT \`subscriptionCancellationFeedback_id\` PRIMARY KEY(\`id\`), INDEX \`subscription_cancellation_feedback_user_idx\`(\`userId\`,\`createdAt\`), CONSTRAINT \`subscription_cancellation_feedback_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  // Kit landed journey + private thank-you wall (0108, §3b row 20 slices C/D).
  { table: "landedJourney", createSql: `CREATE TABLE IF NOT EXISTS \`landedJourney\` (\`id\` int AUTO_INCREMENT NOT NULL, \`referralRequestId\` int NOT NULL, \`seekerUserId\` int NOT NULL, \`referrerUserId\` int NOT NULL, \`thankYouMessage\` text NULL, \`shareOnWall\` boolean NOT NULL DEFAULT false, \`payForwardChoice\` varchar(12) NULL, \`deliveredAt\` timestamp NULL, \`conversationMessageId\` int NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`landedJourney_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`landed_journey_request_unique\`(\`referralRequestId\`), INDEX \`landed_journey_referrer_wall_idx\`(\`referrerUserId\`,\`shareOnWall\`), CONSTRAINT \`landed_journey_request_fk\` FOREIGN KEY (\`referralRequestId\`) REFERENCES \`referralRequests\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`landed_journey_seeker_fk\` FOREIGN KEY (\`seekerUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`landed_journey_referrer_fk\` FOREIGN KEY (\`referrerUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  // D-057-session-gate (0116): in-session work-email step-up challenges and proofs.
  { table: "referrerStepUps", createSql: `CREATE TABLE IF NOT EXISTS \`referrerStepUps\` (\`id\` int AUTO_INCREMENT NOT NULL, \`challengeIdHash\` varchar(64) NOT NULL, \`userId\` int NOT NULL, \`sessionKeyHash\` varchar(64) NOT NULL, \`purpose\` enum('referrer_actions') NOT NULL, \`emailFingerprint\` varchar(80) NOT NULL, \`workEmailDomain\` varchar(255) NOT NULL, \`codeHash\` varchar(64) NOT NULL, \`codeExpiresAt\` timestamp NOT NULL, \`attempts\` int NOT NULL DEFAULT 0, \`verifiedAt\` timestamp NULL, \`proofExpiresAt\` timestamp NULL, \`revokedAt\` timestamp NULL, \`revokedReason\` enum('superseded','logout') NULL, \`createdAt\` timestamp NOT NULL, CONSTRAINT \`referrerStepUps_id\` PRIMARY KEY(\`id\`), UNIQUE INDEX \`referrer_step_ups_challenge_unique\`(\`challengeIdHash\`), INDEX \`referrer_step_ups_proof_idx\`(\`userId\`,\`sessionKeyHash\`,\`purpose\`,\`verifiedAt\`), CONSTRAINT \`referrer_step_ups_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE)` },
  // Job catalog (0120, D-174-job-catalog packet section 5.5): board sources
  // registered with evidence and the catalog rows fetched from them. Both
  // start empty; the sync job writes nothing while JOB_CATALOG_ENABLED is
  // false.
  { table: "companyJobSources", createSql: `CREATE TABLE IF NOT EXISTS \`companyJobSources\` (\`id\` int AUTO_INCREMENT NOT NULL, \`companyId\` int NOT NULL, \`provider\` varchar(20) NOT NULL, \`boardToken\` varchar(120) NOT NULL, \`evidenceUrl\` varchar(2048) NOT NULL, \`verifiedAt\` timestamp NULL, \`lastFetchedAt\` timestamp NULL, \`lastCount\` int NULL, \`etag\` varchar(255) NULL, \`lastFailure\` varchar(500) NULL, \`lastFailureText\` varchar(500) NULL, \`lastFailureAt\` timestamp NULL, \`consecutiveNotFound\` int NOT NULL DEFAULT 0, \`status\` enum('verified','unverified','failing','dead') NOT NULL DEFAULT 'unverified', \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, CONSTRAINT \`companyJobSources_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`company_job_sources_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`company_job_sources_provider_token_unique\`(\`provider\`,\`boardToken\`), INDEX \`company_job_sources_company_idx\`(\`companyId\`))` },
  { table: "catalogJobs", createSql: `CREATE TABLE IF NOT EXISTS \`catalogJobs\` (\`id\` int AUTO_INCREMENT NOT NULL, \`companyId\` int NOT NULL, \`sourceId\` int NOT NULL, \`externalId\` varchar(190) NOT NULL, \`title\` varchar(300) NOT NULL, \`rawLocation\` varchar(300) NULL, \`locations\` text NOT NULL, \`workMode\` enum('onsite','hybrid','remote','unknown') NOT NULL DEFAULT 'unknown', \`department\` varchar(200) NULL, \`jobFunction\` varchar(60) NULL, \`level\` int NOT NULL, \`applyUrl\` varchar(2048) NOT NULL, \`snippet\` varchar(400) NOT NULL DEFAULT '', \`publishedAt\` timestamp NULL, \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, \`firstSeenAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`lastSeenAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, \`closedAt\` timestamp NULL, \`employmentType\` enum('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin NULL, \`salaryMin\` int NULL, \`salaryMax\` int NULL, \`salaryCurrency\` char(3) CHARACTER SET ascii COLLATE ascii_bin NULL, \`salaryPeriod\` enum('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin NULL, \`dedupeKey\` char(64) CHARACTER SET ascii COLLATE ascii_bin NULL, CONSTRAINT \`catalogJobs_id\` PRIMARY KEY(\`id\`), CONSTRAINT \`catalog_jobs_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE, CONSTRAINT \`catalog_jobs_source_fk\` FOREIGN KEY (\`sourceId\`) REFERENCES \`companyJobSources\` (\`id\`) ON DELETE CASCADE, UNIQUE INDEX \`catalog_jobs_source_external_unique\`(\`sourceId\`,\`externalId\`), INDEX \`catalog_jobs_company_closed_idx\`(\`companyId\`,\`closedAt\`), INDEX \`catalog_jobs_company_level_idx\`(\`companyId\`,\`level\`), FULLTEXT INDEX \`catalog_jobs_title_fulltext\`(\`title\`), INDEX \`catalog_jobs_dedupe_idx\`(\`dedupeKey\`))` },
  { table: "companySeoSnapshots", createSql: `CREATE TABLE IF NOT EXISTS \`companySeoSnapshots\` (\`domain\` varchar(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, \`companyId\` int NULL, \`schemaVersion\` tinyint unsigned NOT NULL DEFAULT 1, \`refreshGeneration\` bigint unsigned NOT NULL DEFAULT 0, \`generation\` bigint unsigned NULL, \`payload\` json NULL, \`digest\` char(64) CHARACTER SET ascii COLLATE ascii_bin NULL, \`checkedAt\` datetime(3) NULL, \`expiresAt\` datetime(3) NULL, \`generatedAt\` datetime(3) NULL, \`contentLastmod\` datetime(3) NULL, \`updatedAt\` datetime(3) NOT NULL, CONSTRAINT \`companySeoSnapshots_domain\` PRIMARY KEY (\`domain\`), CONSTRAINT \`company_seo_snapshots_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE SET NULL ON UPDATE RESTRICT, INDEX \`company_seo_snapshots_expiry_idx\` (\`expiresAt\`,\`domain\`), INDEX \`company_seo_snapshots_company_idx\` (\`companyId\`)) ENGINE=InnoDB` },
  // 0135: declaration only. Startup checks the complete contract and never runs DDL.
  { table: "sessionRevocations", createSql: `CREATE TABLE IF NOT EXISTS \`sessionRevocations\` (
    \`sessionChainId\` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    \`userId\` INT NOT NULL,
    \`revokedAt\` DATETIME(3) NOT NULL,
    \`reason\` ENUM('logout') NOT NULL,
    PRIMARY KEY (\`sessionChainId\`),
    KEY \`session_revocations_user_idx\` (\`userId\`),
    CONSTRAINT \`session_revocations_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT \`session_revocations_user_ck\` CHECK (\`userId\` > 0),
    CONSTRAINT \`session_revocations_uuid_ck\` CHECK (REGEXP_LIKE(\`sessionChainId\`, '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', 'c')),
    CONSTRAINT \`session_revocations_reason_ck\` CHECK (\`reason\` = 'logout')
  ) ENGINE=InnoDB` },

  // AUDIT-appeal-path (0157, D-490 B9): declaration/readiness only, never executed here.
  { table: "moderationDecisions", createSql: `CREATE TABLE IF NOT EXISTS \`moderationDecisions\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`userId\` INT NOT NULL,
  \`reportId\` INT NULL,
  \`kind\` ENUM('warning','restriction','suspension','ban') NOT NULL,
  \`reason\` VARCHAR(600) NOT NULL,
  \`issuedByUserId\` INT NULL,
  \`issuedAt\` TIMESTAMP NOT NULL,
  \`appealDeadlineAt\` TIMESTAMP NOT NULL,
  \`noticeTokenHash\` VARCHAR(64) NOT NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`moderation_decisions_notice_token_unique\` (\`noticeTokenHash\`),
  KEY \`moderation_decisions_user_idx\` (\`userId\`,\`issuedAt\`),
  KEY \`moderation_decisions_report_idx\` (\`reportId\`),
  KEY \`moderation_decisions_issuer_idx\` (\`issuedByUserId\`),
  CONSTRAINT \`moderation_decisions_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`moderation_decisions_report_fk\` FOREIGN KEY (\`reportId\`) REFERENCES \`safetyReports\` (\`id\`) ON DELETE SET NULL,
  CONSTRAINT \`moderation_decisions_issuer_fk\` FOREIGN KEY (\`issuedByUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "moderationAppeals", createSql: `CREATE TABLE IF NOT EXISTS \`moderationAppeals\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`decisionId\` INT NOT NULL,
  \`userId\` INT NOT NULL,
  \`statement\` TEXT NOT NULL,
  \`submittedAt\` TIMESTAMP NOT NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`moderation_appeals_decision_unique\` (\`decisionId\`),
  KEY \`moderation_appeals_user_idx\` (\`userId\`,\`submittedAt\`),
  CONSTRAINT \`moderation_appeals_decision_fk\` FOREIGN KEY (\`decisionId\`) REFERENCES \`moderationDecisions\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`moderation_appeals_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "moderationAppealAnswers", createSql: `CREATE TABLE IF NOT EXISTS \`moderationAppealAnswers\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`appealId\` INT NOT NULL,
  \`outcome\` ENUM('upheld','overturned') NOT NULL,
  \`note\` VARCHAR(500) NOT NULL,
  \`answeredByUserId\` INT NULL,
  \`answeredAt\` TIMESTAMP NOT NULL,
  \`emailStatus\` VARCHAR(16) NOT NULL DEFAULT 'pending',
  \`emailedAt\` TIMESTAMP NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`moderation_appeal_answers_appeal_unique\` (\`appealId\`),
  KEY \`moderation_appeal_answers_answered_idx\` (\`answeredAt\`),
  KEY \`moderation_appeal_answers_reviewer_idx\` (\`answeredByUserId\`),
  CONSTRAINT \`moderation_appeal_answers_appeal_fk\` FOREIGN KEY (\`appealId\`) REFERENCES \`moderationAppeals\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`moderation_appeal_answers_reviewer_fk\` FOREIGN KEY (\`answeredByUserId\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  // OUTCOME-storage (0145, D-426): private participant reports; read-only readiness metadata.
  { table: "referralOutcomeReports", createSql: `CREATE TABLE IF NOT EXISTS referralOutcomeReports (
  id INT NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  acceptEventId INT NOT NULL,
  reporterPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  reporterRole ENUM('seeker','referrer') NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT NOT NULL,
  value ENUM('referred','interview','offer','hired','no_news') NULL,
  shareWithPartner TINYINT(1) NOT NULL DEFAULT 0,
  includeInCompanyCounts TINYINT(1) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY outcome_operation_uq (reporterPersonId, operationId),
  UNIQUE KEY outcome_revision_uq (requestId, acceptEventId, reporterPersonId, revision),
  KEY outcome_latest_idx (requestId, acceptEventId, reporterPersonId, id),
  KEY outcome_accept_idx (acceptEventId),
  KEY outcome_actor_idx (actorUserId),
  CONSTRAINT outcome_request_fk FOREIGN KEY (requestId) REFERENCES referralRequests (id) ON DELETE CASCADE,
  CONSTRAINT outcome_accept_fk FOREIGN KEY (acceptEventId) REFERENCES referralTransitionEvents (id) ON DELETE CASCADE,
  CONSTRAINT outcome_person_fk FOREIGN KEY (reporterPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE,
  CONSTRAINT outcome_actor_fk FOREIGN KEY (actorUserId) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT outcome_revision_ck CHECK (revision > 0) ENFORCED,
  CONSTRAINT outcome_flags_ck CHECK (shareWithPartner IN (0,1) AND includeInCompanyCounts IN (0,1)) ENFORCED,
  CONSTRAINT outcome_removal_ck CHECK (value IS NOT NULL OR (shareWithPartner = 0 AND includeInCompanyCounts = 0)) ENFORCED,
  CONSTRAINT outcome_counts_ck CHECK (includeInCompanyCounts = 0 OR (reporterRole = 'seeker' AND value IS NOT NULL AND value <> 'no_news')) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci` },


  // AGENT-PAY-migration (0158, D-443/D-475): checkout proposals and paid-referral
  // spend admissions. Declarations only; reconcile never creates tables.
  { table: "agentCheckoutProposals", createSql: `CREATE TABLE IF NOT EXISTS \`agentCheckoutProposals\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`userId\` INT NOT NULL,
  \`grantId\` INT NOT NULL,
  \`idempotencyKey\` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`bodyHash\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`approvalId\` INT NOT NULL,
  \`site\` ENUM('test','live') NOT NULL,
  \`kind\` ENUM('plan','referral') NOT NULL,
  \`planId\` ENUM('early_to_mid','mid_to_senior','senior_to_executive') NULL,
  \`billingRoute\` ENUM('IN','INTL') NOT NULL,
  \`currency\` ENUM('INR','USD') NOT NULL,
  \`expectedTotal\` INT UNSIGNED NOT NULL,
  \`checkoutIntentId\` VARCHAR(96) NOT NULL,
  \`hostedPageId\` VARCHAR(128) NULL,
  \`checkoutUrl\` VARCHAR(2048) NULL,
  \`status\` ENUM('creating','awaiting_human_checkout','failed') NOT NULL DEFAULT 'creating',
  \`failureReason\` VARCHAR(255) NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updatedAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`agent_checkout_proposals_user_grant_key_unique\` (\`userId\`,\`grantId\`,\`idempotencyKey\`),
  UNIQUE KEY \`agent_checkout_proposals_approval_unique\` (\`approvalId\`),
  UNIQUE KEY \`agent_checkout_proposals_intent_unique\` (\`site\`,\`checkoutIntentId\`),
  KEY \`agent_checkout_proposals_user_idx\` (\`userId\`,\`createdAt\`),
  KEY \`agent_checkout_proposals_grant_idx\` (\`grantId\`),
  CONSTRAINT \`agent_checkout_proposals_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`agent_checkout_proposals_grant_fk\` FOREIGN KEY (\`grantId\`) REFERENCES \`seekerAgentGrants\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`agent_checkout_proposals_approval_fk\` FOREIGN KEY (\`approvalId\`) REFERENCES \`assistantApprovals\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`agent_checkout_proposals_total_ck\` CHECK (\`expectedTotal\` > 0),
  CONSTRAINT \`agent_checkout_proposals_page_ck\` CHECK ((\`hostedPageId\` IS NULL) = (\`checkoutUrl\` IS NULL)),
  CONSTRAINT \`agent_checkout_proposals_plan_ck\` CHECK ((\`kind\` <> 'plan') OR (\`planId\` IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  { table: "agentReferralSpends", createSql: `CREATE TABLE IF NOT EXISTS \`agentReferralSpends\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`userId\` INT NOT NULL,
  \`grantId\` INT NOT NULL,
  \`draftId\` INT NOT NULL,
  \`idempotencyKey\` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`bodyHash\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`acceptedCost\` JSON NOT NULL,
  \`band\` ENUM('early','mid','senior','executive') NOT NULL,
  \`units\` TINYINT UNSIGNED NOT NULL,
  \`status\` ENUM('admitted','executed','failed') NOT NULL DEFAULT 'admitted',
  \`approvalId\` INT NULL,
  \`requestId\` INT NULL,
  \`failureReason\` VARCHAR(255) NULL,
  \`createdAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updatedAt\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`agent_referral_spends_user_grant_key_unique\` (\`userId\`,\`grantId\`,\`idempotencyKey\`),
  KEY \`agent_referral_spends_grant_idx\` (\`grantId\`,\`createdAt\`),
  KEY \`agent_referral_spends_user_idx\` (\`userId\`,\`createdAt\`),
  KEY \`agent_referral_spends_approval_idx\` (\`approvalId\`),
  CONSTRAINT \`agent_referral_spends_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`agent_referral_spends_grant_fk\` FOREIGN KEY (\`grantId\`) REFERENCES \`seekerAgentGrants\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`agent_referral_spends_approval_fk\` FOREIGN KEY (\`approvalId\`) REFERENCES \`assistantApprovals\` (\`id\`) ON DELETE SET NULL,
  CONSTRAINT \`agent_referral_spends_units_ck\` CHECK (\`units\` IN (0, 1)),
  CONSTRAINT \`agent_referral_spends_json_ck\` CHECK (JSON_TYPE(\`acceptedCost\`) = 'OBJECT')
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  // ALERTS-migration (0147, D-455, D-475): saved job searches and the per-person, per-UTC-day digest receipts.
  { table: "seekerJobAlerts", createSql: `CREATE TABLE IF NOT EXISTS seekerJobAlerts (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  userId INT NOT NULL,
  query VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  location VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  workMode ENUM('remote','hybrid','onsite') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  companySlug VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  lastMatchedJobId INT NOT NULL DEFAULT 0,
  lastDigestAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY seekerJobAlerts_person_paused_idx (canonicalPersonId, paused),
  KEY seekerJobAlerts_user_idx (userId),
  CONSTRAINT seekerJobAlerts_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT seekerJobAlerts_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  { table: "seekerAlertDigestReceipts", createSql: `CREATE TABLE IF NOT EXISTS seekerAlertDigestReceipts (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  utcDay CHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  itemCount INT NOT NULL,
  status ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  leaseOwner CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY seekerAlertDigestReceipts_person_day_uq (canonicalPersonId, utcDay)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  // ALERTS-channels (0172, D-571): encrypted alert destinations and the per-person daily channel ledger.
  { table: "alertChannelDestinations", createSql: `CREATE TABLE IF NOT EXISTS \`alertChannelDestinations\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`canonicalPersonId\` INT NOT NULL,
  \`userId\` INT NOT NULL,
  \`channel\` ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  \`destinationCiphertext\` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  \`destinationLookup\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`destinationHint\` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  \`isActive\` BOOLEAN NOT NULL DEFAULT TRUE,
  \`verifiedAt\` DATETIME(3) NULL,
  \`verificationCodeHash\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  \`verificationExpiresAt\` DATETIME(3) NULL,
  \`verificationAttempts\` INT NOT NULL DEFAULT 0,
  \`verificationSentAt\` DATETIME(3) NULL,
  \`createdAt\` DATETIME(3) NOT NULL,
  \`updatedAt\` DATETIME(3) NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`alertChannelDestinations_person_uq\` (\`canonicalPersonId\`),
  UNIQUE KEY \`alertChannelDestinations_channel_lookup_uq\` (\`channel\`,\`destinationLookup\`),
  KEY \`alertChannelDestinations_user_idx\` (\`userId\`),
  CONSTRAINT \`alertChannelDestinations_person_fk\` FOREIGN KEY (\`canonicalPersonId\`) REFERENCES \`canonicalPeople\` (\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT \`alertChannelDestinations_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  { table: "alertChannelDeliveries", createSql: `CREATE TABLE IF NOT EXISTS \`alertChannelDeliveries\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`canonicalPersonId\` INT NOT NULL,
  \`destinationId\` INT NOT NULL,
  \`channel\` ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  \`utcDay\` CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`status\` ENUM('leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  \`leaseOwner\` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  \`leaseExpiresAt\` DATETIME(3) NULL,
  \`attemptCount\` INT NOT NULL DEFAULT 0,
  \`sentAt\` DATETIME(3) NULL,
  \`createdAt\` DATETIME(3) NOT NULL,
  \`updatedAt\` DATETIME(3) NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`alertChannelDeliveries_person_day_uq\` (\`canonicalPersonId\`,\`utcDay\`),
  KEY \`alertChannelDeliveries_destination_idx\` (\`destinationId\`),
  KEY \`alertChannelDeliveries_channel_sent_idx\` (\`channel\`,\`sentAt\`),
  CONSTRAINT \`alertChannelDeliveries_destination_fk\` FOREIGN KEY (\`destinationId\`) REFERENCES \`alertChannelDestinations\` (\`id\`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  // ATS-CONFIRM-backend-ui (0163, D-179/D-475): one verified proof per accepted referral request, globally
  // unique Message-ID replay digest, no raw message or parsed identity.
  { table: "atsReferralProofs", createSql: `CREATE TABLE IF NOT EXISTS \`atsReferralProofs\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`referralRequestId\` INT NOT NULL,
  \`verified\` BOOLEAN NOT NULL DEFAULT true,
  \`provider\` ENUM('greenhouse','lever','ashby','workday','smartrecruiters') NOT NULL,
  \`headerTimestamp\` DATETIME(3) NOT NULL,
  \`messageIdDigest\` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  \`createdAt\` DATETIME(3) NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`ats_referral_proofs_request_unique\` (\`referralRequestId\`),
  UNIQUE KEY \`ats_referral_proofs_digest_unique\` (\`messageIdDigest\`),
  CONSTRAINT \`ats_referral_proofs_request_fk\` FOREIGN KEY (\`referralRequestId\`) REFERENCES \`referralRequests\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`ats_referral_proofs_digest_ck\` CHECK (CHAR_LENGTH(\`messageIdDigest\`) = 64)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
  // CLARIFY-backend (0162, D-475): one anonymous pre-accept question/reply per claim and its outbox.
  { table: "preAcceptQuestions", createSql: `CREATE TABLE IF NOT EXISTS preAcceptQuestions (
  questionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referralRequestId INT NOT NULL,
  claimEventId INT NOT NULL,
  referrerCanonicalPersonId INT NOT NULL,
  seekerCanonicalPersonId INT NOT NULL,
  questionText VARCHAR(280) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  askedAt DATETIME(3) NOT NULL,
  replyDeadlineAt DATETIME(3) NOT NULL,
  questionIdempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  questionFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  replyText VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  repliedAt DATETIME(3) NULL,
  replyIdempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  replyFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (questionId),
  UNIQUE KEY pre_accept_questions_claim_uq (referralRequestId, claimEventId),
  UNIQUE KEY pre_accept_questions_ask_replay_uq (referrerCanonicalPersonId, questionIdempotencyKey),
  UNIQUE KEY pre_accept_questions_reply_replay_uq (seekerCanonicalPersonId, replyIdempotencyKey),
  KEY pre_accept_questions_claim_event_idx (claimEventId),
  CONSTRAINT pre_accept_questions_request_fk FOREIGN KEY (referralRequestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_claim_event_fk FOREIGN KEY (claimEventId)
    REFERENCES referralTransitionEvents (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_referrer_fk FOREIGN KEY (referrerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_seeker_fk FOREIGN KEY (seekerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_ids_ck CHECK (
    referralRequestId > 0 AND claimEventId > 0 AND referrerCanonicalPersonId > 0
    AND seekerCanonicalPersonId > 0 AND referrerCanonicalPersonId <> seekerCanonicalPersonId
  ),
  CONSTRAINT pre_accept_questions_keys_ck CHECK (
    REGEXP_LIKE(questionId, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c')
    AND REGEXP_LIKE(questionIdempotencyKey, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c')
    AND (replyIdempotencyKey IS NULL OR REGEXP_LIKE(replyIdempotencyKey, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c'))
  ),
  CONSTRAINT pre_accept_questions_fingerprints_ck CHECK (
    REGEXP_LIKE(questionFingerprint, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c')
    AND (replyFingerprint IS NULL OR REGEXP_LIKE(replyFingerprint, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c'))
  ),
  CONSTRAINT pre_accept_questions_text_ck CHECK (
    CHAR_LENGTH(questionText) BETWEEN 1 AND 280
    AND (replyText IS NULL OR CHAR_LENGTH(replyText) BETWEEN 1 AND 500)
  ),
  CONSTRAINT pre_accept_questions_window_ck CHECK (
    replyDeadlineAt > askedAt AND replyDeadlineAt <= DATE_ADD(askedAt, INTERVAL 48 HOUR)
  ),
  CONSTRAINT pre_accept_questions_reply_ck CHECK (
    (replyText IS NULL AND repliedAt IS NULL AND replyIdempotencyKey IS NULL AND replyFingerprint IS NULL)
    OR (replyText IS NOT NULL AND repliedAt IS NOT NULL AND replyIdempotencyKey IS NOT NULL AND replyFingerprint IS NOT NULL
      AND repliedAt >= askedAt AND repliedAt < replyDeadlineAt)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  { table: "preAcceptQuestionOutbox", createSql: `CREATE TABLE IF NOT EXISTS preAcceptQuestionOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  questionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation ENUM('ask','reply') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  recipientCanonicalPersonId INT NOT NULL,
  status ENUM('pending','leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending',
  attemptCount INT UNSIGNED NOT NULL DEFAULT 0,
  leaseOwner VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  nextAttemptAt DATETIME(3) NOT NULL,
  sentAt DATETIME(3) NULL,
  providerMessageId VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  failureCode VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY pre_accept_question_outbox_operation_uq (questionId, operation),
  KEY pre_accept_question_outbox_recipient_idx (recipientCanonicalPersonId, createdAt),
  KEY pre_accept_question_outbox_claim_idx (status, nextAttemptAt, leaseExpiresAt),
  CONSTRAINT pre_accept_question_outbox_question_fk FOREIGN KEY (questionId)
    REFERENCES preAcceptQuestions (questionId) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_question_outbox_recipient_fk FOREIGN KEY (recipientCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_question_outbox_recipient_ck CHECK (recipientCanonicalPersonId > 0),
  CONSTRAINT pre_accept_question_outbox_lease_ck CHECK (
    (status = _utf8mb4'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)
    OR (status <> _utf8mb4'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)
  ),
  CONSTRAINT pre_accept_question_outbox_sent_ck CHECK (
    (status = _utf8mb4'sent' AND sentAt IS NOT NULL)
    OR (status <> _utf8mb4'sent' AND sentAt IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  // WAIT-reconfirm-email (0175, D-060/D-061/D-631): one email obligation per old waiting request.
  { table: "askReconfirmEmailOutbox", createSql: `CREATE TABLE IF NOT EXISTS askReconfirmEmailOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  recipientUserId INT NOT NULL,
  status ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending',
  attemptCount INT UNSIGNED NOT NULL DEFAULT 0,
  leaseOwner VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  nextAttemptAt DATETIME(3) NOT NULL,
  sentAt DATETIME(3) NULL,
  providerMessageId VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  failureCode VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ask_reconfirm_email_outbox_request_uq (requestId),
  KEY ask_reconfirm_email_outbox_recipient_idx (recipientUserId, createdAt),
  KEY ask_reconfirm_email_outbox_claim_idx (status, nextAttemptAt, leaseExpiresAt),
  CONSTRAINT ask_reconfirm_email_outbox_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ask_reconfirm_email_outbox_recipient_fk FOREIGN KEY (recipientUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ask_reconfirm_email_outbox_request_ck CHECK (requestId > 0),
  CONSTRAINT ask_reconfirm_email_outbox_recipient_ck CHECK (recipientUserId > 0),
  CONSTRAINT ask_reconfirm_email_outbox_lease_ck CHECK (
    (status = _utf8mb4'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)
    OR (status <> _utf8mb4'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)
  ),
  CONSTRAINT ask_reconfirm_email_outbox_sent_ck CHECK (
    (status = _utf8mb4'sent' AND sentAt IS NOT NULL)
    OR (status <> _utf8mb4'sent' AND sentAt IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  // ASK-held-email (0199, D-060, D-047): one pending-action email per waiting request held for credit.
  { table: "coverageHeldEmailOutbox", createSql: `CREATE TABLE IF NOT EXISTS coverageHeldEmailOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  recipientUserId INT NOT NULL,
  status ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending',
  attemptCount INT UNSIGNED NOT NULL DEFAULT 0,
  leaseOwner VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  nextAttemptAt DATETIME(3) NOT NULL,
  sentAt DATETIME(3) NULL,
  providerMessageId VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  failureCode VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY coverage_held_email_outbox_request_uq (requestId),
  KEY coverage_held_email_outbox_recipient_idx (recipientUserId, createdAt),
  KEY coverage_held_email_outbox_claim_idx (status, nextAttemptAt, leaseExpiresAt),
  CONSTRAINT coverage_held_email_outbox_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT coverage_held_email_outbox_recipient_fk FOREIGN KEY (recipientUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coverage_held_email_outbox_request_ck CHECK (requestId > 0),
  CONSTRAINT coverage_held_email_outbox_recipient_ck CHECK (recipientUserId > 0),
  CONSTRAINT coverage_held_email_outbox_lease_ck CHECK (
    (status = _utf8mb4'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)
    OR (status <> _utf8mb4'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)
  ),
  CONSTRAINT coverage_held_email_outbox_sent_ck CHECK (
    (status = _utf8mb4'sent' AND sentAt IS NOT NULL)
    OR (status <> _utf8mb4'sent' AND sentAt IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin` },
  // FLYWHEEL-supply-migration (0141, D-473): supply reward grants; read-only readiness metadata.
  { table: "supplyRewardGrants", createSql: `CREATE TABLE IF NOT EXISTS supplyRewardGrants (
  id INT NOT NULL AUTO_INCREMENT,
  inviterCanonicalPersonId INT NOT NULL,
  inviterUserId INT NOT NULL,
  joinerCanonicalPersonId INT NOT NULL,
  joinerUserId INT NOT NULL,
  companyKey VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  companyDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invitationId INT NOT NULL,
  status ENUM('pending_first_decision','unlocked','capped','expired') NOT NULL DEFAULT 'pending_first_decision',
  grantedMonthKey VARCHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL,
  unitsGranted INT NOT NULL DEFAULT 3,
  unitsRemaining INT NOT NULL DEFAULT 0,
  unlockedAt DATETIME(3) NULL,
  expiresAt DATETIME(3) NULL,
  unlockTransitionEventId INT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY supply_reward_company_uq (inviterCanonicalPersonId, companyKey),
  UNIQUE KEY supply_reward_joiner_uq (joinerCanonicalPersonId),
  UNIQUE KEY supply_reward_invitation_uq (invitationId),
  KEY supply_reward_available_idx (inviterCanonicalPersonId, status, expiresAt),
  KEY supply_reward_month_idx (inviterCanonicalPersonId, grantedMonthKey),
  KEY supply_reward_inviter_user_idx (inviterUserId),
  KEY supply_reward_joiner_user_idx (joinerUserId),
  CONSTRAINT supply_reward_inviter_person_fk FOREIGN KEY (inviterCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_inviter_user_fk FOREIGN KEY (inviterUserId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_joiner_person_fk FOREIGN KEY (joinerCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_joiner_user_fk FOREIGN KEY (joinerUserId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_invitation_fk FOREIGN KEY (invitationId) REFERENCES companyCoverageInvitations (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` },
];

export const DESIRED_COLUMNS: Array<{ table: string; column: string; definition: string }> = [
  // TRUST-scoring-backend (0146, D-478 v1.1): private snapshot inputs and results, nullable fail-closed ratios.
  { table: "trustScoreSnapshots", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "trustScoreSnapshots", column: "personId", definition: "INT NOT NULL" },
  { table: "trustScoreSnapshots", column: "role", definition: "ENUM('referrer','seeker') NOT NULL" },
  { table: "trustScoreSnapshots", column: "scoringVersion", definition: "INT NOT NULL" },
  { table: "trustScoreSnapshots", column: "revision", definition: "INT NOT NULL" },
  { table: "trustScoreSnapshots", column: "confirmedReferrals", definition: "INT NOT NULL" },
  { table: "trustScoreSnapshots", column: "corroboratedInterviews", definition: "INT NOT NULL" },
  { table: "trustScoreSnapshots", column: "offersOrHires", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "acceptedClaims", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "completedClaims", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "lapsedClaims", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "reviewedTotal", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "repliedWithin3Days", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "decidedRequests", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "waitingRequests", definition: "INT NULL" },
  { table: "trustScoreSnapshots", column: "pitchReadinessScore", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "interviewYieldPct", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "perInterviewRatio", definition: "DECIMAL(8,1) NULL" },
  { table: "trustScoreSnapshots", column: "completionRatePct", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "timelyResponsePct", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "referralAcceptancePct", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "score", definition: "TINYINT NULL" },
  { table: "trustScoreSnapshots", column: "band", definition: "ENUM('building_record','needs_check','establishing','strong_signal','standout') NOT NULL" },
  { table: "trustScoreSnapshots", column: "checkLowInterviewYield", definition: "TINYINT(1) NOT NULL" },
  { table: "trustScoreSnapshots", column: "checkHighClaimLapse", definition: "TINYINT(1) NOT NULL" },
  { table: "trustScoreSnapshots", column: "checkLowTimelyReply", definition: "TINYINT(1) NOT NULL" },
  { table: "trustScoreSnapshots", column: "checkWeakPitchReadiness", definition: "TINYINT(1) NOT NULL" },
  { table: "trustScoreSnapshots", column: "computedAt", definition: "DATETIME(3) NOT NULL" },
  // SHARE-storage (0134, 0160): signed existing parents, binary ASCII keys, explicit UTC milliseconds.
  { table: "requestShareQuotas", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "requestShareQuotas", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "requestShareLinks", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "requestShareLinks", column: "requestId", definition: "INT NOT NULL" },
  { table: "requestShareLinks", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "requestShareLinks", column: "operationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "requestShareLinks", column: "tokenHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "requestShareLinks", column: "activeRequestKey", definition: "VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "requestShareLinks", column: "state", definition: "ENUM('active','revoked','expired') NOT NULL" },
  { table: "requestShareLinks", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "requestShareLinks", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "requestShareLinks", column: "revokedAt", definition: "DATETIME(3) NULL" },
  { table: "requestSharePublications", column: "linkId", definition: "INT UNSIGNED NOT NULL" },
  { table: "requestSharePublications", column: "companyId", definition: "INT NOT NULL" },
  { table: "requestSharePublications", column: "publicationDigest", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "requestSharePublications", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  // DRIVE-backend (0139, D-177 / D-476): exact migrated columns.
  { table: "referralDrives", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "referralDrives", column: "slug", definition: "VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralDrives", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralDrives", column: "operationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralDrives", column: "companyDomain", definition: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralDrives", column: "title", definition: "VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralDrives", column: "teamSummary", definition: "VARCHAR(2000) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralDrives", column: "state", definition: "ENUM('active','closed','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralDrives", column: "publishAttestation", definition: "TINYINT UNSIGNED NOT NULL" },
  { table: "referralDrives", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralDrives", column: "publishedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralDrives", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralDrives", column: "closedAt", definition: "DATETIME(3) NULL" },
  { table: "referralDriveRoles", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "referralDriveRoles", column: "driveId", definition: "INT UNSIGNED NOT NULL" },
  { table: "referralDriveRoles", column: "position", definition: "TINYINT UNSIGNED NOT NULL" },
  { table: "referralDriveRoles", column: "title", definition: "VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralDriveRoles", column: "provenance", definition: "ENUM('career_portal_confirmed','employee_shared') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralDriveRoles", column: "roleUrl", definition: "VARCHAR(2048) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referralDriveCoHosts", column: "driveId", definition: "INT UNSIGNED NOT NULL" },
  { table: "referralDriveCoHosts", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralDriveCoHosts", column: "verifiedDomain", definition: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralDriveCoHosts", column: "joinedAt", definition: "DATETIME(3) NOT NULL" },
  // CIRCLE-backend (0165, D-476): exact migrated columns.
  { table: "referralCircles", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "referralCircles", column: "name", definition: "VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralCircles", column: "kind", definition: "ENUM('friends','alumni','cohort','community','layoff_pod') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralCircles", column: "ownerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralCircles", column: "operationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralCircles", column: "inviteCodeHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referralCircles", column: "inviteRevokedAt", definition: "DATETIME(3) NULL" },
  { table: "referralCircles", column: "inviteOperationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referralCircles", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralCircles", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralCircleMembers", column: "circleId", definition: "INT UNSIGNED NOT NULL" },
  { table: "referralCircleMembers", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralCircleMembers", column: "role", definition: "ENUM('owner','member') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralCircleMembers", column: "joinOperationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralCircleMembers", column: "leaveOperationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referralCircleMembers", column: "joinedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralCircleMembers", column: "leftAt", definition: "DATETIME(3) NULL" },
  // REFERRAL-proof-link (0170, D-556/D-558/D-569): exact migrated columns.
  { table: "referralProofLinks", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "referralProofLinks", column: "requestId", definition: "INT NOT NULL" },
  { table: "referralProofLinks", column: "companyId", definition: "INT NOT NULL" },
  { table: "referralProofLinks", column: "companyName", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralProofLinks", column: "roleTitle", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralProofLinks", column: "referralStage", definition: "ENUM('accepted','referred') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralProofLinks", column: "referralAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralProofLinks", column: "seekerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralProofLinks", column: "referrerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralProofLinks", column: "createdByCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "referralProofLinks", column: "operationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralProofLinks", column: "tokenHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralProofLinks", column: "liveRequestKey", definition: "VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referralProofLinks", column: "state", definition: "ENUM('awaiting_consent','active','revoked','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "referralProofLinks", column: "seekerConsentAt", definition: "DATETIME(3) NULL" },
  { table: "referralProofLinks", column: "referrerConsentAt", definition: "DATETIME(3) NULL" },
  { table: "referralProofLinks", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralProofLinks", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "referralProofLinks", column: "revokedAt", definition: "DATETIME(3) NULL" },
  // ATS-EMPLOYER-store (0174, D-179/D-553): exact migrated columns.
  { table: "atsEmployerConnections", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "atsEmployerConnections", column: "companyId", definition: "INT NOT NULL" },
  { table: "atsEmployerConnections", column: "provider", definition: "ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "workspaceId", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "companyDomain", definition: "VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "scopesJson", definition: "TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "connectedByUserId", definition: "INT NOT NULL" },
  { table: "atsEmployerConnections", column: "connectedByEmail", definition: "VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "consentAgreedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerConnections", column: "agreementVersion", definition: "VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "status", definition: "ENUM('active','needs_reauth','scope_missing','revoked') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerConnections", column: "lastVerifiedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerConnections", column: "credentialRef", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "atsEmployerConnections", column: "credentialCiphertext", definition: "TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "atsEmployerConnections", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerConnections", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerSubmissions", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "atsEmployerSubmissions", column: "companyId", definition: "INT NOT NULL" },
  { table: "atsEmployerSubmissions", column: "connectionId", definition: "INT UNSIGNED NOT NULL" },
  { table: "atsEmployerSubmissions", column: "referralRequestId", definition: "INT NOT NULL" },
  { table: "atsEmployerSubmissions", column: "provider", definition: "ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "atsJobId", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "atsCandidateId", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "atsEmployerSubmissions", column: "atsApplicationId", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "atsEmployerSubmissions", column: "atsReferralId", definition: "VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "atsEmployerSubmissions", column: "idempotencyKeyHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "fieldsDigest", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "state", definition: "ENUM('queued','sending','sent','failed','needs_reauth','reconcile_pending') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "errorCode", definition: "ENUM('auth_expired','connection_not_active','duplicate_application','form_field_missing','job_closed','job_company_mismatch','job_not_found','permission_denied','provider_unavailable','provider_unsupported','rate_limited','referrer_not_matched','request_not_accepted','scope_missing','seeker_consent_missing','validation_failed') CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "atsEmployerSubmissions", column: "attemptCount", definition: "INT NOT NULL DEFAULT 0" },
  { table: "atsEmployerSubmissions", column: "referrerActionAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerSubmissions", column: "seekerApprovedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerSubmissions", column: "approvedFieldsJson", definition: "TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "atsEmployerSubmissions", column: "seekerWithdrawnAt", definition: "DATETIME(3) NULL" },
  { table: "atsEmployerSubmissions", column: "leaseOwner", definition: "VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "atsEmployerSubmissions", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "atsEmployerSubmissions", column: "nextAttemptAt", definition: "DATETIME(3) NULL" },
  { table: "atsEmployerSubmissions", column: "sentAt", definition: "DATETIME(3) NULL" },
  { table: "atsEmployerSubmissions", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "atsEmployerSubmissions", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  // VOUCH-storage (0173, D-572): exact migrated columns.
  { table: "seekerVerifiedEmployers", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "seekerVerifiedEmployers", column: "userId", definition: "INT NOT NULL" },
  { table: "seekerVerifiedEmployers", column: "companyName", definition: "VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerVerifiedEmployers", column: "emailDomain", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerVerifiedEmployers", column: "verifiedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "seekerVerifiedEmployers", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "seekerEmployerVerificationCodes", column: "userId", definition: "INT NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "verificationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "email", definition: "VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "emailDomain", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "companyName", definition: "VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "codeHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "attempts", definition: "INT NOT NULL DEFAULT 0" },
  { table: "seekerEmployerVerificationCodes", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "seekerEmployerVerificationCodes", column: "consumedAt", definition: "DATETIME(3) NULL" },
  { table: "seekerEmployerVerificationCodes", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askPastEmployers", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "askPastEmployers", column: "referralRequestId", definition: "INT NOT NULL" },
  { table: "askPastEmployers", column: "companyName", definition: "VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "askPastEmployers", column: "emailDomain", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "askPastEmployers", column: "verifiedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askPastEmployers", column: "position", definition: "INT NOT NULL DEFAULT 0" },
  { table: "askPastEmployers", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askEvidenceBriefs", column: "id", definition: "INT UNSIGNED NOT NULL AUTO_INCREMENT" },
  { table: "askEvidenceBriefs", column: "referralRequestId", definition: "INT NOT NULL" },
  { table: "askEvidenceBriefs", column: "state", definition: "ENUM('pending','ready','unavailable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "askEvidenceBriefs", column: "briefJson", definition: "TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "askEvidenceBriefs", column: "attempts", definition: "INT NOT NULL DEFAULT 0" },
  { table: "askEvidenceBriefs", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askEvidenceBriefs", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  ...GROUP_PLAN_COLUMNS,
  ...boardDiscoverySchema.flatMap(table => table.columns),
  // 0136: declaration/readiness only; reconciliation never executes DDL.
  { table: "companyJobSources", column: "etag", definition: "VARCHAR(255) NULL" },
  { table: "companyJobSources", column: "lastFailure", definition: "VARCHAR(500) NULL" },
  // JOBS-source-failure-state (0197): additive, nullable, no default; a success clears lastFailure but never these.
  { table: "companyJobSources", column: "lastFailureText", definition: "VARCHAR(500) NULL" },
  { table: "companyJobSources", column: "lastFailureAt", definition: "TIMESTAMP NULL" },
  // JOBS-not-found-streak (0195): additive, defaulted, so a row that predates it is correct without a backfill.
  { table: "companyJobSources", column: "consecutiveNotFound", definition: "INT NOT NULL DEFAULT 0" },
  // JOBS-search-scale-migration (0155): nullable search fields; legacy rows stay NULL.
  { table: "catalogJobs", column: "employmentType", definition: "ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "catalogJobs", column: "salaryMin", definition: "INT NULL" },
  { table: "catalogJobs", column: "salaryMax", definition: "INT NULL" },
  { table: "catalogJobs", column: "salaryCurrency", definition: "CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "catalogJobs", column: "salaryPeriod", definition: "ENUM('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "catalogJobs", column: "dedupeKey", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  // OPEN-schema (0131): no timestamp defaults or runtime column migration.
  { table: "openReferralConsents", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "openReferralConsents", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "openReferralConsents", column: "actorUserId", definition: "INT NOT NULL" },
  { table: "openReferralConsents", column: "idempotencyKey", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralConsents", column: "bodyHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralConsents", column: "policyVersion", definition: "VARCHAR(32) NOT NULL" },
  { table: "openReferralConsents", column: "consent", definition: "BOOLEAN NOT NULL" },
  { table: "openReferralConsents", column: "source", definition: "ENUM('after_request','settings') NOT NULL" },
  { table: "openReferralConsents", column: "jobFunction", definition: "VARCHAR(60) NULL" },
  { table: "openReferralConsents", column: "levelBand", definition: "ENUM('early','mid','senior','executive') NULL" },
  { table: "openReferralConsents", column: "preferenceKind", definition: "ENUM('remote','region') NULL" },
  { table: "openReferralConsents", column: "countryCode", definition: "CHAR(2) NULL" },
  { table: "openReferralConsents", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralTargets", column: "consentId", definition: "INT NOT NULL" },
  { table: "openReferralTargets", column: "companyId", definition: "INT NOT NULL" },
  { table: "openReferralTargets", column: "catalogJobId", definition: "INT NOT NULL" },
  { table: "openReferralWeekCounters", column: "referrerPersonId", definition: "INT NOT NULL" },
  { table: "openReferralWeekCounters", column: "weekStart", definition: "DATE NOT NULL" },
  { table: "openReferralWeekCounters", column: "used", definition: "INT NOT NULL DEFAULT 0" },
  { table: "openReferralCardGrants", column: "tokenHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralCardGrants", column: "referrerPersonId", definition: "INT NOT NULL" },
  { table: "openReferralCardGrants", column: "seekerPersonId", definition: "INT NOT NULL" },
  { table: "openReferralCardGrants", column: "consentId", definition: "INT NOT NULL" },
  { table: "openReferralCardGrants", column: "companyId", definition: "INT NOT NULL" },
  { table: "openReferralCardGrants", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralCardGrants", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralInterests", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "openReferralInterests", column: "publicRef", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralInterests", column: "referrerPersonId", definition: "INT NOT NULL" },
  { table: "openReferralInterests", column: "seekerPersonId", definition: "INT NOT NULL" },
  { table: "openReferralInterests", column: "consentId", definition: "INT NOT NULL" },
  { table: "openReferralInterests", column: "companyId", definition: "INT NOT NULL" },
  { table: "openReferralInterests", column: "catalogJobId", definition: "INT NOT NULL" },
  { table: "openReferralInterests", column: "cardTokenHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralInterests", column: "idempotencyKey", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralInterests", column: "state", definition: "ENUM('open','accepted','closed') NOT NULL DEFAULT 'open'" },
  { table: "openReferralInterests", column: "openSlot", definition: "TINYINT GENERATED ALWAYS AS (CASE WHEN state = 'open' THEN 1 ELSE NULL END) STORED" },
  { table: "openReferralInterests", column: "referralRequestId", definition: "INT NULL" },
  { table: "openReferralInterests", column: "closedReason", definition: "ENUM('declined','expired','revoked','role_closed','access_lost') NULL" },
  { table: "openReferralInterests", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralInterests", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralInterests", column: "decidedAt", definition: "DATETIME(3) NULL" },
  { table: "openReferralOutbox", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "openReferralOutbox", column: "eventKey", definition: "VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "openReferralOutbox", column: "eventName", definition: "ENUM('consent_granted','consent_revoked','cards_viewed','interest_created','interest_accepted','interest_closed','request_created') NOT NULL" },
  { table: "openReferralOutbox", column: "consentId", definition: "INT NOT NULL" },
  { table: "openReferralOutbox", column: "interestId", definition: "INT NULL" },
  { table: "openReferralOutbox", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "openReferralOutbox", column: "deliveredAt", definition: "DATETIME(3) NULL" },
  // REACH (0132): aggregate telemetry storage, no actor columns.
  { table: "reachCompanyDays", column: "dayUtc", definition: "DATE NOT NULL" },
  { table: "reachCompanyDays", column: "companyKey", definition: "VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachCompanyDays", column: "resolvedSearches", definition: "BIGINT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "reachCompanyDays", column: "reachableSearches", definition: "BIGINT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "reachCompanyDays", column: "presentUnavailableSearches", definition: "BIGINT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "reachCompanyDays", column: "noReferrerSearches", definition: "BIGINT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "reachCompanyDays", column: "unknownSearches", definition: "BIGINT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "reachResolutionReceipts", column: "actionId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachResolutionReceipts", column: "dayUtc", definition: "DATE NOT NULL" },
  { table: "reachResolutionReceipts", column: "companyKey", definition: "VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachResolutionReceipts", column: "evidence", definition: "ENUM('reachable', 'present_unavailable', 'none', 'unknown') NOT NULL" },
  { table: "reachResolutionReceipts", column: "expiresAt", definition: "DATETIME(3) NOT NULL" },
  { table: "reachDailySearchers", column: "dayUtc", definition: "DATE NOT NULL" },
  { table: "reachDailySearchers", column: "companyKey", definition: "VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachDailySearchers", column: "searcherHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachDailySearchers", column: "hashKeyEpoch", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachCollectionDays", column: "dayUtc", definition: "DATE NOT NULL" },
  { table: "reachCollectionDays", column: "hashKeyEpoch", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "reachCollectionDays", column: "distinctState", definition: "ENUM('ok', 'unavailable') NOT NULL" },
  { table: "reachCollectionDays", column: "startedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "reachInviteArrivals", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "reachInviteArrivals", column: "channel", definition: "VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachInviteArrivals", column: "role", definition: "VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachInviteArrivals", column: "roleEvidence", definition: "VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachInviteArrivals", column: "arrivedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "reachInviteChannelCoverage", column: "channel", definition: "VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "reachInviteChannelCoverage", column: "coveredFrom", definition: "DATETIME(3) NULL" },
  // SEO-company-migration (0133): SELECT-only readiness requires the complete storage tuple.
  { table: "companySeoSnapshots", column: "domain", definition: "varchar(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "companySeoSnapshots", column: "companyId", definition: "int NULL" },
  { table: "companySeoSnapshots", column: "schemaVersion", definition: "tinyint unsigned NOT NULL DEFAULT 1" },
  { table: "companySeoSnapshots", column: "refreshGeneration", definition: "bigint unsigned NOT NULL DEFAULT 0" },
  { table: "companySeoSnapshots", column: "generation", definition: "bigint unsigned NULL" },
  { table: "companySeoSnapshots", column: "payload", definition: "json NULL" },
  { table: "companySeoSnapshots", column: "digest", definition: "char(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "companySeoSnapshots", column: "checkedAt", definition: "datetime(3) NULL" },
  { table: "companySeoSnapshots", column: "expiresAt", definition: "datetime(3) NULL" },
  { table: "companySeoSnapshots", column: "generatedAt", definition: "datetime(3) NULL" },
  { table: "companySeoSnapshots", column: "contentLastmod", definition: "datetime(3) NULL" },
  { table: "companySeoSnapshots", column: "updatedAt", definition: "datetime(3) NOT NULL" },
  // SESSION-per-device-signout (0135): migration-created, exact metadata is
  // checked below rather than repaired by startup.
  { table: "sessionRevocations", column: "sessionChainId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "sessionRevocations", column: "userId", definition: "INT NOT NULL" },
  { table: "sessionRevocations", column: "revokedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "sessionRevocations", column: "reason", definition: "ENUM('logout') NOT NULL" },
  // D-057 (0129): explicit app-clock values; no default or update trigger.
  { table: "identityEmailOwners", column: "normalizedVerifiedEmail", definition: "varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "identityEmailOwners", column: "canonicalPersonId", definition: "int NOT NULL" },
  { table: "identityEmailOwners", column: "canonicalUserId", definition: "int NOT NULL" },
  { table: "identityEmailOwners", column: "createdAt", definition: "datetime(3) NOT NULL" },
  { table: "referrerContinuityIntents", column: "intentId", definition: "char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerContinuityIntents", column: "operationId", definition: "char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerContinuityIntents", column: "version", definition: "tinyint unsigned NOT NULL" },
  { table: "referrerContinuityIntents", column: "sourcePersonId", definition: "int NOT NULL" },
  { table: "referrerContinuityIntents", column: "sourceUserId", definition: "int NOT NULL" },
  { table: "referrerContinuityIntents", column: "sessionKeyDigest", definition: "char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerContinuityIntents", column: "sourceRevocationEpoch", definition: "bigint unsigned NOT NULL" },
  { table: "referrerContinuityIntents", column: "expectedEmploymentVersion", definition: "int unsigned NOT NULL" },
  { table: "referrerContinuityIntents", column: "purpose", definition: "enum('personal_login','employment_change','employment_gap') NOT NULL" },
  { table: "referrerContinuityIntents", column: "targetKind", definition: "enum('google','password','work_email_otp','gap') NOT NULL" },
  { table: "referrerContinuityIntents", column: "targetEmail", definition: "varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "referrerContinuityIntents", column: "expectedWorkosUserId", definition: "varchar(255) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerContinuityIntents", column: "resetTokenDigest", definition: "char(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerContinuityIntents", column: "workEmailDomain", definition: "varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "referrerContinuityIntents", column: "workEmailFingerprint", definition: "char(66) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerContinuityIntents", column: "receiptDigest", definition: "char(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerContinuityIntents", column: "stateDigest", definition: "char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerContinuityIntents", column: "state", definition: "enum('pending','proven','committed','cancelled','expired') NOT NULL" },
  { table: "referrerContinuityIntents", column: "attempts", definition: "smallint unsigned NOT NULL" },
  { table: "referrerContinuityIntents", column: "proof", definition: "json NULL" },
  { table: "referrerContinuityIntents", column: "result", definition: "json NULL" },
  { table: "referrerContinuityIntents", column: "createdAt", definition: "datetime(3) NOT NULL" },
  { table: "referrerContinuityIntents", column: "expiresAt", definition: "datetime(3) NOT NULL" },
  { table: "referrerContinuityIntents", column: "consumedAt", definition: "datetime(3) NULL" },
  { table: "referrerContinuityIntents", column: "cancelledAt", definition: "datetime(3) NULL" },
  { table: "referrerContinuityIntents", column: "expiredAt", definition: "datetime(3) NULL" },
  { table: "referrerEmploymentEvents", column: "canonicalPersonId", definition: "int NOT NULL" },
  { table: "referrerEmploymentEvents", column: "canonicalUserId", definition: "int NOT NULL" },
  { table: "referrerEmploymentEvents", column: "employmentVersion", definition: "int unsigned NOT NULL" },
  { table: "referrerEmploymentEvents", column: "operationId", definition: "char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerEmploymentEvents", column: "intentId", definition: "char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referrerEmploymentEvents", column: "version", definition: "tinyint unsigned NOT NULL" },
  { table: "referrerEmploymentEvents", column: "kind", definition: "enum('verified','moved','gap') NOT NULL" },
  { table: "referrerEmploymentEvents", column: "previousCompanyDomain", definition: "varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "referrerEmploymentEvents", column: "nextCompanyDomain", definition: "varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "referrerEmploymentEvents", column: "previousWorkEmailFingerprint", definition: "char(66) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerEmploymentEvents", column: "nextWorkEmailFingerprint", definition: "char(66) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "referrerEmploymentEvents", column: "previousVerifiedAt", definition: "datetime(3) NULL" },
  { table: "referrerEmploymentEvents", column: "verifiedAt", definition: "datetime(3) NULL" },
  { table: "referrerEmploymentEvents", column: "endedAt", definition: "datetime(3) NULL" },
  { table: "referrerEmploymentEvents", column: "createdAt", definition: "datetime(3) NOT NULL" },
  { table: "verifiedLoginAliases", column: "retiredAt", definition: "datetime(3) NULL" },
  { table: "verifiedLoginAliases", column: "retiredEmploymentVersion", definition: "int unsigned NULL" },
  { table: "verifiedLoginAliases", column: "retirementReason", definition: "enum('moved','gap') NULL" },
  { table: "referralReviewDeliveries", column: "ownerAlertStatus", definition: "ENUM('pending','leased','sent') NULL" },
  { table: "referralReviewDeliveries", column: "ownerAlertLeaseOwner", definition: "VARCHAR(64) NULL" },
  { table: "referralReviewDeliveries", column: "ownerAlertLeaseExpiresAt", definition: "TIMESTAMP NULL" },
  { table: "referralReviewDeliveries", column: "ownerAlertSentAt", definition: "TIMESTAMP NULL" },
  { table: "safetyReports", column: "severity", definition: "VARCHAR(8) NOT NULL DEFAULT 'normal'" },
  { table: "safetyReports", column: "dueAt", definition: "TIMESTAMP NULL" },
  { table: "companyOpportunities", column: "compensation", definition: "TEXT NULL" },
  { table: "jobs", column: "compensation", definition: "TEXT NULL" },
  // 0130: additive request display metadata and independent private-target visibility.
  { table: "jobs", column: "referralRoleTitle", definition: "VARCHAR(180) NULL" },
  { table: "jobs", column: "isPrivateReferral", definition: "BOOLEAN NOT NULL DEFAULT FALSE" },
  { table: "referralRequests", column: "savedAt", definition: "TIMESTAMP NULL" },
  { table: "notifications", column: "eventKey", definition: "VARCHAR(120) NULL" },
  { table: "notifications", column: "kind", definition: "VARCHAR(32) NULL" },
  { table: "notifications", column: "refId", definition: "INT NULL" },
  { table: "users", column: "suspended", definition: "BOOLEAN NOT NULL DEFAULT false" },
  { table: "users", column: "sessionsValidAfter", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  // B2B monetization (0037). The profiles.accountType enum widening
  // (append 'employer') is intentionally NOT here: ADD COLUMN cannot widen an
  // existing ENUM, so it is applied by drizzle/0037_b2b_monetization.sql only.
  { table: "profiles", column: "anonymityOptIn", definition: "BOOLEAN NOT NULL DEFAULT false" },
  { table: "companyOpportunities", column: "sponsoredUntil", definition: "TIMESTAMP NULL" },
  { table: "companyOpportunities", column: "sponsoredTier", definition: "ENUM('standard','featured','spotlight') NULL" },
  { table: "profiles", column: "handle", definition: "VARCHAR(40) NULL" },
  { table: "profiles", column: "preferAreas", definition: "TEXT NULL" },
  { table: "profiles", column: "preferLevels", definition: "TEXT NULL" },
  { table: "profiles", column: "openTo", definition: "TEXT NULL" },
  { table: "referralTransitionEvents", column: "referenceId", definition: "VARCHAR(64) NULL" },
  // 0148 (REFER-honest-vouch, D-511): the acceptance's honest answer; read-only readiness, never DDL here.
  { table: "referralTransitionEvents", column: "vouchBasis", definition: "VARCHAR(32) NULL" },
  { table: "referralRequestPasses", column: "reasonCode", definition: "VARCHAR(32) NULL" },
  { table: "profiles", column: "experienceLevel", definition: "VARCHAR(40) NULL" },
  { table: "profiles", column: "seekerGoal", definition: "VARCHAR(60) NULL" },
  { table: "profiles", column: "searchCity", definition: "VARCHAR(120) NULL" },
  { table: "profiles", column: "searchCountries", definition: "VARCHAR(240) NULL" },
  { table: "profiles", column: "searchRemote", definition: "BOOLEAN NULL" },
  { table: "profiles", column: "workAuthorization", definition: "VARCHAR(80) NULL" },
  { table: "profiles", column: "workLinkKinds", definition: "TEXT NULL" },
  { table: "profiles", column: "defaultResumeAttachmentId", definition: "INT NULL" },
  { table: "assistantApprovals", column: "targetRoleUrl", definition: "TEXT NULL" },
  { table: "assistantApprovals", column: "attachmentIds", definition: "TEXT NULL" },
  { table: "assistantApprovals", column: "idempotencyKey", definition: "VARCHAR(64) NULL" },
  { table: "assistantApprovals", column: "executedRequestId", definition: "INT NULL" },
  { table: "assistantApprovals", column: "grantId", definition: "INT NULL" },
  { table: "assistantApprovals", column: "decidedBy", definition: "VARCHAR(16) NULL" },
  { table: "seekerAgentGrants", column: "canSend", definition: "boolean NOT NULL DEFAULT false" },
  { table: "seekerAgentGrants", column: "autoSend", definition: "boolean NOT NULL DEFAULT false" },
  { table: "profiles", column: "referrerVisibility", definition: "ENUM('anon','named') NOT NULL DEFAULT 'anon'" },
  { table: "profiles", column: "notifyNewAsk", definition: "boolean NOT NULL DEFAULT true" },
  { table: "profiles", column: "notifyDigest", definition: "boolean NOT NULL DEFAULT false" },
  { table: "profiles", column: "paused", definition: "boolean NOT NULL DEFAULT false" },
  { table: "profiles", column: "profileVisibility", definition: "ENUM('public','link','private') NOT NULL DEFAULT 'private'" },
  { table: "resumeUploadSessions", column: "clientUploadId", definition: "VARCHAR(64) NULL" },
  { table: "resumeUploadSessions", column: "finalizationOwner", definition: "VARCHAR(64) NULL" },
  { table: "resumeUploadSessions", column: "finalizationLeaseUntil", definition: "TIMESTAMP NULL" },
  { table: "resumeUploadSessions", column: "permanentStorageKey", definition: "VARCHAR(1024) NULL" },
  { table: "referralAttachments", column: "uploadSessionId", definition: "VARCHAR(64) NULL" },
  { table: "referralRequests", column: "idempotencyKey", definition: "VARCHAR(64) NULL" },
  // 0167 (FIRSTVISIT-packet-contact): accepted-view-only seeker contact fields, nullable.
  { table: "referralRequests", column: "contactEmail", definition: "VARCHAR(320) NULL" },
  { table: "referralRequests", column: "contactPhone", definition: "VARCHAR(40) NULL" },
  { table: "referralRequests", column: "contactLinkedIn", definition: "VARCHAR(500) NULL" },
  { table: "referralRequests", column: "requestFingerprint", definition: "VARCHAR(64) NULL" },
  { table: "referralRequests", column: "debitTransactionId", definition: "INT NULL" },
  { table: "tokenTransactions", column: "source", definition: "VARCHAR(40) NULL" },
  { table: "tokenTransactions", column: "sourceCycleKey", definition: "VARCHAR(16) NULL" },
  { table: "tokenTransactions", column: "referenceType", definition: "VARCHAR(40) NULL" },
  { table: "tokenTransactions", column: "referenceId", definition: "VARCHAR(80) NULL" },
  { table: "tokenTransactions", column: "idempotencyKey", definition: "VARCHAR(64) NULL" },
  { table: "tokenTransactions", column: "reversesTransactionId", definition: "INT NULL" },
  { table: "tokenTransactions", column: "rewardStatus", definition: "ENUM('pending','granted') NULL" },
  { table: "tokenTransactions", column: "qualifiedByType", definition: "VARCHAR(40) NULL" },
  { table: "tokenTransactions", column: "qualifiedById", definition: "VARCHAR(80) NULL" },
  { table: "tokenTransactions", column: "qualifiedAt", definition: "TIMESTAMP NULL" },
  { table: "tokenTransactions", column: "balanceAfter", definition: "INT NULL" },
  { table: "tokenTransactions", column: "monthlyCreditsAfter", definition: "INT NULL" },
  { table: "companyCoverageInvitations", column: "referralRequestId", definition: "INT NULL" },
  // Job function taxonomy (0077).
  { table: "jobs", column: "jobFunction", definition: "VARCHAR(32) NULL" },
  { table: "jobs", column: "jobFunctionSource", definition: "ENUM('seeker','inferred','backfill') NULL" },
  // Kit credit ledger (0089). The kind ENUM widening is applied by the migration only.
  { table: "tokenTransactions", column: "creditGrantId", definition: "INT NULL" },
  // Subscription management (0090). The plan ENUM widenings are applied by the migration only.
  { table: "tokenBalances", column: "subscriptionItemPriceId", definition: "VARCHAR(100) NULL" },
  { table: "tokenBalances", column: "subscriptionBillingPeriod", definition: "ENUM('monthly','yearly','30d','90d') NULL" },
  { table: "tokenBalances", column: "subscriptionAmount", definition: "INT NULL" },
  { table: "tokenBalances", column: "pendingPlan", definition: "VARCHAR(32) NULL" },
  { table: "tokenBalances", column: "pendingBillingPeriod", definition: "ENUM('monthly','yearly','30d','90d') NULL" },
  { table: "tokenBalances", column: "pendingPlanEffectiveAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "subscriptionPauseAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "subscriptionResumeAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "paymentDueSince", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "paymentDueInvoiceId", definition: "VARCHAR(80) NULL" },
  { table: "tokenBalances", column: "paymentDueAmount", definition: "INT NULL" },
  { table: "tokenBalances", column: "paymentNextRetryAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "paymentFailureReason", definition: "VARCHAR(32) NULL" },
  { table: "tokenBalances", column: "paymentRetryRequestedAt", definition: "TIMESTAMP NULL" },
  { table: "subscriptionCheckoutIntents", column: "billingPeriod", definition: "ENUM('monthly','yearly','30d','90d') NOT NULL DEFAULT 'monthly'" },
  { table: "subscriptionCheckoutIntents", column: "kind", definition: "ENUM('new','change') NOT NULL DEFAULT 'new'" },
  { table: "subscriptionCheckoutIntents", column: "subscriptionId", definition: "VARCHAR(80) NULL" },
  { table: "subscriptionCheckoutIntents", column: "failureReason", definition: "VARCHAR(32) NULL" },
  { table: "subscriptionCheckoutIntents", column: "failureCode", definition: "VARCHAR(64) NULL" },
  { table: "subscriptionCheckoutIntents", column: "failedAt", definition: "TIMESTAMP NULL" },
  // Pricing model (0091): the one-time reverse trial window. The plan, period, grant source
  // and ledger kind ENUM widenings are applied by the migration only.
  { table: "tokenBalances", column: "trialStartedAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "trialEndsAt", definition: "TIMESTAMP NULL" },
  // D-022 referrer-posted roles (0094). Post expiry is added defensively as NULL here;
  // 0094 backfills each row to its pre-migration visible state (hiring-now: createdAt +
  // 30 days; walk-ins: walkInEndsAt, malformed end-less walk-ins stay hidden) and
  // enforces NOT NULL, and every read treats a missing expiry as "not expired" so a
  // drifted DB never hides live posts.
  { table: "companyOpportunities", column: "expiresAt", definition: "TIMESTAMP NULL" },
  { table: "companyOpportunities", column: "showPosterFirstName", definition: "BOOLEAN NOT NULL DEFAULT false" },
  { table: "referralRequests", column: "opportunityId", definition: "INT NULL" },
  { table: "referralRequests", column: "firstLookReferrerId", definition: "INT NULL" },
  { table: "referralRequests", column: "firstLookUntil", definition: "TIMESTAMP NULL" },
  // D-034/D-047/D-061 (0095): first visibility starts the 7-day clock; an ask
  // held for credit keeps coverageHeldAt until the sweep delivers it. Both are
  // nullable and older rows read through coalesce(coverageVisibleAt, createdAt).
  { table: "referralRequests", column: "coverageVisibleAt", definition: "TIMESTAMP NULL" },
  { table: "referralRequests", column: "coverageHeldAt", definition: "TIMESTAMP NULL" },
  // D-079 (0096): card validation for free credits. Both nullable; a null
  // cardValidatedAt means "no validated card" and a null chargebeeCustomerId
  // means the provider customer is created on first use.
  { table: "tokenBalances", column: "cardValidatedAt", definition: "TIMESTAMP NULL" },
  { table: "tokenBalances", column: "lastPaidAt", definition: "TIMESTAMP NULL" },
  { table: "users", column: "chargebeeCustomerId", definition: "VARCHAR(80) NULL" },
  // Seeker company demand (0104): the optional work function on a demand vote.
  { table: "companySuggestions", column: "jobFunction", definition: "VARCHAR(32) NULL" },
  // Language capture (0121): the chosen language and the write-once signup
  // subtag. Both nullable; null means behaviour exactly as before.
  { table: "accountPreferences", column: "language", definition: "VARCHAR(16) NULL" },
  { table: "accountPreferences", column: "signupLanguage", definition: "VARCHAR(16) NULL" },
  // GIVING-card (0169, D-557): opt-in public giving record, off by default; flags retained on rollback.
  { table: "accountPreferences", column: "givingCardEnabled", definition: "TINYINT(1) NOT NULL DEFAULT 0" },
  { table: "accountPreferences", column: "givingCardShowOnLink", definition: "TINYINT(1) NOT NULL DEFAULT 1" },
  { table: "accountPreferences", column: "givingCardShowOnLinkedIn", definition: "TINYINT(1) NOT NULL DEFAULT 1" },
  { table: "accountPreferences", column: "givingCardShowBesideName", definition: "TINYINT(1) NOT NULL DEFAULT 1" },
  { table: "bandedReferralBalances", column: "userId", definition: "INT NOT NULL" },
  { table: "bandedReferralBalances", column: "level", definition: "ENUM('early','mid','senior','executive') NOT NULL" },
  { table: "bandedReferralBalances", column: "includedRemaining", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "bandedReferralBalances", column: "includedCycleKey", definition: "VARCHAR(128) NULL" },
  { table: "bandedReferralBalances", column: "includedExpiresAt", definition: "TIMESTAMP NULL" },
  { table: "bandedReferralBalances", column: "purchasedRemaining", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "bandedFoundingCounters", column: "site", definition: "ENUM('test','live') NOT NULL" },
  { table: "bandedFoundingCounters", column: "planId", definition: "ENUM('early_to_mid','mid_to_senior','senior_to_executive') NOT NULL" },
  { table: "bandedFoundingCounters", column: "issuedCount", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "bandedFoundingCounters", column: "reservedCount", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "bandedFoundingMemberships", column: "site", definition: "ENUM('test','live') NOT NULL" },
  { table: "bandedFoundingMemberships", column: "planId", definition: "ENUM('early_to_mid','mid_to_senior','senior_to_executive') NOT NULL" },
  { table: "bandedFoundingMemberships", column: "userId", definition: "INT NULL" },
  { table: "bandedFoundingMemberships", column: "checkoutIntentId", definition: "VARCHAR(96) NOT NULL" },
  { table: "bandedFoundingMemberships", column: "subscriptionId", definition: "VARCHAR(80) NULL" },
  { table: "bandedFoundingMemberships", column: "status", definition: "ENUM('reserved','issued','released') NOT NULL DEFAULT 'reserved'" },
  { table: "bandedFoundingMemberships", column: "issuedSequence", definition: "INT UNSIGNED NULL" },
  { table: "bandedFoundingMemberships", column: "expiresAt", definition: "TIMESTAMP NOT NULL" },
  { table: "bandedFoundingMemberships", column: "issuedAt", definition: "TIMESTAMP NULL" },
  { table: "bandedFoundingMemberships", column: "releasedAt", definition: "TIMESTAMP NULL" },
  { table: "bandedCheckoutIntents", column: "site", definition: "ENUM('test','live') NOT NULL" },
  { table: "bandedCheckoutIntents", column: "checkoutIntentId", definition: "VARCHAR(96) NOT NULL" },
  { table: "bandedCheckoutIntents", column: "userId", definition: "INT NULL" },
  { table: "bandedCheckoutIntents", column: "kind", definition: "ENUM('plan','referral') NOT NULL" },
  { table: "bandedCheckoutIntents", column: "planId", definition: "ENUM('early_to_mid','mid_to_senior','senior_to_executive') NULL" },
  { table: "bandedCheckoutIntents", column: "billingRoute", definition: "ENUM('IN','INTL') NOT NULL" },
  { table: "bandedCheckoutIntents", column: "currency", definition: "ENUM('INR','USD') NOT NULL" },
  { table: "bandedCheckoutIntents", column: "expectedTotal", definition: "INT UNSIGNED NOT NULL" },
  { table: "bandedCheckoutIntents", column: "fingerprint", definition: "VARCHAR(64) NOT NULL" },
  { table: "bandedCheckoutIntents", column: "cart", definition: "JSON NOT NULL" },
  { table: "bandedCheckoutIntents", column: "hostedPageId", definition: "VARCHAR(128) NULL" },
  { table: "bandedCheckoutIntents", column: "invoiceId", definition: "VARCHAR(128) NULL" },
  { table: "bandedCheckoutIntents", column: "subscriptionId", definition: "VARCHAR(80) NULL" },
  { table: "bandedCheckoutIntents", column: "status", definition: "ENUM('creating','pending','fulfilled','requires_review','cancelled') NOT NULL DEFAULT 'creating'" },
  { table: "bandedCheckoutIntents", column: "failureReason", definition: "VARCHAR(255) NULL" },
  { table: "bandedCheckoutIntents", column: "expiresAt", definition: "TIMESTAMP NOT NULL" },
  { table: "bandedCheckoutIntents", column: "replayDeadline", definition: "TIMESTAMP NOT NULL" },
  { table: "bandedCheckoutIntents", column: "lastCheckedAt", definition: "TIMESTAMP NULL" },
  { table: "bandedCheckoutIntents", column: "fulfilledAt", definition: "TIMESTAMP NULL" },
  // RULES-referrer-posts (0154, D-517): rules on a post and the answered rules version, answers and
  // decline rule on a request. All nullable with no backfill; existing posts and asks keep today's flow.
  { table: "companyOpportunities", column: "askRules", definition: "JSON NULL" },
  { table: "companyOpportunities", column: "askRulesVersion", definition: "VARCHAR(64) NULL" },
  { table: "referralRequests", column: "askRulesVersion", definition: "VARCHAR(64) NULL" },
  { table: "referralRequests", column: "askRuleAnswers", definition: "JSON NULL" },
  { table: "referralRequests", column: "declineRuleIndex", definition: "TINYINT NULL" },
  // AUDIT-talent-own-employer (0156, D-490 B6): hide list columns; all nullable except the owner rows.
  { table: "seekerTalentHides", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "seekerTalentHides", column: "seekerUserId", definition: "INT NOT NULL" },
  { table: "seekerTalentHides", column: "companyId", definition: "INT NULL" },
  { table: "seekerTalentHides", column: "companyKey", definition: "VARCHAR(255) NOT NULL" },
  { table: "seekerTalentHides", column: "companyName", definition: "VARCHAR(160) NOT NULL" },
  { table: "seekerTalentHides", column: "companyDomain", definition: "VARCHAR(255) NULL" },
  { table: "seekerTalentHides", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  // AUDIT-appeal-path (0157, D-490 B9): enforcement decisions, one appeal per decision, one answer per appeal.
  { table: "moderationDecisions", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "moderationDecisions", column: "userId", definition: "INT NOT NULL" },
  { table: "moderationDecisions", column: "reportId", definition: "INT NULL" },
  { table: "moderationDecisions", column: "kind", definition: "ENUM('warning','restriction','suspension','ban') NOT NULL" },
  { table: "moderationDecisions", column: "reason", definition: "VARCHAR(600) NOT NULL" },
  { table: "moderationDecisions", column: "issuedByUserId", definition: "INT NULL" },
  { table: "moderationDecisions", column: "issuedAt", definition: "TIMESTAMP NOT NULL" },
  { table: "moderationDecisions", column: "appealDeadlineAt", definition: "TIMESTAMP NOT NULL" },
  { table: "moderationDecisions", column: "noticeTokenHash", definition: "VARCHAR(64) NOT NULL" },
  { table: "moderationDecisions", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  { table: "moderationAppeals", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "moderationAppeals", column: "decisionId", definition: "INT NOT NULL" },
  { table: "moderationAppeals", column: "userId", definition: "INT NOT NULL" },
  { table: "moderationAppeals", column: "statement", definition: "TEXT NOT NULL" },
  { table: "moderationAppeals", column: "submittedAt", definition: "TIMESTAMP NOT NULL" },
  { table: "moderationAppeals", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  { table: "moderationAppealAnswers", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "moderationAppealAnswers", column: "appealId", definition: "INT NOT NULL" },
  { table: "moderationAppealAnswers", column: "outcome", definition: "ENUM('upheld','overturned') NOT NULL" },
  { table: "moderationAppealAnswers", column: "note", definition: "VARCHAR(500) NOT NULL" },
  { table: "moderationAppealAnswers", column: "answeredByUserId", definition: "INT NULL" },
  { table: "moderationAppealAnswers", column: "answeredAt", definition: "TIMESTAMP NOT NULL" },
  { table: "moderationAppealAnswers", column: "emailStatus", definition: "VARCHAR(16) NOT NULL DEFAULT 'pending'" },
  { table: "moderationAppealAnswers", column: "emailedAt", definition: "TIMESTAMP NULL" },
  { table: "moderationAppealAnswers", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  // OUTCOME-storage (0145, D-426): append-only participant reports, exact locked blueprint.
  { table: "referralOutcomeReports", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "referralOutcomeReports", column: "requestId", definition: "INT NOT NULL" },
  { table: "referralOutcomeReports", column: "acceptEventId", definition: "INT NOT NULL" },
  { table: "referralOutcomeReports", column: "reporterPersonId", definition: "INT NOT NULL" },
  { table: "referralOutcomeReports", column: "actorUserId", definition: "INT NOT NULL" },
  { table: "referralOutcomeReports", column: "reporterRole", definition: "ENUM('seeker','referrer') NOT NULL" },
  { table: "referralOutcomeReports", column: "operationId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralOutcomeReports", column: "bodyHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "referralOutcomeReports", column: "revision", definition: "INT NOT NULL" },
  { table: "referralOutcomeReports", column: "value", definition: "ENUM('referred','interview','offer','hired','no_news') NULL" },
  { table: "referralOutcomeReports", column: "shareWithPartner", definition: "TINYINT(1) NOT NULL DEFAULT 0" },
  { table: "referralOutcomeReports", column: "includeInCompanyCounts", definition: "TINYINT(1) NOT NULL DEFAULT 0" },
  { table: "referralOutcomeReports", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  // AGENT-PAY-migration (0158, D-443/D-475): default-off grant payment settings and spend admission storage.
  { table: "seekerAgentGrants", column: "paymentScopes", definition: "JSON NULL" },
  { table: "seekerAgentGrants", column: "allowPaidBalanceSpend", definition: "boolean NOT NULL DEFAULT false" },
  { table: "seekerAgentGrants", column: "maxReferralsPerGrant", definition: "INT NOT NULL DEFAULT 0" },
  { table: "seekerAgentGrants", column: "paidReferralsSpent", definition: "INT NOT NULL DEFAULT 0" },
  { table: "seekerAgentGrants", column: "allowedBands", definition: "JSON NULL" },
  { table: "seekerAgentGrants", column: "allowedPlanIds", definition: "JSON NULL" },
  { table: "agentCheckoutProposals", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "agentCheckoutProposals", column: "userId", definition: "INT NOT NULL" },
  { table: "agentCheckoutProposals", column: "grantId", definition: "INT NOT NULL" },
  { table: "agentCheckoutProposals", column: "idempotencyKey", definition: "CHAR(36) NOT NULL" },
  { table: "agentCheckoutProposals", column: "bodyHash", definition: "CHAR(64) NOT NULL" },
  { table: "agentCheckoutProposals", column: "approvalId", definition: "INT NOT NULL" },
  { table: "agentCheckoutProposals", column: "site", definition: "ENUM('test','live') NOT NULL" },
  { table: "agentCheckoutProposals", column: "kind", definition: "ENUM('plan','referral') NOT NULL" },
  { table: "agentCheckoutProposals", column: "planId", definition: "ENUM('early_to_mid','mid_to_senior','senior_to_executive') NULL" },
  { table: "agentCheckoutProposals", column: "billingRoute", definition: "ENUM('IN','INTL') NOT NULL" },
  { table: "agentCheckoutProposals", column: "currency", definition: "ENUM('INR','USD') NOT NULL" },
  { table: "agentCheckoutProposals", column: "expectedTotal", definition: "INT UNSIGNED NOT NULL" },
  { table: "agentCheckoutProposals", column: "checkoutIntentId", definition: "VARCHAR(96) NOT NULL" },
  { table: "agentCheckoutProposals", column: "hostedPageId", definition: "VARCHAR(128) NULL" },
  { table: "agentCheckoutProposals", column: "checkoutUrl", definition: "VARCHAR(2048) NULL" },
  { table: "agentCheckoutProposals", column: "status", definition: "ENUM('creating','awaiting_human_checkout','failed') NOT NULL DEFAULT 'creating'" },
  { table: "agentCheckoutProposals", column: "failureReason", definition: "VARCHAR(255) NULL" },
  { table: "agentCheckoutProposals", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  { table: "agentCheckoutProposals", column: "updatedAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  { table: "agentReferralSpends", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "agentReferralSpends", column: "userId", definition: "INT NOT NULL" },
  { table: "agentReferralSpends", column: "grantId", definition: "INT NOT NULL" },
  { table: "agentReferralSpends", column: "draftId", definition: "INT NOT NULL" },
  { table: "agentReferralSpends", column: "idempotencyKey", definition: "CHAR(36) NOT NULL" },
  { table: "agentReferralSpends", column: "bodyHash", definition: "CHAR(64) NOT NULL" },
  { table: "agentReferralSpends", column: "acceptedCost", definition: "JSON NOT NULL" },
  { table: "agentReferralSpends", column: "band", definition: "ENUM('early','mid','senior','executive') NOT NULL" },
  { table: "agentReferralSpends", column: "units", definition: "TINYINT UNSIGNED NOT NULL" },
  { table: "agentReferralSpends", column: "status", definition: "ENUM('admitted','executed','failed') NOT NULL DEFAULT 'admitted'" },
  { table: "agentReferralSpends", column: "approvalId", definition: "INT NULL" },
  { table: "agentReferralSpends", column: "requestId", definition: "INT NULL" },
  { table: "agentReferralSpends", column: "failureReason", definition: "VARCHAR(255) NULL" },
  { table: "agentReferralSpends", column: "createdAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  { table: "agentReferralSpends", column: "updatedAt", definition: "TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP" },
  // ALERTS-migration (0147, D-455, D-475): two additive tables with binary UTF-8 text and caller-supplied UTC ms.
  { table: "seekerJobAlerts", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "seekerJobAlerts", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "seekerJobAlerts", column: "userId", definition: "INT NOT NULL" },
  { table: "seekerJobAlerts", column: "query", definition: "VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerJobAlerts", column: "location", definition: "VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "seekerJobAlerts", column: "workMode", definition: "ENUM('remote','hybrid','onsite') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "seekerJobAlerts", column: "companySlug", definition: "VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "seekerJobAlerts", column: "paused", definition: "TINYINT(1) NOT NULL DEFAULT 0" },
  { table: "seekerJobAlerts", column: "lastMatchedJobId", definition: "INT NOT NULL DEFAULT 0" },
  { table: "seekerJobAlerts", column: "lastDigestAt", definition: "DATETIME(3) NULL" },
  { table: "seekerJobAlerts", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "seekerJobAlerts", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "seekerAlertDigestReceipts", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "seekerAlertDigestReceipts", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "seekerAlertDigestReceipts", column: "utcDay", definition: "CHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerAlertDigestReceipts", column: "itemCount", definition: "INT NOT NULL" },
  { table: "seekerAlertDigestReceipts", column: "status", definition: "ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "seekerAlertDigestReceipts", column: "leaseOwner", definition: "CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "seekerAlertDigestReceipts", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "seekerAlertDigestReceipts", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  // ALERTS-channels (0172, D-571).
  { table: "alertChannelDestinations", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "alertChannelDestinations", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "alertChannelDestinations", column: "userId", definition: "INT NOT NULL" },
  { table: "alertChannelDestinations", column: "channel", definition: "ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "alertChannelDestinations", column: "destinationCiphertext", definition: "TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "alertChannelDestinations", column: "destinationLookup", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "alertChannelDestinations", column: "destinationHint", definition: "VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "alertChannelDestinations", column: "isActive", definition: "TINYINT(1) NOT NULL DEFAULT 1" },
  { table: "alertChannelDestinations", column: "verifiedAt", definition: "DATETIME(3) NULL" },
  { table: "alertChannelDestinations", column: "verificationCodeHash", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "alertChannelDestinations", column: "verificationExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "alertChannelDestinations", column: "verificationAttempts", definition: "INT NOT NULL DEFAULT 0" },
  { table: "alertChannelDestinations", column: "verificationSentAt", definition: "DATETIME(3) NULL" },
  { table: "alertChannelDestinations", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "alertChannelDestinations", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "alertChannelDeliveries", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "alertChannelDeliveries", column: "canonicalPersonId", definition: "INT NOT NULL" },
  { table: "alertChannelDeliveries", column: "destinationId", definition: "INT NOT NULL" },
  { table: "alertChannelDeliveries", column: "channel", definition: "ENUM('slack','teams','whatsapp') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "alertChannelDeliveries", column: "utcDay", definition: "CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "alertChannelDeliveries", column: "status", definition: "ENUM('leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "alertChannelDeliveries", column: "leaseOwner", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "alertChannelDeliveries", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "alertChannelDeliveries", column: "attemptCount", definition: "INT NOT NULL DEFAULT 0" },
  { table: "alertChannelDeliveries", column: "sentAt", definition: "DATETIME(3) NULL" },
  { table: "alertChannelDeliveries", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "alertChannelDeliveries", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  // ATS-CONFIRM-backend-ui (0163, D-179/D-475).
  { table: "atsReferralProofs", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "atsReferralProofs", column: "referralRequestId", definition: "INT NOT NULL" },
  { table: "atsReferralProofs", column: "verified", definition: "BOOLEAN NOT NULL DEFAULT true" },
  { table: "atsReferralProofs", column: "provider", definition: "ENUM('greenhouse','lever','ashby','workday','smartrecruiters') NOT NULL" },
  { table: "atsReferralProofs", column: "headerTimestamp", definition: "DATETIME(3) NOT NULL" },
  { table: "atsReferralProofs", column: "messageIdDigest", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "atsReferralProofs", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  // CLARIFY-backend (0162, D-475).
  { table: "preAcceptQuestions", column: "questionId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "preAcceptQuestions", column: "referralRequestId", definition: "INT NOT NULL" },
  { table: "preAcceptQuestions", column: "claimEventId", definition: "INT NOT NULL" },
  { table: "preAcceptQuestions", column: "referrerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "preAcceptQuestions", column: "seekerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "preAcceptQuestions", column: "questionText", definition: "VARCHAR(280) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "preAcceptQuestions", column: "askedAt", definition: "DATETIME(3) NOT NULL" },
  { table: "preAcceptQuestions", column: "replyDeadlineAt", definition: "DATETIME(3) NOT NULL" },
  { table: "preAcceptQuestions", column: "questionIdempotencyKey", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "preAcceptQuestions", column: "questionFingerprint", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "preAcceptQuestions", column: "replyText", definition: "VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "preAcceptQuestions", column: "repliedAt", definition: "DATETIME(3) NULL" },
  { table: "preAcceptQuestions", column: "replyIdempotencyKey", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "preAcceptQuestions", column: "replyFingerprint", definition: "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "preAcceptQuestionOutbox", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "preAcceptQuestionOutbox", column: "questionId", definition: "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "preAcceptQuestionOutbox", column: "operation", definition: "ENUM('ask','reply') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL" },
  { table: "preAcceptQuestionOutbox", column: "recipientCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "preAcceptQuestionOutbox", column: "status", definition: "ENUM('pending','leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending'" },
  { table: "preAcceptQuestionOutbox", column: "attemptCount", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "preAcceptQuestionOutbox", column: "leaseOwner", definition: "VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "preAcceptQuestionOutbox", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "preAcceptQuestionOutbox", column: "nextAttemptAt", definition: "DATETIME(3) NOT NULL" },
  { table: "preAcceptQuestionOutbox", column: "sentAt", definition: "DATETIME(3) NULL" },
  { table: "preAcceptQuestionOutbox", column: "providerMessageId", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "preAcceptQuestionOutbox", column: "failureCode", definition: "VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "preAcceptQuestionOutbox", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "preAcceptQuestionOutbox", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  // WAIT-reconfirm-email (0175, D-060/D-061/D-631).
  { table: "askReconfirmEmailOutbox", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "askReconfirmEmailOutbox", column: "requestId", definition: "INT NOT NULL" },
  { table: "askReconfirmEmailOutbox", column: "recipientUserId", definition: "INT NOT NULL" },
  { table: "askReconfirmEmailOutbox", column: "status", definition: "ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending'" },
  { table: "askReconfirmEmailOutbox", column: "attemptCount", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "askReconfirmEmailOutbox", column: "leaseOwner", definition: "VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "askReconfirmEmailOutbox", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "askReconfirmEmailOutbox", column: "nextAttemptAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askReconfirmEmailOutbox", column: "sentAt", definition: "DATETIME(3) NULL" },
  { table: "askReconfirmEmailOutbox", column: "providerMessageId", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "askReconfirmEmailOutbox", column: "failureCode", definition: "VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "askReconfirmEmailOutbox", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "askReconfirmEmailOutbox", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  // ASK-held-email (0199, D-060, D-047).
  { table: "coverageHeldEmailOutbox", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "coverageHeldEmailOutbox", column: "requestId", definition: "INT NOT NULL" },
  { table: "coverageHeldEmailOutbox", column: "recipientUserId", definition: "INT NOT NULL" },
  { table: "coverageHeldEmailOutbox", column: "status", definition: "ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending'" },
  { table: "coverageHeldEmailOutbox", column: "attemptCount", definition: "INT UNSIGNED NOT NULL DEFAULT 0" },
  { table: "coverageHeldEmailOutbox", column: "leaseOwner", definition: "VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "coverageHeldEmailOutbox", column: "leaseExpiresAt", definition: "DATETIME(3) NULL" },
  { table: "coverageHeldEmailOutbox", column: "nextAttemptAt", definition: "DATETIME(3) NOT NULL" },
  { table: "coverageHeldEmailOutbox", column: "sentAt", definition: "DATETIME(3) NULL" },
  { table: "coverageHeldEmailOutbox", column: "providerMessageId", definition: "VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "coverageHeldEmailOutbox", column: "failureCode", definition: "VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL" },
  { table: "coverageHeldEmailOutbox", column: "createdAt", definition: "DATETIME(3) NOT NULL" },
  { table: "coverageHeldEmailOutbox", column: "updatedAt", definition: "DATETIME(3) NOT NULL" },
  // FLYWHEEL-supply-migration (0141, D-473).
  { table: "supplyRewardGrants", column: "id", definition: "INT NOT NULL AUTO_INCREMENT" },
  { table: "supplyRewardGrants", column: "inviterCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "supplyRewardGrants", column: "inviterUserId", definition: "INT NOT NULL" },
  { table: "supplyRewardGrants", column: "joinerCanonicalPersonId", definition: "INT NOT NULL" },
  { table: "supplyRewardGrants", column: "joinerUserId", definition: "INT NOT NULL" },
  { table: "supplyRewardGrants", column: "companyKey", definition: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "supplyRewardGrants", column: "companyDomain", definition: "VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL" },
  { table: "supplyRewardGrants", column: "invitationId", definition: "INT NOT NULL" },
  { table: "supplyRewardGrants", column: "status", definition: "ENUM('pending_first_decision','unlocked','capped','expired') NOT NULL DEFAULT 'pending_first_decision'" },
  { table: "supplyRewardGrants", column: "grantedMonthKey", definition: "VARCHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL" },
  { table: "supplyRewardGrants", column: "unitsGranted", definition: "INT NOT NULL DEFAULT 3" },
  { table: "supplyRewardGrants", column: "unitsRemaining", definition: "INT NOT NULL DEFAULT 0" },
  { table: "supplyRewardGrants", column: "unlockedAt", definition: "DATETIME(3) NULL" },
  { table: "supplyRewardGrants", column: "expiresAt", definition: "DATETIME(3) NULL" },
  { table: "supplyRewardGrants", column: "unlockTransitionEventId", definition: "INT NULL" },
  { table: "supplyRewardGrants", column: "createdAt", definition: "DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)" },
  { table: "supplyRewardGrants", column: "updatedAt", definition: "DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)" },
];

// Required index metadata for OTP and replay contracts; validation never writes.
// Keep in sync with drizzle/schema.ts and immutable deploy migrations.
export const DESIRED_INDEXES: Array<{ table: string; name: string; columns: string; nonUnique?: boolean; type?: "BTREE" | "FULLTEXT" }> = [
  // TRUST-scoring-backend (0146, D-478 v1.1): one snapshot per person and role.
  { table: "trustScoreSnapshots", name: "PRIMARY", columns: "`id`" },
  { table: "trustScoreSnapshots", name: "trust_snapshot_person_role_uq", columns: "`personId`,`role`" },
  // SHARE-storage (0134, 0160): independent hash/active/replay keys and rolling-generation scan.
  { table: "requestShareQuotas", name: "PRIMARY", columns: "`canonicalPersonId`" },
  { table: "requestShareLinks", name: "PRIMARY", columns: "`id`" },
  { table: "requestShareLinks", name: "requestShareLinks_tokenHash_uq", columns: "`tokenHash`" },
  { table: "requestShareLinks", name: "requestShareLinks_activeRequest_uq", columns: "`activeRequestKey`" },
  { table: "requestShareLinks", name: "requestShareLinks_operation_uq", columns: "`canonicalPersonId`,`operationId`" },
  { table: "requestShareLinks", name: "requestShareLinks_person_created_idx", columns: "`canonicalPersonId`,`createdAt`,`id`", nonUnique: true },
  { table: "requestShareLinks", name: "requestShareLinks_request_idx", columns: "`requestId`,`id`", nonUnique: true },
  { table: "requestShareLinks", name: "requestShareLinks_expiry_idx", columns: "`state`,`expiresAt`,`id`", nonUnique: true },
  { table: "requestSharePublications", name: "PRIMARY", columns: "`linkId`" },
  // DRIVE-backend (0139, D-177 / D-476): exact migrated keys.
  { table: "referralDrives", name: "PRIMARY", columns: "`id`" },
  { table: "referralDrives", name: "referralDrives_slug_uq", columns: "`slug`" },
  { table: "referralDrives", name: "referralDrives_operation_uq", columns: "`canonicalPersonId`,`operationId`" },
  { table: "referralDrives", name: "referralDrives_domain_state_idx", columns: "`companyDomain`,`state`,`expiresAt`,`id`", nonUnique: true },
  { table: "referralDrives", name: "referralDrives_person_idx", columns: "`canonicalPersonId`,`createdAt`,`id`", nonUnique: true },
  { table: "referralDriveRoles", name: "PRIMARY", columns: "`id`" },
  { table: "referralDriveRoles", name: "referralDriveRoles_drive_pos_uq", columns: "`driveId`,`position`" },
  { table: "referralDriveCoHosts", name: "PRIMARY", columns: "`driveId`,`canonicalPersonId`" },
  { table: "referralDriveCoHosts", name: "referralDriveCoHosts_person_idx", columns: "`canonicalPersonId`,`joinedAt`,`driveId`", nonUnique: true },
  // CIRCLE-backend (0165, D-476): exact migrated keys.
  { table: "referralCircles", name: "PRIMARY", columns: "`id`" },
  { table: "referralCircles", name: "referralCircles_operation_uq", columns: "`ownerCanonicalPersonId`,`operationId`" },
  { table: "referralCircles", name: "referralCircles_invite_uq", columns: "`inviteCodeHash`" },
  { table: "referralCircles", name: "referralCircles_owner_idx", columns: "`ownerCanonicalPersonId`,`createdAt`,`id`", nonUnique: true },
  { table: "referralCircleMembers", name: "PRIMARY", columns: "`circleId`,`canonicalPersonId`" },
  { table: "referralCircleMembers", name: "referralCircleMembers_join_uq", columns: "`canonicalPersonId`,`joinOperationId`" },
  { table: "referralCircleMembers", name: "referralCircleMembers_leave_uq", columns: "`canonicalPersonId`,`leaveOperationId`" },
  { table: "referralCircleMembers", name: "referralCircleMembers_circle_idx", columns: "`circleId`,`leftAt`,`joinedAt`,`canonicalPersonId`", nonUnique: true },
  { table: "referralCircleMembers", name: "referralCircleMembers_person_idx", columns: "`canonicalPersonId`,`leftAt`,`circleId`", nonUnique: true },
  // REFERRAL-proof-link (0170, D-556/D-558/D-569): exact migrated keys.
  { table: "referralProofLinks", name: "PRIMARY", columns: "`id`" },
  { table: "referralProofLinks", name: "referralProofLinks_tokenHash_uq", columns: "`tokenHash`" },
  { table: "referralProofLinks", name: "referralProofLinks_liveRequest_uq", columns: "`liveRequestKey`" },
  { table: "referralProofLinks", name: "referralProofLinks_operation_uq", columns: "`createdByCanonicalPersonId`,`operationId`" },
  { table: "referralProofLinks", name: "referralProofLinks_request_idx", columns: "`requestId`,`id`", nonUnique: true },
  { table: "referralProofLinks", name: "referralProofLinks_seeker_idx", columns: "`seekerCanonicalPersonId`,`createdAt`,`id`", nonUnique: true },
  { table: "referralProofLinks", name: "referralProofLinks_referrer_idx", columns: "`referrerCanonicalPersonId`,`createdAt`,`id`", nonUnique: true },
  { table: "referralProofLinks", name: "referralProofLinks_expiry_idx", columns: "`state`,`expiresAt`,`id`", nonUnique: true },
  // ATS-EMPLOYER-store (0174, D-179/D-553): exact migrated keys.
  { table: "atsEmployerConnections", name: "PRIMARY", columns: "`id`" },
  { table: "atsEmployerConnections", name: "atsEmployerConnections_scope_uq", columns: "`companyId`,`provider`,`workspaceId`" },
  { table: "atsEmployerConnections", name: "atsEmployerConnections_credentialRef_uq", columns: "`credentialRef`" },
  { table: "atsEmployerConnections", name: "atsEmployerConnections_identity_uq", columns: "`id`,`companyId`,`provider`" },
  { table: "atsEmployerConnections", name: "atsEmployerConnections_company_status_idx", columns: "`companyId`,`provider`,`status`,`id`", nonUnique: true },
  { table: "atsEmployerConnections", name: "atsEmployerConnections_connected_by_idx", columns: "`connectedByUserId`,`companyId`", nonUnique: true },
  { table: "atsEmployerSubmissions", name: "PRIMARY", columns: "`id`" },
  { table: "atsEmployerSubmissions", name: "atsEmployerSubmissions_request_uq", columns: "`referralRequestId`" },
  { table: "atsEmployerSubmissions", name: "atsEmployerSubmissions_idempotency_uq", columns: "`idempotencyKeyHash`" },
  { table: "atsEmployerSubmissions", name: "atsEmployerSubmissions_connection_company_idx", columns: "`connectionId`,`companyId`,`provider`", nonUnique: true },
  { table: "atsEmployerSubmissions", name: "atsEmployerSubmissions_company_state_idx", columns: "`companyId`,`state`,`updatedAt`,`id`", nonUnique: true },
  // VOUCH-storage (0173, D-572): exact migrated keys.
  { table: "seekerVerifiedEmployers", name: "PRIMARY", columns: "`id`" },
  { table: "seekerVerifiedEmployers", name: "seekerVerifiedEmployers_user_domain_uq", columns: "`userId`,`emailDomain`" },
  { table: "seekerVerifiedEmployers", name: "seekerVerifiedEmployers_user_created_idx", columns: "`userId`,`createdAt`,`id`", nonUnique: true },
  { table: "seekerEmployerVerificationCodes", name: "PRIMARY", columns: "`id`" },
  { table: "seekerEmployerVerificationCodes", name: "seekerEmployerVerificationCodes_verificationId_uq", columns: "`verificationId`" },
  { table: "seekerEmployerVerificationCodes", name: "seekerEmployerVerificationCodes_user_created_idx", columns: "`userId`,`createdAt`,`id`", nonUnique: true },
  { table: "seekerEmployerVerificationCodes", name: "seekerEmployerVerificationCodes_email_created_idx", columns: "`email`,`createdAt`,`id`", nonUnique: true },
  { table: "askPastEmployers", name: "PRIMARY", columns: "`id`" },
  { table: "askPastEmployers", name: "askPastEmployers_request_domain_uq", columns: "`referralRequestId`,`emailDomain`" },
  { table: "askPastEmployers", name: "askPastEmployers_request_position_idx", columns: "`referralRequestId`,`position`,`id`", nonUnique: true },
  { table: "askEvidenceBriefs", name: "PRIMARY", columns: "`id`" },
  { table: "askEvidenceBriefs", name: "askEvidenceBriefs_request_uq", columns: "`referralRequestId`" },
  ...GROUP_PLAN_INDEXES,
  ...boardDiscoverySchema.flatMap(table => table.indexes),
  // JOBS-search-scale-migration (0155): the title FULLTEXT index keeps its explicit type; the dedupe lookup is ordinary.
  { table: CATALOG_JOB_TITLE_FULLTEXT_INDEX.table, name: CATALOG_JOB_TITLE_FULLTEXT_INDEX.name, columns: "`title`", nonUnique: true, type: CATALOG_JOB_TITLE_FULLTEXT_INDEX.type },
  { table: "catalogJobs", name: "catalog_jobs_dedupe_idx", columns: "`dedupeKey`", nonUnique: true },
  // OPEN-schema (0131): include supporting indexes created by InnoDB for FKs.
  { table: "openReferralConsents", name: "PRIMARY", columns: "`id`" },
  { table: "openReferralConsents", name: "open_consent_person_id", columns: "`canonicalPersonId`,`id`", nonUnique: true },
  { table: "openReferralConsents", name: "open_consent_replay", columns: "`canonicalPersonId`,`idempotencyKey`" },
  { table: "openReferralConsents", name: "open_consent_actor_fk", columns: "`actorUserId`", nonUnique: true },
  { table: "openReferralTargets", name: "PRIMARY", columns: "`consentId`,`companyId`,`catalogJobId`" },
  { table: "openReferralTargets", name: "open_target_company", columns: "`companyId`,`consentId`", nonUnique: true },
  { table: "openReferralTargets", name: "open_target_job_fk", columns: "`catalogJobId`", nonUnique: true },
  { table: "openReferralWeekCounters", name: "PRIMARY", columns: "`referrerPersonId`,`weekStart`" },
  { table: "openReferralCardGrants", name: "PRIMARY", columns: "`tokenHash`" },
  { table: "openReferralCardGrants", name: "open_card_expiry", columns: "`expiresAt`", nonUnique: true },
  { table: "openReferralCardGrants", name: "open_card_referrer_fk", columns: "`referrerPersonId`", nonUnique: true },
  { table: "openReferralCardGrants", name: "open_card_seeker_fk", columns: "`seekerPersonId`", nonUnique: true },
  { table: "openReferralCardGrants", name: "open_card_consent_fk", columns: "`consentId`", nonUnique: true },
  { table: "openReferralCardGrants", name: "open_card_company_fk", columns: "`companyId`", nonUnique: true },
  { table: "openReferralInterests", name: "PRIMARY", columns: "`id`" },
  { table: "openReferralInterests", name: "open_interest_public_ref", columns: "`publicRef`" },
  { table: "openReferralInterests", name: "open_interest_replay", columns: "`referrerPersonId`,`idempotencyKey`" },
  { table: "openReferralInterests", name: "open_interest_pair", columns: "`referrerPersonId`,`seekerPersonId`,`openSlot`" },
  { table: "openReferralInterests", name: "open_interest_request", columns: "`referralRequestId`" },
  { table: "openReferralInterests", name: "open_interest_seeker", columns: "`seekerPersonId`,`state`,`id`", nonUnique: true },
  { table: "openReferralInterests", name: "open_interest_expiry", columns: "`state`,`expiresAt`,`id`", nonUnique: true },
  { table: "openReferralInterests", name: "open_interest_consent_fk", columns: "`consentId`", nonUnique: true },
  { table: "openReferralInterests", name: "open_interest_company_fk", columns: "`companyId`", nonUnique: true },
  { table: "openReferralInterests", name: "open_interest_job_fk", columns: "`catalogJobId`", nonUnique: true },
  { table: "openReferralOutbox", name: "PRIMARY", columns: "`id`" },
  { table: "openReferralOutbox", name: "open_outbox_event", columns: "`eventKey`" },
  { table: "openReferralOutbox", name: "open_outbox_pending", columns: "`deliveredAt`,`id`", nonUnique: true },
  { table: "openReferralOutbox", name: "open_outbox_consent_fk", columns: "`consentId`", nonUnique: true },
  { table: "openReferralOutbox", name: "open_outbox_interest_fk", columns: "`interestId`", nonUnique: true },
  // REACH (0132): primary keys and the composite readers.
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
  // D-057 (0129): primary/unique ownership and operation keys plus scoped readers.
  { table: "identityEmailOwners", name: "PRIMARY", columns: "`normalizedVerifiedEmail`" },
  { table: "identityEmailOwners", name: "identity_email_owners_person_idx", columns: "`canonicalPersonId`", nonUnique: true },
  { table: "identityEmailOwners", name: "identity_email_owners_user_idx", columns: "`canonicalUserId`", nonUnique: true },
  { table: "referrerContinuityIntents", name: "PRIMARY", columns: "`intentId`" },
  { table: "referrerContinuityIntents", name: "continuity_intents_state_unique", columns: "`stateDigest`" },
  { table: "referrerContinuityIntents", name: "continuity_intents_operation_unique", columns: "`sourceUserId`,`operationId`" },
  { table: "referrerContinuityIntents", name: "continuity_intents_reset_unique", columns: "`resetTokenDigest`" },
  { table: "referrerContinuityIntents", name: "continuity_intents_receipt_unique", columns: "`receiptDigest`" },
  { table: "referrerContinuityIntents", name: "continuity_intents_owner_idx", columns: "`sourcePersonId`,`sourceUserId`,`createdAt`", nonUnique: true },
  { table: "referrerContinuityIntents", name: "continuity_intents_due_idx", columns: "`state`,`expiresAt`", nonUnique: true },
  { table: "referrerEmploymentEvents", name: "PRIMARY", columns: "`canonicalPersonId`,`employmentVersion`" },
  { table: "referrerEmploymentEvents", name: "employment_events_operation_unique", columns: "`canonicalPersonId`,`operationId`" },
  { table: "referrerEmploymentEvents", name: "employment_events_intent_unique", columns: "`intentId`" },
  { table: "referrerEmploymentEvents", name: "employment_events_user_idx", columns: "`canonicalUserId`,`employmentVersion`", nonUnique: true },
  { table: "verifiedLoginAliases", name: "verified_login_alias_retired_event_idx", columns: "`canonicalPersonId`,`retiredEmploymentVersion`", nonUnique: true },
  // D-099 slice A (D-374, 0127).
  { table: "companyReferralBonuses", name: "company_referral_bonuses_company_unique", columns: "`companyId`" },
  { table: "companyBonusReports", name: "company_bonus_reports_status_idx", columns: "`status`, `createdAt`", nonUnique: true },
  { table: "companyBonusReports", name: "company_bonus_reports_reporter_idx", columns: "`reporterUserId`, `createdAt`", nonUnique: true },
  { table: "referralReviewDeliveries", name: "referral_review_owner_alert_idx", columns: "`ownerAlertStatus`, `ownerAlertLeaseExpiresAt`, `id`", nonUnique: true },
  { table: "seekerAgentGrants", name: "seeker_agent_grants_key_hash_unique", columns: "`keyHash`" },
  { table: "seekerAgentGrants", name: "seeker_agent_grants_user_idx", columns: "`userId`", nonUnique: true },
  { table: "seekerAgentControls", name: "seeker_agent_controls_user_unique", columns: "`userId`" },
  { table: "seekerAgentDrafts", name: "seeker_agent_drafts_grant_idx", columns: "`grantId`,`createdAt`", nonUnique: true },
  { table: "seekerAgentDrafts", name: "seeker_agent_drafts_user_idx", columns: "`userId`,`createdAt`", nonUnique: true },
  { table: "seekerAgentEvents", name: "seeker_agent_events_grant_idx", columns: "`grantId`,`createdAt`", nonUnique: true },
  { table: "seekerAgentEvents", name: "seeker_agent_events_user_idx", columns: "`userId`,`createdAt`", nonUnique: true },
  { table: "workEmailOtpCodes", name: "work_email_otp_active_idx", columns: "`email`,`consumedAt`,`expiresAt`,`createdAt`", nonUnique: true },
  { table: "resumeUploadSessions", name: "resume_upload_sessions_owner_client_unique", columns: "`ownerId`,`clientUploadId`" },
  { table: "referralAttachments", name: "referral_attachments_upload_session_unique", columns: "`uploadSessionId`" },
  { table: "referralRequests", name: "referral_requests_seeker_idempotency_unique", columns: "`jobSeekerId`,`idempotencyKey`" },
  { table: "tokenTransactions", name: "token_transactions_debit_reference_unique", columns: "`userId`,`role`,`kind`,`referenceType`,`referenceId`" },
  { table: "tokenTransactions", name: "token_transactions_idempotency_kind_unique", columns: "`userId`,`role`,`idempotencyKey`,`kind`" },
  { table: "tokenTransactions", name: "token_transactions_reversal_unique", columns: "`reversesTransactionId`" },
  { table: "notifications", name: "notifications_event_key_unique", columns: "`eventKey`" },
  { table: "companyCoverageInvitations", name: "coverage_invite_request_unique", columns: "`referralRequestId`" },
  { table: "workItems", name: "work_items_user_idx", columns: "`userId`", nonUnique: true },
  { table: "profiles", name: "profiles_handle_unique", columns: "`handle`" },
  { table: "safetyReports", name: "safety_reports_reporter_idx", columns: "`reporterUserId`", nonUnique: true },
  { table: "safetyReports", name: "safety_reports_status_idx", columns: "`status`", nonUnique: true },
  { table: "companySuggestions", name: "company_suggestions_submitter_idx", columns: "`submitterUserId`", nonUnique: true },
  { table: "companySuggestions", name: "company_suggestions_status_idx", columns: "`status`", nonUnique: true },
  { table: "profiles", name: "profiles_handle_unique", columns: "`handle`" },
  { table: "askDrafts", name: "ask_drafts_user_unique", columns: "`userId`" },
  { table: "dataExports", name: "data_exports_active_unique", columns: "`activeKey`" },
  { table: "accountPreferences", name: "account_preferences_user_unique", columns: "`userId`" },
  { table: "moderationEvents", name: "moderation_events_report_idx", columns: "`reportId`,`createdAt`", nonUnique: true },
  { table: "moderationEvidence", name: "moderation_evidence_report_idx", columns: "`reportId`,`seq`", nonUnique: true },
  { table: "dataExports", name: "data_exports_user_idx", columns: "`userId`,`requestedAt`", nonUnique: true },
  { table: "seekerAlerts", name: "seeker_alerts_user_domain_unique", columns: "`userId`,`companyDomain`" },
  { table: "seekerAlerts", name: "seeker_alerts_user_idx", columns: "`userId`", nonUnique: true },
  { table: "seekerAlerts", name: "seeker_alerts_domain_idx", columns: "`companyDomain`", nonUnique: true },
  { table: "assistantConnections", name: "assistant_connections_user_idx", columns: "`userId`", nonUnique: true },
  { table: "assistantConnections", name: "assistant_connections_status_idx", columns: "`status`", nonUnique: true },
  { table: "assistantTokens", name: "assistant_tokens_user_name_unique", columns: "`userId`,`name`" },
  { table: "assistantTokens", name: "assistant_tokens_user_idx", columns: "`userId`", nonUnique: true },
  { table: "developerApps", name: "developer_apps_user_idx", columns: "`userId`", nonUnique: true },
  { table: "developerApps", name: "developer_apps_status_idx", columns: "`status`", nonUnique: true },
  { table: "assistantApprovals", name: "assistant_approvals_user_idx", columns: "`userId`", nonUnique: true },
  { table: "assistantApprovals", name: "assistant_approvals_status_idx", columns: "`status`", nonUnique: true },
  { table: "assistantApprovals", name: "assistant_approvals_expiry_idx", columns: "`expiresAt`", nonUnique: true },
  { table: "assistantApprovals", name: "assistant_approvals_grant_idx", columns: "`grantId`,`createdAt`", nonUnique: true },
  { table: "askOrigins", name: "ask_origins_channel_idx", columns: "`channel`,`createdAt`", nonUnique: true },
  { table: "oauthClients", name: "oauthClients_clientId_unique", columns: "`clientId`" },
  { table: "oauthAuthCodes", name: "oauthAuthCodes_codeHash_unique", columns: "`codeHash`" },
  { table: "oauthAuthCodes", name: "oauth_auth_codes_user_idx", columns: "`userId`", nonUnique: true },
  { table: "oauthAuthCodes", name: "oauth_auth_codes_expiry_idx", columns: "`expiresAt`", nonUnique: true },
  { table: "companies", name: "companies_slug_unique", columns: "`slug`" },
  { table: "companies", name: "companies_status_sort_idx", columns: "`status`,`sortOrder`", nonUnique: true },
  { table: "companyDomains", name: "company_domains_domain_unique", columns: "`domain`" },
  { table: "companyDomains", name: "company_domains_company_idx", columns: "`companyId`", nonUnique: true },
  { table: "jobs", name: "jobs_company_function_idx", columns: "`company`,`jobFunction`", nonUnique: true },
  // Scheduled job runs (0078): the unique key is the single-flight lock.
  { table: "companySeoSnapshots", name: "PRIMARY", columns: "`domain`" },
  { table: "companySeoSnapshots", name: "company_seo_snapshots_expiry_idx", columns: "`expiresAt`,`domain`", nonUnique: true },
  { table: "companySeoSnapshots", name: "company_seo_snapshots_company_idx", columns: "`companyId`", nonUnique: true },
  // SESSION-per-device-signout (0135): the session-chain primary key and user lookup.
  { table: "sessionRevocations", name: "PRIMARY", columns: "`sessionChainId`" },
  { table: "sessionRevocations", name: "session_revocations_user_idx", columns: "`userId`", nonUnique: true },

  { table: "jobRuns", name: "job_runs_job_window_unique", columns: "`jobName`,`windowKey`" },
  { table: "jobRuns", name: "job_runs_job_started_idx", columns: "`jobName`,`startedAt`", nonUnique: true },
  // Kit credit ledger (0089): the grant key is the idempotency claim.
  { table: "planCreditGrants", name: "plan_credit_grants_grant_key_unique", columns: "`grantKey`" },
  { table: "planCreditGrants", name: "plan_credit_grants_user_status_idx", columns: "`userId`,`role`,`status`", nonUnique: true },
  { table: "planCreditGrants", name: "plan_credit_grants_status_expiry_idx", columns: "`status`,`expiresAt`", nonUnique: true },
  { table: "tokenTransactions", name: "token_transactions_credit_grant_idx", columns: "`creditGrantId`", nonUnique: true },
  { table: "tokenTransactions", name: "token_transactions_cycle_idx", columns: "`userId`,`role`,`sourceCycleKey`", nonUnique: true },
  // Subscription management (0090).
  { table: "subscriptionCheckoutIntents", name: "subscription_checkout_subscription_idx", columns: "`subscriptionId`", nonUnique: true },
  { table: "billingCustomers", name: "billing_customers_provider_customer_unique", columns: "`provider`,`site`,`providerCustomerId`" },
  { table: "billingCustomers", name: "billing_customers_owner_unique", columns: "`userId`,`role`,`provider`,`site`" },
  { table: "billingInvoices", name: "billing_invoices_provider_invoice_unique", columns: "`provider`,`site`,`providerInvoiceId`" },
  { table: "billingInvoices", name: "billing_invoices_owner_paid_idx", columns: "`userId`,`role`,`paidAt`", nonUnique: true },
  { table: "subscriptionCancellationFeedback", name: "subscription_cancellation_feedback_user_idx", columns: "`userId`,`createdAt`", nonUnique: true },
  // D-022 referrer-posted roles (0094): the first-look-release sweep scans by this clock.
  { table: "referralRequests", name: "referral_requests_first_look_idx", columns: "`firstLookUntil`", nonUnique: true },
  // Kit landed journey + private thank-you wall (0108).
  { table: "landedJourney", name: "landed_journey_request_unique", columns: "`referralRequestId`" },
  { table: "landedJourney", name: "landed_journey_referrer_wall_idx", columns: "`referrerUserId`,`shareOnWall`", nonUnique: true },
  // D-057-session-gate (0116): one challenge per id; the gate reads proofs by account, session and purpose.
  { table: "referrerStepUps", name: "referrer_step_ups_challenge_unique", columns: "`challengeIdHash`" },
  { table: "referrerStepUps", name: "referrer_step_ups_proof_idx", columns: "`userId`,`sessionKeyHash`,`purpose`,`verifiedAt`", nonUnique: true },
  // D-047 (0095): the coverage-delivery sweep scans held asks by this clock.
  { table: "referralRequests", name: "referral_requests_coverage_held_idx", columns: "`coverageHeldAt`", nonUnique: true },
  // SEEKER-wait-index-migration (0166, D-438 §10.1): additive reporting indexes; the visibility-leading
  // request index and the action/time-leading event index.
  { table: "referralRequests", name: "referral_requests_coverage_visible_idx", columns: "`coverageVisibleAt`,`id`", nonUnique: true },
  { table: "referralTransitionEvents", name: "referral_transition_action_created_idx", columns: "`action`,`createdAt`,`referralRequestId`", nonUnique: true },
  // Task 13 (0105): the pieces pinned to one ask, read in the order the seeker chose.
  { table: "askCosts", name: "ask_costs_request_unique", columns: "`referralRequestId`" },
  { table: "seekerLevels", name: "seeker_levels_user_unique", columns: "`userId`" },
  { table: "askWorkItems", name: "ask_work_items_request_piece_unique", columns: "`referralRequestId`,`workItemId`" },
  // D-090 BYOR (0111): one live link per ask (a NULL activeRequestKey is not a row, so the
  // unique index only binds live links), hashed tokens only, and the sweep's status+expiry scan.
  { table: "askInviteLinks", name: "ask_invites_token_hash_unique", columns: "`linkTokenHash`" },
  { table: "askInviteLinks", name: "ask_invites_active_request_unique", columns: "`activeRequestKey`" },
  { table: "askInviteLinks", name: "ask_invites_request_idx", columns: "`referralRequestId`", nonUnique: true },
  { table: "askInviteLinks", name: "ask_invites_status_expiry_idx", columns: "`status`,`expiresAt`", nonUnique: true },
  { table: "askInviteLinks", name: "ask_invites_creator_created_idx", columns: "`createdByUserId`,`createdAt`", nonUnique: true },
  { table: "askWorkItems", name: "ask_work_items_request_idx", columns: "`referralRequestId`,`position`", nonUnique: true },
  { table: "bandedReferralBalances", name: "banded_balances_user_level_unique", columns: "`userId`,`level`" },
  { table: "bandedFoundingCounters", name: "PRIMARY", columns: "`site`,`planId`" },
  { table: "bandedFoundingMemberships", name: "banded_founding_checkout_unique", columns: "`site`,`checkoutIntentId`" },
  { table: "bandedFoundingMemberships", name: "banded_founding_subscription_unique", columns: "`site`,`subscriptionId`" },
  { table: "bandedFoundingMemberships", name: "banded_founding_sequence_unique", columns: "`site`,`planId`,`issuedSequence`" },
  { table: "bandedFoundingMemberships", name: "banded_founding_expiry_idx", columns: "`status`,`expiresAt`", nonUnique: true },
  { table: "bandedCheckoutIntents", name: "banded_intents_checkout_unique", columns: "`site`,`checkoutIntentId`" },
  { table: "bandedCheckoutIntents", name: "banded_intents_hosted_page_unique", columns: "`site`,`hostedPageId`" },
  { table: "bandedCheckoutIntents", name: "banded_intents_invoice_unique", columns: "`site`,`invoiceId`" },
  { table: "bandedCheckoutIntents", name: "banded_intents_reconcile_idx", columns: "`status`,`lastCheckedAt`,`createdAt`", nonUnique: true },
  { table: "bandedCheckoutIntents", name: "banded_intents_recovery_idx", columns: "`userId`,`site`,`createdAt`", nonUnique: true },
  // D-517 (0154): one request per canonical person per post. A plain ask has a NULL opportunityId and
  // MySQL allows many NULLs in a unique key, so today's asks are unaffected.
  { table: "referralRequests", name: "referral_requests_opportunity_seeker_unique", columns: "`opportunityId`,`jobSeekerId`" },
  // AUDIT-talent-own-employer (0156, D-490 B6): one hide row per seeker per company key.
  { table: "seekerTalentHides", name: "PRIMARY", columns: "`id`" },
  { table: "seekerTalentHides", name: "seeker_talent_hides_seeker_company_unique", columns: "`seekerUserId`,`companyKey`" },
  { table: "seekerTalentHides", name: "seeker_talent_hides_company_idx", columns: "`companyId`", nonUnique: true },
  // AUDIT-appeal-path (0157, D-490 B9).
  { table: "moderationDecisions", name: "PRIMARY", columns: "`id`" },
  { table: "moderationDecisions", name: "moderation_decisions_notice_token_unique", columns: "`noticeTokenHash`" },
  { table: "moderationDecisions", name: "moderation_decisions_user_idx", columns: "`userId`,`issuedAt`", nonUnique: true },
  { table: "moderationDecisions", name: "moderation_decisions_report_idx", columns: "`reportId`", nonUnique: true },
  { table: "moderationDecisions", name: "moderation_decisions_issuer_idx", columns: "`issuedByUserId`", nonUnique: true },
  { table: "moderationAppeals", name: "PRIMARY", columns: "`id`" },
  { table: "moderationAppeals", name: "moderation_appeals_decision_unique", columns: "`decisionId`" },
  { table: "moderationAppeals", name: "moderation_appeals_user_idx", columns: "`userId`,`submittedAt`", nonUnique: true },
  { table: "moderationAppealAnswers", name: "PRIMARY", columns: "`id`" },
  { table: "moderationAppealAnswers", name: "moderation_appeal_answers_appeal_unique", columns: "`appealId`" },
  { table: "moderationAppealAnswers", name: "moderation_appeal_answers_answered_idx", columns: "`answeredAt`", nonUnique: true },
  { table: "moderationAppealAnswers", name: "moderation_appeal_answers_reviewer_idx", columns: "`answeredByUserId`", nonUnique: true },
  // OUTCOME-storage (0145, D-426).
  { table: "referralOutcomeReports", name: "PRIMARY", columns: "`id`" },
  { table: "referralOutcomeReports", name: "outcome_operation_uq", columns: "`reporterPersonId`,`operationId`" },
  { table: "referralOutcomeReports", name: "outcome_revision_uq", columns: "`requestId`,`acceptEventId`,`reporterPersonId`,`revision`" },
  { table: "referralOutcomeReports", name: "outcome_latest_idx", columns: "`requestId`,`acceptEventId`,`reporterPersonId`,`id`", nonUnique: true },
  { table: "referralOutcomeReports", name: "outcome_accept_idx", columns: "`acceptEventId`", nonUnique: true },
  { table: "referralOutcomeReports", name: "outcome_actor_idx", columns: "`actorUserId`", nonUnique: true },
  // AGENT-PAY-migration (0158, D-443/D-475).
  { table: "agentCheckoutProposals", name: "PRIMARY", columns: "`id`" },
  { table: "agentCheckoutProposals", name: "agent_checkout_proposals_user_grant_key_unique", columns: "`userId`,`grantId`,`idempotencyKey`" },
  { table: "agentCheckoutProposals", name: "agent_checkout_proposals_approval_unique", columns: "`approvalId`" },
  { table: "agentCheckoutProposals", name: "agent_checkout_proposals_intent_unique", columns: "`site`,`checkoutIntentId`" },
  { table: "agentCheckoutProposals", name: "agent_checkout_proposals_user_idx", columns: "`userId`,`createdAt`", nonUnique: true },
  { table: "agentCheckoutProposals", name: "agent_checkout_proposals_grant_idx", columns: "`grantId`", nonUnique: true },
  { table: "agentReferralSpends", name: "PRIMARY", columns: "`id`" },
  { table: "agentReferralSpends", name: "agent_referral_spends_user_grant_key_unique", columns: "`userId`,`grantId`,`idempotencyKey`" },
  { table: "agentReferralSpends", name: "agent_referral_spends_grant_idx", columns: "`grantId`,`createdAt`", nonUnique: true },
  { table: "agentReferralSpends", name: "agent_referral_spends_user_idx", columns: "`userId`,`createdAt`", nonUnique: true },
  { table: "agentReferralSpends", name: "agent_referral_spends_approval_idx", columns: "`approvalId`", nonUnique: true },
  // ALERTS-migration (0147, D-455, D-475).
  { table: "seekerJobAlerts", name: "PRIMARY", columns: "`id`" },
  { table: "seekerJobAlerts", name: "seekerJobAlerts_person_paused_idx", columns: "`canonicalPersonId`,`paused`", nonUnique: true },
  { table: "seekerJobAlerts", name: "seekerJobAlerts_user_idx", columns: "`userId`", nonUnique: true },
  { table: "seekerAlertDigestReceipts", name: "PRIMARY", columns: "`id`" },
  { table: "seekerAlertDigestReceipts", name: "seekerAlertDigestReceipts_person_day_uq", columns: "`canonicalPersonId`,`utcDay`" },
  // ALERTS-channels (0172, D-571).
  { table: "alertChannelDestinations", name: "PRIMARY", columns: "`id`" },
  { table: "alertChannelDestinations", name: "alertChannelDestinations_person_uq", columns: "`canonicalPersonId`" },
  { table: "alertChannelDestinations", name: "alertChannelDestinations_channel_lookup_uq", columns: "`channel`,`destinationLookup`" },
  { table: "alertChannelDestinations", name: "alertChannelDestinations_user_idx", columns: "`userId`", nonUnique: true },
  { table: "alertChannelDeliveries", name: "PRIMARY", columns: "`id`" },
  { table: "alertChannelDeliveries", name: "alertChannelDeliveries_person_day_uq", columns: "`canonicalPersonId`,`utcDay`" },
  { table: "alertChannelDeliveries", name: "alertChannelDeliveries_destination_idx", columns: "`destinationId`", nonUnique: true },
  { table: "alertChannelDeliveries", name: "alertChannelDeliveries_channel_sent_idx", columns: "`channel`,`sentAt`", nonUnique: true },
  // ATS-CONFIRM-backend-ui (0163, D-179/D-475).
  { table: "atsReferralProofs", name: "PRIMARY", columns: "`id`" },
  { table: "atsReferralProofs", name: "ats_referral_proofs_request_unique", columns: "`referralRequestId`" },
  { table: "atsReferralProofs", name: "ats_referral_proofs_digest_unique", columns: "`messageIdDigest`" },
  // CLARIFY-backend (0162, D-475).
  { table: "preAcceptQuestions", name: "PRIMARY", columns: "`questionId`" },
  { table: "preAcceptQuestions", name: "pre_accept_questions_claim_uq", columns: "`referralRequestId`,`claimEventId`" },
  { table: "preAcceptQuestions", name: "pre_accept_questions_ask_replay_uq", columns: "`referrerCanonicalPersonId`,`questionIdempotencyKey`" },
  { table: "preAcceptQuestions", name: "pre_accept_questions_reply_replay_uq", columns: "`seekerCanonicalPersonId`,`replyIdempotencyKey`" },
  { table: "preAcceptQuestions", name: "pre_accept_questions_claim_event_idx", columns: "`claimEventId`", nonUnique: true },
  { table: "preAcceptQuestionOutbox", name: "PRIMARY", columns: "`id`" },
  { table: "preAcceptQuestionOutbox", name: "pre_accept_question_outbox_operation_uq", columns: "`questionId`,`operation`" },
  { table: "preAcceptQuestionOutbox", name: "pre_accept_question_outbox_recipient_idx", columns: "`recipientCanonicalPersonId`,`createdAt`", nonUnique: true },
  { table: "preAcceptQuestionOutbox", name: "pre_accept_question_outbox_claim_idx", columns: "`status`,`nextAttemptAt`,`leaseExpiresAt`", nonUnique: true },
  // WAIT-reconfirm-email (0175, D-060/D-061/D-631).
  { table: "askReconfirmEmailOutbox", name: "PRIMARY", columns: "`id`" },
  { table: "askReconfirmEmailOutbox", name: "ask_reconfirm_email_outbox_request_uq", columns: "`requestId`" },
  { table: "askReconfirmEmailOutbox", name: "ask_reconfirm_email_outbox_recipient_idx", columns: "`recipientUserId`,`createdAt`", nonUnique: true },
  { table: "askReconfirmEmailOutbox", name: "ask_reconfirm_email_outbox_claim_idx", columns: "`status`,`nextAttemptAt`,`leaseExpiresAt`", nonUnique: true },
  // ASK-held-email (0199, D-060, D-047).
  { table: "coverageHeldEmailOutbox", name: "PRIMARY", columns: "`id`" },
  { table: "coverageHeldEmailOutbox", name: "coverage_held_email_outbox_request_uq", columns: "`requestId`" },
  { table: "coverageHeldEmailOutbox", name: "coverage_held_email_outbox_recipient_idx", columns: "`recipientUserId`,`createdAt`", nonUnique: true },
  { table: "coverageHeldEmailOutbox", name: "coverage_held_email_outbox_claim_idx", columns: "`status`,`nextAttemptAt`,`leaseExpiresAt`", nonUnique: true },
  // FLYWHEEL-supply-migration (0141, D-473).
  { table: "supplyRewardGrants", name: "PRIMARY", columns: "`id`" },
  { table: "supplyRewardGrants", name: "supply_reward_company_uq", columns: "`inviterCanonicalPersonId`,`companyKey`" },
  { table: "supplyRewardGrants", name: "supply_reward_joiner_uq", columns: "`joinerCanonicalPersonId`" },
  { table: "supplyRewardGrants", name: "supply_reward_invitation_uq", columns: "`invitationId`" },
  { table: "supplyRewardGrants", name: "supply_reward_available_idx", columns: "`inviterCanonicalPersonId`,`status`,`expiresAt`", nonUnique: true },
  { table: "supplyRewardGrants", name: "supply_reward_month_idx", columns: "`inviterCanonicalPersonId`,`grantedMonthKey`", nonUnique: true },
  { table: "supplyRewardGrants", name: "supply_reward_inviter_user_idx", columns: "`inviterUserId`", nonUnique: true },
  { table: "supplyRewardGrants", name: "supply_reward_joiner_user_idx", columns: "`joinerUserId`", nonUnique: true },
];

// Foreign keys the running code relies on. Unlike tables and columns, a FK is
// never created here: reconcile only READS, so every entry must already be
// created by a drizzle/deploy/*.sql migration, which server/schemaDeployGuard.test.ts
// enforces. Keep in sync with the .references() calls in drizzle/schema.ts.
//
// Dropped 2026-09-24: this list also required resumeUploadChunks.acceptedAttemptId
// -> resumeUploadAttempts.id. Production satisfies it, but no file in the
// repository can: schema.ts declares neither the column nor the table, and no
// deploy migration creates them, so a database rebuilt from repo SQL could never
// pass and would sit at /api/health/ready 503 forever. Nothing reads the column.
// The live table it implies is undocumented source/prod drift, not a requirement.
export const DESIRED_FOREIGN_KEYS: Array<{ table: string; column: string; referencedTable: string; referencedColumn: string }> = [
  // TRUST-scoring-backend (0146, D-478 v1.1): erasing a canonical person cascades their private snapshots.
  { table: "trustScoreSnapshots", column: "personId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  // SHARE-storage (0134, 0160): RESTRICT preserves canonical ownership and operation receipts.
  { table: "requestShareQuotas", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "requestShareLinks", column: "requestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "requestShareLinks", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "requestSharePublications", column: "linkId", referencedTable: "requestShareLinks", referencedColumn: "id" },
  // DRIVE-backend (0139, D-177 / D-476): RESTRICT preserves canonical authorship and co-host identity.
  { table: "referralDrives", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referralDriveRoles", column: "driveId", referencedTable: "referralDrives", referencedColumn: "id" },
  { table: "referralDriveCoHosts", column: "driveId", referencedTable: "referralDrives", referencedColumn: "id" },
  { table: "referralDriveCoHosts", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  // CIRCLE-backend (0165, D-476): RESTRICT preserves canonical ownership and membership.
  { table: "referralCircles", column: "ownerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referralCircleMembers", column: "circleId", referencedTable: "referralCircles", referencedColumn: "id" },
  { table: "referralCircleMembers", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  // REFERRAL-proof-link (0170, D-556/D-558/D-569): RESTRICT preserves request, company and consent ownership.
  { table: "referralProofLinks", column: "requestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "referralProofLinks", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "referralProofLinks", column: "seekerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referralProofLinks", column: "referrerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referralProofLinks", column: "createdByCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  // ATS-EMPLOYER-store (0174, D-179/D-553): employer connection and request ownership links.
  { table: "atsEmployerConnections", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "atsEmployerConnections", column: "connectedByUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "atsEmployerSubmissions", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "atsEmployerSubmissions", column: "connectionId", referencedTable: "atsEmployerConnections", referencedColumn: "id" },
  // VOUCH-storage (0173, D-572): cascading owner and request links.
  { table: "seekerVerifiedEmployers", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerEmployerVerificationCodes", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "askPastEmployers", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "askEvidenceBriefs", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  ...GROUP_PLAN_FOREIGN_KEYS,
  ...boardDiscoverySchema.flatMap(table => table.foreignKeys),
  // OPEN-schema (0131): signed existing parent keys, no cascades.
  { table: "openReferralConsents", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralConsents", column: "actorUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "openReferralTargets", column: "consentId", referencedTable: "openReferralConsents", referencedColumn: "id" },
  { table: "openReferralTargets", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "openReferralTargets", column: "catalogJobId", referencedTable: "catalogJobs", referencedColumn: "id" },
  { table: "openReferralWeekCounters", column: "referrerPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralCardGrants", column: "referrerPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralCardGrants", column: "seekerPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralCardGrants", column: "consentId", referencedTable: "openReferralConsents", referencedColumn: "id" },
  { table: "openReferralCardGrants", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "openReferralInterests", column: "referrerPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralInterests", column: "seekerPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "openReferralInterests", column: "consentId", referencedTable: "openReferralConsents", referencedColumn: "id" },
  { table: "openReferralInterests", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "openReferralInterests", column: "catalogJobId", referencedTable: "catalogJobs", referencedColumn: "id" },
  { table: "openReferralInterests", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "openReferralOutbox", column: "consentId", referencedTable: "openReferralConsents", referencedColumn: "id" },
  { table: "openReferralOutbox", column: "interestId", referencedTable: "openReferralInterests", referencedColumn: "id" },
  // D-057 (0129): KEY_COLUMN_USAGE exposes one row per composite-key column.
  { table: "identityEmailOwners", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "identityEmailOwners", column: "canonicalUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "referrerContinuityIntents", column: "sourcePersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referrerContinuityIntents", column: "sourceUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "referrerEmploymentEvents", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referrerEmploymentEvents", column: "canonicalUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "referrerEmploymentEvents", column: "intentId", referencedTable: "referrerContinuityIntents", referencedColumn: "intentId" },
  { table: "verifiedLoginAliases", column: "canonicalPersonId", referencedTable: "referrerEmploymentEvents", referencedColumn: "canonicalPersonId" },
  { table: "verifiedLoginAliases", column: "retiredEmploymentVersion", referencedTable: "referrerEmploymentEvents", referencedColumn: "employmentVersion" },
  // D-099 slice A (D-374, 0127).
  { table: "companyReferralBonuses", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "companyBonusReports", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "seekerAgentGrants", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerAgentControls", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerAgentDrafts", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerAgentEvents", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "referralAttachments", column: "uploadSessionId", referencedTable: "resumeUploadSessions", referencedColumn: "id" },
  { table: "workItems", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "safetyReports", column: "reporterUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "safetyReports", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "safetyReports", column: "reportedUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "companySuggestions", column: "submitterUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerAlerts", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "askDrafts", column: "userId", referencedTable: "users", referencedColumn: "id" },
  // Task 13 (0105): the ask owns its pinned-work history; a deleted showcase
  // piece nulls the link and the snapshot row stays.
  { table: "askCosts", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "seekerLevels", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "askWorkItems", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "askWorkItems", column: "workItemId", referencedTable: "workItems", referencedColumn: "id" },
  // D-090 BYOR (0111): a deleted ask takes its links; a deleted account takes the links it
  // created and only nulls the claimer it left behind.
  { table: "askInviteLinks", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "askInviteLinks", column: "createdByUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "askInviteLinks", column: "claimedByUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "dataExports", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "accountPreferences", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "moderationEvents", column: "reportId", referencedTable: "safetyReports", referencedColumn: "id" },
  { table: "moderationEvidence", column: "reportId", referencedTable: "safetyReports", referencedColumn: "id" },
  { table: "assistantConnections", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "assistantTokens", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "developerApps", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "assistantApprovals", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "assistantApprovals", column: "connectionId", referencedTable: "assistantConnections", referencedColumn: "id" },
  { table: "assistantApprovals", column: "grantId", referencedTable: "seekerAgentGrants", referencedColumn: "id" },
  { table: "askOrigins", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "askOrigins", column: "agentGrantId", referencedTable: "seekerAgentGrants", referencedColumn: "id" },
  { table: "companyDomains", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "planCreditGrants", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "billingCustomers", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "billingInvoices", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "subscriptionCancellationFeedback", column: "userId", referencedTable: "users", referencedColumn: "id" },
  // D-022 referrer-posted roles (0094): deleting a post or a person must never
  // pin ask history, so both links null out.
  { table: "referralRequests", column: "opportunityId", referencedTable: "companyOpportunities", referencedColumn: "id" },
  { table: "referralRequests", column: "firstLookReferrerId", referencedTable: "users", referencedColumn: "id" },
  // Kit landed journey (0108): a thank-you goes when the ask or either person goes.
  { table: "landedJourney", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "landedJourney", column: "seekerUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "landedJourney", column: "referrerUserId", referencedTable: "users", referencedColumn: "id" },
  // D-057-session-gate (0116): a proof goes when its account goes.
  { table: "referrerStepUps", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "bandedReferralBalances", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "bandedFoundingMemberships", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "bandedCheckoutIntents", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "companySeoSnapshots", column: "companyId", referencedTable: "companies", referencedColumn: "id" },
  { table: "sessionRevocations", column: "userId", referencedTable: "users", referencedColumn: "id" },

  // AUDIT-talent-own-employer (0156, D-490 B6).
  { table: "seekerTalentHides", column: "seekerUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "seekerTalentHides", column: "companyId", referencedTable: "companies", referencedColumn: "id" },

  // AUDIT-appeal-path (0157, D-490 B9).
  { table: "moderationDecisions", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "moderationDecisions", column: "reportId", referencedTable: "safetyReports", referencedColumn: "id" },
  { table: "moderationDecisions", column: "issuedByUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "moderationAppeals", column: "decisionId", referencedTable: "moderationDecisions", referencedColumn: "id" },
  { table: "moderationAppeals", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "moderationAppealAnswers", column: "appealId", referencedTable: "moderationAppeals", referencedColumn: "id" },
  { table: "moderationAppealAnswers", column: "answeredByUserId", referencedTable: "users", referencedColumn: "id" },
  // OUTCOME-storage (0145, D-426): cascading parent deletes match existing account/request deletion.
  { table: "referralOutcomeReports", column: "requestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "referralOutcomeReports", column: "acceptEventId", referencedTable: "referralTransitionEvents", referencedColumn: "id" },
  { table: "referralOutcomeReports", column: "reporterPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "referralOutcomeReports", column: "actorUserId", referencedTable: "users", referencedColumn: "id" },
  // AGENT-PAY-migration (0158, D-443/D-475).
  { table: "agentCheckoutProposals", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "agentCheckoutProposals", column: "grantId", referencedTable: "seekerAgentGrants", referencedColumn: "id" },
  { table: "agentCheckoutProposals", column: "approvalId", referencedTable: "assistantApprovals", referencedColumn: "id" },
  { table: "agentReferralSpends", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "agentReferralSpends", column: "grantId", referencedTable: "seekerAgentGrants", referencedColumn: "id" },
  { table: "agentReferralSpends", column: "approvalId", referencedTable: "assistantApprovals", referencedColumn: "id" },
  // ALERTS-migration (0147, D-455, D-475): the person owns saved searches; deleting an account removes its rows.
  { table: "seekerJobAlerts", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "seekerJobAlerts", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "alertChannelDestinations", column: "canonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "alertChannelDestinations", column: "userId", referencedTable: "users", referencedColumn: "id" },
  { table: "alertChannelDeliveries", column: "destinationId", referencedTable: "alertChannelDestinations", referencedColumn: "id" },
  // ATS-CONFIRM-backend-ui (0163, D-179/D-475).
  { table: "atsReferralProofs", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  // CLARIFY-backend (0162, D-475).
  { table: "preAcceptQuestions", column: "referralRequestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "preAcceptQuestions", column: "claimEventId", referencedTable: "referralTransitionEvents", referencedColumn: "id" },
  { table: "preAcceptQuestions", column: "referrerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "preAcceptQuestions", column: "seekerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "preAcceptQuestionOutbox", column: "questionId", referencedTable: "preAcceptQuestions", referencedColumn: "questionId" },
  { table: "preAcceptQuestionOutbox", column: "recipientCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  // WAIT-reconfirm-email (0175, D-060/D-061/D-631).
  { table: "askReconfirmEmailOutbox", column: "requestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "askReconfirmEmailOutbox", column: "recipientUserId", referencedTable: "users", referencedColumn: "id" },
  // ASK-held-email (0199, D-060, D-047).
  { table: "coverageHeldEmailOutbox", column: "requestId", referencedTable: "referralRequests", referencedColumn: "id" },
  { table: "coverageHeldEmailOutbox", column: "recipientUserId", referencedTable: "users", referencedColumn: "id" },
  // FLYWHEEL-supply-migration (0141, D-473): cascading parent deletes match existing account/request deletion.
  { table: "supplyRewardGrants", column: "inviterCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "supplyRewardGrants", column: "inviterUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "supplyRewardGrants", column: "joinerCanonicalPersonId", referencedTable: "canonicalPeople", referencedColumn: "id" },
  { table: "supplyRewardGrants", column: "joinerUserId", referencedTable: "users", referencedColumn: "id" },
  { table: "supplyRewardGrants", column: "invitationId", referencedTable: "companyCoverageInvitations", referencedColumn: "id" },
];

// The admin trigger chooses when SELECT-only schema validation runs.
export type ReconcileStatementResult = { statement: string; ok: boolean; error?: string; errorCode?: string };

// Drizzle surfaces driver failures as DrizzleQueryError("Failed query: …
// params: …") with the real MySQL error on `cause` (code/errno/sqlState).
// Recording only err.message discards the diagnosis (missing table vs denied
// DDL vs no database selected vs lock timeout), so unwrap the cause chain.
export function isDuplicateColumnError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (typeof current === "object") {
      const typed = current as { code?: unknown; errno?: unknown; sqlState?: unknown; cause?: unknown };
      if (typed.code === "ER_DUP_FIELDNAME" || typed.errno === 1060 || typed.sqlState === "42S21") return true;
      current = typed.cause;
    } else break;
  }
  return false;
}

export function isDuplicateEntryError(err: unknown): boolean {
  const seen = new Set<unknown>(); let current: unknown = err;
  while (current && !seen.has(current)) { seen.add(current); if (typeof current === "object") { const typed=current as {code?:unknown;errno?:unknown;sqlState?:unknown;cause?:unknown}; if (typed.code === "ER_DUP_ENTRY" || typed.errno === 1062 || typed.sqlState === "23000") return true; current=typed.cause; } else break; }
  return false;
}


export function reconcileErrorCode(err: unknown): string | undefined {
  const seen=new Set<unknown>(); let current:unknown=err;
  while(current&&!seen.has(current)){seen.add(current);if(typeof current==="object"){const typed=current as {code?:unknown;errno?:unknown;cause?:unknown};if(typeof typed.code==="string"&&typed.code.startsWith("ER_"))return typed.code;if(typeof typed.errno==="number")return `MYSQL_${typed.errno}`;current=typed.cause;}else break;}
  return undefined;
}

export function describeReconcileError(err: unknown): string {
  const top = err instanceof Error ? err.message : String(err);
  const causes: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = err instanceof Error ? (err as { cause?: unknown }).cause : undefined;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      const code = (current as { code?: unknown }).code;
      const errno = (current as { errno?: unknown }).errno;
      const sqlState = (current as { sqlState?: unknown }).sqlState;
      const qualifier = [typeof code === "string" && code ? code : null, typeof errno === "number" ? `errno ${errno}` : null, typeof sqlState === "string" && sqlState ? `sqlstate ${sqlState}` : null].filter(Boolean).join(" ");
      causes.push(qualifier ? `${qualifier}: ${current.message}` : current.message);
      current = (current as { cause?: unknown }).cause;
    } else {
      causes.push(String(current));
      break;
    }
  }
  return causes.length ? `${top} | cause: ${causes.join(" <- ")}` : top;
}

// Centralized safe diagnostic serializer for failed reconciliation attempts.
// Built on describeReconcileError; adds error classification, attempt number,
// and backoff delay. Defensively redacts connection strings, credentials,
// tokens, and driver-echoed SQL params so logs never carry secrets or user data.
export function redactReconcileLogText(text: string): string {
  let out = text;
  const envUrl = process.env.DATABASE_URL;
  if (envUrl) {
    out = out.split(envUrl).join("[redacted-database-url]");
    try {
      const parsed = new URL(envUrl);
      if (parsed.password) out = out.split(parsed.password).join("[redacted]");
      if (parsed.username) out = out.split(parsed.username).join("[redacted-user]");
      if (parsed.hostname) out = out.split(parsed.hostname).join("[redacted-host]");
    } catch { /* non-URL value: exact-match redaction above suffices */ }
  }
  out = out.replace(/[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s'"]+/g, "[redacted-connection-string]");
  out = out.replace(/\bparams\s*:\s*\[[^\]]*\]/gi, "params: [redacted]");
  out = out.replace(/(password|passwd|pwd|secret|token|api[_-]?key|auth(?:orization)?|credential|DATABASE_URL|connection[_-]?string)\s*[:=]\s*('[^']*'|"[^"]*"|[^\s'";,]+)/gi, "$1=[redacted]");
  out = out.replace(/(\bpass(?:word)?\b\s*[:=]\s*)([^\s'";,]+)/gi, "$1[redacted]");
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/=]+/g, "Bearer [redacted]");
  return out.length > 2000 ? `${out.slice(0, 2000)}…[truncated]` : out;
}

export type ReconcileFailureReason = "validation_error" | "db_unavailable" | "db_error" | "schema_mismatch";

export function formatSafeReconcileDiagnostic(error: unknown, opts: { attempt: number; nextDelayMs?: number | null; reason: ReconcileFailureReason; dbMs?: number | null; connections?: number | null }): string {
  const code = reconcileErrorCode(error) ?? (opts.reason === "db_unavailable" ? "DB_UNAVAILABLE" : "UNKNOWN");
  const message = error instanceof Error ? error.message : String(error ?? opts.reason);
  const described = error === null || error === undefined ? opts.reason : describeReconcileError(error);
  return redactReconcileLogText(
    `attempt=${opts.attempt} reason=${opts.reason} code=${code} nextDelayMs=${opts.nextDelayMs ?? "none"} dbMs=${opts.dbMs ?? "none"} connections=${opts.connections ?? "unknown"} message=${message} detail=${described}`,
  );
}

let reconciled = false;
// READY-product-probe (29 Dec 2026): the last validation run found a mismatch, or could not run at all. Readiness
// no longer waits for the first validation - see isServingReady - so this flag is what demotes a process that has
// already answered traffic and then learned its schema is wrong.
let validationFailed = false;
let lastError: string | null = null;
let lastResults: ReconcileStatementResult[] = [];
let inFlight: Promise<{ applied: string[]; skipped: string[] }> | null = null;
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
let recoveryAttempts = 0;
// DEPLOY-validating-window (28 Dec 2026): the forty second window a container roll hands traffic to was four failed
// attempts with no reason attached, so the only way to describe it was to infer it from the backoff schedule. These
// numbers are what separate a cold database from contention with the instance the rollout is still draining.
export type ReconcileAttempt = { attempt: number; reason: ReconcileFailureReason; dbMs: number | null; connections: number | null; atMs: number };
let lastAttempt: ReconcileAttempt | null = null;
export function getLastReconcileAttempt(): ReconcileAttempt | null { return lastAttempt; }
let recoveryBaseDelayMs = 1000;
let recoveryMaxDelayMs = 30000;

function computeBackoffDelayMs(failedAttempt: number): number {
  return Math.min(recoveryBaseDelayMs * 2 ** Math.min(Math.max(failedAttempt - 1, 0), 5), recoveryMaxDelayMs);
}

function logFailedReconcileAttempt(error: unknown, reason: ReconcileFailureReason, timing?: { dbMs?: number | null; connections?: number | null }): void {
  recoveryAttempts += 1;
  lastAttempt = { attempt: recoveryAttempts, reason, dbMs: timing?.dbMs ?? null, connections: timing?.connections ?? null, atMs: Date.now() };
  console.error("[schema-validation]", formatSafeReconcileDiagnostic(error, { attempt: recoveryAttempts, nextDelayMs: computeBackoffDelayMs(recoveryAttempts), reason, dbMs: lastAttempt.dbMs, connections: lastAttempt.connections }));
}

/**
 * How many connections the database server is holding right now, read from this process. During a roll the instance
 * being drained keeps its pool open until it exits, so a new instance that cannot connect while this number is high is
 * contending with the old one, which is a different fix from a cold or unhealthy database. Null when it cannot be read.
 */
async function observeConnections(db: unknown): Promise<number | null> {
  try {
    const handle = db as { execute?: (query: unknown) => Promise<unknown> } | null;
    if (!handle?.execute) return null;
    const result = await handle.execute(sql`SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST`);
    const rows = (result as Array<Array<{ n: number | string }>>)[0];
    const n = Number(rows?.[0]?.n);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

type SchemaDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type SessionRevocationCheck = { key: string; ok: boolean };

const metadataInteger = z.union([z.number().int(), z.string().regex(/^\d+$/)]);
const sessionTableRowsSchema = z.array(z.object({
  TABLE_TYPE: z.string(), ENGINE: z.string().nullable(), TABLE_COLLATION: z.string().nullable(),
}).strict());
const sessionColumnRowsSchema = z.array(z.object({
  COLUMN_NAME: z.string(), DATA_TYPE: z.string(), COLUMN_TYPE: z.string(), IS_NULLABLE: z.enum(["YES", "NO"]),
  COLUMN_DEFAULT: z.string().nullable(), EXTRA: z.string(), CHARACTER_SET_NAME: z.string().nullable(),
  COLLATION_NAME: z.string().nullable(), ORDINAL_POSITION: metadataInteger,
}).strict());
const sessionIndexRowsSchema = z.array(z.object({
  INDEX_NAME: z.string(), SEQ_IN_INDEX: metadataInteger, COLUMN_NAME: z.string().nullable(), NON_UNIQUE: metadataInteger,
  INDEX_TYPE: z.string(), SUB_PART: metadataInteger.nullable(), EXPRESSION: z.string().nullable(),
  COLLATION: z.string().nullable(), IS_VISIBLE: z.string(),
}).strict());
const sessionConstraintRowsSchema = z.array(z.object({ CONSTRAINT_NAME: z.string(), CONSTRAINT_TYPE: z.string() }).strict());
const sessionCheckRowsSchema = z.array(z.object({
  CONSTRAINT_NAME: z.string(), ENFORCED: z.enum(["YES", "NO"]), CHECK_CLAUSE: z.string(),
}).strict());
const sessionForeignKeyRowsSchema = z.array(z.object({
  CURRENT_SCHEMA: z.string(), CONSTRAINT_NAME: z.string(), COLUMN_NAME: z.string(), REFERENCED_TABLE_SCHEMA: z.string(),
  REFERENCED_TABLE_NAME: z.string(), REFERENCED_COLUMN_NAME: z.string(), UPDATE_RULE: z.string(), DELETE_RULE: z.string(),
}).strict());

export async function validateSessionRevocationsSchema(db: SchemaDb): Promise<SessionRevocationCheck[]> {
  const tableResult = await db.execute(sql`SELECT TABLE_TYPE, ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations'`);
  const tableRows = sessionTableRowsSchema.parse(tableResult[0]);
  const table = tableRows.length === 1 ? tableRows[0] : undefined;
  const tableOk = table?.TABLE_TYPE === "BASE TABLE" && table.ENGINE === "InnoDB" && typeof table.TABLE_COLLATION === "string";
  const tableCollation = table?.TABLE_COLLATION ?? null;
  const tableCharacterSet = tableCollation?.split("_")[0] ?? null;

  const columnResult = await db.execute(sql`SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, CHARACTER_SET_NAME, COLLATION_NAME, ORDINAL_POSITION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations' ORDER BY ORDINAL_POSITION`);
  const columnRows = sessionColumnRowsSchema.parse(columnResult[0]);
  const expectedColumns = [
    { name: "sessionChainId", dataType: "char", columnType: "char(36)", characterSet: "ascii", collation: "ascii_bin" },
    { name: "userId", dataType: "int", columnType: "int", characterSet: null, collation: null },
    { name: "revokedAt", dataType: "datetime", columnType: "datetime(3)", characterSet: null, collation: null },
    { name: "reason", dataType: "enum", columnType: "enum('logout')", characterSet: tableCharacterSet, collation: tableCollation },
  ] as const;
  const columnsOk = columnRows.length === expectedColumns.length && columnRows.every((row, index) => {
    const expected = expectedColumns[index];
    return expected !== undefined
      && row.COLUMN_NAME.toLowerCase() === expected.name.toLowerCase()
      && row.DATA_TYPE.toLowerCase() === expected.dataType
      && row.COLUMN_TYPE.toLowerCase() === expected.columnType
      && row.IS_NULLABLE === "NO"
      && row.COLUMN_DEFAULT === null
      && row.EXTRA === ""
      && row.CHARACTER_SET_NAME === expected.characterSet
      && row.COLLATION_NAME === expected.collation
      && Number(row.ORDINAL_POSITION) === index + 1;
  });

  const indexResult = await db.execute(sql`SELECT INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE, INDEX_TYPE, SUB_PART, EXPRESSION, COLLATION, IS_VISIBLE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations' ORDER BY INDEX_NAME, SEQ_IN_INDEX`);
  const indexRows = sessionIndexRowsSchema.parse(indexResult[0]);
  const expectedIndexes = [
    { name: "PRIMARY", sequence: 1, column: "sessionChainId", nonUnique: 0 },
    { name: "session_revocations_user_idx", sequence: 1, column: "userId", nonUnique: 1 },
  ];
  const indexesOk = indexRows.length === expectedIndexes.length && indexRows.every((row, index) => {
    const expected = expectedIndexes[index];
    return expected !== undefined
      && row.INDEX_NAME === expected.name
      && Number(row.SEQ_IN_INDEX) === expected.sequence
      && row.COLUMN_NAME?.toLowerCase() === expected.column.toLowerCase()
      && Number(row.NON_UNIQUE) === expected.nonUnique
      && row.INDEX_TYPE === "BTREE"
      && row.SUB_PART === null
      && row.EXPRESSION === null
      && row.COLLATION === "A"
      && row.IS_VISIBLE === "YES";
  });

  const constraintResult = await db.execute(sql`SELECT CONSTRAINT_NAME, CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations' ORDER BY CONSTRAINT_NAME`);
  const constraintRows = sessionConstraintRowsSchema.parse(constraintResult[0]);
  const expectedConstraints = [
    ["PRIMARY", "PRIMARY KEY"],
    ["session_revocations_reason_ck", "CHECK"],
    ["session_revocations_user_ck", "CHECK"],
    ["session_revocations_user_fk", "FOREIGN KEY"],
    ["session_revocations_uuid_ck", "CHECK"],
  ];
  const constraintsOk = constraintRows.length === expectedConstraints.length && constraintRows.every((row, index) => {
    const expected = expectedConstraints[index];
    return expected !== undefined && row.CONSTRAINT_NAME === expected[0] && row.CONSTRAINT_TYPE === expected[1];
  });

  const checkResult = await db.execute(sql`SELECT t.CONSTRAINT_NAME, t.ENFORCED, c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'sessionRevocations' AND t.CONSTRAINT_TYPE = 'CHECK' ORDER BY t.CONSTRAINT_NAME`);
  const checkRows = sessionCheckRowsSchema.parse(checkResult[0]);
  const expectedChecks = [
    ["session_revocations_reason_ck", "(reason = 'logout')"],
    ["session_revocations_user_ck", "(userId > 0)"],
    ["session_revocations_uuid_ck", "REGEXP_LIKE(sessionChainId, '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', 'c')"],
  ];
  const checksOk = checkRows.length === expectedChecks.length && checkRows.every((row, index) => {
    const expected = expectedChecks[index];
    if (expected === undefined) return false;
    const expectedParse = feedbackSchemaCheckExpression(expected[1]);
    return row.CONSTRAINT_NAME === expected[0]
      && row.ENFORCED === "YES"
      && expectedParse !== null
      && feedbackSchemaCheckExpression(row.CHECK_CLAUSE) === expectedParse;
  });

  const foreignKeyResult = await db.execute(sql`SELECT DATABASE() AS CURRENT_SCHEMA, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'sessionRevocations' ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`);
  const foreignKeyRows = sessionForeignKeyRowsSchema.parse(foreignKeyResult[0]);
  const foreignKeyOk = foreignKeyRows.length === 1
    && foreignKeyRows[0]?.CONSTRAINT_NAME === "session_revocations_user_fk"
    && foreignKeyRows[0]?.COLUMN_NAME.toLowerCase() === "userid"
    && foreignKeyRows[0]?.REFERENCED_TABLE_SCHEMA.toLowerCase() === foreignKeyRows[0]?.CURRENT_SCHEMA.toLowerCase()
    && foreignKeyRows[0]?.REFERENCED_TABLE_NAME.toLowerCase() === "users"
    && foreignKeyRows[0]?.REFERENCED_COLUMN_NAME.toLowerCase() === "id"
    && foreignKeyRows[0]?.UPDATE_RULE === "RESTRICT"
    && foreignKeyRows[0]?.DELETE_RULE === "RESTRICT";

  return [
    { key: "sessionRevocations:table-engine", ok: tableOk },
    { key: "sessionRevocations:columns", ok: columnsOk },
    { key: "sessionRevocations:indexes", ok: indexesOk },
    { key: "sessionRevocations:constraints", ok: constraintsOk },
    { key: "sessionRevocations:checks", ok: checksOk },
    { key: "sessionRevocations:user-fk", ok: foreignKeyOk },
  ];
}

export async function reconcileSchema(): Promise<{ applied: string[]; skipped: string[] }> {
  // Schema changes belong to versioned migrations. Runtime validation is
  // deliberately read-only so startup and public health traffic can never run DDL.
  if (reconciled) return { applied: [], skipped: [] };
  if (inFlight) return inFlight;
  let db: Awaited<ReturnType<typeof getDb>>;
  const connectStartedMs = Date.now();
  try {
    db = await getDb();
  } catch (error) {
    // Preserve the throw contract (admin trigger answers 500) while emitting
    // the single per-attempt diagnostic through the centralized serializer.
    // The recovery loop's catch skips re-logging via the marker below.
    logFailedReconcileAttempt(error, "db_error", { dbMs: Date.now() - connectStartedMs, connections: null });
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { __reconcileLogged: true });
  }
  if (!db) {
    logFailedReconcileAttempt(null, "db_unavailable", { dbMs: Date.now() - connectStartedMs, connections: null });
    console.error("[schema-validation] DB-unavailable: no database handle (DATABASE_URL unset or connect failed)");
    return { applied: [], skipped: [] };
  }
  const run = (async () => {
    const attemptStartedMs = Date.now();
    const results: ReconcileStatementResult[] = [];
    lastError = null;
    try {
      const result = await db.execute(sql`SELECT TABLE_NAME, COLUMN_NAME, NULL AS INDEX_NAME, NULL AS NON_UNIQUE, NULL AS INDEX_TYPE, NULL AS SUB_PART, NULL AS IS_VISIBLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() UNION ALL SELECT TABLE_NAME, NULL AS COLUMN_NAME, INDEX_NAME, NON_UNIQUE, INDEX_TYPE, SUB_PART, IS_VISIBLE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()`);
      const rows = result[0] as unknown as Array<{ TABLE_NAME: string; COLUMN_NAME: string | null; INDEX_NAME?: string | null; NON_UNIQUE?: number | string | null; INDEX_TYPE?: string | null; SUB_PART?: number | string | null; IS_VISIBLE?: string | null }>;
      // Azure MySQL can return table identifiers folded to lowercase when
      // lower_case_table_names is enabled. Compare identifiers case-insensitively
      // while keeping the public validation keys in their canonical source form.
      const schemaKey = (...parts: Array<string | null | undefined>) => parts.map(part => part?.toLowerCase() ?? "").join(".");
      const columns = new Set(rows.filter(row => row.COLUMN_NAME).map(row => schemaKey(row.TABLE_NAME, row.COLUMN_NAME)));
      const tables = new Set(rows.map(row => row.TABLE_NAME.toLowerCase()));
      const indexes = new Map(rows.filter(row => row.INDEX_NAME).map(row => [schemaKey(row.TABLE_NAME, row.INDEX_NAME), {
        nonUnique: Number(row.NON_UNIQUE ?? 0),
        type: typeof row.INDEX_TYPE === "string" ? row.INDEX_TYPE.toUpperCase() : undefined,
        subPart: row.SUB_PART,
        visible: typeof row.IS_VISIBLE === "string" ? row.IS_VISIBLE.toUpperCase() : undefined,
      }]));
      const checks: Array<{ key: string; ok: boolean }> = [
        ...DESIRED_COLUMNS.map(item => ({ key: `column:${item.table}.${item.column}`, ok: columns.has(schemaKey(item.table, item.column)) })),
        ...DESIRED_TABLES.map(item => ({ key: `table:${item.table}`, ok: tables.has(item.table.toLowerCase()) })),
        ...DESIRED_INDEXES.map(item => {
          const actual = indexes.get(schemaKey(item.table, item.name));
          const expectedType = item.type ?? "BTREE";
          return {
            key: `index:${item.table}.${item.name}`,
            ok: actual !== undefined && actual.nonUnique === (item.nonUnique ? 1 : 0)
              && (actual.type === undefined || actual.type === expectedType)
              && (actual.subPart === undefined || actual.subPart === null)
              && (actual.visible === undefined || actual.visible === "YES"),
          };
        }),
      ];
      const fkResult = await db.execute(sql`SELECT TABLE_NAME,COLUMN_NAME,CONSTRAINT_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`);
      const foreignKeys = new Set((fkResult[0] as unknown as Array<{ TABLE_NAME:string; COLUMN_NAME:string; REFERENCED_TABLE_NAME:string; REFERENCED_COLUMN_NAME:string }>).map(row => `${schemaKey(row.TABLE_NAME, row.COLUMN_NAME)}->${schemaKey(row.REFERENCED_TABLE_NAME, row.REFERENCED_COLUMN_NAME)}`));
      checks.push(
        ...DESIRED_FOREIGN_KEYS.map(item => ({
          key: `fk:${item.table}.${item.column}`,
          ok: foreignKeys.has(`${schemaKey(item.table, item.column)}->${schemaKey(item.referencedTable, item.referencedColumn)}`),
        })),
      );
      checks.push(...await validateSessionRevocationsSchema(db));
      checks.push(...await validateBandedSchema(db, DESIRED_INDEXES));
      checks.push(...await validateGroupPlanSchema(db));
      // Validate the four push tables whenever any exists (a partial install fails) or push is on;
      // schemas without migration 0143 keep their existing readiness contract unchanged.
      if (WEB_PUSH_ENABLED || Object.values(PUSH_STORAGE_BLUEPRINT).some(table => tables.has(table.tableName.toLowerCase()))) {
        checks.push(...await validatePushSchema(db));
      }
      const feedbackOperationsPresent = FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA.some(table => tables.has(table.name.toLowerCase()));
      if (GIVE_FEEDBACK_ENABLED || feedbackOperationsPresent || FEEDBACK_SCHEMA.some(table => tables.has(table.name.toLowerCase()))) {
        // An operation receipt depends on the entire original group, even while off.
        checks.push(...await validateFeedbackSchema(db, GIVE_FEEDBACK_ENABLED || feedbackOperationsPresent));
      }
      if (GIVE_FEEDBACK_ENABLED || feedbackOperationsPresent) {
        checks.push(...await validateFeedbackUploadSettlementSchema(db));
      }
      if (REASONS_COACH_ENABLED || REASONS_COACH_SCHEMA.some(table => tables.has(table.name.toLowerCase()))) {
        checks.push(...await validateReasonsCoachSchema(db));
      }
      if (ERASURE_COMPLETION_ENABLED || tables.has("privacyerasurerecovery")) {
        checks.push(...await validatePrivacyErasureRecoverySchema(db));
      }
      for (const check of checks) results.push({ statement: check.key, ok: check.ok, ...(!check.ok ? { errorCode: "SCHEMA_MISMATCH" } : {}) });
      const failed = checks.filter(check => !check.ok);
      if (failed.length) { lastError = `Schema validation failed (${failed.length} checks)`; validationFailed = true; }
      else { reconciled = true; validationFailed = false; }
      lastResults = results;
      return { applied: [], skipped: checks.filter(check => check.ok).map(check => check.key) };
    } catch (error) {
      lastError = "Schema validation unavailable";
      validationFailed = true;
      lastResults = [];
      logFailedReconcileAttempt(error, "validation_error", { dbMs: Date.now() - attemptStartedMs, connections: await observeConnections(db) });
      return { applied: [], skipped: [] };
    }
  })();
  inFlight = run;
  try { return await run; } finally { if (inFlight === run) inFlight = null; }
}
export function isSchemaReconciled() { return reconciled; }
/**
 * READY-product-probe (29 Dec 2026): readiness is "this process can serve", not "a validation has finished".
 *
 * The validation is read-only and takes 11-13 s on a cold database, and gating readiness on it turned every
 * container roll into an 11-13 s window where /api/health/ready answered 503 and product routes answered 503 with
 * it. The window was the reconcile, not a fault. So a process is ready from the moment it can answer, and a
 * validation that finds a mismatch demotes it afterwards: ready is the default, and only a failed run takes it away.
 *
 * What still holds the line: /api/health/ready also times a real directory read and a real company page read and
 * goes non-ready when either misses its budget, so a process that cannot reach the database never reads as ready;
 * and a failed validation keeps the 503 gate on product routes until a later run passes.
 */
export function isServingReady() { return !validationFailed; }
// DEPLOY-validating-503 (28 Dec 2026, narrowed 29 Dec 2026 by READY-product-probe): a validation that failed is
// being retried, and until one passes the process answers product routes with a schema nobody has confirmed. That
// is not the same thing as "the first validation has not finished": waiting for that is what made every roll an
// 11-13 s outage, so this flag now starts false at boot and only turns on once a run has actually found a problem.
let bootRecoveryStarted = false;
export function isSchemaReconcileValidating() { return bootRecoveryStarted && validationFailed && !reconciled; }
export function getLastReconcileError() { return lastError; }
// Per-statement outcome of the most recent run (empty until one has happened;
// the array is reset at the start of every run).
export function getLastReconcileResults() { return lastResults; }

// Boot-time recovery loop: retry read-only validation with backoff until it
// passes. Boot never blocks on the DB; /api/health/ready stays 503 meanwhile
// (validating/failed) and flips to 200 once reconciled. SELECT-only — the
// retry chooses WHEN validation runs, never WHAT it runs.
export function startSchemaReconcileRecovery(options?: { baseDelayMs?: number; maxDelayMs?: number }) {
  bootRecoveryStarted = true;
  if (reconciled || recoveryTimer) return;
  recoveryBaseDelayMs = options?.baseDelayMs ?? 1000;
  recoveryMaxDelayMs = options?.maxDelayMs ?? 30000;
  const scheduleNext = () => {
    // Exception/null paths already counted this failure when they logged.
    // A silent mismatch (no exception) still backs off: count it here so the
    // delay grows instead of hot-looping.
    const before = recoveryAttempts;
    void reconcileSchema()
      .catch((error: unknown) => {
        if (!(error instanceof Error) || !(error as { __reconcileLogged?: unknown }).__reconcileLogged) {
          logFailedReconcileAttempt(error, "db_error");
        }
        return { applied: [], skipped: [] as string[] };
      })
      .then(() => {
        if (isSchemaReconciled()) {
          stopSchemaReconcileRecovery();
          return;
        }
        if (recoveryAttempts === before) recoveryAttempts += 1;
        const delayMs = computeBackoffDelayMs(recoveryAttempts);
        if (recoveryTimer) return;
        recoveryTimer = setTimeout(() => {
          recoveryTimer = null;
          scheduleNext();
        }, delayMs);
        if (typeof recoveryTimer.unref === "function") recoveryTimer.unref();
      });
  };
  scheduleNext();
}
export function stopSchemaReconcileRecovery() {
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
  recoveryAttempts = 0;
}
