# REFER-colleague-invite-signed-out: a colleague opening the company-only colleague invite link sees a generic referrer page with no company on it

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2901.md) · `agent/queue/refer-colleague-invite-signed-out` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer copies "Copy colleague invite link" from the "Bring a colleague at <company>" card on `/referrer-home` and sends it to a colleague. The link is `/referrer?company=<domain>` (no invite code). The colleague opens it on a phone, signed out, and sees "Getting referral requests in your DMs? Send them your SkipWait link." and a black "Preview incoming referral requests" button — no company name and no mention of the colleague who sent it — even though the same page shows "A colleague at <domain> invited you to verify your work email and choose whether to help." as soon as they sign in. The colleague invite link is the "bring a colleague" supply loop (D-538), and the first screen drops its context.

## Evidence (28 Dec 2026, origin/main `ef8f04379`; code read)

- **The link format.** `shared/colleagueInvite.ts:16-20` `colleagueInviteUrl(companyDomain)` → `https://skipwait.me/referrer?company=<domain>` (no invite code); `client/src/components/referrer-home/ColleagueInviteCard.tsx:31` builds it and the card offers "Copy colleague invite link" (`:74`) and "Open company sign-in" (`:77`).
- **Why the signed-out page is generic.** `client/src/pages/goal/referrer/GoalReferrer.tsx:361-367` parses `company` and `invite`, normalises the company with `normalizeAlertDomain` (`:364`) and the code with `/^[A-Za-z0-9_-]{1,64}$/` (`:365`), and sets `signedOutInvite = !isSignedIn && Boolean(safeInviteCompany) && Boolean(safeInviteCode)` (`:367`). A company-only link has `safeInviteCode === ""`, so `signedOutInvite` is false.
- **What renders.** `GoalReferrer.tsx:540-546`: signed out, `GoalOverview` gets `inviteCompany={signedOutInvite ? safeInviteCompany : undefined}` (`:543`), the banner is skipped when `!signedOutInvite` (`:544`), and `ReferralCoverageInviteBanner` renders only when `signedOutInvite` (`:545`). `GoalOverview` (`:92-124`) already has the company branch: "Help at <company>, on your terms." (`:100`), "Verify your work email at <company> to choose whether to help with referral requests there. Passing is private and always okay." (`:101`), next-step label "Verify your work email at <company>" (`:93`, `:109-111`); without it, "Help when the fit feels right." (`:105`) and "Preview incoming referral requests" (`:93`).
- **The signed-in gate already shows the banner for the same link.** `GoalReferrer.tsx:549` passes `inviteCompany={safeInviteCompany || undefined}` and `inviteCode={safeInviteCode || undefined}` to `GoalVerifyGate`; `GoalVerifyGate` (`:127-141`) renders `ReferralCoverageInviteBanner` whenever `inviteCompany` is set (`:135`), and `CoverageInviteBanner.tsx:8-22` takes `inviteCode` optional. So the same `/referrer?company=acme.com` URL shows the banner after sign-in and not before.
- **The existing test pins the gap.** `client/src/pages/referrerGoal.test.tsx:420-456` (D-2200) lists `["a company with no invite", "company=acme.com"]` (`:446`) among the queries that keep the generic signed-out page and asserts no banner and no "Verify your work email at" line (`:453-456`).
- **What already works.** `doorHref = referDoorHref(currentPath)` (`GoalReferrer.tsx:354`) keeps `/referrer?company=acme.com` on the page's own signed-out CTAs; D-2201 (PR #6478, open) keeps a valid company through the shell header links; the signed-in unverified gate shows the banner (`:135`, `:549`).
- **Not covered** (28 Dec 2026, origin/main `ef8f04379`; rows on main and the files of the open pull requests checked): D-2200 (`REFER-coverage-invite-signed-out`) covers company+invite and explicitly keeps company-only links generic; D-2201 (`REFER-colleague-invite-header-return`, open PR #6478) covers the shell header return; D-1340/D-1362/D-1375 cover other return paths; D-538 (`FLYWHEEL-colleague-invite`) built the card and link. No row, packet, decision or open PR names the signed-out colleague invite landing or the `company=acme.com` generic pin.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/referrerGoal.test.tsx`, `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx`, this packet and its row file.

- In `GoalReferrer.tsx`, when `!isSignedIn` and `safeInviteCompany` is valid (`normalizeAlertDomain`, `:364`), regardless of whether an invite code is present:
  - render `ReferralCoverageInviteBanner` (companyDomain=`safeInviteCompany`, inviteCode=`safeInviteCode || undefined`) above the signed-out workspace;
  - pass `inviteCompany={safeInviteCompany}` to `GoalOverview`, so the next step names the company and leads with verifying the work email there;
  - keep the same `doorHref` (`referDoorHref(currentPath)`, `:354`) on every signed-out CTA.
- Keep the generic signed-out page for bare `/referrer`, a company without a dot (`company=acme`), an unsafe company (`company=javascript:alert(1)`), and keep the company+invite path (`company=acme.com&invite=abc123`) unchanged.
- Leave `GoalVerifyGate` (`:549`), the session-storage effect (`:408-410`), the verified overview, the `/refer` door, sign-in and the server untouched. Keep the banner's existing copy and share grid (D-153 wording, D-454 no pressure).
- Red-first tests in `client/src/pages/referrerGoal.test.tsx`: move `company=acme.com` out of the generic list (`:446`) and add a test that signed out `/referrer?company=acme.com` renders the banner naming `acme.com` and a next-step link with href `/refer?returnTo=%2Freferrer%3Fcompany%3Dacme.com`; keep `company=acme&invite=abc123`, `company=javascript:alert(1)&invite=abc123`, `company=acme.com&invite=bad%2Fcode` and bare `/referrer` generic; signed-in unverified still renders the banner once and the verify link `/verify?company=acme.com`; signed-in verified overview unchanged.
- **Not in scope:** no change to `client/src/lib/referrerSignIn.ts` (D-2201/PR #6478 owns it), `AppShell.tsx`, `GoalVerify.tsx`, the server, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no change to the invite link format or `/referrer` sign-in methods.

## 10/10 precheck (D-437)

- **Truth (D-153):** the banner sentence is the existing honest line ("A colleague at <domain> invited you to verify your work email and choose whether to help. Your name and work email stay private.") and the next step names the same company; nothing promises approval or a referral.
- **Any invitee, any device:** the banner and the company-specific next step render at 390x844 and 1280x900 inside the existing card layout, with the existing 44px share/CTA hit areas; the generic page is unchanged when no valid company is present.
- **Accessibility:** the banner is a labelled `section` with readable text; the black commit stays a real link with a clear name; no new control on the page beyond the existing banner whose share grid already carries `aria-label`s.
- **Empty, error, offline:** no fetch is added (the page is prerendered and stays network-free signed out); the banner shows only from URL parameters validated client-side; offline behaves as today.
- **Trust:** an invitee sees which company the link is for and what choosing means before signing in; no invented counts, urgency or pressure (D-454).

## Acceptance

- Red-first pin in `client/src/pages/referrerGoal.test.tsx`: fails before (no banner, generic CTA for `company=acme.com`) and passes after; the existing deep-link rows stay green.
- `pnpm check`, `pnpm vitest run client/src/pages/referrerGoal.test.tsx client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx client/src/pages/goal/referrer/referrerTouchTargets.test.tsx`, `node scripts/design-token-audit.mjs` and required CI on the exact head pass (D-082).
- Live readback after release: signed out, `/referrer?company=<a listed company domain>` at 390x844 and 1280x900 shows the banner naming the company and the company-specific next step, while bare `/referrer` and `company=acme` are unchanged.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `ef8f04379`: `client/src/pages/goal/referrer/GoalReferrer.tsx:92-124,127-141,354,361-367,408-410,540-549`, `client/src/components/referrer/CoverageInviteBanner.tsx:8-22`, `client/src/components/referrer-home/ColleagueInviteCard.tsx:31,74-77`, `shared/colleagueInvite.ts:16-20`, `client/src/pages/referrerGoal.test.tsx:420-456`.
- Related rows and decisions: D-064, D-538, D-2200, D-2201, D-1340, D-1362, D-1375, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-colleague-invite-signed-out: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0af4 — 2026-12-28 — branch agent/queue/refer-colleague-invite-signed-out
