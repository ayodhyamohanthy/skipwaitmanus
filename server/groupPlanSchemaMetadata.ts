import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import {
  groupPlanGroups, groupPlanOrders, groupPlanAllocations, groupPlanPaymentComponents,
  groupPlanProviderEvents, groupPlanGrantReceipts, groupPlanEmailOutbox, groupPlanDelegations, groupPlanSendApprovals,
} from "../drizzle/schema";

export const GROUP_PLAN_MODELS: readonly MySqlTable[] = [groupPlanGroups, groupPlanOrders, groupPlanAllocations,
  groupPlanPaymentComponents, groupPlanProviderEvents, groupPlanGrantReceipts, groupPlanEmailOutbox, groupPlanDelegations, groupPlanSendApprovals];
const dialect = new MySqlDialect();
export const groupPlanSql = (value: SQL) => {
  const query = dialect.sqlToQuery(value);
  if (query.params.length) throw new Error("Group schema metadata must contain no SQL parameters");
  return query.sql;
};
export const groupPlanSqlType = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, index) => index % 2
  ? part : part.toLowerCase().replace(/\b(?:int|bigint)\(\d+\)/g, value => value.slice(0, value.indexOf("("))).replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1")).join("").trim();

export function groupPlanColumnDefinition(column: MySqlColumn): string {
  const increment = "autoIncrement" in column && column.autoIncrement === true;
  let definition = `${column.getSQLType()} ${column.notNull ? "NOT NULL" : "NULL"}`;
  if (increment) definition += " AUTO_INCREMENT";
  if (column.default !== undefined) {
    const value = is(column.default, SQL) ? groupPlanSql(column.default) : String(column.default);
    definition += ` DEFAULT ${value}`;
  }
  return definition;
}

export const GROUP_PLAN_SCHEMA = GROUP_PLAN_MODELS.map(table => {
  const config = getTableConfig(table);
  const indexes = [
    ...config.columns.filter(column => column.primary).map(column => ({ name: "PRIMARY", columns: [column.name], unique: true })),
    ...config.primaryKeys.map(key => ({ name: "PRIMARY", columns: key.columns.map(column => column.name), unique: true })),
    ...config.indexes.map(index => ({ name: index.config.name, unique: Boolean(index.config.unique), columns: index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("Group schema does not support expression indexes");
      return column.name;
    }) })),
  ];
  const foreignKeys = config.foreignKeys.map(key => {
    const reference = key.reference();
    return { name: key.getName(), columns: reference.columns.map(column => column.name),
      referencedTable: getTableName(reference.foreignTable), referencedColumns: reference.foreignColumns.map(column => column.name),
      deleteRule: (key.onDelete ?? "restrict").toUpperCase(), updateRule: (key.onUpdate ?? "restrict").toUpperCase() };
  });
  // InnoDB adds an index named after an FK when no existing key covers its prefix.
  for (const key of foreignKeys) if (!indexes.some(index => key.columns.every((column, position) => index.columns[position] === column))) {
    indexes.push({ name: key.name, columns: key.columns, unique: false });
  }
  const columns = config.columns.map((column, position) => {
    const fullType = column.getSQLType();
    const characterSet = /CHARACTER SET (\w+)/i.exec(fullType)?.[1] ?? null;
    const collation = /COLLATE (\w+)/i.exec(fullType)?.[1] ?? null;
    const type = fullType.replace(/ CHARACTER SET \w+ COLLATE \w+/i, "");
    const increment = "autoIncrement" in column && column.autoIncrement === true;
    return { name: column.name, type, nullable: column.notNull ? "NO" : "YES", ordinal: position + 1,
      defaultValue: column.default === undefined ? null : is(column.default, SQL) ? groupPlanSql(column.default) : String(column.default),
      extra: increment ? "auto_increment" : "", characterSet, collation,
      precision: /^timestamp\((\d+)\)$/i.exec(type)?.[1] ?? null, definition: groupPlanColumnDefinition(column) };
  });
  const checks = config.checks.map(check => ({ name: check.name, expression: groupPlanSql(check.value) }));
  const declarations = [
    ...columns.map(column => `${column.name} ${column.definition}`),
    ...indexes.filter(index => !foreignKeys.some(key => key.name === index.name)).map(index => index.name === "PRIMARY"
      ? `PRIMARY KEY (${index.columns.join(", ")})` : `${index.unique ? "UNIQUE " : ""}KEY ${index.name} (${index.columns.join(", ")})`),
    ...foreignKeys.map(key => `CONSTRAINT ${key.name} FOREIGN KEY (${key.columns.join(", ")}) REFERENCES ${key.referencedTable} (${key.referencedColumns.join(", ")}) ON DELETE ${key.deleteRule}`),
    ...checks.map(check => `CONSTRAINT ${check.name} CHECK (${check.expression})`),
  ];
  return { name: config.name, columns, indexes, foreignKeys, checks,
    createSql: `CREATE TABLE IF NOT EXISTS ${config.name} (\n${declarations.join(",\n")}\n) ENGINE=InnoDB` };
});
export const GROUP_PLAN_TABLES = GROUP_PLAN_SCHEMA.map(table => ({ table: table.name, createSql: table.createSql }));
export const GROUP_PLAN_COLUMNS = GROUP_PLAN_SCHEMA.flatMap(table => table.columns.map(column => ({ table: table.name, column: column.name, definition: column.definition })));
export const GROUP_PLAN_INDEXES = GROUP_PLAN_SCHEMA.flatMap(table => table.indexes.map(index => ({ table: table.name, name: index.name,
  columns: index.columns.map(column => `\`${column}\``).join(","), ...(!index.unique ? { nonUnique: true } : {}) })));
export const GROUP_PLAN_FOREIGN_KEYS = GROUP_PLAN_SCHEMA.flatMap(table => table.foreignKeys.flatMap(key => key.columns.map((column, position) => {
  const referencedColumn = key.referencedColumns[position];
  if (!referencedColumn) throw new Error("Group foreign key arity mismatch");
  return { table: table.name, column, referencedTable: key.referencedTable, referencedColumn };
})));
