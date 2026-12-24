# JOBS-company-filter-row-click: local row-click captures (D-914)

This directory is local verification evidence for the `/jobs` Company multi-select fix:
clicking or tapping the visible company row text now selects that company and keeps the
panel open for another pick, instead of closing the dropdown without selecting.

It replays the production bundle against synthetic fixture rows only (six fictional
companies); nothing here ships at runtime or names a real employer's posting.

Run from the repository root after `pnpm build`:

```sh
pnpm exec tsx design/goal-ui/captures/jobs-company-filter-row-click/capture.mjs
```

The harness starts the actual Express `/api/jobs/results` route with a recorded
read-only fixture store, serves `dist/public` on a loopback port and checks both
captured widths:

- **1280 (mouse):** open the Company filter, click the "Fictional Foundry" row text
  (not the checkbox): the URL becomes `?company=fictional-foundry`, the panel stays
  open, the checkbox is checked and the list shows the 3 Fictional Foundry roles;
  click the "Northwind Example" row text: `?company=fictional-foundry&company=northwind-example`,
  6 roles, panel still open; **Clear companies** clears the URL and keeps the panel
  open with the Company button focused, so **Escape** closes the panel and returns
  focus to the Company button; clicking outside closes the panel; clicking the
  "Acme Labs" checkbox still selects (`?company=acme-labs`); typing "Globex" in
  **Filter companies** narrows the rows and clicking the "Globex Demo" row text adds
  `company=globex-demo` and keeps the panel open.
- **390 (touch, phone filter dialog):** the same row **tap** selects Fictional Foundry
  and keeps the panel open; a second row tap adds Northwind Example; Clear companies
  clears the picks; tapping the dialog heading (outside the dropdown) closes the panel;
  tapping the Acme Labs checkbox selects; the filter input narrows and tapping the
  Globex Demo row text adds it; **Close filters** closes the dialog.

`local-proof.json` records the measured results of the last completed run: URL
`company` params, listed role counts, panel-open state, focused element, zero page
errors, no horizontal overflow and zero serious/critical axe WCAG A/AA findings in
every captured state.

Captures: `company-row-selected-1280.png`, `company-row-two-selected-1280.png`,
`company-row-selected-390.png`, `company-row-two-selected-390.png`.

Unit coverage lives in `client/src/pages/jobs/JobsResultsFilters.test.tsx`
(row label click selects and keeps the panel open for a second pick; checkbox click;
outside click closes; Escape closes and returns focus; Clear companies clears and
keeps focus for Escape).
