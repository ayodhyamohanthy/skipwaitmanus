# GUIDES-for-employees-faq-name: the /for-employees FAQ answers "Will a seeker see my name?" with the seeker's name instead of the referrer's

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9900.md) · `agent/queue/guides-for-employees-faq-name` · no dependencies. Implementation needs a separate assignment.

**Human:** An employee at a company seekers ask for most opens `/for-employees` to see how referring works and reads the FAQ. They reach the question `Will a seeker see my name?` and the answer reads: `A seeker's name stays hidden from you until you accept, and you decide whether to accept.` It answers about the seeker's name instead of theirs, so the reader still does not know whether the seeker will see their own name — while the product's real rule is fixed: hidden until they accept, then the seeker sees their name and title (`server/db.ts:4432,4469`; `ReferralConversation.tsx:196,207-208`; the accept step says "You'll both see names").

## Evidence (28 Dec 2026, origin/main `a99662ea5`; code read and live probe)

- **The FAQ pair.** `client/src/content/guides.ts:413` defines `FOR_EMPLOYEES` (`route: "/for-employees"`, `:414`). Its FAQ array (`:464-470`) holds `{ question: "Will a seeker see my name?", answer: "A seeker's name stays hidden from you until you accept, and you decide whether to accept." }` at `:467`. The question asks whether the seeker will see the referrer's own name; the answer describes the seeker's name staying hidden from the referrer and repeats "you decide whether to accept" — it never says whether the seeker sees the referrer's name.
- **Where it is shown.** `client/src/pages/goal/policy/GoalGuidePage.tsx:84-90` renders every `guide.faq` entry as `<dt className="text-g-label text-g-ink">{entry.question}</dt>` and `<dd ...><GuideInlineText text={entry.answer} /></dd>`. `scripts/prerender-public-pages.tsx:150` builds the page's `FAQPage` JSON-LD from the same array (`faqJsonLd(guide.faq.map(entry => ({ ...entry, answer: guideInlinePlainText(entry.answer) })))`). One wrong string is therefore in both the visible FAQ and the search markup.
- **The product truth.** `client/src/pages/ReferralConversation.tsx:196` computes `seekerSeesReferrer` only when `isAccepted(request)` is true (and drops any value containing `@`), and `:207-208` passes `"Referrer"` as the label otherwise. `server/db.ts:4432` defines `REFERRER_REVEALED_STATUSES = ["approved", "intro_made", "interview", "offer", "closed"]`; `:4452-4455` resolves `publicDisplayName(person.name, person.email)` and the current title, and `:4469` fills `referrerName`/`referrerTitle` only for those statuses — the work email is never exposed. Both accept steps say "You’ll both see names, and you’ll get the resume." (`client/src/pages/MyCompanyInbox.tsx:671`, `client/src/pages/conversation/ReferrerConversation.tsx:336`). `client/src/pages/referralConversation.test.tsx:420-424` pins that the seeker sees the referrer's name and title after accept; `:426-431` pins anonymity while the request is pending.
- **Live probe, 28 Dec 2026, `https://skipwait.me/for-employees` (`200`).** The served HTML shows `<dt class="text-g-label text-g-ink">Will a seeker see my name?</dt><dd class="mt-1 text-g-body text-g-ink-2"><span>A seeker&#x27;s name stays hidden from you until you accept, and you decide whether to accept.</span></dd>`, and its `FAQPage` JSON-LD contains `"name":"Will a seeker see my name?"` with `"text":"A seeker's name stays hidden from you until you accept, and you decide whether to accept."`.
- **Not covered** (28 Dec 2026, origin/main `a99662ea5`; `docs/plans/rows/`, `docs/decisions/` and the files of every open pull request checked): `OPS-seo-for-employees` (row 0937, done) created the guide; `GUIDES-for-employees-footer-path` (D-6800, row 6800, `todo`) fixes the dead "Join as a referrer in the site footer" sentence at `guides.ts:460` and owns `client/src/content/guides.ts` plus `client/src/content/forEmployeesGuide.test.ts` — a different line, question and test file; no row, packet, decision or open PR names `guides.ts:467`, the question "Will a seeker see my name?" or this swapped answer; no open PR touches `client/src/content/guides.ts`.

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/content/forEmployeesFaq.test.ts`, this packet and its row file.

- In `client/src/content/guides.ts:467`, keep the question `Will a seeker see my name?` and replace only the answer with: `Not before you accept. Until then your name and work email stay hidden from the seeker. After you accept, the seeker sees your name and title so they know who is referring them.` Leave every other guide, FAQ, section and line unchanged (line 460 "Getting started" belongs to `GUIDES-for-employees-footer-path`, D-6800).
- Add `client/src/content/forEmployeesFaq.test.ts` with red-first pins on the `/for-employees` guide: `guideFor("/for-employees")` exists; its FAQ entry for `Will a seeker see my name?` has an answer matching `/your name/`, `/before you accept/i` (or `/until then/i`), `/after you accept/i` and `/title/i`; the old mismatch (`A seeker's name stays hidden from you`) is absent; `guideInlinePlainText(entry.answer)` equals the visible answer. The pins fail before the edit and pass after; keep the existing guide, policy and prerender-output suites green.
- **Shared file note:** `GUIDES-for-employees-footer-path` (D-6800, row 6800, `todo`) also edits `client/src/content/guides.ts` (line 460 vs 467) with its own test file `forEmployeesGuide.test.ts`; no `dependsOn` edge, whichever lands second merges main and re-runs its focused pin (D-314).
- **Not in scope:** no change to any other guide or FAQ entry, the "Getting started" sentence, footer or shell components, the referrer door, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any employee, any entry path:** a reader arriving at `/for-employees` from search, the landing footer's "For employees" guide or a colleague gets an answer to the question that was asked — hidden before acceptance, name and title visible after acceptance — on desktop and phone, SPA and prerendered HTML.
- **Truth (D-153):** the answer matches the code rule (`REFERRER_REVEALED_STATUSES`, `seekerSeesReferrer`) and the accept-step sentence "You’ll both see names"; it makes no promise beyond what the product does and names no unavailable feature.
- **Agents and no-JS readers (D-443):** the prerendered HTML and the `FAQPage` JSON-LD carry the same corrected answer; no new markup or field is needed.
- **Empty, error, offline:** static content; no fetch, storage, log or analytics field.

