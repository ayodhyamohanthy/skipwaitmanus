// QA-test-inbox (D-482, packet §4.2): Live QA reads the D-393 sandbox seeker's real emails through the
// testmail.app JSON API and proves each step arrived once with the right link. This file holds the pure
// contracts and the CLI entry point (the row owns one script). Nothing here prints or stores a body, link,
// code or address: summaries carry only step ids, counts, verdicts and closed reason codes (D-060).
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const TESTMAIL_ENDPOINT = "https://api.testmail.app/api/json";
export const CANONICAL_ORIGIN = "https://skipwait.me";
export const CANONICAL_HOST = "skipwait.me";
export const INBOX_WINDOW_MS = 30 * 60 * 1000;
export const INBOX_LIMIT = 100;
export const SUMMARY_PATH = "live-qa/inbox/summary.json";

/**
 * The four steps the packet asks to prove. The sign-in descriptor is taken from the shipped email
 * (`signInEmailMessage` / `emailSignInLink`); export, referred and digest match the shipped senders:
 * FIRSTVISIT-email-steps-release (D-619) requires the Referred email to carry one direct
 * `/conversation/:id` link with referral-only words and the daily digest to carry only `/messages`.
 */
export const INBOX_STEPS = Object.freeze([
  Object.freeze({
    id: "signin",
    subjectPattern: /^\d{6} is your skipwait\.me sign-in code$/i,
    link: Object.freeze({ host: CANONICAL_HOST, pathPrefix: "/sign-in", fragment: "email-link" }),
  }),
  Object.freeze({
    id: "export",
    subjectPattern: /data export|export is ready/i,
    link: Object.freeze({ host: CANONICAL_HOST }),
  }),
  Object.freeze({
    id: "referred",
    subjectPattern: /referred/i,
    link: Object.freeze({ host: CANONICAL_HOST, pathPrefix: "/conversation/" }),
    forbidPattern: /\bcredit(s)?\b|\bask(s|ed)?\b/i,
  }),
  Object.freeze({
    id: "digest",
    subjectPattern: /^You have \d+ unread messages? on SkipWait$/i,
    link: Object.freeze({ host: CANONICAL_HOST, pathPrefix: "/messages" }),
    forbidPattern: /\bcredit(s)?\b|\bask(s|ed)?\b/i,
  }),
]);

export class InboxConfigError extends Error {
  constructor(missing) {
    super("Inbox secrets are missing");
    this.name = "InboxConfigError";
    this.missing = missing;
  }
}

export class InboxProviderError extends Error {
  constructor(reason) {
    super(`Inbox read failed: ${reason}`);
    this.name = "InboxProviderError";
    this.reason = reason;
  }
}

/** Blank counts as missing. A missing secret stops the run before any provider contact. */
export function inboxCredentials(env = {}) {
  const apiKey = String(env.TESTMAIL_API_KEY ?? "").trim();
  const namespace = String(env.TESTMAIL_NAMESPACE ?? "").trim();
  const missing = [];
  if (!apiKey) missing.push("TESTMAIL_API_KEY");
  if (!namespace) missing.push("TESTMAIL_NAMESPACE");
  if (missing.length) throw new InboxConfigError(missing);
  const tag = String(env.LIVE_QA_INBOX_TAG ?? "").trim() || "qa-inbox";
  return { apiKey, namespace, tag };
}

export function buildInboxUrl({ apiKey, namespace, tag, timestampFrom, limit }) {
  if (!Number.isSafeInteger(timestampFrom)) throw new RangeError("timestampFrom must be an integer");
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 100) throw new RangeError("limit must be 0..100");
  const url = new URL(TESTMAIL_ENDPOINT);
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("namespace", namespace);
  if (tag) url.searchParams.set("tag", tag);
  url.searchParams.set("timestamp_from", String(timestampFrom));
  url.searchParams.set("limit", String(limit));
  // The returned URL holds the API key: callers must never log it or put it in an artifact.
  return url.toString();
}

