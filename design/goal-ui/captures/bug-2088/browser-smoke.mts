import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { z } from 'zod';
import { renderCompanyPage, companyPageCompanySchema } from '../../../../shared/companyPageHtml';
import { companyDetailResponseSchema } from '../../../../shared/companies';
import { companyJobsResponseSchema } from '../../../../shared/jobCatalog';
import { companyDemandDetailResponseSchema } from '../../../../shared/companyDemand';
import { companyOpportunitiesResponseSchema } from '../../../../shared/companyOpportunities';

interface StorageWrite {
  kind: 'localStorage' | 'sessionStorage';
  key: string;
  value: string;
}
declare global {
  interface Window { readonly __storageWrites: StorageWrite[]; }
}
interface DetailGate {
  requested: number;
  completed: number;
  release: () => void;
  promise: Promise<void>;
}
interface HeldState {
  heading: string | null | undefined;
  htmlSnapshotPresent: boolean;
  reactSnapshotReplaced: boolean;
  viewport: number;
  scrollWidth: number;
  localStorage: [string, string][];
  sessionStorage: [string, string][];
  storageWrites: StorageWrite[];
  indexedDbNames: (string | undefined)[];
  headModulePreloads: (string | null)[];
}
interface RequestRecord { method: string | undefined; path: string; query: string; }
interface BlockedRequest { method: string; url: string; }
interface AuthObservation { status: number; batched: boolean; jsonNull: boolean; signedOut: boolean; }
interface NotFoundState {
  visible: boolean;
  oldHeadingCount: number;
  askActionCount: number;
  detailRequested: number;
  detailCompleted: number;
}
interface BrowserRun {
  width: number;
  status: number | undefined;
  detailHeldWhileScreenshot: boolean;
  heldRequestCount: number;
  heldState: HeldState;
  screenshot: string;
  notFound: NotFoundState;
  pageErrors: string[];
  consoleErrors: string[];
  blocked: BlockedRequest[];
  auth: AuthObservation[];
}
function createDetailGate(): DetailGate {
  const gate: DetailGate = {
    requested: 0, completed: 0, promise: Promise.resolve(),
    release: () => { throw new Error('Detail gate is not initialized'); },
  };
  gate.promise = new Promise<void>(resolve => { gate.release = resolve; });
  return gate;
}

// Run from the repository root against existing build files; never rebuild or write into them.
const [inputDirectory, outputDirectory] = process.argv.slice(2);
assert(inputDirectory && outputDirectory, 'Usage: pnpm exec tsx design/goal-ui/captures/bug-2088/browser-smoke.mts <public-directory> <output-directory>');
const root = path.resolve(inputDirectory);
const base = path.resolve(outputDirectory);
assert(base !== root && !base.startsWith(root + path.sep), 'Output directory must be outside the public build directory');
await mkdir(base, { recursive: true });
const detail = companyDetailResponseSchema.parse({company:{slug:'acme', name:'Acme', initials:'A', industry:'Software', location:'Global', functions:['Engineering'], blurb:'Synthetic public company for isolated browser verification.', domains:['acme.example'], referrerPresence:'none'}});
const company = companyPageCompanySchema.parse(detail.company);
const jobs = companyJobsResponseSchema.parse({jobs:[], nextCursor:null, facets:{locations:{},levels:{},functions:{}}, source:null, syncedAt:null, completeness:'unavailable'});
const demand = companyDemandDetailResponseSchema.parse({demand:{state:'none'}});
const opportunities = companyOpportunitiesResponseSchema.parse({opportunities:[]});
const shell = await readFile(path.join(root,'app-shell.html'),'utf8');
const html = renderCompanyPage(shell, company, [], detail);
assert(html, 'production shell must render through source renderCompanyPage');
await writeFile(path.join(base,'rendered-company.html'),html);
const landing = await readFile(path.join(root,'index.html'),'utf8');
const manifestSchema = z.record(z.string(), z.object({ file: z.string().min(1), imports: z.array(z.string().min(1)).optional() }));
const manifest = manifestSchema.parse(JSON.parse(await readFile(path.join(root,'.vite/manifest.json'),'utf8')));
function manifestChunk(key: string) {
  const chunk = manifest[key];
  assert(chunk, `Missing manifest entry ${key}`);
  return chunk;
}
const seen = new Set<string>();
function visit(key:string) { if(seen.has(key)) return; seen.add(key); for(const dep of manifestChunk(key).imports??[]) visit(dep); }
visit('src/pages/ExploreCompany.tsx');
const graph = new Set([...seen].map(key=>'/'+manifestChunk(key).file));
function modulePreloads(text: string): string[] {
  const files: string[] = [];
  for (const match of text.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*>/g)) {
    const file = match[0].match(/href="([^"]+)"/)?.[1];
    if (file) files.push(file);
  }
  return files;
}
const companyPreloads = modulePreloads(html);
const landingPreloads = modulePreloads(landing);
const specificCompany = '/'+manifestChunk('src/pages/ExploreCompany.tsx').file;
const graphChecks = {companyModule:specificCompany, graphModules:graph.size, companyHeadPreloads:companyPreloads.length, allPreloadsWithinCompanyGraph:companyPreloads.every(file=>graph.has(file)), companyModulePreloaded:companyPreloads.includes(specificCompany), landingPreloads, noCompanyPreloadOnLanding:!landingPreloads.includes(specificCompany), snapshotBytes:Buffer.byteLength(html), htmlSnapshotValidated:companyDetailResponseSchema.safeParse(JSON.parse(html.match(/id="skipwait-company-data">([^<]+)<\/script>/)?.[1]??'null')).success};

