// PICKER-never-idle (owner, Dec 13 2026: "no matter what no waiting. every agent should have work").
// Keep the core's diagnosis. A named session can take other eligible work during a
// landing hold, then a D-085 review if the board has nothing available. Reviews claim
// nothing. STOP, explicit task requests and unnamed previews keep their own answers.

import { heldAllBy, pickNextTask } from "./nextTaskCore.mjs";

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

/** A stable focus for one session name: the same session keeps its focus between runs. */
function sessionHash(who) {
  let hash = 0;
  for (const ch of String(who ?? "")) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hash;
}

export function standInFocus(who) {
  return STAND_IN_FOCUS[sessionHash(who) % STAND_IN_FOCUS.length];
}

// Small queues can have more readers than rows. Spread them over different checks too.
const REVIEW_CASES = [
  "the main success path", "missing input", "invalid input", "empty results",
  "boundary values", "duplicate actions", "concurrent actions", "out-of-order results",
  "a timeout", "a failed dependency", "retry after failure", "stale data",
  "cancellation", "a permission change", "preservation of prior work", "recovery after restart",
];

// No authoritative snapshot is available here. A local row is a reading suggestion only.
export function localReview(who, reason, tasks, avoid = new Set()) {
  const ids = Array.isArray(tasks) ? tasks
    .filter(t => t?.status === "todo" && typeof t.id === "string" && /^[A-Za-z0-9.-]+$/.test(t.id) && !avoid.has(t.id))
    .map(t => t.id) : [];
  const hash = sessionHash(who);
  const check = REVIEW_CASES[Math.floor(hash / Math.max(1, ids.length)) % REVIEW_CASES.length];
  const focus = ids.length ? `the packet for ${ids[hash % ids.length]} in docs/plans/assignments.json`
    : "one acceptance criterion in docs/PRD.md";
  return [
    "NEXT: CEO REVIEW (D-085) — read-only",
    `${reason} Nothing was claimed. Keep all existing ownership and holds in place.`,
    `Check ${focus} against local code and tests. Start with ${check}. Give reproduction steps and the expected result for one gap, or cite the assertion that covers it.`,
    "Keep notes in this session. Do not edit, push, mark a task blocked or land anything from this review.",
    "After that check, rerun the original claim with the same flags to get current work.",
  ].join("\n");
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
export function neverIdle(pick, input = {}) {
  const { claimant, only } = input;
  if (!pick || !HELD_KINDS.has(pick.kind) || only || !String(claimant ?? "").trim()) return pick;
  // An owned LAND stops the core scan even when another row is ready. Reuse the same
  // snapshot once, deferring only this session's landings. All priority and gate checks
  // still run, and the normal claim path must still win the push.
  if (pick.landing && input.tasks) {
    const landings = heldAllBy(input).filter(h => h.of === "land").map(h => h.task.id);
    if (landings.length) {
      const avoid = new Set([...(input.avoid ?? []), ...landings]);
      const next = pickNextTask({ ...input, avoid });
      if (next.kind === "stop") return next;
      if (next.task?.id && !HELD_KINDS.has(next.kind)) {
        return { ...next, deferredLandings: landings, landingHold: pick.reason };
      }
    }
  }
  return {
    kind: "ceo",
    skipped: pick.skipped ?? [],
    standIn: { from: pick.kind, held: heldLine(pick), focus: standInFocus(claimant) },
  };
}
