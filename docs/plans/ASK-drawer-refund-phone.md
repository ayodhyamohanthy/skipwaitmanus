# ASK-drawer-refund-phone: the phone Ask sheet cuts the refund rule off mid-sentence

| Field | Value |
|---|---|
| Task / tier | `ASK-drawer-refund-phone` / Tier 2 (copy + layout on the phone peer of the request composer) |
| Lane / branch | `ask-drawer-refund-phone` / `agent/queue/ask-drawer-refund-phone` |
| Depends on | none |
| Checked | main `3089ebd43`, D-737 |

## Why

On a phone the request sheet collapses the long refund paragraph (D-174/D-147 rule) to one
line plus a link (`AskDrawer.tsx:183-186`, from `FIRSTVISIT-drafts-keep` §2.26):

```tsx
<p data-testid="goal-refund-collapsed" className="flex min-w-0 items-center gap-1.5 text-g-meta text-g-ink-2 gdesk:hidden">
  <span className="min-w-0 truncate">Refunded if you withdraw before pickup; after pickup it stays charged.</span>
  <Link href="/refunds" …>Refund policy</Link>
</p>
```

The sentence is 426 px wide in that font; the `truncate` span is left with the card width minus
the `Refund policy` link. Live on `235d56ee9` (signed-out `/explore?q=product+designer`,
390×844, Ask drawer opened with **Ask for a referral**):

| Viewport | span clientWidth | span scrollWidth | clipped |
|---|---|---|---|
| 390×844 | 268 px | 426 px | **yes**, `text-overflow: ellipsis` |
| 320×640 | 198 px | 426 px | **yes** |

The rendered line stops around "…withdraw before pickup; a…" — the words **"after pickup it
stays charged."** never appear on screen. That is the D-147/D-038 charge term a seeker needs
before sending; on desktop (`gdesk:block`) the full paragraph (`shared/moneyCopy.ts:180`) is
shown, so only the phone line loses it. `askDrawer.refundCollapse.test.tsx:36-45` currently
pins `.truncate` itself, so the clip is treated as intended. No open row or pull request covers
this (board and open PRs checked 19 Dec 2026; D-600 and D-626 cover other `/ask` defects,
D-720/D-728/D-732 cover other areas).

## What to build (`owns`)

- **`client/src/pages/explore/AskDrawer.tsx:183-186`**: show the whole refund rule on phones
  beside the `Refund policy` link — either let the sentence wrap (drop `truncate`, allow up to
  two lines while the link stays `shrink-0`) or shorten the copy so the full meaning fits at
  320 px with no ellipsis (`Refunded before pickup; charged after.` fits ~43 chars at 390 but
  must be proven at 320 too). Keep the full desktop paragraph, the `gdesk:hidden` phone-only
  line, the `/refunds` link and both D-147/D-038 meanings (refund before pickup, charged once
  picked up).
- **`client/src/pages/explore/askDrawer.refundCollapse.test.tsx`**: red-first — the current
  `.truncate` assertion (line 45) fails; the phone line renders the complete sentence including
  "after pickup it stays charged." with no `truncate`, the link stays `href="/refunds"`, the
  desktop paragraph stays hidden on phones and the container still has one refund link.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, route, API shape, switch, environment
key, dependency, price, money logic, login, identity, privacy or legal-text change; the copy
wording stays the approved banded money rule (`shared/moneyCopy.ts`), only the phone layout or
a shorter phone line changes. Phone copy changes so the build PR carries the D-528
`Gauge:`/`Agent:` lines with evidence and 1280/390/320 captures.

## 10/10 precheck (D-437)

- **Truth:** a phone seeker reads the whole post-pickup charge rule before sending, not a
  sentence cut with "a…"; the `Refund policy` link stays one tap away.
- **Any phone:** 390 and 320 show the full line without horizontal overflow; a 280px/320px
  fallback still shows the complete meaning (wrap is safer than a shorter fixed string).
- **Edge states:** a long localized line wraps rather than clips; the desktop paragraph, the
  answer-time line and the cost line above are unchanged; screen readers already read the full
  span and still do.
- **No new cost or risk:** one class/copy change in the existing drawer; no new element,
  request or dependency.
- **Privacy:** no change; the sheet shows the same public refund rule.

## Acceptance

- Red-first `askDrawer.refundCollapse.test.tsx` fails on the `truncate` pin before the change
  and passes after, pinning the complete sentence and the `/refunds` link.
- 390×844 and 320×640 captures of the open Ask sheet show "after pickup it stays charged" in
  full (no ellipsis) with the `Refund policy` link beside it; 1280 shows the unchanged desktop
  paragraph.
- `pnpm check`, focused `askDrawer.refundCollapse.test.tsx` (and `ask.costQuote.test.tsx`),
  `node scripts/design-token-audit.mjs`, `pnpm build` and scope-check pass on the branch merged
  with current `main`; required CI green on the exact head.

## Sources

- Live web `235d56ee9`, 19 Dec 2026: 390×844 span 268/426 px clipped; 320×640 span 198/426 px
  clipped; `[data-testid="goal-refund-collapsed"]` text "Refunded if you withdraw before
  pickup; after pickup it stays charged."
- Main `3089ebd43` (same lines on `1f9a271f5`): `client/src/pages/explore/AskDrawer.tsx:183-186`;
  `client/src/pages/explore/askDrawer.refundCollapse.test.tsx:36-45`;
  `shared/moneyCopy.ts:180`.
- D-147, D-038, D-153, D-437, D-528, D-085.

## Status

- ASK-drawer-refund-phone: registered — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · cada — 2026-12-19 — CEO review (D-737); build, red-first test and 390/320 captures pending.
- ASK-drawer-refund-phone: in progress — Claude Code · 8972 — 2026-12-19 — branch agent/queue/ask-drawer-refund-phone — the phone refund line in AskDrawer.tsx drops `truncate` and wraps beside the shrink-0 Refund policy link (items-start so wrapped lines align top), so "after pickup it stays charged." shows in full at 390 and 320 while the desktop paragraph is unchanged; red-first askDrawer.refundCollapse.test.tsx updated to pin the complete sentence and no truncate (failed before, 29 focused tests pass after); captures and live proof pending.
