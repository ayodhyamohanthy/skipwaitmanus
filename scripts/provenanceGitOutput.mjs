/**
 * PROCESS-provenance-loader-bounds: the single bounded Git output reader that both
 * production provenance loaders use.
 *
 * The trusted registry on main is already 1,620,441 bytes, and `execFileSync`
 * aborts a read above its default 1MiB output buffer with ENOBUFS/SIGTERM. Both
 * wrappers caught that abort as "unreadable", so a transport limit was being
 * reported as absent evidence.
 *
 * This module is transport only: no policy, no network, no claim, no registry
 * editing, no trust decision. It keeps the wrappers' existing semantics exactly:
 * a spawn error, a non-zero status or output above the bound throws, and each
 * wrapper's nullable adapter turns that throw into `null` as before.
 *
 * Bound: 64MiB of aggregate stdout for one read. Rationale: the measured registry
 * is about 1.6MiB, the per-artifact schema limit is 16MiB, and a read may
 * legitimately carry several artifacts; the existing source-reader precedent in
 * scripts/review-gate.mjs uses the same 64MiB figure. The bound is finite and
 * named so the aggregate read cannot become an unbounded allocation, and a read
 * above it fails closed instead of returning a truncated buffer. Truncated bytes
 * must never be parsed as evidence.
 */
import { spawnSync } from "node:child_process";

export const GIT_OUTPUT_LIMIT_BYTES = 64 * 1024 * 1024;

/**
 * Runs Git and returns its stdout as text.
 *
 * @param {string[]} args Git arguments, without the executable name.
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, limitBytes?: number, trim?: boolean }} [options]
 * @returns {string}
 * @throws when Git cannot start, exits non-zero, or writes more than the bound.
 * Non-zero exit errors retain `status` so callers can distinguish a Git predicate's
 * false result (for example `diff --quiet` exiting 1) from an unreadable command.
 */
/**
 * How long a git command may take before it is killed.
 *
 * Measured on 20 Dec 2026 from the machine the picker runs on, against this repository: a full-history clone
 * 36.5 s (the worst successful network git operation measured), an incremental fetch 0.22 s, `ls-remote` 0.23 s,
 * a push of a new branch 1.23 s, a no-op push 0.47 s. The bound is 120 s, 3.3x the worst measured success and
 * about 100x the push case, so a slow network is not turned into a false stop.
 *
 * Before this, the reader was "bounded" only in output size: `spawnSync` had no `timeout`, so a stalled
 * connection or a credential prompt blocked the picker indefinitely with the run lock held, and only the
 * 15-minute hung-holder takeover cleared it (owner report, 20 Dec 2026).
 */
export const GIT_TIMEOUT_MS = 120_000;

/** The bound in force: GIT_TIMEOUT_MS, or SKIPWAIT_GIT_TIMEOUT_MS when a test or a diagnostic sets it. */
export function gitTimeoutMs(env = process.env) {
  const raw = Number(env.SKIPWAIT_GIT_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : GIT_TIMEOUT_MS;
}

export function readGitOutput(args, options = {}) {
  const { cwd, env = process.env, limitBytes = GIT_OUTPUT_LIMIT_BYTES, trim = true, timeoutMs = gitTimeoutMs(env) } = options;
  if (!Array.isArray(args) || !args.length) throw new Error("git read needs arguments");
  if (!Number.isFinite(limitBytes) || limitBytes <= 0) throw new Error("git read needs a positive output bound");
  const result = spawnSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: limitBytes,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  });
  if (result.error?.code === "ETIMEDOUT" || result.signal === "SIGKILL") {
    throw Object.assign(new Error(`git ${args[0]} did not finish in ${Math.round(timeoutMs / 1000)}s and was stopped`), { status: null, timedOut: true });
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = String(result.stderr ?? "").trim();
    throw Object.assign(
      new Error(`git ${args[0]} failed with status ${result.status}${detail ? `: ${detail}` : ""}`),
      { status: result.status },
    );
  }
  const output = result.stdout ?? "";
  return trim ? output.trim() : output;
}

/** A throwing reader with the wrapper's argument shape: `git(...args)`. */
export function boundedGitReader(options = {}) {
  return (...args) => readGitOutput(args, options);
}

/** A nullable reader: unreadable history becomes `null`, never a stale substitute. */
export function nullableBoundedGitReader(options = {}) {
  const read = boundedGitReader(options);
  return (...args) => {
    try {
      return read(...args);
    } catch {
      return null;
    }
  };
}
