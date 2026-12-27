---
id: D-PENDING
date: 2026-12-27
status: active
affects: GUIDES-comparative-claim-guard
---
**Register `GUIDES-comparative-claim-guard`: guide copy still states what other services in the category commonly do — live `/job-referral-platforms` says "Four pricing shapes are common", "How these services usually charge", "Your identity is usually visible" and "Most offer a free monthly allowance" with no evidence and no guard catches the class (issue #5818; changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, uncovered issues focus), D-153, D-088, D-086, D-434, D-437 and D-200. Register [GUIDES-comparative-claim-guard](../plans/GUIDES-comparative-claim-guard.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `6e1312a32`; live web and API `b4b86312d55c86ef82441abd53e41e24fe87fc91`)

- Issue [#5818](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5818) (open, filed 26 Dec 2026 18:04Z) records that guide copy made comparative claims about other services that passed every guard, because both guard files check vocabulary or our own rules and cannot tell an analytical claim from a market claim. It asks for the review question written in the `guides.ts` header, an optional narrow lexical guard for the frequency-claim shapes, and a content-PR checklist line; it recommends the rule and checklist, with the lexical guard optional.
- Issue [#5806](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5806) (open) recorded the `/referral-refund-rules` sentence "Most refund rules in this category are written as a return to an in-app balance". Commits `72649abc8` and `ed53ef68d` removed that sentence from the refund guide, so the specific refund claim is fixed; the same class remains live on `/job-referral-platforms`.
- **Live readback 27 Dec 2026, 390×844, signed out,** `https://skipwait.me/job-referral-platforms` (web/API `b4b86312d`): the rendered page contains "How these services usually charge", "Four pricing shapes are common, and you can usually tell which one you are in from where the charge happens rather than how much it is", "Your identity is usually visible to the employer immediately" and "Most offer a free monthly allowance. Where there is a charge, it is usually per referral request".
- **Code read on main `6e1312a32`:**
  - `client/src/content/guides.ts:6-18` — three header rules: no competitor is named; no number, price or outcome appears unless this repository produces it; skipwait.me is described the way it is built. None covers a claim about how other services behave that names no one and quotes no number.
  - `client/src/content/guides.ts:101` "Every service in this category does one of three things."; `:104` "Your identity is usually visible to the employer immediately."; `:121` heading "How these services usually charge"; `:123` "Four pricing shapes are common, and you can usually tell which one you are in from where the charge happens rather than how much it is."; `:126` "Usually a handful of referral requests a month"; `:158` FAQ "Most offer a free monthly allowance. Where there is a charge, it is usually per referral request."; `:379` "Job boards are usually free to apply on."
  - The guards: `client/src/pages/trustCluster.test.tsx:120-137` asserts the spend-rule sentence and that the guides contain no `\bcredits?\b`; `client/src/pages/policyPages.test.tsx:275-276` asserts no copy says a charge happens only when an employee accepts. Neither can see a market-frequency claim.
- **No row or open pull request covers it:** `docs/plans/assignments.json` on main `6e1312a32` (1,611 rows) has no row or packet naming #5818 or these phrases; 100 open pull requests checked 27 Dec 2026 include none touching `client/src/content/guides.ts` or `client/src/pages/trustCluster.test.tsx`.

## (2) Ruling

Register Tier 2 row `GUIDES-comparative-claim-guard` (lane `guides-comparative-claim-guard`, branch `agent/queue/guides-comparative-claim-guard`, packet `docs/plans/GUIDES-comparative-claim-guard.md`, task row `docs/plans/tasks/1494-GUIDES-comparative-claim-guard.json`, `syncedTo: "D-1321"`, `dependsOn: []`, owns `client/src/content/guides.ts`, `client/src/pages/trustCluster.test.tsx`, the packet, its task row file and `docs/plans/assignments.json`):

- add rule 4 to the `guides.ts` header next to the three rules: "Would this sentence be false if every other service in the category did the opposite? If yes, it is not ours to write.";
- rewrite the seven frequency claims on `/job-referral-platforms` (`guides.ts` lines 101, 104, 121, 123, 126, 158, 379) to evidence-only wording — what a seeker can check and what skipwait.me does — naming no competitor and adding no number, leaving the pinned skipwait.me money sentences unchanged;
- add a narrow red-first guard in `client/src/pages/trustCluster.test.tsx` over every guide loaded through `@/content/guides` for the frequency-claim shapes ("are common", "is common", "most services", "most refund rules", "usually charge", "usually visible", "usually free", "typically charge", "Every service in this category"), commented as a guard on the shape and not the substance; it fails on main's current copy and passes after the rewrites;
- the PR template already carries "Every sentence is true today (D-153)" at item 5, so no template change is needed (issue #5818 option 3 is met by the existing line plus rule 4);
- no competitor named, no new number or price, no change to `/referral-refund-rules` (already fixed), no product behaviour, route, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 6/10, and the case against

A public comparison page states unverified facts about what other services commonly do as if measured, breaking the frozen writing rule (D-153) and the live-source rule (D-088), and the existing guards cannot see the class, so the next content edit repeats it. The fix is bounded to guide copy plus one guard test.

**Strongest counterargument:** these phrases are mild editorial generalities, and a lexical guard could flag legitimate skipwait.me sentences or slow copy edits. Answer: the guard targets frequency claims about other services only and is a narrow list; the rule is one written question beside the existing three; one copy pass plus one test is cheaper than an unverifiable public claim. Rated 6 not higher because it is copy and guard, not a blocked journey, and the specific `/referral-refund-rules` sentence is already fixed.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no competitor named; no report rewritten; no block lifted.

Affects tasks: GUIDES-comparative-claim-guard
