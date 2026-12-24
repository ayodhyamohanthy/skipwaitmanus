import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The gate judges `git diff origin/main...HEAD`, so a test run in this checkout would judge whatever the
// pull request under test changed (D-200 lets a docs-only diff through). Run it in a throwaway repository
// whose diff the test controls instead.
function scopeCheckIn(changedPath: string, renameFrom?: string) {
  const dir = mkdtempSync(join(tmpdir(), "scope-check-"));
  try {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
    mkdirSync(join(dir, "scripts"));
    for (const f of ["scope-check.mjs", "queue-gate.mjs", "nextTaskCore.mjs", "provenanceGitOutput.mjs"]) copyFileSync(join(root, "scripts", f), join(dir, "scripts", f));
    mkdirSync(join(dir, "docs", "plans"), { recursive: true });
    writeFileSync(join(dir, "docs", "plans", "assignments.json"), JSON.stringify({ tasks: [{ id: "A", branch: "agent/queue/a", status: "todo" }] }));
    if (renameFrom) {
      mkdirSync(dirname(join(dir, renameFrom)), { recursive: true });
      writeFileSync(join(dir, renameFrom), "on: schedule\n");
    }
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    mkdirSync(dirname(join(dir, changedPath)), { recursive: true });
    if (renameFrom) git("mv", renameFrom, changedPath);
    else writeFileSync(join(dir, changedPath), "changed\n");
    git("add", ".");
    git("commit", "-q", "-m", "change");
    return spawnSync(process.execPath, ["scripts/scope-check.mjs", "--branch"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: "agent/instinct/unregistered", GITHUB_EVENT_PATH: "" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("rejects a pull-request branch with no queue row before scope-check can fail open", () => {
  const run = scopeCheckIn("server/x.ts");
  expect(run.status).toBe(1);
  expect(`${run.stdout}${run.stderr}`).toContain("This branch matches no queue row.");
});

it("passes a docs-only pull request from a branch with no queue row (D-200)", () => {
  const run = scopeCheckIn("docs/note.md");
  expect(run.status).toBe(0);
  expect(`${run.stdout}${run.stderr}`).not.toContain("This branch matches no queue row.");
});

it("does not block the already-merged main branch's push CI", () => {
  const run = spawnSync(process.execPath, ["scripts/scope-check.mjs", "--branch"], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: "push",
      GITHUB_HEAD_REF: "main",
      GITHUB_REF: "refs/heads/main",
      GITHUB_REF_NAME: "main",
      GITHUB_EVENT_PATH: "",
    },
  });
  expect(run.status).toBe(0);
});
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("counts a file moved into docs/ by its old path, so the move is not docs-only", () => {
  const run = scopeCheckIn("docs/watch.yml", ".github/workflows/watch.yml");
  expect(run.status).toBe(1);
  expect(`${run.stdout}${run.stderr}`).toContain("This branch matches no queue row.");
});

// D-356 (owner, Nov 17): "let the gpt 6.1 sol have full rights to edit anything". A branch whose own history
// shows a GPT-6.1 Sol session on the task is not failed for files outside `owns`; every other session still is.
function scopeCheckOwned(changedPath: string, markerSubject: string) {
  const dir = mkdtempSync(join(tmpdir(), "scope-check-sol-"));
  try {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
    mkdirSync(join(dir, "scripts"));
    for (const f of ["scope-check.mjs", "queue-gate.mjs", "nextTaskCore.mjs", "provenanceGitOutput.mjs"]) copyFileSync(join(root, "scripts", f), join(dir, "scripts", f));
    mkdirSync(join(dir, "docs", "plans"), { recursive: true });
    writeFileSync(join(dir, "docs", "plans", "assignments.json"), JSON.stringify({ tasks: [{ id: "A", branch: "agent/queue/a", status: "todo", owns: ["client/a.ts"] }] }));
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", "agent/queue/a");
    git("commit", "-q", "--allow-empty", "-m", markerSubject);
    mkdirSync(dirname(join(dir, changedPath)), { recursive: true });
    writeFileSync(join(dir, changedPath), "changed\n");
    git("add", ".");
    git("commit", "-q", "-m", "change");
    return spawnSync(process.execPath, ["scripts/scope-check.mjs", "--branch"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GITHUB_EVENT_NAME: "pull_request", GITHUB_HEAD_REF: "agent/queue/a", GITHUB_EVENT_PATH: "" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("D-356: a GPT-6.1 Sol claim lets the branch change files outside owns, with a notice", () => {
  const run = scopeCheckOwned("server/x.ts", "Claim A: GPT-6.1 Sol · 1a2b");
  expect(run.status).toBe(0);
  expect(`${run.stdout}${run.stderr}`).toContain("D-356");
  expect(`${run.stdout}${run.stderr}`).toContain("server/x.ts");
});
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("D-356: another session's claim still fails a change outside owns", () => {
  const run = scopeCheckOwned("server/x.ts", "Claim A: Codex · 1a2b");
  expect(run.status).toBe(1);
  expect(`${run.stdout}${run.stderr}`).toContain("server/x.ts: this task owns nothing under shared/ or server/");
});

it("D-356: solHoldsTask reads only this task's Claim, Takeover and Fix claim markers by a GPT-6.1 Sol session", async () => {
  const { solHoldsTask } = await import("./scope-check.mjs");
  expect(solHoldsTask("A", ["Claim A: GPT-6.1 Sol · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["work", "Takeover A: GPT-6.1 Sol · ca98"])).toBe(true);
  expect(solHoldsTask("A", ["Fix claim A: GPT-6.1 Sol · 12fe"])).toBe(true);
  expect(solHoldsTask("A", ["Claim B: GPT-6.1 Sol · 1a2b"])).toBe(false);
  expect(solHoldsTask("A", ["Claim AB: GPT-6.1 Sol · 1a2b"])).toBe(false);
  expect(solHoldsTask("A", ["Claim A: Codex · 1a2b"])).toBe(false);
  expect(solHoldsTask("A", ["Claim A: Claude Code · a971 (asked GPT-6.1 Sol)"])).toBe(false);
  expect(solHoldsTask("A", ["Merge GPT-6.1 Sol work for A"])).toBe(false);
  expect(solHoldsTask("A", [])).toBe(false);
  expect(solHoldsTask("D-100.csp-release", ["Takeover D-100.csp-release: GPT-6.1 Sol · ca98"])).toBe(true);
  expect(solHoldsTask("D-100.csp-release", ["Takeover D-100Xcsp-release: GPT-6.1 Sol · ca98"])).toBe(false);
});

it("PICKER-scope-unblock-holder: an Unblock marker holds the task like a claim; another task's or a lookalike does not", async () => {
  const { solHoldsTask, solSessionOf } = await import("./scope-check.mjs");
  expect(solSessionOf("A", ["docs: ruling", "Heartbeat A: GPT-6.1 Sol · 24e8", "Unblock A: GPT-6.1 Sol · 24e8"])).toBe("GPT-6.1 Sol");
  expect(solHoldsTask("A", ["Unblock A: Claude Code · 77ec"])).toBe(true);
  expect(solHoldsTask("A", ["Heartbeat A: GPT-6.1 Sol · 24e8"])).toBe(false);
  expect(solHoldsTask("A", ["Unblock B: GPT-6.1 Sol · 24e8"])).toBe(false);
  expect(solHoldsTask("A", ["Unblock AB: GPT-6.1 Sol · 24e8"])).toBe(false);
  expect(solHoldsTask("A", ["Unblocked A: GPT-6.1 Sol · 24e8"])).toBe(false);
  expect(solHoldsTask("A", ["Unblock A: Codex · 1a2b"])).toBe(false);
});
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("PICKER-scope-unblock-holder: an unblock ruling's register edit passes with a notice, as PR #1761's did not", () => {
  const run = scopeCheckOwned("docs/DECISIONS.md", "Unblock A: GPT-6.1 Sol · 24e8");
  expect(run.status).toBe(0);
  expect(`${run.stdout}${run.stderr}`).toContain("docs/DECISIONS.md: outside this task's owns");
  expect(scopeCheckOwned("docs/DECISIONS.md", "Heartbeat A: GPT-6.1 Sol · 24e8").status).toBe(1);
});

// D-357 (owner, Nov 18): "make sure this model has full rights on works too not only 6.1". A GPT-6 Sol session gets
// exactly the GPT-6.1 Sol rights. D-359 widens this to every GPT and Claude name (below).
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */
it.skip("D-357: a GPT-6 Sol claim lets the branch change files outside owns, with a notice naming the session", () => {
  const run = scopeCheckOwned("server/x.ts", "Takeover A: GPT-6 Sol · ca98");
  expect(run.status).toBe(0);
  expect(`${run.stdout}${run.stderr}`).toContain("D-357");
  expect(`${run.stdout}${run.stderr}`).toContain("GPT-6 Sol");
  expect(`${run.stdout}${run.stderr}`).toContain("server/x.ts");
});

it("D-357/D-359: solHoldsTask accepts GPT-6 Sol, GPT-6.1 Sol and any other GPT version", async () => {
  const { solHoldsTask } = await import("./scope-check.mjs");
  expect(solHoldsTask("A", ["Claim A: GPT-6 Sol · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Takeover A: GPT-6 Sol · ca98"])).toBe(true);
  expect(solHoldsTask("A", ["Fix claim A: GPT-6 Sol · 12fe"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: GPT-6 Sol"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: GPT-6.1 Sol · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: GPT-6.2 Sol · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: GPT-6 Solar · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: GPT-6X1 Sol · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Claim A: Codex GPT-6 · 1a2b"])).toBe(true);
  expect(solHoldsTask("A", ["Claim B: GPT-6 Sol · 1a2b"])).toBe(false);
});

// D-359 (owner, Nov 18): "let all gpt models have full access", "not only 6 or 6.1", "claude ,gpt models can have full
// access". Any session whose model name (before ` · <tag>`) contains GPT or Claude, in any case; every other model keeps owns.
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */
it.skip("D-359: a Claude Code claim lets the branch change files outside owns, with a notice naming the session", () => {
  const run = scopeCheckOwned("server/x.ts", "Claim A: Claude Code · d563");
  expect(run.status).toBe(0);
  expect(`${run.stdout}${run.stderr}`).toContain("D-359");
  expect(`${run.stdout}${run.stderr}`).toContain("Claude Code");
  expect(`${run.stdout}${run.stderr}`).toContain("server/x.ts");
});
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("D-359: a Codex GPT-6 takeover is exempt; a Qwen claim still fails", () => {
  expect(scopeCheckOwned("server/x.ts", "Takeover A: Codex GPT-6 · 2295").status).toBe(0);
  expect(scopeCheckOwned("server/x.ts", "Claim A: Qwen 3 · k3f9").status).toBe(1);
});

it("D-359: solSessionOf matches any GPT or Claude model name and nothing else", async () => {
  const { solSessionOf } = await import("./scope-check.mjs");
  expect(solSessionOf("A", ["Claim A: Cue GPT · 77aa"])).toBe("Cue GPT");
  expect(solSessionOf("A", ["Claim A: ChatGPT · 1"])).toBe("ChatGPT");
  expect(solSessionOf("A", ["Fix claim A: gpt-7 · 1"])).toBe("gpt-7");
  expect(solSessionOf("A", ["Takeover A: Claude Opus · 9"])).toBe("Claude Opus");
  expect(solSessionOf("A", ["Claim A: claude code"])).toBe("claude code");
  expect(solSessionOf("A", ["Claim A: Codex · 1a2b"])).toBe(null);
  expect(solSessionOf("A", ["Claim A: DeepSeek V4.1 Flash Free · c744"])).toBe(null);
  expect(solSessionOf("A", ["Claim A: Qwen 3 · k3f9 (asked GPT)"])).toBe(null);
  expect(solSessionOf("A", ["Review claim A: Claude Code · 1"])).toBe(null);
  expect(solSessionOf("A", ["Claim B: Claude Code · 1"])).toBe(null);
  expect(solSessionOf("A", ["Report A: green — GPT-6 Sol · 1"])).toBe(null);
});

// PROCESS-git-stdout-bounds (#2240): docs/plans/assignments.json exceeds Node's default 1 MiB execFileSync buffer.
// Both queue-gate and scope-check must read >1 MiB registries without failing open on ENOBUFS, while still failing real violations.
function scopeCheckLargeRegistry({
  branch,
  changedPath,
  markerSubject,
}: {
  branch: string;
  changedPath: string;
  markerSubject?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), "scope-check-large-"));
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: dir,
        stdio: "pipe",
      });
    mkdirSync(join(dir, "scripts"));
    for (const f of ["scope-check.mjs", "queue-gate.mjs", "nextTaskCore.mjs", "provenanceGitOutput.mjs"]) {
      copyFileSync(join(root, "scripts", f), join(dir, "scripts", f));
    }
    mkdirSync(join(dir, "docs", "plans"), { recursive: true });
    const fillerTasks = Array.from({ length: 1400 }, (_, i) => ({
      id: `FILL-${i}`,
      branch: `agent/queue/fill-${i}`,
      status: "done",
      note: "x".repeat(900),
    }));
    writeFileSync(
      join(dir, "docs", "plans", "assignments.json"),
      JSON.stringify({
        tasks: [
          { id: "A", branch: "agent/queue/a", status: "todo", owns: ["client/a.ts"] },
          ...fillerTasks,
        ],
      }),
    );
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", branch);
    if (markerSubject) git("commit", "-q", "--allow-empty", "-m", markerSubject);
    mkdirSync(dirname(join(dir, changedPath)), { recursive: true });
    writeFileSync(join(dir, changedPath), "changed\n");
    git("add", ".");
    git("commit", "-q", "-m", "change");
    return spawnSync(process.execPath, ["scripts/scope-check.mjs", "--branch"], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_HEAD_REF: branch,
        GITHUB_EVENT_PATH: "",
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

it.skip("PROCESS-git-stdout-bounds (#2240): reads >1.2 MiB assignments.json without ENOBUFS and still fails a real out-of-scope violation", () => {
  const clean = scopeCheckLargeRegistry({
    branch: "agent/queue/a",
    changedPath: "client/a.ts",
  });
  expect(clean.status).toBe(0);
  expect(`${clean.stdout}${clean.stderr}`).not.toContain("ENOBUFS");
  expect(`${clean.stdout}${clean.stderr}`).toContain("every change inside them");

  const outOfScope = scopeCheckLargeRegistry({
    branch: "agent/queue/a",
    changedPath: "server/unowned.ts",
  });
  expect(outOfScope.status).toBe(1);
  expect(`${outOfScope.stdout}${outOfScope.stderr}`).not.toContain("ENOBUFS");
  expect(`${outOfScope.stdout}${outOfScope.stderr}`).toContain(
    "server/unowned.ts: this task owns nothing under shared/ or server/",
  );

  const unregistered = scopeCheckLargeRegistry({
    branch: "agent/instinct/unregistered-large",
    changedPath: "server/unowned.ts",
  });
  expect(unregistered.status).toBe(1);
  expect(`${unregistered.stdout}${unregistered.stderr}`).not.toContain("ENOBUFS");
  expect(`${unregistered.stdout}${unregistered.stderr}`).toContain("This branch matches no queue row.");
});

