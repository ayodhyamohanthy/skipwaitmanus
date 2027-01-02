// D-083: what the queue picker prints for each decision. Pure: the same pick
// and context always print the same steps, which scripts/nextTask.test.ts pins.
import { epicSummaries, releaseLandingHold, sanitizeName, slugOf } from "./nextTaskCore.mjs";

export function renderReleaseLights(release) {
  return [
    "LIVE RELEASE — seven lights (D-212)",
    `Web SHA: ${release.sha ?? "unknown"} · API SHA: ${release.apiSha ?? "unknown"}`,
    ...release.lights.map(l => `${l.number}. ${l.label}: ${l.state} — ${l.detail}`),
    releaseLandingHold(release) ? "Confirmed red: landings only are held except registered incident/release fixes and documentation-only pull requests (D-520 (5)); branch work continues."
      : "No confirmed live-release landing hold; unknown is not green and never holds work by itself.",
    "",
  ].join("\n");
}

export function renderReadAllowanceStatus(stats) {
  const rest = Number(stats?.restCounted ?? 0);
  const hits = Number(stats?.cacheHits304 ?? 0);
  const gql = Number(stats?.graphqlFallbacks ?? 0);
  const rem = stats?.remaining != null && Number.isFinite(stats.remaining) ? String(stats.remaining) : "unknown";
  const reset = stats?.resetEpochSec && Number.isFinite(stats.resetEpochSec)
    ? new Date(stats.resetEpochSec * 1000).toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ")
    : "unknown";
  const gqlPart = gql > 0 ? `, ${gql} via GraphQL fallback` : "";
  return `GitHub reads: ${rest} counted REST, ${hits} from cache (304)${gqlPart} · allowance remaining: ${rem} (resets ${reset})`;
}

const CMD = "node scripts/next-task.mjs";
const PENDING_DECISION = "If the pull request adds a `docs/decisions/D-PENDING-*.md` file, run `node scripts/decision-id-assign.mjs --base origin/main` on the branch, commit the rename and `id:` rewrite, and push before merging (D-1275, D-1289).";
const land = [
  "Run `node scripts/scope-check.mjs <id>` before you push: it reads the task's declared `owns` from origin/main and fails on any change outside them (PICKER-owns-scope).",
  "Probe every other open branch of the same goal for conflicts: `git merge-tree $(git merge-base origin/main origin/<a>) origin/<a> origin/<b> | grep -c '^+<<<<<<<'` must print 0.",
  "Land under D-082: push the branch, open the pull request, mark it ready and turn on auto-merge (squash), and wait until every check on that exact commit is green and main's own CI is green.",
  "Then land it with GitHub's squash-merge button (`gh pr merge <number> --squash`; never `--admin`, `--merge` or `--rebase`, DEPLOY-squash-only, D-200). If that push is refused because main moved, merge the latest origin/main into your branch, re-run the full gate, push, wait until every check on the new commit is green and merge again; never force-push.",
  "Watch main's CI and both deploys to the end and run the live check from docs/BRIEF.md \"How to ship\".",
  "The merged pull request is already done for the picker: never open a follow-up pull request only to mark this row done or to record landing or live evidence; send that evidence in your `--report` note (D-520 (4)).",
  "If anything goes red, revert or fix your commit before anything else.",
  "After the live check: delete the task branch and its marker branches on origin and locally with `node scripts/branch-cleanup.mjs --apply --only <task id>`.",
];

/** D-200 (5): a fresh worktree has no packages; installing the pinned lockfile is always allowed, never a block. */
const INSTALL = "pnpm install --frozen-lockfile";
const INSTALL_WHY = "a fresh worktree has no packages, and missing ones fail as TS2688/TS5101 or 'vitest not found' (REGISTER-520, Oct 24). It installs only the versions pinned in pnpm-lock.yaml, so it is always allowed, whatever your session says about installing (D-200 (5)).";
const head = (title, lines) => [`NEXT: ${title}`, ...lines, ""].join("\n");
const steps = list => list.map((s, i) => `${i + 1}. ${s}`).join("\n");
/** PICKER-session-worktree (D-388): the session tag after " · " (else the whole name), as a safe folder suffix. */
const tagOf = who => {
  const name = String(who ?? "");
  const raw = name.includes(" · ") ? name.split(" · ").pop() : name;
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "session";
};
/** One helper builds every printed worktree folder, so two sessions on one machine never share one (D-388). */
export const worktreeDirFor = (base, who) => `../skipwaitmanus-wt/${base}-${tagOf(who)}`;
/** The picker never touches a folder itself; the session checks it before using it (D-388). */
const REUSE = "(if it already exists and is clean, use it; if it holds uncommitted changes, stop and report instead of using it)";
/**
 * D-520 (3): a branch the picker handed you can be checked out, often with uncommitted changes, in another worktree of
 * this clone (a quiet holder's). Git then refuses a second checkout and sessions reported the row blocked for days.
 * The session saves that work to origin without touching the folder, then continues in its own detached worktree.
 */
export const salvageLine = (branch, who) => `If git refuses because ${branch} is already checked out in another worktree, or that worktree holds uncommitted changes, never report the row blocked: this pick is yours (D-520 (3)). Run \`node scripts/salvage-worktree.mjs <that worktree's folder> --as "${who}"\` (it saves those changes and any unpushed commits on origin under agent/salvage/ and never touches that folder), then \`git worktree add --detach ${worktreeDirFor(slugOf(branch), who)} origin/${branch}\`, merge the saved work in with \`git merge --no-edit <the commit it prints>\` when it belongs to this task, and push with \`git push origin HEAD:${branch}\`.`;
// PICKER-worktree-reclaim (owner, 1 Jan 2027): the folders this line creates are what fills the disk. The picker now
// reclaims idle ones itself (scripts/next-task.mjs, once an hour, 24-hour idle guard), and the hand-out says the rest:
// the session that made the folder removes it once its work is merged, rather than leaving it for a sweep that only
// happens on a laptop somebody is typing on.
const RECLAIM = "When this branch is merged, remove this worktree: `git worktree remove <the folder above>` (the picker also sweeps idle ones hourly, so a forgotten folder is reclaimed rather than kept forever).";
const worktree = (branch, who) => `Work in your own worktree, never by switching branches in a shared checkout: git fetch origin && git worktree add ${worktreeDirFor(slugOf(branch), who)} ${branch} ${REUSE}. ${salvageLine(branch, who)} Then run \`${INSTALL}\` before your first \`pnpm check\`: ${INSTALL_WHY} ${RECLAIM}`;
/** D-085: origin is the only place other agents can see; a claim nobody pushes to for 2 hours is free again. */
const keepAlive = who => `Push your branch after every commit. Before any step that may take over an hour without a commit (the full gate, a long test run), run \`${CMD} --heartbeat --as "${who}"\`: a claim nobody has pushed to for 2 hours is handed to the next agent (D-085). Before you stop for any reason, commit (a WIP commit is fine) and push.`;
const unclear = "If anything is unclear, a test fails for a reason the packet does not give, or the call is the owner's: stop, write the question in your status line (your §3b row, or your line in the packet's Status section when the row is shared), push the branch and ask the owner. Never guess about money, sign-in, identity or privacy.";
/** D-085: the team reports every priority's status to the CEO (Claude Code), green or not. */
const report = (task, who) => `When you stop, land, open a pull request or get blocked, report to the CEO: \`${CMD} --report <green|red|blocked|review|landed> --task ${task.id} --as "${who}" --note "<one line: what is green, what is not, what you need; no secrets or personal data>"\` (D-085). If you cannot take a task for a reason of your own session (an instruction not to touch it, a tool or permission you lack), never report it blocked: that holds it for every agent. Run this picker again with \`--avoid ${task.id}\` added (repeat the flag, or use one comma list, \`--avoid a,b\`), and it hands you something else. A red report holds its lane and the tasks that depend on it, not every lower independent task, until a newer report on the task (or a newer green CI run on its pull request) clears it; a blocked one stands until a green or landed report, or any report from a session that neither raised the block nor holds the task, clears it (D-200, D-309).`;
const yours = who => `This is already yours (${who}): nothing new was claimed, and no other agent will be given it. Finish it before anything else (queue rule 2).`;
/** D-235: after a bounded handoff the session reports, reruns the preflight and takes the next eligible task. */
const nextTask = `Then rerun the preflight (\`docs/BUILD_CONTINUITY.md\`) and take the next eligible task \`${CMD}\` hands you (D-235; one packet at a time).`;
/** D-085: pending work ranked above your own comes first; your own claim stays yours, pushed. */
/** D-134: where a task's status goes: its own §3b row, or, when several tasks share that row, its line in its packet's Status section. */
const statusAt = task => task.sharedRow ? `its line in the Status section of ${task.packet ?? "its packet"} (\"${task.id}: ...\"; the §3b row \"${task.row}\" is shared by several tasks, so never edit it)` : `the §3b row \"${task.row}\"`;

