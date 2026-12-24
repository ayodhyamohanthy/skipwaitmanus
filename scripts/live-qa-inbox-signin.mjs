#!/usr/bin/env node
// QA-test-inbox-signin (D-516, packet §4.2.2): focused manual-dispatch Live QA proof for the two fixed D-393
// reviewer accounts. It fails closed before any send without protected TESTMAIL_API_KEY/TESTMAIL_NAMESPACE, valid
// formats, both fixed-account readiness checks and stable exact API/web release identities. It drives the real
// sign-in UI and endpoints at 1280 and 390, reads only new messages for the exact deterministic role tag, holds the
// code/link challenge in memory, and proves code/link success, resend cooldown, an older live code, replay refusal,
// wrong-role/address/sink negatives and own destination. Only a redacted summary and redacted captures are saved.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  CANONICAL_ORIGIN,
  CAPTURE_DIR,
  FIXED_ACCOUNTS,
  INBOX_CLOCK_SKEW_MS,
  INBOX_LIMIT,
  INBOX_POLL_INTERVAL_MS,
  INBOX_POLL_TIMEOUT_MS,
  INBOX_WINDOW_MS,
  JOURNEY_PLAN,
  OTP_RESEND_COOLDOWN_SECONDS,
  RESEND_CELL_SEND_LIMIT,
  ROLES,
  SEND_WINDOW_LIMIT,
  SUMMARY_PATH,
  InboxProviderError,
  buildMailboxQuery,
  completeJourneyClocks,
  createSendClock,
  inboxSigninConfig,
  maskSecrets,
  parseMailboxResponse,
  pollForChallenge,
  redactSummary,
  sendWindowWaitMs,
  sinkAddress,
} from "./liveQaInboxSignin.mjs";

const ORIGIN = CANONICAL_ORIGIN;
const TIMEOUT = 30_000;
const MAX_RATE_LIMIT_WAIT_MS = 11 * 60 * 1000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };

const iso = value => new Date(value).toISOString();
const trpcJson = body => {
  const one = Array.isArray(body) ? body[0] : body;
  const data = one?.result?.data;
  return data && typeof data === "object" && "json" in data ? data.json : data ?? null;
};

async function defaultFetchText(url) {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  if (response.status !== 200) throw new Error("http");
  return response.text();
}

async function releaseOf(fetchText) {
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    const web = readGitCommitMeta(await fetchText(`${ORIGIN}/`));
    if (health?.ok === true && health.state === "ready" && isSha(health.commitSha) && isSha(web)) {
      return { api: health.commitSha, web };
    }
  } catch { /* Unknown release identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

async function snapshotSeenIds({ config, role, fetchImpl, nowMs }) {
  const account = FIXED_ACCOUNTS[role];
  const sink = sinkAddress(config.namespace, role);
  const timestampTo = nowMs();
  const url = buildMailboxQuery({
    config,
    role,
    timestampFrom: timestampTo - INBOX_WINDOW_MS,
    timestampTo,
    limit: INBOX_LIMIT,
  });
  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json" }, redirect: "error" });
  } catch {
    throw new InboxProviderError("unavailable");
  }
  if (!response || response.ok !== true) throw new InboxProviderError("http");
  const parsed = parseMailboxResponse(await response.text());
  const ids = new Set();
  for (const email of parsed.emails) {
    if (email.tag !== undefined && email.tag !== account.tag) throw new InboxProviderError("wrong_role");
    if (email.to !== sink) throw new InboxProviderError("wrong_recipient");
    ids.add(email.id);
  }
  return ids;
}

/** Mask every supplied value in the DOM and inputs before a screenshot can show a code, email or link. */
async function redactPageForCapture(page, secrets) {
  await page.evaluate(values => {
    const clean = input => {
      let text = String(input ?? "");
      for (const value of [...values].sort((a, b) => b.length - a.length)) {
        if (value) text = text.split(value).join("[redacted]");
      }
      return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
    };
    for (const element of document.querySelectorAll("input, textarea")) {
      if (!element.value) continue;
      element.value = /^\d{6}$/.test(element.value) ? "••••••" : clean(element.value);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const next = clean(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const attribute of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value) element.setAttribute(attribute, clean(value));
      }
    }
  }, secrets).catch(() => {});
}

