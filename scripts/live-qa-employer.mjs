#!/usr/bin/env node
// QA-final-employer (D-481, packet §2.3): manual-dispatch Live QA "employer" mode on https://skipwait.me.
// As the fixed D-393 demo employer at 1280 and 390 it opens /employer, /employer/talent, /employer/billing
// (view only: no checkout or payment, D-065) and /employer/opportunities, comparing every shown number with
// the API response. An intro request is exercised only up to seeker consent (a locked profile is refused, an
// already-unlocked consented profile may receive one; the run stops before any response). As the fixed demo
// referrer it publishes a QA-marked walk-in opening on /post-opportunity, sees it in My openings, on /wall
// and on the company page when one exists, then closes it. Only a redacted summary and redacted captures
// are persisted.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  CAPTURE_DIR, EMPLOYER_EMAIL, EmployerQaConfigError, EmployerQaError, REFERRER_EMAIL, REVIEWER_DOMAIN, SUMMARY_PATH,
  VIEWPORTS, allowedEmployerBrowserRequest, authMeSchema, billingDisplay, closeResponseSchema, companyDetailResponseSchema, companyForDomain, companySlugFromDomain,
  companyOpportunitiesResponseSchema, completenessProblems, dashboardDisplay, directoryResponseSchema, employerConfig,
  employerAccountResponseSchema, employerOpportunitiesResponseSchema, hasNoStoreCache, identityProblem, introPlan,
  introResponseSchema, isPaymentMutationPath, myOpportunitiesResponseSchema, opportunityCreateResponseSchema,
  publicOpportunitiesResponseSchema, qaOpeningLocation, qaOpeningTitle, redactText, spendResponseSchema, staleQaOpenings,
  talentNumbers, talentResponseSchema, unlockGatePlan, unlockPaymentRequiredSchema, walkInWindow,
} from "./liveQaEmployer.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const sameOriginPath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === ORIGIN && parsed.pathname === pathname; } catch { return false; }
};
const normalize = value => (typeof value === "string" ? value.trim().toLowerCase() : "");
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  const body = target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text().catch(() => "");
  return { status: response.status, body, cacheControl: response.headers.get("cache-control") ?? "" };
}

async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready");
    const home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) {
      return { api: health.body.commitSha, web };
    }
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