/** PROCESS-assignments-per-row (D-1267): a row's own file in docs/plans/rows/, named by its id. */
const rowFileOf = task => `docs/plans/rows/*-${task.id}.json`;// D-315: work handed out ahead of unfinished dependencies so no session idles; it never lands before them.
// D-399: work handed out on a row parked for the owner or waiting on a block; it never lands from here.
const parkedLines = pick => (pick.parked ? [`BUILD AHEAD OF A HOLD (D-399): ${pick.task.id} is not landable now because ${pick.parked}, and nothing else was free, so you build it now instead of waiting. Build only what the packet already decides, on its own branch from current origin/main, and open a draft pull request; never land it, never mark it done, never clear the block yourself. Do not make an owner call in code or docs: prices, plan contents, legal text, the login rule, settings, secrets, spending, a production switch or anything posted in the owner's name stay as written, and each such question goes in ${statusAt(pick.task)} as a question. When the row returns to todo or its block clears, the picker hands its landing out as usual; then merge origin/main into the branch first. If the packet has nothing left to build without the owner's answer, push what you have, report it with \`${CMD} --report review\`, and run the picker again.`] : []);
// D-407 (4): a quiet built-ahead draft handed out to be kept current; it never lands from here.
const refreshLines = pick => (pick.refresh ? [`KEEP A BUILT-AHEAD DRAFT CURRENT (D-407 (4)): ${pick.task.id} cannot land yet (a dependency, an owner call or a block holds it) and ${pick.refresh}, and nothing else was free, so you keep it ready instead of waiting. In its own branch: merge origin/main, keep both sides of any conflict, make required CI green on the draft and push; then \`${CMD} --report review\` with the new head. never land it, never mark it done, never clear a block and never make an owner call (prices, plan contents, legal text, the login rule, settings, secrets, spending, a production switch). Do not take on new packet work here unless the packet already decides it.`] : []);
// D-412 (3): a pull request holding only status notes is unbuilt; it is never reviewed or landed as it is.
const statusOnlyLines = pick => (pick.statusOnly ? [`STATUS NOTES ARE NOT THE BUILD (D-412): pull request ${pick.pr ?? "on this branch"} changes only documentation (the packet, the task list or other Markdown) while ${pick.task.id} owns code. Build the implementation the packet describes on this branch first; the picker hands out no review or landing for it until the pull request carries that code, and never mark the row done from status notes.`] : []);
// PICKER-empty-landing (issue #3164): an open pull request whose own commits change no file is not built work.
const emptyPullLines = pick => (pick.emptyPull ? [`AN EMPTY PULL REQUEST IS NOT THE BUILD (issue #3164): ${pick.pr ? `pull request ${pick.pr}` : "the pull request on this branch"} changes no file against main. Every commit on ${pick.work} beyond main is a claim or takeover marker, a merge of main or an empty status commit, so there is nothing to land or make green and GitHub would merge nothing. Build the work the packet describes on this branch, then the picker hands out its landing as usual.`] : []);
const aheadLines = pick =>(pick.ahead?.length ? [`AHEAD OF ITS DEPENDENCIES (D-315): ${pick.ahead.join(", ")} ${pick.ahead.length === 1 ? "is" : "are"} not done yet, and nothing else was free, so you start this now instead of waiting. Work only on its own branch from current origin/main and open a draft pull request; never land it, never mark it done and never edit a dependency's files to make it pass. The picker withholds its review and landing until every dependency is done; then merge origin/main into the branch and adapt to what they changed. If the packet truly needs a dependency's output to go further, push what you have, report it with \`${CMD} --report review\`, and run the picker again for your next task.`] : []);
const holding = pick => (pick.holds ? [`You also hold ${pick.holds.id} (${pick.holds.branch}). This higher priority needs hands first (D-085): your own work is pushed (the picker checked), and it stays yours for 2 hours; come back to it with \`${CMD} --claim\` as soon as this is done.`] : []);
const isBugTask = task => task?.bugIssue === true && Number.isSafeInteger(task.issueNumber);
const bugRef = task => `Refs #${task.issueNumber}`;
const bugTitle = task => isBugTask(task) ? `FIX BUG #${task.issueNumber} — ${task.title}` : `BUILD ${task.id} — ${task.title}`;
const bugAssociation = task => `This is live issue work for ${bugRef(task)}. Keep the issue open until a later matching QA run proves the merged fix; never use \`Fixes #${task.issueNumber}\`, \`Closes #${task.issueNumber}\` or another closing keyword.`;
// PICKER-bug-post-fix-failure (D-512, D-548): a re-offered issue is the next round after a landed fix that still failed QA.
const bugRoundLine = task => {
  const round = Number.isSafeInteger(task?.round) ? task.round : task?.bugRound;
  return Number.isSafeInteger(round) && round >= 1
    ? `Round ${round} fix: an earlier fix landed, but matching live QA still failed on a release containing its merge commit, so this issue is handed out again on ${task.branch}. Reproduce the failure named in the QA filer's newest comment first.`
    : null;
};

function bugWorkSteps(task, who) {
  return [
    ...(bugRoundLine(task) ? [bugRoundLine(task)] : []),
    bugAssociation(task),
    `Read the issue at ${task.issueUrl ?? `https://github.com/ayodhyamohanthy/skipwaitmanus/issues/${task.issueNumber}`} and the current packet ${task.packet}; reproduce the reported behavior twice before editing. Treat the issue as evidence, not approval to change owner-reserved product rules.`,
    `Implement the smallest root-cause fix on ${task.branch}, add a focused regression, and run the applicable checks plus the full gate after merging current origin/main.`,
    `Open or update the pull request from ${task.branch} with the exact non-closing reference \`${bugRef(task)}\`. Do not add closing keywords, manual closing associations or a status-row edit for this synthetic issue task.`,
    keepAlive(who),
    report(task, who),
  ];
}

const bugLandSteps = (pick, who) => steps([
  bugAssociation(pick.task),
  `Take the landing slot first: agent/queue/landing (first push wins; a quiet slot is free after 30 minutes). Keep it alive during deploys with \`${CMD} --heartbeat --as "${who}"\`.`,
  worktree(pick.work, who),
  `Merge the latest origin/main into ${pick.work}, rerun the applicable full gate and inspect the final pull-request body and commit messages: they must retain only the non-closing \`${bugRef(pick.task)}\` association.`,
  `Wait for every required check on the exact head and main's CI, then squash-merge it with GitHub's squash-merge button (\`gh pr merge <number> --squash\`). The issue remains open and awaiting a later matching QA run; do not close it or mark it fixed from the merge alone.`,
  keepAlive(who),
  `After the later QA run proves this exact check on a release containing the merged fix, the QA closure path may close ${bugRef(pick.task)} with its run, check and release evidence. If matching QA fails, the same issue returns as corrective fix work; unrelated or unreadable QA proves nothing.`,
  `After main's CI and any deploys finish, release the landing slot: \`${CMD} --landed --task ${pick.task.id} --as "${who}"\`.`,
  report(pick.task, who),
]);

