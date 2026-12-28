/**
 * PICKER-priority (D-509, owner, Dec 10 2026): "i want all items to be automatically priotised as p0,p1,p2
 * priorities automatically and agents should always pick by priority only p0 then p1 then p2".
 *
 * Every open row of the register (docs/plans/rows/, one file per row since D-1267) gets one level on every picker run; nobody hand-sorts the rows.
 * A row takes the highest level whose rule it meets:
 *
 *   P0  live breakage or a blocker on everyone: a note carrying `Fixes release:` or `Fixes incident:`, a title that
 *       starts with "P0", and every dependency of a P0 row. (The red-main fix is P0 too; it is not a row.)
 *   P1  the owner's current direction: a row a decision dated within the last 14 days names under `Affects tasks:`,
 *       a release row whose build rows are all done, and every dependency of a P1 row.
 *   P3  later work: a row the v1.1 or v2 table of docs/plans/ROADMAP-versions.md lists, a `D-048-K-*` retirement,
 *       and a row parked at `architect` or `owner`.
 *   P2  everything else.
 *
 * A row may carry `"priority": "P0".."P3"` only with `"priorityBy": "D-nnn"`, the decision that set it. The override
 * sets the row's level, except that it never lowers a computed P0.
 *
 * Pure functions, no I/O: the picker hands in the task list, the register and the roadmap text it read from one
 * pinned commit, and the board's own answer to "which rows are done".
 */

export const PRIORITY_LEVELS = Object.freeze(["P0", "P1", "P2", "P3"]);
/** D-509 (1): a decision names the owner's current direction for this many days, counted in whole UTC days. */
export const PRIORITY_WINDOW_DAYS = 14;
/** The file whose v1.1 and v2 tables list the later rows. */
export const ROADMAP_VERSIONS = "docs/plans/ROADMAP-versions.md";

const DAY_MS = 24 * 60 * 60 * 1000;
const rankOf = level => PRIORITY_LEVELS.indexOf(level);

/** A level's place in the hand-out order: 0 for P0; rows without a level (done rows) sort after every level. */
export const priorityRank = level => (rankOf(level) < 0 ? PRIORITY_LEVELS.length : rankOf(level));

const LATER_SECTION = /^##\s+v(?:1\.1|2)(?![\w.])/;
const ANY_SECTION = /^##\s/;
const ROW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The rows docs/plans/ROADMAP-versions.md lists under v1.1 or v2: { ids, prefixes }.
 * Only the first cell of a table row counts, between a `## v1.1` or `## v2` heading and the next `## ` heading.
 * A cell may hold a chain (`A → B`), alternatives (`A / B`), a list (`A, B`, `A and B`) or a prefix (`GROUP-*`).
 * Text in brackets is a remark, never a row. A word that is not a row id matches no row and does no harm.
 */
