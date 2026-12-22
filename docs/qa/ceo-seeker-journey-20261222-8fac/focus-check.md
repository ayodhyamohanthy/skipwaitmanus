# Focus capture procedure (documentation, not a committed executable)

Prerequisites: the repository's Node version, an existing checkout with `playwright`
already installed, and its already-installed Chromium. Do not install anything for this
procedure. The docs worktree cannot resolve Playwright (`MODULE_NOT_FOUND`); a separate
dependency-resolution-only check succeeds in the existing root checkout. That does not
prove Chromium availability or live execution. No live rerun occurred.

When a new read-only run is authorized, copy the single `js` fenced block below verbatim
to a local **untracked** `focus-check.mjs` in this same evidence directory. Do not commit
the extracted executable. Its repository-relative dependency lookup assumes this location.
From the repository root, choose one invocation:

```sh
node docs/qa/ceo-seeker-journey-20261222-8fac/focus-check.mjs /path/to/new-output-directory
# Optional second argument: an existing checkout with dependencies already installed.
node docs/qa/ceo-seeker-journey-20261222-8fac/focus-check.mjs /path/to/new-output-directory /path/to/existing-checkout
```

The output directory must not already exist. The procedure records observations rather
than asserting focus is correct; the live Sarvam AI row must still uniquely match. The
fenced JavaScript was extracted to an approved temporary file and syntax-checked with
`node --check`, not executed. Its code is verbatim from the prior dependency/output adapter.

```js
// Existing audit capture procedure; only dependency/output handling is adapted.
// Observational, not a passing focus assertion. No installs or mutation requests.
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.argv.length < 3 || process.argv.length > 4) throw new Error('Pass a new output-directory path and optionally an existing checkout path; existing output directories are refused.');
const checkout = process.argv[3] ? path.resolve(process.argv[3]) : fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(path.join(checkout, 'package.json'));
const { chromium } = require('playwright');
const out = path.resolve(process.argv[2]);
await fs.mkdir(out);
const browser = await chromium.launch({ headless: true });
const results = { at: new Date().toISOString(), runs: [] };
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, locale: 'en-US', isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
    await context.addInitScript(() => { window.__swQaTraffic = true; });
    await context.route('**/*', r => ['GET', 'HEAD', 'OPTIONS'].includes(r.request().method()) ? r.continue() : r.abort('blockedbyclient'));
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const run = { viewport, captures: [], http: [] };
    results.runs.push(run);
    page.on('response', r => { if (new URL(r.url()).origin === 'https://skipwait.me' && new URL(r.url()).pathname.startsWith('/api/')) run.http.push({ method: r.request().method(), path: new URL(r.url()).pathname, status: r.status() }); });
    const response = await page.goto('https://skipwait.me/explore?q=product+designer&location=India', { waitUntil: 'networkidle', timeout: 60000 });
    run.documentStatus = response.status();
    run.webSha = await page.locator('meta[name="git-commit"]').getAttribute('content');
    run.qaMarker = await page.evaluate(() => window.__swQaTraffic === true);
    const consent = page.getByRole('button', { name: 'Essential only', exact: true });
    if (await consent.count()) await consent.click();
    const row = page.getByRole('listitem').filter({ has: page.getByText('Sarvam AI · Bengaluru', { exact: true }) });
    const trigger = row.getByRole('button', { name: 'Ask for a referral', exact: true });
    await trigger.waitFor(); await trigger.scrollIntoViewIfNeeded();
    async function focus() { return page.evaluate(() => { const n = document.activeElement; const r = n.getBoundingClientRect(); const s = getComputedStyle(n); return { tag: n.tagName, role: n.getAttribute('role'), name: n.getAttribute('aria-label') || (n.tagName === 'BODY' ? '[body]' : n.innerText || n.getAttribute('placeholder')), connected: n.isConnected, x: r.x, y: r.y, width: r.width, height: r.height, outline: s.outline, boxShadow: s.boxShadow }; }); }
    async function capture(label) { const file = path.join(out, `${viewport.width}-focus-${label}.png`); await page.screenshot({ path: file, animations: 'disabled' }); run.captures.push(path.basename(file)); }
    await trigger.focus(); run.before = await focus(); await capture('opener'); await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Request a referral', exact: true });
    await dialog.waitFor();
    await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]') !== null);
    run.inDialog = await focus();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    run.afterEscape = await focus(); run.triggerFocused = await trigger.evaluate(n => document.activeElement === n);
    run.finalUrl = page.url(); await capture('after-escape');
    await page.keyboard.press('Tab'); run.firstTabAfterEscape = await focus(); await capture('next-tab');
    const health = await context.request.get('https://skipwait.me/api/health/ready'); const hp = await health.json();
    run.apiRelease = { status: health.status(), state: hp.state, commitSha: hp.commitSha };
    run.complete = true;
    console.log(JSON.stringify(run));
    await context.close();
  }
} finally { await fs.writeFile(path.join(out, 'focus-results.json'), JSON.stringify(results, null, 2)); await browser.close(); }
```