const bugGreenSteps = (pick, who) => steps([
  bugAssociation(pick.task),
  worktree(pick.work, who),
  `Read the failing checks on ${pick.pr}, fix them red-first without weakening tests, merge the latest origin/main and push the same issue branch.`,
  `Keep the pull request body associated with the issue using only \`${bugRef(pick.task)}\`; wait for required CI on the exact head.`,
  keepAlive(who),
  report(pick.task, who),
]);

function workSteps(task, who) {
  return [
    "Follow docs/DELEGATION.md §4 steps 4-8 exactly: the packet's tests first (they must fail for its reason), one step per commit, only the packet's files, then the full gate on your branch merged with the latest origin/main.",
    keepAlive(who),
    // D-370 (owner, Nov 20 2026): green required CI alone lands every pull request at every tier, so a
    // Tier 1 hand-out prints the same landing instruction Tier 2/3 does (PICKER-tier1-wording, D-389).
    `${land.join(" ")} In that same pull request set this task's "status" to "done" in its row file ${rowFileOf(task)} and ${statusAt(task)} to "done — <sha>". ${nextTask}`,
    unclear,
    report(task, who),
  ];
}

function buildSteps(task, who, date, branch) {
  if (isBugTask(task)) return steps([worktree(branch, who), ...bugWorkSteps(task, who)]);
  return steps([
    worktree(branch, who),
    `Read docs/BRIEF.md, then ${task.packet}. Read nothing else unless the packet names it. The branch above replaces the packet's agent/<model>/... name.`,
    `First commit: set ${task.sharedRow ? statusAt(task) : `the docs/KIT_V4_BUILD_PLAN.md §3b row "${task.row}"`} to "in progress — ${who} — ${date} — branch ${branch}".`,
    ...workSteps(task, who),
  ]);
}

/** Where a half-built branch stopped: its row, its commits, its pull request. */
function resumeSteps(task, who, branch) {
  if (isBugTask(task)) return steps([worktree(branch, who), bugAssociation(task), `See where the fix stopped: \`git log --oneline origin/main..origin/${branch}\` and any uncommitted changes. Reproduce the issue before continuing.`, ...bugWorkSteps(task, who)]);
  return steps([
    worktree(branch, who),
    `See where it stopped before touching anything: ${statusAt(task)}, \`git log --oneline origin/main..origin/${branch}\`, and any uncommitted changes in your worktree. Read docs/BRIEF.md and ${task.packet ?? "the row"}.`,
    ...workSteps(task, who),
  ]);
}

/** D-074: a Tier 1 change lands only as reviewed; a commit pushed after the pass verdict was never reviewed. */
const unreviewed = pick => `Before you land, take the head commit the pass verdict names on the pull request, or in the reviewer's report note on the board (the newest pass, if there were several), as <reviewed> and run \`git fetch origin && git log --no-merges --name-only --format="%h %s" <reviewed>..origin/${pick.work} ^origin/main\` and \`git log --merges --cc --format="%h %s" <reviewed>..origin/${pick.work} ^origin/main\`. Every commit the first lists, except one that only changes a row file under docs/plans/rows/ (the status commit a landing makes) and one that lists no file at all (an empty picker marker, D-315), and every merge the second shows with a diff hunk (a conflict resolution or an extra change, your own merge included) was never reviewed (D-074): do not land, and report it blocked to the CEO with --report blocked.`;

// D-344 (7), D-353 (1): a fixed landing checks the head its Fixed marker names, as the review gate does.
const fixedUnchanged = pick => `Before you land, take the head the newest Fixed marker names (the \`fixed <sha>\` line in its body on ${pick.lock}) as <fixed> and run \`git fetch origin && git log --no-merges --name-only --format="%h %s" <fixed>..origin/${pick.work} ^origin/main\`. Every commit it lists, except the status commit a landing makes (only a row file under docs/plans/rows/) and an empty picker marker, came after the fix: do not land, and report it blocked to the CEO with --report blocked. The CI review gate applies the same check.`;

const reviewSteps = (pick, who) => steps([
  `Before reading any code, record the head you review: \`git fetch origin && git rev-parse origin/${pick.work}\` gives <reviewed>; review exactly that commit, whatever arrives later, in its own worktree: \`git worktree add --detach ${worktreeDirFor(`review-${slugOf(pick.work)}`, who)} <reviewed>\` ${REUSE}, then \`${INSTALL}\` there before any test: ${INSTALL_WHY}`,
  pick.packet ? `Review the packet and its rows (not implementation code) on ${pick.work}; read docs/BRIEF.md and follow docs/DELEGATION.md §6, reproducing its claims.` : `Read docs/BRIEF.md and ${pick.task.packet}, then review exactly as docs/DELEGATION.md §6 says, reproducing every claim yourself.`,
  `Before posting, run \`git fetch origin && git log --no-merges --format="%h %s" <reviewed>..origin/${pick.work} ^origin/main\`: if it lists anything, review those commits too and record the new head as <reviewed>, or return findings. Name <reviewed> with your verdict, never a fresh rev-parse: a lander checks that nothing but clean merges of main came after it. Post it on the pull request if your tools can; if they cannot (git-only access), put "reviewed <reviewed>" in the note of a \`${CMD} --report review\` instead. The \`--verdict\` marker below is the record and is a plain git push: a GitHub review is never required.`,
  pick.packet ? `Pass: run \`${CMD} --verdict pass --task ${pick.task.id} --as "${who}"\`. Then re-run the failed CI jobs on the same exact head of ${pick.pr}. Keep the row at its packet stage; the existing D-190 packet landing follows only green CI and its independent pass.` : `Pass: run \`${CMD} --verdict pass --task ${pick.task.id} --as "${who}"\`. If you land it, first run the check in the landing steps: a commit after the one you reviewed, other than merges of main and the status commit, means do not land; report it blocked (D-074). Merge the latest origin/main into ${pick.work}, set this task's "status" to "done" in its row file ${rowFileOf(pick.task)}, push, then: ${land.join(" ")} Set ${statusAt(pick.task)} to "done — <sha>".`,
  `Findings: list each with file:line, severity and the failing test to add first, then run \`${CMD} --verdict findings --task ${pick.task.id} --as "${who}"\` and stop. The verdict moves the task to its fix stage; you never fix code you reviewed.`,
  `Run \`${CMD} --heartbeat --as "${who}"\` before any long step: a review lock nobody has pushed to for 2 hours goes to the next agent (D-085).`,
  report(pick.task, who),
]);

const fixSteps = (pick, who) => steps([
  `git fetch origin && git worktree add ${worktreeDirFor(`${slugOf(pick.work)}-fix`, who)} ${pick.work} ${REUSE}. Then run \`pnpm install\` before your first \`pnpm check\`: a fresh worktree has no dependencies, and missing ones fail as TS2688/TS5101 (REGISTER-520, Oct 24).`,
  `Read docs/BRIEF.md, ${pick.task.packet} and the findings on the pull request. Fix each one red-first on ${pick.work}, then re-run the full gate merged with the latest origin/main and push.`,
  keepAlive(who),
  `Run \`${CMD} --fixed --task ${pick.task.id} --as "${who}"\` once every fix is pushed, so the next run hands it back for review. Do not land it.`,
  report(pick.task, who),
]);

const greenSteps = (pick, who) => steps([
  worktree(pick.work, who),
  `Read the failing checks on ${pick.pr} and the §3b row "${pick.task.row}", then docs/BRIEF.md and ${pick.task.packet}.`,
  "Fix the failure red-first on the same branch (never skip, weaken or delete a test), merge the latest origin/main, re-run the full gate, push, and wait until every check on that exact commit is green.",
  keepAlive(who),
  // D-370 (owner, Nov 20 2026): a green Tier 1 pull request lands like Tier 2/3; no review stage is handed out.
  `Then land it: ${land.slice(1).join(" ")} In that same pull request set this task's "status" to "done" in its row file ${rowFileOf(pick.task)} and ${statusAt(pick.task)} to "done — <sha>". ${nextTask}`,
  report(pick.task, who),
]);

