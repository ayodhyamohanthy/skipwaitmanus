# AGENT-ACT-referral-link: an agent acting for a verified referrer under the person's own grant cannot read or manage the person's personal referral link (D-443)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** Decision D-80001 · `agent/queue/agent-act-referral-link` · `syncedTo: D-80001` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer-home` and sees their personal referral link card: the `/fast/<code>` and `/refer/<company>/<alias>` links, a screen name they can choose once, and Pause / Resume controls. An assistant acting for that person under their own grant can do none of it: the four routes are session-only and no `/api/agent/v1/*` route is a referral-link route.

## Evidence (30 Dec 2026, main `2db9c21b76`; code read; live probes)

- **The rule.** `docs/AGENT_READY.md` §2 (D-443): every action a signed-in person can take has an agent path, and an agent never gets more than its user; it acts only inside one person's account and grant. Sibling rows that already give a verified referrer's own profile a grant path: `AGENT-ACT-wall-link` (`GET/PUT /api/agent/v1/wall-link`, D-5000) and `AGENT-ACT-impact-card` (`GET /api/agent/v1/impact-card`, D-9400).
- **The person surface is live.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:457` mounts `GoalReferralLinkPanel` while `REQUEST_INBOX_LINK_ENABLED` is on; `shared/requestInboxLink.ts:16` sets it `true`. `client/src/components/referrer-home/GoalReferralLinkPanel.tsx:57` reads the link, `:69` pauses it, `:75` resumes it, and the screen-name form calls `PUT /api/referrer-fast-track/me/screen-name` (`referralLinkApi.ts:59-62`). The panel shows the link URLs, screen name and pause/resume state; it never accepts, reviews or declines a referral.
- **The person routes are session-only.** `server/privateReferralRoutes.ts` registers `GET /api/referrer-fast-track/me` (`:1578`), `PUT /api/referrer-fast-track/me/screen-name` (`:1595`), `POST /api/referrer-fast-track/me/resume` (`:1615`) and `POST /api/referrer-fast-track/me/deactivate` (`:1630`), each resolving the browser session through `deps.resolveIdentity(req)` and answering `401` without one. The store functions are `getOrCreateReferrerFastTrackLink` (`server/db.ts:2099`), `setReferrerScreenName` (`server/referrerScreenName.ts:89`), `resumeReferrerFastTrackLink` (`server/db.ts:2174`) and `deactivateReferrerFastTrackLink` (`server/db.ts:2204`). Screen-name and resume answer `404` while `REQUEST_INBOX_LINK_ENABLED` is off; screen-name uses `screenNameInputSchema` and `screenNameRefusalFor` (D-089, D-398). The public reads (`GET /api/referrer-fast-track/:linkCode` `:1641`, `GET /api/referrer-fast-track/vanity/:companySlug/:vanityAlias` `:1651`) are not this row.
- **The grant surface has no referral-link route.** `server/seekerAgentRoutes.ts` registers 165 `/api/agent/v1/*` routes and none matches `referrer-fast-track`, `referral-link` or `screen-name`; `shared/seekerAgents.ts` has no referral-link schema; `client/public/llms.txt:69` lists the grant routes and names none for the personal referral link.
- **Live probes, 30 Dec 2026 IST (live API `508e36cb775b568aa1f4b8fca5e9971ddfae661c`), well-formed unknown `swa_…` grant key (64 hex) as Bearer, `Origin: https://skipwait.me` on writes:**

| Call | Answer |
|---|---|
| `GET /api/referrer-fast-track/me` | `401 {"error":"Sign in with your verified company email to create your link"}` |
| `PUT /api/referrer-fast-track/me/screen-name` | `401 {"error":"Sign in with your verified company email to name your link"}` |
| `POST /api/referrer-fast-track/me/resume` | `401 {"error":"Sign in to turn your link back on"}` |
| `POST /api/referrer-fast-track/me/deactivate` | `401 {"error":"Sign in to pause your link"}` |
| `GET /api/agent/v1/referrer-fast-track` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/referral-link` | `404 {"error":"Not found"}` |
| `GET /api/referrer/impact-card` (control) | `401 {"error":"Sign in to view your impact card"}` |
| `GET /api/agent/v1/impact-card` (control) | `401 {"error":"This agent key is not valid"}` |

- **Nothing covers it.** Checked 30 Dec 2026: `docs/plans/rows/`, `docs/decisions/` and the open pull requests name no agent path for the personal referral link or `referrer-fast-track`. `AGENT-ACT-wall-link` (D-5000) covers `/api/wall/referrer-link`; `AGENT-ACT-impact-card` (D-9400) covers `/api/referrer/impact-card`; `AGENT-ACT-referral-share-card` covers an accepted request's seeker win link (`/api/referral-share-cards`); `AGENT-ACT-referrer-search-visibility` covers `/api/referrer-search/visibility`; `AGENT-ACT-connected-assistants` and the approvals queue are separate. The giving card (`/api/giving-card/me`) is named by open PR #6491 and is not this row.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`** — add, behind `deps.enabled()` (404 off), `agentGuard` and a route-level limiter:
  - `GET /api/agent/v1/referral-link` — the grant owner's own referral-link view (any live grant; the same link fields and computed `url`, `vanityUrl`, `suggestedBioCopy` and `screenName` the person's `GET /api/referrer-fast-track/me` returns, always on the grant owner's id; the store's verified-company-email gate answers 403 with the person's sentence);
  - `PUT /api/agent/v1/referral-link/screen-name` — needs the `send` scope; same strict `screenNameInputSchema`, once-from-the-generated-alias rule and `screenNameRefusalFor` 422/409 answers (404 while `REQUEST_INBOX_LINK_ENABLED` is off), answering `{ screenName, renamed }`;
  - `POST /api/agent/v1/referral-link/pause` — needs `send`; same `deactivateReferrerFastTrackLink` store call, answers `{ deactivated }`, idempotent on the store's rules;
  - `POST /api/agent/v1/referral-link/resume` — needs `send`; same `resumeReferrerFastTrackLink` store call (404 while `REQUEST_INBOX_LINK_ENABLED` is off), answers `{ resumed, isActive }`;
  - one audit event per call (`agent.referral_link_read`, `agent.referral_link_screen_name_set`, `agent.referral_link_paused`, `agent.referral_link_resumed`) carrying only the outcome and the renamed/resumed/isActive boolean — never the link code, vanity alias, screen name, company domain, URL or another account's row.
- **`server/seekerAgentDeps.ts`** — add deps wired to the same four store functions (`getOrCreateReferrerFastTrackLink`, `setReferrerScreenName`, `resumeReferrerFastTrackLink`, `deactivateReferrerFastTrackLink`) and the same `REQUEST_INBOX_LINK_ENABLED` switch the person routes use.
- **`shared/seekerAgents.ts`** — strict response and error contracts for the four routes (link view, screen-name body/response and refusals, pause and resume responses) and the unavailable error sentence; no existing schema changes.
- **`server/seekerAgentReferralLink.test.ts`** (new, red first): the owner's own link reads back with the person route's fields on the grant owner's id; screen-name, pause and resume follow the person route's store calls, idempotency, once-only naming and 422/409 refusals; a read-only grant (`lookup`/`draft`) gets 403 on the three writes and 200 on the read; another account's link never appears; `REQUEST_INBOX_LINK_ENABLED` off gives 404 on screen-name and resume; switch off gives 404; an unverified grant owner gets the person route's 403 sentence; a store failure gives the 503 typed sentence; revoked/expired/paused/over-cap grants get the sibling `agentGuard` answers; audit rows never carry the link code, alias, screen name, company domain or URL.
- **`client/public/llms.txt`**, **`client/public/llms-full.txt`** and **`scripts/llmsTxt.test.ts`** — name the four `/api/agent/v1/referral-link*` routes, the verified-referrer scope, the `send` scope on writes, the `REQUEST_INBOX_LINK_ENABLED` rule and that the link code, alias and company stay out of audit; pin the line (with the D-1367/D-9995 parity in `llms-full.txt`).
- **This packet and its row file `docs/plans/rows/80001-AGENT-ACT-referral-link.json`** — row state only; keep the row file in `owns`.

**Not in scope:** the person's `/referrer-home` UI, copy, routes or flags; the public `/api/referrer-fast-track/:linkCode` and vanity reads; `/api/wall/referrer-link`, the impact card, the giving card, share cards or visibility consent; screen-name validation rules; the link code format, vanity alias minting, screen-name policy, company domain derivation or verified-email rule; and anything where an agent would accept, review, decline or speak for the referrer on a referral. No schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-in verified referrer and their agent, desktop and phone:** the agent reads the same link the panel shows and can name, pause or resume the person's own link with the same rules the person has; never another account's link and never more than the person.
- **Empty, error, offline:** a grant owner who has not opened the panel yet gets the same minted link the person's route returns; an unverified owner gets the person route's 403 sentence; flag off answers 404 on screen-name and resume; switch off answers 404; store failure answers 503 with a typed sentence; revoked/expired/paused/over-cap grants answer like the sibling agent routes.
- **Truth (D-153):** the response carries the person route's own fields and computed URLs; nothing claims a change that did not happen; refusals carry the person route's own sentences and codes.
- **Privacy (D-019(e)):** the routes are owner-scoped to the grant owner's id; the audit event carries only the outcome and the renamed/resumed/isActive flag, never the link code, alias, screen name, company domain or URL; no seeker, request, candidate or employee identity is read.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentReferralLink.test.ts` fails before the change and passes after; the focused suites (`server/privateReferralRoutes.integration.test.ts`, `server/referrerFastTrackLinks.test.ts`, `scripts/llmsTxt.test.ts`, the seeker-agent route tests) pass.
- Live after deploy with a live grant for a verified test account: `GET https://skipwait.me/api/agent/v1/referral-link` answers the person's same link shape; `PUT .../screen-name` names the link on the same once-only rule; `POST .../pause` and `.../resume` pause and resume it like the person routes; a read-only grant answers 403 on the three writes; an unknown or revoked grant answers 401 like `/api/agent/v1/me`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-178, D-141, D-089, D-398, D-153, D-437, D-434, D-200, D-085, D-515.
- Code on main `2db9c21b76`: `server/privateReferralRoutes.ts:1578-1658`; `server/db.ts:2099,2174,2204`; `server/referrerScreenName.ts:89`; `server/seekerAgentRoutes.ts` (165 `/api/agent/v1/*` routes, none referral-link); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`; `shared/requestInboxLink.ts:16`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:457`; `client/src/components/referrer-home/GoalReferralLinkPanel.tsx:57,69,75`; `client/src/components/referrer-home/referralLinkApi.ts:46,59-70`; `client/public/llms.txt:69`.
- Live probes 30 Dec 2026 IST (`https://skipwait.me`, live API `508e36cb775b568aa1f4b8fca5e9971ddfae661c`).

## Status

- AGENT-ACT-referral-link: in progress — DeepSeek · zc1230 — 2026-12-30 — branch agent/queue/agent-act-referral-link
- AGENT-ACT-referral-link: done — DeepSeek · 0473 — 2026-12-30 — branch agent/queue/agent-act-referral-link: added GET /api/agent/v1/referral-link (any live grant; the same link fields and computed url/vanityUrl/suggestedBioCopy/screenName as the person's GET /api/referrer-fast-track/me, always on the grant owner's id; the verified-company-email gate answers 403 with the person's sentence), PUT /api/agent/v1/referral-link/screen-name, POST /api/agent/v1/referral-link/pause and POST /api/agent/v1/referral-link/resume (send scope; strict screenNameInputSchema, once-only naming and 422/409 refusals; 404 while REQUEST_INBOX_LINK_ENABLED is off on screen-name and resume; 400 referralLinkInvalid; 503 referralLinkUnavailable), on the same four store functions wired through the new referralLink dep; AGENT_ERROR.referralLink* sentences and strict response schemas in shared/seekerAgents; outcome-only audit events (agent.referral_link_read/_screen_name_set/_paused/_resumed); llms.txt acting sentence + route list + paragraph, llms-full.txt parity (owns adds client/public/llms-full.txt) and llmsTxt.test.ts pins; red-first server/seekerAgentReferralLink.test.ts 19/19, focused suites 239/239, pnpm check, design-token audit, migration lint, deploy-trigger check, row canonical and pnpm build pass on the branch merged with origin/main c3ee34e155 and again 2a10185ad6; required CI, landing and live readback follow.
- AGENT-ACT-referral-link: takeover — DeepSeek · 6d27 — 2026-12-30 — PR #7040 was CONFLICTING with main, so no CI ran on its old head; merged origin/main (06fb173d4e, 3ee5296203, c11138f935) resolving llms.txt, llms-full.txt and server/seekerAgentDeps.ts by keeping both sides (referral-link and radar/referrer-preferences); focused vitest 5 files 190/190 and pnpm check pass on c11138f935; required CI, landing and live readback follow.
