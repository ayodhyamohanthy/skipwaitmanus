# ASK-evidence-signed-out: a signed-out seeker sees "Loading your verified employers…" forever on /ask and in the ask drawer

Registered by the CEO review of 19 Dec 2026 (D-626, D-200, D-010, D-026, D-572). Tier 2, lane
`ask-evidence-signed-out`, branch `agent/queue/ask-evidence-signed-out`.

## Evidence (live, 19 Dec 2026, API `052b8149f`, web `f58b48be8`)

The send-step evidence choices (VOUCH-ui, D-572) render on `/ask` and in the ask drawer. For a
signed-out visitor the "Verified past employer emails" block never leaves its spinner:

| Live read | Result |
| --- | --- |
| `GET /ask?jobUrl=https://job-boards.greenhouse.io/capco/jobs/400940` signed out | `Verified past employer emails Loading your verified employers…` after 6 s |
| `/explore/wipro` → Ask for a referral drawer signed out | same `Loading your verified employers…` after 6 s; no `/api/seeker/verified-employers` request is made |

Code facts: `useAskComposer.tsx:386-391` enables the `verifiedEmployers` query only when
`VOUCH_EVIDENCE_ENABLED && isLoaded && isSignedIn && online`; `useAskComposer.tsx:1095-1096`
computes the evidence state as `!online ? "offline" : verifiedEmployers.isPending ? "loading" : ...`.
A disabled React Query query with no data stays `isPending: true`, so a signed-out seeker gets
`state: "loading"` forever and `EvidenceChoices.tsx:63-64` renders the spinner line. The existing
`evidenceChoices.test.tsx` pins the loading, failed, offline and empty states but no test renders
the signed-out composer; `ask.test.tsx:154-165` covers signed-out composing without checking the
evidence block. No open row or PR covers this.

## What to build (`owns`)

1. **`client/src/pages/explore/useAskComposer.tsx`**: when the visitor is signed out, the evidence
   state is not `"loading"` — add a `"signed-out"` state (or equivalent) to the composer's
   `evidence` object while keeping the AI-summary consent choice available; a signed-in visitor
   keeps the existing loading/failed/offline/ready states unchanged.
2. **`client/src/components/ask/EvidenceChoices.tsx`**: render an honest signed-out line in the
   "Verified past employer emails" block (for example "Sign in to add verified past employers and
   share them with a request." with a sign-in link or button), never the endless spinner and never
   the signed-in "No verified past employers yet" copy. Keep the AI-summary consent checkbox and
   its note as today.
3. **`client/src/components/ask/evidenceChoices.test.tsx`**: red-first pin for the signed-out
   state (the sign-in line shows, the loading line does not).
4. **`client/src/pages/ask.test.tsx`**: pin that the signed-out `/ask` page shows the signed-out
   evidence line and not `Loading your verified employers…`.
5. **This packet**: Status line and evidence.

No server, route, API-shape, copy beyond the signed-out evidence line, price, money, login,
identity, privacy, legal, matching or ranking change; no new dependency, switch or environment key.

## 10/10 precheck (D-437)

- **Truth:** a signed-out visitor is told to sign in to add verified past employers; the page
  never claims to be loading data it is not fetching.
- **Any entry path:** `/ask` and the `/explore` and company-page ask drawers share
  `useAskComposer` and `EvidenceChoices`.
- **No cost or block risk:** one state value and one branch; no request, table, switch or
  dependency.
- **Privacy:** no employer data is fetched or shown while signed out.

## Acceptance

- Red-first `evidenceChoices.test.tsx` and `ask.test.tsx` pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check, `pnpm build`, scope-check and required CI green on the
  exact head.
- After merge, live signed-out `/ask?jobUrl=…` and the `/explore` ask drawer show the sign-in line,
  never `Loading your verified employers…`.

## Sources

- Live reads on 19 Dec 2026: signed-out `/ask?jobUrl=https://job-boards.greenhouse.io/capco/jobs/400940`
  and `/explore/wipro` ask drawer.
- `client/src/pages/explore/useAskComposer.tsx:386-391,1095-1103`;
  `client/src/components/ask/EvidenceChoices.tsx:53-107`;
  `client/src/components/ask/evidenceChoices.test.tsx:66-85`; `client/src/pages/ask.test.tsx:154-165`.
- D-572, D-437, D-153, D-434.

## Status

- ASK-evidence-signed-out: done — 38dfa5aa2 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 9761 — 2026-12-19 — branch agent/queue/ask-evidence-signed-out — `useAskComposer` evidence state is `"signed-out"` once auth is loaded and signed out; `EvidenceChoices` shows "Sign in to add verified past employers and share them with a request." with a Sign in button that saves the ask prefill and uses the existing seeker sign-in handoff, never the loading spinner or the signed-in empty copy; AI consent stays. Red-first `evidenceChoices` 6/6 and `ask` 19/19 pass (before: Loading your verified employers…), related ask/drawer suites 8 files/56 tests, `pnpm check` 0; full gate, exact-head CI, landing and live signed-out readback pending.