async function capture(page, { outDir, role, viewport, pathKind, step, secrets, makeDir }) {
  const name = `${role}-${viewport.label}-${pathKind}-${viewport.width}-${step}.png`;
  await makeDir(outDir, { recursive: true });
  await redactPageForCapture(page, secrets);
  await page.screenshot({ path: path.join(outDir, name), fullPage: true, timeout: TIMEOUT }).catch(() => {});
  return name;
}

const parseRetryAfter = response => {
  const header = Number(response.headers?.()?.["retry-after"] ?? response.headers?.()?.["Retry-After"]);
  if (Number.isFinite(header) && header > 0 && header <= 3600) return Math.ceil(header);
  return null;
};

async function readJson(response) {
  return response.json().catch(() => null);
}

async function waitUntilAllowed({ getNowMs, sleep, notBeforeMs }) {
  const waitMs = notBeforeMs - getNowMs();
  if (waitMs > 0) await sleep(waitMs);
}

/**
 * The server's 30 s resend cooldown is a fixed calendar bucket (`floor(now / window) * window`). Sending near the
 * end of a bucket would let an immediate cooldown probe land in the next bucket and be accepted. Start the first
 * send of the resend cell just after a bucket boundary, leaving the whole window for the probe.
 */
async function alignToFreshBucket({ getNowMs, sleep, windowMs }) {
  const remainingMs = windowMs - (getNowMs() % windowMs);
  if (remainingMs < 20_000) await sleep(remainingMs + 500);
}

/** Click the sign-in email form and wait for its send response; a bounded explicit Retry-After wait retries once. */
async function submitEmailForCode({ page, account, getNowMs, sleep, redact, attempt = 0 }) {
  const responsePromise = page.waitForResponse(response =>
    response.request().method() === "POST" && new URL(response.url()).pathname === account.sendPath,
  { timeout: TIMEOUT }).catch(() => null);
  const startedAt = getNowMs();
  const sendButton = account.role === "seeker"
    ? page.getByRole("button", { name: "Email me a sign-in link", exact: true })
    : page.getByRole("button", { name: /^Send (?:sign-in code|my code)$/ });
  await sendButton.click({ timeout: TIMEOUT });
  const response = await responsePromise;
  const endedAt = getNowMs();
  if (!response) throw new InboxProviderError("send_response_lost");
  const status = response.status();
  const body = await response.json().catch(() => null);
  if (status === 200 && body?.sent === true) return { status, requestStartedAt: startedAt, requestEndedAt: endedAt };
  if (status === 429) {
    const waitSeconds = Number(body?.retryAfterSeconds) > 0 ? Math.ceil(Number(body.retryAfterSeconds)) : parseRetryAfter(response);
    if (waitSeconds && waitSeconds * 1000 <= MAX_RATE_LIMIT_WAIT_MS) {
      redact(`send rate limited; waiting ${waitSeconds}s as answered by the server`);
      await sleep(waitSeconds * 1000 + 1000);
      if (attempt === 0) return submitEmailForCode({ page, account, getNowMs, sleep, redact, attempt: 1 });
    }
    throw new InboxProviderError("send_rate_limited");
  }
  if (status === 503) throw new InboxProviderError("not_configured");
  throw new InboxProviderError(status === 502 ? "provider_failed" : "send_failed");
}

