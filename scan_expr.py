#!/usr/bin/env python3
"""Read-only scan: `${{ }}` expressions inside `run:` blocks of .github/workflows.

An expression inside `run:` is substituted into the script text BEFORE bash parses it,
so any value someone else can author (a PR title, a branch name, a commit message, a CI
error message, a dispatch input) can carry $(...) or a backtick and run.
"""
import glob
import json
import re
import sys

import yaml

EXPR = re.compile(r"\$\{\{(.*?)\}\}", re.S)

# Values the workflow itself produces and that cannot carry other people's text.
SAFE_EXACT = {
    "github.sha", "github.repository", "github.repository_owner", "github.run_id",
    "github.run_number", "github.run_attempt", "github.workflow", "github.job",
    "github.action", "github.actor", "github.workspace", "github.token",
    "strategy.job-index", "strategy.job-total", "matrix.shard",
}
SAFE_PREFIX = ("needs.", "steps.", "job.", "env.", "matrix.", "secrets.")

# Text another person can author, however it arrives.
RISK_TOKENS = [
    "github.event.pull_request.title", "github.event.pull_request.body",
    "github.event.pull_request.head.ref", "github.event.pull_request.head.label",
    "github.event.issue.title", "github.event.issue.body",
    "github.event.head_commit.message", "github.event.head_commit.author",
    "github.event.commits", "github.event.comment.body",
    "github.event.review.body", "github.event.discussion.title",
    "github.event.workflow_run.head_branch", "github.event.workflow_run.display_title",
    "github.event.workflow_run.head_commit.message", "github.event.workflow_run.name",
    "github.event.inputs", "inputs.", "github.head_ref", "github.ref_name",
    "github.event.ref", "github.event.ref_name", "github.event.release.name",
    "github.event.release.body", "github.event.pages", "github.event.label.name",
    "github.event.sender.login", "github.triggering_actor",
]


def classify(expr: str) -> str:
    e = " ".join(expr.split())
    low = e.lower()
    if any(t in low for t in RISK_TOKENS):
        return "RISK"
    if e in SAFE_EXACT or low in SAFE_EXACT:
        return "safe"
    if any(low.startswith(p) or low.startswith(" " + p) for p in SAFE_PREFIX):
        return "own-output"
    return "REVIEW"


def main() -> int:
    rows = []
    files = sorted(glob.glob(".github/workflows/*.yml") + glob.glob(".github/workflows/*.yaml"))
    for path in files:
        try:
            doc = yaml.safe_load(open(path))
        except Exception as exc:  # noqa: BLE001
            print(f"{path}: unparsable ({exc})", file=sys.stderr)
            continue
        for job_name, job in (doc.get("jobs") or {}).items():
            for step in (job.get("steps") or []):
                run = step.get("run")
                if not isinstance(run, str):
                    continue
                step_name = step.get("name") or step.get("id") or "(unnamed)"
                for m in EXPR.finditer(run):
                    expr = m.group(1)
                    kind = classify(expr)
                    if kind in ("safe", "own-output"):
                        continue
                    rows.append({
                        "file": path, "job": job_name, "step": step_name,
                        "expr": " ".join(expr.split())[:160], "kind": kind,
                    })
    risk = [r for r in rows if r["kind"] == "RISK"]
    review = [r for r in rows if r["kind"] == "REVIEW"]
    print(f"workflows scanned: {len(files)}")
    print(f"hits: {len(rows)}  RISK (text someone else can author): {len(risk)}  REVIEW (unknown provenance): {len(review)}")
    print()
    print("== RISK, by file")
    per_file = {}
    for r in risk:
        per_file.setdefault(r["file"], []).append(r)
    for f, rs in sorted(per_file.items(), key=lambda kv: -len(kv[1])):
        print(f"{f}: {len(rs)}")
        for r in rs[:4]:
            print(f"    [{r['job']}] {r['step'][:52]}: {{{{ {r['expr']} }}}}")
    print()
    print("== REVIEW (own-output-looking but not matched as safe), by expression")
    counts = {}
    for r in review:
        counts[r["expr"]] = counts.get(r["expr"], 0) + 1
    for expr, n in sorted(counts.items(), key=lambda kv: -kv[1])[:15]:
        print(f"  {n:3d}  {expr}")
    json.dump(rows, open("/tmp/expr_scan.json", "w"), indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
