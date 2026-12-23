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

#### A1 implementation and verification — Dec 13, 2026

A seeker expects eligible employees to receive the request. A referrer expects access for their actual employer. The inbox, quote and delivery should agree, with one charge at first visibility and no private information going to an unlisted domain (L1/L4, uncertainty reduction, Hirsh, Mar & Peterson 2012).

- `server/companyDomainRouting.ts` expands only an exact domain owned by a listed company. If the original domain is no longer present on the second read, the lookup keeps the original domain alone. Missing tables and failed reads propagate. The same transaction supplies the set for waiting delivery and its locked recheck.
- `server/db.ts` uses that set for quote, request creation, the per-company cap, review, first look, inbox, preview, save and enrollment handoff. The fingerprint, credential and link keep their original identity. Review mail is checked against the employee's verified work domain. The existing availability, sandbox, block, reservation and spend rules still apply.
- Invites, pool notices, personal links and impact cards use the same company comparison. New openings use the primary domain. A job URL may prove a company through its careers host without granting employee access to that host.
- Flow Health reads the existing flagged admin report. A parent suffix only suggests a company to investigate. An admin must verify the exact domain and explicitly attach it via the existing PATCH. With the flag off the panel stays hidden. The secondary-domain count measures exposure only. Historical missed deliveries need separate read-only evidence.

[Integrated baseline](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49101608505/job/151040772334) failed three MySQL journeys. Seven of twelve new consumer regressions and three invitation tests failed before the corresponding changes. Focused reruns passed 63 resolver, availability and consumer tests, 40 invitation tests, 72 tests for nudges, impact and posting URLs, and 45 directory HTTP tests. The PR tracks CI and captures. The read-only missed-referrer count, a two-domain D-393 sandbox journey and canonical release proof remain open.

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

#### A4 execution contract (2026-12-13)

This records the implementation interpretation explicitly permitted by A4's choice of capacity meaning, applying D-062; it adds no product ruling. The audit above remains historical evidence; its month-used/reset guidance is superseded by this execution contract.

- Capacity means current allocated, unreleased slots under D-062: acceptance, pass, expiry or withdrawal frees room. The server read model and home's remaining capacity/state align with established directory availability and delivery. Retain `usedThisMonth` as historical activity only; never subtract it for availability.
- Add `capacity.allocated` to the response compatibly. New clients treat an absent or malformed value as unavailable, with no inbox-count or completed-count fallback.
- At capacity with an empty queue, offer the real capacity settings; promise no calendar reset. Failed impact or thank-you counts stay unknown with retry, never zero.
- No routing, charging, login, schema or migration change.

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

**Upload contract.** After authentication, `preparePrivateDocument` in `server/documentValidation.ts` takes the validated bytes from raw, data URL and opaque uploads or reassembled chunks before permanent storage. With the source switch `UPLOAD_ACTIVE_CONTENT_CHECK=false`, existing behavior continues. When enabled, it checks PDF and Word structure and re-encodes PNG and JPEG with `sharp` to remove metadata. Retries keep the same public metadata. No schema change or external service is needed.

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

