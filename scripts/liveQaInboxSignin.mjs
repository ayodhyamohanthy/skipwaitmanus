// QA-test-inbox-signin (D-516, packet §4.2.2): reusable Testmail reader and focused sign-in journey helpers.
// Everything here is pure and deterministic; the browser CLI is scripts/live-qa-inbox-signin.mjs. Nothing in this
// module may print, log or persist a body, code, sign-in link, mailbox address, namespace, token or secret.
// Summaries carry only allowlisted fields: role/path, release SHAs, UTC timestamps, elapsed milliseconds, counts and
// closed pass/fail reason codes. The original QA-test-inbox row later imports these helpers instead of a second reader.
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests.ts";

export const TESTMAIL_ENDPOINT = "https://api.testmail.app/api/json";
export const CANONICAL_ORIGIN = "https://skipwait.me";
export const CANONICAL_HOST = "skipwait.me";
export const INBOX_HOST = "inbox.testmail.app";
export const INBOX_LIMIT = 100;
export const INBOX_WINDOW_MS = 30 * 60 * 1000;
export const INBOX_POLL_TIMEOUT_MS = 120_000;
export const INBOX_POLL_INTERVAL_MS = 3_000;
export const INBOX_CLOCK_SKEW_MS = 5_000;
export const OTP_RESEND_COOLDOWN_SECONDS = 30;
/** The server allows five sends per fixed ten-minute window per address and per IP (server/workEmailOtp.ts). */
export const SEND_WINDOW_MS = 600_000;
export const SEND_WINDOW_LIMIT = 5;
/** A resend cell needs room for its first send plus its immediate cooldown probe: 3 used + 1 send + 1 probe = 5. */
export const RESEND_CELL_SEND_LIMIT = 4;
const SEND_WINDOW_MARGIN_MS = 5_000;
export const MAX_LIVE_CODES = 3;
export const SUMMARY_PATH = "live-qa/inbox-signin/summary.json";
export const CAPTURE_DIR = "live-qa/inbox-signin";

export const ROLES = Object.freeze(["seeker", "referrer"]);
export const VIEWPORTS = Object.freeze([
  Object.freeze({ label: "desktop", width: 1280, height: 900 }),
  Object.freeze({ label: "phone", width: 390, height: 844 }),
]);

/**
 * Fixed D-393 reviewer identities. The canonical email, verify plane and code storage stay the reviewer address;
 * only the server-owned transport maps the provider envelope to the deterministic role tag under TESTMAIL_NAMESPACE.
 */
export const FIXED_ACCOUNTS = Object.freeze({
  seeker: Object.freeze({
    role: "seeker",
    email: SANDBOX_SEEKER_EMAIL,
    tag: "qa-seeker",
    plane: "s",
    signInPath: "/sign-in?intent=seeker",
    destination: "/explore",
    sendPath: "/api/auth/workos/email-code/send",
    verifyPath: "/api/auth/workos/email-code/verify",
    logoutPath: "/api/auth/workos/logout",
    emailFieldId: "seeker-email",
    codeFieldId: "seeker-email-code-input",
  }),
  referrer: Object.freeze({
    role: "referrer",
    email: SANDBOX_REFERRER_EMAIL,
    tag: "qa-referrer",
    plane: "r",
    signInPath: "/sign-in?intent=referrer",
    destination: "/referrer-setup",
    sendPath: "/api/auth/otp/send",
    verifyPath: "/api/auth/otp/verify",
    logoutPath: "/api/auth/otp/logout",
    emailFieldId: "goal-otp-referrer-email",
    codeFieldId: "goal-otp-referrer-code",
  }),
});

/**
 * The four sign-in cells per role at 1280 and 390. Two cells per role (the desktop code cell and the phone link
 * cell) perform the extra resend send, so each role uses six successful sends. The runner starts a resend cell only
 * in a ten-minute send window that still has room for its first send and immediate cooldown probe (and waits for the
 * next window otherwise, with the server's 429 wait as a fallback), and waits out the 30 s resend cooldown before the
 * resend itself. Those two cells prove an older live code or link still works after a resend and that replay of both
 * the spent and the still-live code or link is refused; the other two cells prove a single send and sign-in.
 */
