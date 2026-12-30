#!/usr/bin/env node
// Rank goal-common's self time by function, N runs, for the "what is the 364ms made of" question.
const { launch } = require('/workspace/lh/node_modules/chrome-launcher');
async function ws(url){const s=new WebSocket(url);let id=0;const p=new Map();s.onmessage=(ev)=>{const m=JSON.parse(ev.data);if(m.id&&p.has(m.id)){const q=p.get(m.id);p.delete(m.id);m.error?q.reject(new Error(JSON.stringify(m.error))):q.resolve(m.result);}};await new Promise((r,j)=>{s.onopen=r;s.onerror=j;});return{send:(method,params)=>new Promise((res,rej)=>{const i=++id;p.set(i,{resolve:res,reject:rej});s.send(JSON.stringify({id:i,method,params}));}),close:()=>s.close()};}
async function one(url){
  const chrome=await launch({chromeFlags:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  try{
    const list=await(await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    const c=await ws(list.find(t=>t.type==='page').webSocketDebuggerUrl);
    await c.send('Page.enable'); await c.send('Network.enable'); await c.send('Network.setCacheDisabled',{cacheDisabled:true});
    await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1474.56*1024/8,uploadThroughput:675*1024/8,connectionType:'cellular4g'});
    await c.send('Emulation.setDeviceMetricsOverride',{width:412,height:823,deviceScaleFactor:1.75,mobile:true});
    await c.send('Emulation.setCPUThrottlingRate',{rate:4});
    await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval',{interval:200}); await c.send('Profiler.start');
    await c.send('Page.navigate',{url:url+(url.includes('?')?'&':'?')+'gc='+Math.random().toString(36).slice(2,8)});
    await new Promise(r=>setTimeout(r,9000));
    const {profile}=await c.send('Profiler.stop'); c.close();
    const byId=new Map(); for(const n of profile.nodes) byId.set(n.id,n);
    const counts=new Map(); for(const s of profile.samples) counts.set(s,(counts.get(s)||0)+1);
    const dur=profile.timeDeltas.reduce((a,b)=>a+b,0)/1000; const total=profile.samples.length;
    const out=new Map(); let gcTotal=0;
    for(const [id,cnt] of counts){const n=byId.get(id); if(!n) continue; const cf=n.callFrame||{}; const f=(cf.url||'').split('/').pop()||'(native)';
      const ms=cnt/total*dur; if(f.includes('goal-common')) gcTotal+=ms;
      const k=`${cf.functionName||'(anon)'} @ ${f}:${cf.lineNumber}:${cf.columnNumber}`; out.set(k,(out.get(k)||0)+ms);}
    return {dur:Math.round(dur),gcTotal:Math.round(gcTotal),rows:[...out.entries()].filter(([k])=>k.includes('goal-common')).map(([k,v])=>({k,ms:v})).sort((a,b)=>b.ms-a.ms).slice(0,14)};
  } finally { await chrome.kill(); }
}
(async()=>{const url=process.argv[2]; const n=Number(process.argv[3]||3); const runs=[];
  for(let i=0;i<n;i++){ const r=await one(url); runs.push(r); console.error('run',i+1,'gcTotal',r.gcTotal,'dur',r.dur); }
  const agg=new Map(); let gcSum=0;
  for(const r of runs){ gcSum+=r.gcTotal; for(const row of r.rows) agg.set(row.k,(agg.get(row.k)||0)+row.ms/n); }
  const gcMean=gcSum/runs.length;
  const top=[...agg.entries()].map(([k,ms])=>({k,ms:Math.round(ms),share:Math.round(ms/gcMean*100)+'%'})).sort((a,b)=>b.ms-a.ms).slice(0,12);
  console.log(JSON.stringify({gcMean:Math.round(gcMean),n:runs.length,top},null,1));
})().catch(e=>{console.error('FATAL',e);process.exit(1);});
