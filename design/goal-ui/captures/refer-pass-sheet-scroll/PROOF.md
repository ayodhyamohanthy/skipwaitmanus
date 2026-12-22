# Pass sheet scroll: captures and measurement (D-517, D-547)

Task row `REFER-pass-sheet-scroll` (session `Kimi k3.1 pro · 8972`, 22 Dec 2026), packet
`docs/plans/REFER-pass-sheet-scroll.md`. Fictional fixture data only (Quillmint / quillmint.example;
no real person, company or file).

## What is captured

`/queue?request=7` with a five-rule request (`fixtures/queue__rules.json`), the **Pass privately** sheet
opened at 1280×900 (desktop, unchanged), 390×844 and 320×568 (phone, after the fix):

| Viewport | Capture | Sheet top | Sheet bottom | Sheet height | Body scroll | Title at start | First rule choice | Cancel / last reason |
|---|---|---|---|---|---|---|---|---|
| 1280×900 | `after/pass-sheet-1280.png` | 36 | 900 | 864 | no (`772` of `772`) | visible | visible | reachable |
| 390×844 | `after/pass-sheet-390.png` | 8 | 844 | 836 | yes (`796` of `724`) | visible | reachable by scroll | reachable |
| 320×568 | `after/pass-sheet-320.png` | 8 | 568 | 560 | yes (`836` of `448`, at `836` a height of `560`) | visible | reachable by scroll | reachable |

Measured with `after/measure-receipt.json` at each viewport: `sheetInsideViewport: true`,
`sheetTop: 8` at 320/390 (was `-64` / `-380` before the fix, per the packet), `sheetMaxHeight`
`560px` at 320, `836px` at 390 and `892px` at 1280. Body scrolling is `overflow-y: auto` with
`min-h-0`, the handle and title stay `shrink-0` above it, and at 1280×900 the sheet fits (`bodyScrolls:
false`) so the desktop layout is unchanged.

The five rule-named decline choices (`ruleChoiceCount: 5`), the seven general pass reasons
(`generalReasonCount: 7`, last reason reachable at the end of the body), the Cancel button and the
"Not a fit for this role" choice are all present at every viewport.

## Fixture

`fixtures/queue__rules.json` (fictional; the same mocked routes as the queue phone measurement, with
five `rules` added to `/api/company-referrals/7/preview` and no rule answers). `signedIn` is a fictional
referrer (`Quiet Falcon`, `rao.verma@example.com`); `sessionStorage` marks the welcome line as seen.

## Reproduce

Use Node >= 22.12 (`.nvmrc` is 22). Serve this branch on 48747:

```sh
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48747 --strictPort
node design/goal-ui/captures/refer-pass-sheet-scroll/measure.mjs \
  --base http://127.0.0.1:48747 --out design/goal-ui/captures/refer-pass-sheet-scroll/after/measure-receipt.json \
  --shots design/goal-ui/captures/refer-pass-sheet-scroll/after
```

The `before` measurement is the packet's own read (sheet top `-64` at 390×844, `-128` at 360×780,
`-380` at 320×568, `overflow-y: visible`, no `max-height`), taken on the base before
`client/src/components/goal/GoalSheet.tsx` gained the viewport max-height, the flex column and the
scrollable body.