export const JOURNEY_PLAN = Object.freeze([
  Object.freeze({ viewport: 1280, label: "desktop", path: "code", needsResend: true }),
  Object.freeze({ viewport: 390, label: "phone", path: "link", needsResend: true }),
  Object.freeze({ viewport: 390, label: "phone", path: "code", needsResend: false }),
  Object.freeze({ viewport: 1280, label: "desktop", path: "link", needsResend: false }),
]);

// QA-sandbox-email-transport: the server's protected route requires lowercase alphanumeric 3..48 characters.
const NAMESPACE_RE = /^[a-z0-9]{3,48}$/;
const API_KEY_RE = /^[A-Za-z0-9._:-]{1,256}$/;
const SAFE_CODE_RE = /^[a-z0-9_.:-]{1,80}$/i;
const SAFE_CAPTURE_RE = /^[A-Za-z0-9/_.-]{1,200}$/;
const SAFE_MESSAGE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export class InboxSigninConfigError extends Error {
  constructor({ missing = [], invalid = [] } = {}) {
    super("Inbox sign-in configuration is missing or invalid");
    this.name = "InboxSigninConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

export class InboxProviderError extends Error {
  constructor(reason) {
    super(`Inbox read failed: ${reason}`);
    this.name = "InboxProviderError";
    this.reason = reason;
  }
}

export class InboxTimeoutError extends Error {
  constructor() {
    super("Inbox read failed: inbox_timeout");
    this.name = "InboxTimeoutError";
    this.reason = "inbox_timeout";
  }
}

const accountFor = role => {
  if (!ROLES.includes(role)) throw new RangeError("unknown role");
  return FIXED_ACCOUNTS[role];
};

const normalizeConfig = value => {
  if (value && typeof value === "object" && typeof value.apiKey === "string" && typeof value.namespace === "string") {
    return inboxSigninConfig({ TESTMAIL_API_KEY: value.apiKey, TESTMAIL_NAMESPACE: value.namespace });
  }
  throw new RangeError("config must come from inboxSigninConfig");
};

/** Blank counts as missing. Only the two protected D-482 names are read; no value ever enters an error. */
export function inboxSigninConfig(env = {}) {
  const apiKey = String(env.TESTMAIL_API_KEY ?? "").trim();
  const namespace = String(env.TESTMAIL_NAMESPACE ?? "").trim();
  const missing = [];
  const invalid = [];
  if (!apiKey) missing.push("TESTMAIL_API_KEY");
  if (!namespace) missing.push("TESTMAIL_NAMESPACE");
  if (apiKey && !API_KEY_RE.test(apiKey)) invalid.push("TESTMAIL_API_KEY");
  if (namespace && !NAMESPACE_RE.test(namespace)) invalid.push("TESTMAIL_NAMESPACE");
  if (missing.length || invalid.length) throw new InboxSigninConfigError({ missing, invalid });
  return { apiKey, namespace };
}

/** Deterministic Testmail envelope for the exact fixed role; no caller can override the tag or domain. */
export function sinkAddress(namespace, role) {
  const value = String(namespace ?? "").trim();
  if (!NAMESPACE_RE.test(value)) throw new RangeError("invalid TESTMAIL_NAMESPACE");
  const account = accountFor(role);
  return `${value}.${account.tag}@${INBOX_HOST}`;
}

/** Documented JSON API GET with exact tag, bounded start/end millisecond timestamps and explicit paging. */
export function buildMailboxQuery({
  config,
  role,
  timestampFrom,
  timestampTo,
  limit = INBOX_LIMIT,
  offset = 0,
} = {}) {
  const resolved = normalizeConfig(config);
  const account = accountFor(role);
  if (!Number.isSafeInteger(timestampFrom) || timestampFrom < 0) throw new RangeError("timestampFrom must be an integer");
  if (!Number.isSafeInteger(timestampTo) || timestampTo < timestampFrom) throw new RangeError("timestampTo must be an integer at or after timestampFrom");
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > INBOX_LIMIT) throw new RangeError("limit must be 0..100");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError("offset must be a non-negative integer");
  const url = new URL(TESTMAIL_ENDPOINT);
  url.searchParams.set("apikey", resolved.apiKey);
  url.searchParams.set("namespace", resolved.namespace);
  url.searchParams.set("tag", account.tag);
  url.searchParams.set("timestamp_from", String(timestampFrom));
  url.searchParams.set("timestamp_to", String(timestampTo));
  url.searchParams.set("limit", String(limit));
  if (offset > 0) url.searchParams.set("offset", String(offset));
  // The returned URL carries the API key: callers must never log it, throw it or save it to an artifact.
  return url.toString();
}

const normalizeMessageId = value => {
  if (typeof value === "string") {
    const id = value.trim();
    return SAFE_MESSAGE_ID_RE.test(id) ? id : null;
  }
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return null;
};

/** Testmail documents millisecond timestamps; older responses carried an ISO string. Both become positive ms. */
const normalizeTimestamp = value => {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
  }
  return null;
};

