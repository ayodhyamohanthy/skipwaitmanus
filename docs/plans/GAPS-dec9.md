# Five confirmed gaps, December 9 2026 (D-490)

Another session checked 57 ideas against the code, the queue and the register and reported 15 that existed nowhere. The owner relayed the five that matter most. A Claude Code session then checked each one against the code on `main` (commit `464147b66`). All five are real; the fifth is partly covered. The other ten or so ideas were not relayed and are not registered here.

Each row below lands on its own branch with green required CI (D-370). Each one writes its 10/10 precheck (D-437) first and proves the fix with a failing test that turns green.

## 1. `REFERRER-domain-alias-routing` (Tier 1, P0: a basic is broken)

**The person:** a verified employee whose work email is on a company's second domain, for example a regional or acquired domain listed in `companyDomains`. They verified and believe they are helping. They never see a request, and the seeker waits on a referrer the directory says is there.

**Evidence:**
- Presence and counts map every listed domain to the company (`server/companyDirectory.ts:26`, `:42`).
- Enrollment stores the raw email domain (`server/db.ts:1726`, `:1743` `workEmailDomain: domain`).
- A request resolves the company's primary domain only (`server/db.ts:2092`).
- Recipients must equal that one domain:
  - creation (`db.ts:2363`)
  - waiting-pool delivery `selectDeliveryCandidatesTx` (`:3327`)
  - notification emails (`:2591`, `:2596`)
  - the queue (`:2696`, `:2717`)
  - availability (`server/referrerAvailability.ts:29`)

**Fix:** match recipients by company, not by domain text. Every recipient query uses the set of the company's listed domains (`inArray(profiles.workEmailDomain, domainsOf(company))`), resolved once per request inside the existing transaction.
- No migration, and no rewrite of stored `workEmailDomain`.
- Blocks, own-employer guard (`server/ownEmployerGuard.ts`), capacity, first look and every D-034/D-038 money rule stay exactly as they are.

**Tests:**
- A referrer on a secondary domain receives a new request, a waiting-pool delivery and the review email, and sees it in the queue.
- A referrer on an unrelated domain still does not.
- Presence and delivery now agree for every listed domain.

**Owns:** `server/db.ts`, `server/referrerAvailability.ts`, their tests, and a new `server/referrerDomainRouting.test.ts`.

**Afterwards:** count the verified referrers on non-primary domains with a read-only query in the PR. They are the people who were missed.

## 2. `REFERRER-signin-resend` (Tier 2)

**The person:** an employee at a company whose mail filter holds the code. Today they see only "Verify & sign in" and "Change email", so they give up.

**Evidence:** `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:83-84` and `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:88` have no resend control and no spam hint. `/verify` already has both (`GoalVerify.tsx:349-352`, `RESEND_SECONDS` countdown, "Check spam or quarantine — some company filters hold codes.").

**Fix:** one shared component carrying GoalVerify's countdown, a "Resend code" button and the spam line, used by both forms.
- It reuses the existing send endpoint and its rate limit.
- It adds no new sign-in method or route, so the work-email-only rule (D-030) is unchanged.
- Keyboard and screen-reader status, captures at 320, 390 and 1280.

**Owns:** the two forms, a new shared component under `client/src/components/goal/` or `client/src/pages/goal/sign-in/`, and their tests. `client/src/pages/loginRule.test.tsx` must stay green, untouched.

## 3. `DOCS-resume-inline-preview` (Tier 1, privacy and documents)

**The person:** a referrer who has just accepted and wants to read the résumé before referring. The preview frame shows a download or a blocked frame instead.

**Evidence:**
- `client/src/components/referrer/ClaimedReview.tsx:110` embeds `document.url` in an iframe, for PDFs and images (`:80`).
- `server/privateReferralRoutes.ts:653` sends `Content-Disposition: attachment`.
- Framing is refused by `functions/_middleware.ts` (`X-Frame-Options: DENY` `:218`, CSP `frame-ancestors 'none'` `:175`, `:222`), `functions/api/[[path]].ts:22` and `server/securityHeaders.ts:35`.

