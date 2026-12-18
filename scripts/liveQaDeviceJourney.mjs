// D-393 device QA. Browser sessions never overlap or export credentials. Only the
// current run's synthetic Wipro request can be opened, previewed or withdrawn.
import { randomUUID } from "node:crypto";
import { tsImport } from "tsx/esm/api";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { RESUME } from "./live-qa-journeys.mjs";
import { SANDBOX_COMPANY as company, createdRequest, directoryCompany, freeWallet, moneyProblems,
  privacyProblems, seekerRequests, transitionProblems, uploadedAttachment } from "./liveQaJourneyContracts.mjs";

// The shared quote and access schemas have extensionless TypeScript imports.
const { allowCreate, displayedQuoteProblems, freeQuote, hasSandboxReferrerAccess, ownedRequests } =
  await tsImport("./liveQaSeekerJourney.mjs", import.meta.url);
const base = "/api/company-referrals";
const access = `${base}/access`;
const accountMenu = 'button[aria-label="Account menu"]';
const requireProof = ok => { if (!ok) throw Error("Device journey proof missing"); };

// Resolve auth.me inside the browser immediately before each call. Return only
// the projections needed by the shared validators, never a user or another note.
const call = `
const [origin, email, path, data, key, note, id, fixture, done] = arguments;
const opts = { mode: 'same-origin', redirect: 'error', credentials: 'same-origin', cache: 'no-store' };
(async () => {
  if (location.origin !== origin) return null;
  const auth = await fetch('/api/trpc/auth.me', opts);
  if (auth.status !== 200) return null;
  const me = await auth.json();
  const result = (Array.isArray(me) ? me.length === 1 && me[0] : me)?.result?.data;
  const user = result?.json ?? result;
  if (user?.email !== email || user.role !== 'user') return null;
  if (!path) return true;
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['Idempotency-Key'] = key;
  const res = await fetch(path, data === null ? opts : { ...opts, method: 'POST', headers, body: JSON.stringify(data) });
  const status = res.status;
  if (status !== 200 && status !== 201) return null;
  const body = await res.json();
  const sameJob = r => r.companyDomain === fixture.domain && r.targetRoleUrl === fixture.jobUrl;
  if (path.endsWith('/mine')) return {status, body: {requests: body.requests.map(r => ({id:r.id, status:r.status,
    ...(r.pitch === note && sameJob(r) ? {pitch:note, companyDomain:fixture.domain} : {})}))}};
  if (path.endsWith('/inbox?scope=new')) return {status, body: body.scope === 'new' &&
    body.requests.filter(r => r.id === id && r.status === 'pending' && sameJob(r)).length === 1};
  if (path.endsWith('/preview')) {
    const r = body.request;
    if (r.id !== id || !sameJob(r) || r.candidateMessage !== note || 'candidateName' in r ||
        r.attachments.some(a => Object.keys(a).some(k => !['mimeType','availability','fileSize'].includes(k)))) return null;
    return {status, body: {request: {attachments:r.attachments}}};
  }
  if (path === '/api/credits/summary') {
    const {plan, monthlyAllowance, monthlyCreditsRemaining, purchasedCreditsRemaining,
      promoCreditsRemaining, totalAvailable, ledger} = body.summary;
    return {status, body: {summary: {plan, monthlyAllowance, monthlyCreditsRemaining,
      purchasedCreditsRemaining, promoCreditsRemaining, totalAvailable, ledger: {balance: ledger.balance}}}};
  }
  if (path.includes('/ledger')) {
    const entries = body.entries.filter(e => e.reference?.id?.startsWith(id + '#'))
      .map(({id,kind,credits,bucket,reference,createdAt}) => ({id,kind,credits,bucket,
        reference:{type:reference.type,id:reference.id},createdAt}));
    return {status, body: {entries}};
  }
  if (key) return {status, body: {requestId:body.requestId, companyDomain:body.companyDomain,
    coverageStatus:body.coverageStatus, replayed:body.replayed, notifiedEmployees:body.notifiedEmployees}};
  if (path.endsWith('/withdraw')) return {status, body: {requestId:body.requestId, withdrawn:body.withdrawn, status:body.status}};
  return {status, body};
})().then(done, () => done(null));`;

