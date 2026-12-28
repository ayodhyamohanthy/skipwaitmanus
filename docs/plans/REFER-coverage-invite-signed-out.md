# REFER-coverage-invite-signed-out: the colleague opening a company-coverage invite link sees a generic referrer page with no company or invitation on it

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2200.md) · `agent/queue/refer-coverage-invite-signed-out` · no dependencies. Implementation needs a separate assignment.

**Human:** An employee gets a company invitation link from a friend who is waiting for a referral at their company: `/referrer?company=sigmoid.com&source=coverage&invite=<code>`. They open it on a phone and see "Getting referral requests in your DMs? Send them your SkipWait link." and a black "Preview incoming referral requests" button — no company name, no mention that a colleague invited them, nothing that connects the page to the link they clicked. The honest line exists in the product ("A colleague at sigmoid.com invited you to verify your work email and choose whether to help.") but appears only after they have signed in. The invitation is the one path a seeker has to pull an employee into a company with no referrer (D-064), and the first screen does not carry it.

## Evidence (28 Dec 2026, origin/main `6138d668d`; live probes at 390x844 and 1280x900 signed out)

- **The link format.** `client/src/components/requests/CoverageInviteSheet.tsx:16-18` `coverageInviteUrl(origin, companyDomain, code)` → `${origin}/referrer?company=<encoded domain>&source=coverage&invite=<encoded code>`; the v2 reward under live `SUPPLY_REWARD_V2_ENABLED = true` (D-473) unlocks 3 extra referral requests when the invited colleague makes their first decision (D-1951, `SUPPLY_REWARD_RULES`).
- **Live demand is one company, Sigmoid.** `GET https://skipwait.me/api/company-demand` → `{"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}`; live `/explore/sigmoid` carries `Request now · goes to Sigmoid employees as they join` and `A few people are asking for a referral at Sigmoid.` (28 Dec 2026).
- **The signed-out landing on live** (`https://skipwait.me/referrer?company=sigmoid.com&source=coverage&invite=AbC123test`, Playwright Chromium, signed out, no stored consent/storage): `data-skipwait-screen="referrer-sign-in"`; h1 "Getting referral requests in your DMs? Send them your SkipWait link."; `document.body.innerText` matches `/sigmoid/i` 0, `/colleague/i` 0, `/invited/i` 0; `section[aria-label^="Strengthen private coverage"]` count 0; "Preview incoming referral requests" count 1; the black commit link is `/refer?returnTo=%2Freferrer%3Fcompany%3Dsigmoid.com%26source%3Dcoverage%26invite%3DAbC123test`; header `Sign in` is `/refer?returnTo=%2Freferrer%3Fcompany%3Dsigmoid.com%26invite%3DAbC123test`; `Set up as a referrer` keeps `source=coverage`. Same text and links at 390x844 and 1280x900.
- **Why.** `client/src/pages/goal/referrer/GoalReferrer.tsx:527` renders the signed-out branch as `<GoalOverview nextHref={doorHref} />`; `GoalOverview` (`:92-114`) is "Help when the fit feels right." + the black commit "Preview incoming referral requests" (`:100`) + three generic bullets; the page h1 is `REFERRAL_DESK_PITCH` (`:542`, `shared/referralDesk.ts`). The URL is parsed at `:351-355` (`inviteCompany`, `inviteCode`, `safeInviteCompany = normalizeAlertDomain(inviteCompany)`, `safeInviteCode`), but `inviteCompany`/`inviteCode` reach only `GoalVerifyGate` at `:530`; the session-storage effect `:394-398` also runs only when `isSignedIn && access.status === "unverified"`.
- **The banner exists but mounts only after sign-in.** `client/src/components/referrer/CoverageInviteBanner.tsx:8-22` renders `<section aria-label="Strengthen private coverage at <domain>">` with "Strengthen private coverage" and "A colleague at **<domain>** invited you to verify your work email and choose whether to help. Your name and work email stay private." plus the share grid. `GoalVerifyGate` (`GoalReferrer.tsx:116-131`) renders it at `:125`, and the page returns that gate only for a signed-in account with `access.status === "unverified"` (`:530`).
- **What already works (the gap is the first screen only).** `doorHref = referDoorHref(currentPath)` (`GoalReferrer.tsx:344`) keeps the full `/referrer?company=...&source=coverage&invite=...` on the signed-out CTAs; `referrerDoorReturnTo` (`client/src/lib/referrerSignIn.ts:180-194`) keeps company + invite on the header links (`source` is dropped and is read nowhere in `client/src`, `shared/` or `server/`); after sign-in the unverified gate shows the banner (`:125`).
- **Not covered** (28 Dec 2026, origin/main `6138d668d`; rows on main and the files of the open pull requests checked): the coverage-invite work already landed is the sender (D-1004), the signed-in code loss (D-1002), the OTP drop (D-990), header returns (D-1340, D-1362), the sender's terms copy (D-1951, in progress, PR #6462) and the seeker-side join notice (`JOIN-coverage-notice`, PR #6451). No row, packet, decision or open PR names the signed-out coverage-invite landing or the signed-out `/referrer` h1/CTA for an invite link.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx`, `client/src/pages/referrerGoal.test.tsx`, this packet and its row file.

