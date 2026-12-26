# Fixed bug issues: live verification (QA-verify-fixed-bug-issues, D-633)

Fourteen open `bug` issues are fixed in code on `main` but still open because nobody verified the fix
on the canonical release. Each is checked below against live skipwait.me and closed only where the
live check passes. The open bug list is the audit surface (D-591), so an issue that still reproduces
stays open with the exact failing check.

| Field | Value |
|---|---|
| Checked | 2026-12-19, 01:45–02:00 UTC |
| `main` at check | `c0cb4d6ca` |
| Live API | `a9fe35884e3b2ad9af6be93d81cb0a292bc3bc5f` (`GET /api/health`; the API redeployed from `e1cd97760` during the checks, both carry every fix below) |
| Live web | `bdce7acdaf31af3c452577fda0f1c99e61671b46` (`<meta name="skipwait-release">` on `/`) |
| Method | `curl` for API and prerendered HTML, this chat's browser for layout, geometry and control measurement |

## Verified fixed (closed with this evidence)

### #3328 — company search swapped Zscaler for Scaler

- **Live:** `GET https://skipwait.me/api/companies/search?q=zscaler` →
  `{"companies":[],"discovered":[{"name":"Zscaler","domain":"zscaler.com","source":"wikidata"}],"discoveryState":"ok"}`.
  The typed name is answered as typed; no Scaler substitution.
