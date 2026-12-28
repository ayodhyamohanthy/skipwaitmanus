# REFER-referral-proof-referrer-view: the shared /referral-proof page is seeker-only for a referrer

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6600.md) · `agent/queue/refer-referral-proof-referrer-view` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens `/referral-proof` from the accepted conversation's "Share proof" link. The list shows their own "You referred" item, but the header says "A proof link shows a verified employee at the company referred you for a role", the empty state says "When a verified employee accepts your referral request, the referral appears here", and the page's one black commit "My referrals" goes to `/requests` — the seeker's "Get your referral requests answered." page, which is empty for a referrer.

## Evidence (28 Dec 2026, origin/main `787956e29`; code read and a vitest probe on the real `GoalReferralProof`)

- **The page is shared and knows the role per item.** `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:66` renders `item.yourRole === "referrer" ? "You referred" : "You were referred"`, and `:239` says "Once a verified employee accepts your request — or you accept someone's request — you can create a proof link here." The server returns both roles' items (`GET /api/referral-proof`, D-556/D-558/D-569).
- **The header is seeker-only.** `:179`: "A proof link shows a verified employee at the company referred you for a role. Both of you must agree before it works, and either of you can revoke it." A referrer is the verified employee who referred, not the person referred.
- **The empty-state next step is seeker-only.** `:232`: "When a verified employee accepts your referral request, the referral appears here and you can share proof of it." A referrer's referral appears when they accept a request.
- **The page's one black commit goes to the seeker's page.** `:217` (error state) and `:234` (ready state) render `<GoalButton variant="primary" asChild><Link href="/requests">My referrals</Link></GoalButton>`. `/requests` renders `MyRequestsView` (`client/src/pages/MyRequests.tsx:157` "Get your referral requests answered."), the viewer's own sent asks; with none it prints "No referral requests yet. / Pick a company, find a verified referrer, and write a referral request." and an "Explore companies" button (`:449`). A referrer's requests live at `/queue` (Referral queue) or `/inbox` (My Company Inbox), not `/requests`.
- **How a referrer reaches it.** `client/src/pages/conversation/ReferrerConversation.tsx:509` renders `Share proof` → `/referral-proof` on an accepted conversation; the account menu also links it (D-481/ENTRY-live-pages).
- **Probe (28 Dec 2026, origin/main `787956e29`, temporary vitest file, 1/1 passed):** `GoalReferralProof` with `GET /api/referral-proof` → one item `{ requestId: 41, companyName: "Cedar Labs", roleTitle: "Platform Engineer", referralStage: "referred", referralAt: "2026-12-17T12:00:00.000Z", yourRole: "referrer", link: null }`: the item shows "You referred", the header shows "referred you for a role", and the primary link "My referrals" has `href="/requests"`.
- **The pinned test only covers the seeker role.** `client/src/pages/goal/referral-proof/referralProof.test.tsx:28` fixes `yourRole: "seeker"`; no test renders a `yourRole: "referrer"` item or asserts the next-step destination.
- **Not covered** (28 Dec 2026, origin/main `787956e29`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open PR names the `/referral-proof` referrer copy or the `/requests` destination. `REFERRAL-proof-link` (row 1044) built the page; `ENTRY-live-pages` (row 1315) added the entry links; `SHELL-signin-cta-return` (D-1349) fixed the signed-out Sign in return; `ALERTS-referrer-status-destination` (D-6000) is the `/alerts` destination; `REFER-verified-history-share-link-target` (D-4701) is the `/verified-history` share link target; open PRs #6641, #6636, #6632, #6625, #6617, #6614, #6613, #6607, #6557, #6545, #6539, #6538, #6532, #6529, #6523, #6522, #6521, #6519, #6508, #6504, #6501, #6500, #6497, #6491, #6487, #6482, #6479, #6476, #6473, #6472, #6468, #6458, #6450, #6449, #6439, #6437, #6436, #6430, #6428, #6426 touch none of these files for this defect.

## What to build (`owns`)

`client/src/pages/goal/referral-proof/GoalReferralProof.tsx`, `client/src/pages/goal/referral-proof/referralProof.test.tsx`, this packet and its row file.

- In `GoalReferralProof.tsx`, derive the viewer's role — from the list's `yourRole` when items exist, and from the referrer-access verdict (`useReferrerAccess`) when the list is empty or failed — and use it for the header sentence (referrer: "A proof link shows that you, a verified employee at the company, referred someone for a role." or equivalent), the empty-state next-step reason (referrer: "When you accept a referral request, the referral appears here and you can share proof of it."), and the primary "My referrals" link (`/queue` for a referrer, `/requests` for a seeker; the loading state's "Search jobs" link may stay `/explore` or follow the role).
- Keep the seeker view, the proof-link create/consent/revoke/copy flows, the public `/proof/:token` page, the signed-out Sign in return and every label otherwise unchanged.
- Red-first tests in `client/src/pages/goal/referral-proof/referralProof.test.tsx`: a `yourRole: "referrer"` item renders "You referred", the referrer header sentence and a "My referrals" link to `/queue` (fails before: header says "referred you" and href is `/requests`); a seeker item keeps the seeker copy and `/requests`; the empty and error states follow the viewer's role; the existing signed-out, create, consent, revoke and public-page cases stay green.
- **Not in scope:** no change to the API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the referrer reads their own role and the next step opens their own queue; the seeker view is unchanged.
- **Any referrer, any device:** 390, 320 and 1280 on `/referral-proof` with a referrer item, an empty list and a failed load; the existing layout and controls are unchanged.
- **Accessibility and phone rules:** copy-only change plus one link destination; the existing buttons and targets keep their phone boxes.
- **Empty, error, offline:** the empty, error, loading, signed-out and offline states follow the viewer's role and stay truthful.

## Acceptance

- Red-first pins in `client/src/pages/goal/referral-proof/referralProof.test.tsx`: fail before (referrer item shows "referred you" and `href="/requests"`) and pass after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/referral-proof/referralProof.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/referral-proof` with a referrer item: the header names the referrer's role, the item shows "You referred", and "My referrals" opens `/queue`; with a seeker item the seeker copy and `/requests` stay; 0 horizontal overflow.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `787956e29`: `client/src/pages/goal/referral-proof/GoalReferralProof.tsx:66,179,203,217,232,234,239`; `client/src/pages/conversation/ReferrerConversation.tsx:509`; `client/src/pages/MyRequests.tsx:157,449`; `client/src/pages/goal/referral-proof/referralProof.test.tsx:28`.
- Vitest probe: real `GoalReferralProof` with a `yourRole: "referrer"` item, 28 Dec 2026.
- Related rows: D-556, D-558, D-569, D-6000, D-1349, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-referral-proof-referrer-view: in progress — DeepSeek V4.1 Flash 1214 · ea14 — 2026-12-28 — branch agent/queue/refer-referral-proof-referrer-view
- REFER-referral-proof-referrer-view: verify re-sync — ZCode DeepSeek · 18b2 — 2026-12-29 — branch agent/architect/refer-referral-proof-referrer-view; merged PR #6664 (`a99662ea5`): `referralProof.test.tsx` 12/12 on the merged tree, PR checks 18 pass; local Vite+Playwright readback at 1280x900 and 390x844 with mocked API: referrer item shows the referrer header, "You referred", My referrals → /queue; seeker item keeps seeker copy and /requests; referrer empty/error states follow the role; 0 horizontal overflow. REMAINING LIVE LEG: https://skipwait.me (web meta and `/api/health` commitSha) is `c9ebfc765`, older than the merge — live readback still shows the old seeker-only referrer view (headerOk false, My referrals /requests); Deploy API `resolve-target` fails (90s walk budget after 8/25 candidates; runs 52360066219, 52359170828, 52358800472) and the web targets the live API commit, so this leg waits on the held release catch-up (D-212) until live web/API is >= `a99662ea5`. Row left `todo`, branch moved to fresh carrier `agent/queue/refer-referral-proof-referrer-view-20261228`; next session: readback at 390/1280 on live, then mark done — no rebuild.
- REFER-referral-proof-referrer-view: done — a99662ea5 — ZCode DeepSeek · 18b2 — 2026-12-29 — branch agent/queue/refer-referral-proof-referrer-view-20261228; live readback on https://skipwait.me (web meta and `/api/health` commitSha `a04e8ce6e`, contains merge `a99662ea5`) at 1280x900 and 390x844 with mocked API: referrer item shows "A proof link shows that you, a verified employee at the company, referred someone for a role.", "You referred", My referrals → /queue; seeker item keeps seeker copy and `/requests`; referrer empty/error states follow the role; 0 horizontal overflow; merged-PR `referralProof.test.tsx` 12/12; row status done.
