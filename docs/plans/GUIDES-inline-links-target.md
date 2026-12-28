# GUIDES-inline-links-target: the guide prose inline links and the callout link are 18–20 px tall on a phone (D-9990)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9990.md) · `agent/queue/guides-inline-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer reads `/for-employees` or `/how-employees-refer-candidates` before opening the policy-first door `/refer`. The guide's prose links — "Join as a referrer" on `/for-employees`, "How SkipWait works", "pricing page", "Explore companies" and the others — and the two employee-guide callout links ("See the door before the work email", "Check your employer's policy first") are plain inline anchors **18–20 px tall** at 390x844, under the owner's 44x44 phone target rule, while the related-reading links on the same page carry `g-hit`.

## Evidence (29 Dec 2026, origin/main `eb03d2855`; live read on web `c3dd4fc60`, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md:31-33` (§1 rule 2): "Every interactive target at least 44x44 … Check: measure each target's box on the route; every one is >= 44x44 CSS px." `.g-hit` (`client/src/index.css:493-494`): `.g-hit { position: relative; }` and `.g-hit::after { content: ""; position: absolute; left: 50%; top: 50%; width: max(100%, var(--g-touch)); height: max(100%, var(--g-touch)); transform: translate(-50%, -50%); }` — a centred 44x44 hit box that does not move the text.
- **The prose inline links.** `client/src/pages/goal/policy/GoalGuidePage.tsx:22-25` `GuideInlineText` renders every `[title](/path)` link in guide paragraphs (`:79`), list points (`:80`) and FAQ answers (`:90`) as `<a key={index} href={segment.href} className="text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{segment.text}</a>` — no `g-hit`, no `min-h-11`, no `max-gdesk:` sizing; `getComputedStyle(a, "::after").content` is `none`. `client/src/content/guides.ts` carries 17 `[title](/path)` inline links (e.g. `:460` "Join as a referrer", `:625` "How SkipWait works", `:648` "Referral request message template", `:862` "Referral vs job boards" and "How to ask for a referral", `:884`/`:890`/`:898`/`:912`/`:918` in the India guide, `:1000` "pricing page").
- **The callout links.** `GoalGuidePage.tsx:66-70` renders the employee-guide callout as `<a href={guide.callout.href} className="text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">{guide.callout.label}</a>` — same no-hit shape. `client/src/content/guides.ts:241-245` (how-employees-refer-candidates) labels it "Check your employer's policy first" (`/refer`); `:418-422` (for-employees) "See the door before the work email" (`/refer`).
- **The same page already has the fix shape.** `GoalGuidePage.tsx:105` renders the related-reading links with `g-hit max-gdesk:inline-block max-gdesk:max-w-full gdesk:after:hidden`; the breadcrumb (`GoalPolicyPage.tsx:47`) and the public chrome already carry `g-hit` (D-1121).
- **Live measurements, 29 Dec 2026 (`https://skipwait.me`, web `c3dd4fc60`, headless Chromium, signed out, 390x844).** Twelve visible prose/callout links on eight guide pages are under 44 px tall with `::after` content `none` and no `g-hit`: `/how-employees-refer-candidates` "Check your employer's policy first" **225.3x18**; `/for-employees` "See the door before the work email" **233.1x18** and "Join as a referrer" **119.9x20**; `/referral-request-message-template` "How SkipWait works" **148.2x20**; `/how-to-ask-for-a-referral` "Referral request message template" **255.7x20**; `/linkedin-referral-message-examples` "How SkipWait works" **148.2x20**; `/referral-vs-cold-application` "Referral vs job boards" **156.2x20** and "How to ask for a referral" **171.4x20**; `/job-referral-platform-india` "Explore companies" **140.2x20**, "Pricing" **51.8x20** and "How to get a referral without knowing anyone" **330.1x20**; `/referral-refund-rules` "pricing page" **90.4x20**. At 1280x900 the same links are 20 px tall. Inline links that wrap to two lines at 390 (for example "what a refund rule should say" on `/job-referral-platforms`) measure 44 px and are not counted.
- **Existing tests.** `client/src/components/nav/publicChromeTouchTargets.test.tsx:138-156` renders `GoalGuidePage` for `/what-is-skipwait` and asserts the related-reading links' `g-hit ... gdesk:after:hidden` class; `:134` pins the breadcrumb `g-hit`. No assertion names `GuideInlineText`'s anchor class, the callout link class or a 44 px box.
- **Not covered** (29 Dec 2026, origin/main `eb03d2855`; `docs/plans/rows/`, `docs/decisions/` and the files of every open pull request checked): `PUBLIC-chrome-touch-targets` (D-1121) fixed the header, footer, breadcrumb and related-reading links but not the prose inline links or the callout; `GUIDES-inline-page-links` (row 1053) built `GuideInlineText`; `GUIDES-for-employees-footer-path` (D-6800, done) and `GUIDES-for-employees-faq-name` (D-9900, todo) touch `guides.ts` copy lines 460 and 467 only; `DEVELOPERS-inline-links-target` (D-9600) is `/developers` and `WALL-quiet-links-target` (D-9950) is `/wall`; no row, packet, decision or open pull request names the `GuideInlineText` anchor class, the callout anchor class or these guide prose targets; no open pull request touches `GoalGuidePage.tsx` or `publicChromeTouchTargets.test.tsx`.

