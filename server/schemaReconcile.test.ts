import { readFileSync } from "node:fs";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, MySqlColumn, MySqlDialect, MySqlTable } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as schema from "../drizzle/schema";
import { DESIRED_COLUMNS, DESIRED_FOREIGN_KEYS, DESIRED_INDEXES, DESIRED_TABLES } from "./schemaReconcile";
import { BANDED_CHECK_CONSTRAINTS, BANDED_PLAN_COLUMNS } from "./bandedSchemaValidation";
// Group's parsed definition reads and fail-closed integration have their own
// exhaustive suite; these fixtures isolate the pre-existing readiness contract.
vi.mock("./groupPlanSchema", () => ({ validateGroupPlanSchema: async () => [] }));
function definitionRows(text:string){
 if(text.includes("TABLE_CONSTRAINTS"))return BANDED_CHECK_CONSTRAINTS.map(x=>({TABLE_NAME:x.table,CONSTRAINT_NAME:x.name,ENFORCED:"YES"}));
 if(text.includes("SEQ_IN_INDEX"))return DESIRED_INDEXES.filter(x=>x.table.startsWith("banded")).flatMap(x=>x.columns.replaceAll("`","").split(",").map((column,index)=>({TABLE_NAME:x.table,INDEX_NAME:x.name,COLUMN_NAME:column,SEQ_IN_INDEX:index+1,NON_UNIQUE:x.nonUnique?1:0,SUB_PART:null})));
 if(text.includes("COLUMN_TYPE"))return BANDED_PLAN_COLUMNS.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:x.column,COLUMN_TYPE:`enum(${x.values.map(value=>`'${value}'`).join(",")})`,IS_NULLABLE:"NO",COLUMN_DEFAULT:x.defaultValue}));
 return null;
}
const sqlText=(q:unknown)=>((q as {queryChunks?:Array<{value?:string[]}>}).queryChunks??[]).flatMap(c=>c.value??[]).join("");
type SessionMetadata = {
 tables:Array<{TABLE_TYPE:string;ENGINE:string|null;TABLE_COLLATION:string|null}>;
 columns:Array<{COLUMN_NAME:string;DATA_TYPE:string;COLUMN_TYPE:string;IS_NULLABLE:string;COLUMN_DEFAULT:string|null;EXTRA:string;CHARACTER_SET_NAME:string|null;COLLATION_NAME:string|null;ORDINAL_POSITION:number|string}>;
 indexes:Array<{INDEX_NAME:string;SEQ_IN_INDEX:number|string;COLUMN_NAME:string|null;NON_UNIQUE:number|string;INDEX_TYPE:string;SUB_PART:number|string|null;EXPRESSION:string|null;COLLATION:string|null;IS_VISIBLE:string}>;
 constraints:Array<{CONSTRAINT_NAME:string;CONSTRAINT_TYPE:string}>;
 checks:Array<{CONSTRAINT_NAME:string;ENFORCED:string;CHECK_CLAUSE:string}>;
 foreignKeys:Array<{CURRENT_SCHEMA:string;CONSTRAINT_NAME:string;COLUMN_NAME:string;REFERENCED_TABLE_SCHEMA:string;REFERENCED_TABLE_NAME:string;REFERENCED_COLUMN_NAME:string;UPDATE_RULE:string;DELETE_RULE:string}>;
};
function validSessionMetadata():SessionMetadata{return {
 tables:[{TABLE_TYPE:"BASE TABLE",ENGINE:"InnoDB",TABLE_COLLATION:"utf8mb4_unicode_ci"}],
 columns:[
  {COLUMN_NAME:"sessionChainId",DATA_TYPE:"char",COLUMN_TYPE:"char(36)",IS_NULLABLE:"NO",COLUMN_DEFAULT:null,EXTRA:"",CHARACTER_SET_NAME:"ascii",COLLATION_NAME:"ascii_bin",ORDINAL_POSITION:1},
  {COLUMN_NAME:"userId",DATA_TYPE:"int",COLUMN_TYPE:"int",IS_NULLABLE:"NO",COLUMN_DEFAULT:null,EXTRA:"",CHARACTER_SET_NAME:null,COLLATION_NAME:null,ORDINAL_POSITION:2},
  {COLUMN_NAME:"revokedAt",DATA_TYPE:"datetime",COLUMN_TYPE:"datetime(3)",IS_NULLABLE:"NO",COLUMN_DEFAULT:null,EXTRA:"",CHARACTER_SET_NAME:null,COLLATION_NAME:null,ORDINAL_POSITION:3},
  {COLUMN_NAME:"reason",DATA_TYPE:"enum",COLUMN_TYPE:"enum('logout')",IS_NULLABLE:"NO",COLUMN_DEFAULT:null,EXTRA:"",CHARACTER_SET_NAME:"utf8mb4",COLLATION_NAME:"utf8mb4_unicode_ci",ORDINAL_POSITION:4},
 ],
 indexes:[
  {INDEX_NAME:"PRIMARY",SEQ_IN_INDEX:1,COLUMN_NAME:"sessionChainId",NON_UNIQUE:0,INDEX_TYPE:"BTREE",SUB_PART:null,EXPRESSION:null,COLLATION:"A",IS_VISIBLE:"YES"},
  {INDEX_NAME:"session_revocations_user_idx",SEQ_IN_INDEX:1,COLUMN_NAME:"userId",NON_UNIQUE:1,INDEX_TYPE:"BTREE",SUB_PART:null,EXPRESSION:null,COLLATION:"A",IS_VISIBLE:"YES"},
 ],
 constraints:[
  {CONSTRAINT_NAME:"PRIMARY",CONSTRAINT_TYPE:"PRIMARY KEY"},
  {CONSTRAINT_NAME:"session_revocations_reason_ck",CONSTRAINT_TYPE:"CHECK"},
  {CONSTRAINT_NAME:"session_revocations_user_ck",CONSTRAINT_TYPE:"CHECK"},
  {CONSTRAINT_NAME:"session_revocations_user_fk",CONSTRAINT_TYPE:"FOREIGN KEY"},
  {CONSTRAINT_NAME:"session_revocations_uuid_ck",CONSTRAINT_TYPE:"CHECK"},
 ],
 checks:[
  {CONSTRAINT_NAME:"session_revocations_reason_ck",ENFORCED:"YES",CHECK_CLAUSE:"(reason = 'logout')"},
  {CONSTRAINT_NAME:"session_revocations_user_ck",ENFORCED:"YES",CHECK_CLAUSE:"(userId > 0)"},
  {CONSTRAINT_NAME:"session_revocations_uuid_ck",ENFORCED:"YES",CHECK_CLAUSE:"REGEXP_LIKE(`sessionChainId`, _ascii'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', _ascii'c')"},
 ],
  foreignKeys:[{CURRENT_SCHEMA:"skipwait",CONSTRAINT_NAME:"session_revocations_user_fk",COLUMN_NAME:"userId",REFERENCED_TABLE_SCHEMA:"skipwait",REFERENCED_TABLE_NAME:"users",REFERENCED_COLUMN_NAME:"id",UPDATE_RULE:"RESTRICT",DELETE_RULE:"RESTRICT"}],
 }}