const requests: RequestRecord[] = [];
let active: DetailGate | null = null;
const signedOutAuthSchema = z.object({ result: z.object({ data: z.object({ json: z.null() }) }) });
const mime:Record<string,string>={'.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.woff2':'font/woff2','.woff':'font/woff','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url??'/','http://127.0.0.1');
  requests.push({method:req.method,path:url.pathname,query:url.search});
  const json=(value:object,status=200)=>res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(value));
  try {
    if(req.method!=='GET'){res.writeHead(405).end();return;}
    if(url.pathname==='/api/companies/acme'){
      const gate=active;assert(gate,'detail request requires active run');gate.requested++;await gate.promise;gate.completed++;json({error:'company_not_found'},404);return;
    }
    if(url.pathname==='/api/companies/acme/jobs'){json(jobs);return;}
    if(url.pathname==='/api/companies/acme/opportunities'){json(opportunities);return;}
    if(url.pathname==='/api/company-demand/acme'){json(demand);return;}
    if(url.pathname==='/api/company-demand'){json({companies:[]});return;}
    if(url.pathname==='/api/companies'){json({companies:[]});return;}
    if(url.pathname==='/api/ask-drafts'){json({draft:null});return;}
    if(url.pathname.startsWith('/api/trpc/')) {
      const methods=decodeURIComponent(url.pathname.slice('/api/trpc/'.length)).split(',');
      if(methods.some(method=>method!=='auth.me')){json({error:'unmocked_trpc'},404);return;}
      const answer=methods.map(()=>({result:{data:{json:null}}}));json(url.searchParams.get('batch')==='1'?answer:answer[0]);return;
    }
    if(url.pathname.startsWith('/api/')){json({error:'fixture_not_available'},404);return;}
    if(url.pathname==='/explore/acme'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','x-skipwait-snapshot':'company','cache-control':'no-store'}).end(html);return;}
    let file=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
    if(!path.extname(file)) file='app-shell.html';
    const target=path.resolve(root,file); if(!target.startsWith(root+'/')){res.writeHead(403).end();return;}
    const content=await readFile(target);res.writeHead(200,{'content-type':mime[path.extname(file)]??'application/octet-stream','cache-control':'no-store'}).end(content);
  }catch(error){if(!res.headersSent)res.writeHead(404);res.end('Not found');}
});
await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const address=server.address();assert(address&&typeof address==='object');
const origin=`http://127.0.0.1:${address.port}`;
interface BrowserResult {
  origin: string;
  graphChecks: typeof graphChecks;
  fixtureOnly: boolean;
  performanceBudgetClaim: boolean;
  runs: BrowserRun[];
  startedAt: string;
  pass?: boolean;
  failure?: string;
}
const result: BrowserResult = {origin,graphChecks,fixtureOnly:true,performanceBudgetClaim:false,runs:[],startedAt:new Date().toISOString()};
const browser=await chromium.launch({headless:true});
try {
  for(const width of [390,1280]) {
    const gate = createDetailGate();
    active = gate;
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
    const blocked: BlockedRequest[] = [];const pageErrors:string[]=[];const consoleErrors:string[]=[];const auth: AuthObservation[] = [];
    await context.route('**/*',async route=>{const req=route.request();if(req.method()!=='GET'||new URL(req.url()).origin!==origin){blocked.push({method:req.method(),url:req.url()});await route.abort();}else await route.continue();});
    await context.addInitScript(()=>{const writes: StorageWrite[] = [];Object.defineProperty(window,'__storageWrites',{value:writes});const original=Storage.prototype.setItem;Storage.prototype.setItem=function(this: Storage,key: string,value: string){writes.push({kind:this===localStorage?'localStorage':'sessionStorage',key,value});return original.call(this,key,value);};});
    const page=await context.newPage();page.on('pageerror',error=>pageErrors.push(String(error)));page.on('console',msg=>{if(msg.type()==='error') consoleErrors.push(msg.text());});
    page.on('response',async response=>{if(new URL(response.url()).pathname==='/api/trpc/auth.me'){const body=await response.json();const batched=Array.isArray(body);const jsonNull=signedOutAuthSchema.safeParse(batched?body[0]:body).success;auth.push({status:response.status(),batched,jsonNull,signedOut:jsonNull});}});
    const response=await page.goto(origin+'/explore/acme',{waitUntil:'domcontentloaded',timeout:90000});
    await page.getByRole('button',{name:'Ask for a referral',exact:true}).first().waitFor({state:'visible',timeout:90000});
    await page.getByRole('heading',{name:'Get referred at Acme.',exact:true}).waitFor({state:'visible'});
    await page.waitForFunction(()=>document.fonts.status==='loaded');
    assert(gate.requested>0,'real company detail GET must still be requested');assert.equal(gate.completed,0,'detail GET held until after screenshot');
    const heldState: HeldState = await page.evaluate(async()=>({heading:document.querySelector('h1')?.textContent,htmlSnapshotPresent:!!document.getElementById('skipwait-company-data'),reactSnapshotReplaced:!document.querySelector('main[data-skipwait-snapshot="company"]'),viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,localStorage:Object.entries(localStorage),sessionStorage:Object.entries(sessionStorage),storageWrites:window.__storageWrites,indexedDbNames:(await indexedDB.databases()).map(value=>value.name),headModulePreloads:[...document.head.querySelectorAll('link[rel="modulepreload"]')].map(element=>element.getAttribute('href'))}));
    const screenshot=path.join(base,`company-held-${width}.png`);await page.screenshot({path:screenshot,fullPage:true,timeout:60000});
    const heldRequestCount=gate.requested;
    gate.release();await page.locator('[data-skipwait-screen="explore-company-not-found"]').waitFor({state:'visible',timeout:45000});
    const notFound: NotFoundState = {visible:await page.getByText('This door doesn’t lead anywhere.',{exact:true}).isVisible(),oldHeadingCount:await page.getByRole('heading',{name:'Get referred at Acme.',exact:true}).count(),askActionCount:await page.getByRole('button',{name:'Ask for a referral',exact:true}).count(),detailRequested:gate.requested,detailCompleted:gate.completed};
    const item: BrowserRun = {width,status:response?.status(),detailHeldWhileScreenshot:true,heldRequestCount,heldState,screenshot,notFound,pageErrors,consoleErrors,blocked,auth};
    result.runs.push(item);await writeFile(path.join(base,'browser-results.json'),JSON.stringify({...result,requests},null,2));
    console.log(JSON.stringify(item));await context.close();
  }
  assert(graphChecks.htmlSnapshotValidated);assert(graphChecks.allPreloadsWithinCompanyGraph);assert(graphChecks.companyModulePreloaded);assert(graphChecks.noCompanyPreloadOnLanding);
  for(const item of result.runs) {assert.equal(item.pageErrors.length,0);assert(item.heldState.scrollWidth<=item.heldState.viewport,`Horizontal overflow at ${item.width}`);assert.equal(item.heldState.localStorage.length,0);assert.equal(item.heldState.sessionStorage.length,0);assert.equal(item.heldState.storageWrites.length,0);assert.equal(item.heldState.indexedDbNames.length,0);assert(item.notFound.visible);assert.equal(item.notFound.oldHeadingCount,0);assert.equal(item.notFound.askActionCount,0);}
  result.pass=true;
}catch(error){result.pass=false;result.failure=String(error);console.error(error);process.exitCode=1;}
finally{active?.release();await browser.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await writeFile(path.join(base,'browser-results.json'),JSON.stringify({...result,requests,finishedAt:new Date().toISOString()},null,2));console.log(JSON.stringify({pass:result.pass,graphChecks,origin,results:path.join(base,'browser-results.json')}));}
