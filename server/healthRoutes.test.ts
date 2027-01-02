import express from"express";import request from"supertest";import{describe,expect,it}from"vitest";import{registerHealthRoutes}from"./healthRoutes";
const appFor=(state:{ready:boolean;error?:string;attempt?:()=>{attempt:number;reason:string;dbMs:number|null;connections:number|null}})=>{const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc123",isReady:()=>state.ready,lastError:()=>state.error,lastAttempt:state.attempt});return app};
describe("health planes",()=>{
 it("liveness is process-only",async()=>{const r=await request(appFor({ready:false,error:"private"})).get("/api/health/live");expect(r.status).toBe(200);expect(r.body).toEqual({ok:true,state:"live",service:"skipwait-api",commitSha:"abc123"})});
 it("readiness is opaque and never triggers schema work",async()=>{const r=await request(appFor({ready:false,error:"CREATE INDEX secret_table"})).get("/api/health/ready");expect(r.status).toBe(503);expect(r.body).toEqual({ok:false,state:"failed",service:"skipwait-api",commitSha:"abc123"});expect(JSON.stringify(r.body)).not.toMatch(/CREATE|INDEX|secret_table|http|mysql/i)});
 it("high-rate probes stay read-only",async()=>{const app=appFor({ready:false});const rs=await Promise.all(Array.from({length:20},()=>request(app).get("/api/health/ready")));expect(rs.every(r=>r.status===503&&r.body.state==="validating")).toBe(true)});
 it("reports ready",async()=>{const r=await request(appFor({ready:true})).get("/api/health/ready");expect(r.status).toBe(200);expect(r.body.state).toBe("ready")});
 // READY-exercises-product (owner, 22 Dec 2026 23:48): the check said ready while the API took 3-5s and 255 of 316
 // pages served the 503 fallback, because it only reported schema reconciliation. A ready process now has to answer a
 // real directory read and a real company page read inside the budget.
 const probed=(probe:()=>Promise<{directoryMs:number;pageMs:number}>,budget=2500)=>{const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc123",isReady:()=>true,lastError:()=>undefined,productProbe:probe,readyBudgetMs:budget});return app};
 it("is not ready when a real product read misses the budget",async()=>{
  const r=await request(probed(async()=>({directoryMs:4200,pageMs:90}))).get("/api/health/ready");
  expect(r.status).toBe(503);
  expect(r.body).toEqual({ok:false,state:"degraded",service:"skipwait-api",commitSha:"abc123"});
  expect(JSON.stringify(r.body)).not.toMatch(/directoryMs|pageMs|http|mysql|SELECT/i);
 });
 it("is not ready when the product read fails or never answers",async()=>{
  const failed=await request(probed(async()=>{throw new Error("SELECT * FROM profiles WHERE secret")})).get("/api/health/ready");
  expect(failed.status).toBe(503);
  expect(failed.body.state).toBe("degraded");
  expect(JSON.stringify(failed.body)).not.toMatch(/profiles|SELECT|secret/i);
 });
 it("stays ready when both product reads answer inside the budget",async()=>{
  const r=await request(probed(async()=>({directoryMs:120,pageMs:80}))).get("/api/health/ready");
  expect(r.status).toBe(200);
  expect(r.body.state).toBe("ready");
 });
 // DEPLOY-restart-503 observability (owner, 20 Dec): the retry count rides on /api/health beside the commit sha,
 // so a deploy or a probe can see whether the retry has ever fired without reading Workers Logs.
 it("reports the container retry count on /api/health, and only there",async()=>{
  const health=await request(appFor({ready:true})).get("/api/health");
  expect(health.status).toBe(200);
  expect(health.body.commitSha).toBe("abc123");
  expect(typeof health.body.containerStartingRetries).toBe("number");
  expect(health.body.containerStartingRetries).toBeGreaterThanOrEqual(0);
  const ready=await request(appFor({ready:true})).get("/api/health/ready");
  expect(ready.body).not.toHaveProperty("containerStartingRetries");
 });
 // AI-UNCONFIGURED-LOUD (owner, 1 Jan 2027): a deployment with no AI provider answered every AI surface from its
 // fallback and no probe could tell. /api/health now carries one fixed word, and the body still names no variable.
 it("reports whether an AI provider is configured, in one fixed word",async()=>{
  const appForAi=(aiProvider:()=>"configured"|"unconfigured")=>{const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc123",isReady:()=>true,lastError:()=>undefined,aiProvider});return app};
  const off=await request(appForAi(()=>"unconfigured")).get("/api/health");
  expect(off.status).toBe(200);
  expect(off.body.aiProvider).toBe("unconfigured");
  expect(JSON.stringify(off.body)).not.toMatch(/AI_PROVIDER|AWS_|BEDROCK|FORGE|API_KEY/i);
  const on=await request(appForAi(()=>"configured")).get("/api/health");
  expect(on.body.aiProvider).toBe("configured");
  const ready=await request(appForAi(()=>"unconfigured")).get("/api/health/ready");
  expect(ready.body.aiProvider).toBe("unconfigured");
  // Absent when the host does not wire it, so no existing body changes shape.
  const plain=await request(appFor({ready:true})).get("/api/health");
  expect(plain.body).not.toHaveProperty("aiProvider");
 });
 it("latency is diagnostic: best of 3 round trips, cached, null when the DB fails, never touches readiness",async()=>{
  let calls=0;const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>false,lastError:()=>undefined,dbPing:async()=>{calls++;return 1}});
  const a=await request(app).get("/api/health/latency");expect(a.status).toBe(200);expect(typeof a.body.dbRoundTripMs).toBe("number");expect(a.body.samplesMs).toHaveLength(3);
  // A-11: the public diagnostic never names a database setting.
  expect(a.body).not.toHaveProperty("lowerCaseTableNames");expect(JSON.stringify(a.body)).not.toMatch(/lowerCaseTableNames/i);
  await request(app).get("/api/health/latency");expect(calls).toBe(3);
  const bad=express();registerHealthRoutes(bad,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{throw new Error("mysql://secret")}});
  const b=await request(bad).get("/api/health/latency");expect(b.status).toBe(200);expect(b.body.dbRoundTripMs).toBeNull();expect(JSON.stringify(b.body)).not.toMatch(/mysql|secret/);
 });
 // LATENCY-best-of-three (30 Dec 2026): one slow or failed attempt must not turn a working database into a null.
 it("keeps the reading when one of the three attempts fails",async()=>{
  let n=0;const app=express();
  registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{n++;if(n===1)throw new Error("mysql://secret");return 1}});
  const res=await request(app).get("/api/health/latency");
  expect(res.status).toBe(200);
  expect(typeof res.body.dbRoundTripMs).toBe("number");
  expect(res.body.samplesMs).toHaveLength(2);
  expect(JSON.stringify(res.body)).not.toMatch(/mysql|secret/);
 });
 it("still answers null, with no samples, when every attempt fails",async()=>{
  let n=0;const app=express();
  registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{n++;throw new Error("no db")}});
  const res=await request(app).get("/api/health/latency");
  expect(n).toBe(3);
  expect(res.body.dbRoundTripMs).toBeNull();
  expect(res.body.samplesMs).toEqual([]);
 });
 // LATENCY-name-the-failure (30 Dec 2026): a null reading names which failure it was, in a fixed word, so the next
 // person reading the route from outside does not need the container log to know what to look for.
 it("names the failure when the ping throws, and never the error's own text",async()=>{
  const noHandle=express();registerHealthRoutes(noHandle,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{throw new Error("no db")}});
  const a=await request(noHandle).get("/api/health/latency");
  expect(a.body.dbRoundTripFailure).toBe("no_db");
  const query=express();registerHealthRoutes(query,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{throw new Error("Access denied for user 'sw'@'10.0.0.1' to database 'prod'")}});
  const b=await request(query).get("/api/health/latency");
  expect(b.body.dbRoundTripFailure).toBe("query");
  expect(JSON.stringify(b.body)).not.toMatch(/Access denied|10\.0\.0\.1|prod/);
 });
 it("says nothing about failure when the reading succeeded",async()=>{
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>1});
  const res=await request(app).get("/api/health/latency");
  expect(typeof res.body.dbRoundTripMs).toBe("number");
  expect(res.body).not.toHaveProperty("dbRoundTripFailure");
 });
 // POOL-headroom-facts (30 Dec 2026): the ceiling, the live count and the peak, read in the ping's existing statement so
 // the probe still costs one round trip. D-100 put this route on notice for publishing server internals to an anonymous
 // caller, so the public body keeps its old shape and only an authenticated administrator sees the three numbers.
 const poolFacts={v:1,maxConnections:"151",threadsConnected:9,maxUsedConnections:44};
 it("keeps the three connection numbers off the public body, and still never the schema setting",async()=>{
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>poolFacts});
  const res=await request(app).get("/api/health/latency");
  expect(res.status).toBe(200);
  expect(res.body.dbRoundTripMs).toBeGreaterThanOrEqual(0);
  expect(res.body).not.toHaveProperty("dbConnections");
  expect(res.body).not.toHaveProperty("lowerCaseTableNames");
  expect(JSON.stringify(res.body)).not.toMatch(/lowerCaseTableNames|"v":|151|maxConnections/);
 });
 it("serves the three connection numbers to an administrator only, and never out of the shared cache",async()=>{
  let role:string|undefined="admin";
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>poolFacts,resolveIdentity:async()=>({account:{id:7,role}})});
  const admin=await request(app).get("/api/health/latency");
  expect(admin.status).toBe(200);
  expect(admin.body.dbConnections).toEqual({maxConnections:151,threadsConnected:9,maxUsedConnections:44});
  expect(JSON.stringify(admin.body)).not.toMatch(/lowerCaseTableNames|"v":/);
  // The 30 s cache holds numbers, not a rendered body: the next caller is served from it and still gets the public shape.
  role="user";
  const user=await request(app).get("/api/health/latency");
  expect(user.body).not.toHaveProperty("dbConnections");
  role=undefined;
  const anonymous=await request(app).get("/api/health/latency");
  expect(anonymous.body).not.toHaveProperty("dbConnections");
  expect(anonymous.body.samplesMs).toHaveLength(3);
 });
 it("withholds the numbers when the identity read fails or no identity reader is wired",async()=>{
  const failing=express();registerHealthRoutes(failing,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>poolFacts,resolveIdentity:async()=>{throw new Error("session store unreachable")}});
  const failed=await request(failing).get("/api/health/latency");
  expect(failed.status).toBe(200);
  expect(failed.body).not.toHaveProperty("dbConnections");
  const unwired=express();registerHealthRoutes(unwired,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>poolFacts});
  expect((await request(unwired).get("/api/health/latency")).body).not.toHaveProperty("dbConnections");
 });
 it("omits the connection numbers when the ping reports none, keeping the old shape",async()=>{
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>1,resolveIdentity:async()=>({account:{id:7,role:"admin"}})});
  const res=await request(app).get("/api/health/latency");
  expect(res.status).toBe(200);
  expect(res.body).not.toHaveProperty("dbConnections");
 });
});

