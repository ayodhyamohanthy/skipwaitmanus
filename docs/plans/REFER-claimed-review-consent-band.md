# REFER-claimed-review-consent-band: the claimed-review decision controls on `/referrer?request=<id>` sit under the pinned first-visit consent card on phones

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000000000.md) · `agent/queue/refer-claimed-review-consent-band` · no dependencies.

**Human:** a verified referrer opens the "A referral request is waiting for you" email on their phone, signs in, and lands on `/referrer?request=<id>` to accept or decline. On a first visit to skipwait.me the cookie notice is pinned to the bottom of the phone screen (`--sw-consent-height`, 177px at 390x844 and 320x568). On this page that card sits over the decision: at 390x844 the second vouch answer and the ethics tick are under it on first paint, and when the browser brings `Approve referral` or `Decline respectfully` into view the button lands under the card, so the referrer has to dismiss the cookie notice or scroll further before they can tap the accept or decline control. `/queue` and `/conversation/:id` were already given the same band (D-1331, D-1304); the claimed-review page was not.

## Evidence

The full evidence and the probe numbers are in the decision, recorded on origin/main `a1dbcfc2d` (31 Dec 2026; probe at `c622c205a`, the touched files unchanged between the two):

- **The surface.** `GoalReferrer.tsx:575` renders `ClaimedReview` for `/referrer?request=<id>` inside `ReviewFrame` (`ClaimedReview.tsx:49-60`), a plain `div`; the request email links the door (`shared/referrerRequestEmail.ts:51-72`), and the door maps a valid arrival to `/referrer?request=<id>` (`shared/referDoorArrival.ts:86-90`). Decision controls: `VouchChoice` (`ClaimedReview.tsx:109`), ethics tick label (`:110-113`), `Approve referral` (`:116-118`), `Decline respectfully` (`:119`), in the `GoalNextStep` decision column (`:98-143`).
- **The card.** `CookieConsent.tsx` keeps the card fixed on phones (`:238-242`; `CARD_FLOATING` `:177`) and publishes the covered band as `--sw-consent-height` (`:289`).
- **Measured overlap (fixture probe, first visit, no stored consent).** `design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json` without `skipwait:cookie-consent`, local dev server, its own API mocks plus `POST /api/company-referrals/9/claim` → `{ claimed: true }`, Chromium, after `document.fonts.ready`:
  - 390x844: card y 667-780; first paint (scrollY 0) covers the second vouch radio (doc y 706-722) and the ethics tick (doc y 762-778), `elementFromPoint` at each centre → `[data-cookie-consent]`; after `scrollIntoView({block: "nearest"})` the approve button is at viewport y 744-788 (scrollY 84) and the decline button at viewport y 744-788 (scrollY 140), both centres inside the card, `elementFromPoint` → `cookie-consent`.
  - 320x568: card y 391-504; after `scrollIntoView({block: "nearest"})` approve is at viewport y 468-512 (scrollY 488) and decline at viewport y 468-512 (scrollY 544), both centres inside the card, `elementFromPoint` → `cookie-consent`.
  - 1280x900: the card floats below the fold (y 1245-1391); approve (772-812) and decline (824-864) are clear.
