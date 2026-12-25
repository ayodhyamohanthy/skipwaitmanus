#!/usr/bin/env node
/**
 * PROCESS-assignments-per-row (D-1267): read the row register from a Git ref.
 *
 * The register is `docs/plans/rows/`: `_meta.json` holds the top-level fields and one
 * `<number>-<row-id>.json` file holds each row object verbatim. This reads the whole directory at a
 * pinned commit with one `git ls-tree` and one `git cat-file --batch`, never one process per row, and
 * returns the same document shape the old single `docs/plans/assignments.json` had: `{...meta, tasks}`.
 * A ref with no register, or a row file that cannot be parsed, reads as null: callers fail closed.
 */
import { spawnSync } from "node:child_process";
import { ROWS_DIR, ROWS_META, rowRegisterFromFiles } from "./nextTaskCore.mjs";

export const GIT_READ_LIMIT_BYTES = 64 * 1024 * 1024;

/**
 * The row register at `commit`, or null when the ref has none or it cannot be read.
 * `run` is injectable so tests can pin the batch parser without a repository.
 */
export function readRowRegisterAt(commit, { cwd, env = process.env, run = spawnSync } = {}) {
  if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) return null;
  const ls = run("git", ["ls-tree", "-r", "--name-only", commit, ROWS_DIR], { cwd, env, encoding: "utf8", maxBuffer: GIT_READ_LIMIT_BYTES });
  if (ls.status !== 0) return null;
  const paths = String(ls.stdout ?? "")
    .split("\n")
    .map(line => line.trim())
    .filter(path => path.startsWith(`${ROWS_DIR}/`) && path.endsWith(".json"));
  if (!paths.includes(ROWS_META)) return null;
  const batch = run("git", ["cat-file", "--batch"], {
    cwd,
    env,
    input: `${paths.map(path => `${commit}:${path}`).join("\n")}\n`,
    maxBuffer: GIT_READ_LIMIT_BYTES,
  });
  if (batch.status !== 0) return null;
  // cat-file --batch sizes are bytes, so the stream is parsed as bytes and each object decoded after slicing:
  // slicing a decoded string by a byte count would overrun on any multi-byte row (München, 東京).
  const out = Buffer.isBuffer(batch.stdout) ? batch.stdout : Buffer.from(String(batch.stdout ?? ""), "utf8");
  const texts = new Map();
  let at = 0;
  for (const path of paths) {
    const nl = out.indexOf(0x0a, at);
    if (nl < 0) return null;
    const header = out.subarray(at, nl).toString("utf8");
    at = nl + 1;
    if (header.endsWith(" missing")) continue;
    const size = Number(header.split(" ").pop());
    if (!Number.isFinite(size) || size < 0 || at + size > out.length) return null;
    texts.set(path, out.subarray(at, at + size).toString("utf8"));
    at += size + 1; // cat-file --batch ends every object with one newline
  }
  const metaText = texts.get(ROWS_META);
  if (metaText === undefined) return null;
  const files = [];
  for (const path of paths) {
    if (path === ROWS_META) continue;
    const text = texts.get(path);
    if (text === undefined) return null;
    files.push({ name: path.slice(ROWS_DIR.length + 1), text });
  }
  try {
    return rowRegisterFromFiles(metaText, files);
  } catch {
    return null;
  }
}