## What to build (`owns`)

`client/src/pages/goal/policy/GoalGuidePage.tsx`, `client/src/components/nav/publicChromeTouchTargets.test.tsx`, this packet and its row file.

- In `GoalGuidePage.tsx:24`, add `g-hit` to the `GuideInlineText` anchor `className` (keep `text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink`), and in `GoalGuidePage.tsx:69` add `g-hit` to the callout anchor `className` (keep `text-g-label ...`); both get the centred 44x44 `::after` hit box on a phone without moving the text or changing the desktop layout. If a wrapped inline anchor gives `::after` a fragmented containing block at 320 px, use the related-reading pattern (`g-hit max-gdesk:inline-block max-gdesk:max-w-full gdesk:after:hidden`) and keep the desktop box unchanged.
- Red-first tests in `client/src/components/nav/publicChromeTouchTargets.test.tsx`: render `GoalGuidePage` for `/for-employees` and assert the `Join as a referrer` inline anchor and the `See the door before the work email` callout anchor carry `g-hit` (fails before: neither class has `g-hit`); render `/referral-request-message-template` and assert its `How SkipWait works` inline anchor carries `g-hit`; keep the existing related-reading, breadcrumb and chrome assertions green.
- **Not in scope:** no copy, href, label or guide content change; no change to `client/src/content/guides.ts`, the header, footer, breadcrumb, related-reading rail, next-step block or locale pages; no route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy, label or href changes; the links keep their names and destinations.
- **Any phone:** 390 and 320 give every guide prose inline link and the two callout links a 44x44 hit area through `g-hit::after` (or the related-reading pattern); the text position and the desktop layout stay unchanged; no horizontal overflow.
- **Accessibility:** the anchors keep their roles, names and focus order; `g-hit` only adds a `::after` hit box.
- **Empty, error, offline:** static content rendered by `GoalGuidePage`; all guide routes share the one `GuideInlineText` and callout renderer; no fetch, storage, log or analytics field.

## Acceptance

- Red-first tests in `client/src/components/nav/publicChromeTouchTargets.test.tsx` fail before (the inline/callout anchors have no `g-hit`) and pass after; the existing chrome, related-reading and breadcrumb assertions stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/components/nav/publicChromeTouchTargets.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 390 and 320 on `/for-employees` and `/how-employees-refer-candidates`: the prose inline links and callout link have a hit area (via `::after` or box) of at least 44x44, no horizontal overflow, and the visual layout is unchanged at 1280.
- No change to copy, routes, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on main `eb03d2855`: `client/src/pages/goal/policy/GoalGuidePage.tsx:22-25,66-70,79-80,90,105`; `client/src/content/guides.ts:241-245,418-422,460,625,648,862,1000`; `client/src/components/nav/publicChromeTouchTargets.test.tsx:134,138-156`; `client/src/index.css:493-494`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- Live `https://skipwait.me` guide pages (29 Dec 2026, web `c3dd4fc60`), 390x844: 12 links on 8 pages, listed above, `::after` `none`.
- D-1121, D-1193, D-1350, D-1368, D-9950, D-9600, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- GUIDES-inline-links-target: registered — ZCode DeepSeek · 18b2 — 2026-12-29 — branch docs/ceo-review-guides-inline-links-target-20261229
