# BUG1756 — referrer overview width

GPT-6.1 Sol · 76c7, 2026-12-01. Refs [#1756](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1756); existing D-409 applies, and the issue stays open pending matching post-fix QA.

Component: [`client/src/pages/goal/referrer/GoalReferrer.tsx`](../../../../client/src/pages/goal/referrer/GoalReferrer.tsx), `GoalOverview` only. The repair sets an explicit single-column grid and lets only the preview CTA wrap/grow while retaining its 16px arrow. Copy, authentication and sign-in behavior are unchanged; no shared button change or overflow masking.

## Existing test evidence

At 320px, the failure reproduced twice: root scroll width 342px versus a 320px viewport; after repair it is 320px. The existing [`e2e/referrer-width.e2e.ts`](../../../../e2e/referrer-width.e2e.ts) run passed 4/4 widths; prior focused suites passed 46 tests. These results come from the parent session, not a rerun in this docs-only handoff.

| Viewport | Root scroll width | Body scroll width | CTA label lines | CTA height |
| --- | --- | --- | --- | --- |
| 320×568 | 320px | 320px | 2 | 58px |
| 360×640 | 360px | 360px | 2 | 58px |
| 390×664 | 390px | 390px | 1 | 44px |
| 1280×800 | 1280px | 1280px | 1 | 40px |

The regression checks containment, unmasked overflow, loaded fonts, label/arrow bounds, one primary action, preview navigation to `/queue`, work-email-only setup after reload, and absence of unexpected requests/browser errors.

Standard reproduction (existing CI/local MySQL runner configuration):

```sh
pnpm exec playwright test -c e2e/playwright.config.ts referrer-width.e2e.ts
```

The isolated local run instead used a temporary config exporting an absolute `e2e` test directory, `testMatch: 'referrer-width.e2e.ts'`, one worker and browser `use` options, with `NODE_ENV=development`.

## Sanitized signed-out captures

Exactly eight previously inspected PNGs copied unchanged; overview images are full-page, preview details are viewport captures.

| Viewport | Before overview | After overview | After preview detail |
| --- | --- | --- | --- |
| 320×568 | [Before](before-320x568.png) | [After](after-320x568.png) | [Preview](after-preview-320x568.png) |
| 390×664 | [Before](before-390x664.png) | [After](after-390x664.png) | [Preview](after-preview-390x664.png) |
| 1280×800 | [Before](before-1280x800.png) | [After](after-1280x800.png) | — |

Local Vite + mocked signed-out authentication: synthetic evidence, not live verification. No account/credential captures, authentication submissions or API writes. Pre-existing fixed-navigation vertical overlap is outside this horizontal-width repair. Required CI and canonical post-merge QA remain pending; no production claim or issue closure.

## Current-main verification, Cline GPT-6 · cd20

On 2026-12-01, official takeover `73f400efd` integrated main `3963363b4` with a two-parent merge. The source repair `2a1baaecc` is preserved. Main's newer sign-in heading and Work email label initially failed the old browser selector; only those selectors were updated, retaining all containment, navigation and work-email-only assertions.

The composed source passes all four Chromium widths again (4/4), all 47 tests in the four focused referrer/login suites, `pnpm check`, `pnpm build`, token audit, migration lint and deploy-trigger coverage. The design detector reports no findings. The temporary local Playwright config uses the settings described above; no database or external provider is used.

The five after-images above are refreshed from this run and inspected. [Verification measurements](verification.json) record the viewport, root/body width, button size, label-line count and empty error/request lists for each width. Historical before-images remain unchanged. These signed-out synthetic results do not establish canonical deployment or matching post-merge QA; the issue remains open.

Read receipt: instructions.md, AGENTS.md, BRIEF.md, PRD.md, BUILD_CONTINUITY.md, BUGFREE_GATE.md, DESIGN.md, this issue packet and decisions through D-424 were checked. Prior outcome: PR #1816, `2a1baaecc` and claim-only `6b46c62da`; the missing exact-head CI was the assigned continuation. The narrow fix restores referrer entry (L4); no API, schema, migration, dependency or switch changes.
