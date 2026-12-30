// QA-referrer-journey-live (D-462 proof gaps G1-G6, D-467): pure helpers for the referrer-journey Live QA mode.
// The runner (scripts/live-qa-referrer-journey.mjs) drives the canonical site; everything here is deterministic.
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

/** The note that marks this mode's own requests, so a later run can sweep what a crashed run left behind. */
export const JOURNEY_NOTE = "QA referrer journey request: accepted, stepped back or passed by this run, then withdrawn.";

/** The three widths the proof asks for; phones first because they are the primary audience (D-435). */
export const JOURNEY_WIDTHS = Object.freeze([
  Object.freeze({ width: 320, height: 640 }),
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 1280, height: 900 }),
]);
const WIDTHS = new Set(JOURNEY_WIDTHS.map(viewport => viewport.width));

/**
 * The reason this mode passes with. "Prefer not to say" is not fixable (shared/passReasons.ts), so the request closes
 * instead of asking the demo seeker for more context.
 */
export const PASS_REASON_LABEL = "Prefer not to say";

const STEP = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** Capture and ARIA snapshot file names: step and width only, never a request id or a person. */
export function captureName(step, width, extension = "png") {
  if (!STEP.test(step) || !WIDTHS.has(width) || !["png", "yml"].includes(extension)) throw new Error("referrer journey: invalid capture name");
  return `${step}-${width}.${extension}`;
}

/** The inbox link to this run's request, by exact href, the first in reading order (as the a11y mode opens it). */
export function requestLinkSelector(requestId) {
  if (!Number.isSafeInteger(requestId) || requestId < 1) throw new Error("referrer journey: invalid request id");
  return `a[href="/conversation/${requestId}?from=inbox"] >> nth=0`;
}

const WRITES = [
  // D-4600 (REFER-clarify-claim-event): opening a pending request for decision claims it once; the server's
  // claim:${userId} operation is idempotent, so the referrer journey may claim the pending ask it opens (#7034).
  ["POST", /^\/api\/company-referrals\/[1-9]\d*\/claim$/],
  ["POST", /^\/api\/company-referrals\/[1-9]\d*\/one-click-review$/],
  ["POST", /^\/api\/company-referrals\/[1-9]\d*\/step-back$/],
  ["PUT", /^\/api\/referrer-preferences$/],
  ["POST", /^\/api\/referrer-fast-track\/me\/(?:deactivate|resume)$/],
];

/**
 * The only writes the referrer's pages may send: claim the pending request it opens (D-4600), accept or pass, step
 * back, pause or resume referral requests, and pause or resume the own link. Mark as referred (/progress) is never
 * confirmed: a referred request cannot be withdrawn, so each run would leave a permanent referral behind (packet
 * JOURNEY-referrer-fixes.md).
 */
export function isAllowedReferrerWrite(method, pathname) {
  return WRITES.some(([allowed, pattern]) => allowed === method && pattern.test(pathname));
}

const isJourneyRow = row => row?.pitch === JOURNEY_NOTE && row?.companyDomain === SANDBOX_COMPANY.domain && Number.isSafeInteger(row?.id);
const REFERRED = new Set(["intro_made", "interview", "offer"]);

/**
 * What cleanup does with this mode's own rows, never another request of the demo seeker's: an accepted leftover is
 * stepped back by the referrer, a pending one withdrawn by the seeker; declined, withdrawn and closed rows are done. A
 * referred row cannot be undone and is reported, because this mode never confirms Mark as referred.
 */
export function journeyCleanup(rows) {
  const plan = { stepBack: [], withdraw: [], referred: [] };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isJourneyRow(row)) continue;
    if (row.status === "approved") plan.stepBack.push(row.id);
    else if (row.status === "pending") plan.withdraw.push(row.id);
    else if (REFERRED.has(row.status)) plan.referred.push(row.id);
  }
  return plan;
}

const has = (text, needle) => typeof needle === "string" && needle.trim().length > 0 && text.toLowerCase().includes(needle.trim().toLowerCase());

/**
 * The own link opened signed out names the referrer by screen name only: no work email, its name part or account
 * name. screenName null means none is chosen yet (a generated ref- alias names no one), so only leaks are checked;
 * undefined means it was not read, which fails closed.
 */
export function ownLinkPrivacyProblems({ text, screenName, email, name }) {
  if (screenName !== null && (typeof screenName !== "string" || !screenName.trim())) return ["the referrer's screen name was not read, so the signed-out link page could not be checked"];
  const page = typeof text === "string" ? text : "";
  const problems = [];
  if (screenName !== null && !has(page, screenName)) problems.push("the signed-out link page does not name the referrer by their screen name");
  if (has(page, email)) problems.push("the signed-out link page shows the referrer's work email");
  // The name part counts only when it looks like a personal handle ("riya.k", "rk_92"): the demo account's
  // "referrer@" is an ordinary word every referral page may use.
  else if (typeof email === "string" && email.includes("@") && /[._+\d-]/.test(email.slice(0, email.indexOf("@"))) && has(page, email.slice(0, email.indexOf("@")))) problems.push("the signed-out link page shows the referrer's work email name");
  if (has(page, name) && (screenName === null || name.trim().toLowerCase() !== screenName.trim().toLowerCase())) problems.push("the signed-out link page shows the referrer's account name");
  return problems;
}

