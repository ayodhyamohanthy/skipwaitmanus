# REFER-invite-claim-next-step: taking a direct referral invite (`/r/:token`) ends on a screen with no next step

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1384.md) · `agent/queue/refer-invite-claim-next-step` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified employee opens a seeker's direct referral invite link (`/r/<token>`), signed in with their work email, and taps **Take this referral request**. The claim succeeds, and the page answers with the heading **"You have a next step."** and one line — "You have this referral request. It is now in your company inbox." (or the held/reserved line) — and nothing else: no link or button to the queue, inbox or request (the page frame's only control is the home logo). Reopening the same link as its claimer shows "You have this referral request. Finish it when you are ready." with no action either. The sibling `/request-share/:token` page shows an "Open your inbox" button on the same outcome, and the SHARE packet's rule is "No dead-end success screen".

## Evidence (28 Dec 2026, main `6dce03456`; local dev server fixture probe at 390x844 and 1280x900)

- **The route and its link.** `/r/:token` renders `AskInviteLink` (`client/src/App.tsx:214`). A seeker creates the one-time invite link per waiting request from `AskInviteSheet.tsx:52` (`createAskInvite` → `POST /api/company-referrals/:id/invite-link`, `server/askInviteRoutes.ts:70`). The release flag is on live: `wrangler.jsonc:122` `"BYOR_LINK_ENABLED": "true"`, `.github/workflows/deploy-pages.yml:162` `VITE_BYOR_LINK: "true"`.
- **Claim.** On the `open` landing state, `AskInviteLink.tsx:262-264` shows **Take this referral request**; `claim()` (`:193-225`) posts `/api/ask-invites/:token/claim` (`server/askInviteRoutes.ts:137`) and records `{ outcome: "delivered" | "held" | "reserved" }` (`claimResponseSchema`, `client/src/components/requests/askInviteApi.ts:30`).
- **Outcome screen has no next step.** `AskInviteLink.tsx:239-241`: heading **"You have a next step."** plus `claimOutcomeCopy` (`:68-72`; delivered: "You have this referral request. It is now in your company inbox."; held: "This referral request is held for you. No credit was available, so it has not been delivered yet."; reserved: "This referral request is reserved for you and will be delivered when you have room."). `PageFrame` (`:83-94`) renders only the brand-lockup link to `/` (`:88`) — no nav, no queue or inbox link, no action.
- **`claimed_by_you` is the same.** The copy is `ASK_INVITE_STATE_COPY.claimed_by_you` = "You have this referral request. Finish it when you are ready." (`shared/askInvites.ts:86`, rendered `AskInviteLink.tsx:257`); the action block renders only when `invite.state === "open"` (`:262`) and `terminal` excludes `claimed_by_you` (`:243`) — copy plus the home logo only.
- **Measured, 28 Dec 2026 (local dev server from main `cfb292e057`, `VITE_BYOR_LINK=true`, mocked API, 390x844 and 1280x900):** signed in, `/r/<43-char token>` open landing, clicked **Take this referral request** with `POST …/claim` answering `{ outcome: "delivered" }`: the main text is `Referral request / You have a next step. / You have this referral request. It is now in your company inbox.` and the only `<a>`/`<button>` in `main` is the `skipwait.me home` logo (`/`) (plus the cookie notice). With landing `state: "claimed_by_you"`, the page text ends "You have this referral request. Finish it when you are ready." and the only link is `/`.
- **The sibling already has the right shape.** `client/src/pages/RequestShare.tsx:177-181` renders on its outcome a primary `GoalButton asChild` link: `/inbox` labelled "Open your inbox" (or `/referrer` / "Verify your work email" for `not_available`). `docs/plans/SHARE-waiting-request.md:405`: "No dead-end success screen or promise of immediate delivery." The referrer's inbox next step for new requests is `/queue` ("Review new requests" → `/queue`, `client/src/pages/goal/inbox/GoalInbox.tsx:66,74,77`), where a delivered request is reviewed and accepted.
- **Not covered** (28 Dec 2026, `6dce03456`; board rows and open pull requests checked): `REFER-invite-share-stepup-dead-end` (D-1333, done) changed only `ShareStepUp`/`ClaimStepUp`; `REFER-door-invite-links` (D-973, done) changed only the signed-out CTAs; `REFER-email-review-post-accept` is `/email-review/:linkToken`; `REFER-inbox-home-stepup` (open) is the step-up on `/inbox` and `/referrer-home`. No row, packet or open pull request names the `/r/:token` claim outcome or `claimed_by_you` next step, and no open pull request touches `AskInviteLink.tsx`.