async function apiSendCode({ context, account, redact, sleep, getNowMs }) {
  let last;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await context.request.post(`${ORIGIN}${account.sendPath}`, {
      ...options,
      data: { email: account.email },
      headers: { Origin: ORIGIN },
    });
    const status = response.status();
    const body = await readJson(response);
    last = { status, body, response };
    if (status === 200 && body?.sent === true) return last;
    if (status === 429) {
      const waitSeconds = Number(body?.retryAfterSeconds) > 0 ? Math.ceil(Number(body.retryAfterSeconds)) : parseRetryAfter(response);
      if (attempt === 0 && waitSeconds && waitSeconds * 1000 <= MAX_RATE_LIMIT_WAIT_MS) {
        redact(`resend rate limited; waiting ${waitSeconds}s as answered by the server`);
        await sleep(waitSeconds * 1000 + 1000);
        continue;
      }
      return last;
    }
    return last;
  }
  return last;
}

async function verifyEmail(context, account) {
  const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
  if (response.status() !== 200) return false;
  const me = trpcJson(await readJson(response));
  return typeof me?.email === "string" && me.email.trim().toLowerCase() === account.email;
}

async function completeSignIn(page, account, redact) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    let pathname = "/";
    try { pathname = new URL(page.url()).pathname; } catch { /* about:blank */ }
    if (pathname === account.destination) return true;
    const notNow = page.getByRole("button", { name: "Not now", exact: true });
    if (await notNow.first().isVisible().catch(() => false)) {
      await notNow.first().click({ timeout: 5_000 }).catch(() => {});
    }
    const continueButton = page.getByRole("button", { name: "Continue", exact: true });
    if (pathname === "/sign-in" && await continueButton.first().isVisible().catch(() => false)) {
      await continueButton.first().click({ timeout: 5_000 }).catch(() => {});
    }
    await page.waitForTimeout(250);
  }
  redact("sign-in did not reach the expected destination");
  return false;
}

async function assertNoSession(context) {
  const cookies = await context.cookies(ORIGIN).catch(() => []);
  const hasSessionCookie = cookies.some(cookie => cookie.name === "app_session_id" && typeof cookie.value === "string" && cookie.value.length > 0);
  if (hasSessionCookie) return false;
  const response = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
  if (response.status() !== 200) return true;
  const me = trpcJson(await readJson(response));
  return !me || !me.email;
}

async function checkNegativeVerify({ browser, viewport, account, challenge, sink, redact }) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
  try {
    const post = async (pathname, email) => {
      const response = await context.request.post(`${ORIGIN}${pathname}`, {
        ...options,
        data: { email, code: challenge.code },
        headers: { Origin: ORIGIN },
      });
      return response.status();
    };
    const other = accountForOther(account.role);
    // Wrong role is the other fixed account's address offered this role's code on this role's verify route:
    // the code belongs to a different address, so the server refuses before any identity work.
    const wrongRoleStatus = await post(account.verifyPath, other.email);
    const sinkStatus = await post(account.verifyPath, sink);
    const ok = ![200, 201].includes(wrongRoleStatus) && ![200, 201].includes(sinkStatus)
      && await assertNoSession(context);
    if (!ok) redact("wrong-role or sink negative verify was not refused");
    return { ok, wrongRoleStatus, sinkStatus };
  } finally {
    await context.close().catch(() => {});
  }
}

const accountForOther = role => FIXED_ACCOUNTS[role === "seeker" ? "referrer" : "seeker"];

async function checkReplay({ browser, viewport, account, challenge, redact }) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
  try {
    const response = await context.request.post(`${ORIGIN}${account.verifyPath}`, {
      ...options,
      data: { email: account.email, code: challenge.code },
      headers: { Origin: ORIGIN },
    });
    const status = response.status();
    const ok = ![200, 201].includes(status) && await assertNoSession(context);
    if (!ok) redact("spent code replay was not refused");
    return { ok, status };
  } finally {
    await context.close().catch(() => {});
  }
}

