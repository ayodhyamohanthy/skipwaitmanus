# Instructions for AI coding agents

**Read [`docs/BRIEF.md`](../docs/BRIEF.md) first** — the one-page brief every AI model starts from (D-073). The full rules follow; they win any conflict with the brief.

**Owner says `build`, `resume`, `continue` or `next`?** Continue current work, never restart an old plan. First follow [the current-instruction preflight](../docs/BUILD_CONTINUITY.md) (D-225): fetch current main, read latest instructions and decisions plus the previous repo-only outcome, check goal alignment and ownership, then use `node scripts/next-task.mjs --claim "<your model name>"`. Read its assignment against those decisions before implementation; stale or conflicting context holds only the affected task. Claude handles intelligence/reasoning; other tools develop. Keep the picker's exact session-tagged name for later flags. The picker is not proof that the preflight was read.

**Super administrator (D-400, FOUNDER-LOCKED).** `ayodhya@skipwait.me` (founder) is the permanent super administrator, with superior access over every administrator; `admin@skipwait.me` is the delegable administrator. No administrator, route, script or job may remove, suspend or demote the super administrator. The founder address lives only in `server/_core/adminIdentity.ts` and is never configurable. Rule: AGENTS.md "Super administrator rule".

All instructions for this repository live in [`AGENTS.md`](../AGENTS.md) — read it first, starting with section 0, together with the decision register [`docs/DECISIONS.md`](../docs/DECISIONS.md) (its table runs oldest to newest, so read the newest entries at the end; it wins over every other doc).
Pick work only from the priority queue in [`docs/KIT_V4_BUILD_PLAN.md`](../docs/KIT_V4_BUILD_PLAN.md) §3b through the picker: it claims on origin, your first commit on the task branch sets the §3b row (or, when several tasks share that row, your line in the packet's Status section; the picker says which, D-134), which reaches `main` with the work, and a claim nobody pushed to (commit or `--heartbeat`) for 2 hours is free (D-083, D-085). Every change updates every affected markdown doc in the same push (D-068).

## Automatic next task (D-235, owner, Oct 29 2026, 23:56 IST)
After each bounded handoff (a Tier 1 draft pull request, a landing or a reported block), report the actual outcome with `--report`, push your own work, rerun the current-instruction preflight (`docs/BUILD_CONTINUITY.md`) and take the next task the picker hands you that your role may take (D-225), without waiting for another `build`. One packet at a time, not one packet per session. Never take your own review, and never bypass a held lane, missing authentication or approval, a platform session or usage limit, or a free-only limit. Stop only for a real blocker, no eligible work, an explicit stop or a session limit, and report that exact reason instead of asking the owner to choose routine work.

## Keep going: the next row is the default (owner, 3 Jan 2027)

The end of a task is not the end of a run: after any handoff, claim the next row with `node scripts/next-task.mjs --claim
"<your session name>"` and start it. A run ends for exactly three reasons, and the last line says which: the queue is empty, you
are blocked and the blocker is recorded where the next session reads it (`--report blocked`), or you need a decision, a
credential or an approval only the owner or Instinct can give and you have asked in writing. A landing slot held by another
lane, a row claimed by another builder whose claim moved inside the last 2 hours, a red `main`, a failed `git pull`, an issue
someone else filed or a picker that answered with a review are not reasons to stop: take the next eligible row. A failed pull is
recovered, not reported. Filing an issue is not finishing the work: if you reproduced a defect and have the failing test, fix it
and open the pull request.