// Let the real UI submit. Enforce same-origin, non-redirecting requests and
// validate the response before the app can follow its landing or show success.
const guardPost = `
const [origin, expected, role, landing, id] = arguments;
if (location.origin !== origin) return false;
const send = window.fetch.bind(window);
window.fetch = async (url, init) => {
  if (init?.method !== 'POST') return send(url, init);
  if (url !== expected || location.origin !== origin) throw Error('Unexpected UI write');
  window.fetch = send;
  const response = await send(url, {...init, mode:'same-origin', redirect:'error'});
  const body = await response.clone().json();
  if (response.status !== 200 || (id ? body.requestId !== id || body.withdrawn !== true || body.status !== 'withdrawn'
      : body.signedIn !== true || body.role !== role || body.redirectTo !== landing)) throw Error('Invalid UI receipt');
  if (id) window.__qaWithdrawal = id;
  return response;
};
return true;`;

async function login(device, role, env) {
  const account = ACCOUNTS[role], landing = role === "seeker" ? "/plans" : "/referrer-home";
  const onPage = async path => requireProof(await device.execute(
    "return location.origin === arguments[0] && location.pathname === arguments[1]", ORIGIN, path) === true);
  await device.go("/reviewer-sign-in");
  await device.wait('form #reviewer-password[type="password"]');
  await onPage("/reviewer-sign-in");
  requireProof(await device.execute(guardPost, ORIGIN, "/api/auth/reviewer/sign-in", role, landing, null) === true);
  await device.fill("#reviewer-email", account.email);
  await onPage("/reviewer-sign-in");
  await device.fill("#reviewer-password", env[account.secret]);
  await onPage("/reviewer-sign-in");
  await device.click('form button[type="submit"]');
  await device.wait(accountMenu);
  await onPage(landing);
}

function client(device, role, state) {
  const email = ACCOUNTS[role].email;
  const api = async (path = null, data = null, key = null) => {
    const reply = await device.asyncScript(call, ORIGIN, email, path, data, key, state.note, state.id, company);
    if (!path) return requireProof(reply === true);
    if (path === "/api/documents" || key || path.endsWith("/withdraw")) return reply;
    requireProof(reply?.status === 200);
    if (path === access) requireProof(hasSandboxReferrerAccess(email, reply.body));
    return reply.body;
  };
  const verify = () => api(role === "referrer" ? access : null);
  const act = async (method, ...args) => { await verify(); await device[method](...args); };
  const check = async (script, ...args) => requireProof(await device.execute(script, ...args) === true);
  const button = async (scope, label) => {
    await check(`const buttons = [...document.querySelectorAll(arguments[0]+' button')].filter(b =>
      b.textContent.trim() === arguments[1] && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
      if (buttons.length !== 1) return false;
      document.querySelector('[data-qa-action]')?.removeAttribute('data-qa-action');
      buttons[0].setAttribute('data-qa-action',''); return true;`, scope, label);
    await act("click", "button[data-qa-action]");
  };
  const mine = async () => {
    const rows = seekerRequests(await api(`${base}/mine`));
    requireProof(rows && new Set(rows.map(r => r.id)).size === rows.length);
    return rows;
  };
  const owned = async () => {
    const rows = ownedRequests(await mine(), state);
    requireProof(rows.length === 1 && (!state.id || rows[0].id === state.id));
    state.id = rows[0].id;
    return rows[0].status;
  };
  const ledger = async refund => {
    const { entries } = await api("/api/credits/ledger?role=job_seeker&limit=50");
    requireProof(!moneyProblems({ requestId: state.id, entries, expect: { spend: true, refund } }).length);
  };
  return { device, act, api, verify, button, check, mine, owned, ledger };
}