// Exact CHECK_CLAUSE serialization returned by MySQL 8.0.43 after migration 0135.
const escapedSessionClauses = [
 "(`reason` = _utf8mb4\\'logout\\')",
 "(`userId` > 0)",
 "regexp_like(`sessionChainId`,_ascii\\'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$\\',_utf8mb4\\'c\\')",
] as const;
function escapedSessionMetadata(): SessionMetadata {
 const metadata = validSessionMetadata();
 metadata.checks = metadata.checks.map((check, index) => ({ ...check, CHECK_CLAUSE: escapedSessionClauses[index] ?? check.CHECK_CLAUSE }));
 return metadata;
}
function sessionRows(text:string,session:SessionMetadata):object[]|null{
 if(!text.includes("sessionRevocations"))return null;
 if(text.includes("information_schema.TABLES"))return session.tables;
 if(text.includes("information_schema.COLUMNS"))return session.columns;
 if(text.includes("information_schema.STATISTICS"))return session.indexes;
 if(text.includes("information_schema.CHECK_CONSTRAINTS"))return session.checks;
 if(text.includes("information_schema.TABLE_CONSTRAINTS"))return session.constraints;
 if(text.includes("information_schema.KEY_COLUMN_USAGE"))return session.foreignKeys;
 return null;
}
async function load(rows:object[],foreignKeys:object[],session=validSessionMetadata()){
 const calls:string[]=[];
 vi.resetModules();
 vi.doMock("./db",()=>({getDb:async()=>({execute:async(q:unknown)=>{const text=sqlText(q);calls.push(text);return [sessionRows(text,session)??definitionRows(text)??(text.includes("KEY_COLUMN_USAGE")?foreignKeys:rows),[]]}})}));
 // Feedback has its own exhaustive readiness suites; these fixtures isolate the pre-existing contract.
 vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: false }));
 return {module:await import("./schemaReconcile"),calls};
}
function validRows(){return [
 ...DESIRED_COLUMNS.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:x.column,INDEX_NAME:null,NON_UNIQUE:null})),
 ...DESIRED_TABLES.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:"id",INDEX_NAME:null,NON_UNIQUE:null})),
 ...DESIRED_INDEXES.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:null,INDEX_NAME:x.name,NON_UNIQUE:x.nonUnique?1:0,INDEX_TYPE:x.type??"BTREE",SUB_PART:null,IS_VISIBLE:"YES"})),
]}
// Derived from the contract rather than restating production's history, so a new
// entry cannot pass this suite by accident: schemaDeployGuard proves repo SQL
// creates every requirement listed here. The constraint label is irrelevant to
// reconcile, which matches on (table, column) -> (referenced table, column).
const validFks=DESIRED_FOREIGN_KEYS.map(fk=>({TABLE_NAME:fk.table,COLUMN_NAME:fk.column,CONSTRAINT_NAME:`fk_${fk.table}_${fk.column}`,REFERENCED_TABLE_NAME:fk.referencedTable,REFERENCED_COLUMN_NAME:fk.referencedColumn}));
// Independent immutable DDL supplies the contract, not the new declarations.
const boardMigration = readFileSync(new URL("../drizzle/deploy/0137_board_discovery.sql", import.meta.url), "utf8");
const boardTables = Array.from(boardMigration.matchAll(/^CREATE TABLE IF NOT EXISTS (boardDiscovery\w+) \(\n([\s\S]*?)\n\) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;/gm), match => {
  const name = match[1], body = match[2];
  if (!name || !body) throw new Error("Invalid 0137 table definition");
  const clauses = body.split(/\n(?=  \S)/).map(line => line.trim().replace(/,$/, ""));
  const columns = clauses.filter(clause => !/^(PRIMARY |UNIQUE |KEY |CONSTRAINT )/.test(clause)).map(clause => {
    const column = /^(\w+) (.+?) (NOT NULL|NULL)(?: (AUTO_INCREMENT))?(?: DEFAULT ('[^']*'|\d+))?$/.exec(clause);
    if (!column?.[1] || !column[2]) throw new Error(`Invalid 0137 column: ${clause}`);
    return { name: column[1], type: column[2], nullable: column[3] === "NULL", increment: Boolean(column[4]),
      defaultValue: column[5]?.replace(/^'|'$/g, "") ?? null };
  });
  return { name, clauses, columns, createSql: match[0].slice(0, -1) };
});
const boardColumns = boardTables.flatMap(table => table.columns.map(column => ({ table: table.name, column: column.name })));
const boardKeys = boardTables.flatMap(table => table.clauses.filter(clause => /^(PRIMARY KEY|UNIQUE KEY|KEY )/.test(clause))
  .map(clause => [table.name, clause.startsWith("PRIMARY KEY") ? "PRIMARY" : /^(?:UNIQUE )?KEY (\w+)/.exec(clause)?.[1] ?? ""] as const));
const boardDialect = new MySqlDialect();
const normalizeBoardSql = (text: string) => text.split(/('(?:''|[^'])*')/g).map((part, position) => position % 2 ? part
  : part.toLowerCase().replaceAll("`", "").replace(/\s+/g, " ").replace(/\s*([(),])\s*/g, "$1")).join("").trim();