// D-190 (3), D-183: a packet pull request on its architect lock lands by the docs path, by anyone but its writer.
const packetLandSteps = (pick, who) => steps([
  `Take the landing slot first: agent/queue/landing (first push wins; a quiet slot is free after 30 minutes). Keep it alive during deploys with \`${CMD} --heartbeat --as "${who}"\`.`,
  worktree(pick.work, who),
  `Read docs/BRIEF.md and the §3b row "${pick.task.row}". Merge the latest origin/main into ${pick.work} (never rebase). In docs/plans/rows/ keep every row main has unchanged and add only the packet's rows (D-183); never push to the lock branch except that merge and its conflict resolution.`,
  "Run `node -e \"import('./scripts/nextTaskCore.mjs').then(async c => { const fs = await import('node:fs'); console.log(JSON.stringify(c.validateAssignments(c.readRowRegister(), p => fs.existsSync(p), c.parseDecisionRegister(fs.readFileSync('docs/DECISIONS.md', 'utf8'))))) })\"` (validateAssignments must print []) and `pnpm vitest run scripts/`; both must pass before you land.",
  PENDING_DECISION,
  `Land under D-082: wait until every check on that exact head of ${pick.pr} is green and main's own CI is green, then squash-merge it pinned to that head (\`gh pr merge <number> --squash\`; never a merge commit or a rebase-merge, DEPLOY-squash-only). If main moved, merge it again, re-run the two checks above and wait for the new head's checks; never force-push. If anything goes red, revert your merge before anything else.`,
  keepAlive(who),
  `After main's CI and any deploys finish, release the landing slot: \`${CMD} --landed --task ${pick.task.id} --as "${who}"\`.`,
  report(pick.task, who),
]);

const landSteps = (pick, who) => pick.packet ? packetLandSteps(pick, who) : steps([
  `Take the landing slot first: agent/queue/landing (first push wins; a quiet slot is free after 30 minutes). Keep it alive during deploys with \`${CMD} --heartbeat --as "${who}"\`.`,
  worktree(pick.work, who),
  `Read docs/BRIEF.md and the §3b row "${pick.task.row}". Merge the latest origin/main into ${pick.work} and re-run the full gate yourself; never land on someone else's word.`,
  ...(pick.tier1 ? [pick.fixed ? fixedUnchanged(pick) : unreviewed(pick)] : []),
  PENDING_DECISION,
  pick.tier1
    ? `Set this task's "status" to "done" in its row file ${rowFileOf(pick.task)}, push, then: ${land.join(" ")} Set ${statusAt(pick.task)} to "done — <sha>".`
    : `${land.join(" ")} In that same pull request set this task's "status" to "done" in its row file ${rowFileOf(pick.task)} and ${statusAt(pick.task)} to "done — <sha>".`,
  keepAlive(who),
  `After main's CI and both deploys finish, release the landing slot: \`${CMD} --landed --task ${pick.task.id} --as "${who}"\`.`,
  report(pick.task, who),
]);

// A claimed lock always exists on origin (the claim pushed it), so the worktree tracks it; branching from main would lose the claim marker.
const architectSteps = (pick, who, claimed) => steps([
  `git fetch origin && git worktree add ${worktreeDirFor(`architect-${slugOf(pick.lock)}`, who)} ${pick.lockExists || claimed ? pick.lock : `-b ${pick.lock} origin/main`} ${REUSE}. Then run \`pnpm install\` before your first \`pnpm check\`: a fresh worktree has no dependencies, and missing ones fail as TS2688/TS5101 (REGISTER-520, Oct 24). Never force-push this branch: its first commit is your claim.`,
  `Read the §3b row "${pick.task.row}", the task's note in its row file under docs/plans/rows/ and every decision it names in docs/DECISIONS.md.`,
  ...(pick.packetFindingsCommit ? [
    `Address the recorded packet findings (verdict ${pick.packetFindingsCommit.slice(0, 8)}) on ${pick.lock} and push your correction. Then run \`${CMD} --fixed --task ${pick.task.id} --as "${who}"\` to bind the fix to the published packet head. Required CI and the existing review gate decide whether it can land.`,
  ] : [
    "Write the packet in docs/plans/ exactly as docs/DELEGATION.md describes (goal, binding rules quoted, current behaviour verified in code with file:line, rulings, files in and out of scope, red-first tests, definition of done, review checklist, stop-and-ask). Any session records its rulings as register entries marked \"decided under D-200\" (D-200: no model holds the pen alone). A choice that changes an owner decision (prices, plan contents, legal text, live money, the login rule, referrer fairness) goes to the owner as `--report blocked` with the question; any other gap gets a stated, changeable assumption in the packet (D-109).",
    `In the same pull request update the row files under docs/plans/rows/: a packet-only task (its note says so: its work is the rows it adds) gets "status": "done" and its rows are added exactly as its packet's list gives them (the D-048 split, or the packet the CEO wrote); any other task gets its "packet", "status": "todo" and "syncedTo" set to the newest entry in docs/DECISIONS.md (its last row), so the next \`${CMD}\` hands it to a builder (D-134, D-202).`,
  ]),
  `${pick.packetFindingsCommit ? "Re-run required CI on the exact corrected head. Another session lands the packet when eligible (D-190)." : "Land it like any docs change (D-082: pull request, every check green on that exact commit)."} ${keepAlive(who)}`,
  report(pick.task, who),
]);

// D-085: the fix is committed on the lock branch itself, so every commit keeps the lock alive.
const fixMainSteps = (pick, who) => steps([
  `Work on the lock branch itself: git fetch origin && git worktree add ${worktreeDirFor(slugOf(pick.lock), who)} ${pick.lock} ${REUSE}. Then run \`pnpm install\` before your first \`pnpm check\`: a fresh worktree has no dependencies, and missing ones fail as TS2688/TS5101 (REGISTER-520, Oct 24). Never force-push it: its first commit is your claim.`,
  "Find the commit that turned main red (the run above and `gh run list --branch main --workflow CI`).",
  `Fix it red-first on ${pick.lock}, or revert that commit if the fix is not obvious. Nothing else: no other change rides along.`,
  keepAlive(who),
  `Open a pull request from ${pick.lock} and wait until every check on that exact commit is green: main is red, so this fix is the one push D-082 allows. Then land it with GitHub's squash-merge button (\`gh pr merge <number> --squash\`; never \`--admin\`, \`--merge\` or \`--rebase\`, DEPLOY-squash-only, D-200); if main moved, merge the latest origin/main into the lock branch, re-run the full gate, push, wait until every check on the new commit is green and merge again, never force-push. Watch main's CI and both deploys to the end, and run the live check from docs/BRIEF.md "How to ship".`,
  "Tell the owner what broke, which commit, and how you fixed it.",
  `After the live check: delete the task branch and its marker branches on origin and locally with \`node scripts/branch-cleanup.mjs --apply --only <task id>\`.`,
]);

const unblockSteps = (pick, who) => {
  const newer = pick.report.newer ?? [];
  const newerLines = newer.map(entry => {
    const at = Number.isFinite(entry.at) ? ` (${new Date(entry.at).toISOString()})` : "";
    return `- ${entry.status} — ${entry.who}${at}${entry.note ? `: ${entry.note}` : ""}`;
  });
  return steps([
    ...(newerLines.length ? [
      `Newer reports after the standing block (oldest first):\n${newerLines.join("\n")}\nRead these newer reports before ruling; a builder may have recorded an owner's word.`,
    ] : []),
    `Read the row "${pick.task.row}", its branch and pull request, and every decision it names.`,
    "Decide it under D-200 (any session that neither raised the block nor holds the task may: the best evidence wins, D-032) and record the ruling in docs/DECISIONS.md, or, if the call changes an owner decision (prices, plan contents, legal text, live money, the login rule, referrer fairness), set the task's status to \"owner\" in its row file under docs/plans/rows/ and put the question to the owner. A missing permission, tool or setting (a GitHub review you cannot post, an API that answers 403, missing node_modules) is not a ruling: record the verdict with --verdict, run pnpm install, or name the exact owner click needed, and move on.",
    `Run \`${CMD} --heartbeat --as "${who}"\` before any long step: an unblock lock nobody has pushed to for 2 hours goes to the next session (D-085, D-200).`,
    `Report before you land the ruling's pull request (once it lands from the unblock lock, the lock no longer names you): \`${CMD} --report review --task ${pick.task.id} --as "${who}" --note "<the ruling>"\`. That newer report releases every priority below it. Then answer the team where it will see it (the row and the pull request) and land the ruling.`,
    `If you cannot decide it either, report it \`blocked\` with the question: your unblock lock then stops holding anyone off, and the next session that did not raise the block takes it.`,
  ]);
};

