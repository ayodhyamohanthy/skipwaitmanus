# FIRSTVISIT-email-steps-release: pre-acceptance review summary captures

These captures prove the `/email-review/:token` allow-listed summary that ships with `FIRSTVISIT_EMAIL_STEPS_ENABLED=true` (D-619, packet `docs/plans/FINAL-dark-releases.md` §1). They come from a production build served locally with every `/api` call answered by fictional fixtures in headless Chromium; no real account, person or email is used.

## Fixture

One signed-in referrer (fictional `acme.com` account) opens `/email-review/<48-character-token>`. The review link response carries the released summary:

| Field | Value |
|---|---|
| `roleTitle` | `Product Designer` |
| `companyDomain` | `acme.com` |
| `note` | `I led two consumer launches and shipped the checkout redesign.` |
| `lockedFileCount` | `2` |

## Captures

- `email-review-1280x900.png` and `email-review-390x844.png`: full-page screenshots at 1280 and 390. Both show the summary above the decision controls: **ROLE** `Product Designer`, **COMPANY** `acme.com`, **NOTE** `I led two consumer launches and shipped the checkout redesign.`, **FILES** `2 files stay locked until you accept`. The decide controls and the honest vouch question follow; the page records no decision until a button is pressed.

## Checks recorded on both runs

- Summary fields present and ordered before the decision controls (`How do you know this person?`).
- No seeker name, no attachment filename (`qa-demo-resume.png`, `resume.pdf`, `Ada`) anywhere in the rendered text.
- `document.documentElement.scrollWidth - window.innerWidth === 0` at both widths; no console errors, page errors or unmatched API calls.

## Scope of this evidence

The fixture proves the released UI state. The privacy rules (only role, company, note and locked-file count leave the server) are pinned in `server/firstVisitSeekerEmailSteps.test.ts`; the real Testmail inbox run is a manual `live-qa.yml` `mode=inbox` dispatch with the protected secrets (D-516) and stays unverified until it is dispatched on the live release.
