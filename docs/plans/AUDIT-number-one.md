# AUDIT-number-one: what stands between SkipWait and "the go-to site for job referrals" (Dec 9 2026 audit)

> **Evidence record, not a packet.** The audit's 15 findings are the 17 `AUDIT-*` rows registered by D-490. Their packet is [`GAPS-dec9.md`](GAPS-dec9.md); where this file and that packet differ, D-490 and the packet win. This file holds what D-490 did not carry: the verdict and its public evidence (sections 0 and 1), where each of the 57 checked ideas ended up (section 2), five recommendations that are not rows (section 4), the auditor's eight owner questions and one more from the re-check (section 5, mirrored in `docs/KIT_V4_BUILD_PLAN.md` §6), the audit's limits (section 6) and a second session's re-check (section 7). It adds no row, decision, price, credit rule, legal text, login rule, switch flip or spend.

| Field | Value |
|---|---|
| Written by | A Claude session working for the owner in a Vibecode project, Dec 9 2026, on main `1d7f4f0e` (re-read by it on `750465de`). Its commit message records the owner's instruction as: "do a full audit to make skipwait.me a #1 platform for job referrals . see whats missing what we have to do . check the repo if what ever you want to recommend is there or not it not add it to repo". |
| Why it was not here | That session could read this repository but not push. The owner relayed its 15 findings and D-490 (#2406) registered them from the relay, without this write-up. |
| Landed by | Claude Fable 5.2 · c904, Dec 9 2026, on the owner's chat instruction "check the audit and add whats missing to repo". Re-checked first on main `77dedcd11` and live release `464147b6` (section 7). |
| Synced to | D-490 |
| Numbers | Every figure is readable signed out on skipwait.me or in this repository; nothing private is quoted (D-059; D-429 (1) is the precedent). Section 0 to 6 line numbers are the auditor's, at main `1d7f4f0e`; `GAPS-dec9.md` carries the current ones. |

Sections 0, 1, 2, 4, 5 and 6 are the auditor's text. Three kinds of edit were made to it when it landed: findings are called by the packet's letters (A1 to B11); five citations were made exact (D-481, D-459 (4), `docs/GROWTH_STRATEGY.md`, `server/bandedGrants.ts:5` and the rate-limit setting in question 8); and questions 5 and 6 swapped places to match the audit page. Everything in *italics that starts "Re-check" or "Added at the re-check"*, the first line of section 4, and all of sections 3 and 7 were written when it landed.

## 0. Verdict (D-023: risks first)

**The product is wide and careful. The market is empty on both sides. No row in the queue changes that, and most of the queue cannot be judged until it does.**

Public data, Dec 9 2026:

| Fact | Value | Source |
|---|---|---|
| Listed companies with a verified employee | 3 of 39 (skipwait.me itself, Go Neutrinos, TCS) | `GET /api/companies/<slug>` `referrerPresence`, all 39 read |
| Listed companies with anyone waiting for a referral | 0 | `GET /api/company-demand` returns an empty list (it lists "few" from one person up) |
| Openings shared by verified employees | 0 | `GET /api/opportunities`, `/wall` |
| Listed roles | 3,165; every one sampled reads "Request now · goes to <Company> employees as they join" | `GET /api/jobs/results` |
| Product switches that are built and off | 36 `export const …_ENABLED = false` constants | source at main `1d7f4f0e` |
| Open rows that only turn something on | 41 titled "Turn on…" or "Release…", 7 more worded differently, of 237 open rows | `assignments.json` |

*Re-check, same day: 39 companies, the same three read `present` and 36 read `none`; the demand list and the openings list are empty; the roles total reads 3,167 and the first 50 all carry `referrerPresence: "none"`; 36 switches are off; 254 rows are open (the 237 plus the 17 audit rows), 43 of them titled "Turn on…" or "Release…".*

What decides whether a referral site is the one people go to is three numbers, and none of them is a feature: **coverage** (companies where a request reaches a person), **speed** (time to a first answer) and **proof** (people who were referred). One competitor's own home page claims over a thousand active referrers (section 1.4); SkipWait has referrers at two outside companies. D-429 already says this and sets the gate at 10 companies. This audit agrees with D-429 and adds one hard sentence: **every week of building beyond the rows that serve that gate is built blind**, because outcome tracking, scoring, circles, drives, group plans and agent payments all need referrals flowing before anyone can tell whether they work.

Scores, 1 to 10, with the reason:

| Area | Score | Why |
|---|---|---|
| Privacy and fairness rules | 9 | Names and résumés hidden until acceptance, nothing charged until an employee can see a request, referrers never paid. Enforced in code, said plainly. Better than every competitor read. |
| Security hygiene | 8 | CSP enforced, HSTS, nosniff, frame denial, DMARC reject, rate limits, security.txt. Gaps: uploaded files are not inspected (B2-3), no public status page (B10). |
| Seeker journey | 6 | Search, company page and composer are clear at 390 and 1280. The journey ends in "it waits" for nearly every company, with no time expectation. |
| Referrer journey | 6 | Work-email code, private record, capacity control and Slack alerts work. The main sign-in code step has no resend (A3); the home contradicts itself (A4); a new referrer finds nothing waiting. |
| Coverage (supply) | 1 | Two outside companies. |
| Demand | 1 | No company has a person waiting. |
| Measurement | 3 | Admin flow health exists. Nothing measures visit → search → request; the consent banner offers analytics that never loads (A5). |
| Release throughput | 3 | 36 switches off. One switch flip (`MOBILE-both-prompt-release`) has had 25 session takeovers between Dec 4 and Dec 9 (`git log`) and its switch is still off. |
| Proof | 1 | No outcomes, stories or counts yet (honestly so: there are none to show). |

*Re-check: 30 `Claim` or `Takeover` marker commits for `MOBILE-both-prompt-release` between Dec 4 and Dec 9 across all branches; `BOTH_ROLES_PROMPT` is still `false`.*

On the owner's own 30-second gauge (`docs/MAGIC_GAUGE.md`), from the live walk at 390 px: a first-time seeker searching a company scores `intent 1 · win 1 · trust 1 · return 1 = 4/8`; a first-time referrer scores `intent 1 · win 0 · trust 2 · return 0 = 3/8`, because after verifying there is nothing to act on.

**Strongest argument against this verdict:** the owner chose on Dec 9 to finish the product first and recruit referrers after ("going all in for a final version app", D-481). A referrer who arrives at a half-working product is lost for good, so finishing the referrer journey first is right. The audit accepts that for the journeys a first referrer and first seeker actually walk (the FIRSTVISIT rows, the six "broken today" findings, the supply rows named in section 4.1) and disputes it for everything after them.

## 1. Evidence

### 1.1 Method
- Live walk on skipwait.me, Dec 9 2026 (deployed commit `8f3b7f3a`): 19 public pages signed out at 390×844 and 16 at 1280×800, then 22 pages as the demo seeker and 15 as the demo referrer at 390×844, with console errors, failed requests and API calls recorded. Company search as a new visitor for Google, Stripe, TCS and "software engineer". The request composer was opened for TCS and Google and never sent.
- Public endpoints read: `/api/companies`, `/api/companies/<slug>` (all 39), `/api/company-demand`, `/api/jobs/results`, `/api/opportunities`, `/sitemap.xml`, `/robots.txt`, `/llms.txt`, `/manifest.webmanifest`, `/.well-known/security.txt`, response headers, DNS mail records.
- Repository at main `1d7f4f0e`: 57 candidate recommendations checked against code, the 237 open and 591 done rows, and the decision register through D-489. Every "missing" below was re-read in source by the session that wrote this file.

### 1.2 What a visitor sees
- The landing headline rotates "Get referred by people who work at" over Stripe, OpenAI, MongoDB and Coinbase wordmarks, with "Company logos below are illustrative" inside the heading for screen readers and as small print. None of those companies has a verified employee (table above). *Re-check: the list holds eight names (`shared/landingContent.ts:126-133`), all eight read `none`, and its comment records the logos as the owner's own instruction of Dec 7 2026 (see owner question 1).*
- Searching "Google": the company resolves, then "We couldn't reach Google's careers board just now", and a request without a job link that waits. Searching "TCS" (verified employees present): "We can't list careers-site jobs right now." Searching "software engineer": the first suggestion is an unrelated company (SOFEL) and the job list is one company's roles.
- `/pricing` says "Checkout is not switched on yet" while `/plans` sells (queued: `FIRSTVISIT-pricing-consistency`). *Re-check: still so; `/plans` shows three buy controls.*
- The demo seeker's alerts, written hours earlier, still say "Your ask…" and "your credit comes back…" (A6). *Re-check: 54 uses of the noun "ask" and 34 of "credit" on the demo seeker's `/alerts`.*
- The demo referrer's home reads "0 Referral requests waiting · 0 / 3 Monthly capacity remaining · You have reached your referral capacity. Review open referral requests before taking on more." (A4). Its private record says "Introductions 0" while `/referrer/impact` says "1 introductions" for the same account. *Re-check: the capacity text reads the same; the two introduction counts both read 1 (section 7).*
- Every signed-in page carries the landing's document title, and every app page has two `<h1>` (B7). *Re-check: confirmed on seven signed-in routes; on phones the shell's heading is not displayed (section 7).*
- After "Accept all" on the cookie banner, no analytics script loads (A5). *Re-check: no request to any host after the click, at 1280 and 390.*

### 1.3 What held up (not rows)
Security headers on pages and API; one 301 from http and www; DMARC `p=reject` with SPF; robots rules that welcome search and AI crawlers and keep private paths out; `llms.txt`; a readable sitemap; structured data on public pages; honest empty states almost everywhere; no sideways scroll at 390 px on any page walked; one console error in 56 phone page views (a 404 for the switched-off assistant's state on `/skippy`). The only other failing request was a third-party badge image (B8).

### 1.4 What "number one" looks like today (third-party claims, read Dec 9 2026, self-reported, unverified)
- Refer Me's home page claims "1,300+" active referrers and "14,200" referrals delivered, sells a membership with a free trial and offers a referral agent (https://www.refer.me/).
- A competitor's comparison dated "as of November 2026" lists Refer Me membership at $149 a year for 40 requests a month, ReferralHub with referrer-set prices paid only after a referrer agrees and referrals "usually" within 48 hours, FindMyReferral with escrow and a full refund if nothing is submitted in 72 hours, and Refril at ₹149 to ₹299 a request with a refund if nobody accepts in 3 days (https://www.referralhub.dev/blog/job-referral-websites-compared). Two of the four are built on paying the referrer; SkipWait never does (D-055), which is its defensible difference with employers (D-323).
- Reading: rivals compete on coverage and on a time-boxed promise. SkipWait's rule (nothing is charged until an employee can see the request, D-034) is fairer than any refund window, but it is small print today.

*Re-check: both pages still say what is quoted here. The figures remain those sites' own claims.*

## 2. The 57 checks, by result

| Result | Examples |
|---|---|
| Live and working | Bring-your-own-referrer links, employee-posted openings and personal links, capacity setting (1 to 15), Slack alerts for referrers, private impact and thank-you notes, admin flow health, rate limits, device list and seeker passkeys, own-employer request guard, watchdog probes, hreflang, 14 English and 6 localized guides, k-anonymous demand counts, offline page |
| Built, switched off | "You can be both" prompt, company claim, impact card, careers-site link, reach telemetry, install prompt, referrer passkeys, every AI feature (`AI_MODEL` empty until `OPS-ai-model-on`), company answer-time signal |
| Queued (an open row exists) | Outcome tracking, two-sided scoring, push, alert digests, company SEO pages, preference routing, public proof, pricing consistency, sign-in landing, language switch, speed and accessibility defects, per-device sign-out |
| Decided against | Availability ranking or filter (D-176), work-account SSO for referrers (D-030), native store apps (D-459), A/B tooling (D-466), bonus-led pages (D-374), JobPosting markup (D-193), SkipWait-sent outreach (D-450), in-house careers readers (D-424) |
| Missing: no code, row or decision | The 15 findings in section 3, registered as 17 rows (two have a release row) |

Checked and dropped: a suspected permission gap in tRPC `profile.save` (it can set `accountType` and `company`, but every referrer check also needs `workEmailVerifiedAt` and `workEmailDomain`, which it cannot write); the employer credit checkout (on by D-069 until Chargebee employer prices exist).

*Re-check: each decision in the "Decided against" row says what is claimed for it.*

## 3. The fifteen findings and where they live

The build and test detail for each finding is in the packet, [`GAPS-dec9.md`](GAPS-dec9.md), under the same letter. What the auditor's write-up specified beyond the relayed summary was merged there when this file landed, in the paragraphs that begin "Also from the full audit". The auditor proposed two queue blocks (the six "broken today" after `FIRSTVISIT-speed-a11y`, the nine "missing" before the `EXTENSION-*` rows); D-490 (4) ordered all of them by harm at the top of the queue instead, and that order stands.

| Finding | Row(s) | Tier | Re-checked by | Result on main `77dedcd11` and live `464147b6` |
|---|---|---|---|---|
| A1 A verified employee on a company's second domain is counted but receives nothing | `AUDIT-domain-family-routing` | 1 | D-490's session; c904 for the chokepoint list | Confirmed. Neutrinos is the one listed company with two domains today. |
| A2 The referrer's résumé preview cannot show the file | `AUDIT-resume-preview` | 1 | D-490's session | Confirmed in source and headers; still not seen live (no claimed request on the demo account). |
| A3 The referrer code step has no resend or spam hint | `AUDIT-referrer-code-help` | 1 | D-490's session | Confirmed in source. The code step was not walked live, because sending a code is a paid email. |
| A4 The referrer home says to review requests when none wait | `AUDIT-capacity-sentence` | 2 | c904, source and live | Confirmed live. The count mismatch did not reproduce; its cause is in source. |
| A5 "Accept all" turns on nothing | `AUDIT-analytics-consent` | 2 | D-490's session; c904 live | Confirmed live at 1280 and 390. D-490 (3) chose to wire it up. |
| A6 Alerts still say "ask" and "credit" | `AUDIT-alert-words` | 2 | c904, source and live | Confirmed, and wider than reported: 32 lines in four files write the words, and nine test files contain them. |
| B1 The invite link is missing on the sent screen | `AUDIT-invite-at-send` | 2 | c904, source | Confirmed. |
| B2-3 Résumé files are accepted without looking inside | `AUDIT-upload-active-content`, `-release` | 1 | D-490's session; c904 for false refusals | Confirmed. Two false-refusal guards added to the packet. |
| B4-5 Nothing notices a request for money in a chat | `AUDIT-chat-money-guard`, `-release` | 1 | c904, source | Confirmed. |
| B6 An employer can be shown its own employee | `AUDIT-talent-own-employer` | 1 | D-490's session | Confirmed in source; not seen live (no employer account was used). |
| B7 Signed-in pages share one title and have two main headings | `AUDIT-page-identity` | 2 | c904, source and live | Confirmed on seven signed-in routes at 1280; narrower on phones. |
| B8 Four small untruths on the first screens | `AUDIT-first-minute-polish` | 2 | c904, source; the bell live | Confirmed. Three test files pin the present behaviour. |
| B9 The guidelines promise an appeal that does not exist | `AUDIT-appeal-path` | 2 | D-490's session; c904 live | Confirmed: the sentence is live and no appeal link or form is on the page. |
| B10 Nobody outside can see whether SkipWait is up | `AUDIT-status-page` | 2 | c904, source and live | Confirmed: `/status` answers 404. |
| B11 A free message tool people already search for | `AUDIT-message-builder` | 2 | c904, source | Confirmed that none exists. Whether the guides draw visitors is still unread (the row's first step). |

## 4. Recommendations that are not rows (C-suite calls under D-434, rated by the auditor)

None of these is decided or enacted by this file.

1. **Serve the gate, then stop (10/10).** The go-live gate is 10 companies with a reachable referrer (D-426, D-429); the count is 2. After the FIRSTVISIT rows and the six "broken today" findings, the rows that move that number are already queued: `MOBILE-both-prompt-release`, `FLYWHEEL-colleague-invite-release`, `D-099-bonus-release`, `REFERRER-why-bonus`, `REFER-packet`, `JOURNEY-referrer-10`, `REACH-ui`, `REACH-dashboard`, `SHARE-impact-card-release`, plus `AUDIT-invite-at-send`, `AUDIT-referrer-code-help` and `AUDIT-domain-family-routing` here. Consider holding v1.1 and v2 builds (circles, drives, group plan, agent payments, candidate search) until the gate is met, so sessions go to these and to release rows. D-429's day-14 checkpoint is Dec 15. *Re-check: this runs against the owner's newest direction. D-481 (Dec 9) opens every unbuilt or switched-off feature and overrides the D-426 version order for its rows, so holding the long tail is the owner's call (owner question 9). Answered the same day (D-496): finish everything; this recommendation is declined.*
2. **A weekly release train for low-risk switches (9/10).** 36 switches are off and each release row carries its own captures and 24-hour watch. One pull request could flip several independent screen-only switches under one capture set and one watch; money, identity and privacy switches keep their own rows. Strongest argument against: a shared watch makes a bad switch harder to isolate; answer: each stays one constant to roll back.
3. **One beachhead (8/10).** `docs/GROWTH_STRATEGY.md` (D-043) already names India lateral hiring in Bengaluru and Hyderabad. The landing leads with US technology wordmarks where coverage is zero. Lead with the corridor where the two covered companies are, and widen after the gate.
4. **Say the fair rule out loud (7/10).** Rivals promise a refund after 72 hours or 3 days. "Nothing is charged until an employee can see your request" is stronger and is true today (D-034); it belongs beside the search box and on `/pricing` in one line. A copy change for the existing landing and pricing rows.
5. **Three numbers to the founder every Monday (8/10).** Reach, median time to a first answer, and referred out of accepted. Flow health holds them; `REACH-dashboard` should send them.

## 5. Owner questions (the reserved list: one line each, asked once)

Also listed in `docs/KIT_V4_BUILD_PLAN.md` §6, which is where an answer is recorded. Numbered as on the audit page the owner read (the auditor's file had 5 and 6 the other way round).

1. **Landing wordmarks.** The hero names Stripe, OpenAI, MongoDB and Coinbase; none has a verified employee, and D-323 (3) says no copy names an employer. Recommend rotating only companies with a verified employee, or none. Rated 8/10. *Re-check: the logos are there by the owner's own instruction of Dec 7 2026 (`shared/landingContent.ts:125`), which is newer than D-323, so this asks him to look again, not to correct a mistake. The rule was "only companies that already have a page here"; none of the eight has a verified employee today.*
2. **A paid month in which nothing could be delivered.** Included monthly referrals lapse at term end even when every request waited (`server/bandedGrants.ts:5`, "no carry-forward"; D-219 frozen). Recommend carrying them once when no request became visible that month. Rated 8/10.
3. **Refund policy text.** `/refunds` says "New paid plans are not on sale right now" while banded plans are on sale (`client/src/pages/RefundPolicy.tsx:42`, `BANDED_SALES_ENABLED` true). Legal text is his. *Re-check: the same sentence is live on three pages, not one: `/refunds` (`RefundPolicy.tsx:42`, which also says "extra credits are sold as one-off packs that never expire" while packs are paused), `/cancellation` (`CancellationPolicy.tsx:30`) and `/terms` (`Terms.tsx:56`).*
4. **A second proof of employment when the code cannot arrive:** the employee sends an email from the work address. The referrer login rule is founder-locked (D-030). Rated 7/10.
5. **Marketing consent and two lifecycle emails** (welcome; signed up but sent nothing after 48 hours). D-204 (3) puts lifecycle email behind consent; no consent exists. Rated 6/10.
6. **Store presence** (a Play Store listing of the installable app): D-459 (4) says no because of the fee. Revisit after the gate. Rated 5/10 now.
7. **Antivirus on uploads** beyond the B2-3 structure checks: needs a larger container or a paid scanner (spend).
8. **Three settings only he can read:** whether `TRUST_CLOUDFLARE_CONNECTING_IP` is set in the Worker; that automatic database backups are on and one restore has been rehearsed; whether the Clarity project id secret exists (A5). *Re-check on the first: the sign-in code, passkey, reviewer and referral-route limiters read the visitor's address through `resolveTrustedClientIp`; without the setting that is the container's own address, so one visitor's limit is everyone's (`server/_core/passwordLimits.ts:10-13` explains it; password limits avoid it by using `req.ip`).*
9. *Added at the re-check:* **the long tail.** Recommendation 4.1 asks to hold v1.1 and v2 builds until 10 companies have a reachable referrer. D-481 says the opposite, in his words, on the same day. One line from him settles which holds. *Answered Dec 9 (D-496): "no restrictions on release we are releasing the final version of our app. no dec 17 or any date blockings". Finish everything.*

## 6. Limits of this audit
No request was sent, no payment made and no admin page opened. The résumé preview finding comes from source and live headers, not from a live claim. Timings were taken on a fast network and are not reported. Competitor figures are their own claims. Every finding carries its source so the builder can check it before building; where the code has moved, the code wins.

## 7. Re-check when this landed (Claude Fable 5.2 · c904, Dec 9 2026)

**What was compared.** The audit's page, this write-up and its patch against main `77dedcd11`. The patch's 17 row ids are the 17 that D-490 registered, so it was not applied: it would have registered every row twice. D-490's session had re-checked A1, A2, A3, A5, B2-3, B6 and B9. This re-check took the other eight.

**How.**
- Source, main `77dedcd11`: every file and line cited for A4, A6, B1, B4-5, B7, B8, B10 and B11, the A1 chokepoints, and each decision cited in sections 2, 4 and 5.
- Public endpoints, live release `464147b6`: `/api/companies` and all 39 `/api/companies/<slug>`, `/api/company-demand`, `/api/opportunities`, the first page of `/api/jobs/results`.
- A headless browser, signed out, at 1280×800 and 390×844: `/`, `/sign-in?intent=referrer`, `/guidelines`, `/refunds`, `/cancellation`, `/terms`, `/pricing`, `/plans`, `/explore`.
- The same browser at 1280×800, signed in as the demo seeker (`/requests`, `/alerts`, `/inbox`, `/settings`) and the demo referrer (`/referrer-home`, `/queue`, `/referrer/impact`, `/alerts`). Pages were read only.
- The two competitor pages in 1.4, and three public PDFs made with LaTeX (for B2-3).

**Not done.** No work-email code was requested, so the A3 code step was not walked live. No request, message, upload, payment or admin page. A2 and B6 were not seen live. No measurement of speed.

**What it changed in the audit's account.**

| Point | Audit | Re-check |
|---|---|---|
| A4, the introduction counts | Home 0, `/referrer/impact` 1 | Both read 1. The home prints 0 whenever its optional read fails (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:290`, `?? 0`), which fits what the auditor saw. |
| A4, where the sentence is | One empty state, one pinned test | The same words also drive the page's next step (`GoalReferrerHome.tsx:207-208`), and two tests pin them. The view is "at capacity" only when nothing waits (`client/src/components/referrer-home/referrerData.ts:337`), so the sentence shows exactly when it is least true. |
| A6, how much says "ask" or "credit" | Writers named in three files, one stale test | 32 lines in four files, and nine test files that contain the old sentences (both lists are in the packet). |
| B7, two main headings | Every app page | Two visible at desktop width. On phones the shell's heading is `display:none`, so one is announced. `/plans` shows two, and the public `/sign-in?intent=referrer` carries the landing's title as well. |
| B8 | Four fixes | Three test files assert today's behaviour, and the badges are also in the prerendered footer. |
| B2-3, false refusals | "An `/OpenAction` that only sets the view is allowed"; clean exports must pass | The relayed summary dropped both. All three LaTeX PDFs read carry `/OpenAction`, one as `<< /S /GoTo /D [… /Fit] >>`, and a résumé that lists "HTML/CSS/JavaScript" carries those bytes in its page text. Both guards are in the packet now. |
| Owner question 1 | The logos contradict D-323 (3) | They are the owner's instruction of Dec 7. |
| Owner question 3 | One legal page | Three. |
| Recommendation 4.1 | A C-suite call | Against D-481, so it is the owner's (question 9). |

**What landed with this file.** The "Also from the full audit" paragraphs in `GAPS-dec9.md`; wider `owns` on eleven rows whose fix must touch a file the row did not name, and two paths that do not exist removed from `AUDIT-message-builder`; one entry with the nine questions in `docs/KIT_V4_BUILD_PLAN.md` §6. One observation for owner question 8: `/api/jobs/results` answered 429 after about 70 reads in two minutes from one address, so a limit is live on that route; from outside, that cannot tell a per-visitor limit from a shared one.

## Status
- AUDIT-number-one: landed as the evidence record with the re-check in section 7 — Claude Fable 5.2 · c904 — 2026-12-09 — row statuses live in `GAPS-dec9.md`; unverified here: A2, A3's code step and B6 on the live site, and every competitor figure beyond what those sites say of themselves.