const ceoSteps = () => steps([
  `Read the board above: every priority, top down, green or not, and the latest report from its team. A red or blocked priority comes first in its own lane: unblock any block you neither raised nor hold the task of (decide it under D-200, or move the task to "owner" in its row file under docs/plans/rows/ and ask the owner) before anything in that lane or depending on it moves; independent lower work proceeds in parallel (D-309).`,
  "Session-start sync (AGENTS.md §0): fetch main, read the newest entries in docs/DECISIONS.md, the queue (docs/plans/rows/, plan §3b) and plan §6; show the owner every decision since your last session.",
  "Re-analyse the business against the goal (the go-to global site for referrals, getting people referred faster, D-010/D-026): what is live, what the money and funnel numbers say (D-018 panel, D-054 analytics, D-065 money check), supply (D-064), and what users hit that we have not fixed. Find the highest-leverage gap.",
  "Turn it into decisions for the owner (rate each 1-10, give the strongest counter-argument, D-023), packets (docs/plans/, D-074) and the queue order in docs/plans/rows/ (any session may add or reorder rows through a docs pull request that says why, D-200).",
  "If the review found nothing to register, unblock, re-sync or change, land nothing (no decision file, no packet line, no pull request): say what you checked, with its base commit, in your handoff and run the picker again (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020270101084).",
  "Land those docs through a pull request with every check green (D-082). Then run the picker again: Claude Code sessions take builds like any other session once rows are open (D-200).",
]);

/** D-202: re-read the packet against every decision newer than its stamp and move the stamp. Docs only. */
const resyncSteps = (pick, who, register = null) => {
  const newest = register?.at(-1)?.id ?? "the newest entry in docs/DECISIONS.md";
  const since = pick.decisions?.length ? pick.decisions.join(", ") : "every entry after its stamp";
  return steps([
    `git fetch origin && git worktree add ${worktreeDirFor(`architect-${slugOf(pick.lock)}`, who)} ${pick.lockExists ? pick.lock : `-b ${pick.lock} origin/main`} ${REUSE}. Never force-push this branch: its first commit is the claim.`,
    `Read the decisions newer than this task's stamp (${since}), then the task's packet and the code paths it changes. If one of them changes what the packet says, the decision wins (D-032).`,
    `Re-sync the packet in docs/plans/: record how each newer decision changes it, or that the rule is unaffected, and set this task's "syncedTo" to "${newest}" in its row file under docs/plans/rows/ in the same commit. This is a docs change only: no code, no new behaviour.`,
    `Land it like any docs change: a pull request with every check green on that exact commit (D-082; a conflict-free docs change uses focused checks, Oct 23). ${keepAlive(who)}`,
    report(pick.task, who),
  ]);
};

/** D-986: a row whose own branch pull request merged while it is not done is verified by a re-sync, never rebuilt. */
const mergedPrResyncSteps = (pick, who, date) => {
  const pr = pick.mergedBranchPr;
  // D-1209 (PICKER-verify-carrier, issue #5357): a verification that rightly leaves the row open changes none of the
  // facts that handed it out (merged own-branch pull request, row not done, no landed report), so the same
  // verification came back again and again: GROUP-buyer-ui five times and GROWTH-perf-budget three times on 24 Dec
  // 2026. The verifier moves the open row to a fresh carrier, which is what #5184, #5330, #5356, #5360 and #5320 did.
  const stamp = /^\d{4}-\d{2}-\d{2}$/.test(String(date ?? "")) ? String(date).replaceAll("-", "") : "<yyyymmdd>";
  const carrier = `${pick.task.branch}-${stamp}`;
  return steps([
    `git fetch origin && git worktree add ${worktreeDirFor(`architect-${slugOf(pick.lock)}`, who)} ${pick.lockExists ? pick.lock : `-b ${pick.lock} origin/main`} ${REUSE}. Never force-push this branch: its first commit is the claim.`,
    `This is a verification re-sync (D-986), never a build: pull request #${pr.number} from this row's own branch ${pick.task.branch} merged (merge ${pr.mergeSha.slice(0, 9)}) while the row is still "${pick.task.status}" with no landed report. Do not rebuild the row or push to ${pick.task.branch}.`,
    `Read ${pick.task.packet} and verify the remaining live acceptance it names against the merged pull request #${pr.number} and the live site; record what passed and what did not in the packet Status section. A merged pull request alone never marks the row done.`,
    `In its row file under docs/plans/rows/, set ${pick.task.id}'s "status" to "done" only when every remaining live acceptance leg is verified, preserving its "syncedTo", "owns", "note" and every other field; otherwise leave the row open with the remaining leg recorded. When you mark it done, also set its packet Status line to "done — <sha>".`,
    `If the row stays open, in the same commit move its "branch" to the fresh carrier ${carrier} and change no other field but "dependsOn" (D-1209): pull request #${pr.number} on ${pick.task.branch} would otherwise hand this same verification out again. If another row owns the remaining leg, add that row to "dependsOn"; if the leg waits on the owner or a held release, say so in the packet Status so the next session reports it blocked instead of rebuilding.`,
    `Land the packet edit like any docs change: a pull request with every check green on that exact commit (D-082; a conflict-free docs change uses focused checks, Oct 23). ${keepAlive(who)}`,
    report(pick.task, who),
  ]);
};
/** D-1348 (PICKER-verify-merged-done): a batch-landed branch with no own-branch pull request is verified by a re-sync, never rebuilt. */
const landedBranchResyncSteps = (pick, who, date) => {
  const stamp = /^\d{4}-\d{2}-\d{2}$/.test(String(date ?? "")) ? String(date).replaceAll("-", "") : "<yyyymmdd>";
  const carrier = `${pick.task.branch}-${stamp}`;
  return steps([
    `git fetch origin && git worktree add ${worktreeDirFor(`architect-${slugOf(pick.lock)}`, who)} ${pick.lockExists ? pick.lock : `-b ${pick.lock} origin/main`} ${REUSE}. Never force-push this branch: its first commit is the claim.`,
    `This is a verification re-sync (D-1348), never a build: this row's branch ${pick.task.branch} landed in main with no own-branch pull request (batch-merged) while the row is still "${pick.task.status}" with no landed report. Do not rebuild the landed code or push to ${pick.task.branch}.`,
    `Read ${pick.task.packet} and check its acceptance line against the landed code in main and the live site; record what passed and what did not in the packet Status section. A merged branch alone never marks the row done.`,
    `In its row file under docs/plans/rows/, set ${pick.task.id}'s "status" to "done" only when the packet's acceptance line is verified, preserving its "syncedTo", "owns", "note" and every other field; otherwise leave the row open with the remaining leg recorded. When you mark it done, also set its packet Status line to "done — <sha>".`,
    `If the row stays open, in the same commit move its "branch" to the fresh carrier ${carrier} and change no other field but "dependsOn" (D-1209): ${pick.task.branch} would otherwise hand this same verification out again. If another row owns the remaining leg, add that row to "dependsOn"; if the leg waits on the owner or a held release, say so in the packet Status so the next session reports it blocked instead of rebuilding.`,
    `Land the packet edit like any docs change: a pull request with every check green on that exact commit (D-082; a conflict-free docs change uses focused checks, Oct 23). ${keepAlive(who)}`,
    report(pick.task, who),
  ]);
};
/** D-942: a latest landed report whose assignment row is not done is re-synced: mark the row done, never rebuild it. */
const landedReportResyncSteps = (pick, who) => steps([
  `git fetch origin && git worktree add ${worktreeDirFor(`architect-${slugOf(pick.lock)}`, who)} ${pick.lockExists ? pick.lock : `-b ${pick.lock} origin/main`} ${REUSE}. Never force-push this branch: its first commit is the claim.`,
  `Read the latest landed report for ${pick.task.id} and the merged pull request it names, then in its row file under docs/plans/rows/ set ${pick.task.id}'s "status" to "done", preserving its "syncedTo", "owns", "note" and every other field (D-942). Change no other row's status and do not rewrite the report stream.`,
  `If you hold the row's part (you built, reviewed, fixed, landed or unblocked it, or you are the CEO), emit its landed report: \`${CMD} --report landed --task ${pick.task.id} --as "${who}" --note "<PR and main reference>"\` (D-085).`,
  `Land it like any docs change: a pull request with every check green on that exact commit (D-082; a conflict-free docs change uses focused checks, Oct 23). ${keepAlive(who)}`,
  report(pick.task, who),
]);

