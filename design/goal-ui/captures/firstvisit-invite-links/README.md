# FIRSTVISIT-invite-links: every account's attributed invite link (D-554)

Production build (`pnpm build`, `dist/public` served locally) in headless Chromium 151 via Playwright, with
fictional smoke identities and the `/api/personal-invites/me` fixture `{ invite: { inviteCode: "r7-abcdef12" }, locked: false }`.
No live account or production data was used. The blue "SMOKE TEST · SYNTHETIC DATA" strip and "Welcome, Synthetic" banner
come from the test harness itself.

Captures (full page):

- `share-seeker-1280x800.png`, `share-seeker-390x664.png`: `/share` as a free signed-in seeker. Header reads
  "Your link is ready."; the attributed `http://127.0.0.1:<port>/start?invite=r7-abcdef12` link, "Copy link", email
  invite and X / Facebook / LinkedIn / Telegram / Medium actions are present. The phone capture wraps the full link
  instead of truncating it.
- `invite-referrer-1280x800.png`, `invite-referrer-390x664.png`: `/invite?mode=invite` as a signed-in referrer
  (`employee@acme.example`). The personal invite panel shows `127.0.0.1:<port>/verify?invite=r7-abcdef12`, never the
  generic `skipwait.me/verify`, with the copy/share control and "Email invite".

Measured on all four runs: `hasAttributedLink` true; no "first paid invoice" or "Your personal link is unavailable"
text; Copy link not disabled; no generic `/verify` link; `document.documentElement.scrollWidth <= window.innerWidth`;
no page errors. The "People you brought in" section on `/share` shows its retry state in these captures because the
smoke fixture has no `/api/supply-rewards/me` contract (unrelated to invite issuance).

Regressions: `server/privateReferralRoutes.integration.test.ts`, `client/src/pages/shareHub.test.tsx`,
`client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`, `client/src/pages/goal/invite/goalInvite.test.tsx`
(87 tests). Unverified here: a real signed-in browser session on https://skipwait.me and a screen reader.