export function laterRowsOf(markdown) {
  const ids = new Set(), prefixes = [];
  let inside = false;
  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    if (ANY_SECTION.test(line)) { inside = LATER_SECTION.test(line); continue; }
    if (!inside || !/^\s*\|/.test(line)) continue;
    const cell = (line.split(/(?<!\\)\|/)[1] ?? "").replace(/\([^)]*\)/g, " ").replace(/`/g, "");
    // The header row and the |---| rule under it.
    if (/^\s*:?-{3,}:?\s*$/.test(cell) || /^\s*row\s*$/i.test(cell)) continue;
    for (const raw of cell.split(/[\s,/→]+/)) {
      const token = raw.replace(/^[^A-Za-z0-9]+/, "").replace(/[^A-Za-z0-9*]+$/, "");
      if (token.endsWith("-*") && ROW_ID.test(token.slice(0, -1))) { if (!prefixes.includes(token.slice(0, -1))) prefixes.push(token.slice(0, -1)); continue; }
      // A row id carries a capital letter or a digit; a plain word ("queued", "and") is never one.
      if (ROW_ID.test(token) && /[A-Z0-9]/.test(token)) ids.add(token);
    }
  }
  return { ids, prefixes };
}

/** Whether the roadmap lists this row id under v1.1 or v2. */
export const isLaterRow = (later, id) => Boolean(later && typeof id === "string" && (later.ids?.has(id) || later.prefixes?.some(p => id.startsWith(p))));

/**
 * A release row turns something built on: its id ends in `-release` or `.release`, or its title starts with
 * "Release " or "Turn on ". Its build rows are the rows it depends on.
 */
export const isReleaseRow = task => /[-.]release$/.test(task?.id ?? "") || /^(?:Release|Turn on)\s/.test(task?.title ?? "");

/** A register date as UTC milliseconds; `YYYY-MM` counts from the first of the month. Null when it is not a date. */
function decisionDayMs(date) {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(date ?? ""));
  if (!match) return null;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3] ?? 1));
  return Number.isFinite(at) ? at : null;
}

/**
 * task id -> the newest register entry, dated within the last 14 days, that names it under `Affects tasks:`.
 * The register carries the owner's local date, which runs ahead of UTC, so tomorrow's date still counts; a date
 * further ahead is a typing mistake and names nothing. Without a register or a clock nothing is recent.
 */
export function recentlyNamed(register, now) {
  const named = new Map();
  if (!Array.isArray(register) || !Number.isFinite(now)) return named;
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  for (const entry of register) {
    const at = decisionDayMs(entry?.date);
    if (at === null || at < today - PRIORITY_WINDOW_DAYS * DAY_MS || at > today + DAY_MS) continue;
    for (const id of entry.affects ?? []) named.set(id, entry);
  }
  return named;
}

const RELEASE_FIX = /^Fixes release: ([a-f0-9]{40})\s*$/m;
const INCIDENT_FIX = /^Fixes incident: #([1-9][0-9]*)\s*$/m;
const P0_TITLE = /^P0(?![A-Za-z0-9])/;
const RETIREMENT = /^D-048-K-/;
const DECISION_ID = /^D-\d{3,}$/;

/** The override a row carries, or null. An override without the decision that set it is not one (the validator refuses it). */
const overrideOf = task => (PRIORITY_LEVELS.includes(task?.priority) && DECISION_ID.test(task?.priorityBy ?? "")
  ? { level: task.priority, rule: `set by ${task.priorityBy}` }
  : null);

/** What is wrong with a row's `priority` / `priorityBy`, as validator messages; [] when nothing is. */
export function priorityOverrideErrors(task, register = null) {
  const at = `task ${task?.id ?? "?"}`;
  const hasLevel = task?.priority !== undefined, hasBy = task?.priorityBy !== undefined;
  if (!hasLevel && !hasBy) return [];
  if (!hasLevel) return [`${at}: priorityBy names a decision but no priority is set`];
  if (!PRIORITY_LEVELS.includes(task.priority)) return [`${at}: priority must be ${PRIORITY_LEVELS.slice(0, -1).join(", ")} or ${PRIORITY_LEVELS.at(-1)}`];
  if (!hasBy) return [`${at}: a priority override needs priorityBy, the decision (D-nnn) that set it (D-509)`];
  if (typeof task.priorityBy !== "string" || !DECISION_ID.test(task.priorityBy)) return [`${at}: priorityBy must be D-nnn`];
  if (register && !register.some(e => e.id === task.priorityBy)) return [`${at}: priorityBy ${task.priorityBy} is not an entry in docs/DECISIONS.md`];
  return [];
}

/**
 * Every open row's level: Map<task id, { level, rule }>, in list order.
 *   tasks     the task list (bug-issue rows included)
 *   doneIds   the ids the board counts as done (a merged pull request counts before the status says so);
 *             defaults to the rows whose status is done
 *   register  parseDecisionRegister output, or null
 *   later     laterRowsOf output, or null
 *   now       the picker's clock, in milliseconds
 */
export function computePriorities({ tasks, doneIds = null, register = null, later = null, now = null }) {
  const list = Array.isArray(tasks) ? tasks : [];
  const done = doneIds ?? new Set(list.filter(t => t?.status === "done").map(t => t.id));
  const byId = new Map(list.map(t => [t.id, t]));
  const named = recentlyNamed(register, now);
  const ruleOf = task => {
    const note = String(task.note ?? "");
    const release = RELEASE_FIX.exec(note)?.[1];
    if (release) return { level: "P0", rule: `fixes release ${release.slice(0, 8)}` };
    const incident = INCIDENT_FIX.exec(note)?.[1];
    if (incident) return { level: "P0", rule: `fixes incident #${incident}` };
    if (P0_TITLE.test(task.title ?? "")) return { level: "P0", rule: 'title starts with "P0"' };
    const entry = named.get(task.id);
    if (entry) return { level: "P1", rule: `named by ${entry.id} (${entry.date})` };
    if (isReleaseRow(task) && (task.dependsOn ?? []).every(d => done.has(d))) return { level: "P1", rule: "release with its builds done" };
    if (isLaterRow(later, task.id)) return { level: "P3", rule: "v1.1 or v2 in the roadmap" };
    if (RETIREMENT.test(task.id ?? "")) return { level: "P3", rule: "D-048-K retirement" };
    if (task.status === "architect" || task.status === "owner") return { level: "P3", rule: `parked at ${task.status}` };
    return { level: "P2", rule: "other base and v1 work" };
  };
  const levels = new Map(), fixed = new Set();
  for (const task of list) {
    if (!task || done.has(task.id)) continue;
    const computed = ruleOf(task);
    const override = overrideOf(task);
    // D-509 (3): an override sets the level, but never lowers a computed P0.
    if (override && computed.level !== "P0") { levels.set(task.id, override); fixed.add(task.id); }
    else levels.set(task.id, computed);
  }
  // A dependency of a P0 row is P0 and a dependency of a P1 row is P1, through every open link. A row is only ever
  // raised. An override gives way to a computed P0 alone, so a row a decision placed is not pulled up by a P1 row.
  const inherit = level => {
    const stack = [...levels].filter(([, p]) => p.level === level).map(([id]) => id);
    while (stack.length) {
      const id = stack.pop();
      for (const dep of byId.get(id)?.dependsOn ?? []) {
        const current = levels.get(dep);
        if (!current || rankOf(current.level) <= rankOf(level)) continue;
        if (level !== "P0" && fixed.has(dep)) continue;
        levels.set(dep, { level, rule: `needed by ${level} ${id}` });
        stack.push(dep);
      }
    }
  };
  inherit("P0");
  inherit("P1");
  return levels;
}

/** How many rows sit at each level: { P0, P1, P2, P3 }. Takes levels ("P0") or { level } values. */
export function priorityCounts(values) {
  const counts = Object.fromEntries(PRIORITY_LEVELS.map(level => [level, 0]));
  for (const value of values ?? []) {
    const level = typeof value === "string" ? value : value?.level;
    if (level in counts) counts[level] += 1;
  }
  return counts;
}

/** The task list in hand-out order: P0 rows first, then P1, P2, P3, list order kept inside a level; done rows last. */
export function byPriority(tasks, levels) {
  return tasks
    .map((task, at) => ({ task, at, rank: priorityRank(levels.get(task.id)?.level) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(entry => entry.task);
}
