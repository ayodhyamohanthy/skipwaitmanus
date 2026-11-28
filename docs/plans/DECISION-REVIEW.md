# Decision review ledger (D-206)

> Read [`docs/BRIEF.md`](../BRIEF.md) first. Every CEO session starts by re-rating our decisions against the goal and appends one dated section here (D-206). The goal (D-010, D-026): skipwait.me is the go-to global site for job referrals and gets people referred faster. Seekers and referrers both win, the business earns, and nobody's money is at risk.

## How a session uses this file
1. Start from the newest section below. Re-rate:
   - every register entry newer than that section;
   - every decision the top five open tasks in `docs/plans/assignments.json` rest on;
   - the next 20 active entries that have gone longest without a review (the "Cursor" line of the newest section).
2. Rate each one 1 to 10 against the goal, with the evidence. Give each a status: active, superseded or historical.
3. For anything below 10, choose one of three outcomes:
   - **CEO remit (D-203):** fine-tune it now, as a new register entry with `Affects tasks:`, and re-sync those tasks (D-202).
   - **Owner-reserved (D-123):** put it to the owner, rated, with the strongest counter-argument (D-023).
   - **Missing evidence:** name the cheapest test that would settle it, and queue it.
4. Append a section: the date, the session, the ids reviewed with ratings, the actions taken (with D-numbers), the owner questions, and the new Cursor.

## Sessions

### 2026-10-26, Claude Code (decision audit, D-221)
- **Scope:** all 193 register rows checked for propagation (which newer entry changed each one), 145 suspected unnamed conflicts and 58 changes to owner-reserved rules by non-owner rulings; evidence in [`DECISION-AUDIT-oct26.md`](DECISION-AUDIT-oct26.md). Status set for 86 older rows (section 3 there). This session did **not** rate every entry 1 to 10; it rated only the ones it touched.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-219, 8/10.** One clear priced model replaces three half-shipped ones. The free 3 at any level with a verified card keeps the door open while cutting spam. Against: the job-level to band mapping, the paid-priority routing and the USD renewal rail are open, so nothing sells until they close.
  - **D-220, 8/10.** A day-long poster window moves requests faster than 48 h without losing the poster's edge. Against: no data yet on poster response times.
  - **D-147, 6/10 as written.** "Any decline keeps it spent" is clear, but runtime treats a pass without a claim differently from a pass after one, and D-066 (2) still releases on a step back. Its scope is the open question in the audit's section 8 (a).
  - **D-066 (2), 5/10 until that question is settled.**
  - **D-174, 7/10.** "Never expires" is user-kind, but removal waits on the reconfirm switch (D-193), so the old clocks still run.
  - **D-176, 8/10.** Matches how seekers search. Seven strings still contradict it; DECISION-COPY-oct26 owns them.
  - **D-196, 7/10.** Paid referrer priority could serve both sides. It now has prices (D-219 (7)) but no reviewed routing.
- **Actions:**
  - Recorded D-219 (the Oct 25 pricing freeze; the Oct 26 session restatement is context, not an anchor) and D-220 (24 h poster first match), and D-221 for this audit.
  - Set 86 status notes and synced PRICING, AGENTS, BRIEF, PRD and plans/README.
  - Moved D-132-item3, D-132-v2-checkout and SKIPPY-3 to architect, made D-132-item3's re-scope deliver the accepted-price check SKIPPY-fix needs first, and made D-048-p3-skippy wait for SKIPPY-fix.
  - Added rows DECISION-COPY-oct26 and DECISION-SYNC-oct26.
- **Owner questions:** the six in section 8 of the audit. Evidence for (a) the D-147 scope, (b) the invite-reward scope and (c) the first-look timing is pending from Instinct on PR #666.
- **Cursor:** next session rates D-001 to D-020 (oldest first; none of them was rated here), then every entry newer than D-221.