// DEPLOY-validating-window (28 Dec 2026): the deploy's readiness poll prints whatever the not-ready body carries, and
// the reason plus the connect time is what separates a cold database from contention with a draining instance. A ready
// process and a failed one keep their existing shape, so this detail cannot drift into the state machine.
it("carries the failed validation attempt while validating, and nothing else", async () => {
  const attempt = { attempt: 4, reason: "db_unavailable", dbMs: 2100, connections: 41 };
  const app = appFor({ ready: false, attempt: () => attempt });
  const response = await request(app).get("/api/health/ready");
  expect(response.status).toBe(503);
  expect(response.body).toMatchObject({ state: "validating", attempt: 4, reason: "db_unavailable", dbMs: 2100, connections: 41 });
  const ready = await request(appFor({ ready: true, attempt: () => attempt })).get("/api/health/ready");
  expect(ready.body).not.toHaveProperty("attempt");
});

// AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): the failure rides on /api/health and nowhere else, and it carries only the
// transport, the status and a closed code.
describe("the AI failure a public probe can read",()=>{
 const withFailure=(failure:{transport:string;status:number|null;code:string}|null)=>{const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc123",isReady:()=>true,lastError:()=>undefined,aiFailure:()=>failure});return app};
 it("rides on /api/health with exactly three fields",async()=>{
  const r=await request(withFailure({transport:"ai-env",status:404,code:"model_or_path_not_found"})).get("/api/health");
  expect(r.status).toBe(200);
  expect(r.body.aiFailure).toEqual({transport:"ai-env",status:404,code:"model_or_path_not_found"});
  expect(Object.keys(r.body.aiFailure).sort()).toEqual(["code","status","transport"]);
 });
 it("is null when nothing has failed",async()=>{
  const r=await request(withFailure(null)).get("/api/health");
  expect(r.body.aiFailure).toBeNull();
 });
 it("never appears on the live or ready planes",async()=>{
  const app=withFailure({transport:"ai-env",status:401,code:"unauthorized"});
  expect((await request(app).get("/api/health/live")).body).not.toHaveProperty("aiFailure");
  expect((await request(app).get("/api/health/ready")).body).not.toHaveProperty("aiFailure");
 });
});
