import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect, type MySqlColumn, type MySqlTable } from "drizzle-orm/mysql-core";

// Simulated SQL predicates and rollback; this does not model real lock scheduling.
type Cell = string | number | boolean | bigint | object | null | undefined;
export type ContinuityFixtureRow = Record<string, Cell>;
const dialect = new MySqlDialect();
const scalar = (value: Cell) => value instanceof Date ? value.getTime() : value;
function isCell(value: unknown): value is Cell {
  return value === null || value === undefined || typeof value === "string" || typeof value === "number"
    || typeof value === "boolean" || typeof value === "bigint" || typeof value === "object";
}
function matches(condition: SQL | undefined, row: ContinuityFixtureRow) {
  if (!condition) return true;
  const query = dialect.sqlToQuery(condition);
  let parameter = 0;
  const clauses = Array.from(query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s+(=|>|<|is null|in)\s*(\((?:\?\s*,?\s*)+\)|\?)?/gi));
  if (clauses.length === 0) throw new Error("Unsupported continuity fixture condition");
  let valid = true;
  for (const clause of clauses) {
    const left = scalar(row[clause[1]]), operator = clause[2].toLowerCase();
    if (operator === "is null") { valid = valid && left === null; continue; }
    if (operator === "in") {
      const size = Array.from((clause[3] ?? "").matchAll(/\?/g)).length;
       valid = valid && query.params.slice(parameter, parameter + size).includes(left);
       parameter += size;
       continue;
     }
    const raw = query.params[parameter++];
    if (!isCell(raw)) throw new Error("Unsupported continuity fixture parameter");
    const stored = row[clause[1]];
    const right = stored instanceof Date && typeof raw === "string"
      ? new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`).getTime()
      : typeof stored === "bigint" && typeof raw === "string" && /^\d+$/.test(raw) ? BigInt(raw) : scalar(raw);
    if (operator === "=") valid = valid && left === right;
    else if (typeof left === "number" && typeof right === "number") valid = valid && (operator === ">" ? left > right : left < right);
    else valid = false;
  }
  if (parameter !== query.params.length) throw new Error("Unconsumed continuity fixture parameters");
  return valid;
}

export function createContinuityFixture() {
  let tables = new Map<string, ContinuityFixtureRow[]>();
  const unreadable = new Set<string>(), unwritable = new Set<string>();
  const rows = (table: MySqlTable) => {
    const name = getTableName(table);
    let result = tables.get(name);
    if (!result) { result = []; tables.set(name, result); }
    return result;
  };
  const select = (projection?: Record<string, MySqlColumn>) => {
    let source: MySqlTable | undefined, condition: SQL | undefined, maximum = Infinity;
    let order: SQL[] = [];
    const run = () => {
      if (!source || unreadable.has(getTableName(source))) throw new Error("Continuity fixture read unavailable");
      let result = rows(source).filter(row => matches(condition, row));
      for (const expression of order) {
        const sql = dialect.sqlToQuery(expression).sql;
        const column = /`[^`]+`\.`([^`]+)`\s+(asc|desc)/i.exec(sql);
        if (!column) throw new Error("Unsupported continuity fixture order");
        result = [...result].sort((a, b) => {
          const left = scalar(a[column[1]]), right = scalar(b[column[1]]);
          if (typeof left !== "number" || typeof right !== "number") throw new Error("Unsupported continuity fixture sort value");
          return column[2].toLowerCase() === "desc" ? right - left : left - right;
        });
      }
      return structuredClone(result.slice(0, maximum).map(row => projection
        ? Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, row[column.name]])) : row));
    };
    const query = {
      from: (table: MySqlTable) => { source = table; return query; },
      where: (value?: SQL) => { condition = value; return query; },
      orderBy: (...values: SQL[]) => { order = values; return query; },
      limit: (value: number) => { maximum = value; return query; },
      for: async () => run(),
      then: <A, B = never>(resolve: (value: ContinuityFixtureRow[]) => A | PromiseLike<A>, reject?: (error: Error) => B | PromiseLike<B>) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  };
  const insert = (table: MySqlTable) => ({ values: (value: ContinuityFixtureRow) => {
    const write = async () => {
      if (unwritable.has(getTableName(table))) throw new Error("Continuity fixture write unavailable");
      if (getTableName(table) === "webPushRecipients" && rows(table).some(row => row.canonicalPersonId === value.canonicalPersonId)) {
        return [{ affectedRows: 1, insertId: 0 }];
      }
      if (rows(table).some(row => (value.intentId !== undefined && row.intentId === value.intentId)
        || (value.operationId !== undefined && row.sourceUserId === value.sourceUserId && row.operationId === value.operationId))) {
        throw Object.assign(new Error("Duplicate continuity fixture operation"), { code: "ER_DUP_ENTRY", errno: 1062 });
      }
      rows(table).push(structuredClone(value));
      return [{ affectedRows: 1, insertId: 0 }];
    };
    return { onDuplicateKeyUpdate: write, then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => write().then(resolve, reject) };
  } });
  const update = (table: MySqlTable) => ({ set: (patch: ContinuityFixtureRow) => ({ where: async (condition?: SQL) => {
    if (unwritable.has(getTableName(table))) throw new Error("Continuity fixture write unavailable");
    const found = rows(table).filter(row => matches(condition, row));
    for (const row of found) Object.assign(row, structuredClone(patch));
    return [{ affectedRows: found.length }];
  } }) });
  const api = { select, insert, update };
  return {
    db: { ...api, transaction: async <T>(work: (tx: typeof api) => Promise<T>) => {
      const snapshot = structuredClone(tables);
      try { return await work(api); } catch (error) { tables = snapshot; throw error; }
    } },
    seed: (table: MySqlTable, values: ContinuityFixtureRow[]) => { tables.set(getTableName(table), structuredClone(values)); },
    rows: (table: MySqlTable) => structuredClone(rows(table)),
    failReads: (table: MySqlTable) => { unreadable.add(getTableName(table)); },
    failWrites: (table: MySqlTable) => { unwritable.add(getTableName(table)); },
  };
}
