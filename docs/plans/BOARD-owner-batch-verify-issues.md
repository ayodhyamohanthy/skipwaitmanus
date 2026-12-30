# BOARD-owner-batch-verify-issues: the owner batch page asks to confirm and close four One Tap issues, two already closed on GitHub

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9000000.md) · `agent/queue/board-owner-batch-verify-issues` · no dependencies. Implementation needs a separate assignment.

**Human:** the owner batch page (`docs/plans/OWNER-batch-20261230.md`, D-1000000) is the owner's one read for the owner-bound rows (D-434 (3)). Its line for `QA-verify-fixed-bug-issues` (`:30`) asks him to "Confirm #2935, #2914, #2890 and #2850 with the Google account picker on Android" and "Close the four issues". On GitHub, #2890 and #2850 have been closed since 22 Dec 2026 19:26 UTC; only #2935 and #2914 are open. The row, its packet Status line and `docs/qa/fixed-bug-issues-verification.md` still repeat the four-issue condition, so the owner reading the page would look for two closed issues or double-close them.

## Evidence (30 Dec 2026 19:04 UTC / 31 Dec 2026 IST; origin/main `c2cbaabd6c93e2514a77da2bba90549a15613ef1`)

- **The batch page line (`docs/plans/OWNER-batch-20261230.md:30`):** "| `QA-verify-fixed-bug-issues` | Confirm #2935, #2914, #2890 and #2850 with the Google account picker on Android. | Close the four issues. | `docs/plans/QA-verify-fixed-bug-issues.md` |".
- **GitHub issue state (queried 30 Dec 2026 19:04 UTC):** `#2890` **CLOSED** at `2026-12-22T19:26:30Z` (`state_reason: completed`, `closed_by: ayodhyamohanthy`); `#2850` **CLOSED** at `2026-12-22T19:26:12Z` (`completed`, same account); `#2935` **OPEN**; `#2914` **OPEN**.
- **The row (`docs/plans/rows/1113-QA-verify-fixed-bug-issues.json`):** `status: "owner"`, `syncedTo: "D-921"`; its note ends: "remaining condition: the owner confirms #2935 #2914 #2890 #2850 with the Google account picker on Android (docs/qa/fixed-bug-issues-verification.md)."
- **The packet (`docs/plans/QA-verify-fixed-bug-issues.md:90`):** the latest Status line reads "owner — D-921 (CEO review, 20 Dec 2026) — carrier PR #3472 merged `9508dc9a2` on 2026-12-19T02:23:36Z; 10 issues closed with live evidence; remaining condition: the owner confirms #2935 #2914 #2890 #2850 with the Google account picker on Android (`docs/qa/fixed-bug-issues-verification.md`)." The packet's last change is that 20 Dec line (`git log -- docs/plans/QA-verify-fixed-bug-issues.md`); nothing after 22 Dec updates it.
- **The QA record (`docs/qa/fixed-bug-issues-verification.md:146-148`):** "- Left open with the exact remaining check: **#2935, #2914, #2890, #2850** (4) — each needs the owner's own Google account picker on Android; a `review` report carries this so the owner can confirm them on his device or a row can be registered for a device check."
- **Not a duplicate, and not covered by PR #4083.** Open pull request #4083 ("QA-verify-fixed-bug-issues: re-check the four One Tap issues on the current release (build ahead of the owner hold, D-399)") is another session's draft on the row's branch; it does not change the owner's ask and is outside this row's `owns`. No open pull request or row names the stale four-issue ask (checked 30 Dec 2026 19:04 UTC; open PR titles checked for `verify-fixed|2935|2914|2890|2850|One Tap`).

## What to build (`owns`)

`docs/plans/OWNER-batch-20261230.md`, `docs/plans/QA-verify-fixed-bug-issues.md`, `docs/plans/rows/1113-QA-verify-fixed-bug-issues.json`, `docs/qa/fixed-bug-issues-verification.md`, this packet and its row file. Docs only.

