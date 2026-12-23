#!/usr/bin/env node
// D-482/D-486/D-495. Only static proof names and validated release identities leave the runner.
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";
import { missingSecrets, withDevice } from "./liveQaDevices.mjs";
import { requestJourney } from "./liveQaDeviceJourney.mjs";

const stages = ["seeker-sign-in", "seeker-free-quote", "sandbox-request-created", "seeker-my-requests",
  "referrer-sign-in", "referrer-inbox", "referrer-private-preview", "seeker-withdrawal-refund"];
const proof = ok => { if (!ok) throw Error("Missing device evidence"); };

async function read(fetch, path, limit = 1_048_576) {
  const response = await fetch(ORIGIN + path, { signal: AbortSignal.timeout(12_000), redirect: "error",
    credentials: "omit", cache: "no-store", headers: { "Cache-Control": "no-cache" } });
  proof(response.status === 200 && !response.redirected && (!response.url || response.url === ORIGIN + path));
  const chunks = [];
  for await (const bytes of response.body) {
    limit -= bytes.length;
    proof(limit >= 0);
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return path === "/" ? text : JSON.parse(text);
}

async function release(fetch, phase, log) {
  try {
    const health = await read(fetch, "/api/health/ready", 65_536);
    const web = readGitCommitMeta(await read(fetch, "/"));
    proof(health?.ok === true && health.state === "ready" && isSha(health.commitSha) && isSha(web));
    const pair = `web=${web} api=${health.commitSha}`;
    log(`release-${phase} ${pair}`);
    return pair;
  } catch { return null; }
}

// Presence is detail-only. A wall share or copy button cannot certify company sharing.
async function companyPage(fetch) {
  const eligible = async slug => {
    const { company } = await read(fetch, `/api/companies/${slug}`);
    return company?.slug === slug && company.referrerPresence === "none";
  };
  if (await eligible(SANDBOX_COMPANY.slug)) return `/explore/${SANDBOX_COMPANY.slug}`;
  const { companies } = await read(fetch, "/api/companies", 8_388_608);
  const directory = z.array(z.object({ slug: z.string().regex(/^[a-z0-9-]{1,48}$/) })).parse(companies);
  for (const { slug } of directory.slice(0, 8)) {
    if (slug !== SANDBOX_COMPANY.slug && await eligible(slug)) return `/explore/${slug}`;
  }
  throw Error("No eligible company");
}

// GoalButton often uses text rather than aria-label. Mark only an enabled, visible exact match.
const target = "button[data-device-action]";
async function locate(device, names) {
  const name = await device.asyncScript(`
    const [names, done] = arguments, end = Date.now() + 8000;
    function poll() {
      const buttons = [...document.querySelectorAll('button:not(:disabled,[aria-disabled=true],[aria-busy=true])')]
        .filter(b => b.getClientRects().length && getComputedStyle(b).visibility === 'visible' && !b.closest('[inert],[aria-hidden=true]'));
      for (const name of names) {
        const found = buttons.filter(b => (b.getAttribute('aria-label') || b.textContent).trim() === name);
        if (found.length !== 1) continue;
        document.querySelectorAll('[data-device-action]').forEach(b => b.removeAttribute('data-device-action'));
        found[0].setAttribute('data-device-action', '');
        return done(name);
      }
      if (Date.now() >= end) return done(null);
      setTimeout(poll, 150);
    }
    poll();`, names);
  proof(names.includes(name));
  return name;
}

async function companyShare(device, path) {
  await device.go(path);
  await locate(device, ["Share company page"]);
  await device.click(target);
  proof(await device.native("share") !== false);
}

const jobField = '[data-skipwait-screen="ask"] input[type="url"]';
async function jobLink(device, receive) {
  // A tap supplies only the public sandbox URL. The app alone reads the clipboard.
  await device.go("/explore");
  await device.execute(`
    const [url, receive] = arguments, button = document.createElement('button');
    button.type = 'button'; button.id = 'qa-fixture'; button.textContent = 'Prepare test link';
    button.style.cssText = 'position:fixed;inset:40% auto auto 30%;z-index:2147483647';
    button.onclick = async () => {
      try {
        if (receive) await navigator.share({url});
        else { await navigator.clipboard.writeText(url); button.dataset.written = 'yes'; }
      } catch { button.remove(); }
    };
    document.body.append(button);`, SANDBOX_COMPANY.jobUrl, receive);
  await device.click("button#qa-fixture");
  if (receive) {
    proof(await device.native("receive") !== false);
  } else {
    await device.wait('button#qa-fixture[data-written="yes"]');
    await device.go("/ask");
    await device.wait(jobField);
    await locate(device, ["Paste job link"]);
    proof(await device.execute("return location.pathname === '/ask' && document.querySelector(arguments[0])?.value === ''", jobField) === true);
    await device.click(target);
  }
  await device.wait(jobField);
  proof(await device.asyncScript(`
    const [field, url, done] = arguments, end = Date.now() + 8000;
    function poll() {
      const input = document.querySelector(field);
      if (location.pathname === '/ask' && input?.value === url &&
          [...input.labels].some(l => /^Job link( \\(optional\\))?$/.test(l.textContent.trim()))) return done(true);
      if (Date.now() >= end) return done(false);
      setTimeout(poll, 150);
    }
    poll();`, jobField, SANDBOX_COMPANY.jobUrl) === true);
}

async function passkey(device, role) {
  const email = role === "seeker" ? "#seeker-email, #seeker-password-email" : "#goal-otp-referrer-email";
  await device.go(`/sign-in?intent=${role}`);
  await device.wait(email);
  const more = "More ways to sign in";
  const names = ["Use a saved passkey", "Sign in with Face ID / fingerprint", "Sign in with Face ID",
    "Sign in with fingerprint", "Sign in with fingerprint or screen lock"];
  let name = await locate(device, [...names, more]);
  if (name === more) {
    await device.click(target);
    name = await locate(device, names);
  }
  const signedOut = async () => proof(await device.asyncScript(`
    const [email, role, done] = arguments;
    fetch('/api/trpc/auth.me', {mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(8000)})
      .then(async res => {
        const body = await res.json();
        done(res.status === 200 && body?.result?.data?.json === null && location.pathname === '/sign-in' &&
          new URLSearchParams(location.search).get('intent') === role && document.querySelector(email)?.value === '' &&
          !document.querySelector('[role=alert]:not(:empty)'));
      }).catch(() => done(false));`, email, role) === true);
  await signedOut();
  await device.click(target);
  proof(await device.native("passkey") !== false);
  await locate(device, [name]); // returned to the enabled sign-in action after cancellation
  await signedOut();
}

export async function runDevices({ provider = "browserstack", journey, freeConfirmed, env = process.env,
  fetch = globalThis.fetch, openSession = withDevice, requests = requestJourney, log = console.log } = {}) {
  const steps = [];
  const report = (name, ok) => { steps.push({ name, ok }); log(`${name}: ${ok ? "ok" : "FAIL"}`); };
  const refuse = name => { report(name, false); return { code: 1, steps }; };
  if (env?.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF !== "refs/heads/main" || freeConfirmed !== "true" ||
      !["browserstack", "lambdatest"].includes(provider) || !["requests", "native", "passkeys", "all"].includes(journey)) {
    return refuse("Manual main dispatch, supported provider and journey, and confirmed free entitlement required");
  }
  const missing = missingSecrets(provider, env);
  if (missing.length) return refuse(`Missing or invalid secrets: ${missing.join(", ")}`);
  const before = await release(fetch, "before", log);
  if (!before) return refuse("release-before");
  const selected = mode => journey === "all" || journey === mode;
  for (const platform of ["android", "ios"]) {
    const label = platform === "android" ? "android Chrome" : "ios Safari";
    const session = work => openSession({ provider, platform, env }, work);
    const check = async (name, run) => {
      let completed = false, ok = false;
      try {
        await run(work => session(async device => {
          const result = await work(device);
          completed = true;
          return result;
        }));
        ok = completed; // only after the last session closed successfully
      } catch { /* Provider and browser errors may contain private fields. */ }
      report(`${label} ${name}`, ok);
    };
    if (selected("requests")) await check("requests", async session => {
      let next = 0;
      const record = step => {
        proof(next < stages.length && step === stages[next]);
        report(`${label} requests ${stages[next++]}`, true);
      };
      await requests({ session, env, record });
      proof(next === stages.length);
    });
    if (selected("native")) {
      await check("share-company", async session => {
        const path = await companyPage(fetch);
        await session(device => companyShare(device, path));
      });
      await check("paste-job-link", session => session(device => jobLink(device, false)));
      if (platform === "android") await check("receive-job-link (requires installed SkipWait)", session => session(device => jobLink(device, true)));
    }
    if (selected("passkeys")) for (const role of ["seeker", "referrer"]) {
      await check(`${role}-passkey-prompt-and-recovery`, session => session(device => passkey(device, role)));
    }
  }
  report("release-stable", before === await release(fetch, "after", log));
  return { code: steps.every(step => step.ok) ? 0 : 1, steps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [provider, journey, freeConfirmed] = process.argv.slice(2);
  try { process.exitCode = (await runDevices({ provider, journey, freeConfirmed })).code; }
  catch { console.error("Device QA failed without complete evidence"); process.exitCode = 1; }
}