/** Full focused proof; exported for deterministic orchestration tests with injected browser/fetch/clock. */
export async function runInboxSigninQa({
  env = process.env,
  launch,
  fetchText = defaultFetchText,
  fetchImpl = fetch,
  outDir = CAPTURE_DIR,
  nowMs = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
  log = console.log,
} = {}) {
  const startedAt = nowMs();
  const summary = {
    ok: false,
    startedAt: iso(startedAt),
    finishedAt: null,
    release: { api: null, web: null, stable: false },
    failureCode: null,
    roles: [],
  };
  const sensitive = [];
  const redact = text => maskSecrets(text, sensitive);
  const sendStarts = [];
  // Pace sends inside the server's five-per-ten-minute fixed windows: a resend cell also needs its cooldown probe to
  // land inside that window, so it starts only while three sends are spent (one send and one probe still fit).
  const waitForSendWindow = async limit => {
    while (true) {
      const waitMs = sendWindowWaitMs({ nowMs: nowMs(), sendStarts, limit });
      if (waitMs <= 0) return;
      log(redact(`send window full; waiting ${Math.ceil(waitMs / 1000)}s for the next ten-minute window`));
      await sleep(waitMs);
    }
  };
  const writeSummary = async () => {
    summary.finishedAt = iso(nowMs());
    const redacted = redactSummary(summary);
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), `${JSON.stringify(redacted, null, 2)}\n`);
    return redacted;
  };
  const fail = code => {
    summary.failureCode ??= code;
    throw new Error(code);
  };
  let browser;
  try {
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    let config;
    try {
      config = inboxSigninConfig(env);
    } catch (error) {
      const missing = Array.isArray(error?.missing) ? error.missing : [];
      const invalid = Array.isArray(error?.invalid) ? error.invalid : [];
      if (missing.length) log(`inbox-signin: missing required names: ${missing.join(", ")}`);
      if (invalid.length) log(`inbox-signin: invalid configuration names: ${invalid.join(", ")}`);
      fail(invalid.length ? "invalid_config" : "missing_secrets");
    }
    const passwords = {
      seeker: String(env.REVIEWER_SEEKER_PASSWORD ?? ""),
      referrer: String(env.REVIEWER_REFERRER_PASSWORD ?? ""),
    };
    if (!passwords.seeker || !passwords.referrer) fail("demo_credentials_missing");
    const sinkFor = role => sinkAddress(config.namespace, role);
    sensitive.push(
      config.apiKey,
      config.namespace,
      passwords.seeker,
      passwords.referrer,
      FIXED_ACCOUNTS.seeker.email,
      FIXED_ACCOUNTS.referrer.email,
      sinkFor("seeker"),
      sinkFor("referrer"),
    );
    summary.release = await releaseOf(fetchText);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    if (typeof launch !== "function") fail("browser_unavailable");
    browser = await launch();
    for (const role of ROLES) {
      const account = FIXED_ACCOUNTS[role];
      const roleSummary = { role, ready: false, journeys: [], problems: [] };
      summary.roles.push(roleSummary);
      const sink = sinkFor(role);
      // Initial fixed-account readiness uses the protected reviewer password only; it is never OTP proof.
      const readyContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      try {
        const signIn = await readyContext.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, {
          ...options,
          data: { email: account.email, password: passwords[role] },
        });
        if (signIn.status() !== 200) fail("demo_account_unavailable");
        if (!(await verifyEmail(readyContext, account))) fail("demo_identity_unverified");
        roleSummary.ready = true;
      } finally {
        await readyContext.close().catch(() => {});
      }
      let seenIds;
      try {
        seenIds = await snapshotSeenIds({ config, role, fetchImpl, nowMs });
      } catch (error) {
        fail(error instanceof InboxProviderError ? error.reason : "inbox_unavailable");
      }
      for (const cell of JOURNEY_PLAN) {
        const viewport = { label: cell.label, width: cell.viewport, height: cell.viewport === 390 ? 844 : 900 };
        const journey = {
          role,
          viewport: cell.viewport,
          path: cell.path,
          pass: false,
          captures: [],
          steps: [],
          clocks: [],
          counts: { sends: 0, inbox: 0, replays: 0, negative: 0 },
          problems: [],
        };
        roleSummary.journeys.push(journey);
        const step = (name, pass, status = null, reason = null) => {
          journey.steps.push({ name, pass, status, elapsedMs: 0, at: iso(nowMs()), reason });
        };
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, serviceWorkers: "block" });
        try {
          await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ } });
          const page = await context.newPage();
          const response = await page.goto(`${ORIGIN}${account.signInPath}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
          if (response?.status() !== 200) fail("sign_in_page_unavailable");
          journey.captures.push(await capture(page, { outDir, role, viewport, pathKind: cell.path, step: "start", secrets: sensitive, makeDir }));
          await page.locator(`#${account.emailFieldId}`).fill(account.email, { timeout: TIMEOUT });
          await waitForSendWindow(cell.needsResend ? RESEND_CELL_SEND_LIMIT : SEND_WINDOW_LIMIT);
          if (cell.needsResend) await alignToFreshBucket({ getNowMs: nowMs, sleep, windowMs: OTP_RESEND_COOLDOWN_SECONDS * 1000 });
          const sent = await submitEmailForCode({ page, account, getNowMs: nowMs, sleep, redact });
          sendStarts.push(sent.requestStartedAt);
          const sendClock = createSendClock({
            requestStartedAt: iso(sent.requestStartedAt),
            requestEndedAt: iso(sent.requestEndedAt),
          });
          journey.clocks.push(sendClock);
          journey.counts.sends += 1;
          step("send", true, sent.status);
          let resendNotBeforeMs = null;
          if (cell.needsResend) {
            // An immediate resend in the same fresh 30 s bucket proves the cooldown without spending a send.
            const probeResponse = await context.request.post(`${ORIGIN}${account.sendPath}`, {
              ...options,
              data: { email: account.email },
              headers: { Origin: ORIGIN },
            });
            const probeStatus = probeResponse.status();
            const probeBody = await readJson(probeResponse);
            const waitSeconds = Number(probeBody?.retryAfterSeconds);
            step("resend-cooldown", probeStatus === 429 && waitSeconds > 0 && waitSeconds <= OTP_RESEND_COOLDOWN_SECONDS + 1, probeStatus, probeStatus === 429 ? null : "cooldown_missing");
            if (probeStatus !== 429 || !(waitSeconds > 0)) fail("cooldown_missing");
            resendNotBeforeMs = nowMs() + waitSeconds * 1000 + 1000;
          }
          if (cell.path === "code") {
            await page.locator(`#${account.codeFieldId}`).waitFor({ state: "visible", timeout: TIMEOUT });
          }
          journey.captures.push(await capture(page, { outDir, role, viewport, pathKind: cell.path, step: "sent", secrets: sensitive, makeDir }));
          let polled;
          try {
            polled = await pollForChallenge({
              config,
              role,
              startedAt: sent.requestStartedAt,
              endedAt: sent.requestEndedAt + INBOX_POLL_TIMEOUT_MS,
              seenIds,
              fetchImpl,
              nowMs,
              sleep,
              timeoutMs: INBOX_POLL_TIMEOUT_MS,
              pollMs: INBOX_POLL_INTERVAL_MS,
              clockSkewMs: INBOX_CLOCK_SKEW_MS,
            });
          } catch (error) {
            step("inbox", false, null, error instanceof InboxProviderError ? error.reason : error?.reason ?? "inbox_timeout");
            fail(error instanceof InboxProviderError ? error.reason : error?.reason ?? "inbox_timeout");
          }
          seenIds.add(polled.challenge.messageId);
          sensitive.push(polled.challenge.code, polled.challenge.link);
          journey.counts.inbox += 1;
          sendClock.inboxReceivedAt = polled.challenge.inboxReceivedAt;
          step("inbox", true);
          let challenge = polled.challenge;
          let resentChallenge = null;
          if (cell.needsResend) {
            await waitUntilAllowed({ getNowMs: nowMs, sleep, notBeforeMs: resendNotBeforeMs });
            await waitForSendWindow(SEND_WINDOW_LIMIT);
            const resendStartedAt = nowMs();
            const resend = await apiSendCode({ context, account, redact, sleep, getNowMs: nowMs });
            const resendEndedAt = nowMs();
            if (resend.status !== 200 || resend.body?.sent !== true) {
              step("resend-sent", false, resend.status, resend.status === 429 ? "rate_limited" : "send_failed");
              fail(resend.status === 429 ? "rate_limited" : "send_failed");
            }
            sendStarts.push(resendStartedAt);
            const resendClock = createSendClock({
              requestStartedAt: iso(resendStartedAt),
              requestEndedAt: iso(resendEndedAt),
            });
            journey.clocks.push(resendClock);
            journey.counts.sends += 1;
            let resent;
            try {
              resent = await pollForChallenge({
                config,
                role,
                startedAt: resendStartedAt,
                endedAt: resendEndedAt + INBOX_POLL_TIMEOUT_MS,
                seenIds,
                fetchImpl,
                nowMs,
                sleep,
                timeoutMs: INBOX_POLL_TIMEOUT_MS,
                pollMs: INBOX_POLL_INTERVAL_MS,
                clockSkewMs: INBOX_CLOCK_SKEW_MS,
              });
            } catch (error) {
              fail(error instanceof InboxProviderError ? error.reason : "inbox_timeout");
            }
            seenIds.add(resent.challenge.messageId);
            sensitive.push(resent.challenge.code, resent.challenge.link);
            journey.counts.inbox += 1;
            resendClock.inboxReceivedAt = resent.challenge.inboxReceivedAt;
            step("resend-sent", true, 200);
            // The older of the two live codes or links must still work after resend; success consumes both.
            resentChallenge = resent.challenge;
            // Negatives run while the older code is live; they must refuse and leave a session absent.
            const negatives = await checkNegativeVerify({ browser, viewport, account, challenge, sink, redact });
            journey.counts.negative += 2;
            step("wrong-role-and-sink-refused", negatives.ok, null, negatives.ok ? null : "negative_not_refused");
            if (!negatives.ok) fail("negative_not_refused");
          }
          if (cell.path === "code") {
            await page.locator(`#${account.codeFieldId}`).fill(challenge.code, { timeout: TIMEOUT });
            const button = account.role === "seeker"
              ? page.locator('[data-testid="seeker-email-code"]').getByRole("button", { name: "Sign in", exact: true })
              : page.locator('[data-testid="referrer-work-email-otp"]').getByRole("button", { name: /Verify.*sign in/i });
            await button.click({ timeout: TIMEOUT });
            step("code-submitted", true);
          } else {
            await page.goto(challenge.link, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
            await page.locator('[data-testid="email-link-confirm"]').waitFor({ state: "visible", timeout: TIMEOUT });
            journey.captures.push(await capture(page, { outDir, role, viewport, pathKind: cell.path, step: "confirm", secrets: sensitive, makeDir }));
            await page.locator('[data-testid="email-link-confirm"]').getByRole("button", { name: "Sign in", exact: true }).click({ timeout: TIMEOUT });
            step("link-confirmed", true);
          }
          const atDestination = await completeSignIn(page, account, redact);
          if (!atDestination) fail("destination_mismatch");
          const identityOk = await verifyEmail(context, account);
          const cookies = await context.cookies(ORIGIN).catch(() => []);
          const hasSession = cookies.some(cookie => cookie.name === "app_session_id" && cookie.value.length > 0);
          step("authenticated", identityOk && hasSession, 200, identityOk && hasSession ? null : "identity_unverified");
          if (!identityOk || !hasSession) fail("identity_unverified");
          completeJourneyClocks(journey.clocks, iso(nowMs()));
          journey.captures.push(await capture(page, { outDir, role, viewport, pathKind: cell.path, step: "destination", secrets: sensitive, makeDir }));
          if (cell.needsResend) {
            // Replay refusal for the spent code or link and for the still-live one from the resend: success consumed all live codes or links.
            const replayA = await checkReplay({ browser, viewport, account, challenge, redact });
            const replayB = await checkReplay({ browser, viewport, account, challenge: resentChallenge, redact });
            journey.counts.replays += 2;
            const replayOk = replayA.ok && replayB.ok;
            step("replays-refused", replayOk, null, replayOk ? null : "replay_not_refused");
            if (!replayOk) fail("replay_not_refused");
          }
          journey.pass = true;
        } catch (error) {
          const code = typeof error?.message === "string" && /^[a-z0-9_:-]+$/i.test(error.message) ? error.message : "journey_failed";
          journey.steps.push({ name: "stopped", pass: false, status: null, elapsedMs: 0, at: iso(nowMs()), reason: code });
          journey.pass = false;
          if (!summary.failureCode) summary.failureCode = code;
          throw error;
        } finally {
          await context.close().catch(() => {});
        }
      }
    }
    summary.ok = summary.roles.length === ROLES.length && summary.roles.every(role => role.ready && role.journeys.length === JOURNEY_PLAN.length && role.journeys.every(journey => journey.pass));
  } catch (error) {
    summary.ok = false;
    if (!summary.failureCode) {
      const message = typeof error?.message === "string" ? error.message : "";
      summary.failureCode = /^[a-z0-9_:-]+$/i.test(message) ? message : "inbox_signin_failed";
    }
  } finally {
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  const before = summary.release.api && summary.release.web ? { ...summary.release } : null;
  if (before) {
    const after = await releaseOf(fetchText);
    summary.release.stable = after.api === before.api && after.web === before.web;
    if (!summary.release.stable) {
      summary.failureCode ??= "release_drift";
      summary.ok = false;
    }
  }
  const redacted = await writeSummary();
  const lines = redacted.roles.flatMap(role => role.journeys.map(journey =>
    `| ${journal(role.role)} | ${journey.path} | ${journey.viewport} | ${journey.pass ? "pass" : "FAIL"} | ${journey.captures.length} |`));
  const report = [
    `## Focused inbox sign-in proof (${ORIGIN})`,
    "",
    `API ${redacted.release.api ?? "unknown"}; web ${redacted.release.web ?? "unknown"}; stable ${redacted.release.stable}; result ${redacted.ok ? "pass" : `FAILED (${redacted.failureCode ?? "unknown"})`}.`,
    "",
    "| Role | Path | Viewport | Result | Captures |",
    "|---|---|---|---|---|",
    ...lines,
    "",
    "Only redacted summaries and captures are retained. Missing secrets, binding, transport activation, inbox arrival or captures stay unverified; this proof never marks the wider inbox row done.",
    "",
  ].join("\n");
  await appendSummary(report);
  if (redacted.release.web) await setOutput(`web_sha=${redacted.release.web}`);
  log(redact(report));
  return { code: redacted.ok ? 0 : 1, summary: redacted };
}

const journal = value => (value === "seeker" || value === "referrer" ? value : "unknown");

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = CAPTURE_DIR;
  const logLine = line => console.log(maskSecrets(line, Object.values(process.env).filter(value => typeof value === "string" && value.length >= 8)));
  const { chromium } = await import("playwright");
  const result = await runInboxSigninQa({
    env: process.env,
    launch: () => chromium.launch(),
    outDir,
    appendSummary: async text => {
      if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
    },
    setOutput: async line => {
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${line}\n`);
    },
    log: logLine,
  }).catch(error => {
    // Never print the error object: a network failure can carry a key-bearing URL or response body.
    const code = typeof error?.message === "string" && /^[a-z0-9_:-]+$/i.test(error.message) ? error.message : "inbox_signin_failed";
    console.log(`inbox-signin: FAILED (${code})`);
    return { code: 1 };
  });
  process.exitCommit = result.code;
  process.exitCode = result.code;
}