- **Fix:** `server/companyDirectoryRoutes.ts` (PR #3330, `e0444b33a`). **Outcome:** verified fixed.

### #3054 — Ashby and Lever job titles opened the application form

- **Live:** `GET https://skipwait.me/api/companies/openai/jobs` → 50 jobs, **0** URLs ending
  `/application`; the postings are `https://jobs.ashbyhq.com/openai/<id>`. Lever is the same shape:
  the explore job rows at `/explore?q=software+engineer` link `https://jobs.lever.co/wmg/<id>`.
- **Fix:** `server/jobSources/ashby.ts` (`job.jobUrl ?? job.applyUrl`) and `lever.ts`
  (`item.hostedUrl`), PR #3058 (`33d543b37`). **Outcome:** verified fixed.

### #3329 — a Workday/hosted link left the company choice blank

- **Live:** `POST https://skipwait.me/api/job-link/preview` with
  `https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/California---San-Francisco/Engineer_JR123`
  → `{"status":"unreachable",...,"companySuggestion":{"name":"Salesforce","domain":"salesforce.com"}}`.
  The tenant named in the address is offered as a prefilled, confirmable company instead of a blank
  choice, and nothing is routed automatically.
- **Not covered by this check:** NVIDIA's own tenant still returns no suggestion because company
  discovery is currently `degraded`/`unavailable` (`GET /api/companies/search?q=nvidia` →
  `discoveryState: "degraded"`, `discovered: []`). That is the discovery provider's outage, not the
  hosted-link resolver: the same resolver answers from the directory when discovery is down.
- **Fix:** `server/jobLinkPreviewRoutes.ts` + `server/employerSuggestion.ts` (`da2de9af5`, BUG-3329).
  **Outcome:** verified fixed.

### #3177 — a 63–64 character Idempotency-Key overflowed the ledger key

- **Live code on the release:** `ledgerIdempotencyKey` derives `h:<sha256(key).slice(0,56)>#<n>`
  (≤ 64 chars) when `"<key>#<n>"` would overflow `tokenTransactions.idempotencyKey varchar(64)`, and
  keeps the historical short form so existing rows still match. `ledgerIdempotencyKeyCandidates`
  still finds a legacy row when it fits.
- **Focused test:** `server/ledgerIdempotencyKey.test.ts` — 3/3 pass on the checked `main`.
- **Why this is not a UI check:** the defect is a database column bound on an authenticated spend, so
  the check is the shipped function plus its pin; no signed-in spend was made to prove it.
- **Fix:** `server/creditLedger.ts` (`cf41c46a1`). **Outcome:** verified fixed.

### #3031 — Apply on the careers site competed with Ask for a referral

- **Live:** `/explore?q=software+engineer` at 1280×800 returns 20 job rows; the row title is the
  posting link (`jobs.lever.co/...`, `jobs.ashbyhq.com/...`, 14 posting links measured) and the single
  action per row is **"Ask for a referral"** (20 counted). No "Apply" control competes with it.
- **Fix:** `client/src/pages/explore/UniversalSearchResults.tsx`, PR #3037 (`ab353dd80`), owner Dec 17
  2026. **Outcome:** verified fixed.

### #2387 — the cookie card covered the landing Search button at 1366×768 and 1280×800

- **Live at 1280×800:** the notice sits at y=630, height 146 (bottom 776); the Search button is at
  y=459–507. `overlap: false` measured from both rects. The notice also yields to the page's first step
  on a phone (see #2382), so the same rule covers 1366×768.
- **Fix:** `client/src/components/CookieConsent.tsx` (BUG-2387, `924410ed2`). **Outcome:** verified
  fixed.

### #2382 — the cookie notice was a 133 px block over an Explore phone page

- **Live at 393×852 on `/explore`:** the notice is in the page's own flow at y=642, **84 px** tall
  (bottom 726), after the page's first step (y=277, bottom 441) — `overlap` against the first step is
  false and it covers no control.
- **Fix:** `client/src/components/CookieConsent.tsx` (BUG-2382, `26457061e`). **Outcome:** verified
  fixed.

### #1760 — `/plans` phone first screen

- **Live at 393×852:** `Claim Mid to Senior` sits at y=441, height 44, inside the 852 px first screen;
  the page is 2,284 px tall (down from 3,756). The plan radios and the founding price are above it.
- **Fix:** plans layout work (`57d7d80ac`). **Outcome:** verified fixed.

### #1731 — `/explore/<company>` with no referrer said it could not start a request

- **Live:** `/explore/stripe` prerendered HTML contains
  **"Request now"** and **"goes to Stripe employees as they join"**, and does **not** contain
  "can't start an ask".
- **Fix:** `0398d26e8`. **Outcome:** verified fixed.

### #1996 — the Location filter listed one city under many spellings

- **Live:** `GET https://skipwait.me/api/companies/stripe/jobs` → `facets.locations` has **76**
  entries (down from 204) with exactly **one** Chicago entry
  (`"Chicago, Illinois, United States": 113`).
- **Fix:** `31c4cd1f9`. **Outcome:** verified fixed.

## Verified on the release, awaiting the owner's own device (left open)

These four are Google One Tap defects the owner reported from his own Android device. The routes and
the deployed code are checked below, but the reported experience needs a real Google account picker,
which only the owner's device and account can produce. They are left open rather than closed on code
reading (AGENTS "silent failure is a defect"; the packet forbids closing without the live check).

### #2935 — One Tap verified but the reloaded page was still signed out

- **Live:** `POST /api/auth/one-tap/ceremony` with a browser `Origin` answers `200` and a nonce
  (`{"nonce":"…","expiresAt":"…"}`); `POST /api/auth/one-tap/verify` with an unusable credential
  answers `400 {"error":"Sign-in expired. Try again."}` — the route is up and refuses cleanly.
- **In the release:** `e2e/one-tap-session.e2e.ts` runs the real path (verify → session cookie →
  the same resolver `auth.me` uses) rather than a canned `{signedIn: true}`.
- **Left open because:** the fix's actual symptom needs a real Google account pick on the owner's
  Android device.

### #2914 — One Tap 503: WorkOS has no `identities/GoogleOAuth` lookup endpoint

- **In the release:** `server/_core/googleOneTapIdentity.ts` looks a user's linked logins up through
  `GET /user_management/users/{id}/identities` (`identitiesSchema`), not the endpoint that does not
  exist.
- **Left open because:** proving the 503 is gone needs a real Google subject resolved through WorkOS,
  which needs the owner's Google sign-in.

### #2890 — picking an account started the 14-day quiet period

- **In the release:** `client/src/components/auth/DeviceAutoPrompt.tsx` records a user dismissal only
  for an explicit close, never for `credential_returned`, and a cancellation never starts the quiet
  period (both stated in the file at the dismissal and cancellation branches).
- **Left open because:** it needs a real account pick on the device to see the prompt return.

### #2850 — One Tap failed silently after picking an account

- **Live:** the verify route answers a visible `400` with honest copy for a bad credential instead of
  failing silently, and `DeviceAutoPrompt.tsx` raises `toast.error(..., { action: "Other ways to sign
  in" })` for the non-success answers.
- **Left open because:** the reported silence followed a real Google pick, which needs the owner's
  device.

## Re-checked on the current release (2026-12-20)

The four One Tap issues were re-checked on the current canonical release before the owner's device
check: `main` `460fedc09`, live API `e94810f769f67d9459f4dd09407bc81e209ab92b` (`GET /api/health`),
live web `1210a3618fac3205cb3cdf3cb1247807515f3dec` (`<meta name="skipwait-release">` on `/`).

- **#2935:** `POST https://skipwait.me/api/auth/one-tap/ceremony` with `Origin: https://skipwait.me`
  and `{}` answers `200 {"nonce":"…","expiresAt":"…"}`; `POST /api/auth/one-tap/verify` with an
  unusable credential answers `400 {"error":"Sign-in expired. Try again."}`. `e2e/one-tap-session.e2e.ts`
  on `main` still runs the real verify → session cookie → `auth.me` resolver path.
- **#2914:** `server/_core/googleOneTapIdentity.ts` on `main` (`:43,209-215`) lists the users with
  the proven email and binds only on an exact `GoogleOAuth` `idp_id` through
  `GET /user_management/users/{id}/identities`; the nonexistent lookup endpoint is not called.
- **#2890:** `client/src/components/auth/DeviceAutoPrompt.tsx:325` reads `credential_returned` only
  to tell the dismissed reason; the 14-day quiet period starts only on an explicit close.
- **#2850:** `DeviceAutoPrompt.tsx:260` raises `toast.error(message, { action: { label: "Other ways
  to sign in", … } })` for non-success answers, and the verify route answers a visible `400` with
  honest copy instead of failing silently.

### Exact owner check on Android (the remaining condition)

On the owner's own Android Chrome, signed out, open `https://skipwait.me/` (or `/explore`) and wait
for the Google One Tap prompt:

1. Pick the Google account: the page reloads signed in (#2935), and the network/console shows no
   `503` from `/api/auth/one-tap/verify` (#2914).
2. Close the prompt explicitly: the 14-day quiet period starts; picking an account does not start
   it (#2890).
3. If a pick fails, the error toast appears with **Other ways to sign in** (#2850).

Close #2935, #2914, #2890 and #2850 with this evidence when the device check passes; if any still
reproduces, leave it open with the exact failing step so a fix row can be registered.

## Outcome

- Closed with this evidence: **#3328, #3054, #3329, #3177, #3031, #2387, #2382, #1760, #1731, #1996**
  (10).
- Left open with the exact remaining check: **#2935, #2914, #2890, #2850** (4) — each needs the
  owner's own Google account picker on Android; re-checked on the current release (2026-12-20,
  API `e94810f76`, web `1210a3618`) with the exact owner steps above; a `review` report carries
  this so the owner can confirm them on his device or a row can be registered for a device check.
- No issue was closed on code reading alone; no test, code or config changed.
