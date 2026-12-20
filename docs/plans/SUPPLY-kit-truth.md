# SUPPLY-kit-truth: the D-064 supply outreach kit has drifted from live product truth — rewrite it against current decisions and pin the truth

| Field | Value |
|---|---|
| Task / tier | `SUPPLY-kit-truth` / Tier 2 |
| Lane / branch | `supply-kit-truth` / `agent/queue/supply-kit-truth` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `f4927d395`, D-814 |

## Why

`docs/SUPPLY_SPRINT.md` is the D-064 supply sprint kit: the founder's message templates, the
"After they verify" instructions, the "If they ask" answers, the D-064 metric definitions and the
known-gap list (`docs/SUPPLY_SPRINT.md`, written 18 Oct 2026 `cbceff980`, last touched 24 Oct
2026 `c1adaad15`). It is the operating script for recruiting referrers at the companies seekers
ask for most. Fourteen decisions since then — including D-128, D-173, D-174, D-180, D-219, D-089
(released D-421), D-147 and D-729 — changed the product, but the kit was never updated. A founder
following it today would point a newly verified referrer at a card that does not exist, quote
retired money wording and read a retired public API field.

### Evidence (main `f4927d395`, 20 Dec 2026)

1. **7-day expiry (line 32).** The kit says "Waiting asks expire after 7 days, so the panel shows
   only the last week." No-expiry is live: `shared/askNoExpiry.ts:15` sets
   `ASK_NO_EXPIRY_ENABLED = true` (D-174), and `server/flowBaseline.ts:99-107` counts every
   eligible pending unassigned request as waiting demand regardless of age (D-624); the panel
   shows an "Oldest waiting" column instead.
2. **The referral link card location and name (lines 116, 241).** The kit tells a new referrer:
   `Asks appear at https://skipwait.me/queue` and `Your own link is on that page, card "Your
   Fast-Track Link" (shown when your queue is empty)`, and that "Pause link" "retires that address
   for good; a new one can be made".
   - `/queue` renders no referral-link card: `client/src/pages/MyCompanyInbox.tsx:337-351` shows
     only "New requests are paused", "No requests right now." or "Ready to help?" (the last with
     "Open referral capacity"); the file never imports a link card. `ReferrerFastTrackCard.tsx` is
     unmounted (only its own test imports it).
   - The live card is **"Your referral link"** (`GoalReferralLinkPanel`, D-128 name), mounted only
     on `/referrer-home` after "Invite a colleague": `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:327`
     behind `REQUEST_INBOX_LINK_ENABLED = true` (`shared/requestInboxLink.ts:16`, D-089/D-421).
   - Pause is reversible, not permanent: the live panel says "No new referral requests come
     through it while it is paused. Turning it back on keeps the same link and name."
     (`GoalReferralLinkPanel.tsx:140`).
3. **Money wording and pricing (lines 128, 131, 252).** The FAQ and "What asking costs" still quote
   "3 free credits every month; extra asks use credits. … Credits are paid to SkipWait" as the D-063
   truth. D-173/D-180 make the user-facing unit a **referral** and forbid the noun "ask" and the
   word "credits"; D-219 froze the banded plans and D-370 put them on sale. Live truth is
   `shared/moneyCopy.ts:30-41,71-74` with `BANDED_SALES_ON = true` (`shared/planFamily.ts:89`):
   "3 free referrals every month at any level"; "Plans are on sale: Early to Mid and Mid to Senior
   can be bought, and Senior to Executive is by application."; extra referrals are bought for the
   levels a plan covers; "Referrers are never paid and never ask you for money."
4. **The retired "Referral credits" meter (lines 131, 251).** `client/src/components/ReferrerCreditsCard.tsx`
   exists but no production file imports it; `/queue` shows no credits meter. The Q&A and known-gap
   item are obsolete.
