# COPY-referral-words

**Status:** done — 7c18c0ff3 · **Row:** ROADMAP · **Tier:** 2 · **Lane:** copy-referral-words · **Synced to:** D-554

## Why

D-173/D-180 make "referral request" the user-facing object and "My referrals" its page; "ask" is an internal word.
D-153 (frozen writing rule) says every user-facing sentence states the real action plainly. On 17 Dec 2026 the live
seeker screens still call the object an "ask" (checked on skipwait.me at a 393×852 phone viewport; live API
`/api/health` commitSha `d21657ac6b76e042aa8a001dbaf30b6eb682cbdf`, the release live QA run 50121551528 reported as
API `d21657ac` · web `d21657ac`):

- `/explore`: the "How it goes" steps say "A verified employee accepts and refers — You see their answer in My asks.
  No referral is guaranteed." (`client/src/pages/Explore.tsx:416`, pinned by `client/src/pages/explore.test.tsx:702`),
  while the bottom navigation on the same screen says "My referrals".
- `/ask`: "Work from your own showcase. A referrer sees it with this ask before deciding — never your name."
  (`client/src/components/ask/PinnedWorkPicker.tsx:36`), "0 of N travel with this ask" (`:40`) and "Add a piece of
  work and referrers see it with your next ask" (`:56`) appear before the pay step.
- `/ask` sent confirmation (signed in): "Ask sent to <Company>." and "Ask another company"
  (`client/src/pages/Ask.tsx:124,130`); `FIRSTVISIT-polish` (§2.11) owns this file and names the sent copy.
- `/skippy` (signed in; open to every signed-in seeker since D-540): "Use it for this ask"
  (`client/src/pages/goal/skippy/GoalSkippy.tsx:466`) and "Track it under My asks" (`:576`), pinned by
  `client/src/pages/Skippy.test.tsx:86,198`.
- Plans coverage block: "A verified employee can see this ask." (`client/src/components/plans/PlansKitSections.tsx:201`,
  pinned by `client/src/components/plans/coverageBlock.test.tsx:44`).
- Assistant activity and MCP tool descriptions (agent-readable, D-443): "Drafted an ask"
  (`client/src/components/assistants/format.ts:143,147`) and "attach to an ask"
  (`client/src/components/developers/mcpTools.ts:10`).

No open queue row or open pull request covers the wording in these files. `FIRSTVISIT-polish` (§2.11, todo) owns
`client/src/pages/Ask.tsx` for its sent copy and the other §2.11 items; it does not own Explore, PinnedWorkPicker,
Skippy, the plans coverage block or the assistant/MCP strings. Copy only: no product behaviour changes.

## What

- Replace the noun "ask" on the screens above:
  - "My asks" → "My referrals".
  - "this ask" / "travel with this ask" / "your next ask" → "this referral request" / "travel with this referral
    request" / "your next referral request" (plain words where the sentence needs them).
  - "Ask sent to <Company>." → "Referral request sent to <Company>." (kept in `FIRSTVISIT-polish`'s owns for
    `Ask.tsx`; the two rows share the file under D-309/D-314 and whoever lands second merges `origin/main`, keeping
    both changes).
  - "Ask another company" → "Request another company".
  - "Use it for this ask" → "Use it for this referral request"; "Track it under My asks" → "Track it under My
    referrals".
  - "A verified employee can see this ask." → "A verified employee can see this referral request."
  - "Drafted an ask" → "Drafted a referral request"; "attach to an ask" → "attach to a referral request".
- Keep verbs that describe asking ("ask for a referral", "the roles you can ask about") and internal identifiers
  (`ask`, `/ask`, `ask_send`, `active="asks"`) unchanged. D-562 (18 Dec 2026) makes "Ask for a referral" the one
  labelled action on a job row; this row changes no call to action. No page gains the word "credit" (D-173).
