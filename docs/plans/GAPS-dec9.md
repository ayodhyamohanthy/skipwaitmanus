# Fifteen audit gaps, December 9 2026 (D-490)

Another session checked 57 ideas against the code, the queue, the register and the live site. It found 15 that nobody had written down: six basics broken or untrue today (A) and nine missing pieces (B). It told the owner it had queued them as `AUDIT-*` tasks, but none were pushed. This packet registers them.

A Claude Code session re-checked A1, A2, A3, A5, B2-3, B6 and B9 against `main` (`464147b66`); each is confirmed with the evidence below. The rest carry the auditor's evidence. Every row starts by reproducing the gap as a failing test or a capture (D-437), then fixes it. Each lands on green required CI (D-370).

## A. Broken or untrue today

### A1 `AUDIT-domain-family-routing` (Tier 1, P0)
A verified employee on a company's second listed domain is counted ("verified employees have joined") but receives nothing.
- Presence maps every listed domain to the company (`server/companyDirectory.ts:26`, `:42`). Enrollment stores the raw email domain (`server/db.ts:1726`, `:1743`).
- A request resolves only the primary domain (`db.ts:2092`/`2107`). The recipient queries match it exactly: creation `:2363`, waiting delivery `selectDeliveryCandidatesTx` `:3327`, review emails `:2591`/`:2596`, the queue `:2696`/`:2717`, and `server/referrerAvailability.ts:29`.
- Live example: `go-neutrinos` lists `neutrinos.com` and `goneutrinos.com`.

**Fix:** every recipient query uses the company's full set of listed domains, resolved once inside the existing transaction. No migration. Subdomains of a listed domain are never trusted automatically, because they can be alumni or contractor addresses. The admin sees a one-step "attach this domain to <company>" hint instead. Money, blocks, own-employer guard and first look are unchanged.

**Tests:** a secondary-domain referrer gets a new request, a waiting delivery, the review email and a queue entry. An unrelated domain and a bare subdomain get nothing. The PR also reports a read-only count of the referrers who were missed.

### A2 `AUDIT-resume-preview` (Tier 1)
The review screen promises a direct view of PDFs and images, but frames `/api/documents/:id` (`client/src/components/referrer/ClaimedReview.tsx:110`). That route is sent as a download (`server/privateReferralRoutes.ts:653`), and framing is forbidden (`server/securityHeaders.ts:23`, `:35`; `functions/_middleware.ts:175`, `:218`). So the box stays empty.

**Fix, with the security headers unchanged:**
- Images are fetched by the signed-in referrer and shown from an in-memory blob.
- PDFs offer Open (a new tab, never framed) and Download. Rendering the first page needs a new dependency, so that needs owner approval first and is not part of this row.
- The untrue "view directly" sentence is removed.

Access is unchanged (D-019(e)): only the referrer's own recorded acceptance while the grant is active, and a blocked pair gets a 404.

### A3 `AUDIT-referrer-code-help` (Tier 1, sign-in)
The referrer code screen (`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:83-84`, also `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:88`) has no resend and no spam or quarantine hint. `/verify` has both (`GoalVerify.tsx:349-352`).

**Fix:** one shared component with the `/verify` resend timer and wording, one line of help, and an honest last step ("Still nothing? Email support"). It reuses the existing send endpoint and rate limit. The sign-in is still the work-email code only (D-030). `loginRule.test.tsx` stays green and untouched.

### A4 `AUDIT-capacity-sentence` (Tier 2)
The demo referrer home says "0 requests waiting · 0 / 3 capacity remaining · You have reached your referral capacity. Review open referral requests before taking on more." The private record shows 0 introductions while `/referrer/impact` shows 1. The two counts come from `server/db.ts:1359` and `:1439`, and the home copy from `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:74-75`.

**Fix:** when the month is used up and nothing waits, say only what is true. Give "monthly capacity" one meaning everywhere. Show an error, never 0, when a number fails to load.

### A5 `AUDIT-analytics-consent` (Tier 2)
"Accept all" turns on nothing in practice:
- Clarity starts at boot (`client/src/main.tsx:32`).
- The enforced CSP has no Clarity host in `script-src` or `connect-src` (`functions/_middleware.ts:180-181`), so the script is blocked.
- In a live test, no analytics host was contacted after Accept all.

**Ruling (D-490 (3)): wire it up, don't remove the choice.** The founder needs funnels (analytics is part of every feature) and the Privacy Policy already describes Clarity (`TrustPrivacy.tsx:54`, `:64`).

**Fix:** add Clarity's hosts, taken from Microsoft's current docs. If `VITE_CLARITY_PROJECT_ID` is empty in the build, the banner shows one line about essential cookies instead of a choice. Report the empty variable for the owner, and never put the value in the repo.

**Proof on the live site:** after Accept all, Clarity requests answer 2xx with no CSP report. After Essential only, there is no analytics storage. On phones the banner must not sit between the search box and its results; reuse the existing placement rules.

### A6 `AUDIT-alert-words` (Tier 2)
Server-written alerts still say "ask" and "credit", for example "Your ask was withdrawn" and "your credit comes back, only if…". Sources: `server/db.ts:2904`, `:3025-3028`, `:3070`, `:3087` and `server/coverageDelivery.ts:60-74`.

**Fix:** rewrite every server-written alert in referral words (D-173, D-180, D-153). Add a test that fails if "ask" or "credit" returns in alert text. One notice quotes an owner decision word for word. Leave that line unchanged and bring the proposed rewording to the owner in the PR's owner batch.

## B. Missing pieces

