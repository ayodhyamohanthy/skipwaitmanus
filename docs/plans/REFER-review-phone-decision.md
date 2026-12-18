# REFER-review-phone-decision: the claimed review's decision within the first phone screen

| Field | Value |
|---|---|
| Task / tier | `REFER-review-phone-decision` / Tier 2 |
| Lane / branch | `refer-review-phone-decision` / `agent/queue/refer-review-phone-decision` |
| Depends on | none (ClaimedReview is Goal UI on main `ed92ea1b2`) |
| Checked | main `656f92ae2` (change merged at `ed92ea1b2`), D-585 |

## Why

The referrer's claimed-request review (`/referrer?request=:id`, rows `D-048-K-kit-claimed-review` and the
prior claimed-review flow) is now Goal UI, but on a phone the decision still sits below the whole evidence
card. Measured on the merged Goal-UI build at 390×844 CSS pixels on 18 December 2026, with the committed
fictional fixture `design/goal-ui/captures/d048-k-kit-claimed-review/fixtures/claimed-review__pending.json`:

- 390×844: document height 1,914 px; `Approve referral` top 1,716.6 px / bottom 1,760.6 px (2.03 viewport
  heights down); `Decline respectfully` top 1,772.6 px.
- 1280×900: document height 1,017 px; `Approve referral` top 788 px / bottom 828 px (inside the first screen).

The DOM order is title → evidence card (role link, FitPacket, documents) → decision block, and the phone
layout stacks that order, while desktop uses two columns. Mobile app rule D-414 (1) asks for one goal per
screen with the one primary action in thumb reach; a plan page with its Buy button almost two screens down was
filed as a 10/10 gap (#1760). The same defect now sits on the referrer's review screen.

No open row or pull request covers it: the board has no row for the claimed review's phone layout, and
`REFER-handoff` PR #3267 only mounts its hand-off control in `ClaimedReview.tsx` (shared file, D-309/D-314).
D-048-K-kit's layer deletion does not change the layout.

## What to build (`owns`)

- **`client/src/components/referrer/ClaimedReview.tsx`**: rebuild only the claimed-review layout.
  - On phones (`max-gdesk:`), place the decision block directly under the page title and before the
    role/documents card, in a `GoalNextStep` block (D-150/D-167): the unchanged "Reviewing costs you
    nothing." line and its sentence, the optional note field, the existing `VouchChoice` (neither answer
    preselected, `VOUCH_CHOICE_REQUIRED` until one is picked) and the two actions — `Approve referral` as
    the screen's one black commit (`GoalButton variant="primary"`) and `Decline respectfully` as the
    outline action. The busy "Recording decision…" label, the disabled reasons and the existing copy stay
    unchanged.
  - The evidence card (company mark/domain, role link, `FitPacket`, `VouchEvidence`, documents/preview/
    download) follows below on the phone and keeps every state.
  - On desktop (`gdesk:`), keep the current two-column reading layout (evidence left, decision right) with
    the approve action inside the first screen.
  - Keep every export (`ClaimedReview`, `DecisionRecorded`, `ReviewFrame`, `companyInitial`, types), prop,
    copy line, route, API call and the D-019(e) privacy gate unchanged: before the referrer's own
    acceptance, only a document count, never a file name, link, preview or seeker identity. `DecisionRecorded`
    is out of scope except that it must keep rendering unchanged.
- **`client/src/components/referrer/claimedReview.test.tsx`**: keep all 12 existing cases and add red-first
  checks for the goal block (one `GoalNextStep` region holding the vouch group and the single
  `data-g-primary` approve button; offer/decline order and copy unchanged; locked-file and vouch-gating
  behaviour unchanged).
- **`design/goal-ui/captures/refer-review-phone/`**: before/after 1280 and 390 captures with committed
  fictional fixtures and a receipt measuring the first-screen control positions (390×844: approve and
  decline both within 844 px and the vouch group visible with them; 1280×900: approve inside the first
  screen; 320×568: no horizontal overflow).
- **This packet** and **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. `REFER-handoff` PR #3267 also touches `ClaimedReview.tsx`; whoever lands second
merges main and keeps both changes.

## 10/10 precheck (D-437)

- **Referrer on a phone** opens a claimed request and sees the decision and its reason in the first screen;
  vouch radios and the approve/decline controls are visible before any evidence scroll, with the optional
  note intact. On desktop the current two-column reading layout stays.
- **Any entry path and audience:** 390×844, 1280×900 and 320×568; keyboard and screen-reader names stay on
  every control; loading, error, offline, locked, access-ended and no-document states still work.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the locked document
  count stays the only pre-acceptance document fact; no request is sent before the explicit vouch answer.
- **Failure stays honest:** a save refusal keeps the error alert, the chosen answer and the entered note.

## Acceptance

- Red-first `claimedReview.test.tsx` plus affected referrer suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head.
- Captures and receipt show 390×844 approve and decline bottom ≤ 844 px with the vouch group visible,
  1280×900 approve inside the first screen, 320×568 zero horizontal overflow; every existing copy string
  and privacy state verified.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live signed-in
  referrer check on desktop and phone after deploy (D-547); no money, login, identity, privacy or legal
  change.

## Sources

- `design/goal-ui/captures/d048-k-kit-claimed-review/PROOF.md` and the merged Goal-UI captures at
  `design/goal-ui/captures/d048-k-kit-claimed-review/after/live/mobile/claimed-review.png` (390×844 measured
  1,914 px document, approve at 1,716.6–1,760.6 px; 1280×900 measured 1,017 px, approve at 788–828 px).
- `client/src/components/referrer/ClaimedReview.tsx`, `client/src/components/goal/GoalNextStep.tsx`,
  `client/src/components/goal/GoalDecisionBar.tsx`, open PR #3267 (`REFER-handoff`, shared `ClaimedReview.tsx`).
- D-414, D-437, D-150/D-167, D-528, D-048-K-kit-claimed-review (`ed92ea1b2`), issue #1760 pattern.

## Status

- REFER-review-phone-decision: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · ec7a — 2026-12-18 — row registered by D-585; fix, captures and live check pending.