1. **`docs/plans/OWNER-batch-20261230.md:30`** — the ask becomes "Confirm #2935 and #2914 with the Google account picker on Android (#2890 and #2850 are already closed on GitHub, 22 Dec 2026)." and the outcome "Close the two open issues."; keep the packet link. Every other row and line of the page stays byte-identical (the page also carries the D-2000000 tables (3a)/(3b); do not touch them).
2. **`docs/plans/QA-verify-fixed-bug-issues.md`** — append one Status line under the D-921 line: note that #2890 and #2850 were closed on GitHub on 22 Dec 2026 19:26 UTC, that the remaining condition is the owner's confirmation of #2935 and #2914, and that no issue was closed or edited by this build. Leave every earlier line unchanged.
3. **`docs/plans/rows/1113-QA-verify-fixed-bug-issues.json`** — replace the note's closing condition with the two open issues: "remaining condition: the owner confirms #2935 and #2914 with the Google account picker on Android (#2890 and #2850 are already closed on GitHub, 22 Dec 2026 19:26 UTC)"; set `syncedTo: "D-9000000"`; keep `status: "owner"` and every other field; keep the file canonical (`node scripts/queueJsonCanonical.mjs --check`).
4. **`docs/qa/fixed-bug-issues-verification.md:146-148`** — replace the "Left open with the exact remaining check" bullet so it records #2890 and #2850 closed on GitHub 22 Dec 2026 19:26 UTC and the remaining check as **#2935, #2914** (2), keeping the following "No issue was closed on code reading alone; no test, code or config changed." line unchanged.
5. **Nothing else.** No issue is closed, reopened, relabelled or edited; no row leaves `owner`; no other row file, packet or PR changes; PR #4083 stays as it is.

## Red-first check (fails before the change)

Before the edit, `grep -n "2890" docs/plans/OWNER-batch-20261230.md docs/plans/QA-verify-fixed-bug-issues.md docs/qa/fixed-bug-issues-verification.md docs/plans/rows/1113-QA-verify-fixed-bug-issues.json` matches the four-issue condition in each file (batch page line 30, packet line 90, QA record lines 146-148, row note) and none of them says "closed". After the edit, the batch page line 30 and the QA record name only #2935 and #2914 as the remaining check and state that #2890 and #2850 were closed on GitHub 22 Dec 2026 19:26 UTC; the row JSON is canonical and `status` is still `"owner"`. Record both runs in the Status line.

## 10/10 precheck (D-437)

- **Truth (D-153):** the batch page, the row note, the packet and the QA record say what GitHub shows: two issues open (#2935, #2914), two closed 22 Dec 2026.
- **Any reader:** four single-line docs edits; no layout, control or route.
- **Privacy and truth:** no issue is touched; only the public closed state is recorded.
- **No new cost or risk:** docs only; no runtime, data or provider change; no row leaves `owner`.

## Acceptance

- The red-first grep shows the four-issue wording before and the two-issue wording plus the closure dates after; `all` other lines of the four files unchanged.
- `node scripts/queueJsonCanonical.mjs --check` and `node scripts/taskRows.mjs --check` pass; `validateAssignments` 0 errors; docs-only PR with every check green on the exact head (D-082).

## Sources

- `docs/plans/OWNER-batch-20261230.md:30`; `docs/plans/QA-verify-fixed-bug-issues.md:8,48-51,82,90,109`; `docs/qa/fixed-bug-issues-verification.md:127-148`; `docs/plans/rows/1113-QA-verify-fixed-bug-issues.json`; `docs/decisions/D-921.md` (table: `docs/DECISIONS.md`), `docs/decisions/D-1000000.md`; `D-434`, `D-153`, `D-437`, `D-085`, `D-515`.
- Live GitHub reads, 30 Dec 2026 19:04 UTC: `gh issue view 2935|2914|2890|2850` — #2935 OPEN, #2914 OPEN, #2890 CLOSED 2026-12-22T19:26:30Z, #2850 CLOSED 2026-12-22T19:26:12Z; `gh pr view 4083` title; open PR titles scan (108 open PRs) for `verify-fixed|2935|2914|2890|2850|One Tap`.
- `git log -- docs/plans/QA-verify-fixed-bug-issues.md` on `c2cbaabd6c`: last change 20 Dec 2026 (the D-921 status line).

## Status

- BOARD-owner-batch-verify-issues: done — a8178a0d1e — verify re-sync by DeepSeek · fa78 — 2026-12-31: PR #7298 checks green on the exact head (18 pass, 3 skipping); main shows the two-issue ask at `docs/plans/OWNER-batch-20261230.md:30` and the #2890/#2850 closures in `docs/qa/fixed-bug-issues-verification.md:146-147`, the `QA-verify-fixed-bug-issues` Status line and row 1113's note; `queueJsonCanonical --check` and `taskRows --check` pass, `validateAssignments` 0 errors; no issue was closed or edited and row 1113 stays `owner`.
