# ATS receipt proof release captures (`ATS-CONFIRM-release`, D-179/D-475)

Session: `DeepSeek V4.1 Flash · 1f72`. Switch commit `87450502f`: `ATS_RECEIPT_PROOF_ENABLED = true` in `shared/atsReferralProof.ts` (`false` is the one-line rollback that makes the routes answer 404 and hides the badge). Component: `client/src/components/requests/AtsProofBadge.tsx`.

Run command (from the repository root, no inherited secrets):

```sh
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/ats-confirm/capture.mjs
```

The fixture (`fixture.tsx`, `fixture.html`) is a synthetic source-level harness: no App/main bootstrap, a synthetic smoke identity, and a Playwright fetch interception of `GET /api/company-referrals/42/ats-proof`. It is not signed-in live or provider proof, and it does not claim DKIM verification (the signed/forged `.eml` fixtures live in `server/atsReferralProof.test.ts`).

## Captures (15 PNGs = 5 states × 3 viewports)

| State | 1280×900 | 390×844 | 320×700 |
| --- | --- | --- | --- |
| Reported by referrer, seeker (optional upload form) | `reported-seeker-1280.png` | `reported-seeker-390.png` | `reported-seeker-320.png` |
| Confirmed from ATS referral receipt, seeker | `confirmed-seeker-1280.png` | `confirmed-seeker-390.png` | `confirmed-seeker-320.png` |
| Reported by referrer, referrer (no upload form) | `reported-referrer-1280.png` | `reported-referrer-390.png` | `reported-referrer-320.png` |
| Load error with `Try again` | `load-error-1280.png` | `load-error-390.png` | `load-error-320.png` |
| Offline notice | `offline-1280.png` | `offline-390.png` | `offline-320.png` |

## Checks recorded in `manifest.json`

- `status: passed`, 15 scenarios, 15 screenshots, source commit `87450502f`, Chromium `151.0.7922.34`.
- Each state made exactly one `GET /api/company-referrals/42/ats-proof`; 0 unexpected API requests, 0 page errors, 0 failed requests (offline state excluded as intended).
- 0 horizontal overflow at all 15 captures (`documentElement.scrollWidth <= innerWidth` and `body.scrollWidth <= innerWidth`).
- Keyboard focus: the optional receipt file input is focused on the seeker reported state; `Check receipt` stays disabled until a file is chosen; the referrer reported state offers no upload form; the `Try again` button is visible and focused on the load-error state.
- Truthful copy: "Reported submitted by referrer" vs "Confirmed from ATS referral receipt"; confirmed state renders no upload form.

## Not covered here

- Signed-in live identity or canonical deploy verification (checked after the merge).
- Real DKIM verification and route security: covered by `server/atsReferralProof.test.ts` (16 tests: RSA/Ed25519 signed receipts for the five providers, tampered/forged/wrong-company/partial-body refusals, replay refusal, closed refusals, over-limit upload) and `shared/atsReferralProof.test.ts`; focused suites total 197/197.
- MySQL apply-twice: `e2e/ats-referral-proofs-migration.e2e.ts` with `0163_ats_referral_proofs.sql` landed in PR #2803 with required CI.
- Screen-reader/axe audit, non-English copy and real-device/installed-app journeys are not part of this capture run.
