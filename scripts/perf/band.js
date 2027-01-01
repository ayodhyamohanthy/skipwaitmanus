#!/usr/bin/env node
// Consent band timeline probe: what changes inside the card between mount and 6s.
const { launch } = require('/workspace/lh/node_modules/chrome-launcher');
const fs = require('fs');
const PROBE = `
window.__band = { samples: [], shifts: [], fontsReady: null, fontLoads: [] };
try { document.fonts.ready.then(function(){ window.__band.fontsReady = Math.round(performance.now()); }); } catch(e){}
try { document.fonts.addEventListener('loadingdone', function(ev){ (ev.fontfaces||[]).forEach(function(f){ window.__band.fontLoads.push({t: Math.round(performance.now()), fam: f.family, status: f.status}); }); }); } catch(e){}
try {
  new PerformanceObserver(function(list){ list.getEntries().forEach(function(e){ if(!e.hadRecentInput){ window.__band.shifts.push({t:Math.round(e.startTime), v:Math.round(e.value*10000)/10000, src:(e.sources||[]).map(function(s){var n=s.node,p=s.previousRect,c=s.currentRect;return (n?(n.tagName||'')+'.'+String(n.className||'').slice(0,20):'?')+' y'+Math.round(p.y)+'h'+Math.round(p.height)+'->y'+Math.round(c.y)+'h'+Math.round(c.height);})}); } }); }).observe({type:'layout-shift', buffered:true});
} catch(e){}
(function tick(){
  var card = document.querySelector('[data-cookie-consent="true"]');
  var s = { t: Math.round(performance.now()), place: card ? card.getAttribute('data-cookie-place') : null };
  if (card) {
    var r = card.getBoundingClientRect();
    s.y = Math.round(r.y); s.h = Math.round(r.height); s.w = Math.round(r.width);
    var p = card.querySelector('p');
    if (p) { var pr = p.getBoundingClientRect(); var cs = getComputedStyle(p);
      s.p = { y: Math.round(pr.y), h: Math.round(pr.height), w: Math.round(pr.width), lh: cs.lineHeight, fs: cs.fontSize, fam: cs.fontFamily.slice(0,60), lines: cs.lineHeight ? Math.round(pr.height / parseFloat(cs.lineHeight)) : null, text: (p.textContent||'').length };
    }
    var row = card.querySelector('div');
    if (row) { var rr = row.getBoundingClientRect(); s.row = { y: Math.round(rr.y), h: Math.round(rr.height), w: Math.round(rr.width) }; }
    var btns = Array.prototype.map.call(card.querySelectorAll('button'), function(b){ var br=b.getBoundingClientRect(); return Math.round(br.width)+'x'+Math.round(br.height)+'@'+Math.round(br.y); });
    s.btns = btns;
  }
  s.fontStatus = document.fonts.status;
  s.instrLoaded = (function(){ try { return document.fonts.check('16px "Instrument Sans"'); } catch(e){ return null; } })();
  window.__band.samples.push(s);
  if (performance.now() < 6500) setTimeout(tick, 50);
})();
`;
async function ws(url){const sock=new WebSocket(url);let id=0;const pending=new Map();sock.onmessage=(ev)=>{const m=JSON.parse(ev.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result);}};await new Promise((res,rej)=>{sock.onopen=res;sock.onerror=rej;});return{send:(method,params)=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});sock.send(JSON.stringify({id:i,method,params}));}),close:()=>sock.close()};}
(async()=>{
  const url=process.argv[2]||'https://skipwait.me/';
  const chrome=await launch({chromeFlags:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run']});
  try{
    const list=await(await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    const target=list.find(t=>t.type==='page');
    const c=await ws(target.webSocketDebuggerUrl);
    await c.send('Page.enable'); await c.send('Network.enable');
    await c.send('Network.setCacheDisabled',{cacheDisabled:true});
    await c.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1474.56*1024/8,uploadThroughput:675*1024/8,connectionType:'cellular4g'});
    await c.send('Emulation.setDeviceMetricsOverride',{width:412,height:823,deviceScaleFactor:1.75,mobile:true});
    await c.send('Emulation.setCPUThrottlingRate',{rate:4});
    await c.send('Page.addScriptToEvaluateOnNewDocument',{source:PROBE});
    await c.send('Page.navigate',{url:url+(url.includes('?')?'&':'?')+'band='+Math.random().toString(36).slice(2,9)});
    await new Promise(r=>setTimeout(r,8000));
    const out=await c.send('Runtime.evaluate',{expression:'JSON.stringify(window.__band)',returnByValue:true});
    const data=out.result.value;
    fs.writeFileSync('/workspace/perf/out/band-'+Date.now()+'.json',data);
    const j=JSON.parse(data);
    // print only the samples where the geometry changed, plus all shifts and font loads
    let prev=null;
    for(const s of j.samples){ const key=JSON.stringify([s.place,s.y,s.h,s.p&&s.p.h,s.p&&s.p.lines,s.row&&s.row.h,s.btns,s.instrLoaded]); if(key!==prev){ console.log(JSON.stringify(s)); prev=key; } }
    console.log('SHIFTS', JSON.stringify(j.shifts));
    console.log('FONTS_READY', j.fontsReady, 'LOADS', JSON.stringify(j.fontLoads));
    c.close();
  } finally { await chrome.kill(); }
})().catch(e=>{console.error('FATAL',e);process.exit(1);});