async function send({ device, api, act, check, mine, owned, ledger }, state, record) {
  requireProof(directoryCompany(await api("/api/companies/wipro")));
  await act("go", "/ask");
  await act("fill", '[data-skipwait-screen="ask"] input[type="url"]', company.jobUrl);
  for (const [i, value] of state.note.split("\n").entries()) {
    await act("fill", `[data-testid="goal-reason-input"]:nth-of-type(${i + 1}) textarea`, value);
  }
  await device.wait('[data-skipwait-screen="ask"] button[data-g-primary="true"]:not([aria-disabled="true"])');
  await check(`return location.pathname === '/ask' && document.querySelector('input[type=url]').value === arguments[0]
    && [...document.querySelectorAll('[data-testid=goal-reason-input] textarea')].map(t=>t.value).join('\\n') === arguments[1]
    && document.querySelector('[data-skipwait-screen=ask] h1').textContent === 'Get referred at Wipro.'
    && document.querySelector('[data-skipwait-screen=ask] button[data-g-primary]').textContent.trim() === 'Send referral request';`, company.jobUrl, state.note);
  const wallet = async () => requireProof(freeWallet(await api("/api/credits/summary"))?.free > 0);
  await wallet();
  state.quote = freeQuote(await api(`${base}/quote?url=${encodeURIComponent(company.jobUrl)}`));
  await device.wait('[data-testid="goal-ask-cost"]');
  const line = await device.execute("return document.querySelector('[data-testid=goal-ask-cost]').textContent");
  requireProof(!displayedQuoteProblems(line, state.quote).length);
  record("seeker-free-quote");
  // The cloud adapter cannot pick a local file. Bind the displayed fields to
  // the exact synthetic document and quoted allocation via the existing API.
  state.beforeIds = new Set((await mine()).map(r => r.id));
  state.attachmentId = uploadedAttachment(await api("/api/documents", RESUME));
  await wallet();
  const body = { companySlug: company.slug, targetRoleUrl: company.jobUrl, candidateMessage: state.note,
    attachmentIds: [state.attachmentId], expectedCost: state.quote.acceptedCost };
  requireProof(allowCreate(body, state.key, { ...state, armed: true }));
  state.attempted = true;
  const reply = await api(base, body, state.key);
  state.id = createdRequest(reply)?.requestId;
  requireProof(state.id && reply.body.notifiedEmployees === 1 && reply.body.replayed === (reply.status === 200));
  requireProof(await owned() === "pending");
  await ledger(false);
  record("sandbox-request-created");
  await act("go", "/requests");
  await act("click", `a[href="/conversation/${state.id}"]`);
  await device.wait('[data-testid="conversation-ask"]');
  await check(seekerPage, state.id, state.note);
  record("seeker-my-requests");
}

const seekerPage = `return location.pathname === '/conversation/'+arguments[0] &&
  document.querySelector('[data-testid=conversation-ask] p:last-child')?.textContent === arguments[1]`;