- In `GoalReferrer.tsx`, when `!isSignedIn` and the URL carries a valid `company` (`safeInviteCompany = normalizeAlertDomain(inviteCompany)`, `:354`) and a valid `invite` (`safeInviteCode`, `:355`):
  - render `ReferralCoverageInviteBanner` (companyDomain=`safeInviteCompany`, inviteCode=`safeInviteCode`) above the signed-out workspace;
  - make the signed-out next step speak to the invitation — name the company and lead with verifying the work email at that company, instead of the generic "Preview incoming referral requests";
  - keep the same `doorHref` (`referDoorHref(currentPath)`, `:344`) on every signed-out CTA (and the header "Set up as a referrer" link), so company and invite survive `/refer` and sign-in unchanged.
- When the URL has no valid company + invite (bare `/referrer`, `company=acme` with no dot, a code failing `^[A-Za-z0-9_-]{1,64}$`, or an unsafe value), keep today's signed-out page exactly: "Help when the fit feels right.", "Preview incoming referral requests" and the existing deep-link candidates in `referrerGoal.test.tsx:75-101` (the `company=acme&invite=abc123` row stays generic because `normalizeAlertDomain("acme")` is null).
- Leave `GoalVerifyGate` (`:530`), the session-storage effect (`:394-398`), the verified overview, the `/refer` door, sign-in and the server untouched. Keep the banner's existing copy and share grid (D-153 wording, D-454 no pressure).
- Red-first tests (a new `client/src/pages/goal/referrer/` case or additions to `referrerGoal.test.tsx`): signed out with `company=acme.com&invite=abc123` renders the banner sentence naming `acme.com` and a next-step link with href `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc123`; `company=javascript:alert(1)&invite=abc123`, `company=acme.com&invite=bad%2Fcode` and bare `/referrer` render no banner and the generic copy; signed-in unverified still renders the banner once; signed-in verified overview unchanged.
- **Not in scope:** no change to the server, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no change to the invite link format or `/referrer` sign-in methods.

## 10/10 precheck (D-437)

- **Truth (D-153):** the banner sentence is the existing honest line ("A colleague at <domain> invited you to verify your work email and choose whether to help. Your name and work email stay private.") and the next step names the same company; nothing promises approval or a referral.
- **Any invitee, any device:** the banner and the company-specific next step render at 390x844 and 1280x900, inside the existing card layout, with the existing 44px share/CTA hit areas; the generic page is unchanged when no valid invite is present.
- **Accessibility:** the banner is a labelled `section` with readable text; the black commit stays a real link with a clear name; no new control on the page beyond the existing banner whose share grid already carries `aria-label`s.
- **Empty, error, offline:** no fetch is added (the page is prerendered and stays network-free signed out); the banner shows only from URL parameters validated client-side; offline behaves as today.
- **Trust:** an invitee sees who invited them, to which company, and what choosing means before signing in; no invented counts, urgency or pressure (D-454).

## Acceptance

- Red-first pin in `client/src/pages/referrerGoal.test.tsx` (or a new signed-out invite test file): fails before (banner absent, generic CTA) and passes after; the existing deep-link rows stay green.
- `pnpm check`, `pnpm vitest run client/src/pages/referrerGoal.test.tsx client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx client/src/pages/goal/referrer/referrerTouchTargets.test.tsx`, `node scripts/design-token-audit.mjs` and required CI on the exact head pass (D-082).
- Live readback after release: signed out, `/referrer?company=sigmoid.com&source=coverage&invite=<a real active code>` at 390x844 and 1280x900 shows the banner naming `sigmoid.com` and the invite next step, while bare `/referrer` is unchanged.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `6138d668d`: `client/src/pages/goal/referrer/GoalReferrer.tsx:92-131,344,351-355,394-398,527,530,542`, `client/src/components/referrer/CoverageInviteBanner.tsx:8-22`, `client/src/components/requests/CoverageInviteSheet.tsx:16-18`, `client/src/lib/referrerSignIn.ts:180-194`, `shared/referralDesk.ts`.
- Live probes 28 Dec 2026: `GET https://skipwait.me/api/company-demand`, `/explore/sigmoid`, and signed-out Playwright loads of `/referrer?company=sigmoid.com&source=coverage&invite=AbC123test` at 390x844 and 1280x900.
- Related rows and decisions: D-064, D-1004, D-1002, D-990, D-973, D-1340, D-1362, D-1951, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-coverage-invite-signed-out: registered — DeepSeek V4.1 Flash · 9a1b — 2026-12-28 — branch docs/ceo-review-refer-coverage-invite-signed-out-20261228
