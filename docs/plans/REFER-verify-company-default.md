# REFER-verify-company-default: /verify preselects Wipro for every referrer

| Field | Value |
|---|---|
| Task / tier | `REFER-verify-company-default` / Tier 2 |
| Lane / branch | `refer-verify-company-default` / `agent/queue/refer-verify-company-default` |
| Packet | `docs/plans/REFER-verify-company-default.md` |
| Checked | main `64fe17ae8`, D-997 |
| Depends on | none |

## Why

`/verify` is the work-email verification page every referrer passes through (from `/referrer-home`,
`/referrer`, `/referrer-setup`, `/referrer/impact` and the re-verify notice). Its company step says
"Pick the company you can open a work email at today." (`client/src/pages/goal/verify/GoalVerify.tsx:288`),
but the page preselects one real company for everyone:

- `GoalVerify.tsx:34` — `const DEFAULT_COMPANY = "wipro";`
- `GoalVerify.tsx:163` — `const selected = companies.find(item => item.slug === company) ?? companies.find(item => item.slug === DEFAULT_COMPANY) ?? companies[0];`
  so Wipro is checked (`aria-checked="true"`, `:308-311`) and **Continue** is enabled (`:328`) before
  the referrer picks anything.
- `GoalVerify.tsx:174-176` — after Continue the email step says "Your Wipro email" and the placeholder
  is `you@wipro.com`; a referrer from any other company who types their real email is told
  "This doesn't match Wipro. Wipro emails end in @wipro.com." and has to go Back and pick their
  company.
- `client/src/pages/verifyGoal.test.tsx:123-130` — the test "names the company it will send the code
  to" clicks Continue without selecting and expects "Your Wipro email", pinning the default.

What a referrer hits: a verified employee from any company other than Wipro opens `/verify` to add
their work email, sees Wipro already selected, and either gets sent to the Wipro email step or has to
notice and change the selection. The page looks like it assumes Wipro, and the first company in the
directory is not the visitor's employer either.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-setup-dialog-gate` (PR #4187) gates the `/referrer` setup dialog; `REFER-door-referrer-pages`
(PR #4198) routes signed-out referrer CTAs through `/refer`; `REFER-coverage-invite-goal-otp`
(PR #4230) carries the coverage invite through the goal work-email sign-in; `REFER-prompt-routes`
(PR #4183) covers the device auto-prompt and route checks; `REFER-verify-link-remaining` (D-919)
changed the links into `/verify`.

## What to build (`owns`)

- **`client/src/pages/goal/verify/GoalVerify.tsx`**: remove `DEFAULT_COMPANY`; start
  `const [company, setCompany] = useState("")`; `const selected = companies.find(item => item.slug === company);`
  (no fallback to Wipro or `companies[0]`). Keep the company grid, search, `Suggest it` link and
  every other step unchanged. Disable **Continue** until a company is picked:
  `disabledReason={selected ? undefined : companies.length ? "Pick your company first" : "No company is open for verification yet"}`.
  The email step already reads `selected?.name ?? "work"` and `primaryDomain`; the user cannot reach
  it without a selection.
- **`client/src/pages/verifyGoal.test.tsx`** (red first): update "names the company it will send the
  code to" to click the Wipro radio first, then Continue, and keep the "Your Wipro email" /
  `you@wipro.com` assertions; add a test that on arrival no company radio is checked
  (`aria-checked="false"` for every radio) and Continue is disabled with "Pick your company first";
  add a test that picking another company (for example TCS) and pressing Continue shows
  "Your TCS email" and the `you@tcs.com` placeholder.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1334-REFER-verify-company-default.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** `/verify` opens with no company selected and Continue
  disabled until they pick their employer; picking their company shows the right email step.
- **Truth:** the page no longer implies the visitor works at Wipro or at the first directory
  company; the selection is the referrer's own.
- **Keyboard and screen reader:** the company options stay `role="radio"` buttons with
  `aria-checked`; the disabled Continue states its reason; the search box and focus flow are
  unchanged.
- **Failure stays honest:** the directory error/retry, empty directory, email validation, code
  attempts and resend states are unchanged.
- **No new cost or risk:** one state initial value and one derived selection.

## Acceptance

- Red-first `client/src/pages/verifyGoal.test.tsx`; affected verify/referrer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, `/verify` signed out or signed in shows no company radio checked and Continue
  disabled with "Pick your company first"; picking a company enables Continue and the email step
  names that company.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `64fe17ae8`):
  `client/src/pages/goal/verify/GoalVerify.tsx:34,163,174-176,288,306-313,328`;
  `client/src/pages/verifyGoal.test.tsx:123-130`.
- D-030, D-049, D-057, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-verify-company-default: new-provider-18/deepseekv4.1-flash-1214 · 601e — 2026-12-21 — takeover; `GoalVerify.tsx` starts with no company selected (removed `DEFAULT_COMPANY` and the Wipro/first-company fallback), Continue disabled with "Pick your company first" until one is picked; `verifyGoal.test.tsx` adds no-selection and TCS tests, `verify.test.tsx` and `referrerFears.test.tsx` updated for the explicit pick; focused 7 files/120 tests, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; PR pending; live readback after deploy pending.
- Registered by CEO review (D-997) — 2026-12-21.
