#!/usr/bin/env node
// CPU profile of the job page under the same throttling as the harness, so the ~900ms of script
// evaluation can be attributed to functions and files instead of guessed at.
const { launch } = require('/workspace/lh/node_modules/chrome-launcher');

async function ws(url, onEvent) {
  const sock = new WebSocket(url);
  let id = 0; const pending = new Map();
  sock.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } else if (m.method && onEvent) onEvent(m.method, m.params); };
  await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });
  return { send: (method, params) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); sock.send(JSON.stringify({ id: i, method, params })); }), close: () => sock.close() };
}

(async () => {
  const url = process.argv[2];
  const waitMs = Number(process.argv[3] || 9000);
  const chrome = await launch({ chromeFlags: ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  try {
    const list = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
    const c = await ws(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await c.send('Page.enable');
    await c.send('Network.enable');
    await c.send('Network.setCacheDisabled', { cacheDisabled: true });
    await c.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1474.56 * 1024 / 8, uploadThroughput: 675 * 1024 / 8, connectionType: 'cellular4g' });
    await c.send('Emulation.setDeviceMetricsOverride', { width: 412, height: 823, deviceScaleFactor: 1.75, mobile: true });
    await c.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await c.send('Profiler.enable');
    await c.send('Profiler.setSamplingInterval', { interval: 200 });
    await c.send('Profiler.start');
    await c.send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'prof=' + Math.random().toString(36).slice(2, 8) });
    await new Promise((r) => setTimeout(r, waitMs));
    const { profile } = await c.send('Profiler.stop');
    c.close();

    const byId = new Map();
    for (const n of profile.nodes) byId.set(n.id, n);
    const self = new Map();
    const total = profile.samples.length;
    const counts = new Map();
    for (const s of profile.samples) counts.set(s, (counts.get(s) || 0) + 1);
    const dur = profile.timeDeltas.reduce((a, b) => a + b, 0) / 1000;
    for (const [nodeId, count] of counts) {
      const n = byId.get(nodeId); if (!n) continue;
      const cf = n.callFrame || {};
      const file = (cf.url || '').split('/').pop() || '(native)';
      const key = `${cf.functionName || '(anonymous)'} @ ${file}:${cf.lineNumber}:${cf.columnNumber}`;
      self.set(key, (self.get(key) || 0) + count);
    }
    const rows = [...self.entries()].map(([k, v]) => ({ k, ms: Math.round(v / total * dur) })).sort((a, b) => b.ms - a.ms);
    const byFile = new Map();
    for (const [nodeId, count] of counts) {
      const n = byId.get(nodeId); if (!n) continue;
      const cf = n.callFrame || {};
      const file = (cf.url || '').split('/').pop() || '(native)';
      byFile.set(file, (byFile.get(file) || 0) + count);
    }
    const files = [...byFile.entries()].map(([k, v]) => ({ file: k, ms: Math.round(v / total * dur) })).sort((a, b) => b.ms - a.ms);
    const nonIdle = files.filter(f => !/^\(idle\)$/.test(f.file)).reduce((a, b) => a + b.ms, 0);
    console.log(JSON.stringify({ sampledMs: Math.round(dur), nonIdleMs: nonIdle, files: files.slice(0, 18), top: rows.filter(r => !/idle|program|native/.test(r.k)).slice(0, 22) }, null, 1));
  } finally { await chrome.kill(); }
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