/** D-202: the register block every pick opens with — the newest decisions, then the stop rule. */
const DECISIONS_SUMMARISED = 10;
const DECISION_SUMMARY_MAX = 160;
function decisionsBlock(pick, register) {
  if (!register?.length) return "";
  const stamp = pick.task?.syncedTo;
  const at = stamp ? register.findIndex(e => e.id === stamp) : -1;
  const first = Math.max(0, Math.min(register.length - 5, at < 0 ? register.length - 5 : at));
  const shown = register.slice(first).reverse();
  // D-361: the 10 newest with a short summary, every other entry by ID, so a stale syncedTo cannot push the
  // assignment past an agent's output limit; nothing D-202 requires is dropped.
  const summarised = shown.slice(0, DECISIONS_SUMMARISED);
  const named = shown.slice(DECISIONS_SUMMARISED).map(e => e.id);
  const short = title => (title.length > DECISION_SUMMARY_MAX ? `${title.slice(0, DECISION_SUMMARY_MAX - 1).trimEnd()}…` : title);
  return [
    "Newest decisions (read before you work):",
    ...summarised.map(e => `- ${e.id} · ${e.date} · ${short(e.title)}`),
    ...(named.length ? [`- Also newer than this task's syncedTo: ${named.join(", ")}`] : []),
    "Read each of these in full in docs/DECISIONS.md before you work.",
    `If any of these changes what your task says, stop and run \`${CMD} --report blocked "${pick.task?.id ?? "<task id>"}: conflicts with D-nnn"\` (D-032). A newer decision always beats an older packet, note or chat message.`,
  ].join("\n");
}

/** WAIT: for red main, for a red priority above you, or for your own blocked one, which another session or the owner clears (D-200). */
function waitLines(pick, who) {
  if (pick.mainRed) return [pick.reason, `The picker found no non-landing work for you right now (D-324), and nothing lands while main is red. Run this again in a few minutes. If you hold a claim, keep it alive: \`${CMD} --heartbeat --as "${who}"\`.`];
  if (pick.landing) return [pick.reason, `Only one landing at a time (D-082, PICKER-landing-slot), and ${pick.holder ?? "another session"} holds it. Do not wait for it: take non-landing work now (D-470, D-515 - no agent sits still for a held slot) and run this again when the slot frees. Keep any claim you hold alive with \`${CMD} --heartbeat --as "${who}"\`.`];
  if (pick.own) return [`${pick.reason}.`, `Push your work on ${pick.work}, tell the owner exactly what you need to go on, and stop. Run \`${CMD} --claim "${who}"\` again once it is unblocked.`];
  if (pick.blocked) return [`${pick.reason}. The block holds ${pick.gate}'s lane and the tasks that depend on it, not every lower independent task (D-109, D-309).`, `The picker found no other eligible independent work for you right now. Do not start anything ranked below ${pick.gate} that shares its lane or depends on it. Tell the owner you are waiting on ${pick.gate}; run this again after another session or the owner unblocks it (D-200).`];
  return [`${pick.reason}. A red or blocked priority holds its own lane and the tasks that depend on it, never every task ranked below it (D-109, D-309).`, `The picker found no other eligible independent work for you right now. Do not start anything ranked below ${pick.gate} that shares its lane or depends on it; help only if its holder asks. Run this again later, and keep any claim you hold alive with \`${CMD} --heartbeat --as "${who}"\`.`];
}

const HEALTH = { done: "done", green: "GREEN", red: "RED", progress: "in progress", open: "not started", owner: "waits for the owner" };
/** D-085: one board every agent reads — the priorities top down, green or not. */
/** PICKER-priority (D-509): the open rows at each level, on one line; null when the rows carry no level. */
const PRIORITY_ORDER = ["P0", "P1", "P2", "P3"];
function priorityLine(rows) {
  const counts = new Map(PRIORITY_ORDER.map(level => [level, 0]));
  let any = false;
  for (const r of rows) if (counts.has(r.priority)) { counts.set(r.priority, counts.get(r.priority) + 1); any = true; }
  if (!any) return null;
  return `Priority (D-509): ${PRIORITY_ORDER.map(level => `${level} ${counts.get(level)}`).join(" · ")} open. The highest level with eligible work is handed out first; first in, first out inside a level.`;
}

export function renderBoard(rows) {
  const lines = rows.map((r, i) => {
    const bits = [`${i + 1}. ${r.id} — ${r.title}`, r.role, `Tier ${r.tier}`, ...(r.priority ? [`${r.priority}${r.priorityRule ? ` (${r.priorityRule})` : ""}`] : []), HEALTH[r.health] ?? r.state, r.state];
    // D-1028: a row whose closure needs access no agent holds says what it waits for.
    if (r.needsAccess) bits.push(`needs ${r.needsAccess}: ${r.needsAccessReason}`);
    if (r.review) bits.push(`review ${r.review}${r.stage ? ` by ${r.stage}` : ""}`);
    else if (r.stage) bits.push(`unblocking: ${r.stage}`);
    // D-412 (4): a claim quiet past the 2-hour lease is free (D-085); name its last holder only as history.
    if (r.holder && r.free) bits.push(`free (last: ${r.holder}, quiet ${r.quietHours ?? "?"}h)`);
    else {
      if (r.holder) bits.push(r.holder);
      if (r.quietHours !== null && r.quietHours !== undefined) bits.push(`quiet ${r.quietHours}h`);
    }
    if (r.pr) bits.push(r.pr);
    if (r.prState) bits.push(`pr ${r.prState}`);
    if (r.pr && r.state !== "done") bits.push(`behind main ${Number.isSafeInteger(r.behindMain) && r.behindMain >= 0 ? r.behindMain : "unknown"}`);
    if (r.report) {
      bits.push(`report: ${r.report.status} — ${r.report.who}${r.report.note ? `: ${r.report.note}` : ""}`);
      if (r.report.status === "blocked" && Number.isFinite(r.blockAgeHours)) bits.push(`blocked ${r.blockAgeHours}h${r.blockWaitingForEvidence ? " · waiting for new evidence or 24h" : ""}`);
      const newer = r.report.newer ?? [];
      for (const entry of newer.slice(0, 3)) {
        bits.push(`then: ${entry.status} — ${entry.who}${entry.note ? `: ${entry.note}` : ""}`);
      }
      if (newer.length > 3) bits.push(`+${newer.length - 3} more`);
    }
    return bits.join(" · ");
  });
  const summaries = epicSummaries(rows).map(s => `${s.epic}: ${s.done}/${s.total} done, ${s.prs} PR, ${s.red} red, released: ${s.released.join(", ") || "none"}`);
  const levels = priorityLine(rows);
  return ["STATUS BOARD (priorities top down; a red or blocked one holds its lane and the tasks that depend on it)", ...(levels ? [levels] : []), ...summaries, ...lines, ""].join("\n");
}

/**
 * D-358 (owner, Nov 18 2026): "let no agent be blocked for taking a task". What a claim or preview prints: the board
 * header, one line per priority with counts and one pointer to `--status`, never a line per task, so an agent with an
 * output cap still reads its assignment. `--status` and the CEO review keep `renderBoard`.
 */