/** Validate the provider boundary strictly; the provider's own message is never repeated. */
export function parseInboxResponse(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new InboxProviderError("bad_json");
  }
  if (!body || typeof body !== "object") throw new InboxProviderError("bad_shape");
  if (body.result === "fail") throw new InboxProviderError("provider_rejected");
  if (body.result !== "success") throw new InboxProviderError("bad_shape");
  if (!Number.isSafeInteger(body.count) || body.count < 0 || !Array.isArray(body.emails)) throw new InboxProviderError("bad_shape");
  const emails = body.emails.map(item => {
    if (!item || typeof item.subject !== "string") throw new InboxProviderError("bad_shape");
    if (item.text !== undefined && typeof item.text !== "string") throw new InboxProviderError("bad_shape");
    if (item.html !== undefined && typeof item.html !== "string") throw new InboxProviderError("bad_shape");
    return {
      subject: item.subject,
      text: typeof item.text === "string" ? item.text : "",
      html: typeof item.html === "string" ? item.html : "",
    };
  });
  return { count: body.count, emails };
}

const extractLinks = email => {
  const found = `${email.text}\n${email.html}`.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [];
  return found.map(raw => {
    try {
      return new URL(raw);
    } catch {
      return null;
    }
  }).filter(Boolean);
};

/** Exactly one matching email (D-060), with every embedded link on the canonical https origin. */
export function verifyStep(emails, step) {
  const problems = [];
  const matches = (emails ?? []).filter(item => step.subjectPattern.test(item.subject));
  if (matches.length === 0) problems.push("missing");
  else if (matches.length > 1) problems.push("duplicate");
  else {
    const body = `${matches[0].text}\n${matches[0].html}`;
    if (step.forbidPattern && step.forbidPattern.test(body)) problems.push("unsafe_copy");
    const links = extractLinks(matches[0]);
    if (links.length === 0) problems.push("no_canonical_link");
    else {
      if (links.some(link => link.protocol !== "https:")) problems.push("insecure_link");
      if (links.some(link => link.hostname !== step.link.host)) problems.push("wrong_host");
      if (step.link.pathPrefix && !links.some(link => link.pathname.startsWith(step.link.pathPrefix))) problems.push("path_mismatch");
      if (step.link.fragment && !links.some(link => link.hash.includes(step.link.fragment))) problems.push("fragment_mismatch");
    }
  }
  return { id: step.id, ok: problems.length === 0, matches: matches.length, problems: [...new Set(problems)] };
}

export function redactStep(result) {
  return { id: result.id, ok: result.ok === true, matches: result.matches, problems: result.problems };
}

export function redactSummary(summary) {
  const out = { ok: summary.ok === true, startedAt: summary.startedAt, fetched: summary.fetched, steps: (summary.steps ?? []).map(redactStep) };
  if (summary.error) out.error = summary.error;
  return out;
}

export async function runInboxQa({ env = {}, nowMs = Date.now(), fetchImpl = fetch, steps = INBOX_STEPS } = {}) {
  const startedAt = new Date(nowMs).toISOString();
  let credentials;
  try {
    credentials = inboxCredentials(env);
  } catch (error) {
    return { ok: false, error: { code: "missing_secrets", missing: error.missing ?? [] }, startedAt, fetched: 0, steps: [] };
  }
  let parsed;
  try {
    const url = buildInboxUrl({
      apiKey: credentials.apiKey,
      namespace: credentials.namespace,
      tag: credentials.tag,
      timestampFrom: nowMs - INBOX_WINDOW_MS,
      limit: INBOX_LIMIT,
    });
    const response = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!response || response.ok !== true) throw new InboxProviderError("http");
    parsed = parseInboxResponse(await response.text());
  } catch (error) {
    const code = error instanceof InboxProviderError ? error.reason : "unavailable";
    return { ok: false, error: { code }, startedAt, fetched: 0, steps: [] };
  }
  const results = steps.map(step => verifyStep(parsed.emails, step));
  return { ok: results.every(result => result.ok), startedAt, fetched: parsed.count, steps: results };
}

async function main() {
  const summary = await runInboxQa({ env: process.env });
  mkdirSync("live-qa/inbox", { recursive: true });
  writeFileSync(SUMMARY_PATH, `${JSON.stringify(redactSummary(summary), null, 2)}\n`);
  for (const step of summary.steps) console.log(`${step.id}: ${step.ok ? "ok" : "FAILED"} (${step.problems.join(",") || "none"})`);
  if (summary.error) console.log(`inbox: FAILED (${summary.error.code})`);
  process.exitCode = summary.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    // Never print the error: a fetch failure can carry the key-bearing URL.
    console.log("inbox: FAILED (unavailable)");
    process.exitCode = 1;
  });
}