### B1 `AUDIT-invite-at-send` (Tier 2)
When a request waits, the invite link is offered only on My referrals (`client/src/pages/MyRequests.tsx:110`). D-429 (3) asks for it at every request to a company with no referrer.

**Fix:** the sent screen of a waiting request shows "Know someone at this company? Send them your private link." The rules and the work-email verification are unchanged.

### B2-3 `AUDIT-upload-active-content` (Tier 1), then `AUDIT-upload-active-content-release`
Uploads are checked for type, extension, magic bytes and size only (`server/documentValidation.ts:3-23`). A macro DOCM renamed `.docx`, a `.doc` with macros, or a PDF with JavaScript passes. Photos keep their location data.

**Fix, behind `UPLOAD_ACTIVE_CONTENT_CHECK`, which starts off, with no new dependency:**
- Refuse a ZIP whose entries include `vbaProject.bin` or `activeX`, or whose `[Content_Types].xml` declares a macro-enabled type.
- Refuse an OLE `.doc` holding a `Macros` or `VBA` storage.
- Refuse a PDF containing `/JavaScript`, `/JS`, `/OpenAction`, `/AA`, `/Launch`, `/EmbeddedFile` or `/RichMedia`. Check the raw bytes, and also after inflating `FlateDecode` streams with the built-in `zlib`, within the 10 MB limit and a time cap.
- Strip metadata from JPEG (APP1/EXIF, XMP) and PNG (`eXIf`, `tEXt`, `iTXt`, `zTXt`) by dropping those segments.
- Show one plain fix: "This file has macros or scripts. Save it as a plain PDF and upload again."

This is structure checking, not antivirus.

**Release:** turn the switch on after fixture tests and a live upload journey. Also report, without names, how many stored files would now fail.

### B4-5 `AUDIT-chat-money-guard` (Tier 1), then `AUDIT-chat-money-guard-release`
Messages after acceptance are free text (`server/dmRoutes.ts:83` and the conversation message route). Nothing reacts when someone asks for money, although every page promises referrers never do (D-055, D-323).

**Fix, behind a switch that starts off:**
- A rule-based check (no AI, nothing leaves the server) flags a message that asks the other person for payment: amounts with currency, UPI/PayPal/bank handles together with "pay", "fee", "charge", in English first.
- The recipient sees "SkipWait referrers never ask for money" with a one-tap report into the existing report path.
- No blocking and no automatic penalty. The message text is not stored again.

**Release:** check whether the Privacy Policy covers automated message checks. If it does not, the line goes to the owner (D-434) before the switch turns on.

### B6 `AUDIT-talent-own-employer` (Tier 1, privacy)
Employer talent search shows every opted-in seeker to every approved employer (`server/db.ts:6332` `listAnonymizedSeekerProfiles`), with no own-employer filter. A headline, location and skills can identify a quietly-looking colleague.

**Fix:**
- An employer never sees, unlocks or contacts a seeker whose verified work email or stated current employer matches the employer's company. Reuse `shared/ownEmployer.ts` matching across all listed domains.
- Seekers can add a "hide me from" list of companies. If that needs a column or table, it takes a contracts-and-migration-first step inside this row, additive only.
- Tests for list, unlock and contact.

### B7 `AUDIT-page-identity` (Tier 2)
Signed-in pages (`/requests`, `/alerts`, `/inbox`, `/settings`, `/queue`, `/billing`) show the landing page's browser title and two `h1` headings (`client/src/components/goal/GoalShell.tsx:280`, `client/src/lib/seo.ts:36`).

**Fix:** each page sets its own title and has exactly one `h1`. Add a test across the goal routes.

### B8 `AUDIT-first-minute-polish` (Tier 2)
Four fixes in one row:
1. Pressing Enter in company search only answers "Pick a company from the suggestions" (`client/src/pages/Explore.tsx:454-459`). Enter should take the top match or run the search.
2. Signed-out visitors see a bell and no Sign in button (`client/src/components/goal/GoalAppShell.tsx:61-63`).
3. "We can't list careers-site jobs right now" reads like an outage (`client/src/pages/explore/CompanyJobs.tsx:110`). Say what is true and offer the next step.
4. The "Featured on" badges load from other sites, and one was broken (`client/src/pages/goal/how-it-works/LandingProofSections.tsx:172`, `:175`). Self-host them under `client/public/` with their source and date (D-088).

### B9 `AUDIT-appeal-path` (Tier 2)
The Guidelines promise "can be appealed within 14 days" (`client/src/pages/Guidelines.tsx:58`). No form, link or admin view exists.

**Fix:**
- A single-use "Appeal this decision" link in the enforcement notice.
- A short form, an item in the existing admin queue, one answer by email, and the 14-day window enforced.
- Contracts and storage first. A migration is additive.

### B10 `AUDIT-status-page` (Tier 2)
A watchdog already checks every five minutes (`watchdog/src/core.ts:19-30`), but there is no public page.

**Fix:** a public `/status` page, readable without JavaScript (D-443), showing search, sign-in, requests, email codes and payments, fed by the existing checks. Show "unknown" when a check has no recent answer. No new paid service.

### B11 `AUDIT-message-builder` (Tier 2, lowest of these)
Free, no-login page: company, role and three facts go in, and a ready message for LinkedIn, email and WhatsApp comes out. Nothing is stored. It ends with "or send it privately to verified employees". It complements `/referral-request-message-template` and `/linkedin-referral-message-examples`.

**First step:** read how those guides perform in search (Search Console or the existing analytics). Build only if they draw visitors; otherwise record the numbers and close the row as not needed.

## Status

- Dec 9 2026 (D-490): registered by Claude Code, ordered by harm, right after `PROCESS-git-stdout-bounds`.
