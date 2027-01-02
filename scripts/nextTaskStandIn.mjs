// PICKER-never-idle (owner, Dec 13 2026: "no matter what no waiting. every agent should have work").
// The core picker still works out the honest answer: a WAIT (red main, the landing slot, a block above you, your own
// blocked task, external provenance) or NOTHING TO PICK. A named session is then never sent away with it: it gets the
// CEO review (D-085) instead, which is always real work (unblock, re-sync, find the highest-leverage gap, write packets
// and rows), carrying the reason the queue is held so the session knows what it may not land. Nothing is claimed and
// no hold is lifted: a landing held by red main or the slot is still held, and the next run hands out the held work as
// soon as it frees. A STOP (the picker cannot read its own state) and a `--task` request keep their own answers.

const HELD_KINDS = new Set(["wait", "none"]);

/**
 * Where a CEO review should start, so many idle sessions spread over different gaps instead of writing the same rows.
 * Every focus is a step the CEO review already names (scripts/nextTaskText.mjs, ceoSteps).
 */
export const STAND_IN_FOCUS = Object.freeze([
  "the board's red, blocked and re-sync rows: unblock what you may, re-sync what trails a decision",
  "open GitHub issues labelled bug or incident that no queue row covers yet",
  "the seeker journey (search, request, pay) on desktop and phone: what a seeker hits that we have not fixed",
  "the referrer journey (sign-in, review, accept) on desktop and phone: what a referrer hits that we have not fixed",
  "the money and funnel numbers (D-018 panel, D-054 analytics, D-065 money check)",
  "referrer supply at the companies seekers ask for most (D-064)",
  "agent readiness (D-443, docs/AGENT_READY.md): a person's action with no agent path",
  "the D-481 final-version list (docs/plans/FINAL-open-all.md): a switched-off feature with no finishing row",
]);

/** Epoch ms from the clock forms callers use: a Date (tests, preview, default) or an epoch-ms number (the picker CLI's `now`). */
function epochMs(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "number" && Number.isFinite(now)) return now;
  return Date.now();
}

/** A focus for one session name and UTC hour: the same session keeps its focus within the hour, and rotates each hour. */
export function standInFocus(who, now = new Date()) {
  let hash = 0;
  for (const ch of String(who ?? "")) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const hour = Math.floor(epochMs(now) / 3_600_000);
  return STAND_IN_FOCUS[(hash + hour) % STAND_IN_FOCUS.length];
}

/** The one line that says why the queue had nothing else, in the words the core picker used. */
function heldLine(pick) {
  if (pick.kind === "none") return "every open task is done, claimed, waiting on another task, or waiting for another session or the owner";
  if (pick.mainRed) return `${pick.reason}. Nothing lands while main is red: keep this work on its branch until main is green`;
  if (pick.landing) return `${pick.reason}. Your docs pull request lands after that, on green required CI`;
  if (pick.own) return `${pick.reason}. Push your work on ${pick.work}, tell the owner exactly what you need, then do this review`;
  return pick.reason;
}

/**
 * The pick a named session acts on: the core pick itself, or, when that would leave it idle, the CEO review with
 * the hold attached. `only` (--task) and an unnamed preview keep the core answer.
 */
export function neverIdle(pick, { claimant, only, now } = {}) {
  if (!pick || !HELD_KINDS.has(pick.kind) || only || !String(claimant ?? "").trim()) return pick;
  return {
    kind: "ceo",
    skipped: pick.skipped ?? [],
    standIn: { from: pick.kind, held: heldLine(pick), focus: standInFocus(claimant, now) },
  };
}
