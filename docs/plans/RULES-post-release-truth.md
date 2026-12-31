# RULES-post-release-truth: a released rules request is closed truthfully, never left with no reader

D-517 (4), owner, 14 Dec 2026: "A request through a post with rules goes to the poster alone and is
not released to colleagues after 24 hours; this amends D-220 (and D-022's first-look release) for
those requests only. Requests on posts without rules keep D-220 exactly. Decline may name the rule
not followed, and the seeker sees it." Its rating note adds: "a poster who never answers now holds
a rules request alone until the existing timers close it."

Registered by CEO review D-71000 (D-085, D-515 stand-in, referrer journey: sign-in, review,
accept), row `RULES-post-release-truth`, Tier 2, `syncedTo: D-71000`.

## Measured by code read, 30 Dec 2026 (origin/main `4be2b81723`)

- **A rules request has one reader: its poster.** Creation sets `posterKeepsRequest = Boolean(postRules)
  && Boolean(opportunity) && !sandbox` (`server/db.ts:3477`), `firstLookReferrerId = opportunity.ownerId`
  (`:3478`), and answers `firstLook: true` (`:3564`). `rulesRequestExcludesViewer` (`:2779-2781`) excludes
  every viewer except that `firstLookReferrerId` for the request's whole pending life, with no time bound;
  `firstLookExcludesViewer` calls it first (`:2783-2787`). The inbox applies it per row (`:3937`); the
  preview admits a rules row only when `firstLookReferrerId = userId` (`:4033-4044`);
  `prepareReferrerReviewEmailNotifications` keeps `askRulesVersion` on its select and never emails a
  colleague for a rules request (`:3688-3708`).
- **The three release paths reopen it to `pending` and write the poster's own pass row.**
  - `stepBackFromReferral` (`server/db.ts:5436-5457`): transition `action: "step_back"`, `toStatus:
    "pending"`, `patch: { referrerId: null, referrerMessage: null }` (`:5449`), then a
    `referralRequestPasses` row `{ referralRequestId, referrerId, reason: "cannot_support", reasonCode:
    "stepped_back" }` for the poster (`:5453`), and a `stepBackSeekerNotice` (`:5454`).
  - `lapseClaimTx` (`:5223-5246`): transition `action: "claim_lapse"`, `toStatus: "pending"`, `patch:
    { referrerId: null, referrerMessage: null }` (`:5237`), pass row `{ reason: "timing", reasonCode:
    "lapsed_claim" }` (`:5243`), `claimLapsedSeekerNotice` (`:5244`). It already selects
    `askRulesVersion` and skips the colleague notice for a rules request (`:5238-5239`) — but still
    writes the poster's pass row and reopens to nobody.
  - `lapseReferredTx` (`:5275-5301`): transition `action: "referred_lapse"`, `toStatus: "pending"`,
    `patch: { referrerId: null, referrerMessage: null }` (`:5292`), pass row `{ reason: "timing",
    reasonCode: "lapsed_referred" }` (`:5296`), `referredLapsedSeekerNotice` (`:5297`). It does not read
    `askRulesVersion` at all.
  - `listReferralTimerCandidates` (`:5537-5591`) includes rules rows in the claim and referred
    candidate lists, and `firstLookReferrerId` is not cleared by any of the three paths.
- **So the reopened request has no reader.** The inbox query filters
  `.where(and(companyScope, isNull(referralRequestPasses.id)))` (`server/db.ts:3913`) and `scopedRows`
  keeps the same rule, so the poster's own pass row hides the request from their inbox. The preview
  requires `isNull(referralRequestPasses.id)` and, for a rules row, `firstLookReferrerId = userId`
  (`:4033-4044`), so the poster's queue/detail read is refused. `getClaimedCompanyReferralDetail`
  returns `undefined` when the viewer's `passId` is set (`:5617`), so the conversation and claimed
  detail are refused. Every colleague stays excluded by `rulesRequestExcludesViewer`, and
  `ASK_NO_EXPIRY_ENABLED = true` (`shared/askNoExpiry.ts:15`) stops the pending ask's own expiry clock.
  A pending rules request then exists that nobody can open, accept or pass; the seeker waits until
  they withdraw. A plain (rules-free) request is different: its release really does reopen it to
  colleagues.
- **Every notice and surface says the opposite.**
  - `shared/alertCopy.ts`: `claimLapsedReferrerNotice` (`:151-156`) "A referral request went back to
    your colleagues"; `referredLapsedReferrerNotice` (`:165-170`) and `stepBackReferrerNotice`
    (`:172-177`) "An accepted referral request went back to your colleagues" / "open to other verified
    employees at ${companyDomain} again"; `claimLapsedSeekerNotice` (`:179-184`),
    `referredLapsedSeekerNotice` (`:193-198`) and `stepBackSeekerNotice` (`:200-205`) all "open (again)
    to other verified employees at ${companyDomain}".
  - `client/src/pages/conversation/ReferrerConversation.tsx:269` renders after a step back "They've
    been told kindly, and the request is open to your colleagues. No fault." and `:388` renders the
    confirm step "They'll be told kindly, and the request opens to your colleagues. No fault." Both
    render for an accepted rules request too.
  - The seeker's rules-post composer and sent screen promise the same release:
    `client/src/pages/Ask.tsx:286-288` renders under `composer.postSelection` (the same engagement
    renders `PostRulesGate` at `:184-190`) "The employee who posted this role sees your referral
    request first, for 24 hours. After that, other verified referrers at the company can pick it up.";
    `client/src/pages/explore/useAskComposer.tsx:211-237` `sentAskDetail`'s `firstLook` branch
    (`:233-234`), called at `:1077` with `firstLook: created.firstLook` (true for a rules post at
    `server/db.ts:3564`), says "If they pass, or don't accept within 24 hours, other verified
    employees can see it. … unless they step back or don't confirm the referral in time — then it
    reopens to other verified employees and you can withdraw it for the refund." For a rules post none
    of that holds: the poster's pass closes the request with the rule line (`declineRulesRequestTx`
    `server/db.ts:3780-3792`), and no colleague ever sees the request (D-517 (4)).
