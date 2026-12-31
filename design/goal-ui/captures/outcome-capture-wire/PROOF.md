# OUTCOME-capture-wire captures (D-60000000000000000000000)

Captured 2027-01-01 from `e2e/outcome-capture-wire.e2e.ts` on the branch's built client (`pnpm build`), the real server (`dist/index.js`) and the local e2e MySQL 8.0.46 schema (`node scripts/e2e-server.mjs prepare`), run with `TZ=UTC`.

Reproduce on the local e2e database (`docs/LOCAL_E2E_DATABASE.md`):

```bash
node scripts/e2e-server.mjs prepare
pnpm build
OUTCOME_CAPTURE_WIRE_CAPTURE_DIR=design/goal-ui/captures/outcome-capture-wire \
  E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/outcome-capture-wire.e2e.ts
```

Each width signs a fresh seeker and referrer in on the dev plane, links each to its own canonical person, confirms the referrer's work email through the real D-057 step-up handler, then inserts a fictional `acme.example` job, one referred request (`status: "intro_made"`, revision 3) whose `progress` (`intro_made`) event is 14 days old — the first outcome-capture milestone — and one pending request. It opens `/conversation/:id` at 1280x900 and 390x844 and asserts:

- the seeker's prompt region (`Any news on your referral at acme.example?`) and the referrer's (`Any news on the person you referred at acme.example?`) are visible with their heading and the four one-tap answers Interview, Offer, Hired and No news yet;
- the pending request shows no prompt (`0` prompt regions);
- horizontal overflow is 0 at both widths, and the shared e2e fixture guard fails on any page error or 5xx response.

Run result (2027-01-01, branch `agent/queue/outcome-capture-wire-20261231`): **2/2 tests passed in 20.3 s** (6.2 s at 1280, 5.6 s at 390).

Files:

- `seeker-1280.png`, `seeker-390.png` — seeker conversation (full page) showing "Any news on your referral at acme.example?" with Interview, Offer, Hired, No news yet.
- `referrer-1280.png`, `referrer-390.png` — referrer conversation showing "Any news on the person you referred at acme.example?" with Interview, Offer, Hired, No news yet.