- D-569 (18 Dec 2026) already unblocked `FIRSTVISIT-employer-brands` after `QUALITY-public-agent-read` landed; this
  row never moves that task and covers only the copy files it owns below.
- Update the copy pins red-first: `client/src/pages/explore.test.tsx:702`, `client/src/pages/Skippy.test.tsx:86,198`,
  `client/src/components/plans/coverageBlock.test.tsx:44`, `client/src/components/assistants/format.test.ts` and
  `client/src/components/developers/mcpTools.test.ts`, so each expectation names the referral words and no test stops
  pinning the sentence.
- No money, price, plan, legal, login, privacy, identity, route, switch or dependency change. No copy promises a
  referral, a yes or an outcome (D-323).

## Owns

`client/src/pages/Explore.tsx`, `client/src/pages/explore.test.tsx`,
`client/src/components/ask/PinnedWorkPicker.tsx`, `client/src/pages/goal/skippy/GoalSkippy.tsx`,
`client/src/pages/Skippy.test.tsx`, `client/src/components/plans/PlansKitSections.tsx`,
`client/src/components/plans/coverageBlock.test.tsx`, `client/src/components/assistants/format.ts`,
`client/src/components/assistants/format.test.ts`, `client/src/components/developers/mcpTools.ts`,
`client/src/components/developers/mcpTools.test.ts`, `client/src/pages/explore/ask.pinnedWork.test.tsx`,
`client/src/pages/plans.goLive.test.tsx`, `design/goal-ui/captures/copy-referral-words/**`,
`docs/plans/COPY-referral-words.md`

(`client/src/pages/Ask.tsx` stays in `FIRSTVISIT-polish`'s owns.)

## Acceptance

- Red-first tests fail on the current nouns and pass after the copy change; focused tests, `pnpm check`, token audit,
  migration lint, deploy triggers, `pnpm build` and the full test run on the branch merged with latest main.
- A 1280 and 390 capture of `/explore` and `/ask` shows "My referrals" and "referral request" and no noun "ask";
  `/skippy` and the plans coverage block are checked the same way; live check after deploy.
- No change to money, login, privacy, identity, routes, prices or switches.

## Status

- COPY-referral-words: built — 2468a105b — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · ea00 — 2026-12-18 — [PR #3219](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3219), branch agent/queue/copy-referral-words — Explore, PinnedWorkPicker, Skippy, plans coverage and owned pack copy, assistant activity and MCP description now say referral request / My referrals; red-first pins (8 failing) then 92 focused tests pass; 1280/390 captures in `design/goal-ui/captures/copy-referral-words/` (0 page errors); check, token audit, migration lint, deploy triggers and build pass; full vitest 23,314 passed with 3 macOS-host + 2 load flakes (both pass in isolation); required CI, release recovery and landing remain pending.
- COPY-referral-words: done — 7c18c0ff3 — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce — [PR #3219](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3219) merged as `7c18c0ff3` (branch `agent/queue/copy-referral-words`); the merge is an ancestor of `origin/main`. Focused pins `explore.test.tsx`, `Skippy.test.tsx`, `coverageBlock.test.tsx`, `format.test.ts`, `mcpTools.test.ts`, `ask.pinnedWork.test.tsx`, `plans.goLive.test.tsx` 132/132 pass. Live API/web `21c4f7e71` at 1280 and 390: `/explore` shows "You see their answer in My referrals. No referral is guaranteed." and "My referrals", `/ask` shows "A referrer sees it with this referral request before deciding — never your name." and "your next referral request", with no noun "ask" (only the kept verbs "Ask a verified employee", "people are asking for a referral", "never ask you for money"). The deployed client chunks carry the signed-in copy: Skippy "Use it for this referral request" and "Track it under My referrals", Plans "Where your referral requests stand." and "A verified employee can see this referral request.", assistant activity "Drafted a referral request", and MCP "attach to a referral request". Every acceptance leg passed.