/** "Role <addr>" or bare "addr" -> lowercase address; null unless exactly one address. */
const normalizeRecipient = value => {
  if (typeof value !== "string") return null;
  const bracketed = /<([^<>]+)>\s*$/.exec(value.trim());
  const bare = (bracketed ? bracketed[1] : value).trim().toLowerCase();
  return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(bare) ? bare : null;
};

/** Validate the current official Testmail JSON envelope and email fields strictly; the provider message is never repeated. */
export function parseMailboxResponse(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new InboxProviderError("bad_json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new InboxProviderError("bad_shape");
  if (body.result === "fail") throw new InboxProviderError("provider_rejected");
  if (body.result !== "success") throw new InboxProviderError("bad_shape");
  if (!Number.isSafeInteger(body.count) || body.count < 0) throw new InboxProviderError("bad_shape");
  if (!Number.isSafeInteger(body.limit) || body.limit < 0 || body.limit > INBOX_LIMIT) throw new InboxProviderError("bad_shape");
  if (!Number.isSafeInteger(body.offset) || body.offset < 0) throw new InboxProviderError("bad_shape");
  if (!Object.hasOwn(body, "message") || (body.message !== null && typeof body.message !== "string")) throw new InboxProviderError("bad_shape");
  if (!Array.isArray(body.emails)) throw new InboxProviderError("bad_shape");
  if (body.count < body.emails.length) throw new InboxProviderError("bad_shape");
  const emails = body.emails.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new InboxProviderError("bad_shape");
    const id = normalizeMessageId(item.id);
    if (!id) throw new InboxProviderError("bad_shape");
    const to = normalizeRecipient(item.to);
    if (!to) throw new InboxProviderError("bad_shape");
    // JSON responses carry a per-email tag when one was asked for; the exact role mailbox address is the role proof.
    if (item.tag !== undefined && (typeof item.tag !== "string" || !item.tag)) throw new InboxProviderError("bad_shape");
    const timestamp = normalizeTimestamp(item.timestamp);
    if (!timestamp) throw new InboxProviderError("bad_shape");
    if (typeof item.subject !== "string") throw new InboxProviderError("bad_shape");
    if (item.from !== undefined && typeof item.from !== "string") throw new InboxProviderError("bad_shape");
    if (item.text !== undefined && typeof item.text !== "string") throw new InboxProviderError("bad_shape");
    if (item.html !== undefined && typeof item.html !== "string") throw new InboxProviderError("bad_shape");
    return {
      id,
      to,
      ...(typeof item.tag === "string" ? { tag: item.tag } : {}),
      timestamp,
      subject: item.subject,
      ...(typeof item.from === "string" ? { from: item.from } : {}),
      text: typeof item.text === "string" ? item.text : "",
      html: typeof item.html === "string" ? item.html : "",
    };
  });
  return { count: body.count, limit: body.limit, offset: body.offset, emails };
}