/** One evidence entry per step and width. The route carries the step, so each step keeps its own issue (D-409). */
export function stepOf(route, step, width) {
  if (!STEP.test(step) || typeof route !== "string" || /\s/.test(route)) throw new Error("referrer journey: invalid step");
  return { route: `${route}#${step}`, step, width, status: null, captures: [], snapshots: [], notes: [], fails: [] };
}

/**
 * QA-referrer-journey-offline (D-462 (c), D-1292): the live signed-in offline/error step on the canonical referrer
 * screens at phone and desktop widths. The step writes nothing: it goes offline, triggers a read, asserts the
 * honest offline/error state, reconnects and asserts the screen recovers.
 */
export const OFFLINE_SCREENS = Object.freeze([
  Object.freeze({ route: "/inbox", step: "offline-inbox" }),
  Object.freeze({ route: "/referrer-home", step: "offline-referrer-home" }),
]);
export const OFFLINE_WIDTHS = Object.freeze(JOURNEY_WIDTHS.filter(viewport => viewport.width === 390 || viewport.width === 1280));

const offlineScreenRoutes = new Set(OFFLINE_SCREENS.map(screen => screen.route));
const idsValid = ids => Array.isArray(ids) && ids.every(id => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length;
const sameIdSet = (left, right) => {
  const sortedLeft = [...left].sort((a, b) => a - b);
  const sortedRight = [...right].sort((a, b) => a - b);
  return sortedLeft.length === sortedRight.length && sortedLeft.every((id, index) => id === sortedRight[index]);
};

/**
 * The queue change the offline step proves is scoped to this run's own requests: every live QA lane uses the same
 * demo accounts, so a device-lane run creating, accepting or withdrawing an unrelated request while the step runs
 * must not fail it (live run 52065730127 failed both /referrer-home offline steps that way).
 */
export function ownQueueIds(queueIds, runIds) {
  if (!idsValid(queueIds) || !idsValid(runIds)) throw new Error("referrer journey: invalid queue ids");
  const own = new Set(runIds);
  return queueIds.filter(id => own.has(id));
}

/**
 * What the offline/error step proves, from the runner's observations: while the context is offline the screen
 * shows an honest offline notice or its GoalErrorState with a Try again control (never a blank page or an invented
 * success), no write is sent and this run's own requests stay in the queue, and after reconnect the screen recovers.
 * `proof` fields: screen, width, beforeIds, afterIds (this run's own requests read from the queue), offlineNotice,
 * errorState, retryVisible, blank, falseSuccess, writesWhileOffline, recovered, restored.
 */
export function referrerOfflineProblems(proof) {
  if (!proof || typeof proof !== "object") return ["Offline evidence is missing or malformed"];
  const { screen, width, beforeIds, afterIds, offlineNotice, errorState, retryVisible, blank, falseSuccess } = proof;
  const { writesWhileOffline, recovered, restored } = proof;
  if (!offlineScreenRoutes.has(screen)
    || !OFFLINE_WIDTHS.some(viewport => viewport.width === width)
    || !idsValid(beforeIds) || !idsValid(afterIds)
    || ![offlineNotice, errorState, retryVisible, blank, falseSuccess, recovered, restored].every(value => typeof value === "boolean")
    || !Number.isSafeInteger(writesWhileOffline) || writesWhileOffline < 0) return ["Offline evidence is missing or malformed"];
  const fails = [];
  if (blank) fails.push("The referrer screen was blank while offline");
  if (!offlineNotice && !errorState) fails.push("No honest offline notice or error state was shown while offline");
  if (errorState && !retryVisible) fails.push("The offline error state offered no Try again control");
  if (falseSuccess) fails.push("The referrer screen showed an invented success while offline");
  if (writesWhileOffline !== 0) fails.push("A write was sent while offline");
  if (!sameIdSet(beforeIds, afterIds)) fails.push("This run's referral requests changed while offline");
  if (!recovered) fails.push("The screen did not recover after reconnecting");
  if (!restored) fails.push("Connectivity was not restored");
  return fails;
}

export function exitCodeOf(summary) {
  return summary.roles.some(role => !role.signIn.ok || role.routes.some(entry => entry.fails.length)) ? 1 : 0;
}

export function markdownOf(summary) {
  const ids = list => (Array.isArray(list) && list.length ? list.join(", ") : "none");
  const lines = ["## Live referrer journey QA", "", `Origin ${summary.origin} · API \`${summary.release?.api ?? "unknown"}\` · web \`${summary.release?.web ?? "unknown"}\``, ""];
  for (const role of summary.roles) {
    lines.push(`### ${role.role}`, "");
    if (!role.signIn.ok) lines.push(`- **FAIL:** ${role.signIn.message ?? "sign-in failed"}`, "");
    for (const entry of role.routes) {
      lines.push(`#### ${entry.route} · ${entry.width}px`);
      for (const note of entry.notes ?? []) lines.push(`- ${note}`);
      if (entry.captures?.length) lines.push(`- Captures: ${entry.captures.join(", ")}`);
      for (const text of entry.fails) lines.push(`- **FAIL:** ${text}`);
      if (!entry.fails.length) lines.push("- PASS");
      lines.push("");
    }
  }
  const requests = summary.requests;
  if (requests) {
    lines.push("### This run's requests", "", `- Requests made: ${ids(requests.made)}; stepped back: ${ids(requests.steppedBack)}; passed: ${ids(requests.passed)}; withdrawn: ${ids(requests.withdrawn)}; swept from an earlier run: ${ids(requests.swept)}; left open: ${ids(requests.remaining)}`, "");
  }
  return `${lines.join("\n")}\n`;
}