## What to build (`owns`)

- **`client/src/pages/AskInviteLink.tsx`**
  - In the `claimOutcome` branch (`:239-241`), add one primary `GoalButton asChild` link to the referral queue `/queue` (the page that lists the delivered request for review), labelled as the next step (for example **Review your referral queue**, matching the inbox's own "Review new requests" → `/queue`); keep the heading and `claimOutcomeCopy` unchanged.
  - In the `claimed_by_you` state (`:257`; its action block renders only for `invite.state === "open"` at `:262`), add the same next-step link to `/queue` so "Finish it when you are ready." has somewhere to go; keep the `open` claim block, `SignInAction`, and the step-up paths unchanged.
- **`client/src/pages/AskInviteLink.test.tsx`** — red-first tests: each of the three outcomes (`delivered`, `held`, `reserved`) renders the existing `role="status"` copy and a link with `href="/queue"` in the outcome view; the `claimed_by_you` landing renders the state copy and the same `href="/queue"` link (fails before: no link); the existing outcome, step-up, sign-in and terminal cases stay green.
- **`docs/plans/REFER-invite-claim-next-step.md`**, **its row file** — row state only.

**Not in scope:** no copy change beyond the new link label; no change to the login rule, session gate, `claim()`/`/api/ask-invites` contract, the `AskInviteLanding` or claim response schemas, any server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the link says where it goes (the referral queue) and its destination lists the request; the existing outcome copy is untouched.
- **Any entry path and account:** every `/r/:token` success outcome and the claimer's reopened link lead to `/queue`; signed-out and unverified paths keep the door, sign-in and step-up states unchanged.
- **Accessibility and phone rules:** the new control is a real `GoalButton` link, 44px on phones; no layout change at 390 and 1280.

## Acceptance

- Red-first tests in `client/src/pages/AskInviteLink.test.tsx` fail before the change (no `/queue` link on the outcome and `claimed_by_you` states) and pass after; existing tests in the file stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/AskInviteLink.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: the `/r/<token>` states that can be reached signed out keep today's states; the outcome and `claimed_by_you` links are verified by the component tests where a signed-in token is not available live, and that limit is stated.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `6dce03456`: `client/src/App.tsx:214`; `client/src/pages/AskInviteLink.tsx:68-72,83-94,193-225,239-241,243-245,257,262-264`; `client/src/pages/RequestShare.tsx:177-181`; `client/src/components/requests/AskInviteSheet.tsx:52`; `client/src/components/requests/askInviteApi.ts:30`; `shared/askInvites.ts:86`; `client/src/pages/goal/inbox/GoalInbox.tsx:66,74,77`; `server/askInviteRoutes.ts:70,114,137`; `wrangler.jsonc:122`; `.github/workflows/deploy-pages.yml:162`.
- Tests: `client/src/pages/AskInviteLink.test.tsx` (outcome cases at `:128-140`).
- Packets and rows: `REFER-invite-share-stepup-dead-end` (D-1333, done), `REFER-door-invite-links` (D-973, done), `SHARE-waiting-request.md:405`; D-090, D-507, D-561, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-invite-claim-next-step: registered by CEO review (D-085, D-515 stand-in, referrer journey focus) on `docs/ceo-review-refer-invite-claim-next-step-20261228`; `todo`, no implementation yet.
- REFER-invite-claim-next-step: in progress — DeepSeek V4.1 Flash · 9c95 — 2026-12-28 — branch agent/queue/refer-invite-claim-next-step
- REFER-invite-claim-next-step: verification re-sync (D-986) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f162 — 2026-12-28 — PR #6206 merged as `8f208a41d` (27 Dec 23:50Z) on main; the `/queue` links are in `client/src/pages/AskInviteLink.tsx` (claimOutcome branch and `claimed_by_you` state) and pinned by `client/src/pages/AskInviteLink.test.tsx` (27/27 pass on main `336b6334b`; PR #6206 had 0 failing checks). Not yet live: live `/` `<meta name="git-commit">` and `/api/health` `commitSha` read `ec9e09781` at 01:15Z 28 Dec, which does not contain `8f208a41d`. Remaining leg: after the web deploy carries `8f208a41d` (main CI green then Deploy Web), re-read live `/r/<token>` signed-out at 1280 and 390 to confirm today's signed-out states are unchanged and the served bundle carries "Review your referral queue"; the signed-in outcome and `claimed_by_you` links are verified by the component tests (no signed-in token available live). Row left `todo` on fresh carrier `agent/queue/refer-invite-claim-next-step-20261228` (D-1209); `dependsOn` stays empty (no other row owns the leg).