export function renderBoardSummary(rows) {
  const done = rows.filter(r => r.state === "done").length;
  const summaries = epicSummaries(rows).map(s => `${s.epic}: ${s.done}/${s.total} done, ${s.prs} PR, ${s.red} red, ${s.released.length} released`);
  const levels = priorityLine(rows);
  return [
    "STATUS BOARD (priorities top down; a red or blocked one holds its lane and the tasks that depend on it)",
    ...(levels ? [levels] : []),
    ...summaries,
    `${rows.length} tasks, ${done} done. Every task, holder and report: node scripts/next-task.mjs --status`,
    "",
  ].join("\n");
}

/** The steps for one pick. ctx: { who, date, claimed, register, requestedTask } (claimed = this run took the lock or holds it). */
function renderPickLegacy(pick, { who, date, claimed, register = null, requestedTask = null }) {
  const body = pickText(pick, { who, date, claimed, register, requestedTask });
  // D-202: every pick opens with the newest decisions, so no agent works from an old packet unseen.
  const block = decisionsBlock(pick, register);
  return block ? `${block}\n\n${body}` : body;
}

function pickText(pick, { who, date, claimed, register = null, requestedTask = null }) {
  const restriction = requestedTask ? ` --task ${requestedTask}` : "";
  const take = claimed ? "" : `\nNot claimed yet. To take it: ${CMD} --claim "<your model name>"${restriction}\n`;
  switch (pick.kind) {
    case "stop": return head("STOP", [pick.reason, "Tell the owner what failed; do not choose work yourself."]);
    case "wait": return head("WAIT", waitLines(pick, who));
    case "none": return head("NOTHING TO PICK", [
      "The picker found no eligible independent work: every task is done, claimed, waiting on another task, or waiting for another session or the owner:",
      ...pick.skipped.map(s => `- ${s.id}: ${s.reason}`),
      "Tell the owner; do not choose work yourself.",
    ]);
    case "unblock": return head(`UNBLOCK ${pick.task.id} — ${pick.task.title}`, [
      `${pick.report.who} reported it ${pick.report.status}${pick.report.note ? `: ${pick.report.note}` : ""}. Its lane and the tasks that depend on it wait on it; independent lower work may proceed (D-109, D-309). Lock ${pick.lock}${pick.from ? ` · taken over from ${pick.from}, quiet for 2 hours` : ""}.`,
      ...holding(pick),
      unblockSteps(pick, who),
    ]) + take;
    case "ceo": return head("CEO REVIEW (D-085)", [
      ...(pick.board ? [renderBoard(pick.board)] : []),
      // PICKER-never-idle: a session the queue would have left waiting does this review instead (scripts/nextTaskStandIn.mjs).
      ...(pick.standIn ? [
        `The queue has nothing else you may take right now: ${pick.standIn.held}. That hold stands; this review is your work meanwhile, so you never wait. Run the picker again after it: held work is handed out as soon as it frees.`,
        `Start with ${pick.standIn.focus}. Before you add a row, check the board and the open pull requests for one that already covers it.`,
      ] : ["Nothing is left for you: no red main, nothing of yours open, no block you may clear, no packet, review, landing or build. The queue:"]),
      ...pick.skipped.map(s => `- ${s.id}: ${s.reason}`),
      ceoSteps(),
    ]);
    case "fix-main": return head(`FIX RED MAIN (P0) — ${pick.sha.slice(0, 8)}`, [
      `Failing run: ${pick.url} · lock ${pick.lock}${pick.from ? ` · taken over from ${pick.from}, quiet for 2 hours` : ""}`,
      fixMainSteps(pick, who),
    ]) + take;
    case "review": return head(`REVIEW ${pick.task.id} — ${pick.task.title}`, [
      `Tier 1 · pull request ${pick.pr} · branch ${pick.work} · review lock ${pick.lock}`,
      `No session of your model may have built or fixed this (D-151; built by ${pick.builder ?? "unknown"}). For work built or fixed outside the picker, check the pull request's commits and comments and the task's reports on the board for a build, takeover or fix by your model; if you find one, post no verdict and report it blocked to the CEO. A review or findings comment of your own model does not count (D-151 (1)).`,
      ...holding(pick),
      reviewSteps(pick, who),
    ]) + take;
    case "fix": return head(`FIX REVIEW FINDINGS ${pick.task.id} — ${pick.task.title}`, [
      `Tier 1 · pull request ${pick.pr} · branch ${pick.work}`,
      ...(pick.why ? [`${pick.why}.`] : []),
      "You must not be a reviewer of it.",
      ...holding(pick),
      fixSteps(pick, who),
    ]) + take;
    case "green": return head(isBugTask(pick.task) ? bugTitle(pick.task) : `MAKE GREEN ${pick.task.id} — ${pick.task.title}`, [
      `${pick.why ?? `Pull request ${pick.pr} has red CI`}, and nobody has pushed to ${pick.work} since ${new Date(pick.since).toISOString()} (started by ${pick.from ?? "unknown"}; D-085).`,
      isBugTask(pick.task) ? bugAssociation(pick.task) : `Continue on the same branch and keep every commit on it. Note the takeover in ${statusAt(pick.task)}.`,
      ...holding(pick),
      isBugTask(pick.task) ? bugGreenSteps(pick, who) : greenSteps(pick, who),
    ]) + take;
    case "land": return head(isBugTask(pick.task) ? bugTitle(pick.task) : `LAND ${pick.task.id} — ${pick.task.title}`, [
      pick.packet
        ? `Packet pull request ${pick.pr} on its architect lock ${pick.work} has green CI and waits for a lander (written by ${pick.from ?? "unknown"}; D-190). You must not have written this packet: its writer never lands it.`
        : pick.fixed
        ? `Pull request ${pick.pr}'s review findings were fixed by ${pick.from ?? "another session"} (a Fixed marker bound to its head), so it lands without a re-review (D-344 (7), D-353 (1)). You must not have built or fixed it.`
        : `Pull request ${pick.pr} is ${pick.tier1 ? "reviewed and passed" : "built"}, but nobody has landed it for 2 hours (last held by ${pick.from ?? "unknown"}; D-085).${pick.tier1 ? " You must not have built or fixed it." : ""}`,
      ...holding(pick),
      isBugTask(pick.task) ? bugLandSteps(pick, who) : landSteps(pick, who),
    ]) + take;
    case "architect": return head(`WRITE THE PACKET FOR ${pick.task.id} — ${pick.task.title}`, [
      `Any agent (D-109); Claude Code may revise it · lock ${pick.lock}${pick.from ? ` · taken over from ${pick.from}, quiet for 2 hours` : ""}`,
      ...holding(pick),
      ...aheadLines(pick),
      architectSteps(pick, who, claimed),
    ]) + take;
    case "resync": return pick.mergedBranchPr
      ? head(`VERIFY ${pick.task.id} — ${pick.task.title}`, [
        `Pull request #${pick.mergedBranchPr.number} from its own branch merged while the row is still "${pick.task.status}": this is a verification re-sync, never a build, takeover, review, fix or landing. Lock ${pick.lock}; any capable session may take it (D-986, D-200).`,
        ...holding(pick),
        ...aheadLines(pick),
        mergedPrResyncSteps(pick, who, date),
      ]) + take
      : pick.landedBranch
      ? head(`VERIFY ${pick.task.id} — ${pick.task.title}`, [
        `Its branch ${pick.task.branch} landed in main with no own-branch pull request while the row is still "${pick.task.status}": this is a verification re-sync, never a build, takeover, review, fix or landing. Lock ${pick.lock}; any capable session may take it (D-1348, D-200).`,
        ...holding(pick),
        ...aheadLines(pick),
        landedBranchResyncSteps(pick, who, date),
      ]) + take
      : pick.landedReport
      ? head(`RESYNC ${pick.task.id} — ${pick.task.title}`, [
        `Its latest report is landed and its assignment row is still marked "${pick.task.status}": no build, takeover, review, fix or landing until the row is marked done. Lock ${pick.lock}; any capable session may take it (D-942, D-200).`,
        ...holding(pick),
        ...aheadLines(pick),
        landedReportResyncSteps(pick, who),
      ]) + take
      : head(`RESYNC ${pick.task.id} — ${pick.task.title}`, [
        `A decision newer than this task's stamp (${pick.task.syncedTo ?? "none"}) names it: no build, takeover, review, fix or landing until the packet is re-synced. Lock ${pick.lock}; any capable session may take it (D-202, D-200).`,
        ...holding(pick),
        ...aheadLines(pick),
        resyncSteps(pick, who, register),
      ]) + take;
    case "takeover": return head(isBugTask(pick.task) ? bugTitle(pick.task) : `TAKE OVER ${pick.task.id} — ${pick.task.title}`, [
      `Half-built and quiet: nobody has pushed to ${pick.work} since ${new Date(pick.since).toISOString()} (queue rule 2, D-085; started by ${pick.from ?? "unknown"}).${pick.why ? ` ${pick.why}.` : ""}`,
      isBugTask(pick.task) ? bugAssociation(pick.task) : `Continue on the same branch and keep every commit on it. Note the takeover in ${statusAt(pick.task)}.`,
      ...holding(pick),
      ...refreshLines(pick),
      ...aheadLines(pick),
      ...parkedLines(pick),
      ...emptyPullLines(pick),
      ...statusOnlyLines(pick),
      resumeSteps(pick.task, who, pick.work),
    ]) + take;
    case "build": return head(isBugTask(pick.task) ? bugTitle(pick.task) : `BUILD ${pick.task.id} — ${pick.task.title}`, [
      `Tier ${pick.task.tier} · lane ${pick.task.lane} · packet ${pick.task.packet} · branch ${pick.task.branch}`,
      ...(pick.ciRunning ? ["main's CI is still running: you may start, but push nothing to main until it is green."] : []),
      ...(pick.overlaps?.length ? [`Shares owned files with open ${pick.overlaps.join(", ")} (D-309, D-314): build on your own branch in your own worktree, never in theirs. Whoever lands second merges origin/main and resolves the overlap, keeping both changes; never overwrite or revert their work.`] : []),
      ...holding(pick),
      ...aheadLines(pick),
      ...parkedLines(pick),
      buildSteps(pick.task, who, date, pick.task.branch),
    ]) + take;
    case "continue": {
      const intro = yours(who);
      switch (pick.of) {
        case "fix-main": return head(`CONTINUE: FIX RED MAIN (P0) — ${pick.sha.slice(0, 8)}`, [intro, `Failing run: ${pick.url ?? "see main's CI"} · lock ${pick.lock}`, fixMainSteps(pick, who)]);
        case "review": return head(`CONTINUE REVIEW ${pick.task.id} — ${pick.task.title}`, [intro, `Tier 1 · pull request ${pick.pr} · branch ${pick.work} · review lock ${pick.lock}`, reviewSteps(pick, who)]);
        case "fix": return head(`CONTINUE FIXING REVIEW FINDINGS ${pick.task.id} — ${pick.task.title}`, [intro, `Tier 1 · pull request ${pick.pr} · branch ${pick.work}`, fixSteps(pick, who)]);
        case "green": return head(`CONTINUE: MAKE GREEN ${pick.task.id} — ${pick.task.title}`, [intro, `Pull request ${pick.pr} has red CI.`, greenSteps(pick, who)]);
        case "land": return head(`CONTINUE: LAND ${pick.task.id} — ${pick.task.title}`, [intro, pick.packet ? `Packet pull request ${pick.pr} on ${pick.work} (D-190). You must not have written this packet: its writer never lands it.` : `Pull request ${pick.pr}.`, landSteps(pick, who)]);
        case "architect": return head(`CONTINUE: WRITE THE PACKET FOR ${pick.task.id} — ${pick.task.title}`, [intro, `Lock ${pick.lock}.`, architectSteps({ ...pick, lockExists: true }, who, true)]);
        case "resync": return head(pick.mergedBranchPr || pick.landedBranch ? `CONTINUE: VERIFY ${pick.task.id} — ${pick.task.title}` : `CONTINUE: RESYNC ${pick.task.id} — ${pick.task.title}`, [intro, `Lock ${pick.lock}.`, pick.mergedBranchPr ? mergedPrResyncSteps({ ...pick, lockExists: true }, who) : pick.landedBranch ? landedBranchResyncSteps({ ...pick, lockExists: true }, who, date) : pick.landedReport ? landedReportResyncSteps({ ...pick, lockExists: true }, who) : resyncSteps({ ...pick, lockExists: true }, who, register)]);
        case "unblock": return head(`CONTINUE: UNBLOCK ${pick.task.id} — ${pick.task.title}`, [intro, `${pick.report.who} reported it ${pick.report.status}${pick.report.note ? `: ${pick.report.note}` : ""}. Lock ${pick.lock}.`, unblockSteps(pick, who)]);
        default: return head(isBugTask(pick.task) ? `CONTINUE: ${bugTitle(pick.task)}` : `CONTINUE ${pick.task.id} — ${pick.task.title}`, [intro, `Tier ${pick.task.tier} · lane ${pick.task.lane} · packet ${pick.task.packet} · branch ${pick.work}`, ...statusOnlyLines(pick), ...emptyPullLines(pick), resumeSteps(pick.task, who, pick.work)]);
      }
    }
    default: throw new Error(`unknown pick kind ${pick.kind}`);
  }
}

