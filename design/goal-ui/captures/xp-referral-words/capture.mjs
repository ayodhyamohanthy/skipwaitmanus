import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const [phase, base, scenarioSet = 'core'] = process.argv.slice(2);
assert(['before', 'after'].includes(phase));
const out = fileURLToPath(new URL('.', import.meta.url));
await mkdir(out, { recursive: true });
const now = Date.now();
const iso = ms => new Date(ms).toISOString();
const createdAt = iso(now - 86400000);
const request = { id: 601, title: 'Product Designer', jobTitle: 'Product Designer', pitch: 'I turn complex workflows into clear product experiences.', candidateMessage: 'I turn complex workflows into clear product experiences.', targetRoleUrl: 'https://careers.sampleworks.example/design', companyDomain: 'sampleworks.example', companyName: 'Sample Works', companyInitials: 'SW', jobFunction: 'design', status: 'pending', referrerId: null, queueStatus: null, referrerMessage: null, unreadMessageCount: 0, createdAt, updatedAt: createdAt, attachmentCount: 1, attachments: [], isClaimedByYou: false, askStrength: 'strong', publicRef: 'R-QA601' };
const access = { verifiedCompanyAccess: true, workEmailDomain: 'sampleworks.example', companyName: 'Sample Works', companyInitials: 'SW' };
const slots = { plan: 'free', planLabel: 'Free', open: 1, cap: 3, full: false, nextPlan: null };
const cases = [
  { name: 'requests', route: '/requests', role: 'seeker', ready: '[data-skipwait-screen="my-requests"] [data-testid="goal-list-row"]' },
  { name: 'queue', route: '/queue?request=601', role: 'referrer', ready: '#quality-h' },
  { name: 'referrer-home', route: '/referrer-home', role: 'referrer', ready: 'text=Your private record' },
  { name: 'seeker-conversation', route: '/conversation/601', role: 'seeker', ready: '[data-testid="conversation-ask"]' },
  { name: 'referrer-conversation', route: '/conversation/601', role: 'referrer', ready: '[data-testid="goal-referrer-conversation"]' },
];
assert(['core', 'states'].includes(scenarioSet));
const stateCases = [
  { name: 'requests-empty', route: '/requests', role: 'seeker', ready: 'text=No referral requests yet.', empty: true },
  { name: 'queue-empty', route: '/queue', role: 'referrer', ready: 'text=No requests right now.', empty: true },
];
const browser = await chromium.launch();
const results = [];
try {
  for (const item of scenarioSet === 'states' ? stateCases : cases) {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce', colorScheme: 'light', locale: 'en-US', timezoneId: 'UTC' });
      const page = await context.newPage();
      const errors = [], unmatched = [];
      const user = { id: item.role === 'seeker' ? 4106 : 9, name: 'QA Member', email: 'member@example.com', role: 'user', openId: 'fixture', loginMethod: 'fixture', createdAt, updatedAt: createdAt, lastSignedIn: createdAt };
      const accepted = { ...request, status: 'approved', referrerId: 9, candidateName: 'QA Candidate', isClaimedByYou: true, acceptedAt: iso(now - 3600000), referredDueAt: iso(now + 4 * 86400000) };
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error' && !message.text().includes('VITE_WORKOS_CLIENT_ID is not set')) errors.push(message.text()); });
      await page.route(url => new URL(url).pathname.startsWith('/api/'), async route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        let body;
        let status = 200;
        if (path.startsWith('/api/trpc/')) {
          const procedures = path.slice('/api/trpc/'.length).split(',');
          const data = procedures.map(name => ({ result: { data: { json: name === 'auth.me' ? user : name === 'profile.mine' ? { workEmailVerifiedAt: createdAt, referralCapacity: 3 } : null } } }));
          body = url.searchParams.has('batch') ? data : data[0];
        } else if (path === '/api/dev-auth/session') body = { signedIn: true, account: user };
        else if (path === '/api/company-referrals/access') body = item.role === 'referrer' ? access : { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null };
        else if (path === '/api/company-referrals/mine') body = { requests: item.role === 'seeker' && !item.empty ? [request] : [], slots: { ...slots, open: item.empty ? 0 : 1 } };
        else if (path === '/api/credits/summary') body = { summary: { totalAvailable: 3, monthlyRemaining: 3, purchasedRemaining: 0 } };
        else if (path === '/api/company-referrals/inbox') body = { requests: url.searchParams.get('scope') === 'new' && !item.empty ? [request] : [], hasEverReviewed: true };
        else if (path === '/api/company-referrals/601/preview') body = { request };
        else if (path === '/api/company-referrals/601') body = { request: accepted };
        else if (path === '/api/company-referrals/601/conversation') body = { messages: [], referenceId: null };
        else if (path === '/api/company-referrals/601/decision-due') body = { decisionDueAt: null };
        else if (path === '/api/referrer/home') body = { home: { routing: { state: 'active' } } };
        else if (path === '/api/referrer/home-bundle') body = { access, preferences: { referralCapacity: 3, preferAreas: ['Design'], paused: false, notifyNewAsk: true, referrerVisibility: 'anon' }, inboxNew: { requests: [request], hasEverReviewed: true }, inboxCompleted: { requests: [] }, profile: { profile: { workEmailVerifiedAt: createdAt, referralCapacity: 3 } }, impact: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 }, thankYous: null, failed: [] };
        else if (path === '/api/referrer-fast-track/me') body = { link: { vanityAlias: 'qa-member', companyDomain: 'sampleworks.example', isActive: true, vanityUrl: 'https://skipwait.me/request/qa-member', screenName: 'qa-member' } };
        else if (path === '/api/referrer-preferences') body = { preferences: { referralCapacity: 3, preferAreas: ['Design'], paused: false, notifyNewAsk: true, referrerVisibility: 'anon' } };
        else if (path === '/api/profile/me') body = { profile: { workEmailVerifiedAt: createdAt, referralCapacity: 3 } };
        else if (path === '/api/referrer-impact/me') body = { summary: { reviewed: 2, approved: 1, introductions: 1, interviews: 0, offers: 0, repliedWithin3DaysPct: 100 } };
        else if (path === '/api/referrer/thank-yous') body = { thankYous: [], total: 0 };
        else if (path === '/api/notifications') body = { notifications: [] };
        else if (path === '/api/account/preferences') body = { preferences: { language: 'en', dateFormat: 'auto', timeFormat: 'auto', theme: 'light' } };
        else if (path === '/api/account/signup-language') body = { ok: true };
        else if (path === '/api/session') body = { user };
        else { unmatched.push(`${route.request().method()} ${path}`); status = 404; body = { error: 'Missing local QA fixture' }; }
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await page.goto(new URL(item.route, base).href, { waitUntil: 'networkidle', timeout: 90000 });
      await page.locator(item.ready).first().waitFor({ timeout: 20000 });
      await page.evaluate(() => document.fonts.ready);
      const text = await page.locator('body').innerText();
      const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
      const filename = `${phase}-${item.name}-${width}.png`;
      await page.screenshot({ path: `${out}/${filename}`, fullPage: true, animations: 'disabled' });
      const hasAskNoun = /\basks?\b/i.test(text.replace("Referrers are never paid and never ask you for money.", ""));
      const result = { surface: item.name, width, file: filename, overflow, hasAskNoun, pageErrors: errors, unmatchedApi: unmatched };
      results.push(result);
      console.log(JSON.stringify(result));
      assert.equal(overflow, 0, `${item.name}/${width} horizontal overflow`);
      assert.deepEqual(unmatched, [], `${item.name}/${width} unmatched API`);
      assert.deepEqual(errors, [], `${item.name}/${width} page errors`);
      if (phase === 'after' && item.name !== 'referrer-home') assert.equal(hasAskNoun, false, `${item.name}/${width} retains an ask noun`);
      await context.close();
    }
  }
} finally { await browser.close(); }
await writeFile(`${out}/${phase}${scenarioSet === 'states' ? '-states' : ''}-receipt.json`, JSON.stringify({ phase, source: phase === 'before' ? 'cebba3b3e5d60e0e1390612fc97d8040ed5dec96' : 'XP-referral-words-surfaces working tree', evidence: 'Local actual route renders; synthetic API fixtures only. No production, database, money, authentication ceremony or live acceptance proof. Expected missing WorkOS client diagnostic excluded from page errors.', results }, null, 2) + '\n');