**Fix:** on `GET /api/documents/:id` only, for PDF and image types only:
- send `Content-Disposition: inline`, `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy: frame-ancestors 'self'; sandbox` and `X-Content-Type-Options: nosniff`;
- add `sandbox` (no scripts) on the iframe;
- keep Word files as a download;
- keep every other route at `DENY`.

The access rule is unchanged (D-019(e)): files only for the referrer's own recorded acceptance while the grant is active. A blocked pair still gets the no-access 404.

**Tests:**
- Per-path header tests in the middleware and server.
- A real-browser journey as the demo referrer showing the PDF rendering in the frame.
- A cross-origin page still cannot frame it.

**Owns:** `server/privateReferralRoutes.ts`, `server/securityHeaders.ts`, `functions/_middleware.ts`, `functions/api/[[path]].ts`, `client/src/components/referrer/ClaimedReview.tsx`, their tests and `server/pagesCspReporting.test.ts`.

## 4. `ANALYTICS-clarity-csp` (Tier 2)

**The person:** the founder, who reads funnels to decide what to build. Accept all records nothing, so every analytics-based decision is blind.

**Evidence:**
- The enforced CSP has no Clarity host in `script-src` (`functions/_middleware.ts:180`) or in `connect-src` (`:181`).
- The package loads `https://www.clarity.ms/tag/`, so the browser blocks it.

**Fix:** add Clarity's script and collection hosts to `script-src` and `connect-src`, taken from Microsoft's current Clarity CSP documentation, not guessed. The consent flow stays as the Privacy Policy describes it (`client/src/pages/TrustPrivacy.tsx:54`, `:64`): storage is granted only after Accept all. No legal text changes.

**Proof:**
- On the live site after deploy, Accept all leads to Clarity requests answering 2xx and no CSP violation report.
- Essential only leads to no analytics storage.
- Record whether `VITE_CLARITY_PROJECT_ID` reaches the build (`deploy-pages.yml:91`). If it is empty, report that for the owner. Never put the value in the repo.

**Owns:** `functions/_middleware.ts`, `server/pagesCspReporting.test.ts`, `client/src/lib/clarity.test.ts`.

## 5. `UPLOAD-active-content-check` (Tier 1, security)

**The person:** a referrer opening a stranger's résumé at work. They trust that SkipWait checked it. A macro-enabled Word file renamed `.docx`, or a PDF with JavaScript, passes today.

**Evidence:**
- `server/documentValidation.ts` checks the extension, the declared type and the magic bytes (`:3-20`). A `.docx` only has to be a ZIP (`:6`).
- PDFs are not checked for active content, and `.doc` (OLE) is allowed.
- Both upload paths call it (`server/privateReferralRoutes.ts:346`, `:626`).

**Fix:** in `documentValidation.ts`, with no new dependency:
- Reject a ZIP whose central-directory names include `vbaProject.bin` or `activeX`, or whose `[Content_Types].xml` declares a macro-enabled type.
- Reject a PDF containing `/JavaScript`, `/JS`, `/OpenAction`, `/AA`, `/Launch`, `/EmbeddedFile` or `/RichMedia`. Check the raw bytes, and after inflating `FlateDecode` object streams with the built-in `zlib`, within the existing 10 MB limit and a time cap.
- Decide `.doc` in the PR: rejecting OLE files that contain a `Macros` or `VBA` storage is acceptable; dropping `.doc` is acceptable only with a clear message offering PDF or DOCX.
- The seeker sees one plain sentence: "This file has macros or scripts. Save it as a PDF and upload again."

**Tests:** fixtures for a macro DOCX, a renamed DOCM, a JavaScript PDF, an embedded-file PDF, a clean PDF and a clean DOCX.

**Afterwards:** a read-only count of stored files that would now fail, reported without names, so the owner can decide whether to re-check them.

**Owns:** `server/documentValidation.ts`, `server/documentValidation.test.ts`, new fixtures under `server/fixtures/documents/`.

## Status

- Dec 9 2026 (D-490): registered by Claude Code at the top of the open queue, after `PROCESS-git-stdout-bounds`. Rows 1 and 5 come first.
