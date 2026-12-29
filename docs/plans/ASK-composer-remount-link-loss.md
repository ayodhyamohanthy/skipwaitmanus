# ASK-composer-remount-link-loss: a typed job link disappears between typing and Send when the session or setup settles

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1374.md) · `agent/queue/ask-composer-remount-link-loss` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/ask` (or the `/explore` company drawer), types the job link and the reasons, attaches a resume, and taps Send. Instead of a request, the tap sends nothing and shows only the inline reason beside Send. Their typed link, reasons and contact details are gone with it — the composer was cleared between the fill and the tap, most likely a remount when the session or setup state settled after first paint (the failure snapshot still shows the first-visit welcome banner). The mount probe already counts composer mounts and reports them in the e2e failure message, but nobody has found and removed the writer.

## Evidence (28 Dec 2026; main `cfbf0a25c`)

- **Issue [#5476](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5476)** (open, labels bug + automated, filed 25 Dec 2026 00:11Z): an e2e failure on `e2e/pre-accept-question.e2e.ts` at 390 (run 51621649779) showed the composer's job link empty at the moment Send was tapped, after the test had filled it. The trace is `fill` (job link), `fill` (reasons), `setInputFiles` (resume), then `click`; the network log ends at the resume upload, its `complete`, and `resume-autofill` (which answered all nulls), with nothing pending. The failure snapshot shows **Job link empty and focused, with the first-visit welcome banner on screen**, which is not there once the session has settled. A component-level reproduction (fill, attach a resume with the upload mocked, assert the link and reasons survive) passes, so the composer's in-place logic does not lose it; the remaining candidate is a **remount of the page or composer when the session or setup resolves**, which clears the link, reasons and contact details together.
- **The probe already landed without a fix.** `client/src/pages/explore/useAskComposer.tsx:345-353` increments `window.__askComposerMounts` on every mount and logs `[ask-composer] mount #N`; `e2e/fixtures.ts:149-162` (`sendAsk`) puts `Composer mounts on this page: N` into the no-request failure message. No later change removes the writer, `docs/plans/rows/` has no row naming #5476, and no open decision covers it (D-1287 is `FIX-unit-focusscope-teardown-timer` only).
- **Mount sites and draft ownership.** `client/src/pages/Ask.tsx:83` (`/ask`), `client/src/pages/explore/ExploreAskDrawer.tsx:30` mounted as `GoalAppShell`'s `drawer` from `client/src/pages/Explore.tsx:481-491` only while a company is selected (`company ? <ExploreAskDrawer …> : undefined`), and `client/src/pages/explore/CompanyAskDrawer.tsx:26`. The draft state (job link, reasons, contact, selected resume) lives inside `useAskComposer`; no stable key or identity guards these mounts against a parent re-render while search results, auth or setup settle.
- **Overlap to respect.** Open PR #4167 (`agent/queue/scorecard-ask-resolve`, opened 20 Dec) edits `client/src/pages/explore/useAskComposer.tsx` for the unmatched-job-link resolution route; it does not touch the mount or draft-loss path. Whoever lands second merges current main and keeps both.

## What to build (`owns`)

- **Reproduce with the probe first.** Run the composer send flow at 390 with the session/setup settling after first paint (first-visit welcome banner present) and read `window.__askComposerMounts`; the probe says whether the composer remounted or the link was cleared in place. Record the finding in the packet Status line.
- **Fix the writer** in `client/src/pages/explore/useAskComposer.tsx` and, if the cause is the parent boundary, `client/src/pages/explore/ExploreAskDrawer.tsx`, `client/src/pages/explore/CompanyAskDrawer.tsx`, `client/src/pages/Ask.tsx` or `client/src/pages/Explore.tsx`: keep the typed job link (and the reasons, contact fields and selected resume) alive until Send while auth/setup resolves and the first-visit banner appears — a stable draft owner or key across the settle, or a restore from the existing draft path — and never clear the link on a reload/re-render. Keep the probe's counter and console line (mount count and path only; never log the link, reasons or contact values).
- **Red-first regression tests:** (1) a test that fills the job link and reasons, attaches a resume, lets the first-paint auth/setup reads settle (including the first-visit welcome banner state), taps Send, and sees exactly one POST carrying the typed link and reasons; (2) a test that a parent re-render or composer remount cannot silently clear the typed draft. Extend `e2e/pre-accept-question.e2e.ts` only if the browser-level settle needs it; keep `e2e/fixtures.ts`'s `sendAsk` diagnostic.
- **`docs/plans/ASK-composer-remount-link-loss.md`**, **`docs/plans/rows/1630-ASK-composer-remount-link-loss.json`** — row state only.

