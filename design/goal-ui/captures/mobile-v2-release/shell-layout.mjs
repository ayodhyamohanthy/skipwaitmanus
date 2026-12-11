// Real GoalShell/CSS regression; no API, identity, provider or switch mutation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const output = resolve(process.argv[2] || "/tmp/mobile-v2-shell-layout");
const origin = "http://127.0.0.1:4313";
const entry = "\0mobile-shell-layout";
const source = `import React from 'react';
import {createRoot} from 'react-dom/client';
import '/src/index.css';
import {GoalShell} from '/src/components/goal/GoalShell.tsx';
const params=new URLSearchParams(location.search);
const state=params.get('state') || 'ready';
const verified=params.get('referrer')==='true';
const credits=state==='error'?{state,onRetry(){}}:state==='loading'?{state}:{state:'ready',count:3};
createRoot(document.getElementById('root')).render(React.createElement(GoalShell,{active:'find',verifiedReferrer:verified,pageTitle:'Find a referral',credits,account:{initials:'QA',menu:React.createElement('button',{type:'button','aria-label':'Account menu',className:'g-hit inline-flex size-9 items-center justify-center rounded-full max-gdesk:size-11'},'QA')},alertsHref:'/alerts'},React.createElement('p',null,'Find your company.')));`;
const vite = await createServer({
  configFile: resolve(root, "vite.config.ts"), mode: "production", envDir: output,
  plugins: [{ name: "mobile-shell-layout-proof", resolveId(id) { if (id === entry) return entry; },
    load(id) { if (id === entry) return { code: source, map: null }; },
    configureServer(server) { server.middlewares.use((request, response, next) => {
      if (new URL(request.url || "/", origin).pathname !== "/__shell-proof") return next();
      response.setHeader("Content-Type", "text/html");
      response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/__x00__mobile-shell-layout"></script></body></html>');
    }); },
  }],
  server: { host: "127.0.0.1", port: 4313, strictPort: true, open: false },
});
let browser;
const cases = [];
try {
  mkdirSync(output, { recursive: true });
  await vite.listen();
  browser = await chromium.launch({ headless: true });
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 800 }, serviceWorkers: "block" });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const referrer of [false, true]) for (const state of ["ready", "loading", "error"]) {
      const name = `${width}-${referrer ? "referrer" : "seeker"}-${state}`;
      await page.goto(`${origin}/__shell-proof?state=${state}&referrer=${referrer}`, { timeout: 60000 });
      await page.getByTestId("goal-shell").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.evaluate(() => {
        const header = document.querySelector('header');
        const controls = Array.from(header?.querySelectorAll('a,button') || []).filter(element => element.getBoundingClientRect().width > 0).map(element => {
          const box=element.getBoundingClientRect();
          return {label:element.getAttribute('aria-label') || element.textContent, x:box.x, right:box.right, width:box.width, height:box.height};
        });
        return {width:innerWidth, scrollWidth:document.documentElement.scrollWidth, headerWidth:header?.getBoundingClientRect().width, controls};
      });
      await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: false, animations: "disabled" });
      const fits = layout.scrollWidth <= width && layout.controls.every(control => control.x >= 0 && control.right <= width);
      cases.push({name,...layout,fits,pageErrors:[...errors]});
    }
    await context.close();
  }
} finally {
  await browser?.close();
  await vite.close();
  const report = {source:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),shellSHA256:createHash('sha256').update(readFileSync(resolve(root,'client/src/components/goal/GoalShell.tsx'))).digest('hex'),cases,failures:cases.filter(item=>!item.fits || item.pageErrors.length).map(item=>item.name),simulated:'presentation props only; real GoalShell and CSS',activationProof:false};
  writeFileSync(resolve(output,'summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({cases:cases.length,failures:report.failures,output}));
}
assert.equal(cases.length,18);
assert.ok(cases.every(item=>item.fits && item.pageErrors.length===0),'Shell controls must fit without horizontal scrolling in every balance state');
