# GUIDES-comparative-claim-guard: guide copy states what other services in the category commonly do, and no guard can see the class

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1327.md) · `agent/queue/guides-comparative-claim-guard` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker comparing referral services opens `/job-referral-platforms`, reads "Four pricing shapes are common…", "How these services usually charge", "Your identity is usually visible to the employer immediately" and the FAQ "Most offer a free monthly allowance… usually per referral request", and takes them as checked facts about the market. Nothing in the repository evidences what other services do; the page breaks the promise that every published figure has a live source (D-088) and the frozen writing rule (D-153), and the existing guards cannot see the claim.

## Evidence (27 Dec 2026, main `6e1312a32`; live web and API `b4b86312d55c86ef82441abd53e41e24fe87fc91`)

- Issue [#5818](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5818) (open, filed 26 Dec 2026 18:04Z): "A guard that cannot catch an unverifiable comparative claim in guide copy". It names the sentences "Four shapes are common", "most refund rules" and "priced like distribution" and shows that both guide guards check vocabulary or our own charge rule, never the substance of a market claim. Its suggested fixes: (1) a review question written in the `guides.ts` header, (2) an optional narrow lexical guard for the frequency-claim phrases, (3) a checklist line for content PRs. It recommends (1) and (3), with (2) optional.
- Issue [#5806](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5806) (open) recorded the sibling `/referral-refund-rules` sentence. Commits `72649abc8` ("describe the two places a refund can go without claiming what most services do") and `ed53ef68d` ("keep the four charge moments, drop the claims about how often they happen") removed that sentence from the refund guide; the same class of claim is still live on `/job-referral-platforms`.
- **Live readback, 27 Dec 2026, 390×844, signed out,** `https://skipwait.me/job-referral-platforms` (web and API `b4b86312d`): the rendered page text contains "How these services usually charge", "Four pricing shapes are common, and you can usually tell which one you are in from where the charge happens rather than how much it is", "Your identity is usually visible to the employer immediately" and "Most offer a free monthly allowance. Where there is a charge, it is usually per referral request".
- **Code on main `6e1312a32`** — `client/src/content/guides.ts:6-18` states three rules: "No competitor is named", "No number, price, or outcome appears unless this repository produces it", and "Where skipwait.me is mentioned, it is described the way the product is built, not the way it would market itself". None covers a claim about how other services behave that names no one and quotes no number. The remaining frequency claims in the file:
  - `:101` "Every service in this category does one of three things."
  - `:104` "Your identity is usually visible to the employer immediately."
  - `:121` heading "How these services usually charge"
  - `:123` "Four pricing shapes are common, and you can usually tell which one you are in from where the charge happens rather than how much it is."
  - `:126` "Free allowance for seekers, with a cap. Usually a handful of referral requests a month…"
  - `:158` FAQ answer "Most offer a free monthly allowance. Where there is a charge, it is usually per referral request…"
  - `:379` "Cost. Job boards are usually free to apply on…"
- **The two existing guards cannot see the class.** `client/src/pages/trustCluster.test.tsx:120-137` asserts the spend-rule sentence and that the guides contain no `\bcredits?\b`: a vocabulary guard. `client/src/pages/policyPages.test.tsx:275-276` asserts no copy says a charge happens only when an employee accepts: a guard on our own rule.
- **No row or open pull request covers it:** `docs/plans/assignments.json` on main `6e1312a32` (1,611 rows) has no row or packet naming #5818 or these phrases, and the 100 open pull requests checked 27 Dec 2026 include none touching `client/src/content/guides.ts` or `client/src/pages/trustCluster.test.tsx`. `docs/plans/tasks/` has no file for it. The sibling row `REFER-request-verify-return` (D-1281) and the refund-guide fixes do not cover this.

## What to build (`owns`)

- **`client/src/content/guides.ts`**
  - Add the fourth rule to the header next to the three existing rules: "4. Would this sentence be false if every other service in the category did the opposite? If yes, it is not ours to write." (issue #5818 option 1).
  - Rewrite the seven frequency claims above into evidence-only wording: say what a seeker can check (where the charge happens, whether the employer sees their identity, whether a request returns if nobody picks it up, what skipwait.me does) and drop the claim about what other services "usually", "most", or "commonly" do. No competitor is named, no number is added, the skipwait.me facts and the pinned money sentences stay exactly as they are ("3 free referrals every month", "shown before you send", "referrers are never paid").
- **`client/src/pages/trustCluster.test.tsx`** — a narrow lexical guard over every guide loaded through `@/content/guides` (same pattern as the existing guides tests there): fail when a guide contains a market-frequency shape — at least "are common", "is common", "most services", "most refund rules", "usually charge", "usually visible", "usually free", "typically charge", "Every service in this category" — with a comment that it catches the shape, not the substance (issue #5818 option 2). The guard must fail on main's current copy and pass after the rewrites; legitimate copy about skipwait.me's own rules is not matched.
- **`docs/plans/GUIDES-comparative-claim-guard.md`**, **`docs/plans/tasks/1494-GUIDES-comparative-claim-guard.json`**, **`docs/plans/assignments.json`** — row state only.

**Not in scope:** no product behaviour, route, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; no change to `/referral-refund-rules` (already fixed), `client/src/content/guides.ts`'s type/registry contract, or `.github/pull_request_template.md` (it already carries "Every sentence is true today (D-153)" as line 5).

## Acceptance

- Red-first: the new guard fails on main's current `guides.ts` and names the offending phrases; after the rewrites it passes; the existing guide pins in `client/src/pages/trustCluster.test.tsx` (spend rule, no "credit(s)", calm employer-rules answer, only the two employee guides point at the door) and `client/src/pages/policyPages.test.tsx` stay green.
- `pnpm check`, `pnpm vitest run client/src/pages/trustCluster.test.tsx client/src/pages/policyPages.test.tsx`, `pnpm build` and the required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: `/job-referral-platforms` no longer contains "Four pricing shapes are common", "How these services usually charge", "Your identity is usually visible" or "Most offer a free monthly allowance", and the header carries rule 4.
- No competitor named, no new number or price, no legal text changed.

## Sources

- Live readback 27 Dec 2026, 390×844, signed out, `https://skipwait.me/job-referral-platforms` (web/API `b4b86312d55c86ef82441abd53e41e24fe87fc91`).
- Issues #5818, #5806; commits `72649abc8`, `ed53ef68d`; code main `6e1312a32`: `client/src/content/guides.ts:6-18,101,104,121,123,126,158,379`; `client/src/pages/trustCluster.test.tsx:120-137`; `client/src/pages/policyPages.test.tsx:275-276`; `.github/pull_request_template.md` §10/10 item 5.
- D-153, D-088, D-086, D-434, D-437, D-085, D-515, D-200.

## Re-sync (D-202, 27 Dec 2026)

Re-synced from `syncedTo: D-1321` to `D-1327` (docs only; no code or behaviour change). Newer decisions checked:

- **D-1327** (affects `GUIDES-comparative-claim-guard`): registers this row and its packet; its ruling matches this packet's scope, owns, guard phrases and acceptance (rule 4 in the `guides.ts` header, the seven frequency claims rewritten to evidence-only wording, the narrow lexical guard in `trustCluster.test.tsx`, no template change). No scope change.
- **D-1322** (`SHELL-appshell-signin-return`), **D-1324** (`MONEY-check-banded-group-review-scans`), **D-1325** (`ADMIN-funnel-ask-drafted`) and **D-1326** (`MONEY-check-banded-refund-double-count`, `BANDED-refund-after-withdraw`) each name a different row and change none of this packet's copy, guard or acceptance; unaffected.

## Status

- GUIDES-comparative-claim-guard: registered by CEO review (D-085, D-515 stand-in, uncovered issues focus) on `docs/ceo-review-guides-comparative-claim-20261227`; `todo`.
- GUIDES-comparative-claim-guard: re-synced to D-1327 — DeepSeek 4.1 Flash · a8f1 — 2026-12-27 — docs only: the Re-sync section records D-1327 (registration matches this packet) and D-1322/D-1324/D-1325/D-1326 (other rows, unaffected); `syncedTo` D-1327 in `docs/plans/rows/1615-GUIDES-comparative-claim-guard.json`; no code, scope or behaviour change.
- GUIDES-comparative-claim-guard: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · cab8 — 2026-12-27 — branch agent/queue/guides-comparative-claim-guard
- Evidence — GUIDES-comparative-claim-guard — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · cab8 — 2026-12-27
  Branch agent/queue/guides-comparative-claim-guard @ 9bde83b52, merged with origin/main 8bac3eda2
  Red first: 1 failing test naming 6 offenders in client/src/pages/trustCluster.test.tsx
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 30 passed / 30 / 0 skipped / 0 failed; full suite 33,593 passed, 70 skipped, 11 failed (unrelated base/env: git-hook path and /var symlink process tests, 20s timeouts, UI timing flakes in untouched files) · build 0
  Live: pending deployment
  Left out / follow-ups: the refund-guide FAQ phrase "on most services" came from main's dc794eb9d after the packet evidence; the required "most services" guard shape flagged it, so that clause is reworded with the guide's point kept.