// One pass only: unescaping a decoded "&" again would let "&amp;amp;" or "&amp;#38;" turn into "&".
const decodeHtmlEntities = value => value.replace(/&(?:amp|#x26|#38);/gi, "&");

const extractLinks = email => {
  const text = `${email.text ?? ""}\n${decodeHtmlEntities(email.html ?? "")}`;
  const raw = text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [];
  const unique = new Map();
  for (const candidate of raw) {
    try {
      const url = new URL(candidate);
      unique.set(url.href, url);
    } catch {
      throw new InboxProviderError("wrong_link");
    }
  }
  return [...unique.values()];
};

const parseSignInHash = hash => {
  if (!hash.startsWith("#")) return null;
  const body = hash.slice(1);
  if (body !== "email-link" && !body.startsWith("email-link&")) return null;
  const params = new URLSearchParams(body.slice("email-link".length + 1));
  const email = (params.get("e") ?? "").trim().toLowerCase();
  const code = params.get("c") ?? "";
  const plane = params.get("p") ?? "";
  if (!email || !/^\d{6}$/.test(code) || (plane !== "s" && plane !== "r")) return null;
  return { email, code, plane };
};

/** Parse and validate one fetched message into the in-memory challenge. Never exported or persisted. */
export function extractChallenge(email, { role, namespace } = {}) {
  const account = accountFor(role);
  const sink = sinkAddress(namespace, role);
  if (!email || typeof email !== "object") throw new InboxProviderError("bad_shape");
  if (email.tag !== undefined && email.tag !== account.tag) throw new InboxProviderError("wrong_role");
  if (normalizeRecipient(email.to) !== sink) throw new InboxProviderError("wrong_recipient");
  if (typeof email.subject !== "string" || typeof email.text !== "string") throw new InboxProviderError("bad_shape");
  if (!email.text.includes(`Your skipwait.me sign-in code is `)) throw new InboxProviderError("code_mismatch");
  const links = extractLinks(email);
  if (links.length === 0) throw new InboxProviderError("missing_link");
  if (links.length > 1) throw new InboxProviderError("multiple_links");
  const link = links[0];
  if (link.protocol !== "https:" || link.hostname !== CANONICAL_HOST || link.pathname !== "/sign-in" || link.username || link.password) {
    throw new InboxProviderError("wrong_link");
  }
  const fragment = parseSignInHash(link.hash);
  if (!fragment) throw new InboxProviderError("wrong_link");
  const subjectMatch = /^(\d{6}) is your skipwait\.me sign-in code$/.exec(email.subject.trim());
  if (!subjectMatch) throw new InboxProviderError("subject_mismatch");
  const subjectCode = subjectMatch[1];
  if (subjectCode !== fragment.code) throw new InboxProviderError("subject_mismatch");
  const bodyMatch = /Your skipwait\.me sign-in code is (\d{6})\./.exec(email.text);
  if (!bodyMatch || bodyMatch[1] !== fragment.code) throw new InboxProviderError("code_mismatch");
  if (fragment.plane !== account.plane) throw new InboxProviderError("wrong_plane");
  if (fragment.email === sink || fragment.email.endsWith(`@${INBOX_HOST}`)) throw new InboxProviderError("sink_email");
  if (fragment.email !== account.email) throw new InboxProviderError("wrong_email");
  const id = normalizeMessageId(email.id);
  if (!id) throw new InboxProviderError("bad_shape");
  const receivedAtMs = normalizeTimestamp(email.timestamp);
  if (!receivedAtMs) throw new InboxProviderError("bad_shape");
  return {
    code: fragment.code,
    link: link.href,
    email: account.email,
    plane: account.plane,
    messageId: id,
    inboxReceivedAt: new Date(receivedAtMs).toISOString(),
    receivedAtMs,
  };
}

/**
 * Validate every returned message against the exact role/tag/sink, then pick only new, in-window messages.
 * Stale or already-seen ids are ignored; a duplicate or concurrent new message fails closed.
 */
export function findNewChallenge(emails, {
  role,
  namespace,
  seenIds = new Set(),
  startedAt,
  endedAt,
  clockSkewMs = INBOX_CLOCK_SKEW_MS,
} = {}) {
  const account = accountFor(role);
  const sink = sinkAddress(namespace, role);
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(endedAt) || endedAt < startedAt) {
    throw new RangeError("startedAt/endedAt must be integer milliseconds");
  }
  if (!Number.isSafeInteger(clockSkewMs) || clockSkewMs < 0) throw new RangeError("clockSkewMs must be a non-negative integer");
  const list = Array.isArray(emails) ? emails : [];
  for (const email of list) {
    if (!email || typeof email !== "object") throw new InboxProviderError("bad_shape");
    if (email.tag !== undefined && email.tag !== account.tag) throw new InboxProviderError("wrong_role");
    if (normalizeRecipient(email.to) !== sink) throw new InboxProviderError("wrong_recipient");
  }
  const fresh = list.filter(email => {
    if (seenIds.has(String(email.id))) return false;
    const timestamp = normalizeTimestamp(email.timestamp);
    if (!timestamp) throw new InboxProviderError("bad_shape");
    return timestamp >= startedAt - clockSkewMs && timestamp <= endedAt + clockSkewMs;
  });
  if (fresh.length === 0) return null;
  if (fresh.length > 1) throw new InboxProviderError("duplicate");
  return extractChallenge(fresh[0], { role, namespace });
}

const readMailbox = async ({ config, role, startedAt, timestampTo, fetchImpl, limit = INBOX_LIMIT }) => {
  const url = buildMailboxQuery({ config, role, timestampFrom: startedAt, timestampTo, limit });
  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json" }, redirect: "error" });
  } catch {
    // Do not include the caught error: it can carry the key-bearing request URL.
    throw new InboxProviderError("unavailable");
  }
  if (!response || response.ok !== true) throw new InboxProviderError("http");
  let text;
  try {
    text = await response.text();
  } catch {
    throw new InboxProviderError("unavailable");
  }
  return parseMailboxResponse(text);
};