### Oct 27 (Claude Code, finishing the Oct 26 sync; no new audit)
- **Corrected before landing:** D-219 now carries the frozen proposal's conditions as Instinct recovered them on PR #666 (comment 6423014846): "Founding-member launch price" framing only; referrer plans with no guaranteed requests, a shared priority stage for overlapping bands, and no charge until meaningful matching activity exists *and* a reviewed, tested routing design; the pre-launch checklist (level classification, paid-priority routing and window, taxes, gateway fees). Every included, free or bought count is a number of referral requests, never a promise of an accepted or submitted referral (D-179, D-180).
- **Not settled, routed to Instinct:** the regular price after a founding cap fills. PR #666's description says about +50%, but its code removed that multiplier as unapproved. Nothing is priced after a cap until the owner's word.
- **Superseded instructions marked:** the D-132 packet banner and the KIT_V4 §3b D-132 row; BRIEF and AGENTS now give the referral-only wording rule and the recorded-but-unsold referrer and company plans.
- **Unchanged:** every done row, the D-147 refund questions (behaviour unchanged), and every flag, price and sale state.
- **Oct 27 provenance correction (Instinct's review on #720):** the two verbatim Oct 26 session quotes (D-219's re-confirmation and D-221's request) were removed. Session messages have no iMessage original, so they are paraphrased as context and are not anchors; D-219 rests on the Oct 25 anchors. The D-147 founder-rejection attribution is now labelled "attribution unverified - no recovered owner original; register state and refund behavior unchanged" in DECISIONS.md (the D-035, D-147, D-163 (3) and Superseded lines, plus a provenance note under the attestation section), KIT_V4_BUILD_PLAN.md, two queue-row notes and the audit file. Nothing is deleted, D-147 stays active, refund behaviour is unchanged, and the decline-credit scope question stays open.
- **Oct 27 renumber (D-162):** #723 reached `main` first with D-216 (the LAUNCH-live-qa block), so this sync's entries move from D-216/D-217/D-218 to D-219/D-220/D-221, with every reference in this PR renumbered. No content change.
- **Oct 27 queue order after D-217:** `main`'s D-217 unparked `D-048-F-credits` (#568) to unblock `D-048-p3-referrer-home`, so this sync no longer makes that row wait for the pricing row; `PRICING-banded-oct25` waits for `D-048-F-credits` as #718 registered it, and `LAUNCH-legal-copy` (owner-held) still waits for the pricing row.

### 2026-11-11, Claude session (D-323 story pivot; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the decisions the story pivot rests on were re-rated. The full D-206 pass (every entry since the last section, the top five open tasks' decisions and the next 20 unreviewed entries) was **not** done in this session; roughly a hundred entries (D-222 to D-320) still have no review here. The Cursor below is unchanged for that reason.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-323, 8/10.** Costs nothing and makes the public story match rules the product already enforces. Against: wording does not change the underlying risk that many referral policies discourage referring strangers, paid or not (`docs/POSITIONING.md` section 7).
  - **D-055, 10/10.** Unpaid referrers are the base of the whole answer to an employer. Active.
  - **D-006 / D-040, 9/10.** Never selling a referral, a rank or a yes is now said in public. Below 10 only because D-196 narrows it.
  - **D-153, 9/10.** Plain intent first. It is why "trust and matching" stays a frame and not a headline.
  - **D-173 / D-180 (the "referral" unit in money lines), 5/10 against the new story.** "3 free referrals" and "extra referrals" at a price read as referrals for sale. Owner-reserved; recommendation: count "referral requests" in every money line.
  - **D-196 with D-219 (7) (paid referrer priority), 3/10 against the new story.** An employee paying for first access to candidates is the hardest item to defend to an employer. Unbuilt and unsold. Owner-reserved; recommendation: keep it out of every public page and reopen it before any build. Missing evidence: whether any verified referrer would buy it. Cheapest test: ask them, at no cost.
  - **D-219 level-based prices, 6/10 against the new story.** A price that tracks seniority reads as pricing the referral, not the service. No change proposed; have the answer ready.
  - **D-147 (a decline keeps the charge), 8/10 for the story.** It is the fact that makes "you pay for the request, not for a yes" true. Refund-on-decline would turn the model into pay-per-acceptance.
- **Actions:** D-323 recorded; `docs/POSITIONING.md` written; rows `STORY-trust-landing` and `STORY-employer-rules-answer` registered last in the list with packet `docs/plans/STORY-trust-matching.md`. Nothing owner-reserved was changed.
- **Owner questions (rated in `docs/POSITIONING.md` section 6):** 6.1 referral requests in money lines; 6.2 the paid referrer plan; 6.3 level-based prices; 6.4 D-147 as part of the positioning.
- **Finding:** `docs/BRIEF.md` is at 10,238 of its 10,240-byte cap, so D-323 could not be added there without cutting another session's text; the pointer is in `AGENTS.md` (product compass, item 4). The brief needs a trim row before the next decision that belongs in it.
- **Cursor:** unchanged from the previous section.

### 2026-11-13, Claude session (blocker pass; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the entries newer than the last section that this session read in full, and the decisions the two rows it worked rest on. The full D-206 pass was **not** done; D-222 to D-320 still have no review here, and the Cursor is unchanged.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-321 (coordinator checklist), 8/10.** Each rule answers a measured stall. Against: it is a checklist, so it only works if someone runs it; the board on main `5cad31e1` still shows 14 red rows, most of them Tier 1 pull requests waiting for a reviewer, which is rule 6's job.
  - **D-322, D-325, D-326, D-328, D-329, D-330 (owns and dependency rulings), 6/10 as a pattern.** Each one is correct and bounded. Six in two days, plus D-331 today, says the cause is upstream: the scope check reads `owns` from `main`, and packets are written before the builder knows which shared file (the goal-boundary allowlist, the money copy, an e2e pin) the work must touch. Each miss costs a review round and a day. Missing evidence: how many of the open goal-surface rows will hit the same wall. Cheapest test: run `scripts/scope-check.mjs` on every open task branch once and count.
  - **D-324 and D-315 (`build` never dead-ends), 7/10.** Verified in this session: the picker handed work on every call. Against: it also handed a Claude session a fix stage, and `--claim` recorded the fix claim before the session could decline, so the role split of D-225 depends on the session previewing with `--as` first.
  - **D-151 (independent Tier 1 review), 10/10.** The re-review of PR #1161 found two user-visible defects that four builders, one reviewer and green CI had passed: a link to a switched-off page on every company door, and the goal line cut off on a phone. Active.
  - **D-150 (a real redesign, never the old layout in black), 9/10.** The same review found the retired kit not-found page inside the goal frame. Below 10 only because "matches its approved comp" is still checked by eye.
  - **D-176 (no availability framing before sending), 9/10.** The door on PR #1161 drops the pill but still states availability in its reason line; `D-174-seeker-journey-build.door-neutral` owns the rest. No change proposed.
  - **D-225 (Claude reasons, other tools build), 8/10.** It held here for the review. The gap is the fix hand-out above.
- **Actions:** D-331 recorded (one `owns` entry on `D-048-p3-conversation`, Affects tasks named). Findings verdict recorded on `D-048-p3-live-review-find` (PR #1161, head `07bfca89`). Nothing owner-reserved was changed.
- **Recommendation for whoever holds the picker (rated 7/10, not built here):** let `--claim` refuse a fix or build hand-out for a session whose name starts with "Claude" unless it passes an explicit flag, the same way D-324 passes over an external-route task. Counter-argument: D-200 says no step waits for one model, and a role filter in the picker is one more rule to keep in sync with D-225.
- **Owner questions:** none new.

### 2026-11-11, Claude session (D-332 old-design removal; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the decisions the removal rests on were re-rated. The full D-206 pass was **not** done in this session; it is still owed, and the Cursor below is unchanged for the second section running.
- **Re-rated against the goal:**
  - **D-120 / D-150 (one goal design, landing to admin), 9/10.** One design is what makes the product read as one product. Below 10 because 25 of 46 surfaces still serve the old one three weeks after the ruling.
  - **D-317 (per-surface release rows), 6/10 as executed.** The diagnosis was right; the rows were appended at positions 263 to 282, behind 57 older rows, so in a day nothing was released. Fine-tuned by D-332 (2).
  - **D-167 (coverage; "moved" is a test), 8/10.** It defines moved but nothing defined removed; D-332 (3) adds the missing stage.
  - **Split rule 5 (7-day soak before deleting), 7/10.** It protects the rollback. Against: it is a week added to an instruction that said "forcibly". Owner question (a).
  - **FIFO (Oct 31), 8/10.** Read with its own words ("including unfinished acceptance") it supports moving the release rows; it does not support moving the retirement rows, which stay last.
  - **D-225 (Claude reasons, other tools build), 8/10 here.** This session changed no page. Against: the fourteen built pages are a one-line change each and still wait for a builder and a reviewer.
  - **D-231 (shell parts parked as the owner's), 5/10.** Four old-design parts on every page have waited since Oct 28 on one yes or no. Owner question (b).
- **Actions:** D-332 recorded; twenty release rows moved beside their build rows; 38 per-surface retirement rows, `D-048-K-inplace`, `D-048-K-kit` and `GATE-goal-design-ratchet` registered with packet `docs/plans/D-048-retire.md`. Nothing owner-reserved was changed and no page was edited.
- **Owner questions (in `docs/DECISIONS.md`, "Open owner questions"):** (a) soak length; (b) whether the instruction answers the `D-048-F-shell-parts` hold; (c) order of retirement.
- **Findings:** `docs/BRIEF.md` is still at 10,238 of its 10,240-byte cap, so D-332 is pointed to from `AGENTS.md` (styling section) and not from the brief. `D-048-p3-for-companies` reads `todo` in the list while its surface is in `RELEASED` and its last report says landed; the row's status needs its holder's correction.
- **Cursor:** unchanged from the Oct 26 section.

### 2026-11-13 (later), Claude session (owner-asked blocker and goal-design pass; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the decisions on the path from "goal page built" to "old page deleted", plus the owner holds on that path. The full D-206 pass was **not** done; the Cursor is unchanged.
- **Measured on main `a4a0ddd0` before any action:** 22 of 46 surface ids in `RELEASED`. Five pull requests had passed independent Tier 1 review with green required CI and had waited 14 to 49 hours for a lander. Ten built goal pages had no release pull request. The release rows were still at positions 263-282. The retirement rows were still unregistered (#1164 had been stuck since Nov 11 with conflicts and a colliding decision id). Sixteen rows sat at `owner`.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-321 rule 6 (land what has passed), 9/10.** Right rule, but it was not run: five passed pull requests sat idle while no development session was active. Below 10 because it names no fallback lander when the coordinator is away.
  - **D-225 (Claude reasons, other tools build), 6/10 as measured today.** For reviews it holds. But when only Claude sessions are running, passed work never ships. Fine-tuned for this session only, by the owner's own answer (D-333 (1)). **Owner question, rated 8/10:** should a coordinating Claude session land work that already has an independent pass and green required CI, never building or fixing? Against: one model lineage would then both review and land. That is allowed (D-151 excludes builders and fixers only) but it concentrates trust.
  - **D-317 / D-332 (per-surface release rows beside their build rows), 8/10.** It fixes the cause measured twice: the rows sat behind 57 older rows.
  - **D-230 and D-231 (holds recorded as the owner's), 3/10.** No owner source was ever found, and the coordinator said so on #767 itself. Each blocked an every-page design change for 16 days, and one question cleared it. D-316 (2) ("asked, not assumed") was the right call at 9/10; it just went unasked for three days.
  - **D-209 (4) defaults (no referrer passkey, no Apple), 8/10.** Answered as the defaults. They keep D-057's work-email proof intact.
  - **D-266 (pricing PR parked for review routing), 6/10.** The parking reason (a review deadlock) was cured by D-286 on Nov 3, but D-316 kept the row back for the owner's D-123 word. That word is now given (D-333 (4)).
- **Actions:** D-332 recorded (PR #1164's plan, renumbered and replayed on current main by a script, not hand-merged). D-333 recorded: the owner's four answers, the D-057 §0b.8c restoration, and the `D-048-p3-inbox` note typo. Landings and their stamps are in D-333 (1) and the rows.
- **Owner questions:** the D-225 landing question above. D-332 (a) soak length and (c) order of retirement are still open.
- **Findings for the queue:** `D-048-R-support` and `D-048-R-assistants` are claimed by Qoder sessions that have been quiet for 12 hours on red branches, so both are free for takeover under the 2-hour rule. `D-048-p3-for-companies` still reads `todo` although its id is in `RELEASED` (reported Nov 11, uncorrected). `node scripts/next-task.mjs --status` got a 502 from the GitHub API for one CI lookup and still printed the board.
- **Cursor:** unchanged from the Oct 26 section.

### 2026-11-14, Claude Code · 0cb9 (owner asked "fix all blockers"; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the decisions this session's blocker pass ran into. The full D-206 pass was **not** done; the Cursor is unchanged.
- **Measured on main `80aeba16` (CI green):** every Tier 1 review the picker offered a Claude session was one Claude may not take. #666 (`PRICING-banded-oct25`) was fixed by Claude (`dbb0aa12`; its note excludes Claude). #1191 (`D-048-R-assistants`): Claude edited the page it releases (`a618099f`, `GoalApprove.tsx`). #324 (`seeker-passwords`) was built on `agent/claude/*`. #831 (`D-048-p3-conversation`) has a `Fixed` marker by Claude Code · a971 (Nov 12). The other hand-outs were MAKE GREEN, BUILD or TAKE OVER, which are development work for other tools under D-225.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-299 R7 (packets get no fix or land stage), 4/10.** It left a packet with a findings verdict no exit. #878 took four takeovers after a finding that was already cured. Fine-tuned by D-334.
  - **D-225 (Claude reasons, other tools build), 6/10 as measured.** The rule is right, but the earlier Claude fixes it now forbids (Nov 12 on #831, and on #666 and #644) exclude Claude from reviewing those rows under D-151. So the Claude seats can't clear the review backlog either. No new entry: D-225 already says Claude does not fix. Holding to it keeps Claude sessions eligible to review.
  - **D-321 rule 11 (a dead end is a picker defect, fixed the same day), 9/10.** Applied here. Below 10 only because the same-day fix still needs a non-Claude builder.
  - **D-151 (independence by model), 9/10.** It held on every hand-out checked; the picker printed the exclusion each time.
- **Actions:** `D-089-request-inbox` (#878) taken over: F1 re-verified, `origin/main` merged, rows re-stamped `syncedTo: "D-333"`, D-332's retirement-row interaction measured and recorded in the packet (head `589b4afd`). D-334 recorded, with row `PICKER-packet-findings-exit` and its packet. No code, price, legal text or owner-held row changed.
- **Owner questions:** none new.
- **Findings for the queue:** `D-048-p3-for-companies` is still handed out as BUILD while its id is in `RELEASED` (reported Nov 11 and Nov 13). `D-086.mount` (#1169) is handed LAND, but it conflicts in `Explore.tsx` with #1161's redesign, so it needs a builder to merge main before a lander can land it.
- **Cursor:** unchanged from the Oct 26 section.

### 2026-11-21, Claude Code (session ccr-d3ee9f32-69o0tx; owner asked "Make sure local build is pushing to repo without manually pushing to GitHub"; a partial review, not the full D-206 pass)
- **Scope, stated plainly:** only the decisions this change rests on. The full D-206 pass was **not** done; the Cursor is unchanged.
- **Measured on main `7076b65b`:** `scripts/sync-clone.mjs` (SYNC-clone-guard, #1445) pushes committed branch work only when someone runs it. Its timer is opt-in and has to be typed once per Mac. A commit on local `main` is only reported, so it stays on the machine.
- **Ratings (against the goal: the go-to global site for job referrals, getting people referred faster):**
  - **D-373 (5) as built (opt-in timer), 6/10.** The sync rules are right, but "nothing is installed without the flag" left the owner's own clone depending on a command nobody is reminded to type. Fine-tuned by D-375: a post-commit hook, and the picker installs the hook and timer by itself.
  - **D-205 (every clone in sync with GitHub), 9/10.** Still right. Below 10 because landing still needs a pull request: a pushed branch without one is visible but never lands, and that stays a deliberate gate (D-166).
  - **D-082 / D-166 (nothing reaches `main` except a queue row's pull request on green CI), 9/10.** Kept unchanged. D-375 saves local `main`'s own commits on a `sync/main-<sha>` branch rather than weakening this. Below 10 because those saved commits still need a session to bring them in.
  - **D-371 (auto-land), 8/10.** Works where GraphQL is reachable. From cloud sessions it needs `PICKER-auto-land-cloud`, which is still unbuilt; that row is the next gap between "pushed" and "on main".
  - **D-375 (new), 9/10.** Below 10 until a real Mac run shows the hook and timer installed by `--claim`; this session could test only on Linux.
- **Actions:** D-375 recorded, with row `SYNC-auto-push` and its packet section in `docs/plans/BRANCH-HYGIENE.md`. No price, legal text, login rule, money path or owner-held row changed.
- **Owner questions:** none new.
- **Cursor:** unchanged from the Oct 26 section.

### 2026-11-28, GPT-6.1 Sol · 5006 (bounded D-206 catch-up; MOBILE-signin-onescreen)
- **Scope:** frozen `origin/main` `510547f2ab`; all 39 register entries after D-375, the 20 oldest previously unrated active entries listed below (including now-historical portions), and the additional governing decisions. This is not an all-history review.
- **Top-five context at that base:** `PICKER-common-dir-lock`, `PICKER-claim-cost`, `P0-goal-shell-sign-out`, `P0-support-account-menu`, `PICKER-speed-fixes`; their governing decisions are included. The older review debt remains.
- **Evidence basis:** the [frozen register](../DECISIONS.md) and linked repository artifacts, not new executions. Ratings measure goal fit and remaining proof; “active, amended” means the newest owner amendment governs, never the superseded behavior.

**Newer entries (39):**
- **D-376 — 9/10, active.** Release-aware auto-land closes a real bypass; gap: keep red-release/unreadable-release negative fixtures in the existing [auto-land tests](../../scripts/autoLand.test.ts).
- **D-377 — 9/10, superseded.** Parking for missing owner secrets was bounded; D-388's successful demo sign-ins cleared that prerequisite, not every launch check ([QA packet](OPS-live-qa-journeys.md)).
- **D-378 — 9/10, active.** Unblocker-specific clearing avoids repeated dead ends without unrelated clearance; gap: merged-lock and unauthorized-clear fixtures in [PICKER-speed-fixes](PICKER-speed-fixes.md).
- **D-379 — 9/10, superseded.** The 90-day warning matched then-running clocks; no-expiry is now on, so the old sentence must not return. Remaining deployed copy proof belongs to the [existing release](D-174-expiry-clock-removal.md).
- **D-380 — 7/10, historical.** Support release/retirement ancestry explained stale status, but ancestry alone is not exact-release acceptance. Close the evidence gap through existing [retirement receipts](D-048-retire.md), not another status-only completion.
- **D-381 — 9/10, historical.** The durable-intent migration settled a prerequisite, not fulfillment or release acceptance; preserve that boundary in the existing [banded packet](PRICING-banded-checkout.md).
- **D-382 — 8/10, active.** Preserved interactive `authTime` prevents silent renewal counting as re-login; gap: provider refresh proof for Bearer `iat` fallback, alongside existing [step-up tests](../../server/_core/sessionStepUp.test.ts).
- **D-383 — 9/10, historical.** Reopening docs-only “activation” was necessary; #1664 later landed activation, but checkout-handshake acceptance remains separate ([release evidence](../qa/banded-release-qa.md), [banded packet](PRICING-banded-checkout.md)).
- **D-384 — 9/10, active.** Durable grants plus capped pool-email claims preserve pending-action delivery; gap: cap/retry/blocked-pair fixtures and QA before activation in the existing [pool-nudge work](D-193-journey-foundations.md).
- **D-385 — 9/10, active.** Coupled no-expiry/reconfirm avoids stale-request surprise spending; gap: exact deployed skipped-sweep/countdown-free receipt in the [release packet](D-174-expiry-clock-removal.md), not merely on-switch source.
- **D-386 — 9/10, historical.** Retiring obsolete review recovery correctly follows D-370; retain the [retirement explanation](PICKER-stale-fixed-landing.md), without restoring a review gate or claiming an implementation that never occurred.
- **D-387 — 9/10, active.** Fail-loud QA and real journeys are stronger than navigation/sample rows; gap: [sandbox journey evidence](OPS-live-qa-journeys.md) does not prove real-inbox authentication or every provider boundary.
- **D-388 — 9/10, active.** Workspace isolation and deploy catch-up address observed failures; demo QA resolved D-377. Gap: the shared picker lock remains unfinished under [PICKER-common-dir-lock](PICKER-common-dir-lock.md).
- **D-389 — 9/10, active.** Demo-only journeys now have [keyed privacy/transition receipts](OPS-live-qa-journeys.md); gap: those reviewer sessions do not exercise real-inbox WorkOS/work-email authentication.
- **D-390 — 9/10, historical.** Making launch acceptance wait for the actual journeys prevented premature completion; the [recorded run](OPS-live-qa-journeys.md) closes that scoped prerequisite, not owner-inbox or live-payment checks.
- **D-391 — 9/10, historical.** Dedicated runtime scope and reconciled reconfirm dependency removed an artificial block; gap: dependency completion is not the [release's deployed acceptance](D-174-expiry-clock-removal.md).
- **D-392 — 9/10, active.** TEST run 45550727769 proves payment/refund/cancellation; current-id catalog parity remains separate ([QA record](../qa/banded-release-qa.md)). No bot-check bypass or repeated automated card attempt follows from it.
- **D-393 — 9/10, active.** Sandbox containment makes useful testing safe; gap: cross-identity denial, no real notices and exclusion from real counts must remain proven in existing [sandbox acceptance](QA-sandbox-requests.md).
- **D-394 — 8/10, active.** One search matches seeker intent; gap: company/title/URL/website, stale-job and unsupported-source cases need the existing [search matrix](D-174-seeker-journey-build.md), not implied universal coverage.
- **D-395 — 9/10, historical.** Read access correctly depended on the grant, not assistant sending; the eight read tests do not certify downstream sends. Keep acceptance scoped in the [agent-access packet](D-178-agent-portal-access.md).
- **D-396 — 9/10, historical.** #1433's repaired content, not obsolete #1254 ancestry, is the accepted premium output; gap: retain actual release/retirement receipts in the [existing lifecycle](D-048-retire.md).
- **D-398 — 8/10, active.** Immutable handles and explicit BYOR directness prevent misrouting; gap: explain typo recovery/pause clearly and retain link fixtures in the [inbox packet](D-089-request-inbox.md), without granting rename authority.
- **D-399 — 7/10, active, amended.** Build-ahead can save idle capacity, but draft churn can cost more than useful output; measure under D-412/D-415's limits through existing [picker work](PICKER-never-wait.md), not broader refresh permission.
- **D-400 — 9/10, active, founder-locked.** [Identity pins](../../server/_core/adminIdentity.test.ts) protect permanent founder access; delegated-seat handover/revocation evidence remains outstanding as the register records, with no privilege-policy change here.
- **D-401 — 8/10, active, amended.** Resume identity prevents orphaned claims; gap: per-loop restart and simultaneous-session isolation proof belongs to [PICKER-durable-session](PICKER-durable-session.md), not clone-wide identity reuse.
- **D-402 — 8/10, active, amended.** Supervision removes manual restarts; gap: stop-file/signal/backoff and loop-identity isolation receipts in the existing [loop tests](../../scripts/agentLoop.test.ts), without assuming every client is headless.
- **D-403 — 7/10, active.** Lossy compaction trades a hard stop for possible lost context; gap: both API formats and intact tool-call/result pairs in existing [guard fixtures](../../scripts/xingchiGuard.test.ts), not a claim of lossless continuation.
- **D-405 — 9/10, active.** Binding MCP proposals to grants closes revoke/cap/label bypasses; gap: exact-release revoke/shortfall proof remains with [D-178.release](D-178-agent-portal-access.md), not broad assistant activation.
- **D-406 — 9/10, active, owner-amended login.** Fragment-only, click-to-spend links protect against scanner consumption; gap: authorized real-inbox one-use/replay receipt under `AUTH-email-link-release` and [BUGFREE_GATE](../BUGFREE_GATE.md).
- **D-407 — 9/10, active, amended.** Local limitations and unfinished acceptance are not external blocks; gap: local-versus-real-block fixtures and D-412's narrower refresh eligibility in existing [speed fixes](PICKER-speed-fixes.md).
- **D-408 — 8/10, active, amended.** Work-account-bound passkeys preserve employment proof; gap: D-415's owner-present seeker ceremony and referrer 30-day renewal proof in the existing [device release](DEVICE-SIGNIN-referrer.md).
- **D-409 — 8/10, active.** Issues #1708/#1709 demonstrate detection, not the automatic issue-to-picker-fix handoff; that receipt remains with `PICKER-bug-issues` in the [tester packet](QA-automated-testers.md).
- **D-410 — 8/10, active.** Demo sandbox journeys avoid a paid second container; gap: their exact-release grant/ledger/revoke receipts remain [D-178.release acceptance](D-178-agent-portal-access.md), never permission to enable other accounts.
- **D-411 — 9/10, active.** Approved-copy pins and real-MySQL reconfirm proof preserve the legal/money boundary; gap: exact deployed receipt in the [no-expiry release](D-174-expiry-clock-removal.md). No further legal wording is proposed.
- **D-412 — 8/10, active.** #1701/#1702 landings are implementation evidence, not closure of stale statuses or all acceptance; gap: actual routing/menu receipts through existing [speed fixes](PICKER-speed-fixes.md) and [QA interactions](QA-live-interactions.md).
- **D-413 — 8/10, active.** Owner-reported settings need machine readback; Group decisions need quote/term fixtures in the existing [Group slices](GROUP-plan-split.md). Neither report nor fixtures authorize activation or changed commercial terms.
- **D-414 — 8/10, active.** Compact local captures support the UX direction, not keyboard/error behavior at 320 px, funnel comparison or real-phone proof; those remain [MOBILE-signin-onescreen acceptance](MOBILE-app-flow.md), with methods unchanged.
- **D-415 — 8/10, active.** Domain-wide [own-employer tests](../../server/ownEmployerGuard.test.ts) and durable loop identity address real gaps; common-lock and claim-cost work remain unfinished under their existing rows, not closed by supervision reports.
- **D-416 — 8/10, active.** An employer secret alone cannot supply acceptance: reset/runner support, signed-in captures and the Sentry watch still belong to existing [employer release/retirement work](D-048-retire.md); no secret or settings action is taken here.

**Oldest previously unrated slice (20):**
- **D-003 — 9/10, active, amended.** Protected PRs and exact green required CI govern, not original direct-main shipping; gap: current release receipts, not historical head checks ([deployment contract](../DEPLOY.md)).
- **D-004 — 9/10, active.** One billing holder avoids split subscription truth; gap: the current TEST recovery matrix across gateways in the existing [payments runbook](../PAYMENTS_TEST_RUNBOOK.md), without direct checkout or real-money QA.
- **D-007 — 9/10, active.** No GST without registration remains clear; gap: flag and invoice verification against existing [pricing rules](../PRICING.md), never a tax activation inferred from this review.
- **D-008 — 9/10, active, amended.** Same-PR docs preserve continuity without a pre-code main commit; gap: keep updates factual and terse under D-412, rather than generating another receipt-only work cycle ([continuity](../BUILD_CONTINUITY.md)).
- **D-009 — 8/10, active, amended.** One queue is useful only with FIFO and the owner's explicit exceptions; gap: actual acceptance versus stale `todo`/merge ancestry in existing [assignment reconciliation](assignments.json), not discretionary reprioritization.
- **D-010 — 9/10, active.** Faster referrals is the right outcome, not agent activity; gap: private aggregate task-success readings through the existing [happiness measures](../PRD.md), not fabricated growth or public person-level metrics.
- **D-011 — 9/10, active, amended.** Selected-company binding survives newer provider choices; gap: cross-company refusal before ledger movement across current entry paths in existing [request tests](../../server/db.ts), not restoring the old provider list.
- **D-015 — 6/10, active; dated-sprint snapshot historical.** The owner's rule remains active; dated sprint targets are not execution evidence. Gap: existing private three-count reporting in the [PRD](../PRD.md), with no outreach, owner-name message, new sprint or retirement authorized here.
- **D-016 — 6/10, active; commitment snapshot historical.** The owner's rule remains active; recorded off-platform commitments do not prove current verified coverage or employer endorsement. Gap: actual private verification evidence and truthful [positioning](../POSITIONING.md), not republication of launch promises or retirement of the rule.
- **D-017 — 9/10, active.** Preserving person/job through sign-in prevents a direct request becoming a broadcast; gap: personal-link → job → sign-in handoff fixtures in existing [inbox-link work](D-089-request-inbox.md).
- **D-018 — 8/10, active.** Private aggregate baselines are useful only with canonical-person counting and demo exclusion; gap: production baseline reading and [sandbox count-isolation evidence](QA-sandbox-requests.md).
- **D-019 — 9/10, active.** [Sandbox journeys](../qa/launch-live-qa-2026-11-28.md) prove scoped money/privacy transitions; gap: pending real-inbox authentication and live-payment legs stay explicit, not silently marked green.
- **D-021 — 9/10, active, amended.** Declines reopen under current keyed ledger rules; gap: retry/release/withdrawal lifecycle proof in existing [journeys](OPS-live-qa-journeys.md). No refund or financial rule changes follow from the rating.
- **D-022 — 8/10, active, amended.** The poster's 24-hour first look is distinct from a 48-hour claim; gap: explicit distinction in existing [first-look fixtures](../../server/db.opportunityFirstLook.test.ts), never restoration of the old 48-hour poster window.
- **D-023 — 9/10, active.** Honest counterarguments prevent optimistic reporting; gap: execution receipts must substantiate progress. This ledger is analysis, not proof that its linked work ran or shipped in this step.
- **D-024 — 8/10, active in its surviving URL contract.** Stable profile URLs matter; the old Kit paid-handle perk is historical. Gap: recovery fixtures, not authority to rename the distinct D-398 [request-inbox handle](D-089-request-inbox.md).
- **D-026 — 8/10, active.** Continuity supports the referral goal only when it maps to actual test/diff outcomes; gap: that mapping in the existing [handoff contract](../BUILD_CONTINUITY.md), not another read-receipt claim.
- **D-028 — 8/10, active, amended.** Real-data unfurls can attract referrers without invented proof; gap: real-data/empty fixtures with no pre-send availability leakage under the current [PRD](../PRD.md), not the superseded coverage framing.
- **D-030 — 9/10, active, owner-amended.** Work-email referrer identity survives D-406 links and D-408 work-bound passkeys; gap: compact recovery plus authorized real-inbox proof under existing [login acceptance](../BUGFREE_GATE.md), not personal/social referrer sign-in.
- **D-031 — 9/10, active.** Free-first with a hard stop protects the owner's money; gap: credit expiry/exhaustion must stop rather than permit overages in existing tool verification ([standing rule](../BRIEF.md)). No spending is proposed.

**Additional governing decisions:**
- **D-200 — 9/10, active in surviving shared authority.** Work need not wait for a person/model; gap: evidence-backed handoffs under current [continuity](../BUILD_CONTINUITY.md). D-370 supersedes its historical independent-review clause.
- **D-321 — 8/10, active, amended.** Checklists help only when artifacts close the named acceptance; gap: existing [coordination outcomes](../BUILD_CONTINUITY.md), not a coordinator/person hold or obsolete review step.
- **D-324 — 8/10, active in surviving branch-work rule.** Red main holds landings, not useful branch work; gap: unfinished local bootstrap verification in [HYGIENE-picker-bootstrap](HYGIENE-picker-bootstrap.md). D-370 removed its external-model gate.
- **D-370 — 8/10, active.** Green required CI without model/review dependency speeds delivery; gap: meaningful negative security/money fixtures and exact-release receipts ([BUGFREE_GATE](../BUGFREE_GATE.md)), never reinstating independent review.
- **D-049 — 9/10, active in surviving seeker password/social options.** D-406 supersedes “no seeker code”; gap: password/reset/social recovery proof under existing [login acceptance](../BUGFREE_GATE.md), not reverting the owner's newer methods.
- **D-057 — 8/10, active, amended.** Person-owned continuity protects a referrer's record; gap: unfinished personal-login linking stays with `D-057-referrer-continuity`, as the [mobile packet](MOBILE-app-flow.md) records, not a promise that linking exists.
- **D-202 — 9/10, active.** Named affected-task synchronization avoids stale builds; gap: omitted-ID risk needs existing [decision-sync fixtures](PICKER-decision-sync.md). It does not create a global hold on unrelated work.
- **D-206 — 8/10, active.** Durable ratings expose uncertainty; gap: older unreviewed debt remains. Bounded ledger maintenance must not displace shipping or masquerade as implementation evidence.

- **Actions/disposition:** record these ratings only; all below-10 gaps use the existing tasks, tests and acceptance evidence named above with their existing ownership. No new D-ID, queue row, reorder, policy, activation or owner-reserved change; frozen pricing, paid-priority, legal and login decisions are not reopened.
- **Owner questions:** none added; existing owner calls remain where their packets already record them.
- **Verification boundary:** no tests run or UI progress claimed by this docs step; linked historical runs remain attributed evidence, not reruns. Validation is limited to appendix local-link target existence and this file's whitespace diff check.
- **Cursor:** D-033 for the next oldest-unrated active slice: all 20 listed entries were reviewed. The 39-entry newer catch-up ends at D-416; older unreviewed debt, including D-222–D-320, explicitly remains and is not cleared by this cursor advance.

### 2026-11-29, GPT-6.1 Sol · 5706 (bounded D-206 continuation; D-048-K-inplace)
- **Scope:** base `origin/main` `a71286d89`; no numbered decisions after D-416, already covered above. The next 20 previously unrated active entries and three additional governing entries are rated below against the referral goal, reading surviving clauses with their amendments. Prior ratings and unresolved evidence remain; this is not an all-history review.
- **Delivery boundary:** this appendix accompanies the actual `D-048-K-inplace` acceptance/harness change in the same PR, not a standalone ledger PR. It proves neither that task's acceptance nor any new test result ([existing retirement contract](D-048-retire.md)).

**Requested top-five task scope (not a queue reorder or a literal first-five queue snapshot):**
- **D-388 / D-415 (4)(b) — 8/10, active, amended; `PICKER-common-dir-lock`.** One common-directory lock prevents linked worktrees duplicating expensive scans; gap: linked/symlinked paths, legacy live-lock refusal and failure cleanup need the existing [lock acceptance](PICKER-common-dir-lock.md), not permission to steal a lock.
- **D-412 / D-415 (4)(b) — 8/10, active, amended; `PICKER-claim-cost`.** Cheaper claims recover useful capacity; gap: measured phase/reader reductions with identical authoritative freshness and claim results in the [cost packet](PICKER-claim-cost.md), not a cache-based hold waiver.
- **D-414 — 8/10, active; `MOBILE-landing-choice`.** Role-first, one-screen entry reduces seeker/referrer effort; gap: real-phone behavior and landing/search-start plus sign-in comparison under the existing [mobile release gate](MOBILE-app-flow.md). Local captures alone do not authorize activation.
- **D-408 (1), amended by D-415 (4)(d), (5) — 8/10, active; `DEVICE-SIGNIN-seeker-release`.** Device identity can remove friction; gap: migration proof and the owner's phone/laptop register/sign-out/sign-in/remove ceremony. The [owner-present release](DEVICE-SIGNIN-referrer.md) stays parked until that session, with rollback and other methods preserved.
- **D-408 (2) — 8/10, active, owner-amended login; `DEVICE-SIGNIN-referrer-passkeys`.** Work-account binding preserves employment proof; gap: code-session enrollment, cross-account refusal, 30-day renewal and suspension proof in the [existing referrer slice](DEVICE-SIGNIN-referrer.md). No personal/social/password method or global enable follows.

**Next oldest previously unrated slice (20):**
- **D-033 — 9/10, active, amended by D-414.** Carrying the chosen role with Switch avoids asking twice without trapping either role; gap: recovery/keyboard and real-phone proof in the [mobile flow](MOBILE-app-flow.md), not restoration of the old Kit toggle.
- **D-034 — 9/10, active, amended.** Charging once at first visibility protects waiting seekers; gap: keyed retry/reconfirm and current banded source/cycle proof in the existing [delivery tests](../../server/db.coverageDelivery.test.ts) and [banded contract](PRICING-banded-checkout.md). D-219 governs cost; old expiry wording does not.
- **D-038 — 9/10, active, amended.** The 48-hour lapse, five-day referred deadline and one three-day extension keep requests moving. Gap: reopen/revoke/retry proof under the existing [timer reconciliation](D-038-reconcile.md); D-076 keeps the charge attached with no ledger move on reopening, never a D-147 decline refund.
- **D-039 — 9/10, active, amended by D-219.** Three monthly requests at any level, verified card and no carry-forward are clear and bounded; gap: current grant/card/cycle parity under [pricing acceptance](PRICING-banded-checkout.md), not welcome credits or the retired catalog.
- **D-042 — 9/10, active, narrowed.** Honest recovery preserves customers' started transactions without selling an undeliverable product. Gap: retired/late-payment recovery in the [existing payments matrix](../PAYMENTS_TEST_RUNBOOK.md); D-067/D-133/D-219 do not reopen obsolete product sales.
- **D-043 — 7/10, active guidance; dated outreach snapshots historical.** Supply-led growth serves the goal, but old outreach targets are not present execution or verified coverage. Gap: current private outcome counts and truthful [positioning](../POSITIONING.md); no outreach, owner-name message or new sprint is authorized.
- **D-044 — 9/10, active in its entitlement-truth rule.** Promised entitlements must equal actual grants; gap: current catalog/grant parity under [pricing](../PRICING.md). Old Kit layout authority and old plan quantities are superseded, not restored by this rating.
- **D-047 — 9/10, active, amended.** A shortfall holds before any referrer sees the request, never free delivery or later debt; gap: concurrent top-up/retry/reconfirm proof in the existing [delivery tests](../../server/db.coverageDelivery.test.ts), using current banded allocation rather than a revived one-credit model.
- **D-048 — 9/10, active, amended.** Goal-centered flows, not a reskin, help both sides finish the task; gap: parity, preserved behavior and current [retirement acceptance](D-048-retire.md). D-414's mobile direction survives; this appendix does not certify the in-place harness change.
- **D-050 — 9/10, active; expiry clause superseded.** Personal-link assignment is not pickup, so eligible pre-pickup withdrawal remains available. Gap: assignment/claim/release and source-valid reversal proof in existing [lifecycle journeys](OPS-live-qa-journeys.md), never reinstating the seven-day expiry.
- **D-051 — 10/10, active.** Removing an ungranted trial avoids a false promise without deleting recovery code; the reverse-trial flag stays off and no trial returns to the [catalog](../PRICING.md) merely because it was once advertised.
- **D-052 — 9/10, active in surviving taxonomy/no-default clauses.** An actively chosen reason is more honest than a preselection; gap: legacy-panel consistency under the [shared reason contract](../../shared/passReasons.ts). D-147 authorizes neither reason-based refunds, Send again nor anonymous reason-display implementation.
- **D-053 — 8/10, historical sequence; queue rules amended.** The goal replaced Kit parity, but the literal October sequence is no longer dispatch authority. Gap: current eligible FIFO plus explicit D-370/D-415 exceptions in [assignments](assignments.json), without reviving D-035 or reordering work here.
- **D-054 — 8/10, active in surviving server aggregates, amended by D-204.** Private funnel counts can expose user friction; gap: canonical-person/demo-exclusion and consent proof in existing [PRD measures](../PRD.md). Umami is optional; Mixpanel is server-fed, not approval for a new client SDK.
- **D-056 — 9/10, active as amended; original blanket hold superseded.** Evidence should discipline pricing, not indefinitely block approved work. Gap: scoped QA/recovery evidence under [banded acceptance](PRICING-banded-checkout.md); D-111/D-219/D-370 govern approvals, not a fresh two-week hold or new price permission.
- **D-058 — 9/10, active in scoped autonomy, amended.** Authorized end-to-end work avoids ceremony without sacrificing trust; gap: exact test/release outcomes through existing [continuity](../BUILD_CONTINUITY.md). Owner reserves, protected PRs and required CI survive; no CI bypass or obsolete review dependency is created.
- **D-059 — 8/10, active confidentiality/authority; dated freeze historical.** Public-repo confidentiality and owner-controlled changes still protect users and the business. Gap: evidence handling under the [standing rules](../BRIEF.md), read with later authorized aggregate disclosures; the freeze ending November 17, 2026 is not a present blanket hold.
- **D-060 — 8/10, active.** Direct-link pending-action email reduces missed work only with caps, retry and preferences honored; coverage remains incomplete. Gap: those paths in existing [notification/pool work](D-193-journey-foundations.md) under D-384, not new expiry reminders, rejected Send again notices or implied blanket coverage.
- **D-061 — 9/10, active in free waiting, reconfirm and capacity rules; death clocks superseded.** No capacity, slot or premature debit is consumed while waiting; old requests reconfirm before spending. Both coupled source flags are now true, not live proof: skipped sweep/countdown-free exact-release evidence remains [release acceptance](D-174-expiry-clock-removal.md).
- **D-062 — 9/10, active, amended.** Oldest-first bounded handoff and one shared availability predicate protect referrer effort without charging waiting seekers. Gap: capacity release and blocked-pair retry proof in existing [delivery tests](../../server/db.coverageDelivery.test.ts); monthly availability is distinct from D-038's five-open-claim cap.

**Additional governing decisions not previously rated here:**
- **D-212 — 9/10, active in machine checks/release proof, amended by D-370.** Exact release identity, meaningful tests and monitoring are stronger than status claims; gap: all applicable live receipts in the [enterprise pipeline](ENTERPRISE-PIPELINE.md). Its historical independent-review light is not a current review gate.
- **D-097 — 9/10, active.** Default-off until QA, tested existing behavior and backward-compatible migrations protect complete flows; gap: actual integrated and deployed proof under [BUGFREE_GATE](../BUGFREE_GATE.md), not green source alone or an added reviewer/model hold.
- **D-172 — 8/10, active, amended by D-408/D-415.** A supported saved-device prompt can shorten sign-in without weakening identity; gap: actual phone/laptop browser-sheet behavior through the [owner-present ceremony](DEVICE-SIGNIN-referrer.md), not desktop emulation or permission to activate now.

- **Actions/disposition:** ratings and evidence gaps only, assigned to the existing linked task/test/acceptance scope with existing ownership. No new D-ID, policy, queue row, reorder, price, legal wording, login method or activation change; no new owner questions. Prior ratings, owner calls and missing proof are preserved.
- **Verification boundary:** this documentation step runs no product tests and proves no current-task acceptance or new harness test. Only this file's diff/whitespace and appended relative-link target existence are checked; historical evidence is not a rerun. Packet status remains untouched for the primary session's actual-change review.
- **Cursor:** D-063. These 20 entries are reviewed; D-416 remains the newest covered decision. D-222–D-320 debt and all other older unreviewed entries remain, not cleared by this bounded advance.

### 2026-11-29, GPT-6.1 Sol · 4444 (bounded D-206 continuation; D-048-K-inplace acceptance journeys)
- **Scope/basis:** `origin/main` `6aad1cd7b3`, register through D-416; no newer numbered entries. Continue · 5706's D-063 cursor. The primary's live board supplies the five actual unfinished tasks below, excluding stale non-done rows already merged; this is not an all-history review.
- **Delivery boundary:** accompanies actual `D-048-K-inplace` acceptance-journey work, not a standalone ledger/status PR; this appendix certifies no QA or release outcome. Ratings concern active surviving clauses under current amendments; dated sequences and superseded clauses remain historical.

**Top five actual unfinished tasks:**
| Foundations / task | Rating | Goal fit; existing evidence gap and disposition |
| --- | --- | --- |
| D-388 / D-415 — `PICKER-common-dir-lock` | 8/10 | Shared-clone exclusion saves capacity; prove root/sibling/symlink exclusion, live legacy-lock refusal and owned-lock cleanup in the [lock packet](PICKER-common-dir-lock.md). |
| D-412 / D-415 — `PICKER-claim-cost` | 8/10 | Faster pickup helps delivery only with unchanged authority; measured phase/reader reductions and mutable-fact freshness remain [cost acceptance](PICKER-claim-cost.md), not a cache-based waiver. |
| D-414 — `MOBILE-landing-choice` | 8/10 | One-screen role entry reduces effort; real-phone behavior and landing/search-start plus sign-in comparison remain the [mobile release gate](MOBILE-app-flow.md), not implied activation. |
| D-408 (1) / D-415 — `DEVICE-SIGNIN-seeker-release` (`owner`) | 8/10 | Saved-device sign-in removes friction; migration proof and the owner's phone/laptop register/sign-out/sign-in/remove ceremony remain the [owner-present release](DEVICE-SIGNIN-referrer.md); preserve rollback and other methods. |
| D-408 (2) — `DEVICE-SIGNIN-referrer-passkeys` | 8/10 | Work-account binding protects employment proof; enrollment, cross-account refusal, 30-day renewal and suspension checks remain the [referrer slice](DEVICE-SIGNIN-referrer.md), with its switch off until released. |

**Next oldest previously unrated active slice (20; surviving clauses):**
| Decision | Rating | Goal fit; cheapest existing proof/action |
| --- | --- | --- |
| D-063 | 9/10 | Honest shared money copy protects trust; check rendered/shared-copy parity under D-173/D-180/D-219/D-411 in [existing acceptance](D-174-expiry-clock-removal.md), never restore the old literal sentence. |
| D-064 | 6/10 | Supply is the bottleneck; dated targets prove no present outcome. Use actual private three-count reporting under [PRD measures](../PRD.md), not a new sprint or owner-name outreach. |
| D-065 | 9/10 | Read-only wallet/keyed-ledger reconciliation detects money drift; retain mismatch/replay/alert fixtures in the [payments matrix](../PAYMENTS_TEST_RUNBOOK.md), never agent real-money QA. |
| D-067 | 9/10 | Retired Pro/Max cannot sell or grant again; prove late-event parking, alerts and started-payment recovery through the [existing recovery matrix](../PAYMENTS_TEST_RUNBOOK.md), preserving history. |
| D-068 | 8/10 | Same-PR docs preserve shared truth; close factual drift through [existing continuity](../BUILD_CONTINUITY.md), with D-412's one-line packet status rather than repeated read receipts. |
| D-069 | 9/10 | One catalog holder avoids billing drift; current banded, create-only dry-run and typed-hash parity remain [banded acceptance](PRICING-banded-checkout.md), not old catalog provisioning or sales permission. |
| D-070 | 8/10 | One navigation avoids a seeking/giving mode toggle; verify current mobile role-entry/return behavior in the [mobile flow](MOBILE-app-flow.md), without confusing sign-in role choice with a mode switch. |
| D-071 | 9/10 | Approved goal tokens support one coherent product; preserve token/pixel parity at 1280/390 in [surface acceptance](D-048-retire.md), with no comp sample data or compensation row. |
| D-072 | 8/10 | Surviving ordered delivery prevents arbitrary work; the old four-lane sequence is historical. Check actual eligible FIFO and D-370/D-415 exceptions in [existing assignments](assignments.json), not a reorder here. |
| D-073 | 9/10 | A short current brief lowers context loss; check brief/preflight consistency under [continuity](../BUILD_CONTINUITY.md), not original direct-main shipping. |
| D-074 | 8/10 | Self-contained packet contracts reduce guessing; verify current scope/acceptance handoffs in [delegation](../DELEGATION.md), without obsolete model or independent-review gates. |
| D-075 | 8/10 | Isolated parallel work uses capacity safely; retain ownership/integration evidence under [collaboration](../../COLLABORATION.md) and the current two-hour lease, never the old 24-hour rule. |
| D-076 | 9/10 | Timer reopening keeps the charge attached with no ledger move; prove revoke/retry/withdrawal in [timer reconciliation](D-038-reconcile.md). D-147 forbids decline returns; do not restore dead expiry clocks or Send again. |
| D-077 | 9/10 | Clear statuses, bounded motion, opaque references and stored notes protect comprehension/privacy; retain their [goal-surface parity checks](D-048-retire.md), not illustrative comp filters. |
| D-078 | 9/10 | Inbox-proven password aliases and neutral refusals protect identity; retain password/reset safety in [login acceptance](../BUGFREE_GATE.md). D-406 revives seeker codes; no retired-code rule returns. |
| D-079 | 8/10 | Provider-truth validation avoids client-granted allowances; TEST webhook/re-read/failure proof remains [card-validation acceptance](D-079-card-validation-free-credits.md), with no gate activation here. |
| D-080 | 9/10 | Closing password takeover paths protects account trust; D-350 resolved WorkOS setup. Retain safety/recovery proof in [login acceptance](../BUGFREE_GATE.md), not a repeated setup question or hold. |
| D-081 | 7/10 | Domain refusal preserves the owner's login rule but adds password friction; check neutral refusal and working allowed recovery in [seeker-password acceptance](seeker-passwords.md), without changing policy. |
| D-083 | 8/10 | Exact durable unique claims prevent duplicate work; retain race/ownership/current-D-202 freshness fixtures in [decision-sync work](PICKER-decision-sync.md), with two-hour leases and no obsolete reviewer/model gate. |
| D-084 | 9/10 | Off-sale legacy passes protect buyers while started payments recover; prove missed/late-event recovery in the [existing pass packet](GO-LIVE-1b-pass-activation.md). Current D-219 governs; neither passes nor paused packs are reactivated. |

- **Other governing controls (active, amended):** D-202 **9/10** — omitted-ID/freshness fixtures in [decision sync](PICKER-decision-sync.md); D-212 **9/10** — applicable exact-release receipts in the [enterprise pipeline](ENTERPRISE-PIPELINE.md); D-370 **8/10** — meaningful money/auth negative checks and release proof in [BUGFREE_GATE](../BUGFREE_GATE.md), never a review/model dependency; D-373 **9/10** — secret-safe signed-in evidence through the [existing QA runner](OPS-live-qa-runner.md), never password sharing.
- **Disposition/owner questions:** below-10 scores identify evidence or implementation gaps only, routed to existing packets/proofs and ownership; no owner-policy change, new D-ID, queue row, reorder, price, legal wording, login change or activation. No new owner question is justified; earlier calls remain preserved.
- **Verification boundary:** appendix whitespace/local-link checks only; no product tests, new live proof or current-task acceptance is claimed by this ledger step.
- **Cursor:** D-085 after these 20; D-066 and D-082 were already rated and are skipped. D-416 remains the newest covered decision; D-222–D-320 debt and all earlier history, ratings and unresolved proof remain intact.