5. **Obsolete known gaps (lines 142, 247, 248, 250).** D-050 is done (18 Oct 2026). The cited
   `client/src/components/referrer/CandidatePreviewCard.tsx` no longer exists on main. D-035 was
   rejected by D-147: every employee decline keeps the referral used regardless of reason, so the
   kit must not imply a refund can be promised. The live referral-link pause behaviour is the
   reversible `GoalReferralLinkPanel` pause, not "pausing leaves the personal link on".
6. **Retired public availability field (line 264).** The kit's "Open outside company" metric says to
   read companies marked `"openToReferrals":true` from `https://skipwait.me/api/companies`.
   `openToReferrals` was retired from the public payload (D-174 public payload; `shared/companies.ts:59`
   keeps it only as an optional legacy field and `:72` marks `openCount` retired too;
   `server/companyDirectory.ts:70-71` `toPublicCompany` never sends it or availability). Live 20 Dec 2026:
   `GET https://skipwait.me/api/companies?limit=1000`
   returns 749 companies with keys `blurb, domains, functions, industry, initials, location, name,
   slug` and 0 with `openToReferrals`; `GET /api/companies/wipro` answers only
   `referrerPresence: "none"`. The admin flow-health baseline is the live availability source
   (D-729, D-805).
7. **Other retired wording.** Lines 73/75 ("Those links can add a credit, and a credit is a perk";
   "perks, credits, gifts"), section 7 ("Company shows as open" on `/explore`), and any remaining
   "credit" or noun-"ask" user-facing lines were written before D-173/D-180 and D-176. Check every
   line of the kit against the current product before keeping it.

### Duplicate check

No open row or pull request updates `docs/SUPPLY_SPRINT.md` or pins its truth (board and open PRs
checked 20 Dec 2026; `ADMIN-supply-counts` D-805 is the admin count row; `COPY-ask-words-public`,
`COPY-credit-words-pages`, `COPY-about-plans-on-sale` and `REFER-*` rows touched other files).

## What to build (`owns`)

- **`docs/SUPPLY_SPRINT.md`**: rewrite every stale statement above to current truth, keeping the
  kit's structure, the founder-only outreach rules, the message templates' intent and links, and
  the private-copy warning. Use referral-only words on lines a person reads (D-173/D-180), the
  live "Your referral link" panel on `/referrer-home` (with its reversible pause), the current
  `shared/moneyCopy.ts` money facts without inventing prices or promises, D-147's decline/refund
  rule, the current no-expiry waiting-demand rule (D-174/D-624), and the admin panel as the
  live availability and 1+/2+/3+ count source (D-729/D-805). Remove obsolete known-gap bullets and
  every reference to files that no longer exist or are unmounted. Verify every link in the kit
  resolves on live skipwait.me (D-153).
- **`scripts/supplyKitContract.test.ts`** (new, `// @vitest-environment node`, same pattern as
  `scripts/briefContract.test.ts`): read `docs/SUPPLY_SPRINT.md` and pin the truth —
  - contains "Your referral link" and `/referrer-home`;
  - does not contain "Fast-Track Link", "openToReferrals", "Referral credits", "3 free credits",
    "expire after 7 days", "CandidatePreviewCard", "D-050 not live" or the standalone word
    `credit`/`credits`;
  - contains the current no-expiry demand fact and the referral-link location;
  - keeps the founder-only/never-send rule and the private-copy warning.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No runtime, schema, migration, API, switch, environment key, dependency, provider call, price,
money-rule, login, identity, privacy, legal-text or ranking-order change. No outreach is sent:
the founder sends every message (D-015); this only corrects the public kit.

## 10/10 precheck (D-437)

- **Any reader (the founder):** every instruction and link in the kit works today and every money,
  demand, timing and referral-link statement matches live product truth.
- **Truth:** no line promises a referral, refund, speed or availability the code does not honour;
  no retired feature name, field or file path remains.
- **Other inputs unchanged:** the kit's outline, private-copy warning, founder-only outreach rules,
  message rules and tracker structure stay intact.