/** Bounded polling for one new challenge. A provider or shape error fails immediately; no blind re-send happens here. */
export async function pollForChallenge({
  config,
  role,
  startedAt,
  endedAt,
  seenIds = new Set(),
  fetchImpl = fetch,
  nowMs = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = INBOX_POLL_TIMEOUT_MS,
  pollMs = INBOX_POLL_INTERVAL_MS,
  clockSkewMs = INBOX_CLOCK_SKEW_MS,
} = {}) {
  const resolved = normalizeConfig(config);
  accountFor(role);
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(endedAt) || endedAt < startedAt) {
    throw new RangeError("startedAt/endedAt must be integer milliseconds");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || !Number.isSafeInteger(pollMs) || pollMs <= 0) {
    throw new RangeError("timeoutMs/pollMs must be non-negative/positive integers");
  }
  if (!Number.isSafeInteger(clockSkewMs) || clockSkewMs < 0) throw new RangeError("clockSkewMs must be a non-negative integer");
  const timeoutAt = nowMs() + timeoutMs;
  // Ask the provider for the same skewed window the matcher accepts, so a fast message is never filtered out
  // by the provider query before the bounded skew allowance can apply.
  const queryFrom = Math.max(0, startedAt - clockSkewMs);
  const queryTo = endedAt + clockSkewMs;
  let fetched = 0;
  let polls = 0;
  while (true) {
    const parsed = await readMailbox({ config: resolved, role, startedAt: queryFrom, timestampTo: queryTo, fetchImpl });
    fetched += parsed.emails.length;
    polls += 1;
    const challenge = findNewChallenge(parsed.emails, { role, namespace: resolved.namespace, seenIds, startedAt, endedAt, clockSkewMs });
    if (challenge) return { challenge, fetched, polls };
    if (nowMs() >= timeoutAt) throw new InboxTimeoutError();
    await sleep(pollMs);
  }
}

/** Replace every known sensitive value and any generic email address before a line can reach a public log. */
export function maskSecrets(value, secrets = []) {
  let text = String(value ?? "");
  const ordered = [...new Set(secrets.map(secret => String(secret ?? "")).filter(secret => secret.length > 0))]
    .sort((a, b) => b.length - a.length);
  for (const secret of ordered) text = text.split(secret).join("[redacted]");
  return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
}

const safeCode = value => (typeof value === "string" && SAFE_CODE_RE.test(value) ? value : null);
const safeNumber = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const safeIso = value => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
const safeSha = value => (typeof value === "string" && /^[a-f0-9]{40}$/i.test(value) ? value : null);
const safeCapture = value => (typeof value === "string" && SAFE_CAPTURE_RE.test(value) ? value : null);
const safeCodes = values => (Array.isArray(values) ? values.map(safeCode).filter(Boolean) : []);

/**
 * One clock record per send (D-1194): request start, response end, actual inbox arrival, completed sign-in and
 * provider latency, all separate. A send starts without inbox or completion times and never borrows another send's.
 */
