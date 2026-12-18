# ASK-role-title-uuid: an Ashby or Lever job link shows a UUID as the role title on /ask and in the ask drawer

Registered by the CEO review of 19 Dec 2026 (D-600, D-200, D-010, D-026, D-508). Tier 2, lane
`ask-role-title-uuid`, branch `agent/queue/ask-role-title-uuid`.

## Evidence (live, 18-19 Dec 2026, API `ee6d7ece3`, web `b575df0a3`)

The link-first front door (D-508) and the ask drawer both show a context line built from the
pasted job link: `company.name · roleTitleFromUrl(url)` (`client/src/pages/explore/useAskComposer.tsx:625`,
rendered on `/ask` at `client/src/pages/Ask.tsx:141` and as the drawer context in
`client/src/pages/explore/AskDrawer.tsx:224`). `roleTitleFromUrl` (`client/src/pages/explore/findModel.ts:69`)
skips generic path words and all-digit job ids, but a UUID passes its `[a-z]{2,}` filter and is
humanized into a fake role title:

| Live read | Context line shown |
| --- | --- |
| `GET /ask?jobUrl=https://jobs.ashbyhq.com/aiprise/4994f7fc-b974-420f-9823-32d6c493f5c2` | `AiPrise · 4994f7fc B974 420f 32d6c493f5c2` |
| `GET /ask?jobUrl=https://jobs.lever.co/mindtickle/af7eca69-e4cf-4eda-a17e-430d44af5be0` | `Mindtickle · Af7eca69 E4cf 4eda A17e 430d44af5be0` |
| `/explore?q=https://jobs.ashbyhq.com/openai/9a625bed-2432-43c2-a31e-05e862633819` → Ask for a referral | dialog context `OpenAI · 9a625bed 43c2 A31e 05e862633819` |
| `/start` with the Ashby link → Continue → `/ask` | `AiPrise · 4994f7fc B974 420f 32d6c493f5c2` |

Ashby (`jobs.ashbyhq.com/<company>/<uuid>`) and Lever (`jobs.lever.co/<company>/<uuid>`) are two of
the three main boards in the catalog (OpenAI, Perplexity, Xero, Mindtickle, Zopa and others), and
the catalog already holds the real title for these exact URLs (`GET /api/search?q=<ashby url>`
answers the job with its title, e.g. `AI Support Engineer, Ads - San Francisco`). The drawer
already renders `jobSelection.title` in its job card (`AskDrawer.tsx:259`) but the context line
ignores it. `findModel.test.ts` pins only readable slugs and a numeric LinkedIn id; nothing pins a
UUID. No open row or PR covers this.

## What to build (`owns`)

1. **`client/src/pages/explore/findModel.ts`** `roleTitleFromUrl`: return `null` for a UUID-like
   segment (`8-4-4-4-12` hex, as Ashby and Lever use) and for opaque long hex tokens, so the
   context line shows the company alone, matching the existing numeric-id rule ("never invents
   one"). Readable slugs keep working.
2. **`client/src/pages/explore/useAskComposer.tsx`**: when a catalog job is selected
   (`jobSelection`), use its real title in the context line (`jobSelection.title` before
   `roleTitleFromUrl(url)`), so the drawer header shows the catalog title instead of a UUID or a
   numeric slug fragment.
3. **`client/src/pages/explore/findModel.test.ts`**: red-first pins — the Ashby and Lever UUID
   URLs above return `null`; the existing readable-slug and numeric-id pins stay.
4. **`client/src/pages/explore/jobAsk.test.tsx`**: pin the drawer context line shows the picked
   catalog job's real title (`Wipro · Senior Product Designer`, not `701 Product Designer`).
5. **This packet**: Status line and evidence.

No server, route, API-shape, copy, price, money, login, identity, privacy, legal, matching or
ranking change; no new dependency, switch or environment key.

## 10/10 precheck (D-437)

- **Truth:** the header never presents a URL id as a role title; a catalog job shows its real
  title, and a link with no readable slug shows the company alone.
- **Any entry path:** `/ask?jobUrl=`, `/start` → Continue, the `/explore` ask drawer and the
  company-page drawer all use the same context line.
- **No cost or block risk:** one pure predicate and one fallback; no request, table, switch or
  dependency.
- **Privacy:** only the public job link and the selected catalog job's public title are read.

## Acceptance

- Red-first `findModel.test.ts` and `jobAsk.test.tsx` pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check, `pnpm build`, scope-check and required CI green on the
  exact head.
- After merge, live `/ask?jobUrl=<ashby url>` and the `/explore` ask drawer show the company alone
  or the catalog title, never a UUID.

## Sources

- Live reads on 18-19 Dec 2026: `/ask?jobUrl=` (Ashby and Lever), `/explore?q=<ashby url>` ask
  drawer, `/start` → Continue, `GET /api/search?q=<ashby url>`.
- `client/src/pages/explore/findModel.ts:69`, `useAskComposer.tsx:625`, `AskDrawer.tsx:224,259`,
  `client/src/pages/Ask.tsx:141`, `findModel.test.ts:99-113`, `jobAsk.test.tsx:221`.
- D-508, D-360, D-094, D-153, D-434, D-437.

## Status

- ASK-role-title-uuid: done — 4477ba2b9 — ZCode · 7a9f — 2026-12-19 — branch agent/queue/ask-role-title-uuid: `roleTitleFromUrl` rejects UUID-like (8-4-4-4-12 hex) and opaque long hex job-id segments while readable slugs keep working; `useAskComposer` uses the picked catalog job's real title (`jobSelection.title`) before the URL slug for the context line. Red-first `findModel.test.ts` (16/16) and `jobAsk.test.tsx` (9/9) pass; `pnpm check`, static audits, `scope-check ASK-role-title-uuid` clean; full gate, required CI and live verification recorded in PR # report.