export async function runEmployerQa({
  employerPassword = "",
  referrerPassword = "",
  runId = "",
  launch = () => chromium.launch(),
  read = canonicalRead,
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
  now = Date.now,
} = {}) {
  const talentPrivateTexts = new Set();
  const sanitize = text => redactText(text, [employerPassword, referrerPassword, EMPLOYER_EMAIL, REFERRER_EMAIL, ...talentPrivateTexts]);
  const summary = {
    origin: ORIGIN,
    mode: "employer",
    release: { api: null, web: null },
    stableRelease: false,
    signIn: {
      employer: { ok: false, identityVerified: false, status: null },
      referrer: { ok: false, identityVerified: false, status: null },
    },
    employer: {
      status: "not_started",
      numbers: { matched: false, dashboard: null, talentBalance: null, talentRows: null, spendRows: null, opportunities: null },
      intro: { status: "not_started", boundary: null, sent: false },
      unlockGate: { status: "not_started", reason: null },
      paymentRequests: [],
      forbiddenRequests: 0,
    },
    opening: {
      status: "not_started",
      id: null,
      companyDomain: null,
      roleTitle: null,
      myOpenings: false,
      wall: false,
      companyPage: { status: "not_started", slug: null, blocker: null },
      closed: false,
      cleanupClosed: false,
      staleClosed: 0,
    },
    steps: [],
    failureCode: null,
    failures: [],
    certification: "UI and API proof of the fixed D-393 demo employer's four employer screens at 1280 and 390, the consent-gated intro boundary, and the demo referrer's publish/My-openings/wall/company-page/close journey. View only on billing: no checkout, payment or sponsorship purchase is ever run. Every shown number is compared with the API.",
  };
  let browser;
  const contexts = [];
  let employer = null;
  let employerPhone = null;
  let employerIdentity = null;
  let referrer = null;
  let referrerPhone = null;
  let createdOpening = null;
  let closedOpening = false;

  const fail = code => {
    const error = new EmployerQaError(code);
    summary.failureCode ??= code;
    throw error;
  };
  const noteForbidden = (request) => {
    try {
      const parsed = new URL(request.url());
      if (parsed.origin === ORIGIN && isPaymentMutationPath(parsed.pathname)) {
        summary.employer.paymentRequests.push(`${request.method()} ${parsed.pathname}`);
      }
    } catch { /* never echo an unparseable URL */ }
    summary.employer.forbiddenRequests += 1;
  };
  const routeHandler = async route => {
    const request = route.request();
    if (allowedEmployerBrowserRequest({ method: request.method(), url: request.url(), navigation: request.isNavigationRequest() })) await route.continue();
    else { noteForbidden(request); await route.abort("blockedbyclient"); }
  };
  const newContext = async (contextOptions) => {
    const context = await browser.newContext(contextOptions);
    contexts.push(context);
    await context.route("**/*", routeHandler);
    return context;
  };
  const signIn = async (context, email, secret) => {
    try { return await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email, password: secret } }); }
    catch { return null; }
  };
  const authMe = async context => {
    const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options).catch(() => null);
    if (!response || response.status() !== 200) return { status: response ? response.status() : null, user: null };
    return { status: response.status(), user: trpcJson(await response.json().catch(() => null)) };
  };
  const visible = locator => locator.waitFor({ state: "visible", timeout: TIMEOUT });
  const waitForGet = (page, pathname) => page.waitForResponse(response => sameOriginPath(response.url(), pathname) && response.request().method() === "GET", { timeout: TIMEOUT });
  const gotoAndWait = async (page, target) => {
    const response = await page.goto(`${ORIGIN}${target}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    if (response?.status() !== 200) fail("page_load_failed");
    let current;
    try { current = new URL(page.url()); } catch { fail("page_load_failed"); }
    if (current.origin !== ORIGIN) fail("page_load_failed");
    try { await visible(page.locator("main").first()); } catch { fail("page_load_failed"); }
  };
  const capture = async (page, viewport, phase, step, extraMasks = []) => {
    const entry = { viewport: viewport.label, phase, step, status: 200, captures: [], snapshots: [], fails: [] };
    summary.steps.push(entry);
    try {
      await makeDir(outDir, { recursive: true });
      const name = `${phase}-${step}-${viewport.width}`;
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true, mask: [page.getByText(/@/), ...extraMasks], timeout: TIMEOUT });
      entry.captures.push(`${name}.png`);
      await persist(path.join(outDir, `${name}.yml`), sanitize(await page.locator("body").ariaSnapshot({ timeout: TIMEOUT })));
      entry.snapshots.push(`${name}.yml`);
    } catch {
      entry.fails.push("evidence_failed");
      fail("capture_failed");
    }
    return entry;
  };
  const readJson = async (context, target) => {
    const response = await context.request.get(`${ORIGIN}${target}`, options).catch(() => null);
    if (!response) return { status: null, body: null, headers: {} };
    return { status: response.status(), body: await response.json().catch(() => null), headers: response.headers() };
  };
  const postJson = async (context, target, data) => {
    const response = await context.request.fetch(`${ORIGIN}${target}`, { ...options, method: "POST", ...(data === undefined ? {} : { data }) }).catch(() => null);
    if (!response) return { status: null, body: null };
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  const assertIdentity = async (context, role, expectedId = null) => {
    const me = await authMe(context);
    const parsed = me.status === 200 ? authMeSchema.safeParse(me.user) : { success: false };
    if (!parsed.success || identityProblem(role, parsed.data.email) || (expectedId !== null && parsed.data.id !== expectedId)) fail("identity_unverified");
    return { id: parsed.data.id, email: parsed.data.email };
  };
  const signInAndVerify = async (role, email, password, viewport) => {
    const context = await newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block", timezoneId: "UTC" });
    const reply = await signIn(context, email, password);
    if (!reply) fail(`${role}_sign_in_request_failed`);
    summary.signIn[role].status = reply.status();
    if (reply.status() !== 200) fail(`${role}_sign_in_rejected`);
    const identity = await assertIdentity(context, role);
    summary.signIn[role].ok = true;
    summary.signIn[role].identityVerified = true;
    return { context, identity };
  };
  const phoneFor = async (context, role, identity, viewport) => {
    const storage = await context.storageState();
    const phone = await newContext({ viewport: { width: viewport.width, height: viewport.height }, storageState: storage, serviceWorkers: "block", timezoneId: "UTC" });
    const me = await authMe(phone);
    const parsed = me.status === 200 ? authMeSchema.safeParse(me.user) : { success: false };
    if (!parsed.success || parsed.data.id !== identity.id || identityProblem(role, parsed.data.email)) fail("identity_unverified");
    return phone;
  };

  /* ------------------------------ employer tools ------------------------------ */

  const readEmployerApis = async context => {
    const accountReply = await readJson(context, "/api/employer/account");
    if (accountReply.status !== 200) fail("employer_account_read_failed");
    if (!hasNoStoreCache(accountReply.headers)) fail("employer_account_cache_invalid");
    const accountParsed = employerAccountResponseSchema.safeParse(accountReply.body);
    if (!accountParsed.success) fail("employer_account_malformed");
    const account = accountParsed.data.account;
    if (!account) fail("employer_account_missing");
    if (account.approvalStatus !== "approved") fail("employer_account_not_approved");

    const talentReply = await readJson(context, "/api/employer/talent");
    if (talentReply.status !== 200) fail("employer_talent_read_failed");
    if (!hasNoStoreCache(talentReply.headers)) fail("employer_talent_cache_invalid");
    const talentParsed = talentResponseSchema.safeParse(talentReply.body);
    if (!talentParsed.success) fail("employer_talent_malformed");
    const talent = talentParsed.data.talent;
    for (const row of talent) {
      for (const value of [row.headline, row.location, ...row.skills]) {
        if (typeof value === "string" && value.trim().length >= 3) talentPrivateTexts.add(value.trim());
      }
    }

    const spendReply = await readJson(context, "/api/employer/spend-history");
    if (spendReply.status !== 200) fail("employer_spend_read_failed");
    if (!hasNoStoreCache(spendReply.headers)) fail("employer_spend_cache_invalid");
    const spendParsed = spendResponseSchema.safeParse(spendReply.body);
    if (!spendParsed.success) fail("employer_spend_malformed");
    const spend = spendParsed.data.spend;

    const opportunitiesReply = await readJson(context, "/api/employer/opportunities");
    if (opportunitiesReply.status !== 200) fail("employer_opportunities_read_failed");
    if (!hasNoStoreCache(opportunitiesReply.headers)) fail("employer_opportunities_cache_invalid");
    const opportunitiesParsed = employerOpportunitiesResponseSchema.safeParse(opportunitiesReply.body);
    if (!opportunitiesParsed.success) fail("employer_opportunities_malformed");
    const opportunities = opportunitiesParsed.data.opportunities;

    return { account, talent, spend, opportunities };
  };

  const runEmployerTools = async (context, viewport, state, isDesktop) => {
    const page = await context.newPage();
    try {
      // /employer — every dashboard number must be the API's own value (D-086).
      const accountWait = waitForGet(page, "/api/employer/account").catch(() => null);
      const activityWait = Promise.all([
        waitForGet(page, "/api/employer/opportunities").catch(() => null),
        waitForGet(page, "/api/employer/spend-history").catch(() => null),
      ]);
      await gotoAndWait(page, "/employer");
      const [accountReply, activityReplies] = await Promise.all([accountWait, activityWait]);
      if (!accountReply || activityReplies.some(reply => !reply)) fail("employer_dashboard_unavailable");
      try { await visible(page.getByRole("heading", { name: "Hire without the noise.", exact: true })); } catch { fail("employer_dashboard_missing"); }
      const expected = dashboardDisplay(state.account, state.opportunities);
      const statBefore = async label => {
        const labelNode = page.getByText(label, { exact: true });
        try { await visible(labelNode); } catch { fail("employer_dashboard_missing"); }
        return (await labelNode.locator("xpath=preceding-sibling::*[@data-testid='goal-num'][1]").innerText()).trim();
      };
      const dashboard = {
        balance: await statBefore("Talent unlock balance"),
        budget: await statBefore("Monthly budget"),
        liveRoles: await statBefore("Live roles"),
        sponsored: await statBefore("Sponsored now"),
      };
      for (const key of ["balance", "budget", "liveRoles", "sponsored"]) {
        if (dashboard[key] !== expected[key]) fail("employer_dashboard_number_mismatch");
      }
      await capture(page, viewport, "employer", "employer-dashboard");
      if (isDesktop) summary.employer.numbers.dashboard = dashboard;

      // /employer/talent — rows, balance and the unlock/intro boundary only up to seeker consent.
      const talentWait = waitForGet(page, "/api/employer/talent").catch(() => null);
      const talentAccountWait = waitForGet(page, "/api/employer/account").catch(() => null);
      await gotoAndWait(page, "/employer/talent");
      const [talentReply, talentAccountReply] = await Promise.all([talentWait, talentAccountWait]);
      if (!talentReply || !talentAccountReply) fail("employer_talent_unavailable");
      try { await visible(page.getByRole("heading", { name: "Meet opt-in talent.", exact: true })); } catch { fail("employer_talent_missing"); }
      try { await page.waitForFunction(() => !document.querySelector('[role="status"][aria-label="Loading talent"]'), { timeout: TIMEOUT }); } catch { fail("employer_talent_unavailable"); }
      const balanceParagraph = page.locator("p").filter({ hasText: "Talent unlock balance:" }).first();
      let shownTalentBalance = null;
      try { await visible(balanceParagraph); shownTalentBalance = (await balanceParagraph.locator("[data-testid='goal-num']").first().innerText()).trim(); } catch { fail("employer_talent_missing"); }
      if (shownTalentBalance !== String(state.account.credits)) fail("employer_talent_balance_mismatch");
      if (state.talent.length === 0) {
        try { await visible(page.getByText("No opt-in talent matches yet.", { exact: true })); } catch { fail("employer_talent_empty_state_missing"); }
      } else {
        const rowLabels = await page.locator('section[aria-label="Opt-in talent"] > ul > li').evaluateAll(elements => elements.map(element => element.getAttribute("aria-label")));
        if (rowLabels.length !== state.talent.length || state.talent.some((row, index) => rowLabels[index] !== row.displayRef)) fail("employer_talent_rows_mismatch");
        for (const row of state.talent) {
          const rowNode = page.locator(`section[aria-label="Opt-in talent"] > ul > li[aria-label="${row.displayRef}"]`);
          let text = "";
          try { text = await rowNode.innerText(); } catch { fail("employer_talent_rows_mismatch"); }
          if (!text.split(/\s+/).includes(row.isUnlocked ? "Unlocked" : "Locked")) fail("employer_talent_status_mismatch");
          if (!row.isUnlocked && await rowNode.getByRole("button", { name: "Send intro request", exact: true }).count() !== 0) fail("employer_talent_intro_offered_before_unlock");
        }
      }
      await capture(page, viewport, "employer", "employer-talent", [page.locator('section[aria-label="Opt-in talent"] > ul > li')]);
      if (isDesktop) {
        summary.employer.numbers.talentBalance = shownTalentBalance;
        summary.employer.numbers.talentRows = state.talent.length;
        const plan = introPlan(state.talent);
        if (plan.action === "empty") {
          summary.employer.intro = { status: "empty", boundary: "no_opted_in_talent", sent: false };
        } else if (plan.action === "refuse_locked") {
          const introReply = await postJson(context, `/api/employer/talent/${encodeURIComponent(plan.displayRef)}/intro`);
          if (introReply.status !== 409) fail("employer_intro_refusal_missing");
          summary.employer.intro = { status: "boundary", boundary: "refused_until_consent", sent: false };
        } else {
          const rowNode = page.locator(`section[aria-label="Opt-in talent"] > ul > li[aria-label="${plan.displayRef}"]`);
          const introButton = rowNode.getByRole("button", { name: "Send intro request", exact: true });
          try { await visible(introButton); } catch { fail("employer_intro_action_missing"); }
          const introWait = page.waitForResponse(response => sameOriginPath(response.url(), `/api/employer/talent/${encodeURIComponent(plan.displayRef)}/intro`) && response.request().method() === "POST", { timeout: TIMEOUT }).catch(() => null);
          await introButton.click();
          const introReply = await introWait;
          if (!introReply) fail("employer_intro_request_failed");
          const introParsed = (introReply.status() === 200 || introReply.status() === 201) ? introResponseSchema.safeParse(await introReply.json().catch(() => null)) : { success: false };
          if (!introParsed.success) fail("employer_intro_request_failed");
          try { await visible(rowNode.getByText(/Intro sent|Intro already sent/).first()); } catch { fail("employer_intro_state_missing"); }
          summary.employer.intro = { status: "sent", boundary: "consented_seeker", sent: true };
          await capture(page, viewport, "employer", "employer-intro-sent");
        }
        const gatePlan = unlockGatePlan(state.talent, state.account.credits);
        if (gatePlan.action === "expect_402") {
          const unlockReply = await postJson(context, `/api/employer/talent/${encodeURIComponent(gatePlan.displayRef)}/unlock`);
          if (unlockReply.status !== 402) fail("employer_unlock_gate_missing");
          const gateParsed = unlockPaymentRequiredSchema.safeParse(unlockReply.body);
          if (!gateParsed.success || gateParsed.data.credits !== state.account.credits) fail("employer_unlock_gate_malformed");
          const afterAccount = await readJson(context, "/api/employer/account");
          const afterParsed = employerAccountResponseSchema.safeParse(afterAccount.body);
          if (afterAccount.status !== 200 || !afterParsed.success || afterParsed.data.account?.credits !== state.account.credits) fail("employer_unlock_balance_changed");
          summary.employer.unlockGate = { status: "verified", reason: "insufficient_refused" };
        } else {
          summary.employer.unlockGate = { status: "verified", reason: gatePlan.reason };
        }
      }

      // /employer/billing — view only. Never click a top-up button; the route handler blocks the purchase.
      const billingAccountWait = waitForGet(page, "/api/employer/account").catch(() => null);
      const billingSpendWait = waitForGet(page, "/api/employer/spend-history").catch(() => null);
      await gotoAndWait(page, "/employer/billing");
      const [billingAccountReply, billingSpendReply] = await Promise.all([billingAccountWait, billingSpendWait]);
      if (!billingAccountReply || !billingSpendReply) fail("employer_billing_unavailable");
      try { await visible(page.getByRole("heading", { name: "Control what you spend.", exact: true })); } catch { fail("employer_billing_missing"); }
      const billing = billingDisplay(state.account);
      let shownBillingBalance = null;
      let shownBudget = null;
      try {
        const balanceLabel = page.getByText("Talent unlock balance", { exact: true });
        await visible(balanceLabel);
        shownBillingBalance = (await balanceLabel.locator("xpath=following-sibling::*[@data-testid='goal-num'][1]").innerText()).trim();
        shownBudget = (await page.getByText(/^Monthly promotion budget: \$/).first().innerText()).trim();
      } catch { fail("employer_billing_missing"); }
      if (shownBillingBalance !== billing.balance) fail("employer_billing_balance_mismatch");
      if (shownBudget !== billing.budget) fail("employer_billing_budget_mismatch");
      try {
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="goal-employer-spend-row"]').length > 0 || document.body.innerText.includes("No spend yet."), { timeout: TIMEOUT });
      } catch { fail("employer_billing_spend_missing"); }
      const shownSpendRows = await page.locator('[data-testid="goal-employer-spend-row"]').count();
      if (shownSpendRows !== state.spend.length) fail("employer_billing_spend_mismatch");
      if (state.spend.length === 0) {
        try { await visible(page.getByText("No spend yet.", { exact: true })); } catch { fail("employer_billing_empty_state_missing"); }
      }
      const shownPacks = await page.locator('[data-testid="goal-employer-topup-pack"]').count();
      if (shownPacks !== 3) fail("employer_billing_packs_mismatch");
      await capture(page, viewport, "employer", "employer-billing");
      if (isDesktop) {
        summary.employer.numbers.spendRows = shownSpendRows;
        summary.employer.numbers.opportunities = state.opportunities.length;
      }

      // /employer/opportunities — the list is the API's own; the sponsor dialog is opened only to read it.
      await gotoAndWait(page, "/employer/opportunities");
      try {
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="goal-employer-opportunity"]').length > 0
          || document.body.innerText.includes("No opportunities yet.") || document.body.innerText.includes("Employer access is required."), { timeout: TIMEOUT });
      } catch { fail("employer_sponsorship_unavailable"); }
      try { await visible(page.getByRole("heading", { name: "Sponsor a role.", exact: true })); } catch { fail("employer_sponsorship_missing"); }
      if (await page.getByText("Employer access is required.", { exact: false }).count()) fail("employer_sponsorship_restricted");
      const shownOpportunities = await page.locator('[data-testid="goal-employer-opportunity"]').count();
      if (shownOpportunities !== state.opportunities.length) fail("employer_sponsorship_rows_mismatch");
      if (state.opportunities.length === 0) {
        try { await visible(page.getByText("No opportunities yet.", { exact: true })); } catch { fail("employer_sponsorship_empty_state_missing"); }
      } else {
        for (const opportunity of state.opportunities) {
          if (await page.getByRole("heading", { name: opportunity.roleTitle, exact: true }).count() === 0) fail("employer_sponsorship_rows_mismatch");
        }
        if (isDesktop) {
          const sponsorButton = page.getByRole("button", { name: /^(Sponsor this role|Extend sponsorship)$/ }).first();
          try { await visible(sponsorButton); } catch { fail("employer_sponsorship_missing"); }
          await sponsorButton.click();
          const dialog = page.getByRole("dialog");
          try { await visible(dialog); } catch { fail("employer_sponsor_dialog_missing"); }
          if (await dialog.locator("button[aria-pressed]").count() !== 2) fail("employer_sponsor_dialog_missing_tiers");
          const closeButton = dialog.getByRole("button", { name: "Close sponsor dialog", exact: true });
          try { await visible(closeButton); } catch { fail("employer_sponsor_dialog_missing"); }
          await closeButton.click();
          try { await dialog.waitFor({ state: "hidden", timeout: TIMEOUT }); } catch { fail("employer_sponsor_dialog_missing"); }
        }
      }
      await capture(page, viewport, "employer", "employer-sponsorship");
    } finally {
      await page.close().catch(() => {});
    }
  };

  const runEmployerPhase = async () => {
    const desktopViewport = VIEWPORTS[0];
    const phoneViewport = VIEWPORTS[1];
    const state = await readEmployerApis(employer);
    await runEmployerTools(employer, desktopViewport, state, true);
    employerPhone = await phoneFor(employer, "employer", employerIdentity, phoneViewport);
    await runEmployerTools(employerPhone, phoneViewport, state, false);
    if (summary.employer.intro.status === "not_started") fail("employer_intro_unaccounted");
    if (summary.employer.unlockGate.status === "not_started") fail("employer_unlock_gate_unaccounted");
    summary.employer.numbers.matched = true;
    summary.employer.status = "verified";
  };

  /* ------------------------------ referrer opening ------------------------------ */

  const readMyOpportunities = async () => {
    const reply = await readJson(referrer, "/api/opportunities/mine");
    if (reply.status !== 200) fail("opening_my_openings_unavailable");
    const parsed = myOpportunitiesResponseSchema.safeParse(reply.body);
    if (!parsed.success) fail("opening_my_openings_malformed");
    return parsed.data.opportunities;
  };
  const openMyOpenings = async (page) => {
    const form = page.locator('[data-skipwait-screen="post-opportunity"]');
    try { await form.waitFor({ state: "visible", timeout: TIMEOUT }); } catch {
      if (await page.locator('[data-skipwait-screen="post-opportunity-access"], [data-skipwait-screen="post-opportunity-step-up"]').count()) fail("referrer_access_unverified");
      fail("opening_form_missing");
    }
    const mineWait = waitForGet(page, "/api/opportunities/mine").catch(() => null);
    await page.getByRole("button", { name: "Your openings", exact: true }).click();
    if (!await mineWait) fail("opening_my_openings_unavailable");
    try { await visible(page.getByRole("heading", { name: "Roles you posted.", exact: true })); } catch { fail("opening_my_openings_unavailable"); }
  };
  const openingRow = (page, roleTitle) => page.locator("article").filter({ has: page.getByRole("heading", { name: roleTitle, exact: true }) });
  const publishOpening = async (page, roleTitle, window) => {
    await gotoAndWait(page, "/post-opportunity");
    try { await page.locator('[data-skipwait-screen="post-opportunity"]').waitFor({ state: "visible", timeout: TIMEOUT }); } catch {
      if (await page.locator('[data-skipwait-screen="post-opportunity-access"], [data-skipwait-screen="post-opportunity-step-up"]').count()) fail("referrer_access_unverified");
      fail("opening_form_missing");
    }
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    const roleInput = page.locator("#goal-opp-role");
    try { await visible(roleInput); } catch { fail("opening_form_missing"); }
    await roleInput.fill(roleTitle);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const locationInput = page.locator("#goal-opp-location");
    try { await visible(locationInput); } catch { fail("opening_form_missing"); }
    await locationInput.fill(state.location);
    await page.locator("#goal-opp-start").fill(window.startLocal);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const endInput = page.locator("#goal-opp-end");
    try { await visible(endInput); } catch { fail("opening_form_missing"); }
    await endInput.fill(window.endLocal);
    const publishWait = page.waitForResponse(response => sameOriginPath(response.url(), "/api/opportunities") && response.request().method() === "POST", { timeout: TIMEOUT }).catch(() => null);
    const publishButton = page.getByRole("button", { name: /Publish privately/ });
    try { await visible(publishButton); } catch { fail("opening_publish_button_missing"); }
    await publishButton.click();
    const reply = await publishWait;
    if (!reply || reply.status() !== 201) fail("opening_publish_failed");
    const parsed = opportunityCreateResponseSchema.safeParse(await reply.json().catch(() => null));
    if (!parsed.success) fail("opening_publish_failed");
    const created = parsed.data.opportunity;
    if (created.roleTitle !== roleTitle) fail("opening_create_mismatch");
    if (normalize(created.companyDomain) !== REVIEWER_DOMAIN) fail("opening_company_unexpected");
    createdOpening = { id: created.id, companyDomain: created.companyDomain };
    try { await visible(page.getByRole("heading", { name: "Your opportunity is live.", exact: true })); } catch { fail("opening_published_ui_missing"); }
    return created;
  };
  const verifyWallListing = async (context, expectPresent) => {
    const reply = await readJson(context, "/api/opportunities");
    if (reply.status !== 200) fail("opening_public_wall_unavailable");
    const parsed = publicOpportunitiesResponseSchema.safeParse(reply.body);
    if (!parsed.success) fail("opening_public_wall_malformed");
    const listed = parsed.data.opportunities.some(row => row.id === createdOpening.id && row.roleTitle === summary.opening.roleTitle && normalize(row.companyDomain) === REVIEWER_DOMAIN && row.kind === "walk_in");
    if (listed !== expectPresent) fail(expectPresent ? "opening_missing_from_public_wall" : "opening_still_on_public_wall");
  };
  const captureWallPage = async (page, viewport) => {
    await gotoAndWait(page, "/wall");
    try { await visible(page.getByText(summary.opening.roleTitle, { exact: true }).first()); } catch { fail("opening_missing_from_wall_page"); }
    await capture(page, viewport, "opening", "opening-wall");
  };
  const verifyMyOpenings = async (page, viewport, expectLive) => {
    const row = openingRow(page, summary.opening.roleTitle);
    try { await row.waitFor({ state: "visible", timeout: TIMEOUT }); } catch { fail("opening_missing_from_my_openings"); }
    if (expectLive) {
      try { await visible(row.getByText(/^Live/).first()); } catch { fail("opening_not_live_in_my_openings"); }
      await capture(page, viewport, "opening", "opening-my-openings-live");
    } else {
      try { await visible(row.getByText("Closed", { exact: true })); } catch { fail("opening_not_closed_in_my_openings"); }
      await capture(page, viewport, "opening", "opening-closed");
    }
  };

  const runOpeningPhase = async () => {
    const desktopViewport = VIEWPORTS[0];
    const phoneViewport = VIEWPORTS[1];
    const desktopPage = await referrer.newPage();
    const phonePage = await referrerPhone.newPage();
    try {
      const roleTitle = qaOpeningTitle(state.runId);
      const window = walkInWindow(now());
      summary.opening.roleTitle = roleTitle;
      // Close our own earlier QA-marked walk-ins so a crashed run cannot fill the 3-open cap.
      const mineBefore = await readMyOpportunities();
      for (const stale of staleQaOpenings(mineBefore)) {
        const closed = await postJson(referrer, `/api/opportunities/${stale.id}/close`);
        if (closed.status === 200) summary.opening.staleClosed += 1;
      }
      const created = await publishOpening(desktopPage, roleTitle, window);
      summary.opening.id = created.id;
      summary.opening.companyDomain = created.companyDomain;
      await capture(desktopPage, desktopViewport, "opening", "opening-published");

      // My openings (desktop).
      await gotoAndWait(desktopPage, "/post-opportunity");
      await openMyOpenings(desktopPage);
      const mineRow = (await readMyOpportunities()).find(row => row.id === created.id);
      if (!mineRow || mineRow.isActive !== true || mineRow.expired !== false) fail("opening_not_live_in_api");
      await verifyMyOpenings(desktopPage, desktopViewport, true);
      summary.opening.myOpenings = true;

      // Public wall (desktop + API) and the company page when the domain has one.
      await verifyWallListing(referrer, true);
      await captureWallPage(desktopPage, desktopViewport);
      summary.opening.wall = true;

      const directoryReply = await readJson(referrer, "/api/companies");
      let company = null;
      if (directoryReply.status === 200) {
        const directoryParsed = directoryResponseSchema.safeParse(directoryReply.body);
        if (directoryParsed.success) company = companyForDomain(directoryParsed.data.companies, created.companyDomain);
      }
      if (!company) {
        // D-536: an unlisted verified domain's live opening gets a factual opening-only page at its derived slug.
        const slug = companySlugFromDomain(created.companyDomain);
        if (slug) {
          const detailReply = await readJson(referrer, `/api/companies/${encodeURIComponent(slug)}`);
          const detailParsed = detailReply.status === 200 ? companyDetailResponseSchema.safeParse(detailReply.body) : { success: false };
          const opportunityReply = await readJson(referrer, `/api/companies/${encodeURIComponent(slug)}/opportunities`);
          const opportunityParsed = opportunityReply.status === 200 ? companyOpportunitiesResponseSchema.safeParse(opportunityReply.body) : { success: false };
          if (detailParsed.success && normalize(detailParsed.data.company.name) === REVIEWER_DOMAIN
            && detailParsed.data.company.domains.some(domain => normalize(domain) === REVIEWER_DOMAIN)
            && opportunityParsed.success && opportunityParsed.data.opportunities.some(row => row.id === created.id && row.roleTitle === roleTitle)) {
            company = { slug: detailParsed.data.company.slug };
          }
        }
      }
      if (!company) {
        summary.opening.companyPage = { status: "blocked", slug: null, blocker: "company_page_unlisted" };
        summary.failureCode ??= "company_page_unlisted";
      } else {
        const slug = company.slug;
        const companyReply = await readJson(referrer, `/api/companies/${encodeURIComponent(slug)}/opportunities`);
        if (companyReply.status !== 200) fail("company_page_unavailable");
        const companyParsed = companyOpportunitiesResponseSchema.safeParse(companyReply.body);
        if (!companyParsed.success) fail("company_page_malformed");
        if (!companyParsed.data.opportunities.some(row => row.id === created.id && row.roleTitle === roleTitle)) fail("opening_missing_from_company_page_api");
        await gotoAndWait(desktopPage, `/explore/${slug}`);
        try { await visible(desktopPage.getByText(roleTitle, { exact: true }).first()); } catch { fail("opening_missing_from_company_page"); }
        await capture(desktopPage, desktopViewport, "opening", "opening-company-page");
        summary.opening.companyPage = { status: "verified", slug };
      }

      // Phone: read-only proof of the same opening in My openings, the wall and (if any) the company page.
      await gotoAndWait(phonePage, "/post-opportunity");
      await openMyOpenings(phonePage);
      await verifyMyOpenings(phonePage, phoneViewport, true);
      await captureWallPage(phonePage, phoneViewport);
      if (summary.opening.companyPage.status === "verified") {
        await gotoAndWait(phonePage, `/explore/${summary.opening.companyPage.slug}`);
        try { await visible(phonePage.getByText(roleTitle, { exact: true }).first()); } catch { fail("opening_missing_from_company_page"); }
        await capture(phonePage, phoneViewport, "opening", "opening-company-page");
      }

      // Close from My openings on desktop, then prove the closed state in the UI and the API.
      await gotoAndWait(desktopPage, "/post-opportunity");
      await openMyOpenings(desktopPage);
      const liveRow = openingRow(desktopPage, roleTitle);
      const closeButton = liveRow.getByRole("button", { name: `Close ${roleTitle}`, exact: true });
      try { await visible(closeButton); } catch { fail("opening_close_action_missing"); }
      const closeWait = desktopPage.waitForResponse(response => sameOriginPath(response.url(), `/api/opportunities/${created.id}/close`) && response.request().method() === "POST", { timeout: TIMEOUT }).catch(() => null);
      await closeButton.click();
      const closeReply = await closeWait;
      if (!closeReply) fail("opening_close_failed");
      const closeParsed = closeReply.status() === 200 ? closeResponseSchema.safeParse(await closeReply.json().catch(() => null)) : { success: false };
      if (!closeParsed.success || closeParsed.data.id !== created.id) fail("opening_close_failed");
      closedOpening = true;
      summary.opening.closed = true;
      try { await visible(openingRow(desktopPage, roleTitle).getByText("Closed", { exact: true })); } catch { fail("opening_not_closed_in_my_openings"); }
      await capture(desktopPage, desktopViewport, "opening", "opening-closed");
      const mineAfter = (await readMyOpportunities()).find(row => row.id === created.id);
      if (!mineAfter || mineAfter.isActive !== false) fail("opening_close_unverified");
      await verifyWallListing(referrer, false);

      await gotoAndWait(phonePage, "/post-opportunity");
      await openMyOpenings(phonePage);
      await verifyMyOpenings(phonePage, phoneViewport, false);

      summary.opening.status = summary.opening.companyPage.status === "blocked" ? "blocked" : "verified";
    } finally {
      await desktopPage.close().catch(() => {});
      await phonePage.close().catch(() => {});
    }
  };

  /* ----------------------------------- run ----------------------------------- */

  const state = { runId: "", location: "" };
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    try {
      employerConfig({ REVIEWER_EMPLOYER_PASSWORD: employerPassword, REVIEWER_REFERRER_PASSWORD: referrerPassword });
    } catch (error) {
      if (error instanceof EmployerQaConfigError) {
        if (error.missing.length) fail("demo_credentials_missing");
        fail("demo_credentials_invalid");
      }
      fail("demo_credentials_missing");
    }
    try {
      state.runId = String(runId || process.env.GITHUB_RUN_ID || "");
      state.location = qaOpeningLocation(state.runId);
    } catch {
      fail("run_id_invalid");
    }
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();

    const employerSession = await signInAndVerify("employer", EMPLOYER_EMAIL, employerPassword, VIEWPORTS[0]);
    employer = employerSession.context;
    employerIdentity = employerSession.identity;
    const referrerSession = await signInAndVerify("referrer", REFERRER_EMAIL, referrerPassword, VIEWPORTS[0]);
    referrer = referrerSession.context;
    referrerPhone = await phoneFor(referrer, "referrer", referrerSession.identity, VIEWPORTS[1]);

    try { await runEmployerPhase(); } catch (error) {
      summary.employer.status = "failed";
      if (error instanceof EmployerQaError) summary.failureCode ??= error.code;
      else summary.failureCode ??= "employer_journey_failed";
    }
    try { await runOpeningPhase(); } catch (error) {
      summary.opening.status = "failed";
      if (error instanceof EmployerQaError) summary.failureCode ??= error.code;
      else summary.failureCode ??= "opening_journey_failed";
    }
  } catch (error) {
    if (error instanceof EmployerQaError) summary.failureCode ??= error.code;
    else summary.failureCode ??= "journey_failed";
  } finally {
    // Never leave a QA-published opening live when a later check failed.
    if (createdOpening && !closedOpening && referrer) {
      try {
        const cleanup = await postJson(referrer, `/api/opportunities/${createdOpening.id}/close`);
        if (cleanup.status === 200) summary.opening.cleanupClosed = true;
        else summary.failureCode ??= "cleanup_failed";
      } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    for (const context of contexts) {
      try { await context.setOffline?.(false); await context.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
    }
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  if (summary.failureCode && !summary.failures.some(value => value.includes(summary.failureCode))) summary.failures.push(summary.failureCode);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(`## Live QA (employer)\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "All required demo employer scenarios passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runEmployerQa({
      employerPassword: process.env.REVIEWER_EMPLOYER_PASSWORD ?? "",
      referrerPassword: process.env.REVIEWER_REFERRER_PASSWORD ?? "",
      runId: process.env.GITHUB_RUN_ID ?? "",
      appendSummary: text => (process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve()),
      setOutput: text => (process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve()),
    });
    console.log(`employer QA: ${result.code ? "FAIL (incomplete evidence)" : "PASS (employer screens, consent boundary and opening journey verified)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Employer QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
