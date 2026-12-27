# SHARE-card-link capture proof (D-1250)

Mounted surface: `client/src/components/thread/ShareWinCard.tsx` on the seeker's accepted
`/conversation/:requestId` page (`client/src/pages/ReferralConversation.tsx`), with the
build-time flag `VITE_SHARE_WIN_CARD=true` (as `deploy-pages.yml` sets it). The card is the
existing "Share the win?" block, now reading `GET /api/referral-share-cards/:requestId`,
making or reusing the seeker's link through `POST /api/referral-share-cards/:requestId`, and
turning it off through `DELETE /api/referral-share-cards/:requestId`.

Fictional seeker/session and a fictional accepted request at Quillmint; every `/api` call is
answered over loopback by `capture.mjs` (no real account, database or message). The card is
captured in four link states at 1280, 390 and 320.

Reproduce: `VITE_SHARE_WIN_CARD=true pnpm build && node design/goal-ui/captures/share-card-link/capture.mjs`.

| State | 1280 | 390 | 320 | Checks |
|---|---|---|---|---|
| Off (no link made) | `off-1280.png` | `off-390.png` | `off-320.png` | Shows the link note, `Copy for LinkedIn` (one primary), `Copy link`, `Copy card as text`; no `Link on` / `Turn off link` |
| On (link active) | `on-1280.png` | `on-390.png` | `on-320.png` | Shows `Link on`, `Turn off link`, no link note |
| Turned off (after DELETE) | `turned-off-1280.png` | `turned-off-390.png` | `turned-off-320.png` | Shows `Link turned off. Anyone opening it now sees a private link.` and the link note again; `Turn off link` gone |
| Offline (`navigator.onLine === false`) | `offline-1280.png` | `offline-390.png` | `offline-320.png` | Shows `Reconnect to make a link`; link actions are `aria-disabled`; `Copy card as text` still copies the card text |

`manifest.json`: 12/12 screens with `axe.fails: []` (zero serious/critical WCAG findings),
`facts.overflowX: false` and `facts.cardOverflowX: false` (zero horizontal overflow at every
width), `pageErrors: []`, `consoleErrors: []`. The only notices are the external Cloudflare
insights beacon blocked by the loopback fixture and the documented local-build WorkOS notice.
Three unrelated panel reads (`ats-consent`, `giving-card`, `outcomes`) were answered `{}` by
the fixture and caused no error.

Off-state copy check (also in `manifest.json` `facts.afterCopy`): clicking `Copy for LinkedIn`
posts once, copies text ending in `https://skipwait.me/share-card/<token>`, and the card
switches to `Link on` with `Turn off link`. No screen names the referrer, seeker plan,
employee or internal id; the renderer is built from the company, role and status only.

Local gate at the same head: focused Vitest (shared `shareWinCard`, server
`smartPitchAndShareCards` route + in-memory-drizzle token store, client `shareWinCard`, existing
`referralConversation.shareWin`) green; `pnpm check`, `node scripts/design-token-audit.mjs`,
`node scripts/check-deploy-triggers.mjs`, `bash scripts/lint-deploy-migrations.sh` and
`pnpm build` pass.

Device proof and live unfurl leg: not run in this capture pass (pending the BrowserStack `quick`
run and the post-release demo-seeker unfurl); recorded in the packet Status and PR body so the
gap is explicit rather than implied.
