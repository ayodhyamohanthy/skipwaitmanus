#!/usr/bin/env node
// Lighthouse harness: mobile 412x823 DPR1.75, Slow 4G, 4x CPU, devtools (real) throttling,
// fresh browser per run, cache-busted URL, signed out. Per-run evidence files, never shared.
const fs = require('fs');
const path = require('path');
const lighthouse = require('/workspace/lh/node_modules/lighthouse').default;
const chromeLauncher = require('/workspace/lh/node_modules/chrome-launcher');

function mem() {
  const t = fs.readFileSync('/proc/meminfo', 'utf8');
  const g = (k) => { const m = t.match(new RegExp(k + ':\\s+(\\d+) kB')); return m ? Math.round(+m[1] / 1024) : null; };
  return { MemTotalMB: g('MemTotal'), MemAvailableMB: g('MemAvailable') };
}

function chromeProcs() {
  try { return fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
    try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('chrome'); } catch { return false; }
  }).length; } catch { return -1; }
}

async function main() {
  const [url, tag, nStr, outDir] = process.argv.slice(2);
  const n = nStr || '1';
  const out = outDir || '/workspace/perf/out';
  fs.mkdirSync(out, { recursive: true });
  const bust = Math.random().toString(36).slice(2, 10);
  const target = url + (url.includes('?') ? '&' : '?') + 'perf=' + bust;

  const before = mem();
  const chrome = await chromeLauncher.launch({
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking'],
  });
  let result, err = null;
  try {
    const options = {
      logLevel: 'error',
      output: 'json',
      onlyCategories: ['performance'],
      formFactor: 'mobile',
      screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75, disabled: false },
      throttlingMethod: 'devtools',
      port: chrome.port,
      maxWaitForLoad: 60000,
    };
    result = await lighthouse(target, options);
  } catch (e) { err = String(e && e.message || e); }
  let headers = null;
  try {
    const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36' } });
    headers = { status: r.status, headers: Object.fromEntries(r.headers.entries()) };
  } catch (e) { headers = { error: String(e) }; }
  const after = mem();
  const procs = chromeProcs();
  await chrome.kill();

  const base = path.join(out, `${tag}${n}`);
  try { const tr = result.artifacts && result.artifacts.traces && result.artifacts.traces.defaultPass && result.artifacts.traces.defaultPass.traceEvents; if (tr) fs.writeFileSync(base + '.trace.json', JSON.stringify(tr)); } catch (e) { fs.writeFileSync(base + '.trace.err', String(e)); }
  if (result) fs.writeFileSync(base + '.json', JSON.stringify(result.lhr));
  fs.writeFileSync(base + '.headers.json', JSON.stringify({ url: target, at: new Date().toISOString(), headers, memBefore: before, memAfter: after, chromeProcs: procs, lighthouseVersion: result && result.lhr && result.lhr.lighthouseVersion, error: err }, null, 2));

  if (err || !result) { console.log(JSON.stringify({ tag, n, error: err })); return; }
  const l = result.lhr;
  const a = (id) => (l.audits[id] || {});
  const lcpEl = a('largest-contentful-paint-element').details;
  const el = lcpEl && lcpEl.items && lcpEl.items[0] && lcpEl.items[0].items && lcpEl.items[0].items[0];
  const phases = lcpEl && lcpEl.items && lcpEl.items[1] && lcpEl.items[1].items;
  const boot = a('bootup-time').details && a('bootup-time').details.items;
  const mt = a('mainthread-work-breakdown').details && a('mainthread-work-breakdown').details.items;
  const summary = {
    tag, n,
    perf: Math.round(l.categories.performance.score * 100),
    FCP: Math.round(a('first-contentful-paint').numericValue),
    LCP: Math.round(a('largest-contentful-paint').numericValue),
    TBT: Math.round(a('total-blocking-time').numericValue),
    CLS: a('cumulative-layout-shift').displayValue,
    SI: Math.round(a('speed-index').numericValue),
    TTFB: Math.round(a('server-response-time').numericValue),
    lcpElement: el ? { selector: el.node && el.node.selector, snippet: (el.node && el.node.snippet || '').slice(0, 120), label: el.node && el.node.nodeLabel, size: el.node && el.node.boundingRect } : null,
    lcpPhases: phases ? phases.map((p) => ({ phase: p.phase, timing: Math.round(p.timing), pct: p.percent })) : null,
    bootupTotal: boot ? Math.round(boot.reduce((s, i) => s + i.total, 0)) : null,
    bootupScripting: boot ? Math.round(boot.reduce((s, i) => s + i.scripting, 0)) : null,
    bootupTop: boot ? boot.slice(0, 4).map((i) => ({ url: (i.url || '').split('/').pop(), total: Math.round(i.total), scripting: Math.round(i.scripting) })) : null,
    mainthread: mt ? mt.map((i) => ({ group: i.groupLabel, ms: Math.round(i.duration) })) : null,
    mem: after,
    chromeProcs: procs,
    finalUrl: l.finalDisplayedUrl,
    commit: (l.entities || []).length,
  };
  console.log(JSON.stringify(summary));
  fs.writeFileSync(base + '.summary.json', JSON.stringify(summary, null, 2));
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
