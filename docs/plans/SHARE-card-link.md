# SHARE-card-link: the seeker's "Share the win?" card pastes their own company-named link again (#97)

| Field | Value |
|---|---|
| Task / tier | `SHARE-card-link` / Tier 2 |
| Lane / branch | `share-card-link` / `agent/queue/share-card-link` |
| Packet | `docs/plans/SHARE-card-link.md` |
| Checked | main `a934bb049`, D-1250 |
| Depends on | none (`SHARE-unfurl-company` is done and live) |

## Why

The problem is P0 growth issue #97 (owner, 23 Sep 2026): shared links unfurl as the generic homepage card.

What is already in place:
- `SHARE-unfurl-company` made `/share-card/:token` unfurl naming the company (PR #4835, live).

What is still broken:
- **Nothing creates a card.** No screen has created a share card since commit `c8f99e4ae` (7 Oct 2026), and no decision retired them.
- **The win card copies the homepage.** The live seeker "Share the win?" card (`client/src/components/thread/ShareWinCard.tsx`, `VITE_SHARE_WIN_CARD: "true"`) copies text ending in a bare `https://skipwait.me` (`shared/shareWinCard.ts:38`). A LinkedIn post made from it unfurls as the homepage card and credits no join to the seeker.

Full evidence: D-1250 (1).

**The person's moment (D-454).** A seeker has just seen their request accepted. Their feelings:
- They want to tell people.
- They fear exposing the employee who helped, or looking like they bought a referral.
- They expect the post to look like it is about *their* win.

**The principle.** Peak-end and social proof by the person's own choice (`docs/PSYCHOLOGY.md`): we never post for them. The card names the company and nothing else, and they can turn the link off at once. They would not feel played seeing how it works.

## What to build (`owns`)

**`server/db.ts`: keep the token.**
- `getOrCreateReferralShareCard` returns the existing active card's token unchanged.
- It issues a new token only when no card exists or the card was turned off (`isActive = false`), so a turned-off link stays dead.
- It reports whether this call created or reused the card.

**`server/db.ts` and `server/privateReferralRoutes.ts`: read the seeker's own card.**
- Add `GET /api/referral-share-cards/:requestId` for a signed-in participant.
- It uses the same authorization as the `POST` and `DELETE` (`getAuthorizedReferralShareCardRequest`) and answers `private, no-store`.
- The answer is `{ active: boolean, shareUrl: string | null }`, with no token field beyond the URL, no company and no ids.
- Its errors match the `POST`: 401, 400, 403 and a sanitized 500.
- The existing `POST` keeps its 201 body. A reuse may answer 200, which is backward compatible because the client accepts both.

**`server/smartPitchAndShareCards.test.ts`: route and contract tests.**
- Reuse keeps the token.
- A revoke followed by a create gives a new token, and the old public read answers 404.
- The `GET` covers the off and on states plus 401, 400 and 403.
- No email, name, role or id appears in any body.

**`shared/shareWinCard.ts` and `shared/shareWinCard.test.ts`: copy and text builders.**
- `winCardLinkedIn(input, shareUrl?)` ends in the share URL when one is given, else the homepage. That keeps today's output when no link exists.
- `winCardText` stays unchanged.
- New copy, synced verbatim with `design/goal-ui/content.json` "shareWin":
  - the link note shown before the first link is made: "Copying makes a link that shows only the company and that your request was accepted. Turn it off any time.";
  - "Copy link";
  - "Link on";
  - "Turn off link";
  - "Link turned off. Anyone opening it now sees a private link."

**`client/src/components/thread/ShareWinCard.tsx`, a new `client/src/components/thread/shareWinCard.test.tsx` and `client/src/pages/ReferralConversation.tsx`: the card.**
- `ReferralConversation.tsx` passes `requestId` to the card. It renders for the seeker only, as today.
- The card reads the `GET` with React Query, never `useEffect` fetching.
- "Copy for LinkedIn" and "Copy link" make or reuse the link through the `POST`, then copy.
- When the link is on, the card shows "Link on" and "Turn off link" (the `DELETE`).
- **States:**
  - loading: the copy actions stay available and fall back to the homepage text when the link call fails, with the error said in words;
  - offline: "Reconnect to make a link", while the plain text copy still works;
  - error: the reason in words plus a retry.
- **Rules:** goal tokens and primitives only, one primary action, no kit import, accessible names on every control.
- **Events:** `trackClarityEvent("journey_share_link_copied")` and `("journey_share_link_turned_off")`, consent-respecting, carrying no token, company or id.

**`design/goal-ui/content.json`:** the "shareWin" copy above, and nothing else.

**This packet**, **`docs/plans/tasks/1467-SHARE-card-link.json`** and **`docs/plans/assignments.json`:** status and evidence only.

**Not in scope:**
- no new switch, environment key, schema, migration or dependency;
- no change to the public card, its facts, the unfurl text, the invite-code attribution or the D-057 employment rule;
- no referrer-facing control;
- no price, money, login, identity, privacy-text or legal-text change.

## Acceptance

**Token behaviour**
- Copying twice gives the same link.
- "Turn off link" makes the old link answer the private card (`Private referral link — skipwait.me`; `/api/invite-unfurl?kind=share` `available:false`).
- Making it again gives a new link.

**Live leg, on the exact release (D-082, D-547)**
- A seeker's link for an accepted referral unfurls `Referral accepted at <Company> — skipwait.me` with the honest line and no referrer, seeker, role or note.
- This is checked with a plain `curl -A Twitterbot` and with a demo-seeker run in GitHub Actions (create, unfurl, turn off, cleanup), redacted, with its run id.
- This leg closes the acceptance `SHARE-unfurl-company` moved here (D-1250 (2)(a)).

**Captures and device proof**
- Captures at 1280, 390 and 320 of the card in four states: off, on, turned off, and offline. Zero horizontal overflow and zero serious axe issues.
- A BrowserStack `quick` session id for the 390 state, or the stated reason none ran (AGENTS.md device rule).

**PR lines and checks**
- The PR carries `Gauge:`, `Human:` and `Agent:` lines. Agent path: the three routes are signed-in, typed and idempotent (create reuses, revoke repeats safely), so an agent acting for the seeker uses the same calls; none is public, so `client/public/llms.txt` is unchanged.
- Focused tests, `pnpm check`, the design-token audit, `pnpm build` and required CI pass on the exact head.

## Status

- SHARE-card-link: in progress — DeepSeek V4.1 Flash 1214 · 0fe5 — 2026-12-25 — branch agent/queue/share-card-link; token reuse, GET state route, copy builders, ShareWinCard and 1280/390/320 four-state captures (design/goal-ui/captures/share-card-link/PROOF.md, 7ca810004) built and focused tests + check + token audit + build green; unverified: BrowserStack quick session and the live demo-seeker unfurl (pending release).
- SHARE-card-link: takeover — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 4977 — 2026-12-25 — branch agent/queue/share-card-link. PR #5603 red e2e journeys (shard 1/4 catalog-sync-scale and shard 4/4 job-catalog-sync) came from a stale main, not this diff; merged origin/main (f8a349e1d) carrying 028e376c6 (testkit column copy and the 304 sighting fix), new head re-running required CI.