afterEach(()=>vi.restoreAllMocks());
function expectSelectOnly(calls:string[]){
 expect(calls.length).toBeGreaterThan(0);
 expect(calls.every(text=>text.trimStart().startsWith("SELECT"))).toBe(true);
 expect(calls.join(" ")).not.toMatch(/\b(?:ALTER|CREATE|DROP|UPDATE|DELETE|INSERT)\b/i);
}
describe("0137 board-discovery model and readiness checkpoint", () => {
  it("covers the four migrated tables", () => {
    expect(boardTables.map(table => table.name)).toEqual([
      "boardDiscoveryCandidates", "boardDiscoveryMonths", "boardDiscoveryCursors", "boardDiscoverySources",
    ]);
  });
  it.each(boardTables)("$name preserves the immutable columns, keys, FK and CHECKs", expected => {
    const table = Object.entries(schema).find(([name]) => name === expected.name)?.[1];
    if (!is(table, MySqlTable)) throw new Error(`Missing 0137 Drizzle model: ${expected.name}`);
    const config = getTableConfig(table);
    expect(normalizeBoardSql(DESIRED_TABLES.find(item => item.table === expected.name)?.createSql ?? ""))
      .toBe(normalizeBoardSql(expected.createSql));
    expect(DESIRED_COLUMNS.filter(item => item.table === expected.name).map(item => normalizeBoardSql(`${item.column} ${item.definition}`)))
      .toEqual(expected.clauses.filter(clause => !/^(PRIMARY |UNIQUE |KEY |CONSTRAINT )/.test(clause)).map(normalizeBoardSql));
    expect(config.columns.map(column => {
      expect(column.defaultFn).toBeUndefined();
      expect(column.onUpdateFn).toBeUndefined();
      expect(column.generated).toBeUndefined();
      const defaultValue = column.default === undefined ? null : is(column.default, SQL)
        ? boardDialect.sqlToQuery(column.default).sql : String(column.default);
      expect(column.hasDefault).toBe(defaultValue !== null || "autoIncrement" in column && column.autoIncrement === true);
      if (/^bigint unsigned$/i.test(column.getSQLType())) {
        expect(column.dataType).toBe("bigint");
        for (const integer of ["0", "9007199254740991", "9007199254740993", "18446744073709551615"]) {
          expect(column.mapFromDriverValue(integer)).toBe(BigInt(integer));
        }
      }
      expect(() => JSON.stringify(column.default)).not.toThrow();
      return { name: column.name, type: normalizeBoardSql(column.getSQLType()), nullable: !column.notNull,
        increment: "autoIncrement" in column && column.autoIncrement === true, defaultValue };
    })).toEqual(expected.columns.map(column => ({ ...column, type: normalizeBoardSql(column.type) })));
    const primary = [...config.columns.filter(column => column.primary).map(column => [column.name]),
      ...config.primaryKeys.map(key => key.columns.map(column => column.name))];
    expect(primary.map(columns => normalizeBoardSql(`PRIMARY KEY (${columns.join(",")})`)))
      .toEqual(expected.clauses.filter(clause => clause.startsWith("PRIMARY KEY")).map(normalizeBoardSql));
    expect(config.indexes.map(index => normalizeBoardSql(`${index.config.unique ? "UNIQUE " : ""}KEY ${index.config.name} (${index.config.columns.map(column => {
      if (!is(column, MySqlColumn)) throw new Error("0137 requires ordinary column indexes");
      return column.name;
    }).join(",")})`)).sort()).toEqual(expected.clauses.filter(clause => /^(UNIQUE )?KEY /.test(clause)).map(normalizeBoardSql).sort());
    expect(config.uniqueConstraints).toEqual([]);
    expect(config.foreignKeys.map(key => {
      const reference = key.reference();
      expect(key.onDelete).toBe("restrict");
      expect(key.onUpdate).toBe("restrict");
      return normalizeBoardSql(`CONSTRAINT ${key.getName()} FOREIGN KEY (${reference.columns.map(column => column.name).join(",")}) REFERENCES ${getTableName(reference.foreignTable)} (${reference.foreignColumns.map(column => column.name).join(",")}) ON DELETE RESTRICT ON UPDATE RESTRICT`);
    })).toEqual(expected.clauses.filter(clause => clause.includes(" FOREIGN KEY ")).map(normalizeBoardSql));
    expect(config.checks.map(check => normalizeBoardSql(`CONSTRAINT ${check.name} CHECK (${boardDialect.sqlToQuery(check.value).sql})`)).sort())
      .toEqual(expected.clauses.filter(clause => clause.includes(" CHECK (")).map(normalizeBoardSql).sort());
  });
  it.each(boardTables)("refuses missing $name using SELECT only", async table => {
    const { module, calls } = await load(validRows().filter(row => row.TABLE_NAME !== table.name), validFks);
    expect(await module.reconcileSchema()).toEqual({ applied: [], skipped: expect.any(Array) });
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `table:${table.name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expect(calls.filter(text => !text.includes("sessionRevocations"))).toHaveLength(5);
    expect(calls.filter(text => text.includes("sessionRevocations"))).toHaveLength(6);
    expectSelectOnly(calls);
  });
  it.each(boardColumns.map(item => [item.table, item.column] as const))("refuses missing %s.%s using SELECT only", async (table, column) => {
    const { module, calls } = await load(validRows().filter(row => row.TABLE_NAME !== table || row.COLUMN_NAME !== column), validFks);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `column:${table}.${column}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expect(calls.filter(text => !text.includes("sessionRevocations"))).toHaveLength(5);
    expect(calls.filter(text => text.includes("sessionRevocations"))).toHaveLength(6);
    expectSelectOnly(calls);
  });
  it.each(boardKeys)("refuses missing index %s.%s using SELECT only", async (table, name) => {
    const { module, calls } = await load(validRows().filter(row => row.TABLE_NAME !== table || row.INDEX_NAME !== name), validFks);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `index:${table}.${name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expect(calls.every(text => text.trimStart().startsWith("SELECT"))).toBe(true);
  });
  it.each(["source", "month"])("requires the composite cursor FK's %s member using SELECT only", async column => {
    const { module, calls } = await load(validRows(), validFks.filter(row => row.TABLE_NAME !== "boardDiscoveryCursors" || row.COLUMN_NAME !== column));
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `fk:boardDiscoveryCursors.${column}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expect(calls.every(text => text.trimStart().startsWith("SELECT"))).toBe(true);
  });
  it("serializes UTC milliseconds and arbitrary lease bytes without normalization", () => {
    const firstSeen = new Date("2026-12-07T03:04:05.123Z"), leaseOwner = Buffer.from("00ff80fe0102030405060708090a0b0c", "hex");
    const query = drizzle.mock().insert(schema.boardDiscoveryCandidates).values({ source: "common_crawl", provider: "ashby", token: "fixture",
      boardUrl: "https://jobs.ashbyhq.com/fixture", firstSeen, lastSeen: firstSeen, nextEligibleAt: firstSeen, leaseOwner, leaseUntil: firstSeen }).toSQL();
    expect(query.sql).not.toMatch(/current_timestamp|now\(/i);
    expect(query.params).toContain("2026-12-07 03:04:05.123");
    expect(query.params).toContainEqual(leaseOwner);
    expect(schema.boardDiscoveryCandidates.firstSeen.mapFromDriverValue("2026-12-07 03:04:05.123")).toEqual(firstSeen);
    expect(schema.boardDiscoveryCandidates.leaseOwner.mapFromDriverValue(leaseOwner)).toEqual(leaseOwner);
  });
});
describe("read-only schema validation",()=>{
 it("declares the migrated nullable VARCHAR(255) source validator",()=>{
  expect(DESIRED_COLUMNS.find(row=>row.table==="companyJobSources"&&row.column==="etag")).toEqual({table:"companyJobSources",column:"etag",definition:"VARCHAR(255) NULL"});
  expect(DESIRED_TABLES.find(row=>row.table==="companyJobSources")?.createSql).toContain("`etag` varchar(255) NULL");
 });
 it("declares the 0148 acceptance answer as nullable VARCHAR(32) and refuses readiness without it, running no DDL",async()=>{
  expect(DESIRED_COLUMNS.find(row=>row.table==="referralTransitionEvents"&&row.column==="vouchBasis")).toEqual({table:"referralTransitionEvents",column:"vouchBasis",definition:"VARCHAR(32) NULL"});
  const rows=validRows().filter(row=>row.TABLE_NAME!=="referralTransitionEvents"||row.COLUMN_NAME!=="vouchBasis");
  const{module,calls}=await load(rows,validFks);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual(expect.objectContaining({statement:"column:referralTransitionEvents.vouchBasis",ok:false,errorCode:"SCHEMA_MISMATCH"}));
  expect(calls.every(call=>/^\s*SELECT/i.test(call))).toBe(true);
 });
 it("refuses readiness when the migrated source validator is missing without running DDL",async()=>{
  const rows=validRows().filter(row=>row.TABLE_NAME!=="companyJobSources"||row.COLUMN_NAME!=="etag");
  const{module,calls}=await load(rows,validFks);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual({statement:"column:companyJobSources.etag",ok:false,errorCode:"SCHEMA_MISMATCH"});
  expect(calls.every(text=>text.trimStart().startsWith("SELECT"))).toBe(true);
 });
 it("accepts the exact migrated sessionRevocations metadata using SELECT only",async()=>{const{module,calls}=await load(validRows(),validFks);await module.reconcileSchema();expect(module.isSchemaReconciled()).toBe(true);expect(calls).toHaveLength(11);expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:table-engine",ok:true});expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:columns",ok:true});expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:indexes",ok:true});expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:constraints",ok:true});expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:checks",ok:true});expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:user-fk",ok:true});expectSelectOnly(calls)});
 it("accepts MySQL escaped CHECK metadata and reconciles every readiness requirement using SELECT only", async () => {
  const { module, calls } = await load(validRows(), validFks, escapedSessionMetadata());
  await module.reconcileSchema();
  expect(module.getLastReconcileResults().filter(result => result.statement.startsWith("sessionRevocations:")))
   .toEqual(["table-engine", "columns", "indexes", "constraints", "checks", "user-fk"].map(key => ({ statement: `sessionRevocations:${key}`, ok: true })));
  expect(module.isSchemaReconciled()).toBe(true);
  expect(module.getLastReconcileError()).toBeNull();
  expect(module.getLastReconcileResults().every(result => result.ok)).toBe(true);
  expect(calls).toHaveLength(11);
  expectSelectOnly(calls);
 });
 it.each([
  ["logout literal case", 0, escapedSessionClauses[0].replace("logout", "logOut")],
  ["logout literal whitespace", 0, escapedSessionClauses[0].replace("logout", "log out")],
  ["logout literal trailing space", 0, escapedSessionClauses[0].replace("logout", "logout ")],
  ["case-insensitive UUID flag", 2, escapedSessionClauses[2].replace("\\'c\\'", "\\'i\\'")],
  ["uppercase UUID flag", 2, escapedSessionClauses[2].replace("\\'c\\'", "\\'C\\'")],
  ["missing UUID end anchor", 2, escapedSessionClauses[2].replace("$", "")],
  ["unclosed escaped delimiter", 0, "(`reason` = _utf8mb4\\'logout)"],
  ["mismatched escaped delimiter", 0, "(`reason` = _utf8mb4\\'logout')"],
  ["binary literal introducer", 0, escapedSessionClauses[0].replace("_utf8mb4", "_binary")],
  ["unsupported escaped backslash", 0, escapedSessionClauses[0].replace("logout", "log\\\\out")],
  ["weakened user comparison", 1, "(`userId` >= 0)"],
 ] as const)("refuses MySQL escaped CHECK metadata with %s using SELECT only", async (_label, index, clause) => {
  const metadata = escapedSessionMetadata();
  metadata.checks = metadata.checks.map((check, position) => position === index ? { ...check, CHECK_CLAUSE: clause } : check);
  const { module, calls } = await load(validRows(), validFks, metadata);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults().filter(result => !result.ok))
   .toEqual([{ statement: "sessionRevocations:checks", ok: false, errorCode: "SCHEMA_MISMATCH" }]);
  expectSelectOnly(calls);
 });
 it("keeps readiness false when sessionRevocations is absent without writing",async()=>{
  const session=validSessionMetadata();
  session.tables=[];session.columns=[];session.indexes=[];session.constraints=[];session.checks=[];session.foreignKeys=[];
  const rows=validRows().filter(row=>row.TABLE_NAME!=="sessionRevocations");
  const fks=validFks.filter(row=>row.TABLE_NAME!=="sessionRevocations");
  const{module,calls}=await load(rows,fks,session);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual({statement:"sessionRevocations:table-engine",ok:false,errorCode:"SCHEMA_MISMATCH"});
  expectSelectOnly(calls);
 });
 it.each([
  ["wrong userId width",(metadata:SessionMetadata)=>{const user=metadata.columns[1];if(user)user.COLUMN_TYPE="smallint";},"columns"],
  ["unsigned userId",(metadata:SessionMetadata)=>{const user=metadata.columns[1];if(user)user.COLUMN_TYPE="int unsigned";},"columns"],
  ["userId default",(metadata:SessionMetadata)=>{const user=metadata.columns[1];if(user)user.COLUMN_DEFAULT="0";},"columns"],
  ["UUID collation",(metadata:SessionMetadata)=>{const uuid=metadata.columns[0];if(uuid)uuid.COLLATION_NAME="ascii_general_ci";},"columns"],
  ["hidden user index",(metadata:SessionMetadata)=>{const userIndex=metadata.indexes[1];if(userIndex)userIndex.IS_VISIBLE="NO";},"indexes"],
  ["unenforced check",(metadata:SessionMetadata)=>{const check=metadata.checks[1];if(check)check.ENFORCED="NO";},"checks"],
  ["weakened case-sensitive UUID regexp",(metadata:SessionMetadata)=>{const uuidCheck=metadata.checks[2];if(uuidCheck)uuidCheck.CHECK_CLAUSE=uuidCheck.CHECK_CLAUSE.replace("_ascii'c'","_ascii'i'");},"checks"],
  ["wrong logout reason",(metadata:SessionMetadata)=>{const reasonCheck=metadata.checks[0];if(reasonCheck)reasonCheck.CHECK_CLAUSE="(reason = 'logOut')";},"checks"],
  ["cascading user deletion",(metadata:SessionMetadata)=>{const fk=metadata.foreignKeys[0];if(fk)fk.DELETE_RULE="CASCADE";},"user-fk"],
  ["cross-schema user reference",(metadata:SessionMetadata)=>{const fk=metadata.foreignKeys[0];if(fk)fk.REFERENCED_TABLE_SCHEMA="other_schema";},"user-fk"],
 ] as const)("refuses %s metadata using SELECT only",async(_label,mutate,failedCheck)=>{
  const session=validSessionMetadata();
  mutate(session);
  const{module,calls}=await load(validRows(),validFks,session);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual({statement:`sessionRevocations:${failedCheck}`,ok:false,errorCode:"SCHEMA_MISMATCH"});
  expectSelectOnly(calls);
 });
 it("does not require or query absent disabled coach storage",async()=>{
  const {module,calls}=await load(validRows(),validFks);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(true);
  expect(module.getLastReconcileResults().some(result=>result.statement.includes("reasonsCoach"))).toBe(false);
  expect(calls.some(text=>text.includes("CREATE_OPTIONS"))).toBe(false);
 });
 it("fails closed on installed coach metadata uncertainty without a startup seed",async()=>{
  const {module,calls}=await load([...validRows(),{TABLE_NAME:"reasonsCoachControl",COLUMN_NAME:"id",INDEX_NAME:null,NON_UNIQUE:null}],validFks);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileError()).toBe("Schema validation unavailable");
  expect(calls.some(text=>text.includes("CREATE_OPTIONS"))).toBe(true);
  expect(calls.every(text=>text.trimStart().startsWith("SELECT"))).toBe(true);
 });
 it.each([
  "domain", "companyId", "schemaVersion", "refreshGeneration", "generation", "payload",
  "digest", "checkedAt", "expiresAt", "generatedAt", "contentLastmod", "updatedAt",
 ])("rejects missing companySeoSnapshots.%s using SELECT only",async column=>{
  const rows=validRows().filter(row=>row.TABLE_NAME!=="companySeoSnapshots"||row.COLUMN_NAME!==column);
  const{module,calls}=await load(rows,validFks);
  await module.reconcileSchema();
  expect(module.isSchemaReconciled()).toBe(false);
  expect(module.getLastReconcileResults()).toContainEqual({statement:`column:companySeoSnapshots.${column}`,ok:false,errorCode:"SCHEMA_MISMATCH"});
  expect(calls).toHaveLength(11);
  expectSelectOnly(calls);
 });
 it("accepts Azure MySQL lowercase table identifiers",async()=>{const rows=validRows().map((row:any)=>({...row,TABLE_NAME:row.TABLE_NAME.toLowerCase()}));const fks=validFks.map(row=>({...row,TABLE_NAME:row.TABLE_NAME.toLowerCase(),REFERENCED_TABLE_NAME:row.REFERENCED_TABLE_NAME.toLowerCase()}));const{module,calls}=await load(rows,fks);await module.reconcileSchema();expect(module.isSchemaReconciled()).toBe(true);expect(module.getLastReconcileResults().every(result=>result.ok)).toBe(true);expect(calls.every(x=>x.trimStart().startsWith("SELECT"))).toBe(true)});
 it.each(["referralRoleTitle", "isPrivateReferral"])("requires migrated jobs.%s before readiness without writing DDL",async(column)=>{const rows=validRows().filter(row=>!(row.TABLE_NAME==="jobs"&&row.COLUMN_NAME===column));const{module,calls}=await load(rows,validFks);await module.reconcileSchema();expect(module.isSchemaReconciled()).toBe(false);expect(module.getLastReconcileResults()).toContainEqual({statement:`column:jobs.${column}`,ok:false,errorCode:"SCHEMA_MISMATCH"});expect(calls.every(text=>text.trimStart().startsWith("SELECT"))).toBe(true)});
 it("reports a missing or nonunique index without DDL",async()=>{const rows=validRows().filter((x:any)=>x.INDEX_NAME!=="referral_attachments_upload_session_unique");const{module,calls}=await load(rows,validFks);await module.reconcileSchema();expect(module.isSchemaReconciled()).toBe(false);expect(module.getLastReconcileResults()).toContainEqual({statement:"index:referralAttachments.referral_attachments_upload_session_unique",ok:false,errorCode:"SCHEMA_MISMATCH"});expectSelectOnly(calls)});
 it("requires every declared foreign key without mutating them",async()=>{const missing=DESIRED_FOREIGN_KEYS[DESIRED_FOREIGN_KEYS.length-1];const{module,calls}=await load(validRows(),validFks.slice(0,-1));await module.reconcileSchema();expect(module.isSchemaReconciled()).toBe(false);expect(module.getLastReconcileResults()).toContainEqual({statement:`fk:${missing?.table}.${missing?.column}`,ok:false,errorCode:"SCHEMA_MISMATCH"});expect(calls).toHaveLength(11)});
});
describe("JOBS-search-scale-migration 0155 read-only mirror", () => {
  const columns = [
    ["employmentType", "ENUM('full_time','part_time','contract','temporary','internship','unknown') CHARACTER SET ascii COLLATE ascii_bin NULL"],
    ["salaryMin", "INT NULL"], ["salaryMax", "INT NULL"],
    ["salaryCurrency", "CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL"],
    ["salaryPeriod", "ENUM('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin NULL"],
    ["dedupeKey", "CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL"],
  ] as const;
  it("declares the six nullable columns, the FULLTEXT index type and the ordinary dedupe index", () => {
    for (const [column, definition] of columns) expect(DESIRED_COLUMNS).toContainEqual({ table: "catalogJobs", column, definition });
    const createSql = DESIRED_TABLES.find(item => item.table === "catalogJobs")?.createSql ?? "";
    for (const [column] of columns) expect(createSql).toContain(`\`${column}\``);
    expect(createSql).toContain("FULLTEXT INDEX `catalog_jobs_title_fulltext`(`title`)");
    expect(createSql).not.toMatch(/(?<!FULLTEXT )INDEX `catalog_jobs_title_fulltext`/);
    expect(createSql).toContain("INDEX `catalog_jobs_dedupe_idx`(`dedupeKey`)");
    expect(DESIRED_INDEXES).toContainEqual({ table: "catalogJobs", name: "catalog_jobs_title_fulltext", columns: "`title`", nonUnique: true, type: "FULLTEXT" });
    expect(DESIRED_INDEXES).toContainEqual({ table: "catalogJobs", name: "catalog_jobs_dedupe_idx", columns: "`dedupeKey`", nonUnique: true });
    expect(schema.CATALOG_JOB_TITLE_FULLTEXT_INDEX).toEqual({ table: "catalogJobs", name: "catalog_jobs_title_fulltext", type: "FULLTEXT", columns: ["title"], nonUnique: true, visible: true });
  });
  it("mirrors the migrated Drizzle columns without a BTREE surrogate for the FULLTEXT index", () => {
    const config = getTableConfig(schema.catalogJobs);
    const column = (name: string) => config.columns.find(item => item.name === name);
    for (const [name, definition] of columns) {
      const actual = column(name);
      expect(actual, `Drizzle catalogJobs.${name}`).toBeDefined();
      expect(actual?.getSQLType().toLowerCase()).toBe(definition.replace(/ (?:NULL|NOT NULL)$/, "").toLowerCase());
      expect(actual?.notNull).toBe(false);
      expect(actual?.hasDefault).toBe(false);
    }
    expect(config.columns.find(item => item.name === "salaryMin")?.getSQLType()).toBe("int");
    expect(config.columns.find(item => item.name === "salaryMax")?.getSQLType()).toBe("int");
    const names = config.indexes.map(index => index.config.name);
    expect(names).toContain("catalog_jobs_dedupe_idx");
    expect(names).not.toContain("catalog_jobs_title_fulltext");
  });
  it.each(columns.map(([name]) => name))("refuses a missing catalogJobs.%s using SELECT only", async name => {
    const { module, calls } = await load(validRows().filter(row => !(row.TABLE_NAME === "catalogJobs" && row.COLUMN_NAME === name)), validFks);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `column:catalogJobs.${name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expectSelectOnly(calls);
  });
  it.each(["catalog_jobs_title_fulltext", "catalog_jobs_dedupe_idx"])("refuses a missing %s index using SELECT only", async name => {
    const { module, calls } = await load(validRows().filter(row => !(row.TABLE_NAME === "catalogJobs" && row.INDEX_NAME === name)), validFks);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `index:catalogJobs.${name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expectSelectOnly(calls);
  });
  it.each([
    ["a BTREE index under the FULLTEXT name", { INDEX_TYPE: "BTREE" }],
    ["a prefixed FULLTEXT index", { SUB_PART: 10 }],
    ["a hidden FULLTEXT index", { IS_VISIBLE: "NO" }],
    ["a unique dedupe index", { NON_UNIQUE: 0 }, "catalog_jobs_dedupe_idx"],
  ] as const)("refuses %s using SELECT only", async (_label, change, name = "catalog_jobs_title_fulltext") => {
    const rows = validRows().map(row => row.TABLE_NAME === "catalogJobs" && row.INDEX_NAME === name ? { ...row, ...change } : row);
    const { module, calls } = await load(rows, validFks);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.getLastReconcileResults()).toContainEqual({ statement: `index:catalogJobs.${name}`, ok: false, errorCode: "SCHEMA_MISMATCH" });
    expectSelectOnly(calls);
  });
});
describe("schema recovery diagnostics",()=>{
 it("logs described cause, classification, and attempt/backoff context without leaking secrets",async()=>{
  const canaryUrl="mysql://canary-user-7x:canary-secret-pw-999@canary-host-7x:3306/canarydb";
  const canaryPw="canary-secret-pw-999";
  const canaryToken="canary-token-abc-123";
  const canaryUserData="canary-user-data@example.com";
  const prevDbUrl=process.env.DATABASE_URL;
  process.env.DATABASE_URL=canaryUrl;
  vi.resetModules();
  const cause=Object.assign(new Error("access denied for canary probe"),{code:"ER_ACCESS_DENIED_ERROR",errno:1045});
  const boom=new Error(`connect failed via ${canaryUrl} password=${canaryPw} token=${canaryToken} params: ["${canaryUserData}"]`);
  (boom as {cause?:unknown}).cause=cause;
  vi.doMock("./db",()=>({getDb:async()=>({execute:async()=>{throw boom}})}));
  const module=await import("./schemaReconcile");
  const lines:string[]=[];
  const spy=vi.spyOn(console,"error").mockImplementation((...args:unknown[])=>{lines.push(args.map(String).join(" "))});
  try{
   await module.reconcileSchema();
   expect(module.isSchemaReconciled()).toBe(false);
   const out=lines.join("\n");
   expect(out).toMatch(/attempt=\d+/);
   expect(out).toMatch(/nextDelayMs=\d+/);
   expect(out).toMatch(/ER_ACCESS_DENIED_ERROR|1045/);
   expect(out).toMatch(/access denied for canary probe/);
   expect(out).not.toContain(canaryUrl);
   expect(out).not.toContain(canaryPw);
   expect(out).not.toContain(canaryToken);
   expect(out).not.toContain(canaryUserData);
   expect(out).not.toContain("canary-host-7x");
  }finally{spy.mockRestore();if(prevDbUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=prevDbUrl;module.stopSchemaReconcileRecovery();}
 });
 it("logs getDb() null as DB-unavailable without leaking DATABASE_URL",async()=>{
  const canaryUrl="mysql://nullcase-user:nullcase-pw-456@nullcase-host:3306/nulldb";
  const prevDbUrl=process.env.DATABASE_URL;
  process.env.DATABASE_URL=canaryUrl;
  vi.resetModules();
  vi.doMock("./db",()=>({getDb:async()=>null}));
  const module=await import("./schemaReconcile");
  const lines:string[]=[];
  const spy=vi.spyOn(console,"error").mockImplementation((...args:unknown[])=>{lines.push(args.map(String).join(" "))});
  try{
   const result=await module.reconcileSchema();
   expect(result).toEqual({applied:[],skipped:[]});
   expect(module.isSchemaReconciled()).toBe(false);
   const out=lines.join("\n");
   expect(out).toMatch(/DB-unavailable/i);
   expect(out).toMatch(/attempt=\d+/);
   expect(out).toMatch(/nextDelayMs=\d+/);
   expect(out).not.toContain(canaryUrl);
   expect(out).not.toContain("nullcase-pw-456");
  }finally{spy.mockRestore();if(prevDbUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=prevDbUrl;module.stopSchemaReconcileRecovery();}
 });
});
describe("schema recovery loop",()=>{
 it("retries transient validation failure until ready with SELECT-only traffic",async()=>{
  const calls:string[]=[];
  vi.resetModules();
  let attempts=0;
  const session=validSessionMetadata();
  vi.doMock("./db",()=>{
   return {
    getDb: async ()=>{
     attempts+=1;
     if(attempts===1)throw new Error("transient db offline");
     return {
        execute: async (q:unknown)=>{
        const text=sqlText(q);
        calls.push(text);
        return [sessionRows(text,session)??definitionRows(text)??(text.includes("KEY_COLUMN_USAGE")?validFks:validRows()),[]];
      },
     };
    },
   };
  });
  const module=await import("./schemaReconcile");
  try{
   module.startSchemaReconcileRecovery({baseDelayMs:10,maxDelayMs:20});
   const deadline=Date.now()+2000;
   while(!module.isSchemaReconciled()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
   expect(module.isSchemaReconciled()).toBe(true);
   expect(attempts).toBeGreaterThanOrEqual(2);
   expect(calls.length).toBeGreaterThan(0);
   expect(calls.every(x=>x.trimStart().startsWith("SELECT"))).toBe(true);
  }finally{module.stopSchemaReconcileRecovery();}
 });
});

// READY-product-probe (29 Dec 2026): the 11-13 s readiness window was the validation itself, so readiness no longer
// waits for the first run. These pin both directions: ready before anything has validated, demoted only when a run
// finds a mismatch, and the gate reading that failure rather than the boot.
describe("readiness does not wait for the first validation", () => {
  it("is ready before any validation has run, and gates nothing", async () => {
    vi.resetModules();
    const module = await import("./schemaReconcile");
    expect(module.isServingReady()).toBe(true);
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.isSchemaReconcileValidating()).toBe(false);
  });

  it("stays ready when the validation passes", async () => {
    const { module } = await load(validRows(), validFks);
    expect(module.isServingReady()).toBe(true);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(true);
    expect(module.isServingReady()).toBe(true);
  });

  it("demotes a ready process when a validation finds a mismatch", async () => {
    const rows = validRows().filter(row => !(row.TABLE_NAME === "jobs" && row.COLUMN_NAME === "isPrivateReferral"));
    const { module } = await load(rows, validFks);
    expect(module.isServingReady()).toBe(true);
    await module.reconcileSchema();
    expect(module.isSchemaReconciled()).toBe(false);
    expect(module.isServingReady()).toBe(false);
    expect(module.getLastReconcileError()).toMatch(/Schema validation failed/);
  });

  it("opens the route gate on a failed validation, not on a boot that has not finished validating", async () => {
    const rows = validRows().filter(row => !(row.TABLE_NAME === "jobs" && row.COLUMN_NAME === "isPrivateReferral"));
    const { module } = await load(rows, validFks);
    module.startSchemaReconcileRecovery({ baseDelayMs: 60_000, maxDelayMs: 60_000 });
    const startedAt = Date.now();
    while (!module.isSchemaReconcileValidating() && Date.now() - startedAt < 5_000) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(module.isSchemaReconcileValidating()).toBe(true);
    module.stopSchemaReconcileRecovery();
  });
});