**Not in scope:** no change to the ask API contract, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new copy beyond an inline error already present; no weakening or skipping of existing composer or pre-accept-question tests.

## 10/10 precheck (D-437)

- **Truth (D-153):** when the typed link is kept, Send sends it; when a required field is missing, the page says which field and why.
- **Any entry path and state:** `/ask`, the `/explore` company drawer and the company door all keep a typed draft through session/setup resolution, including the first-visit banner.
- **Phone and keyboard:** no layout, target-size or focus change beyond what the fix needs; 390 and 1280 both checked.

## Acceptance

- The mount-probe reproduction names the writer (remount or in-place clear) and the packet records it; the red-first regression tests fail before the fix and pass after; existing composer, `e2e/pre-accept-question.e2e.ts` and `sendAsk` behaviour stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused Vitest on the composer and pre-accept-question tests, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390 on `/ask`: a typed job link and reasons survive the first-paint settle and one tap sends one request; no draft value appears in console logs beyond the probe's mount count and path.
- No ask API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5476; e2e run 51621649779; code on main `cfbf0a25c`: `client/src/pages/explore/useAskComposer.tsx:345-353`; `e2e/fixtures.ts:149-162`; `client/src/pages/Ask.tsx:83`; `client/src/pages/explore/ExploreAskDrawer.tsx:30`; `client/src/pages/Explore.tsx:481-491`; `client/src/pages/explore/CompanyAskDrawer.tsx:26`; `e2e/pre-accept-question.e2e.ts:160`.
- Open PR #4167 (`agent/queue/scorecard-ask-resolve`).
- D-019, D-437, D-153, D-443, D-434, D-085, D-515, D-200.

## Status

- ASK-composer-remount-link-loss: registered by CEO review (D-085, D-515 stand-in, uncovered bug issues focus) on `docs/ceo-review-ask-composer-remount-link-loss-20261228`; `todo`, no implementation yet.
- ASK-composer-remount-link-loss: in progress — DeepSeek V4.1 Flash 1214 · 5805 — 2026-12-28 — branch agent/queue/ask-composer-remount-link-loss
- ASK-composer-remount-link-loss: done — duplicate, no runtime change — DeepSeek V4.1 Flash 1214 · 5805 — 2026-12-28 — Investigation on main `cfbf0a25c` found the defect already fixed before issue #5476 was filed: **ASK-link-typed-words**, PR #5472 (merge `421c01628`, 24 Dec 23:28Z; `installSupport.ts` next-task input refresh, `e2e/typed-field-pending-work.e2e.ts`), with the mount probe PR #5477 (`d507d0ca4`). The captured trace (artifact `17783058637` of run 51621649779) shows the fill action's own input snapshot at 85181 ms with the Job link value empty and no link text anywhere in the DOM — the one-shot `fill` never landed (harness IME race; `writeAsk` hardened to key-by-key typing + `toHaveValue` in `40ff95213`, Refs #5168), while the reasons, contact email and resume survived; no composer path clears the link. Live verification and closure of #5476 are owned by `QA-verify-recent-fixed-bug-issues` (D-1373); this duplicate row closes with no code change.
