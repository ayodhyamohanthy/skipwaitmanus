#!/usr/bin/env node
/**
 * PROCESS-lane-attribution (29 Dec 2026): a commit says which lane wrote it, and a lane cannot commit a path it
 * never named.
 *
 * Two failures on 26 Dec, twenty minutes apart, and they need two different fixes:
 *
 *   Attribution. Every lane commits as "Instinct Build Lane <instinct@skipwait.me>", so git cannot say which lane
 *   wrote a hunk and provenance has to be read off the branch name. A trailer, `Lane: <agent-id>`, answers it from
 *   the log.
 *
 *   The stale index, which is the near-miss. #5772 carried four branches' work in one commit and one hunk would
 *   have silently reverted c94c91214 and deleted the assertions protecting it. A trailer would have documented the
 *   wrong commit accurately and changed nothing. So a lane names its paths, commits with explicit paths, and this
 *   guard refuses when the index carries a path the lane did not name.
 *
 * The guard never refuses an ordinary commit: with no LANE_PATHS in the environment there is nothing declared to
 * compare against, so it passes and says nothing. That matters more than coverage - a hook that blocks lanes on a
 * normal commit is worse than no hook.
 *
 * Modes:
 *   pre-commit            reads LANE_PATHS (newline or comma separated) and the staged set; refuses on a path the
 *                         lane did not name.
 *   commit-msg <file>     appends `Lane: <id>` when LANE_ID (or INSTINCT_AGENT_ID) is set and the message has no
 *                         trailer. Never refuses: a missing id leaves the message exactly as it was.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** A trailer line, at the end of the message, naming one lane. */
const LANE_TRAILER = /^Lane: \S+$/m;

/** LANE_PATHS is a list; a newline or a comma separates entries, and blanks are ignored. */
export function parseLanePaths(value) {
  return String(value ?? "")
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** The staged paths this lane did not name. Empty when the lane named none: nothing declared, nothing refused. */
export function undeclaredStagedPaths(staged, declared) {
  if (declared.length === 0) return [];
  const named = new Set(declared);
  return staged.filter((path) => !named.has(path));
}

export function messageCarriesLane(text) {
  return LANE_TRAILER.test(String(text ?? ""));
}

/** The message with the trailer appended, or unchanged when there is no lane id or one is already there. */
export function withLaneTrailer(text, lane) {
  const message = String(text ?? "");
  if (!lane || messageCarriesLane(message)) return message;
  return `${message.replace(/\s+$/, "")}\n\nLane: ${lane}\n`;
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

/** The lane id this clone recorded at install time, or "" when none was recorded. */
export function recordedLaneId(cwd = process.cwd()) {
  try {
    return execFileSync("git", ["config", "--get", "lane.id"], { cwd, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

export function stagedPaths(cwd = process.cwd()) {
  const out = git(["diff", "--cached", "--name-only", "-z"], cwd);
  return out.split("\u0000").filter(Boolean);
}

function refusal(paths) {
  const lines = paths.map((path) => `  ${path}`);
  return [
    "lane-guard: refusing this commit.",
    "",
    "The index carries work this lane did not name:",
    ...lines,
    "",
    "A commit made from whatever happens to be staged is how #5772 carried four branches' work and nearly reverted",
    "c94c91214. Name every path you mean to commit:",
    "",
    "  LANE_PATHS=$'path/one\\npath/two' git commit -m \"...\"",
    "",
    "or commit through the lane helper, which names them for you and adds the trailer:",
    "",
    "  node scripts/laneCommit.mjs --lane <agent-id> --message-file <file> -- path/one path/two",
    "",
    "Anything above that you did not mean to commit: git restore --staged <path> (before the first commit in a",
    "fresh repository, where there is no HEAD to restore from: git rm --cached <path>)",
  ].join("\n");
}

function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "pre-commit") {
    const declared = parseLanePaths(process.env.LANE_PATHS);
    const undeclared = undeclaredStagedPaths(stagedPaths(), declared);
    if (undeclared.length === 0) return 0;
    console.error(refusal(undeclared));
    return 1;
  }
  if (mode === "commit-msg") {
    const file = rest[0];
    if (!file) return 0;
    // PROCESS-lane-attribution (29 Dec 2026): the id comes from the environment when a lane sets it, and otherwise
    // from the clone itself. `scripts/sync-clone.mjs --install-hook` records it once as `lane.id`, so a plain
    // `git commit -m` in a synced clone carries the trailer with no helper and no environment at commit time.
    const lane = process.env.LANE_ID || process.env.INSTINCT_AGENT_ID || recordedLaneId();
    const before = readFileSync(file, "utf8");
    const after = withLaneTrailer(before, lane);
    if (after !== before) writeFileSync(file, after);
    return 0;
  }
  console.error("lane-guard: usage: laneGuard.mjs pre-commit | commit-msg <message-file>");
  return 2;
}

// Run only as a command: scripts/laneCommit.mjs imports the rules above and must not trigger this.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