- **Tests today.** `server/postRulesDecision.test.ts:143-206` covers the poster-only preview/inbox
  after the first look lapses, the skipped colleague release and the named-rule decline; it never runs
  `stepBackFromReferral`, `lapseClaimTx` or `lapseReferredTx` on a rules row.
  `shared/alertCopy.test.ts:65-96` pins the plain "open to other verified employees" wording only.
  `client/src/pages/explore/useAskComposer.sentCopy.test.ts:8` covers a plain `firstLook: true` post;
  `client/src/pages/ask.test.tsx` has no rules-post line case;
  `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` covers the pre-accept rules
  review and decline, not the accepted step-back copy.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/`, open pull requests checked):
  no row, packet, decision or open PR names a released rules request, a stranded pending request, or
  the rules-post sent-screen line. `REFER-rules-decline-closed-copy` (D-9997) and
  `REFER-email-review-rules-decline-status` (D-9998) are the explicit rules decline's closed copy;
  `REFER-claimed-review-rules` (D-7100), `REFER-conversation-rules` (D-886), `REFER-email-review-rules`
  (D-893) and `RULES-decide` (row 988) are the pre-decision rules display and the decline.

## The change

### 1. Server: close a released rules request, keep the plain path unchanged

`server/db.ts`, `shared/alertCopy.ts`:

- Read `askRulesVersion` on the locked request row in `stepBackFromReferral` and `lapseReferredTx`
  (add the column to both selects; `lapseClaimTx` already selects it at `:5224`).
- When `hasAskRulesVersion(current.askRulesVersion)` is true in `stepBackFromReferral`,
  `lapseClaimTx` or `lapseReferredTx`, **do not** reopen to `pending` and **do not** insert the
  poster's `referralRequestPasses` row. Close the request instead:
  - transition to `declined` (terminal) with the path's existing action (`step_back`, `claim_lapse`,
    `referred_lapse`) and existing operation key so a replay is idempotent; `allowedFrom` the request's
    current status (`pending` for a claim lapse, `approved` for a step back or referred lapse); patch
    `{ referrerId: null, referrerMessage: null, firstLookReferrerId: null, firstLookUntil: null }` (the
    same patch `declineRulesRequestTx` uses at `:3780-3792`); keep today's document-grant revoke and
    save/link/slot cleanup.
  - Release the seeker's credit once in the same transaction through the ledger refund path the
    expiry sweep uses (D-038: "the credit is released"), never leaving a charge on a request nobody
    could see. A replayed call refunds nothing twice. Do not change the explicit rules decline's
    money outcome (D-147 keeps the charge spent) or any plain rules-free path.
  - Notices: add rules-specific referrer and seeker copy for the three release paths (or an explicit
    rules argument on the shared builders) that says plainly the request is closed because a
    post-with-rules request stays with its poster alone, and that the seeker's credit is back; never
    "open (again) to other verified employees at <company>" and never "went back to your colleagues".
    No colleague notice for a rules request. The plain (rules-free) notices stay byte-for-byte.
  - Confirm the seeker's own terminal rendering: after the close the `/requests` / conversation view
    must read as closed (the `declined` status already renders closed) and the notice must match it;
    a withdraw attempt after the close is the normal closed refusal.
- Return value: each function still returns `{ lapsed: true, reason }` when it acted (the route and
  timer callers depend on the shape); a replay returns the existing `lapsed: false`/replayed answer.

### 2. Client: the rules-post copy and the conversation step-back copy say what really happens

- `client/src/pages/Ask.tsx:286-288`: when `composer.postRules.length > 0`, replace the first-look
  release sentence with the rules truth — the employee who posted this role sees the request and
  decides it alone; if they pass, the request closes with the line they give and does not open to
  other verified referrers. A post without rules keeps today's sentence exactly.
- `client/src/pages/explore/useAskComposer.tsx`: `sentAskDetail` (`:211-237`) gains a rules-post input
  (for example `rulesPost?: boolean`) and a rules-post branch with the same truth; the `firstLook`
  branch stays byte-for-byte for a plain post. The composer holds `postRulesVersion` at send time
  (`:511`) before it clears the post selection (`:1069-1070`); capture the boolean before clearing and
  pass it at `:1077`. No server response change is needed for this leg.
- `client/src/pages/conversation/ReferrerConversation.tsx`: the step-back confirm (`:388`) and the
  `steppedBack` reason (`:269`) must not say the request opens to colleagues for a rules request.
  Carry an allow-listed boolean on the accepted claimed-detail view: select `askRulesVersion` in
  `getClaimedCompanyReferralDetail` (`server/db.ts:5608`), expose `rulesPost: true` only when
  `hasAskRulesVersion` from `buildClaimedAskDetailView` (`server/referrerAskView.ts`; the accepted
  view still never carries the rules text), parse it in `detailSchema` and map it in `loadThread`
  (`client/src/lib/threadApi.ts`), and render the rules copy (the request closes and stays with its
  poster alone — no colleagues). A plain request keeps today's copy exactly.

## Red-first tests (each fails before the change)

- `server/db.referredDeadline.test.ts` or `server/db.referralTimers.test.ts`: a rules request stepped
  back, claim-lapsed and referred-lapsed each ends terminal/closed (not `pending`), writes no poster
  pass row, is absent from the poster's inbox and preview, releases the seeker's charge once (a
  replay adds no second refund), and emits the rules notices; a plain control keeps today's `pending`
  reopen, pass row and notices.
- `shared/alertCopy.test.ts`: the rules notices never contain "open again to other verified
  employees" or "went back to your colleagues", and the plain notices keep their pinned wording.
- `server/postRulesDecision.test.ts` (or its sibling): the poster-only invariants still hold and the
  released rules request is no longer a pending row with no reader.
- `server/referrerAskView.test.ts`: the accepted detail carries `rulesPost: true` only for a rules
  request and still carries no rules text after acceptance.
- `client/src/pages/explore/useAskComposer.sentCopy.test.ts`: the rules-post branch copy and the
  unchanged plain `firstLook` branch.
- `client/src/pages/ask.test.tsx`: the rules-post composer line replaces the colleague-release
  sentence; a plain post keeps it.
- `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`: an accepted rules request's
  step-back confirm and stepped-back state say the request closes (not "opens to your colleagues");
  a plain request keeps today's copy.

## Not in scope

No new route, schema, migration, switch, environment key, dependency, price, prize or ranking-order
change. No change to the pre-accept rules display, the named-rule decline (D-517 (4), D-147), the
plain rules-free release path (D-021, D-038), sign-in, identity, privacy or legal text.

## Acceptance

- The red-first tests above pass; the focused suites (`shared/alertCopy.test.ts`,
  `server/postRulesDecision.test.ts`, `server/db.referredDeadline.test.ts`,
  `server/db.referralTimers.test.ts`, `server/referrerAskView.test.ts`,
  `client/src/pages/explore/useAskComposer.sentCopy.test.ts`, `client/src/pages/ask.test.tsx`,
  `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`) are green.
- On current main, the same release of a rules request leaves `status = "declined"` (terminal), no
  `referralRequestPasses` row for the poster, one refund row, and the rules notice text; a plain
  request still returns to `pending` with the poster's pass row and the existing notices.
- `pnpm check` and the focused Vitest files are green; no pre-existing assertion is weakened.

## Status

- RULES-post-release-truth: done — DeepSeek V4.1 Flash · f4f0 — 2026-12-30 — branch agent/queue/rules-post-release-truth. Evidence — released rules requests (step back, 48 h claim lapse, 5-day referred lapse) now close to declined with no poster pass row, refund the seeker's charge once through `refundRulesReleaseCreditTx` and send rules notices; rules-post composer, sent screen and accepted step-back copy now say the poster decides alone; focused suites 6 files/127 tests (`shared/alertCopy.test.ts`, `server/postRulesDecision.test.ts`, `server/referrerAskView.test.ts`, `client/src/pages/explore/useAskComposer.sentCopy.test.ts`, `client/src/pages/ask.test.tsx`, `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`) plus `server/db.referredDeadline.test.ts` and `server/db.referralTimers.test.ts` (19 tests) and `pnpm check` green; exact-head CI is the gate. No schema, migration, route, switch, env key, dependency, price, money-rule, login, identity, privacy, legal-text or ranking change.
