const { launch } = require('/workspace/lh/node_modules/chrome-launcher');
async function ws(url,onEvent){const s=new WebSocket(url);let id=0;const p=new Map();s.onmessage=(ev)=>{const m=JSON.parse(ev.data);if(m.id&&p.has(m.id)){const q=p.get(m.id);p.delete(m.id);m.error?q.reject(new Error(JSON.stringify(m.error))):q.resolve(m.result);}else if(m.method&&onEvent)onEvent(m.method,m.params);};await new Promise((r,j)=>{s.onopen=r;s.onerror=j;});return{send:(method,params)=>new Promise((res,rej)=>{const i=++id;p.set(i,{resolve:res,reject:rej});s.send(JSON.stringify({id:i,method,params}));}),close:()=>s.close()};}
(async()=>{
  const url=process.argv[2];
  const chrome=await launch({chromeFlags:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
  try{
    const list=await(await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    const c=await ws(list.find(t=>t.type==='page').webSocketDebuggerUrl,(m,p)=>{
      if(m==='Network.requestWillBeSent'&&/\.js(\?|$)/.test(p.request.url)) reqs.push({t:Math.round(p.timestamp*1000)%100000,u:p.request.url.split('/').pop()});
    });
    var reqs=[];
    await c.send('Page.enable'); await c.send('Network.enable');
    await c.send('Network.setCacheDisabled',{cacheDisabled:true});
    await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1474.56*1024/8,uploadThroughput:675*1024/8,connectionType:'cellular4g'});
    await c.send('Emulation.setDeviceMetricsOverride',{width:412,height:823,deviceScaleFactor:1.75,mobile:true});
    await c.send('Emulation.setCPUThrottlingRate',{rate:4});
    await c.send('Page.navigate',{url:url+'?chunks='+Math.random().toString(36).slice(2,8)});
    await new Promise(r=>setTimeout(r,9000));
    const nav=reqs.find(r=>/\.js$/.test(r.u));
    console.log(JSON.stringify(reqs.map(r=>r.u)));
    console.log('TOTAL_JS',reqs.length);
    c.close();
  } finally { await chrome.kill(); }
})().catch(e=>{console.error('FATAL',e);process.exit(1);});