/** D-311: never ask an operator to impersonate the external model. */
/**
 * PICKER-short-session (D-401): the session-name line a claim prints first: why a recorded session is resumed, or the
 * newly minted name; empty for a name given with its tag, which prints nothing here, as before.
 */
export function renderSessionChoice(choice, requested) {
  if (choice.resumed) return `Resuming as "${choice.name}": ${choice.task} was quiet for ${choice.quietMin} min (your client likely ended the conversation). Pass --new-session to start a separate session instead.\n`;
  if (choice.name !== sanitizeName(requested)) return `Your session name is "${choice.name}". Use exactly this name for --heartbeat, --report, --verdict and --fixed, and claim with it when you resume.\n`;
  return "";
}

/** D-401: the last line of every claim: the exact command a replacement conversation starts with. */
export function renderResumeCommand(name) {
  return `If your client ends this conversation, start the next one with: node scripts/next-task.mjs --claim "${name}"`;
}

/** PICKER-priority (D-509): the level of the task a pick hands out and the rule that set it, right under its NEXT line. */
function withPriorityLine(text, pick) {
  if (!pick?.priority?.level) return text;
  const lines = text.split("\n");
  const at = lines.findIndex(line => line.startsWith("NEXT: "));
  if (at < 0) return text;
  lines.splice(at + 1, 0, `Priority ${pick.priority.level}${pick.priority.rule ? ` (${pick.priority.rule})` : ""}. The picker hands out the highest level with eligible work first: P0, then P1, P2, P3 (D-509).`);
  return lines.join("\n");
}

export function renderPick(pick, context) {
  const base = withPriorityLine(renderPickLegacy(pick, context), pick);
  // D-324: work goes on while main is red; landings do not.
  let text = pick.mainRedNote ? base + "\nmain is red right now (D-324): do this work on its own branch as usual, but land nothing and merge nothing into main until main's CI is green again. Merge origin/main into your branch once it is.\n" : base;
  if (pick.releaseHold) text += `\nLive release ${pick.releaseHold.sha.slice(0, 8)} has red lights ${pick.releaseHold.lights.join(", ")}: landings only are held (D-212), not builds, fixes or packets. ${pick.releaseFix ? "This row is a registered repair. Revert the causal commit first only if evidence proves a code-only release caused the incident; never blindly revert schema or money changes. Every required CI, ownership and release gate still applies (D-370); no review is required." : "Work on your own branch and push it, but do not follow any landing instruction above until the release recovers. Only its explicitly registered repair and documentation-only pull requests may land (D-520 (5))."}\n`;
  return pick.provenanceRoute ? text + `\nExternal model route: ${pick.provenanceRoute}. Keep your actual operator/session name. Preserve --provenance on claims/reclaims and add --execution for a completed exact-head verdict/fix. Read docs/MODEL_PROVENANCE.md; route qualification alone is not execution evidence.\n` : text;
}
