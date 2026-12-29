# ASK-company-door-foreign-link: a `/start` job link from one company fills another company's ask drawer and blocks Send

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-43000.md) · `agent/queue/ask-company-door-foreign-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker pastes a job link on `/start` ("Paste the job link. We match it privately to the company."), presses Continue, and within the hour opens another company's page and taps "Ask for a referral". The drawer opens with the earlier company's Greenhouse/Lever/Ashby/Workday link already in Job link, then reads "This posting looks like Cloudflare’s, not Stripe’s." and Sign in and send is disabled until the seeker clears the field by hand.

## Evidence (30 Dec 2026, origin/main `c4deab5c30`; live reads on https://skipwait.me at deploy `e7f576759b`; code read)

- **The live repro.** Signed out at 390 on `https://skipwait.me`: with `skipwait-pwa-referral-draft` = `{"name":"Candidate","targetUrl":"https://boards.greenhouse.io/cloudflare/jobs/8212060?gh_jid=8212060","updatedAt":<now>}` and `bridge-company-confirmation` = `{"canonicalUrl":"<the same URL>","confirmedDomain":"cloudflare.com"}` in the device store (what `GoalStart.begin` writes on Continue, `client/src/pages/goal/start/GoalStart.tsx:152-153`), opening `/explore/stripe` and tapping **Ask for a referral** fills **Job link** with the Cloudflare URL; after the preview resolves the drawer shows **"This posting looks like Cloudflare’s, not Stripe’s."** under Job link and beside the button, and **Sign in and send** is `aria-disabled="true"`. On `/explore/google` the same drawer read "…not Google’s". An empty field on the same page (without the draft) leaves Send enabled.
- **Why.** The fill effect is `if (window.location.pathname !== "/ask" && !(company && jobLinkFitsCompany(startHandoff.targetUrl, company.domains))) return;` followed by `setUrl(current => current || startHandoff.targetUrl)` (`client/src/pages/explore/useAskComposer.tsx:602-606`). `jobLinkFitsCompany` (`shared/referralUrl.ts:124-128`) returns true for the company's own domains **or any host in `HOSTED_JOB_PLATFORMS`** (`:105-109`), so a Greenhouse/Lever/Ashby/Workday link fits every company. The hand-off is read once per mount (`readStartHandoff`, `:178-195`, `useState(() => readStartHandoff())` at `:494`), fresh for `ASK_PREFILL_TTL_MS` = 1 hour (`client/src/lib/askPrefillTtl.ts:2`), bound to `bridge-company-confirmation`, cleared only on send (`:1063`). With `JOB_LINK_PREFILL_ENABLED = true` (`client/src/pages/explore/jobLinkPrefill.ts:14`), the company door (`CompanyAskDrawer.tsx:26`, `{ companyDoor: true }`) computes `previewMismatch` at `useAskComposer.tsx:710`, `jobLinkBlocked` at `:713` and blocks Send at `:769` with `jobLinkMismatch` (`client/src/pages/explore/jobLinkPrefill.ts:69-75`). The `/explore` job-card drawer (`ExploreAskDrawer.tsx:30`) fills the same way but does not block, since the mismatch block is company-door only.
- **The rule already exists for a typed link (D-094 item 2).** `client/src/pages/Ask.tsx:96-106`: with the switch on, only a company's own domains match locally, and a hosted link takes its company only from a safe preview domain a directory company owns ("and otherwise from none"), using `domainBelongsToCompany` and `isSafePreview` (`jobLinkPrefill.ts:48-58`). The `/start` hand-off still calls `jobLinkFitsCompany` directly.
- **Why a test never caught it.** `client/src/pages/ask.startHandoff.test.tsx` renders `/ask` (where the unconditional fill is right); the company-door tests (`client/src/pages/explore/jobLinkPrefill.test.tsx:285-403`) type or fill the link into the drawer themselves and never write a `/start` draft into storage.
- **Not covered** (30 Dec 2026, origin/main `c4deab5c30`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' changed files checked): no row, packet, decision or open PR names the `/start` hand-off on a company door, a foreign hosted link in the drawer, or `jobLinkFitsCompany` in the hand-off effect. `START-fresh-link-wins` (D-1146) is precedence on `/ask`; `ASK-fresh-link-wins` is an older `/ask` prefill on `/explore`; `D-094-ai-in-ui.job-link` (row 0725) is the switch, the line and the block for a link the seeker pasted; `ASK-unresolved-link-company` (D-781) is the company-less reasons hand-off.
- **Not tested:** no signed-in account was used; the `/ask` side was read from code and existing tests only.

## What to build (`owns`)

`client/src/pages/explore/useAskComposer.tsx`, `client/src/pages/explore/jobLinkPrefill.test.tsx`, `client/src/pages/ask.startHandoff.test.tsx`, this packet and its row file.

- **`useAskComposer.tsx` — the `/start` hand-off effect (`:602-606`):** on any surface with a resolved company (company door and `/explore` job-card drawer), fill the still-empty link only when the link belongs to that company by the D-094 item 2 rule: the link's host is the company's own domain (`domainBelongsToCompany(linkHost(url), company.domains)`), or the preview is usable and safe (`isSafePreview`) and its `companyDomain` belongs to the company (`domainBelongsToCompany(preview.companyDomain, company.domains)`). While the preview cannot place the link (pending, unreachable, ambiguous) leave the field empty rather than filling a foreign posting. On `/ask` (no company) keep today's fill. Keep the precedence, binding, one-hour freshness, cleanup and the hand-off itself intact so `/ask` after Continue still carries the pasted link.
- **Red-first tests:**
  - `client/src/pages/explore/jobLinkPrefill.test.tsx`: a company door for Wipro with a fresh bound `/start` draft for `https://boards.greenhouse.io/cloudflare/jobs/8212060?gh_jid=8212060` and a preview naming `cloudflare.com` leaves Job link empty and **Sign in and send** enabled (fails before: the field holds the Cloudflare link, the mismatch line shows, Send is blocked); a `/start` draft whose preview names `wipro.com` fills the field; a `/start` draft on `https://careers.wipro.com/jobs/1234567-product-designer` (own domain) fills the field; stale, unbound and mismatched drafts behave as today.
  - `client/src/pages/ask.startHandoff.test.tsx`: the existing `/ask` pins stay green (the hand-off still fills on `/ask` and through the sign-in return).
- **Not in scope:** no change to `jobLinkFitsCompany` (right for a pasted link; the server is the authority), no change to the mismatch block, API routing, response shapes, server rules, catalogue, copy elsewhere, switch, schema, migration, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **A seeker who pastes a job link on `/start` and then opens another company's page:** the drawer's Job link is empty (never another company's posting), Send is not blocked, and `/ask` after Continue still carries the link they pasted.
- **Truth (D-153):** the field never shows a posting that belongs to another company; a hosted link fills the door only when the preview names the door company.
- **Failure and empty states:** preview pending, unreachable or ambiguous leaves the door's link empty and Send as today; offline and storage-blocked paths unchanged.
- **Privacy and identity:** same storage keys, TTL and binding; no new data sent.
- **Reversible:** client-only; no server rule changes.

## Acceptance

- Red-first pins fail before the change (foreign `/start` link fills the drawer and blocks Send) and pass after; focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, scope check and `pnpm build` pass; 1280 and 390 captures recorded on the row.
- Live readback after release: with the draft above in the device store, `/explore/stripe`'s drawer Job link is empty and **Sign in and send** is enabled; `/ask` still shows the hand-off link; a `/start` draft whose preview names the door company fills the door.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 30 Dec 2026 on https://skipwait.me (API/web `e7f576759b`): `/explore/stripe` and `/explore/google` at 390 signed out; localStorage keys `skipwait-pwa-referral-draft`, `bridge-company-confirmation`, `skipwait-ask-prefill`, `skipwait:preferred-location`.
- Code on main `c4deab5c30`: `client/src/pages/explore/useAskComposer.tsx:178-195,494,565-606,710-714,769,920-935,1063`; `client/src/pages/explore/jobLinkPrefill.ts:14,48-58,69-75`; `shared/referralUrl.ts:105-109,124-128`; `client/src/pages/Ask.tsx:96-106`; `client/src/pages/explore/CompanyAskDrawer.tsx:26`; `client/src/pages/explore/ExploreAskDrawer.tsx:30`; `client/src/pages/goal/start/GoalStart.tsx:146-166`; `client/src/lib/askPrefillTtl.ts:2`; `client/src/pages/explore/jobLinkPrefill.test.tsx:285-403`; `client/src/pages/ask.startHandoff.test.tsx:85-200`.
- Related decisions and rows: D-43000, D-094, D-1146, D-1101, D-781, D-153, D-437, D-434, D-200, D-085, D-515; rows START-fresh-link-wins, ASK-fresh-link-wins, ASK-unresolved-link-company, D-094-ai-in-ui.job-link.

## Status

- ASK-company-door-foreign-link: registered — Claude Sonnet 4.5 · b607 — 2026-12-30 — branch docs/ceo-review-ask-company-door-foreign-link-20261230-b607; decision D-43000.
