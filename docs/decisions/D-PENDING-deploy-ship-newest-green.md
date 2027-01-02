---
id: D-PENDING
date: 2027-01-02
status: active
affects: Reverses DEPLOY-honour-dispatched-head's refusal to substitute; `scripts/deployTargetDecision.mjs`, the resolve-target job in `.github/workflows/deploy-api.yml`
---
**When the head a Deploy API run was dispatched for reached no CI verdict, the run ships the newest main commit whose own CI concluded green, provided production is an ancestor of that commit; both commits are named in the log and the run summary.**

**Evidence / source.** Owner instruction, 2 Jan 2027, after six consecutive main tips were superseded before their CI finished (b6c8d057, 633cb756, f8cddce4, 6ee41801, d161521d, f3692d5b) and no deploy reached production for over an hour: "The deploy should take the newest commit whose CI reached a verdict, not insist on the exact tip. A commit that passed and then got buried by two more merges is still a commit that passed, and deploying it is strictly better than deploying nothing."

**Supersedes · affects.** Reverses DEPLOY-honour-dispatched-head (1 Jan 2027), which refused substitution because substituting is what made every Deploy API run red on 1 Jan. That refusal treated the substitution as the fault; the fault was substituting without naming what was shipped, which this decision fixes by requiring both commits in the reason, the log and the run summary.

**Guards.** Taken only when all three hold: the requested head has a refused verdict (no verdict of its own), a different green main commit is nameable, and `git merge-base --is-ancestor <live> <green>` says production is behind it, so nothing production carries is dropped. Any of the three failing keeps the run blocked with its existing reason. A substitution is never silent: the reason names the requested head, the shipped commit and why the requested head could not ship.
