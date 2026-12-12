# Fifteen audit gaps, December 9 2026 (D-490)

Another session checked 57 ideas against the code, the queue, the register and the live site. It found 15 that nobody had written down: six basics broken or untrue today (A) and nine missing pieces (B). It told the owner it had queued them as `AUDIT-*` tasks, but none were pushed. This packet registers them.

A Claude Code session re-checked A1, A2, A3, A5, B2-3, B6 and B9 against `main` (`464147b66`); each is confirmed with the evidence below. The rest carry the auditor's evidence. Every row starts by reproducing the gap as a failing test or a capture (D-437), then fixes it. Each lands on green required CI (D-370).

**Second re-check, Dec 9 (Claude Fable 5.2 · c904).** The auditor's full write-up is now in [`AUDIT-number-one.md`](AUDIT-number-one.md), with its verdict, where each of the 57 ideas ended up, five recommendations that are not rows and the owner questions. The eight findings that carried only the auditor's evidence (A4, A6, B1, B4-5, B7, B8, B10, B11) were re-checked against `main` (`77dedcd11`) and the live release (`464147b6`), signed out and as both demo accounts. All eight hold. What the write-up specified and this packet lacked is in the paragraphs below that begin **Also from the full audit**; line numbers in them are at `77dedcd11`. They add evidence, tests and scope, amend one line of B2-3 (marked there) and change no ruling in D-490.

## A. Broken or untrue today

### A1 `AUDIT-domain-family-routing` (Tier 1, P0)
A verified employee on a company's second listed domain is counted ("verified employees have joined") but receives nothing.
- Presence maps every listed domain to the company (`server/companyDirectory.ts:26`, `:42`). Enrollment stores the raw email domain (`server/db.ts:1726`, `:1743`).
- A request resolves only the primary domain (`db.ts:2092`/`2107`). The recipient queries match it exactly: creation `:2363`, waiting delivery `selectDeliveryCandidatesTx` `:3327`, review emails `:2591`/`:2596`, the queue `:2696`/`:2717`, and `server/referrerAvailability.ts:29`.
- Live example: `go-neutrinos` lists `neutrinos.com` and `goneutrinos.com`.

**Fix:** every recipient query uses the company's full set of listed domains, resolved once inside the existing transaction. No migration. Subdomains of a listed domain are never trusted automatically, because they can be alumni or contractor addresses. The admin sees a one-step "attach this domain to <company>" hint instead. Money, blocks, own-employer guard and first look are unchanged.

**Tests:** a secondary-domain referrer gets a new request, a waiting delivery, the review email and a queue entry. An unrelated domain and a bare subdomain get nothing. The PR also reports a read-only count of the referrers who were missed.

**Also from the full audit (3.A1).** More places match on one domain than the list above. The fix covers each, or says why not:
- the cost preview, which answers "covered" or "waiting for coverage" before Send (`previewBandedAskCost`, `server/db.ts:2272`);
- the preview of an unclaimed request and saving one for later (`getUnclaimedCompanyReferralPreview`, `:2818`; `saveCompanyReferralRequest`, `:2844`);
- the release of a first look (`releaseFirstLookForRequest`, `:3130`);
- enrolment itself, which hands a new referrer the company's waiting requests by the raw email domain (`deliverWaitingAsksToReferrer`, `:3517`, called at `:1770` and `:1789`);
- a referrer's personal link (`:1485`, `:1559`) and a posted opening (`publishCompanyOpportunity`, `:1835`), both filed under the raw domain, so a second-domain employee's link and opening land outside the company.

One helper answers "which listed company owns this verified domain", and every one of these calls it. Tests add: enrolling on the second domain takes over the company's waiting requests; the charge at first visibility happens once (D-034); blocks, pause, capacity, the own-employer guard (D-415 (2)) and sandbox isolation (D-393) are unchanged; one property test over the directory seed proves that presence and delivery agree for every listed company. Acceptance adds a demo request to a two-domain company on the D-393 sandbox and captures of the admin hint at 1280 and 390. Live, Dec 9: Neutrinos is the only listed company with two domains (all 39 read).

#### A1 execution note — December 12, 2026; current receipt December 13

