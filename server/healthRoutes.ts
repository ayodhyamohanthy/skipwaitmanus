import type{Express,Request}from"express";
import { healthJobsResponseSchema, type HealthJobsResponse } from "../shared/scheduledJobs";
import { createMysqlJobRunStore, type JobRunStore } from "./jobRunStore";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";
import type { JobCapture, ScheduledJobDefinition } from "./scheduledJobRunner";
import { isJobOverdue, JOBS_PROCESS_START_MS } from "./scheduledJobsRoutes";
import { captureServerError } from "./sentry";
import { containerStartingRetries } from "../src/containerRecovery";
/**
 * POOL-headroom-facts (30 Dec 2026): the server's own connection numbers, read in the ping's existing statement so
 * the probe still costs one round trip. `maxConnections` is the ceiling, `maxUsedConnections` a high-water mark since
 * the server started, so a cached read cannot hide a burst that has already happened.
 */
export type DbProbeFacts={maxConnections?:number|string|null;threadsConnected?:number|string|null;maxUsedConnections?:number|string|null};
/** A connection number the database reported as a string, or null when it reported none. */
function numOrNull(value:unknown):number|null{const n=typeof value==="string"?Number(value):typeof value==="number"?value:NaN;return Number.isFinite(n)?n:null}

export type HealthDeps={commitSha:()=>Promise<string>;isReady:()=>boolean;lastError:()=>string|null|undefined;lastAttempt?:()=>{attempt:number;reason:string;dbMs:number|null;connections:number|null}|null;dbPing?:()=>Promise<number|DbProbeFacts|void>;resolveIdentity?:(req:Request)=>Promise<{account:{id:number;role?:string}}|null|undefined>;productProbe?:()=>Promise<{directoryMs:number;pageMs:number}>;readyBudgetMs?:number;now?:()=>number;processStartMs?:number;jobs?:readonly ScheduledJobDefinition[];jobStore?:Pick<JobRunStore,"latest"|"latestSucceededByName">;capture?:JobCapture;poolBusy?:()=>{count:number;sinceMs:number};aiProvider?:()=>"configured"|"unconfigured";aiFailure?:()=>{transport:string;status:number|null;code:string}|null};
export const JOBS_HEALTH_READ_TIMEOUT_MS = 3_000;
export function registerHealthRoutes(app:Express,deps:HealthDeps){
 // AI-UNCONFIGURED-LOUD (owner, 1 Jan 2027): a deployment with no AI provider answered every AI surface from a
 // deterministic fallback and nothing said so. The public body carries one fixed word and no variable names - the
 // same rule the latency route follows - so an outside probe can see the state without learning our configuration.
 const common=async()=>({service:"skipwait-api",commitSha:await deps.commitSha(),...(deps.poolBusy?{poolBusy:deps.poolBusy()}:{}),...(deps.aiProvider?{aiProvider:deps.aiProvider()}:{})});
 const now = deps.now ?? Date.now;
 const processStartMs = deps.processStartMs ?? JOBS_PROCESS_START_MS;
 const jobs = deps.jobs ?? SCHEDULED_JOBS;
 const jobStore = deps.jobStore ?? createMysqlJobRunStore();
 const capture = deps.capture ?? captureServerError;
 let jobsCache: { at: number; body: HealthJobsResponse } | null = null;
 let jobsInFlight: Promise<HealthJobsResponse> | null = null;
 const readJobs = async (): Promise<HealthJobsResponse> => {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
   const nowMs = now();
   // SENTRY-dec3: one statement for every job when the store offers it (the MySQL store does), so a probe never
   // holds one pool connection per job; a store without it keeps the per-job read.
   const lastSucceeded = async (): Promise<Map<string, Date>> => {
    if (jobStore.latestSucceededByName) return jobStore.latestSucceededByName(jobs.map(job => job.name));
    const found = new Map<string, Date>();
    await Promise.all(jobs.map(async job => {
     const row = await jobStore.latest(job.name, "succeeded");
     if (row) found.set(job.name, row.finishedAt ?? row.startedAt);
    }));
    return found;
   };
   const statuses = await Promise.race([
    lastSucceeded().then(found => jobs.map(job => ({ name: job.name, overdue: isJobOverdue(job, found.get(job.name) ?? null, nowMs, processStartMs) }))),
    new Promise<never>((_resolve, reject) => { deadline = setTimeout(() => reject(new Error("Scheduled job health read timed out")), JOBS_HEALTH_READ_TIMEOUT_MS); }),
   ]);
   return healthJobsResponseSchema.parse({ ok: statuses.every(job => !job.overdue), jobs: statuses });
  } catch (error) {
   capture(error, { path: "/api/health/jobs" });
   // SENTRY-dec3/BACKEND-1S: a read that failed says the state is unknown, not that every job is overdue.
   // Fabricating an outage from one slow read teaches everyone to ignore the signal, and it reported the
   // whole scheduler broken when a single probe missed its 3s deadline. `ok: false` with no job entries is
   // the honest answer; a job that is actually overdue is named by a read that succeeded.
   return { ok: false, jobs: [] };
  } finally {
   clearTimeout(deadline);
  }
 };
 app.get("/api/health/jobs", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  if (jobsCache && now() - jobsCache.at < 60_000) return res.status(200).json(jobsCache.body);
  jobsInFlight ??= readJobs().then(body => {
   jobsCache = { at: now(), body };
   return body;
  }).finally(() => { jobsInFlight = null; });
  res.status(200).json(await jobsInFlight);
 });
 app.get("/api/health/live",async(_req,res)=>res.set("Cache-Control","no-store").status(200).json({ok:true,state:"live",...await common()}));
 // READY-exercises-product (owner, 22 Dec 2026 23:48): "The health check is lying. /api/health/ready returns ok
 // while the API takes 3-5s and pages 503, because it only reports schema reconciliation." It now times a real
 // directory read and one real company page read, and goes non-ready when either misses the budget. The body stays
 // opaque - no path, no SQL, no error text - because a readiness endpoint is public.
 app.get("/api/health/ready",async(_req,res)=>{
  const ready=deps.isReady(),failed=!ready&&Boolean(deps.lastError());
  const budget=deps.readyBudgetMs??Number(process.env.READY_PRODUCT_BUDGET_MS??2500);
  let product:{directoryMs:number;pageMs:number}|null=null;
  if(ready&&deps.productProbe){
   try{
    product=await Promise.race([deps.productProbe(),new Promise<never>((_resolve,reject)=>{const t=setTimeout(()=>reject(new Error("product probe timed out")),budget);(t as unknown as {unref?:()=>void}).unref?.()})]);
   }catch{
    return res.set("Cache-Control","no-store").status(503).json({ok:false,state:"degraded",...await common()});
   }
   if(!product||product.directoryMs>budget||product.pageMs>budget){
    return res.set("Cache-Control","no-store").status(503).json({ok:false,state:"degraded",...await common()});
   }
  }
  // DEPLOY-validating-window (28 Dec 2026): a deploy's readiness poll can only print what this body carries, and a
  // "validating" that names its own reason and its connect time is what tells a cold database apart from contention
  // with the instance the rollout is still draining. Numbers and a reason code only, and only while not ready: a ready
  // process says nothing about attempts, and a failed one keeps the existing shape.
  const attempt=ready?null:deps.lastAttempt?.()??null;
  const detail=attempt&&!failed?{attempt:attempt.attempt,reason:attempt.reason,dbMs:attempt.dbMs,connections:attempt.connections}:{};
  res.set("Cache-Control","no-store").status(ready?200:503).json({ok:ready,state:ready?"ready":failed?"failed":"validating",...detail,...await common()});
 });
 // Diagnostic only: DB round trip from this container (ms, best of 3, cached 30 s so it cannot be used to hammer the DB). Never affects readiness.
 // POOL-headroom-facts (30 Dec 2026): the ping reads the ceiling, the live count and the peak in its existing statement,
 // so the probe still costs one round trip. D-100 (authz-admin-money) put this route on notice for publishing server
 // internals to an anonymous caller, so the public body stays exactly what it was: the three numbers are capacity facts
 // about our own infrastructure and only an authenticated administrator sees them, as dbConnections.
 let latencyCache:{at:number;samples:number[];facts:DbProbeFacts|null;failure?:"no_db"|"timeout"|"query"|null}|null=null;
 const isAdministrator=async(req:Request)=>{if(!deps.resolveIdentity)return false;try{const identity=await deps.resolveIdentity(req);return identity?.account?.role==="admin"}catch{return false}};
 app.get("/api/health/latency",async(req,res)=>{
  res.set("Cache-Control","no-store");
  if(!deps.dbPing)return res.status(200).json({ok:true,dbRoundTripMs:null});
  // A-11 (D-100.authz-admin-money): the ping's return value also carries the server's lower_case_table_names setting.
  // That setting stays internal on every path and is never copied into a body; a test asserts the body never names it.
  let snapshot:{at:number;samples:number[];facts:DbProbeFacts|null;failure?:"no_db"|"timeout"|"query"|null}|null=latencyCache&&Date.now()-latencyCache.at<30_000?latencyCache:null;
  if(!snapshot){
   const samples:number[]=[];
   let facts:DbProbeFacts|null=null;
   // LATENCY-name-the-failure (30 Dec 2026): the route swallows the ping's throw by design (D-100 keeps server internals
   // out of a public body), which left "null" as the only evidence anyone could read from outside and the reason itself
   // visible only in a container log. This records WHICH failure it was as a fixed word - never the error's own text,
   // which can carry a host, a user or a DSN - so a null is readable without the log.
   let failure:"no_db"|"timeout"|"query"|null=null;
   // LATENCY-best-of-three (30 Dec 2026): the catch used to wrap the loop, so one failed attempt discarded the other
   // two and the route answered dbRoundTripMs:null - "the database is unreachable" - when two of three round trips had
   // succeeded. A best-of-three that throws away all three when one fails is not best-of-three, and a diagnostic that
   // cries broken at the first hiccup is worse than no diagnostic. Each attempt now stands on its own.
   for(let i=0;i<3;i++){
    try{const t=Date.now();const read=await Promise.race([deps.dbPing(),new Promise<never>((_,rej)=>setTimeout(()=>rej(new Error("timeout")),3000))]);if(read&&typeof read==="object")facts=read as DbProbeFacts;samples.push(Date.now()-t)}
    catch(error){const message=error instanceof Error?error.message:"";failure=message==="timeout"?"timeout":message==="no db"?"no_db":"query"}
   }
   snapshot={at:Date.now(),samples,facts,failure};
   latencyCache=snapshot;
  }
  const body:Record<string,unknown>={ok:true,dbRoundTripMs:snapshot.samples.length?Math.min(...snapshot.samples):null,samplesMs:snapshot.samples};
  // Only when nothing succeeded, and only ever one of three fixed words: the caller learns which failure, never why.
  if(!snapshot.samples.length)body.dbRoundTripFailure=snapshot.failure??"unknown";
  // The cache holds numbers, never a rendered body, so a response that was enriched for an administrator can never be
  // handed to the next caller out of the 30 s window.
  if(snapshot.facts&&await isAdministrator(req)){
   body.dbConnections={maxConnections:numOrNull(snapshot.facts.maxConnections),threadsConnected:numOrNull(snapshot.facts.threadsConnected),maxUsedConnections:numOrNull(snapshot.facts.maxUsedConnections)};
   res.set("Cache-Control","private, no-store");
  }
  res.status(200).json(body);
 });
 // AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): no lane can read the Worker console, so the last completion failure rides on
 // this route. It is transport, status and a closed code only - no model id, no provider message, no key, no request
 // text - which is what lets it sit on a public body. Every other plane stays exactly as it was.
 app.get("/api/health",async(_req,res)=>{const ready=deps.isReady();res.set("Cache-Control","no-store").status(200).json({ok:true,...await common(),schemaReconciled:ready,schemaReconcileState:ready?"ready":deps.lastError()?"failed":"validating",containerStartingRetries:containerStartingRetries(),...(deps.aiFailure?{aiFailure:deps.aiFailure()}:{})})});
}
