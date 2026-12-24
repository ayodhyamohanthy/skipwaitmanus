// PERF-signin-lcp local slow-4G A/B (Refs #2664).
// Runs one production build (repo dist/public) and serves /sign-in two ways in alternating fresh browsers:
//   before: the landing index.html (what Cloudflare Pages served with no sign-in.html)
//   after:  sign-in.html (the route shell prerender now writes, with the SignIn static graph preloaded)
// Throttle matches scripts/liveQaNetwork.mjs: 150 ms latency, 200000 B/s down, 93750 B/s up, 4x CPU.
// Assets are served Brotli-5, like the CDN; only the HTML differs between the two arms.
import http from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const DIST = path.join(ROOT, 'dist/public');
const CAP = import.meta.dirname;
mkdirSync(CAP, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    let p = path.join(DIST, decodeURIComponent(u.pathname));
    if (!p.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (u.pathname === '/') p = path.join(DIST, 'index.html');
    if (!existsSync(p) || statSync(p).isDirectory()) {
      if (!path.extname(u.pathname)) p = path.join(DIST, 'index.html');
      else { res.writeHead(404); return res.end('not found'); }
    }
    const type = MIME[path.extname(p)] || 'application/octet-stream';
    const body = readFileSync(p);
    if (/\.(html|js|css|json|svg|txt|webmanifest)$/.test(path.extname(p)) && /br/.test(req.headers['accept-encoding'] || '')) {
      const z = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-encoding': 'br', 'content-length': z.length });
      return res.end(z);
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-length': body.length });
    res.end(body);
  } catch { res.writeHead(500); res.end('err'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const html = { before: readFileSync(path.join(DIST, 'index.html'), 'utf8'), after: readFileSync(path.join(DIST, 'sign-in.html'), 'utf8') };
const browser = await chromium.launch();

async function measure(mode, viewport = { width: 390, height: 844 }, shotName = null) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: 'cellular4g' });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.__lcp = null;
    new PerformanceObserver(list => { for (const item of list.getEntries()) window.__lcp = { t: Math.round(item.startTime), el: item.element ? (item.element.tagName + '.' + (item.element.className || '').toString().slice(0, 50)) : null, text: item.element ? (item.element.textContent || '').trim().slice(0, 60) : null, size: item.size }; }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  await page.route('**/sign-in*', async route => {
    const req = route.request();
    if (req.isNavigationRequest() && req.resourceType() === 'document') await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html[mode] });
    else await route.continue();
  });
  await page.goto(`${base}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.querySelector('h1'), null, { timeout: 45000, polling: 50 }).catch(() => {});
  await page.waitForTimeout(2500);
  const out = await page.evaluate(() => ({
    lcp: window.__lcp,
    title: document.title,
    h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 80),
    snapshot: !!document.querySelector('[data-skipwait-snapshot]'),
  }));
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(r => ({ n: r.name.split('/').pop(), t: Math.round(r.startTime), d: Math.round(r.duration), size: r.transferSize })).filter(r => /SignIn|index-|\.css$/.test(r.n || '')).slice(0, 12));
  if (shotName) await page.screenshot({ path: path.join(CAP, shotName), fullPage: true });
  await ctx.close();
  return { mode, ...out, resources };
}

await measure('before'); // warm local server, not counted
const results = [];
for (let i = 0; i < 4; i++) {
  results.push(await measure(i % 2 === 0 ? 'before' : 'after'));
  results.push(await measure(i % 2 === 0 ? 'after' : 'before'));
}
const deskAfter = await measure('after', { width: 1280, height: 800 }, 'sign-in-after-1280.png');
const phoneAfter = await measure('after', { width: 390, height: 844 }, 'sign-in-after-390.png');
const summary = { base, results, deskAfter, phoneAfter };
writeFileSync(path.join(CAP, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
await browser.close(); server.close();
