# GUIDES-for-employees-footer-path: the employee guide points at a "Join as a referrer" footer link its own footer does not have

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6800.md) · `agent/queue/guides-for-employees-footer-path` · no dependencies. Implementation needs a separate assignment.

**Human:** An employee at a company seekers ask for most opens `/for-employees` to see how referring works. The last section, "Getting started", says: `Use “Join as a referrer” in the site footer and verify your work email with the one-time code.` They scroll to the footer of that page and find only the policy links — Terms, Privacy, Refunds, Cancellations, Shipping, About, Contact, Support, Guidelines. "Join as a referrer" is in the footer of the landing page only; on this page the referrer door is the "Open the referrer door" button below the answer, the callout link "See the door before the work email", and the header Sign in. The instruction names a control the reader cannot find on the page where it is printed.

## Evidence (28 Dec 2026, origin/main `c9ebfc765`; code read and live probe)

- **The sentence.** `client/src/content/guides.ts:413` defines `FOR_EMPLOYEES` (`route: "/for-employees"`, `:414`); its last section is `{ heading: "Getting started" }` (`:458`) whose single paragraph (`:460`) is `Use \u201cJoin as a referrer\u201d in the site footer and verify your work email with the one-time code.` It is the only "site footer" instruction in `GUIDES` (`grep -n "site footer" client/src/content/guides.ts` → line 460 only).
- **The guide's footer is the policy list.** `client/src/pages/goal/policy/GoalGuidePage.tsx:59` wraps the guide in `GoalStaticFrame`. `client/src/components/goal/GoalStaticFrame.tsx:9-19` defines `FRAME_FOOTER` as Terms, Privacy, Refunds, Cancellations, Shipping, About, Contact, Support, Guidelines, and `:42-48` renders only that list under `<nav aria-label="Policies">`. No `/refer`, `/referrer` or "Join as a referrer" link is in it.
- **"Join as a referrer" is a landing-page footer link only.** `shared/landingContent.ts:229-234` `GOAL_FOOTER_COLS` has `{ title: "People", links: [[REFER_DOOR_ROUTE, "Join as a referrer"], ["/help", "Help"], ["/contact", "Contact"]] }` (`:231`), and `client/src/pages/GoalLanding.tsx:39,212-218` renders `FOOTER_COLS` on the landing page. `GoalGuidePage` does not import or render `GOAL_FOOTER_COLS`.
- **Live probe, 28 Dec 2026, `https://skipwait.me/for-employees` (`200`).** The served HTML carries the exact sentence, has exactly one `<footer>` whose anchors are `/terms` Terms, `/privacy` Privacy, `/refunds` Refunds, `/cancellations` Cancellations, `/shipping` Shipping, `/about` About, `/contact` Contact, `/support` Support, `/guidelines` Guidelines, and contains zero anchors whose text is "Join as a referrer". The same page carries the real referrer paths: `<a href="/refer?returnTo=%2Freferrer-setup">Sign in</a>` in the header; the callout "See the door before the work email" → `/refer`; and the next-step button "Open the referrer door" → `/refer` (`GoalGuidePage.tsx:46-52` `REFERRER_NEXT_STEP`, rendered at `:95-99`). The landing page `https://skipwait.me/` does carry "Join as a referrer" → `/refer` in its footer.
- **The inline-link mechanism already exists.** `GUIDES-inline-page-links` (D-528): guide prose marks a named page as `[readable title](/path)` (`client/src/content/guides.ts:1056` `GUIDE_INLINE_LINK`, `:1061-1075` `guideInlineSegments`), rendered by `GoalGuidePage.tsx:22-23,79-80` as a real `<a href="…">` on the SPA and prerendered HTML. `scripts/prerenderOutput.test.ts:772-783` already pins that every guide prose link appears as an anchor in the prerendered HTML and that FAQ JSON-LD stays plain text (`:150` uses `guideInlinePlainText`).
- **Not covered** (28 Dec 2026, origin/main `c9ebfc765`; `docs/plans/rows/`, `docs/decisions/` and the files of every open pull request checked): `OPS-seo-for-employees` created the guide; `REFER-door-*` rows cover the door and its entries, not this sentence; `GUIDES-inline-page-links` built the renderer and `GUIDES-next-step` the next-step block; no row, packet, decision or open PR names the "site footer" sentence, a missing footer link on guide pages, or `guides.ts:460`; the open CEO review registrations name other surfaces and files; no open PR touches `client/src/content/guides.ts`.

## What to build (`owns`)

`client/src/content/guides.ts`, `client/src/content/forEmployeesGuide.test.ts`, this packet and its row file.

- In `client/src/content/guides.ts:460`, replace the dead footer instruction with a real inline link to the referrer door using the existing guide link syntax: `Use [Join as a referrer](/refer) and verify your work email with the one-time code.` Leave the heading, every other section, the FAQ and every other guide unchanged; the inline link renders as `<a href="/refer">Join as a referrer</a>` on the SPA page and in the prerendered HTML, and as plain text in JSON-LD.
- Add `client/src/content/forEmployeesGuide.test.ts` with red-first pins: `guideFor("/for-employees")` exists; its "Getting started" section's paragraph yields a `guideInlineSegments` link with text "Join as a referrer" and href `/refer`; the paragraph no longer says "site footer"; `guideInlinePlainText` of the paragraph equals the visible sentence with the link text kept. The first two fail before the edit and pass after; keep the existing guide and prerender tests green.
- **Not in scope:** no change to the footer components, the landing page footer, any other guide, the referrer door, routes, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any employee, any entry path:** a reader arriving at `/for-employees` from search, the landing footer's "For employees" guide or a colleague gets a clickable `Join as a referrer` link in the getting-started answer that opens `/refer` — the same door the page's primary button opens — on desktop and phone, SPA and prerendered HTML.
- **Truth (D-153):** the sentence now points at a link the reader can see and click on that page; no footer claim that is false on the page remains.
- **Agents and no-JS readers (D-443):** the prerendered HTML and the plain-text JSON-LD stay truthful; the inline link is a real anchor in the snapshot and plain text where JSON-LD needs it.
- **Empty, error, offline:** static content; no fetch, storage, log or analytics field.

## Acceptance

- `client/src/content/forEmployeesGuide.test.ts` fails before the change (no link; "site footer" still present) and passes after; the existing guide, policy and prerender-output suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused `pnpm vitest run` on the guide tests, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after deploy: `https://skipwait.me/for-employees` HTML carries `<a href="/refer">Join as a referrer</a>` in the Getting started section and no "site footer" sentence (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `c9ebfc765`: `client/src/content/guides.ts:413-460,1034,1038-1040,1056-1075`; `client/src/pages/goal/policy/GoalGuidePage.tsx:10,22-23,46-52,59,79-80,95-99`; `client/src/components/goal/GoalStaticFrame.tsx:9-19,42-48`; `shared/landingContent.ts:229-234,515`; `client/src/pages/GoalLanding.tsx:21,39,212-218`; `scripts/prerender-public-pages.tsx:39,150`; `scripts/prerenderOutput.test.ts:772-783`.
- Live 28 Dec 2026: `https://skipwait.me/for-employees` and `https://skipwait.me/`.
- Related decisions: D-6800, D-064, D-508, D-511, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- GUIDES-for-employees-footer-path: registered — DeepSeek V4.1 Flash · b322 — 2026-12-28 — branch docs/ceo-review-guides-for-employees-footer-path-20261228
- GUIDES-for-employees-footer-path: in progress — DeepSeek V4.1 Flash · b322 — 2026-12-28 — branch agent/queue/guides-for-employees-footer-path