export function createSendClock({ requestStartedAt, requestEndedAt, inboxReceivedAt = null, completedAt = null, providerLatencyMs = null } = {}) {
  return {
    requestStartedAt: safeIso(requestStartedAt),
    requestEndedAt: safeIso(requestEndedAt),
    inboxReceivedAt: safeIso(inboxReceivedAt),
    completedAt: safeIso(completedAt),
    providerLatencyMs: safeNumber(providerLatencyMs),
  };
}

/** Stamp the completed sign-in time on every send clock in the journey; success consumes every live code or link. */
export function completeJourneyClocks(clocks, completedAt) {
  const at = safeIso(completedAt);
  for (const clock of Array.isArray(clocks) ? clocks : []) clock.completedAt = at;
  return clocks;
}

/**
 * Milliseconds to wait before the next send, given the request starts already spent in the fixed ten-minute window.
 * Zero while a window below `limit` sends still has room; otherwise wait out this window plus a margin so the next
 * send lands cleanly in the following one. A send started inside the margin before the boundary may count against the
 * new window on the server, so it is counted there too rather than undercounting the window.
 */
export function sendWindowWaitMs({ nowMs, sendStarts = [], limit = SEND_WINDOW_LIMIT, windowMs = SEND_WINDOW_MS, marginMs = SEND_WINDOW_MARGIN_MS } = {}) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new RangeError("nowMs must be a non-negative integer");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer");
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new RangeError("windowMs must be a positive integer");
  if (!Number.isSafeInteger(marginMs) || marginMs < 0) throw new RangeError("marginMs must be a non-negative integer");
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  const used = (Array.isArray(sendStarts) ? sendStarts : [])
    .filter(at => Number.isSafeInteger(at) && at > windowStart - marginMs && at < windowStart + windowMs).length;
  return used < limit ? 0 : windowStart + windowMs - nowMs + marginMs;
}

/** Strict allowlist projection: no body, address, code, link, mailbox tag/namespace, token or raw error text can pass. */
export function redactSummary(summary = {}) {
  return {
    ok: summary.ok === true,
    mode: "inbox-signin",
    origin: CANONICAL_ORIGIN,
    startedAt: safeIso(summary.startedAt),
    finishedAt: safeIso(summary.finishedAt),
    release: {
      api: safeSha(summary.release?.api),
      web: safeSha(summary.release?.web),
      stable: summary.release?.stable === true,
    },
    failureCode: safeCode(summary.failureCode),
    roles: (Array.isArray(summary.roles) ? summary.roles : []).map(role => ({
      role: role?.role === "referrer" ? "referrer" : role?.role === "seeker" ? "seeker" : null,
      ready: role?.ready === true,
      journeys: (Array.isArray(role?.journeys) ? role.journeys : []).map(journey => ({
        role: journey?.role === "referrer" ? "referrer" : journey?.role === "seeker" ? "seeker" : null,
        viewport: journey?.viewport === 390 ? 390 : journey?.viewport === 1280 ? 1280 : null,
        path: journey?.path === "link" ? "link" : journey?.path === "code" ? "code" : null,
        pass: journey?.pass === true,
        captures: (Array.isArray(journey?.captures) ? journey.captures : []).map(safeCapture).filter(Boolean),
        steps: (Array.isArray(journey?.steps) ? journey.steps : []).map(step => ({
          name: safeCode(step?.name),
          pass: step?.pass === true,
          status: Number.isSafeInteger(step?.status) ? step.status : null,
          elapsedMs: safeNumber(step?.elapsedMs),
          at: safeIso(step?.at),
          reason: safeCode(step?.reason),
        })),
        clocks: (Array.isArray(journey?.clocks) ? journey.clocks : []).map(clock => ({
          requestStartedAt: safeIso(clock?.requestStartedAt),
          requestEndedAt: safeIso(clock?.requestEndedAt),
          inboxReceivedAt: safeIso(clock?.inboxReceivedAt),
          completedAt: safeIso(clock?.completedAt),
          providerLatencyMs: safeNumber(clock?.providerLatencyMs),
        })),
        counts: {
          sends: safeNumber(journey?.counts?.sends),
          inbox: safeNumber(journey?.counts?.inbox),
          replays: safeNumber(journey?.counts?.replays),
          negative: safeNumber(journey?.counts?.negative),
        },
        problems: safeCodes(journey?.problems),
      })),
      problems: safeCodes(role?.problems),
    })),
  };
}
