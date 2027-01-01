# SEEKER-ask-draft-net-copy: the seeker's ask composer says plain words, not the browser's raw network error, when Save draft, the top-up save or the résumé reference loses the connection

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999.md) · `agent/queue/seeker-ask-draft-net-copy` · no dependencies.

**Human:** a signed-in seeker writes a referral request in the ask composer on a phone and taps **Save draft** as the connection drops — in a lift, on a train, switching networks. The alert under the form reads the browser's own string, "Failed to fetch" on Chrome or "Load failed" on Safari, instead of the plain sentence the same composer already uses when Send fails: "We couldn't reach skipwait.me. Check your connection and try again." The seeker would rather read a sentence that says what happened and what to do. The same happens on the top-up save and on the résumé-reference save.

## Evidence

The full evidence is in the decision, recorded on origin/main `197dc5c771` (1 Jan 2027):

`client/src/lib/askDraftApi.ts:11-17` — `saveAskDraftRemote` awaits `fetch("/api/ask-drafts", { method: "PUT", … })` at `:12` with no `try`/`catch` around it. A dropped connection rejects the fetch with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and it propagates unchanged to the caller; only a non-OK response gets the product's sentence ("We could not save your draft. Try again.").
`client/src/pages/explore/useAskComposer.tsx:1146-1173` `saveDraft()` — `await saveAskDraftRemote(…)` at `:1164` inside `try`; the catch at `:1170-1172` does `setSendError(reason instanceof Error ? reason.message : "We could not save your draft. Try again.")` at `:1171`, so a phone that loses signal while the seeker taps **Save draft** reads "Failed to fetch" / "Load failed" in the alert.
`useAskComposer.tsx:1196-1204` `onTopUp()` — `await saveAskDraftRemote(…)` at `:1199`; catch `:1200-1202` sets the same raw `reason.message` at `:1201` before returning (the seeker's top-up recovery path).
`useAskComposer.tsx:901-916` `persistResumeReference()` — `uploadResume(...)` at `:907`; catch `:911-915` sets `setSendError(reason instanceof Error ? reason.message : "We could not save your selected resume. Try again.")` at `:914`. `uploadResume` (`client/src/lib/resumeUpload.ts:44-60`) awaits `fetch` at `:49`, `:54` and `:57` with no try/catch, so the same raw `TypeError` reaches that alert too.
**Where the raw text renders.** `client/src/pages/Ask.tsx:214` — `<div role="alert" data-testid="ask-send-error" …>{composer.sendError}</div>`; `client/src/pages/explore/AskDrawer.tsx:236` — `<GoalFieldError role="alert">{props.error}</GoalFieldError>`. The Save draft control is `AskDrawer.tsx:244-246` and `Ask.tsx:220-221`; the composer exposes it at `useAskComposer.tsx:1326` (`onSaveDraft: isSignedIn && !discoveredCompany ? () => { void saveDraft(); } : null`).
**The plain-words translation already exists in this same composer and this path does not use it.** `useAskComposer.tsx:17` imports `askErrorMessage`; `client/src/components/ask/askApi.ts:82-85` defines it — `if (reason instanceof TypeError) return ASK_NETWORK_ERROR;` — with `ASK_NETWORK_ERROR = "We couldn't reach skipwait.me. Check your connection and try again."` at `askApi.ts:29`. It is applied on the send path only (`useAskComposer.tsx:1135`).
**Tests today.** `client/src/pages/explore/ask.costQuote.test.tsx:666-677` covers a 500 response on the draft PUT ("Database offline" → the alert contains "We could not save your draft"); no test asserts what a dropped connection (`TypeError("Failed to fetch")`) shows on Save draft, the top-up save or the résumé-reference save, and none pins the raw string. Other composer tests that stub `TypeError("Failed to fetch")` exercise the reasons coach or link prefill, not these three `setSendError` sites.

- Not covered (1 Jan 2027, origin/main `197dc5c771`; rows, decision files and open pull-request files checked): no row, decision or open pull request names the raw network message on these Save-draft, top-up or résumé-reference paths. `APPEAL-offline-message` (done) covers the appeal form's offline copy, a different surface; `AGENT-ACT-ask-draft` (done) adds the agent route, not this copy; the SEARCH and JOURNEY rows cover other behaviour; `REFER-queue-network-copy` (this session's other registration, PR #7779) and `REFER-claimed-review-network-error-copy` (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7753) cover the referrer pages only.

## What to do (`owns`)

`client/src/pages/explore/useAskComposer.tsx`, the composer tests under `client/src/pages/` it touches, this packet and its row file.

1. **Use the helper already imported by the composer.** `askErrorMessage` (`client/src/components/ask/askApi.ts:82-85`) returns `ASK_NETWORK_ERROR` — "We couldn't reach skipwait.me. Check your connection and try again." — for a `TypeError` and keeps a server-sent message as today. Replace `reason instanceof Error ? reason.message : "…"` with `askErrorMessage(reason, "…")` at `useAskComposer.tsx:914` (résumé reference), `:1171` (Save draft) and `:1201` (top-up save), keeping each caller's existing fallback sentence.
2. **Red-first tests** (a new `client/src/pages/explore/askDraft.networkError.test.tsx`, or additions to the existing composer tests) with `fetch` rejecting `TypeError("Failed to fetch")` on the draft PUT:
   - Save draft shows `We couldn't reach skipwait.me. Check your connection and try again.` in the `ask-send-error` alert, not "Failed to fetch";
   - the top-up save shows the same sentence;
   - the résumé-reference save shows the same sentence;
   - the existing 500 "Database offline" test (`ask.costQuote.test.tsx:666-677`) keeps its server message.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `client/src/lib/askDraftApi.ts`, `client/src/lib/resumeUpload.ts`, the send path (`useAskComposer.tsx:1135`), any other surface's error copy, the server or API.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `APPEAL-offline-message`, `AGENT-ACT-ask-draft` or the referrer network-copy rows; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280 and in both the /ask page and the search drawer, which share `useAskComposer`; no layout, control or focus change.
- **No surprise:** the error clears on the next save exactly as today; the draft state, the top-up navigation and the selected résumé are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover the Save draft, top-up and résumé-reference paths with a `TypeError("Failed to fetch")` fetch stub; they fail before and pass after.
- The existing 500 draft-save test keeps the server message.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- SEEKER-ask-draft-net-copy: in progress — DeepSeek · 7cc2 — 2027-01-01 — branch agent/queue/seeker-ask-draft-net-copy. Registered by CEO review (D-085, D-515 stand-in, the seeker journey search/request/pay focus) on `docs/ceo-review-seeker-ask-draft-net-20270101`.
- SEEKER-ask-draft-net-copy: verification re-sync — DeepSeek · d399 — 2027-01-01 — merged code verified: PR #7888 merged as `b8aff9eb5b` (head `a66c2a7b74`, 10:12:32Z, all required checks green); on the merged tree `client/src/pages/explore/ask.costQuote.test.tsx` 34/34 passes (including the three new dropped-connection pins for Save draft, top-up save and résumé-reference save, each showing `We couldn't reach skipwait.me. Check your connection and try again.` and not `Failed to fetch`) and `draftsKeep.test.tsx` 5/5 passes; the three `askErrorMessage(reason, …)` sites are present at `useAskComposer.tsx:914`, `:1171` and `:1201`. **Live leg NOT verified:** live API `/api/health/ready` commitSha `1b2752361ddaf6571beb0fa1c86c733f0e78cdcf` and live web `/build-info.json` targetSha + `/` meta git-commit `ff6326fc33f411cd5c526bb5f6b6f60a2699045c` (built 09:58Z) both predate `b8aff9eb5b` — `git merge-base --is-ancestor b8aff9eb5b 1b2752361d` and `… ff6326fc33` both exit 1 — so no served commit contains the fix. Row stays `todo`; branch moved to fresh carrier `agent/queue/seeker-ask-draft-net-copy-20270101` (D-1209). Next session re-checks live `/api/health/ready` and web `git-commit` for a commit containing `b8aff9eb5b`, confirms the served composer chunk carries the plain network sentence on the Save draft/top-up/resume-reference catches, then marks the row done.
- SEEKER-ask-draft-net-copy: done — b8aff9eb5b — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · ff92 — 2027-01-01 — branch agent/architect/seeker-ask-draft-net-copy — live leg verified: live API `/api/health/ready` commitSha `8fd3b357cc861f976176acc39276f0c29bee9eb9` and live web `/build-info.json` targetSha + `/` meta git-commit `8fd3b357cc861f976176acc39276f0c29bee9eb9` (built 2027-01-01T17:08:34Z, run 53170457362) both contain PR #7888's merge `b8aff9eb5b` (`git merge-base --is-ancestor b8aff9eb5b 8fd3b357cc` exits 0); the served composer chunk `/assets/useAskComposer-CLi39kfp.js` (listed by live `/assets/index-Bb9RtBEX.js`) defines `bt(e,t){return e instanceof TypeError?Pi:e instanceof Error&&e.message?e.message:t}` with `Pi="We couldn't reach skipwait.me. Check your connection and try again."` and calls it at Save draft (`bt(d,"We could not save your draft. Try again.")`), the top-up save (`bt($,"We could not save your draft. Try again.")`) and the résumé-reference save (`bt(d,"We could not save your selected resume. Try again.")`); on current main `a97fbd5a4e` `ask.costQuote.test.tsx` + `draftsKeep.test.tsx` 39/39 pass. Row set `done`.