**Privacy check (16 Dec 2026, main `35be9b480`, the build's merge).** The Privacy Policy does not cover automated message checks. `client/src/pages/TrustPrivacy.tsx` describes messaging only in §03 ("Job Seekers and Referrers can message only after the Referrer accepts that specific request…"), and "What we collect" (§05) lists account details, referral content, transactions, language, location, service providers and Clarity; neither paragraph mentions an automated check, the rule-based detector, the sender reminder or the flagged count. `client/src/pages/trustPrivacy.test.tsx` pins the live sentences. Automated message checking is a processing of message content the policy does not disclose, and Privacy text is the owner's (D-434 (3)). The row is parked at `owner` until his one-line yes; `CHAT_MONEY_GUARD_ENABLED` stays `false`.

**Approved sentence (D-530, owner, Dec 16 2026), published by `PRIVACY-chat-check-line`.** It corrects the draft below where the draft did not match the code (browser-side reminder, the activity-log record, an ask needed beyond an amount):

> To help keep money out of SkipWait, chat messages (in an accepted referral conversation and direct messages) are checked automatically for a request for payment, for example asking for an amount of money, sharing a UPI or PayPal payment handle or link, or asking for bank details. The check is rule-based, uses no AI, sends nothing to another company, and never blocks a message or applies a penalty. When a message you receive matches, you see “SkipWait referrers never ask for money” with a one-tap Report option; when a message you are writing matches, your browser shows a reminder before you send it. When a sent message matches, we record in our internal activity log that it happened, with the sender's account, the conversation and the message length but not the message text; admin flow health shows only a count.

Status: `PRIVACY-chat-check-line` — Claude Code (cloud session) — 2026-12-16 — published in `/privacy` §03 after the existing paragraph, pinned word for word in `trustPrivacy.test.tsx` (red first, then green). The switch stays off until `AUDIT-chat-money-guard-release`.

**Superseded draft (PR #2683, not published):**

> To help keep money out of SkipWait, chat messages (in an accepted referral conversation and direct messages) are checked automatically on our server for a request for payment, for example an amount with a currency, a UPI or PayPal handle, or bank details. The check is rule-based, uses no AI and sends nothing to another company, and it never blocks a message or applies a penalty. When it matches, the recipient sees “SkipWait referrers never ask for money” with a one-tap Report option, and the sender sees a reminder before sending. Only a count of flagged messages reaches admin flow health; the message text is not stored again.

**Exact placement:** a new `<p>` in `client/src/pages/TrustPrivacy.tsx`, inside `<PolicySection number="03" title="Conversation opens after acceptance">`, immediately after the existing paragraph. Keep section IDs, navigation, existing paragraphs and the `updated` date unchanged until the approved policy is published. Pin the approved sentence word for word in `client/src/pages/trustPrivacy.test.tsx`.

**Source facts behind the sentence:** `shared/chatMoneyGuard.ts` (`CHAT_MONEY_GUARD_ENABLED`, `true` since the release row, a self-contained regex detector; its test forbids imports, network, logging or telemetry), `server/chatMoneyGuard.ts` (flags only the other person's messages on read; counts on send), `server/dmRoutes.ts:121` and `server/privateReferralRoutes.ts:1786` (one `chat.money_request_detected` activity with `bodyLength` only when the switch is on; no message text in activity or Sentry), `client/src/pages/conversation/ChatMoneyGuard.tsx` (recipient notice with one-tap report through `POST /api/safety-reports`; sender draft reminder), `server/db.ts` flow health `moneyRequestsDetected` (a count only). No blocking and no automatic penalty. When the owner answers yes, one change flips the switch, adds the approved sentence and its pin, and runs the release proof below.

**Still unverified (release row):** the switch is `true` from `AUDIT-chat-money-guard-release` (D-538, Dec 17 2026); the sandbox conversation between the demo accounts with matching and clean messages at 1280 and 390, the one-tap report reaching the admin queue, and the 24-hour Sentry watch follow the flip. Rollback is the constant back to `false`.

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

**Evidence gate, 16 Dec 2026 (`new-provider-7/deepseek-v4.1-flash-1214-free · 7484`).** Both guides are live and answer 200 (`/referral-request-message-template`, `/linkedin-referral-message-examples`; they went live in the Dec 7 2026 five-guide change, `0688586c9`). No session can read how they perform in search: there is no Search Console credential, reader script or library in the repository or in repository secrets (the Dec 14 29-URL read came from the owner's dashboard); the live guide HTML still carries the unsubstituted `%VITE_ANALYTICS_ENDPOINT%` placeholder, so Umami never loads; `VITE_CLARITY_PROJECT_ID` is absent from repository secrets (AUDIT-analytics-consent), so Clarity is not configured live; and no server-side page-view counter exists (the operational activity log records no public page views). The numbers exist only in the owner's Search Console dashboard, which is a provider dashboard and therefore his (D-434 (3)). The row is parked at `owner`: the owner pastes the 28-day Search Console performance for both URLs (impressions, clicks, CTR) once. If they show visitors, the row returns to `todo` and the builder is built as specified; if they show none, the row closes as not needed. Nothing was built here; no code, route, switch, price or copy changed.

**Also from the full audit (3.B11), re-checked in source.** The guides live in `client/src/content/guides.ts`, and the sitemap is generated from `shared/sitemap.ts`. `client/src/pages/guides/` and `client/public/sitemap.xml` do not exist, so the row's `owns` was corrected. The `PITCH-*` rows build the in-composer helper for signed-in seekers; this is the no-login page. Templates are deterministic (no AI), and nothing typed is stored or sent to the server. The last step opens the composer with the three facts filled in. Prerendered shell, matching JSON-LD. Tests: no network request carries the typed text; the prefill arrives in the composer.

## Status

- AUDIT-message-builder: owner — new-provider-7/deepseek-v4.1-flash-1214-free · 7484 — 2026-12-16 — evidence gate only (B11): both guides are live since Dec 7 2026, but no session can read search performance — no Search Console credential or reader, live HTML carries the unsubstituted Umami placeholder, no Clarity project ID in repository secrets, no server page-view counter. Parked at `owner` for the owner's Search Console dashboard numbers (D-434 (3)): visitors -> `todo` and build the builder as specified; none -> close as not needed. No code changed.
- AUDIT-page-identity: done — a5dfb85be — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `a76b17c3a` — [PR #2715](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2715) (head `d7f9de422`, merged 2026-12-16T16:16:50Z) is merged as `a5dfb85be`, both ancestors of main and of the live API/web `1cc21ed7e`; exact-head required CI passed on `d7f9de422` (typecheck, three unit shards, unit+component+route aggregate, e2e journeys, production build, release captures plan, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `a76b17c3a`, `client/src/pages/goal/pageIdentity.test.tsx` and `client/src/test/goalPageContract.test.tsx` pass 9/9 (every goal route page wired to a unique title; the contract fails two h1s or a non-goal-line h1). Code read on main: `client/src/lib/seo.ts:101,114` `applyPageTitle`/`applyShellTitle`; `client/src/pages/goal/pageTitle.ts:80` `useGoalPageTitle`; `client/src/components/goal/GoalShell.tsx:217` applies the shell title and `:324` renders the page name as a span, not an h1. Live at 1280 and 390: `/requests` "My referrals · skipwait.me" (1 h1), `/alerts` "Alerts · skipwait.me" (1 h1), `/inbox` "Inbox · skipwait.me" (1 h1), `/settings` "Settings · skipwait.me" (1 h1), `/queue` "Referral queue · skipwait.me" (1 h1), `/billing` "Billing · skipwait.me" (1 h1), `/referrer-home` "Referrer home · skipwait.me" (1 h1), `/referrer/impact` "Your impact · skipwait.me" (1 h1), `/sign-in?intent=referrer` "Sign in · skipwait.me" (1 h1), `/explore` "Find a referral · skipwait.me" (1 h1) and `/jobs` "Browse roles worth a referral · skipwait.me" (1 h1). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- AUDIT-status-page: in progress — Claude Code · 7b00 — 2026-12-16 — branch agent/queue/audit-status-page — took over the quiet branch; added plain HTML /status (Pages Function fed by watchdog probes, unknown on no recent answer, 30-day incident issues), prerendered Status shell, public route/sitemap/llms wiring; focused route/prerender tests and pnpm check pass; CI, captures and live proof pending.
- AUDIT-chat-money-guard-release: switched on — Claude Code agent — 2026-12-17 — D-538 (owner: turn on what is built); `CHAT_MONEY_GUARD_ENABLED` false → true in `shared/chatMoneyGuard.ts`; the code was re-checked against the published D-530 §03 sentence first (recipient flag computed on the server on read, sender reminder in the browser on the draft, one `chat.money_request_detected` activity with the sender's account, message/conversation id and `bodyLength` but never the text, never blocks); `server/chatMoneyGuard.test.ts` now pins "ships on", the route and component tests keep the off-path through their mock seam; salary and employer referral-bonus labelled cases still never fire. Focused 4 files / 119 tests pass, the 84 files touching the switch's routes and pages 1166/1166 (one timeout under load passed alone 9/9), `pnpm check` 0. Live captures and the 24 h Sentry watch follow the deploy.
- AUDIT-chat-money-guard-release: owner — ZCode DeepSeek V4.1 Flash · 49db — 2026-12-16 — parked at `owner` (D-434 (3), D-520 (2)): the Privacy Policy does not cover automated message checks, so the drafted sentence in B4-5 waits for the owner's one-line yes. `CHAT_MONEY_GUARD_ENABLED` stays `false` and no branch code changed. Returns to `todo` in the change that records the owner's answer; the flip, the sentence pin, the sandbox 1280/390 journey, the admin-queue report and the 24 h Sentry watch remain its acceptance.
- AUDIT-chat-money-guard: review — ZCode DeepSeek V4.1 Flash · 351a — 2026-12-16 — resumed on `agent/queue/audit-chat-money-guard` ([#2659](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2659)): merged `origin/main` keeping both sides of the four conflicts (db empty return keeps `moneyRequestsDetected` + `signInCodes`), registered `pages/conversation/ChatMoneyGuard.tsx` on the `goalPagesBoundary` audited list so shard 2 passes, and turned auto-merge on. Build is unchanged from 21d2's wiring (`CHAT_MONEY_GUARD_ENABLED` stays false). `pnpm check` 0; focused 9 files / 206 tests and the boundary suite 71/71 pass locally; exact-head CI is running. 1280/390 captures, sandbox journey and the release row (`AUDIT-chat-money-guard-release`, Privacy line check) remain unverified.
- AUDIT-chat-money-guard: todo — DeepSeek V4.1 Flash 1214 · e3ce + GPT-6.3 Astra · a1d2 — 2026-12-23 — verification re-sync (D-986): [PR #2659](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2659) passed required CI at `eab866b63`; merge `35be9b480` is in main, the observed web `586a30bb0` and the sampled API `ae88c1517`. Verified `/privacy` §03 live (D-530); `CHAT_MONEY_GUARD_ENABLED = true` (D-538) and the live bundle includes “SkipWait referrers never ask for money” and “Report”. Local detector, route, component, safety and Privacy tests: 123/123 passed at `9fd6677b1`. [Live QA](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51228170832): signed-in smoke passed; safety job skipped. Still unverified: D-393 matching and clean chat at 1280/390 and a one-tap report reaching the admin queue. Sentry is post-release monitoring, not a time gate (D-497).
- AUDIT-upload-active-content-release: in progress — ZCode · ec1d — 2026-12-16 — branch agent/queue/audit-upload-active-content-release — `UPLOAD_ACTIVE_CONTENT_CHECK=true`; upload-route tests and e2e journey fixtures use a valid PDF fixture; 124 focused and the full server suite (8,719) green, check/build/token audit/migration lint/deploy triggers pass; read-only stored-file counter at `scripts/count-active-content-failures.ts`; live upload journey and production count remain unverified.
- AUDIT-capacity-sentence: done — ZCode · ec1d — 2026-12-16 — merged as `008831695bc4` ([#2628](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2628)); client consumes the allocated-slot read model (D-062), says "Your referral capacity is full." with a `/referrer-setup` link when full and idle, drops the misleading "monthly" wording, and shows "—" plus retryable errors for failed capacity/impact/thank-you reads; 209 focused tests, typecheck, build, token audit, migration lint and deploy triggers green; browser captures and live acceptance remain unverified.
- AUDIT-appeal-path: DeepSeek V4.1 Flash · c34e — Dec 16 2026 — B9 built on [#2645](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2645): `shared/appeals.ts` contracts (14-day window from immutable `issuedAt`, exact boundary closed, one appeal per decision, bounded statement/answer), additive `0157_moderation_appeals.sql` (`moderationDecisions`, `moderationAppeals`, `moderationAppealAnswers`) with schema and reconcile metadata, `server/appeals.ts` (single-use notice token kept only as sha256; public token routes that serve a restricted or suspended person; signed-in non-owner refused; admin answer in the existing approval queue path with one emailed outcome), `/appeal/:token` page, admin approvals queue/record rendering of `moderation_appeal` rows and Guidelines copy. 19 server + 7 page focused tests pass; check, token audit, migration lint, reconcile tests pass. Auto-merge on; exact-head CI queued; production migration apply and live 1280/390 journey remain unverified.
- AUDIT-alert-words: done — GPT-6.3 Astra · 7395 — Dec 13 2026 — took over `agent/queue/audit-alert-words` at `3fb6119d79` ([scope](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7667778970)). New alert and email copy only. D-047 wording stays pending owner approval. CI and live proof pending.
  DeepSeek V4.1 Flash · c24e — Dec 16 2026 — built the fix and landed it: `shared/alertCopy.ts` holds every server-written alert title/body (D-173/D-180 referral words, truthful charge/refund wording), wired through `server/db.ts`, `server/coverageDelivery.ts`, `server/referralTimers.ts`, `server/privateReferralRoutes.ts` and `server/askInviteSweep.ts` (added to owns). `server/alertWords.test.ts` AST guard fails if the noun ask or credit returns to any notification/email; the D-047 owner-quoted held notice stays word for word (rewording proposed in the PR owner batch). [#2639](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2639) merged `19f194ca1`; exact-head CI green (typecheck, 3 unit shards, production build, e2e journeys, CodeQL). Gate: `pnpm check` 0; focused 143 tests (11 files) pass; `pnpm build` 0; token audit, migration lint, deploy triggers OK; full Vitest 19,417 passed, 4 failed in untouched env-flaky scripts (`syncTidy` macOS `/private/var`, `syncClone`/`branchHygiene` missing git hook templates, `jobExplorerRoutes` rate limit passes alone). Live deploy check and the D-047 rewording answer remain with the owner.
- AUDIT-resume-preview: Claude Code · 7b00 — 2026-12-16 — [234db9650](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/234db96500662106abdd2eb64a71a5eb9cb2853f), [#2617](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2617): accepted PNG/JPEG previews use a revocable blob with loading, error and retry; PDFs open in a new tab and download without framing, and the untrue sentence is gone. `?view=inline` keeps the same acceptance, block and PDF checks. Focused tests, check, build, token and deploy checks pass; the full suite had three unrelated failures (`syncTidy` path here; `companyDirectoryRoutes` and `skippieSeekerRoutes` passed alone 53/53). Browser 1280/390, required CI and live checks remain unverified.
- AUDIT-resume-preview: GPT-6.3 Astra · 1826 took over the retained branch on Dec 13 2026 ([e968b87d6](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/e968b87d6af3a3c8c19c6b2ab8a910c02a66a43c)). `f1755892d` was docs only. Browser, runtime, CI and live checks remain unverified.

- Dec 9 2026 (D-490): registered by Claude Code, ordered by harm, right after `PROCESS-git-stdout-bounds`.
- Dec 9 2026: second re-check and the auditor's full write-up landed — Claude Fable 5.2 · c904 — `AUDIT-number-one.md`, the "Also from the full audit" paragraphs and wider `owns` on eleven rows; A2, A3's code step and B6 are still unseen live; no row is built yet.
- AUDIT-invite-at-send — done — DeepSeek V4.1 Flash · eb0d — 2026-12-16 — took over the quiet carrier and built B1 on `agent/queue/audit-invite-at-send` ([#2637](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2637)): the explore drawer and `/ask` sent states offer the private invite link while a request waits for coverage, no offer once it reached employees, nothing while `BYOR_LINK` is off; 9 focused tests pass and fail for the right reason with the surfaces reverted; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass, full Vitest 19,415 passed (5 unrelated environment-only failures: 3 git-process script suites under this Mac's license-broken system git, 2 passkey rate-limit tests that pass alone 64/64). Canonical live check pending the merge.
- AUDIT-talent-own-employer: done — DeepSeek V4.1 Flash · e643 — Dec 16 2026 — B6 on [#2630](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2630), merged `77ca48645`: shared own-employer predicates match every login of the seeker's canonical person and all listed domains; employer talent list, unlock, profile, reference and intro refuse own employees and hidden companies; additive `0156_seeker_talent_hides.sql` plus `seekerTalentHides` in schema/reconcile (CI applied both runs with no drift); seeker "Hide me from companies" list in Settings Privacy; 22 server + 3 client focused tests. Exact-head CI green (all shards, typecheck, build, e2e journeys, CodeQL). Production migration apply and the D-393 sandbox/live journey (`QA-final-employer`) remain release evidence.
- AUDIT-upload-active-content — done — DeepSeek V4.1 Flash · 803c — 2026-12-16 — merged main and finished the build on `agent/queue/audit-upload-active-content`: `preparePrivateDocument` checks PDF/Word structure and strips image metadata behind `UPLOAD_ACTIVE_CONTENT_CHECK=false` across all four upload routes (JSON, raw, opaque, chunked); 71 focused tests pass, `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass, full Vitest 19,318 passed (one pre-existing macOS `/private/var` path failure in `scripts/syncTidy.test.ts`, also failing on main). Release row `AUDIT-upload-active-content-release` remains for activation, live journey and stored-file count.
- AUDIT-domain-family-routing: GPT-6.3 Astra · aa90 — Dec 13 2026 — integrated main in `1cb77ed6f` and wired listed-domain routing and the explicit admin hint on [#2535](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2535). CI, missed-referrer count, sandbox and release evidence pending. Claude Code · bc7f — Dec 15 2026 — took over the red carrier: the cap fixtures read the company-family `in (...)` filter, the queue source pin names the family filter, and BRIEF is back under 10 KB; CI, missed-referrer count, sandbox and release evidence pending.
- AUDIT-referrer-code-help: DeepSeek V4.1 Flash · 2f1c — 2026-12-16 — shared `GoalCodeHelp` on the referrer code form, referrer dialog, seeker code screen and `/verify` (30 s countdown, sent-again line, server 429 words with seconds, spam hint, support step); code sent/resent/verified counts from existing auth events on admin flow health (`server/signInCodeFunnel.ts`, "Sign-in code step" panel). Focused tests 37 pass, typecheck/token audit/deploy triggers clean, login/sign-in pins green; live browser and paid-code check unverified. Branch `agent/queue/audit-referrer-code-help`, PR pending.
- AUDIT-analytics-consent — done — DeepSeek-V4.1-Flash · c7e7 — 2026-12-16 — PR [#2632](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2632) merged as `d1342e53e`; main CI and both deploys green. Live verified on `d1342e53e`: the Pages CSP `script-src` and `connect-src` carry `https://*.clarity.ms` and `https://c.bing.com`, `/api/health/ready` reports the SHA, and the banner shows the essential-only notice (`aria-label="Cookie notice"`, "Essential cookies only: they keep you signed in and the site working.", `Got it`, no `Accept all`) because `VITE_CLARITY_PROJECT_ID` is absent from repository secrets (owner report; the owner adds it from clarity.microsoft.com → Settings → Overview and the banner returns to the two-choice form). Live Clarity collection with an owner-added id remains unverified.
- AUDIT-first-minute-polish: in progress — deepseek-v4.1-flash-1214-free · ec5a — 2026-12-16 — branch agent/queue/audit-first-minute-polish — four B8 fixes built and focused tests green (155): Enter/Find take the top suggestion on /explore, signed-out visitors get Sign in and no dead-end bell, honest "No listed jobs we can read yet" careers message, Featured-on badges self-hosted under client/public/brand/featured with source/date README. Gate checks (typecheck, token audit, migration lint, deploy triggers, build) pass; full Vitest has only the pre-existing macOS script failures (branchHygiene/syncClone/syncTidy). PR and live 1280/390 proof pending.
- AUDIT-message-builder: done (closed, not needed) — Claude Code (cloud session) — 2026-12-17 — D-542 (7): owner's Search Console, last 28 days: /referral-request-message-template 0 clicks / 65 impressions, /linkedin-referral-message-examples 0 clicks / 49 impressions (whole site 11 clicks / 1.49k impressions). Evidence gate: no visitors, so the builder is not built.
