import { afterEach, describe, expect, it, vi } from "vitest";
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
 return {module:await import("./schemaReconcile"),calls};
}
function validRows(){return [
 ...DESIRED_COLUMNS.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:x.column,INDEX_NAME:null,NON_UNIQUE:null})),
 ...DESIRED_TABLES.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:"id",INDEX_NAME:null,NON_UNIQUE:null})),
 ...DESIRED_INDEXES.map(x=>({TABLE_NAME:x.table,COLUMN_NAME:null,INDEX_NAME:x.name,NON_UNIQUE:x.nonUnique?1:0})),
]}
// Derived from the contract rather than restating production's history, so a new
// entry cannot pass this suite by accident: schemaDeployGuard proves repo SQL
// creates every requirement listed here. The constraint label is irrelevant to
// reconcile, which matches on (table, column) -> (referenced table, column).
const validFks=DESIRED_FOREIGN_KEYS.map(fk=>({TABLE_NAME:fk.table,COLUMN_NAME:fk.column,CONSTRAINT_NAME:`fk_${fk.table}_${fk.column}`,REFERENCED_TABLE_NAME:fk.referencedTable,REFERENCED_COLUMN_NAME:fk.referencedColumn}));
afterEach(()=>vi.restoreAllMocks());
function expectSelectOnly(calls:string[]){
 expect(calls.length).toBeGreaterThan(0);
 expect(calls.every(text=>text.trimStart().startsWith("SELECT"))).toBe(true);
 expect(calls.join(" ")).not.toMatch(/\b(?:ALTER|CREATE|DROP|UPDATE|DELETE|INSERT)\b/i);
}
describe("read-only schema validation",()=>{
 it("declares the migrated nullable VARCHAR(255) source validator",()=>{
  expect(DESIRED_COLUMNS.find(row=>row.table==="companyJobSources"&&row.column==="etag")).toEqual({table:"companyJobSources",column:"etag",definition:"VARCHAR(255) NULL"});
  expect(DESIRED_TABLES.find(row=>row.table==="companyJobSources")?.createSql).toContain("`etag` varchar(255) NULL");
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
