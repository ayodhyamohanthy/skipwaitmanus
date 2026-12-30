#!/usr/bin/env node
/**
 * PROCESS-lane-attribution (29 Dec 2026): the one way a lane commits.
 *
 * Every lane commits as "Instinct Build Lane <instinct@skipwait.me>", so the log cannot say which lane wrote what,
 * and a commit made from whatever the index happens to hold is how #5772 carried four branches' work in one commit
 * and nearly reverted c94c91214. This helper closes both: it takes the lane's own id and the paths it means to
 * commit, refuses when the index carries anything else, commits with explicit paths so the index is never the
 * source of what goes in, and puts `Lane: <agent-id>` in the message.
 *
 *   node scripts/laneCommit.mjs --lane agent-01ABC... --message-file /tmp/msg.md -- src/a.ts src/b.ts
 *   node scripts/laneCommit.mjs --lane agent-01ABC... --message "one line" -- src/a.ts
 *
 * The lane id may come from the environment instead (`LANE_ID` or `INSTINCT_AGENT_ID`), and the message may be
 * given on stdin with `--message-file -`. Nothing here reaches the network and nothing here pushes.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { undeclaredStagedPaths, withLaneTrailer, stagedPaths } from "./laneGuard.mjs";

function fail(message) {
  console.error(`laneCommit: ${message}`);
  process.exit(1);
}

function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf("--");
  const options = separator >= 0 ? args.slice(0, separator) : args;
  const paths = separator >= 0 ? args.slice(separator + 1).filter(Boolean) : [];

  let lane = "";
  let messageFile = "";
  let message = "";
  for (let i = 0; i < options.length; i += 1) {
    const option = options[i];
    const value = options[i + 1];
    if (option === "--lane") { lane = value ?? ""; i += 1; continue; }
    if (option === "--message-file") { messageFile = value ?? ""; i += 1; continue; }
    if (option === "--message") { message = value ?? ""; i += 1; continue; }
    fail(`unknown option ${option}`);
  }
  lane = lane || process.env.LANE_ID || process.env.INSTINCT_AGENT_ID || "";
  if (!lane) fail("no lane id: pass --lane <agent-id> or set LANE_ID");
  if (paths.length === 0) fail("no paths: name every path you mean to commit after --");

  // The message, from a file, from the flag, or from stdin with --message-file -.
  const text = messageFile === "-" ? readFileSync(0, "utf8") : messageFile ? readFileSync(messageFile, "utf8") : message;
  if (!text.trim()) fail("no commit message: pass --message-file <path> or --message <text>");

  // The index is checked, not trusted. A path staged by another branch or an earlier session is exactly what this
  // refuses, and the message names it so the lane can unstage it or name it deliberately.
  const undeclared = undeclaredStagedPaths(stagedPaths(), paths);
  if (undeclared.length > 0) {
    console.error("laneCommit: refusing this commit. The index carries work this lane did not name:");
    for (const path of undeclared) console.error(`  ${path}`);
    console.error("");
    console.error("Name every path you mean to commit, or unstage the rest: git restore --staged <path> (git rm --cached <path> before the first commit)");
    process.exit(1);
  }

  // Explicit paths, so the commit is exactly what was named even when the index holds more.
  const scratch = mkdtempSync(join(tmpdir(), "lane-commit-"));
  const file = join(scratch, "message");
  writeFileSync(file, withLaneTrailer(text, lane));
  try {
    execFileSync("git", ["commit", "-F", file, "--", ...paths], { stdio: "inherit" });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  // One read back, not two: this repository is large and every git call here costs seconds.
  const [subject = "", trailer = ""] = execFileSync("git", ["log", "-1", "--format=%s%x00%(trailers:key=Lane,valueonly)"], { encoding: "utf8" }).split("\u0000");
  console.log(`laneCommit: committed "${subject.trim()}" as ${trailer.trim() || lane}`);
}

main();