## Acceptance

- `client/src/content/forEmployeesFaq.test.ts` fails before the change (the old mismatch present; no `/your name/` or post-accept reveal) and passes after; the existing guide, policy and prerender-output suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused `pnpm vitest run` on the guide tests, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after deploy: `https://skipwait.me/for-employees` HTML and its `FAQPage` JSON-LD carry the corrected answer and no "A seeker's name stays hidden from you" sentence (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `a99662ea5`: `client/src/content/guides.ts:413-414,464-470`; `client/src/pages/goal/policy/GoalGuidePage.tsx:84-90`; `scripts/prerender-public-pages.tsx:39,150`; `client/src/pages/ReferralConversation.tsx:196,207-208`; `server/db.ts:4432,4452-4455,4469`; `client/src/pages/MyCompanyInbox.tsx:671`; `client/src/pages/conversation/ReferrerConversation.tsx:336`; `client/src/pages/referralConversation.test.tsx:420-431`.
- Live 28 Dec 2026: `https://skipwait.me/for-employees`.
- Related decisions: D-9900, D-6800, D-064, D-019(e), D-030, D-511, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- GUIDES-for-employees-faq-name: registered — DeepSeek V4.1 Flash · 74a9 — 2026-12-28 — branch docs/ceo-review-guides-for-employees-faq-name-20261228
- GUIDES-for-employees-faq-name: in progress — DeepSeek V4.1 Flash · b322 — 2026-12-29 — branch agent/queue/guides-for-employees-faq-name