- **Failure stays honest:** the pin test fails loudly if any retired phrase returns; links are
  checked live before handover.
- **No new cost or risk:** one documentation rewrite plus one read-only doc contract test; no
  provider, schema, migration, switch, dependency or environment change.

## Acceptance

- `pnpm vitest run scripts/supplyKitContract.test.ts` (red before the rewrite, green after); existing
  docs/contract tests stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and
  `pnpm build` pass; every `/` route named in the kit was checked live on skipwait.me.

No schema change, no migration, no API shape break, no switch, no environment key, no dependency, no
provider call, no price, money-rule, login, identity, privacy or legal-text change.

## Sources

- Main `f4927d395` (20 Dec 2026): `docs/SUPPLY_SPRINT.md:32,73,75,116,128,131,142,241,247,248,250,251,252,264`;
  `shared/askNoExpiry.ts:15`; `shared/requestInboxLink.ts:16`; `shared/moneyCopy.ts:30-41,71-74`;
  `shared/planFamily.ts:89`; `shared/companies.ts:59,72-74`; `server/companyDirectory.ts:70-71`;
  `client/src/pages/MyCompanyInbox.tsx:337-351`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:327`;
  `client/src/components/referrer-home/GoalReferralLinkPanel.tsx:140`;
  `client/src/components/ReferrerCreditsCard.tsx` (unmounted); `server/flowBaseline.ts:99-107`.
- Live 20 Dec 2026: `GET https://skipwait.me/api/companies?limit=1000` → 749 companies, keys
  `blurb, domains, functions, industry, initials, location, name, slug`, 0 `openToReferrals`;
  `GET https://skipwait.me/api/companies/wipro` → `referrerPresence: "none"`.
- Decisions: D-064, D-015, D-128, D-173, D-180, D-174, D-219, D-089/D-421, D-147, D-176, D-624,
  D-729, D-805, D-153, D-437, D-434, D-515, D-085.

## Status

- SUPPLY-kit-truth: done — 2daef6c5f — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8b06 — 2026-12-20 — branch agent/queue/supply-kit-truth. Rewrote `docs/SUPPLY_SPRINT.md` to current product truth: "Your referral link" card on `/referrer-home` with its reversible pause (D-128/D-089/D-421), no-expiry demand with the "Oldest waiting" column (D-174/D-624), `shared/moneyCopy.ts` referral wording and banded sale facts (D-173/D-180/D-219), D-147 decline rule, current sign-in/passkey/password facts (D-408/D-494/D-495), public presence labels (D-176/D-439), posted-role first look (D-220), D-511 accept-time vouch choice; retired Fast-Track Link, `openToReferrals`/`openCount`, the credits meter, D-050/D-035 bullets and `CandidatePreviewCard` removed. `scripts/supplyKitContract.test.ts` red first (4 failed / 1 passed), then green (5/5) beside `briefContract.test.ts`, `decisionIdCheck.test.ts` and `queueJsonCanonical.test.ts` (91 focused passed); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green; every `/` route named in the kit answered HTTP 200 on live skipwait.me (20 Dec 2026); exact-head CI and live readback follow at PR landing.
- 20 Dec 2026: kit rewritten against current product truth, pinned by `scripts/supplyKitContract.test.ts` (red before the rewrite: 4 failed, 1 passed; green after: 5/5); every `/` route named in the kit checked live on skipwait.me (all HTTP 200: `/sign-in?intent=referrer`, `/queue`, `/inbox`, `/referrer-home`, `/referrer-setup`, `/referrer/impact`, `/verify`, `/post-opportunity`, `/explore`, `/explore/wipro`, `/wall`, `/help`, `/support`); `/api/companies?limit=1000` live read 20 Dec 2026: 749 companies, keys `blurb, domains, functions, industry, initials, location, name, slug`, 0 `openToReferrals`. Full gate evidence follows after the local gate.
- 20 Dec 2026: registered by CEO review D-814 (D-515 stand-in, D-064 supply focus); docs-only carrier.
