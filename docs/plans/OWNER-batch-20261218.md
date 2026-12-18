# OWNER-batch-20261218: the seven owner-parked rows, one line each

Status: registered by CEO review D-586 under D-434 (the owner is asked in one batch for a one-line yes).
No new owner-reserved decision is made here; each row stays at `owner` until the owner answers. Each
answer is one line: yes, no, or the edit.

| Row | One-line ask | Cost / risk | On yes | On no or edit | Packet / PR |
|---|---|---|---|---|---|
| `REACH-dashboard` | May we add the §6a Privacy sentence to Privacy Policy §05? The sentence is quoted in `docs/plans/REACH-dashboard.md` Status and PR #3151: it says we count a company pick (never what was typed), stop when the person chooses "Essential only", keep a daily signed-in code for 8 days and an invite-arrival note for 90 days, and only SkipWait administrators see the counts, never by person. | None; collection stays off until the flip. | The sentence goes into `client/src/pages/TrustPrivacy.tsx` §05 in PR #3151 and the row lands on green required CI. Rollback: `REACH_TELEMETRY_ENABLED = false`. | Only the wording changes; the row stays at `owner`. | `docs/plans/REACH-dashboard.md` §6a; PR #3151 |
| `PRIVACY-erasure-release` | For account-deletion completion, do you approve (a) deleting or redacting the provider-side records at Clarity, Sentry and Chargebee on erasure, (b) deleting storage-only continuity-intent emails, and (c) which disposable test account may we use for the live check? | None; provider configuration only. | The row returns to `todo`, the live check runs on the named test account, and `ERASURE_COMPLETION_ENABLED = true` after proof. Rollback: `false`. | The row stays at `owner`. | `docs/plans/PRIVACY-erasure-recovery.md`; PR #3317 |
| `ALERTS-whatsapp-release` | Do you approve a Meta WhatsApp Business Cloud API account and credentials, the message template, a monthly budget cap (public USD rates effective 2026-10-01: utility/auth $0.0014 India, $0.0034 North America) and the privacy wording in `docs/qa/alert-channels-whatsapp.md`? | Meta per-message fees, capped by the monthly budget. | Provision the credentials, run the proof, then flip `WHATSAPP_ALERTS_ENABLED = true`. Rollback: `false`. | The row stays at `owner`; Slack and Teams channels stay live. | `docs/qa/alert-channels-whatsapp.md`; PR #3246 |
| `AGENT-PAY-release` | Do you approve (a) turning on `AGENT_PAYMENT_GRANTS_ENABLED` for real money and (b) the skipwait-test sandbox proof? | Real payments through Chargebee when on; the sandbox proof uses test mode only. | Run the Chargebee TEST-site sandbox proof, 1280/390 captures and `llms.txt` sync, then flip. Rollback: `false`. | The row stays at `owner`. | `docs/plans/TOP-ten-ten-gaps.md` Feature 3; PR #3277 |
| `REASONS-coach-release` | Do you approve (1) dated official sole-provider funding/data terms with pinned rate/token liability and an account-wide zero-cash hard stop (D-264), (2) the five coach-only keys and a funded pool in private config, and (3) the scoped switch word for `REASONS_COACH_ENABLED = true`? | Provider tokens within the funded pool; the hard stop refuses spend past it. | Flip `REASONS_COACH_ENABLED = true` with the recorded terms and pool. Rollback: `false`. | The row stays at `owner`; the coach stays dark and unfunded. | `docs/plans/REASONS-coach-release.md` |
| `GROWTH-assistant-listings` | Do you give a per-item yes to submit the drafted MCP registry and AI tool directory listings in the company's name? | None; the founder submits. | The founder submits the drafted listings; the row closes on the submitted URLs. | The row stays parked at `owner`. | `docs/plans/GROWTH-playbook.md` item 10; PR #3272 |
| `EXTENSION-store-publish` | Do you approve the $5 one-time Chrome Web Store developer registration fee and uploading `dist/skipwait-refer-me-mv3.zip` plus the listing? | $5 one-time fee. | The founder pays and uploads; the row closes on the store URL. | The row stays at `owner`. | `docs/plans/EXTENSION-refer-me.md`; PR #3250 |

## Why one batch

D-434 (3) reserves spending, real payments, live prices, Terms and Privacy text, anything done in the
owner's name, and the founder-locked sign-in rule and super administrator to the owner, and asks him in
one batch for a one-line yes. Seven rows are parked at `owner` on exactly those items; this page puts
each ask, its cost and both outcomes in one place so one owner read can unblock all seven.

## Unchanged

No code, switch, price, money, login, identity, privacy or legal-text change; no row leaves `owner` until
the owner answers. The seven rows' packets and open PRs stay as they are.