**Status — 2026-12-13 (`GPT-6.1 Sol · fadd`):** officially claimed MAKE GREEN by takeover `f7682d00a` on `agent/queue/audit-domain-family-routing`; [PR #2535 coordination receipt](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2535#issuecomment-7659874919). Core, auxiliary-consumer and admin UI source integration is underway, with disposable MySQL setup underway for the planned SQL proof. No new local test pass, repaired runtime or A1 acceptance is claimed.

**Current preflight read receipt (`GPT-6.1 Sol · fadd`):** the primary session reports reading current instructions and decisions through D-514, the full D-345–D-365 entries and the current top P0 foundations. Main `cdb128a7c3a3f513c6cc08c22ba4d52a69e35667` is an ancestor of takeover HEAD `f7682d00a`; A1 was already synced to D-514. D-491–D-514 do not change A1's acceptance. The Human/10/10 targets, function/file scopes and raw-domain identity boundary below remain the implementation contract.

**Current evidence (primary-session readback):** exact [CI 49025758414](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49025758414) failed only e2e; typecheck, all unit shards and build passed. The previously read [CI 49011859443 log](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49011859443) records 566 passed, 2 skipped and 3 domain-family failures: quote, retry and secondary enrollment. Main [CI 48953898574](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48953898574) passed, and a fresh canonical `/api/health/ready` returned 200, `ready`, on the same `cdb128a7c3` SHA. Those results do not verify the A1 repair; open incident [#2509](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509), picker light 7, still holds ordinary landing.

**Historical preflight read receipt (`GPT-6.1 Sol · 2c89`):** current main `cdb128a7c3a3f513c6cc08c22ba4d52a69e35667`; the primary session reports reading current instructions through D-514, including `docs/DECISIONS.md`, `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, `docs/KIT_V4_BUILD_PLAN.md` §§3–6, `docs/BUGFREE_GATE.md`, `docs/DELEGATION.md`, `docs/MAGIC_GAUGE.md`, `docs/AGENT_READY.md`, `docs/PSYCHOLOGY.md` and `docs/PAYMENTS_TEST_RUNBOOK.md`. Newer decisions leave A1's routing acceptance intact; the existing Human and 10/10 targets, contract and planned scopes remain sufficient without expansion. Takeover from `b410401162` at carrier HEAD `5ead2d2747cdaf24fa08357e57d35ad714d10f23` on `agent/queue/audit-domain-family-routing`, retaining published implementation checkpoints and [PR #2535](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2535); new runtime work/tests remain pending, and this receipt supplies no repair or live-verification proof.

**Human / growth loop L4:** a seeker expects a request to reach the company's verified employees; an employee on its second listed domain expects the same inbox as a colleague on the primary domain. Both fear a silent missed request or a surprise charge. Reduce uncertainty (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) through consistent company identity and truthful delivery; they would thank us for reaching only eligible employees under the existing cost and privacy rules.

**10/10 target:** one canonical company identity and its exact listed domains agree across quote, create, review email, inbox, preview, save, first-look release, enrollment handoff, personal links and posted openings. Unrelated domains and implicit subdomains stay excluded from that family; blocks, capacity, pause, suspension, sandbox isolation, own-employer privacy, document access and idempotent first-visibility spend remain unchanged. Every supported language, keyboard/screen-reader user, device, country and entry path stays safe on slow/offline networks and in loading, empty and error states, with no false delivery or cost claim.

**Historical integration receipt:** this checkpoint integrates main `cdb128a7c3a3f513c6cc08c22ba4d52a69e35667` onto published docs checkpoint `2ae9ce7433`, preserving both parent histories and every task row. Main's task order and all non-A1 row content remain unchanged; A1 stays `todo` with its scoped ownership amendments. This integration and scope amendment are required A1 preparation, not new product authorization or runtime proof.

**Identity boundary:** retain raw stored verified work-email and personal-link domains; resolve their company family at the routing comparison rather than rewriting credential or link identity. Normalize comparison only: exact listed sibling membership governs employee identity and eligibility; suffix matching never establishes employee trust. Existing URL subdomain ownership proof remains allowed under the current employer-resolution and link-safety rules and does not make an employee on an unlisted subdomain eligible. Do not relax identity proof or change money/reward eligibility. Keep screen-name generation and its privacy unchanged; if inspection proves a screen-name function needs a change, amend this plan with its exact file/function before editing.

**First runtime unit (planned; no source edits in this checkpoint):**

- `@server/db.ts`: `previewBandedAskCost`, `createCompanyReferralRequest`, `prepareReferrerReviewEmailNotifications`, `oneClickReviewReferralRequest`, `claimCompanyReferralRequest`, `writeReviewGrantTx`, `createReferrerReviewEmailLinks`, `listCompanyReferralInbox`, `listCompanyReferralInboxByState`, `countWaitingPoolRequestsForReferrer`, `getUnclaimedCompanyReferralPreview`, `saveCompanyReferralRequest`, `releaseFirstLookForRequest`, `selectDeliveryCandidatesTx`, `deliverWaitingAskTx`, `listDeliverableWaitingAsksTx`, `listReservedWaitingAsksForReferrerTx`, `handOffWaitingAsksToReferrerTx`, `deliverWaitingAsksToReferrer`, `completeWorkEmailOtpEnrollment`, `saveVerifiedWorkEmail`, `getOrCreateReferrerFastTrackLink`, `resumeReferrerFastTrackLink`, `publishCompanyOpportunity` and `resolveAskFirstLookTx`. Reuse `resolveListedCompanyDomainFamily` once per existing transaction/read boundary; carry its primary routing identity and exact domain set through the existing recipient, review, claim, grant and handoff checks without rewriting stored verified or personal-link domains. The existing two-open-request company cap in `createCompanyReferralRequest` must count the whole listed sibling family under the existing wallet lock, retaining its limit and waiting, replay and sandbox exceptions. Preserve exported signatures, request replay identity, lock order and first-visibility charge ownership.
- `@server/referrerDomainRouting.test.ts` and existing `@e2e/domain-family-routing.e2e.ts`: reproduce secondary-domain routing failures first, then prove the consumer paths, exclusions and one-time first-visibility spend. Retain the directory-seed presence/delivery property check and existing assertions.
- Preserve the published `@server/companyDomainRouting.ts` / `@server/companyDomainRouting.test.ts`, `@server/referrerAvailability.ts` / `@server/referrerAvailability.test.ts`, `@server/companyDirectoryAdmin.ts` / `@server/companyDirectoryAdmin.test.ts`, `@server/companyDirectoryRoutes.ts` / `@server/companyDirectoryRoutes.test.ts` and `@shared/companies.ts` checkpoints, with only the bounded route-test rewrite below. The admin backend checkpoint `5d4e15b7c2` supplies suggestion/report contracts and routes. The row retains its existing broad `client/src/pages/goal/admin-ops/` ownership alongside the exact UI targets below.

**Later A1 consumer and admin UI units (planned only):** the existing source/test filenames below are confirmed in the worktree. Reread every target and reconcile ownership before its source edit.

- `@server/poolNudges.ts` / `@server/poolNudges.test.ts`: `notifyColleaguesOfReleasedRequest` must include eligible exact listed siblings in live colleague release notices, keeping the existing blocks, capacity, pause, suspension and sandbox controls.
- `@server/askInvites.ts` / `@server/askInvites.test.ts`, plus existing `@server/askInviteClaim.test.ts` and `@server/askInviteReservation.test.ts`: `getAskInviteLanding` private preview and `claimAskInvite` company gates use the same exact listed sibling family, preserving reservation, ownership and private-field limits. Extend the claim/reservation fixtures to verify the locked landing projection, claimed reservation state, eligible secondary-domain claim/replay with exactly one charge, and negative bare employee-subdomain, unrelated-domain and blocked-pair cases without private-field exposure or spend.
- `@server/opportunityTargetUrl.ts` / `@server/opportunityTargetUrl.test.ts`: validate the posting against the server-resolved expected company domain family at `validateOpportunityTargetUrl`; unrelated employers and unlisted employee subdomains do not become trusted siblings. Existing URL subdomain ownership proof and public-host/link safety checks stay intact; URL proof grants no employee identity.
- `@server/impactCard.ts` / `@server/impactCard.test.ts`: `loadImpactCard` matches the active personal link and verified employee through their exact listed company family while retaining raw stored domains, current-company verification and aggregate privacy floors.
- `@server/companyDirectoryRoutes.test.ts`: the minimal CodeQL repair replaces the exact-array membership check `patch.addDomains?.includes("taken.wipro.com")` with `.some(domain => domain === "taken.wipro.com")`; retain every assertion and the same conflict behavior.
- Admin UI: existing `@client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, new `@client/src/pages/goal/admin-ops/UnmatchedCompanyDomains.tsx`, `@client/src/pages/goal/admin-ops/unmatchedCompanyDomainsApi.ts` and `@client/src/pages/goal/admin-ops/unmatchedCompanyDomains.test.tsx`; show the explicit attach-domain hint through the existing admin contracts, with safe loading, empty, error and offline states. Add `@e2e/domain-family-routing-ui.e2e.ts`, captures under `@design/goal-ui/captures/audit-domain-family-routing/` and the owning surface entry in `@docs/plans/GOAL_UI_COVERAGE.md`. These UI/test/capture files are planned outputs, not existing proof.

**Verification still owed:** focused consumer/contract regressions, real-MySQL journeys and idempotency proof, full required CI, the read-only missed-referrer count, the two-domain D-393 sandbox request, admin hint captures at 1280/390 and canonical exact-release acceptance. Historical baseline [CI run 48982188139](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48982188139): typecheck, build and all unit shards green; exactly three domain-family MySQL journeys red (quote, retry and secondary enrollment). That baseline proves no repair or live verification. Parent-supplied [Live QA run 48959160530](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48959160530) on `cdb128a7` passes navigation but fails accessibility and network checks; canonical `cdb128a7c3` is `ready`, while A1 live acceptance remains unverified and incident [#2509](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509) stays OPEN with picker light 7 holding unrelated landing. No migration, dependency, environment, price, authentication or legal change is planned; task status remains `todo`.

**Predecessor history (superseded status, not new proof):** ZCode GPT-6.1 Sol · 3b63 — Dec 12 2026 takeover — origin/main `f8d59f2608` integrated without conflicts at HEAD `0ad022c59`; inherited exact-domain helper/predicate checkpoint and Set iteration compatibility repair preserved (Dec 11 baseline: 2 focused files/50 tests and `pnpm check` passed); then-current baseline: `LANG=en_US.UTF-8 pnpm exec vitest run server/companyDomainRouting.test.ts server/referrerAvailability.test.ts --maxWorkers=1` passed, 2 files/50 tests in 53.68 s; no then-current typecheck run; db consumers, admin hint, CI, sandbox/canonical live acceptance and read-only missed-referrer count were unfinished.

### A2 `AUDIT-resume-preview` (Tier 1)
The review screen promises a direct view of PDFs and images, but frames `/api/documents/:id` (`client/src/components/referrer/ClaimedReview.tsx:110`). That route is sent as a download (`server/privateReferralRoutes.ts:653`), and framing is forbidden (`server/securityHeaders.ts:23`, `:35`; `functions/_middleware.ts:175`, `:218`). So the box stays empty.

**Fix, with the security headers unchanged:**
- Images are fetched by the signed-in referrer and shown from an in-memory blob.
- PDFs offer Open (a new tab, never framed) and Download. Rendering the first page needs a new dependency, so that needs owner approval first and is not part of this row.
- The untrue "view directly" sentence is removed.

Access is unchanged (D-019(e)): only the referrer's own recorded acceptance while the grant is active, and a blocked pair gets a 404.

**Also from the full audit (3.A2).** Prove it red first in a browser test at 1280 and 390, because nobody has seen it live: the auditor found no claimed request on the demo referrer, and the re-check did not open a résumé. The test shows an image résumé inline after acceptance and no empty frame on the PDF path. `img-src` already allows `blob:` (`functions/_middleware.ts:177`). `no-store` stays as it is.

### A3 `AUDIT-referrer-code-help` (Tier 1, sign-in)
The referrer code screen (`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:83-84`, also `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:88`) has no resend and no spam or quarantine hint. `/verify` has both (`GoalVerify.tsx:349-352`).

**Fix:** one shared component with the `/verify` resend timer and wording, one line of help, and an honest last step ("Still nothing? Email support"). It reuses the existing send endpoint and rate limit. The sign-in is still the work-email code only (D-030). `loginRule.test.tsx` stays green and untouched.

**Also from the full audit (3.A3).** Show the server's own words when a resend is refused (429). Count code sent, resent and verified from the existing auth events, so admin flow health can show how many people finish the code step; no new client tracking. Tests: resend is disabled during the countdown and enabled after; keyboard and screen-reader names; the pins in `signIn.test.tsx` stay green as well. Human: a busy employee doing a favour, afraid of wasting time; ability over motivation (Fogg). The code step was not walked live in the re-check, because a code is a paid email.

### A4 `AUDIT-capacity-sentence` (Tier 2)
The demo referrer home says "0 requests waiting · 0 / 3 capacity remaining · You have reached your referral capacity. Review open referral requests before taking on more." The private record shows 0 introductions while `/referrer/impact` shows 1. The two counts come from `server/db.ts:1359` and `:1439`, and the home copy from `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:74-75`.

**Fix:** when the month is used up and nothing waits, say only what is true. Give "monthly capacity" one meaning everywhere. Show an error, never 0, when a number fails to load.

**Also from the full audit (3.A4), re-checked live as the demo referrer.** The home still reads "0 Referral requests waiting · 0 / 3 Monthly capacity remaining · You have reached your referral capacity. Review open referral requests before taking on more."
- The same sentence is the page's next step, with a "Review open referrals" button (`GoalReferrerHome.tsx:207-208`). The view is "at capacity" only when nothing waits (`client/src/components/referrer-home/referrerData.ts:337`), so the sentence shows exactly when it is least true.
- Two tests pin the words and change with them: `client/src/pages/referrerHomeCapacityTruth.test.tsx:54` and `client/src/pages/referrerHome.test.tsx:87`.
- The two meanings: the home counts requests claimed or accepted since the start of the UTC month (`server/referrerHome.ts:2-3`, which calls that "an interim product call, pending the founder's confirmation"); routing caps the slots allocated right now (`server/referrerAvailability.ts:33-37`). So "0 / 3 remaining" does not stop deliveries. The row says which meaning it chose and why.
- The introduction counts did not differ on the re-check (both read 1). The home prints 0 whenever its optional read fails (`GoalReferrerHome.tsx:290`, `?? 0`); that is the line to fix.
- When the month is used and nothing waits, offer the real choices: raise capacity, or the date it resets.

### A5 `AUDIT-analytics-consent` (Tier 2)
"Accept all" turns on nothing in practice:
- Clarity starts at boot (`client/src/main.tsx:32`).
- The enforced CSP has no Clarity host in `script-src` or `connect-src` (`functions/_middleware.ts:180-181`), so the script is blocked.
- In a live test, no analytics host was contacted after Accept all.

**Ruling (D-490 (3)): wire it up, don't remove the choice.** The founder needs funnels (analytics is part of every feature) and the Privacy Policy already describes Clarity (`TrustPrivacy.tsx:54`, `:64`).

**Fix:** add Clarity's hosts, taken from Microsoft's current docs. If `VITE_CLARITY_PROJECT_ID` is empty in the build, the banner shows one line about essential cookies instead of a choice. Report the empty variable for the owner, and never put the value in the repo.

**Proof on the live site:** after Accept all, Clarity requests answer 2xx with no CSP report. After Essential only, there is no analytics storage. On phones the banner must not sit between the search box and its results; reuse the existing placement rules.

**Also from the full audit (3.A5), re-checked live.** After Accept all at 1280 and 390, `window.clarity` is undefined and no request leaves for any host. The policy test changes in the same pull request. Related, and unchanged by this row: D-204 (3) keeps product funnel analytics server-side, and `docs/KIT_V4_BUILD_PLAN.md` §6 still lists Cloudflare Web Analytics as an owner action.

### A6 `AUDIT-alert-words` (Tier 2)
Server-written alerts still say "ask" and "credit", for example "Your ask was withdrawn" and "your credit comes back, only if…". Sources: `server/db.ts:2904`, `:3025-3028`, `:3070`, `:3087` and `server/coverageDelivery.ts:60-74`.

**Fix:** rewrite every server-written alert in referral words (D-173, D-180, D-153). Add a test that fails if "ask" or "credit" returns in alert text. One notice quotes an owner decision word for word. Leave that line unchanged and bring the proposed rewording to the owner in the PR's owner batch.

**Also from the full audit (3.A6), re-checked in source and live.** The source list above is partial. 32 lines in four files write "ask" or "credit" into an alert or an email:
- `server/db.ts:537`, `:1755`, `:2669`, `:2877`, `:2904`, `:3025-3028`, `:3070`, `:3087`, `:3808`, `:3814`, `:3831`, `:3837`, `:3860`, `:3865`, `:3885`, `:3890`, `:4650`, `:4803-4804`, `:4956`, `:5015`, `:5207`;
- `server/coverageDelivery.ts:60`, `:70`, `:74`;
- `server/referralTimers.ts:52`, `:59` (the referrer's reminder);
- the pass email, `server/privateReferralRoutes.ts:1504` and `:1526`.

Nine test files contain the old sentences and change with them: `server/db.askExpiry.test.ts`, `server/db.coverageDelivery.test.ts`, `server/db.legacyExpiryNotice.test.ts`, `server/db.personalLinkAsk.test.ts`, `server/db.referralPassReopen.test.ts`, `server/db.referralTimerLapses.test.ts`, `server/db.referralTimers.test.ts`, `server/referrerOneClickReview.test.ts` and `shared/moneyCopy.item7.test.ts`. Build the titles and bodies in one module beside `shared/moneyCopy.ts`, and let the guard test read every server-written notification and email body, not a list of files. Stored rows are not rewritten. `FIRSTVISIT-money-truth` owns the untrue refund sentence; coordinate with it. Live, Dec 9: the demo seeker's `/alerts` shows the noun "ask" 54 times and "credit" 34 times.

## B. Missing pieces

### B1 `AUDIT-invite-at-send` (Tier 2)
When a request waits, the invite link is offered only on My referrals (`client/src/pages/MyRequests.tsx:110`). D-429 (3) asks for it at every request to a company with no referrer.

**Fix:** the sent screen of a waiting request shows "Know someone at this company? Send them your private link." The rules and the work-email verification are unchanged.

**Also from the full audit (3.B1), re-checked in source.** `AskInviteSheet` is rendered only at `client/src/pages/MyRequests.tsx:111`. There are two sent states: the drawer's (`client/src/pages/explore/AskDrawer.tsx`) and the `/ask` page's own (`client/src/pages/Ask.tsx`, outside `explore/`). The offer makes the same one-time 7-day link under the same cap of 5 a week (`shared/askInvites.ts:23`, `:29`); nothing is rewarded unless a decision says so (D-457). Native share on phones. It is not shown when the request reached employees. Tests: waiting shows the offer; delivered does not; the cap message is plain; the copy uses referral words.

### B2-3 `AUDIT-upload-active-content` (Tier 1), then `AUDIT-upload-active-content-release`
Uploads are checked for type, extension, magic bytes and size only (`server/documentValidation.ts:3-23`). A macro DOCM renamed `.docx`, a `.doc` with macros, or a PDF with JavaScript passes. Photos keep their location data.

**Fix, behind `UPLOAD_ACTIVE_CONTENT_CHECK`, which starts off, with no new dependency:**
- Refuse a ZIP whose entries include `vbaProject.bin` or `activeX`, or whose `[Content_Types].xml` declares a macro-enabled type.
- Refuse an OLE `.doc` holding a `Macros` or `VBA` storage.
- Refuse a PDF whose object dictionaries hold `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/RichMedia` or `/XFA`, or an `/OpenAction` or `/AA` that leads to one of them or to a remote or embedded go-to. Read the raw objects and those inside `FlateDecode` object streams, inflated with the built-in `zlib`, within the 10 MB limit and a time cap. (Amended Dec 9: the first version refused every `/OpenAction` and searched page text; see below.)
- Strip metadata from JPEG (APP1/EXIF, XMP) and PNG (`eXIf`, `tEXt`, `iTXt`, `zTXt`) by dropping those segments.
- Show one plain fix: "This file has macros or scripts. Save it as a plain PDF and upload again."

This is structure checking, not antivirus.

**Release:** turn the switch on after fixture tests and a live upload journey. Also report, without names, how many stored files would now fail.

**Also from the full audit (3.B2), with a false-refusal check.** The auditor allowed "an `/OpenAction` that only sets the view" and required that clean exports pass. Both were lost in the relay, and both matter, because a wrong refusal tells an honest seeker "This file has macros or scripts":
- **`/OpenAction` is ordinary.** Three public PDFs made with LaTeX were read on Dec 9 (an arXiv paper from pdfTeX, two CTAN manuals from LuaTeX). All three carry `/OpenAction`, one as `<< /S /GoTo /D [… /Fit] >>`, which only sets the opening view. `pdfinfo` reports no JavaScript in any of them.
- **Page text is not a script.** A résumé that lists "HTML/CSS/JavaScript" or "Node/JS" can carry exactly those bytes in its page stream. A one-page, text-only PDF with that line was built for the re-check: `pdfinfo` reports no JavaScript, `pdftotext` reads the line, and a search of its bytes, plain or inflated, finds `/JavaScript` and `/JS`. Names count only inside object dictionaries, never in page content.
- Also refuse: a `.docx` with an external template, an OLE relationship or an embedded executable, and a password-protected PDF that cannot be read ("Remove the password and upload again").
- `fflate` and `sharp` are already installed, so re-encoding PNG and JPEG with `sharp` under a pixel cap (it also drops trailing bytes) needs no new dependency. Dropping the segments by hand is the alternative.
- Tests, in the build row and not only at release: one fixture per refusal; clean exports from Word, Google Docs, LaTeX and common résumé builders all pass, including the two cases above; location metadata is gone afterwards; every upload path goes through the check (`validatePrivateDocument` is called at `server/privateReferralRoutes.ts:346` and `:626`). New uploads only.
- Release adds a false-refusal run over made-for-test résumés in every accepted format (no personal data) and a 24-hour Sentry watch. Rollback is the switch. Real antivirus is a spending question for the owner (`docs/KIT_V4_BUILD_PLAN.md` §6).

### B4-5 `AUDIT-chat-money-guard` (Tier 1), then `AUDIT-chat-money-guard-release`
Messages after acceptance are free text (`server/dmRoutes.ts:83` and the conversation message route). Nothing reacts when someone asks for money, although every page promises referrers never do (D-055, D-323).

**Fix, behind a switch that starts off:**
- A rule-based check (no AI, nothing leaves the server) flags a message that asks the other person for payment: amounts with currency, UPI/PayPal/bank handles together with "pay", "fee", "charge", in English first.
- The recipient sees "SkipWait referrers never ask for money" with a one-tap report into the existing report path.
- No blocking and no automatic penalty. The message text is not stored again.

**Release:** check whether the Privacy Policy covers automated message checks. If it does not, the line goes to the owner (D-434) before the switch turns on.

**Also from the full audit (3.B4), re-checked in source.** Nothing in `server/` or `shared/` looks at a message for a payment request, and two routes send one: direct messages (`server/dmRoutes.ts:83`) and the request conversation (`server/privateReferralRoutes.ts:1582`). The check covers both.
- It looks for a request aimed at the other person: "pay me", "my fee", "send" or "transfer" with an amount, UPI ids, payment links, bank details.
- The sender sees a reminder before sending. The recipient's one-tap report goes through `/api/safety-reports` (`server/safetyRoutes.ts:32`) and carries the message by reference.
- No administrator reads a clean message; only counts reach admin flow health.
- English first, then Hindi and Hinglish, Spanish and Portuguese.
- Tests: a labelled set in which salary talk ("what does the role pay", "CTC 18 LPA") and an employer's own referral bonus (allowed, D-099) never fire, and payment requests do; no message text in logs or Sentry.
- Release adds a sandbox conversation between the demo accounts with matching and clean messages at 1280 and 390, the report reaching the admin queue, and a 24-hour Sentry watch.

### B6 `AUDIT-talent-own-employer` (Tier 1, privacy)
Employer talent search shows every opted-in seeker to every approved employer (`server/db.ts:6332` `listAnonymizedSeekerProfiles`), with no own-employer filter. A headline, location and skills can identify a quietly-looking colleague.

**Fix:**
- An employer never sees, unlocks or contacts a seeker whose verified work email or stated current employer matches the employer's company. Reuse `shared/ownEmployer.ts` matching across all listed domains.
- Seekers can add a "hide me from" list of companies. If that needs a column or table, it takes a contracts-and-migration-first step inside this row, additive only.
- Tests for list, unlock and contact.

**Also from the full audit (3.B6).** Match on any login of the same canonical person (D-415 (2)), not on one account. Hiding a company revokes that employer's open unlock, as `revokeEmployer` does today (`server/routers.ts:30`). Where an employer's own domain cannot be established, the hide list still applies, and the consent screen says so plainly. The tests are cross-user: an employer at X never lists, unlocks or contacts a seeker verified at X or hiding X. `QA-final-employer` walks it on the sandbox.

### B7 `AUDIT-page-identity` (Tier 2)
Signed-in pages (`/requests`, `/alerts`, `/inbox`, `/settings`, `/queue`, `/billing`) show the landing page's browser title and two `h1` headings (`client/src/components/goal/GoalShell.tsx:280`, `client/src/lib/seo.ts:36`).

**Fix:** each page sets its own title and has exactly one `h1`. Add a test across the goal routes.

**Also from the full audit (3.B7), re-checked live as both demo accounts at 1280.** `/requests`, `/alerts`, `/inbox`, `/settings`, `/referrer-home`, `/queue` and `/referrer/impact` all read "Get referred by a verified employee — skipwait.me" in the browser tab, and so does the public `/sign-in?intent=referrer`. `applySeo` is called from 16 files, none of them these pages. Each page shows two main headings at desktop width (for example "My referrals" and "Get your referral requests answered."); `/plans` and `/explore` do too. On phones the shell's heading is not displayed (`max-gdesk:hidden`), so one is announced there. Build: the shell sets the title from the page name it already holds wherever a page does not call `applySeo`, and its page name stops being a heading. `client/src/test/goalPageContract.ts` asserts one `<h1>` and a distinct title for every goal route (WCAG 2.4.2).

### B8 `AUDIT-first-minute-polish` (Tier 2)
Four fixes in one row:
1. Pressing Enter in company search only answers "Pick a company from the suggestions" (`client/src/pages/Explore.tsx:454-459`). Enter should take the top match or run the search.
2. Signed-out visitors see a bell and no Sign in button (`client/src/components/goal/GoalAppShell.tsx:61-63`).
3. "We can't list careers-site jobs right now" reads like an outage (`client/src/pages/explore/CompanyJobs.tsx:110`). Say what is true and offer the next step.
4. The "Featured on" badges load from other sites, and one was broken (`client/src/pages/goal/how-it-works/LandingProofSections.tsx:172`, `:175`). Self-host them under `client/public/` with their source and date (D-088).

**Also from the full audit (3.B8), re-checked in source and live.**
1. The sentence is at `Explore.tsx:168` now. The commit does nothing, and gives that sentence as its reason, when the search answers with several companies and none is picked (`:158-168`).
2. Live, signed out, `/explore` shows the bell and no Sign in control at 1280 and 390. The bell is drawn in `client/src/components/goal/GoalShell.tsx:287` whatever the session, so the fix reaches that file.
3. D-431 (4) already gives the words: "No listed jobs we can read yet", with the careers link. Two tests expect today's sentence (`client/src/pages/explore/companyJobs.test.tsx:242`, `:355`).
4. The badges are also in the prerendered footer (`scripts/prerender-public-pages.tsx:118`), and `client/src/pages/goal/how-it-works/landingFooterBadges.test.tsx` asserts their third-party addresses. If a badge's terms do not allow a copy, keep the text link alone.

### B9 `AUDIT-appeal-path` (Tier 2)
The Guidelines promise "can be appealed within 14 days" (`client/src/pages/Guidelines.tsx:58`). No form, link or admin view exists.

**Fix:**
- A single-use "Appeal this decision" link in the enforcement notice.
- A short form, an item in the existing admin queue, one answer by email, and the 14-day window enforced.
- Contracts and storage first. A migration is additive.

**Also from the full audit (3.B9), re-checked live.** The sentence is on `/guidelines`, and the page has no appeal link or form. The link must work for a restricted or suspended person. One appeal per decision; it arrives beside the original report in the existing admin approvals queue; it is audit-logged. Tests: expiry at 14 days, one appeal per decision, a suspended person can still submit, another person's link is refused. New routes are mounted in `server/_core/index.ts`. Guidelines text is not Terms, Privacy, Refund or Cancellation, so the row may edit it (D-044: nothing is offered that the code does not grant).

### B10 `AUDIT-status-page` (Tier 2)
A watchdog already checks every five minutes (`watchdog/src/core.ts:19-30`), but there is no public page.

**Fix:** a public `/status` page, readable without JavaScript (D-443), showing search, sign-in, requests, email codes and payments, fed by the existing checks. Show "unknown" when a check has no recent answer. No new paid service.

**Also from the full audit (3.B10), re-checked live.** `/status` answers 404. The watchdog runs eight read-only probes. The page shows each service as up, degraded or down, with the time of the last check and 30 days of incidents; the footer and `llms.txt` link to it; it shows no internal hostname or error text. A page that reads without JavaScript is a registered public route (`shared/publicRoutes.ts`, `shared/sitemap.ts`) that the build prerenders (`scripts/prerender-public-pages.tsx`). Test: stale data reads "unknown", never "up".

### B11 `AUDIT-message-builder` (Tier 2, lowest of these)
Free, no-login page: company, role and three facts go in, and a ready message for LinkedIn, email and WhatsApp comes out. Nothing is stored. It ends with "or send it privately to verified employees". It complements `/referral-request-message-template` and `/linkedin-referral-message-examples`.

**First step:** read how those guides perform in search (Search Console or the existing analytics). Build only if they draw visitors; otherwise record the numbers and close the row as not needed.

**Also from the full audit (3.B11), re-checked in source.** The guides live in `client/src/content/guides.ts`, and the sitemap is generated from `shared/sitemap.ts`. `client/src/pages/guides/` and `client/public/sitemap.xml` do not exist, so the row's `owns` was corrected. The `PITCH-*` rows build the in-composer helper for signed-in seekers; this is the no-login page. Templates are deterministic (no AI), and nothing typed is stored or sent to the server. The last step opens the composer with the three facts filled in. Prerendered shell, matching JSON-LD. Tests: no network request carries the typed text; the prefill arrives in the composer.

## Status

- Dec 9 2026 (D-490): registered by Claude Code, ordered by harm, right after `PROCESS-git-stdout-bounds`.
- Dec 9 2026: second re-check and the auditor's full write-up landed — Claude Fable 5.2 · c904 — `AUDIT-number-one.md`, the "Also from the full audit" paragraphs and wider `owns` on eleven rows; A2, A3's code step and B6 are still unseen live; no row is built yet.
- AUDIT-domain-family-routing: GPT-6.1 Sol · 2c89 — Dec 12 2026 takeover at `5ead2d2747cdaf24fa08357e57d35ad714d10f23` from `b410401162`, retaining [PR #2535](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2535); exact-main [CI 48953898574](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48953898574) succeeded on `cdb128a7c3a3f513c6cc08c22ba4d52a69e35667`; prior carrier [CI 48982188139](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48982188139) had three domain-family MySQL regressions (quote, retry, secondary enrollment); new runtime work/tests, captures and sandbox/canonical A1 acceptance remain pending, with no repair or live proof claimed.