async function preview({ device, api, act, check, button }, { id, note }, record) {
  await act("go", "/inbox");
  requireProof(await api(`${base}/inbox?scope=new`) === true);
  const body = await api(`${base}/${id}/preview`);
  requireProof(!privacyProblems(body).length && body.request.attachments.length === 1 && body.request.attachments[0].mimeType === RESUME.mimeType);
  await act("click", `a[href="/conversation/${id}?from=inbox"]`);
  const view = '[data-testid="goal-referrer-conversation"]';
  await device.wait(`${view} h1`);
  await check(`const view = document.querySelector(arguments[0]);
    return location.pathname === '/conversation/'+arguments[1] && !view.querySelector('a[href*="/api/documents/"]')
      && ['Seeker · identity hidden', arguments[2], 'Resume and profile shared after acceptance'].every(text =>
        [...view.querySelectorAll('section p')].some(p => p.textContent === text));`, view, id, note);
  record("referrer-inbox");
  await button(view, "Accept & connect"); // Disclosure only. Never attest or confirm.
  const group = '[role="group"][aria-label="Accept this request"]';
  await device.wait(`${group} input[type="checkbox"]`);
  await check(`const g = document.querySelector(arguments[0]); return !g.querySelector(':checked') &&
    g.querySelectorAll('input[name="conversation-vouch-'+arguments[1]+'"]').length === 2 &&
    g.querySelector('button[aria-disabled=true]')?.textContent.trim() === 'Accept';`, group, id);
  await button(group, "Cancel");
  await check("return !document.querySelector(arguments[0])", group);
  record("referrer-private-preview");
}

async function cleanup({ device, api, act, check, button, owned, ledger }, state, showUI) {
  requireProof(await owned() === "pending");
  const path = `${base}/${state.id}/withdraw`;
  let confirmed = false;
  try {
    if (showUI) {
      await act("go", `/conversation/${state.id}`);
      await device.wait('[data-testid="conversation-ask"]');
      await check(seekerPage, state.id, state.note);
      await button('[data-skipwait-screen="referral-conversation"]', "Withdraw request");
      const group = '[role="group"][aria-label="Withdraw this request"]';
      await device.wait(group);
      requireProof(await owned() === "pending");
      await check(guardPost, ORIGIN, path, "seeker", null, state.id);
      await button(group, "Withdraw");
      await device.wait('[data-skipwait-screen="referral-conversation"] a[data-g-primary][href="/explore"]');
      await check(`return window.__qaWithdrawal === arguments[0] && document.querySelector('[data-testid=goal-status]').textContent.trim() === 'Withdrawn'`, state.id);
      confirmed = true;
    }
  } finally {
    // Re-read before recovery, including after a lost create or withdrawal.
    // A failed UI step remains a failure even when reconciliation succeeds.
    if (await owned() === "pending") {
      try {
        const reply = await api(path, {});
        requireProof(!transitionProblems(reply, "withdrawn").length && reply.body.requestId === state.id && reply.body.status === "withdrawn");
      } finally { requireProof(await owned() === "withdrawn"); }
    } else requireProof(await owned() === "withdrawn");
    await ledger(true);
    requireProof(freeWallet(await api("/api/credits/summary")));
  }
  requireProof(confirmed || !showUI);
}

export async function requestJourney({ session, env, record }) {
  for (const { secret } of [ACCOUNTS.seeker, ACCOUNTS.referrer]) {
    if (typeof env?.[secret] !== "string" || !env[secret].trim()) throw Error(`Missing ${secret}`);
  }
  const note = `QA-device-${randomUUID()} I built reliable services.\nI tested recovery on mobile.\nThis synthetic request will be withdrawn.`;
  const state = { note, notes: new Set([note]), key: randomUUID(), id: null, attempted: false };
  const as = async (role, work) => {
    let complete = false;
    await session(async device => {
      await login(device, role, env);
      const io = client(device, role, state);
      await io.verify();
      if (work) await work(io, state, record);
      complete = true;
    });
    requireProof(complete);
  };
  let passed = false;
  try {
    await as("referrer"); // Verify D-393 access before provisioning anything.
    await as("seeker", async io => { record("seeker-sign-in"); await send(io, state, record); });
    await as("referrer", async io => { record("referrer-sign-in"); await preview(io, state, record); });
    passed = true;
  } catch { /* Never propagate provider diagnostics, which may echo a fill. */ }
  if (state.attempted) {
    try { await as("seeker", io => cleanup(io, state, passed)); }
    catch { throw Error("Device request withdrawal or refund proof failed"); }
  }
  requireProof(passed);
  record("seeker-withdrawal-refund");
}
