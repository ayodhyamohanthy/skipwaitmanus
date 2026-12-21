# SHARE-win-card-release QA (D-105, D-766)

Status: new-provider-19/deepseekv4.1-flash-1214 · f89d — 2026-12-19 — local sandbox proof green with the flag on and off on branch `agent/queue/share-win-card-release`; the flag flip, required CI, the deploy and the live check follow the merge. Packet: [FINAL-dark-releases-client](../plans/FINAL-dark-releases-client.md) §1 (D-105, D-097, D-393, D-481, D-766).

## What changed

| File | Change |
|---|---|
| `.github/workflows/deploy-pages.yml` | `VITE_SHARE_WIN_CARD: "true"` in the Build web app env, with the rollback note |
| `docs/qa/share-win-card-release.md` | This QA record |
| `docs/plans/FINAL-dark-releases-client.md` | Status line for `SHARE-win-card-release` |
| `docs/plans/assignments.json` | Row status |

`.env.example` keeps `VITE_SHARE_WIN_CARD=` empty. Removing the line or setting it `"false"` and redeploying is the rollback. No client code, server code, schema, migration, dependency, price, money, login, identity, privacy or legal-text change: the card is the built D-105 component (`client/src/components/thread/ShareWinCard.tsx`), mounted on the seeker's accepted-ask conversation (`client/src/pages/ReferralConversation.tsx:132`), with its copy verbatim from `design/goal-ui/content.json` `shareWin`.

## Proof environment

Real server (`dist/index.js`) and a guarded local MySQL 8 database (`skipwait_sharewin_f89d`, schema cloned from the prepared local e2e database, fictional data only), dev sign-in plane, Playwright Chromium at 1280x900 and 390x900, `serviceWorkers: "block"`. Two builds of the same branch:

- **Flag on:** `VITE_SHARE_WIN_CARD=true pnpm build` — the release state.
- **Flag off:** `pnpm build` with the variable unset — the shipped state and the rollback.

The proof script is a temporary local harness (not committed; the row's `owns` has no test or capture path). It signs in a fresh fictional seeker per scenario, sends a real ask to `acme.example` through `/ask`, has the seeded verified referrer claim and accept/decline through the real routes, and opens `/conversation/:id` as the seeker. Captures and raw results were saved locally under `design/goal-ui/captures/share-win-card-release/local/` (`accepted-{1280,390}.png`, `referred-{1280,390}.png`, `pending-{1280,390}.png`, `blocked-clipboard-390.png`, `declined-390.png`, `flag-off-accepted-{1280,390}.png`, `results-on.json`, `results-off.json`).

## Flag-on proof (30 checks passed)

| Packet requirement | Result |
|---|---|
| Card shows only on an accepted ask | Pending ask: 0 cards. Declined ask: 0 cards. Withdrawn ask: 0 cards. Closed (expired, no referrer) ask: 0 cards. Accepted ask: card visible. |
| Card shows only while the flag is on | Flag-off build on the same accepted ask: 0 cards (see below). |
| Badge reads `Accepted` until the referrer has actually referred | Accepted ask: `data-status="Accepted"`, badge text `Accepted`. |
| Badge reads `Referred` after | After the referrer records `intro_made`: `data-status="Referred"`, badge text `Referred`; the copied text starts `Referred\n`. |
| Both copy buttons copy the exact card text | `Copy card as text` clipboard equals `winCardText` byte-for-byte: `Accepted\nRole from shared job link\nacme.example\n\nSomeone who works there is vouching for me. Asked through skipwait.me – my name stayed private until they said yes.\nskipwait.me · A warmer way in`. `Copy for LinkedIn` equals `winCardLinkedIn` (the same text plus `\nhttps://skipwait.me`). |
| A blocked clipboard keeps the text selectable by hand | With `navigator.clipboard.writeText` rejecting: no `Copied.` toast appears; the card stays visible with `user-select: auto`; a DOM selection over the card reads 460 characters including the quote. |
| The card never names the referrer | The accepted thread shows the referrer name `QA Referrer`; the card text, its HTML and both copied texts contain no `QA Referrer` and no referrer field (`referrerName`/`referrerTitle`/`referrerMessage`). The referrer's own view of the same accepted thread shows 0 cards. |
| Nothing posts itself (no request leaves the client) | During both copy clicks the page made 0 requests (no POST, no GET). |
| 1280/390 captures, no horizontal overflow | Every captured state at 1280 and 390: `scrollWidth - innerWidth = 0`; no page errors during the journey. |

Card copy on the accepted ask (verbatim from `design/goal-ui/content.json` `shareWin`): heading `Share the win?`, intro `Your ask was accepted at acme.example. Tell people if you want to – it is always your choice.`, quote, footer `skipwait.me · A warmer way in`, and the note `Nothing posts itself. The card never names your referrer – their help stays between you two unless they say otherwise.`

## Flag-off proof (11 checks passed; shipped state and rollback)

With the same branch built without `VITE_SHARE_WIN_CARD`: the accepted ask shows 0 cards, and the pending, declined, withdrawn and closed asks show 0 cards; no horizontal overflow at 1280/390; no page errors. This is the state ordinary CI builds and the state the rollback restores.

## Focused tests

- `pnpm vitest run shared/shareWinCard.test.ts client/src/pages/referralConversation.shareWin.test.tsx` — 2 files, 12 tests passed (copy matches `content.json` verbatim; badge `Accepted`/`Referred`; card text carries role, company and privacy line only; no referrer field; flag off shows no card; accepted thread offers the card and copying never includes the referrer; pending shows no card; later steps read `Referred`; the reviewing referrer never sees the card).
- `pnpm check` — clean.

## After landing (to record)

- Required CI on the exact head and the Pages deploy of the flipped build.
- Live check on an accepted sandbox ask at 1280/390: the card shows with the `Accepted` badge, both copy buttons copy the exact text, and the card never names the referrer.
- 24 h Sentry watch on the client release as monitoring (D-497); the rollback is the line removed or set `"false"`.
