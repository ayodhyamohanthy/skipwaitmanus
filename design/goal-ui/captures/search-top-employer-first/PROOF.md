# SEARCH-top-employer-first (D-797) — capture proof

Synthetic local captures of `/explore?q=Meta` and `/explore?q=Intel` at 1280×900 and 390×844.
Fictional fixtures only; every API response is intercepted by `capture.mjs`; no account, provider
or production write.

Reproduce from the repository root:

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/search-top-employer-first/capture.mjs
```

| Capture | Viewport | Typeahead options (in order) | Overflow |
|---|---|---|---|
| `meta-1280.png` | 1280×900 | Meta Platforms (meta.com), Metal, Meta-Regalbau (meta-regalbau.de), Hofmann Metall GmbH | none |
| `meta-390.png` | 390×844 | same | none |
| `intel-1280.png` | 1280×900 | Intel (intel.com), Solve Intelligence | none |
| `intel-390.png` | 390×844 | same | none |

`manifest.json` records the assertions: the first option is the top employer with its domain, the
second option is the directory mid-word match, no horizontal overflow, no unmocked API call, no
page or console error.

Unverified here: signed-in live identity, actual server/storage/catalog lookup, screen-reader/axe
audit, non-English and real-device journeys, and the live readback after deploy.
