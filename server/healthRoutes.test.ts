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
 it("latency is diagnostic: best of 3 round trips, cached, null when the DB fails, never touches readiness",async()=>{
  let calls=0;const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>false,lastError:()=>undefined,dbPing:async()=>{calls++;return 1}});
  const a=await request(app).get("/api/health/latency");expect(a.status).toBe(200);expect(typeof a.body.dbRoundTripMs).toBe("number");expect(a.body.samplesMs).toHaveLength(3);
  // A-11: the public diagnostic never names a database setting.
  expect(a.body).not.toHaveProperty("lowerCaseTableNames");expect(JSON.stringify(a.body)).not.toMatch(/lowerCaseTableNames/i);
  await request(app).get("/api/health/latency");expect(calls).toBe(3);
  const bad=express();registerHealthRoutes(bad,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>{throw new Error("mysql://secret")}});
  const b=await request(bad).get("/api/health/latency");expect(b.status).toBe(200);expect(b.body.dbRoundTripMs).toBeNull();expect(JSON.stringify(b.body)).not.toMatch(/mysql|secret/);
 });
 // POOL-headroom-facts (30 Dec 2026): the three numbers that say whether the pool or MySQL is the constraint, read
 // in the ping's existing statement so the probe still costs one round trip. The schema setting stays internal.
 it("publishes the three connection numbers the ping reports, and still never the schema setting",async()=>{
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,
   dbPing:async()=>({v:1,maxConnections:"151",threadsConnected:9,maxUsedConnections:44})});
  const res=await request(app).get("/api/health/latency");
  expect(res.status).toBe(200);
  expect(res.body.dbRoundTripMs).toBeGreaterThanOrEqual(0);
  expect(res.body.dbConnections).toEqual({maxConnections:151,threadsConnected:9,maxUsedConnections:44});
  expect(res.body).not.toHaveProperty("lowerCaseTableNames");
  expect(JSON.stringify(res.body)).not.toMatch(/lowerCaseTableNames|"v":/);
 });
 it("omits the connection numbers when the ping reports none, keeping the old shape",async()=>{
  const app=express();registerHealthRoutes(app,{commitSha:async()=>"abc",isReady:()=>true,lastError:()=>undefined,dbPing:async()=>1});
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
