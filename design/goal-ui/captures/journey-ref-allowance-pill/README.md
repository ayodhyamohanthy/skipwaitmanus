# Allowance follows the surface (D-467)

The referrer home, queue, impact and referrer conversation never show the seeker's remaining-referral pill. A person who also seeks a referral keeps the existing count, singular/zero, loading and retry states on seeker pages and their own conversations. The existing wallet read remains authoritative; this changes presentation only.

## Local evidence

- Original source: `3d5ddfa79`, including current main `0e093b7e1` and official takeover `718a6f7ec`.
- Red first: 9 new regression checks failed against that unchanged source, 55 existing checks passed.
- Focused verification: 76 shell/composite/harness/step-up tests and 77 conversation/sign-out tests passed (153 total).
- [Before](before/manifest.json) and [after](after/manifest.json) capture the actual local routes at 1280, 390 and 320 using the same synthetic account and API fixtures. Both headers remain 56 pixels, document width never exceeds the viewport and there are no uncaught page errors. This establishes the specified display behavior, not a complete production audience journey.
- Referrer-home source: `client/src/components/AppShell.tsx` → `client/src/components/goal/GoalShell.tsx`. Seeker requests: `client/src/pages/MyRequests.tsx` → `client/src/components/goal/GoalAppShell.tsx`. The referrer conversation marks its own surface explicitly, including entry from `/inbox`.

The capture script uses Playwright against loopback only and does not authenticate to a real account or contact providers. Start the existing Vite preview, then run:

```sh
node design/goal-ui/captures/journey-ref-allowance-pill/capture.mjs design/goal-ui/captures/journey-ref-allowance-pill/after after http://127.0.0.1:3196
```

The before preview used the three original source files directly from `3d5ddfa79` in a Vite pre-transform, preserving the worktree and the identical fixtures. Screenshots are synthetic and contain no private account data. Every changed screen is also covered by the shared real-release QA after landing; that evidence is recorded separately.

Human: a referrer deciding whether to help wants control and fears an unexpected charge. Uncertainty reduction (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) removes the irrelevant seeker count without pretending to change capacity. The person's own allowance stays one tap away in My referrals. Growth loop: L4 employee request inbox.

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 for this correction: the referring surface shows its real capacity, the existing review action remains immediately available, the misleading allowance is absent, and the same person's own pending requests/count remain reachable. This is scoped display evidence; full journey timing remains the `JOURNEY-referrer-10` acceptance.

Agent: read 2 · act 2 = 4/4 for the changed chrome: no new public page or endpoint, existing controls retain their accessible names, and browser checks use actual DOM controls. Private pages stay authenticated in production.

Required CI, canonical web/API identities and signed-in live captures are pending until the protected release completes.