- **Siblings already pay it.** `ReferrerConversation.tsx:150` (`STEP_CLASS`), `:334`, `:345` (D-1304, D-1331); `MyCompanyInbox.tsx:757-776` (D-1331); `/explore` and `/pricing` (D-10002). `ClaimedReview.tsx` has no `--sw-consent-height` class.
- **Not covered** (origin/main `a1dbcfc2d`; `docs/plans/rows/`, `docs/decisions/`, all 152 open pull requests' files): no row, packet, decision or open PR covers this; no open PR touches `ClaimedReview.tsx` or `claimedReview.test.tsx`. `REFER-queue-accept-consent-band` (PR #5849) owns `MyCompanyInbox.tsx` only; `REFER-claim-deadline-refresh` (D-200000000000000000000, in progress) owns `GoalReferrer.tsx` and `ReferralConversation.tsx`, not `ClaimedReview.tsx`.

## What to do (`owns`)

`client/src/components/referrer/ClaimedReview.tsx`, `client/src/components/referrer/claimedReview.test.tsx`, this packet and its row file.

1. **Give the claimed-review decision block the consent band** (`ClaimedReview.tsx:103-119`): add `pb-[var(--sw-consent-height,0px)]` to the decision block (`:104` `<div className="mt-3">`, or the `GoalNextStep` column at `:103`) and `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` to `VouchChoice`'s `className` (`:109` — it already takes one), the ethics tick label (`:110`), `Approve referral` (`:116`) and `Decline respectfully` (`:119`), or an equivalent band class set that leaves the first-visit phone controls clear of the fixed card when brought into view. Keep the desktop two-column layout, phone reading order (decision first), copy, aria, focus order and every control's behaviour unchanged.
2. **Red-first test** in `client/src/components/referrer/claimedReview.test.tsx`: assert the decision block carries the band bottom padding and the vouch choice, ethics label and both decision buttons carry the band scroll margin (the same class pins `myCompanyInbox.acceptStep.test.tsx:231-232` and `ReferrerConversation.rules.test.tsx:103-104` use); it fails on current main (no band class) and passes after the change; the existing approve/decline, vouch, rules and note cases stay green.
3. **Validate.** `pnpm check`, `claimedReview.test.tsx` and the related `claimed*` / `referrerGoal` / `goalReferrer*` suites, `pnpm build`, `node scripts/design-token-audit.mjs`, `node scripts/check-deploy-triggers.mjs`, `bash scripts/lint-deploy-migrations.sh`, and required CI on the exact head (D-082).

**Not in scope:** any server route or response, the claim flow, `GoalReferrer.tsx`, the copy, `CookieConsent.tsx` itself, the queue or conversation files, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`claimedReview.test.tsx` asserts the band classes on the decision block, `VouchChoice`, the ethics tick label and both buttons; on origin/main `a1dbcfc2d` none of those elements carries a `--sw-consent-height` class, so the assertions fail; after the class change they pass and the existing cases stay green. The fixture probe (decision §1) reproduces the overlap itself.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a first-visit phone at 390x844 and 320x568 the vouch answer, ethics tick and Approve/Decline controls are clear of the pinned card on first paint and when focused; desktop (1280x900) is unchanged.
- **Truth:** the page keeps its server-driven decision and copy; only spacing classes change.
- **No surprise:** the band space only exists while `--sw-consent-height` is set (the consent notice is up); once the choice is stored the variable is 0 and the layout matches today.

## Acceptance

- Red-first `claimedReview.test.tsx` fails on origin/main `a1dbcfc2d` and passes after; `client/src/components/referrer/claimedReview.test.tsx` and the related `referrerGoal` / `goalReferrer*` suites stay green.
- `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- Live readback once released: a first-visit 390x844 and 320x568 render of `/referrer?request=<id>` with the cookie notice up shows `Approve referral` and `Decline respectfully` clear of `[data-cookie-consent]` when brought into view, and the vouch radios and ethics tick clear on first paint.

## Sources

- `client/src/components/referrer/ClaimedReview.tsx:49-60,98-143`; `client/src/components/referrer/VouchChoice.tsx` (className prop); `client/src/components/CookieConsent.tsx:177,238-242,289`; `client/src/pages/goal/referrer/GoalReferrer.tsx:575`; `shared/referrerRequestEmail.ts:51-72`; `shared/referDoorArrival.ts:86-90`; `client/src/pages/conversation/ReferrerConversation.tsx:150,334,345`; `client/src/pages/MyCompanyInbox.tsx:757-776`; `client/src/pages/conversation/ReferrerConversation.rules.test.tsx:103-104`; `client/src/pages/myCompanyInbox.acceptStep.test.tsx:231-232`; `design/goal-ui/captures/refer-review-phone/measure.mjs` and its fixture.
- `docs/plans/REFER-pending-actions-consent-band.md` (D-1331), `docs/plans/REFER-accepted-actions-consent-band.md` (D-1304), `docs/plans/CONSENT-first-step-band.md` (D-10002), `docs/plans/REFER-review-phone-decision.md` (D-585), D-414, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-claimed-review-consent-band: in progress — DeepSeek · 75f9 — 2026-12-31 — branch agent/queue/refer-claimed-review-consent-band
- REFER-claimed-review-consent-band: **todo — verification re-sync (D-986)** — DeepSeek · a25e — 2027-01-01 — against main `553984dc50` (origin/main `1e94a8dbb5` merged) and live web/API `1ac898e7a9` at 19:17Z, which does not contain PR #7686 (merge `300958b43f`, 10 first-parent commits behind live; Deploy API `e92e92671f` in progress). **Passed:** PR #7686 head `eb12e23f56` all 19 checks green (Analyze, typecheck, unit shards 1-3, production build, e2e journeys, queue checks); code on main: `client/src/components/referrer/ClaimedReview.tsx:104` decision block carries `pb-[var(--sw-consent-height,0px)]`, and lines 109-119 carry `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]` on the vouch choice (plus `[&_input]:` for the radios), the ethics tick label and input, `Approve referral` and `Decline respectfully`; red-first commit `2ceca47da9` fails 1/40 in `client/src/components/referrer/claimedReview.test.tsx` at the pre-fix commit (`expected 'mt-3' to contain 'pb-[var(--sw-consent-height,0px)]'`) and the fix commits `0ab86a6457` / `eb12e23f56` make it pass; on the merged branch the focused Vitest run is 9 files / 110 tests passed (`claimedReview`, `VouchChoice`, `referrerGoal`, `goalReferrer.loadError`/`stepUp`/`Impact.stepUp`/`verifyGate`/`clarify`/`vouch`). **Not passed:** the live leg — live web/API `1ac898e7a9` does not contain the merge `300958b43f`, so the first-visit 390x844 and 320x568 render of `/referrer?request=<id>` with the cookie notice up has not been read back on the live site. Row stays `todo`; per D-1209 its branch moves to `agent/queue/refer-claimed-review-consent-band-20270101`; next session verifies the live deploy and the first-visit phone render, then marks the row done.
