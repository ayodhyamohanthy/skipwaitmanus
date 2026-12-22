# Goal-UI migration spec - for build desk (via parent)

Source of truth: goal-ui-doctrine.md (owner-decided Oct 21). Reference captures: landing, home, company, requests, plans at 390+1280 (attached to the design report, Oct 21 ~2:28 PM).

## Scope

Migrate every user-facing screen, landing through platform, to the goal-first pattern. **D-150 (owner, Oct 22): "from landing page to whole platform everything should be redesigned as per goal based design ui and ux"; never "black colour over the previous design system".** That includes the employer, admin, developer and system pages, and the flows (UX), not only the visuals. A screen is moved only when it passes the acceptance checklist below; the seven pages that went live in place (D-149) do not yet and are being redesigned. A screen with no row in the contract table gets one, proposed from the doctrine in its pull request. Retire the yellow/blue kit: remove kit imports, colour literals, pills and banners wherever they survive. Applies to seeker, referrer, and company surfaces.

## Per-screen contract (from the verified captures)

| Screen | Goal line | Next step (one black commit) | Supporting |
| --- | --- | --- | --- |
| Landing (signed out) | "Get referred." | "Find your company" | 3-step how-it-goes; fair rules (referring always free, price by job level only, no outcome promises); "Join as a referrer" link |
| Home (seeker) | "Get referred." | contextual - pending confirmation: "I got the referral email" | search field (company/function/level); free-credit line; 3-step how-it-goes |
| Company (e.g. Quillmint) | "Get referred at Quillmint." | "Ask for a referral" (role selected, cost in line) | honest availability (verified employees, answer time, % answered); role rows with level + credit cost; "Claim this company" link |
| Requests / My asks | "Get your asks answered." | the ask needing action: "I got the referral email" | ask list with dot+text status (Sent/Accepted ink, Referred emerald, waiting amber), date + credits in mono; ghost "New ask" |
| Plans | "Choose your reach." | plan card commits ("Start free" / "Start Fast Track" / "Apply") | credits dropdown inside each plan (D-115 steps), this-month total, fair rules footer |
| Find (/explore) — proposed by D-048-p3-live-review-find | "Get referred." | "Find your company" — the search sits inside the block; a single door match opens the door, an unlisted company routes to /ask's paste-a-link path, otherwise the seeker hands over to the filtered list | search field (company/function/industry); free-credit line from the shared money copy; 3-step how-it-goes; no availability framing in the directory (D-176) |
| Pricing (/pricing) — D-048-p3-pricing | "Know what a referral request costs." | "See plans and prices" → `/plans` | Public, fetch-free static frame; frozen founding prices from `shared/planFamily.ts`; paused checkout notice; shared cost/refund and unpaid-referrer wording from `shared/moneyCopy.ts`; provider and employer links; one primary action. D-349 enables this surface in its build PR without enabling any pricing or checkout flag. |
| Ask (/ask) — proposed by D-048-p3-live-review-find | "Get referred." — "Get referred at {Company}." once the ask's company resolves | "Send ask" (or the top-up commit when the wallet is short) — the cost line, refund rules and the full money sentence sit in the block beside it | job link with honest hint; resume named before sending (profile resume attached by default); three reasons (D-077(4)); auth-loading frame while sign-in resolves; no kit panels (ask-strength, job-function eyebrow — consciously dropped with the goal composer, recorded on the row's pull request) |
| Premium (/premium) — D-048-p3-premium | "Get more referral requests." | permitted purchase: selected total and checkout; paused: return to the referral request; retired: existing /plans#packs; pending payment: sign in or continue without another purchase | One focused status and next-step block; existing currency, quantity and return payloads; parsed account balance; Support and legal links; bounded server-confirmed recovery; no pricing switch changes. |
| Warm paths (/warm-paths) — WARM-ui, released by `WARM-path-finder` (`WARM_PATH_FINDER_ENABLED = true`, `false` is the rollback) | "See who you already know at companies on SkipWait." | "Choose Connections.csv" after the in-browser consent box; once read, "Clear from memory" | dot+text "Read only in this browser · 0 bytes uploaded · SkipWait never messages anyone"; people grouped by company (waiting requests first, own employer left out); per company a copied message (no contact names) via the coverage link or the existing one-time link on /requests; LinkedIn export steps; no sample data (D-477) | WARM-sources (D-553, D-566), released by `WARM-sources-release` (`WARM_SOURCES_ENABLED = true`, `false` is the rollback): optional "Choose college list (CSV)" and "Choose past-employer list (CSV)" inputs with a short CSV format note, merged by company and labelled `LinkedIn connection`, `College list` or `Past-employer list`; nothing uploaded or stored.
| Circles (/circles, /circles/join/:code) — CIRCLE-ui, behind `REFERRAL_CIRCLES_ENABLED = false` (released by `CIRCLE-release`) | "Get referred by people you already know in your circle." | "Create circle" (signed out: "Sign in"; invite link: "Join circle") | dot+text "Aggregate only · Members never see who works where or who is job-hunting. Your own employer is never shown to you."; create form with kind chips and a separate join-by-link form; one invitable link per owner circle with WhatsApp/Slack/LinkedIn copy; aggregate-only company coverage with counts below 3 people shown as 1–2; no sample data (D-476, D-477) |
| Referral drive (/drive/:driveSlug) — DRIVE-ui, dark behind `REFERRAL_DRIVES_ENABLED = false` (D-177, D-476) | "Get referred at a team that's hiring." | "Request a referral" for the first role | verified-employee mark, company identity, title/team summary, 30-day end date, role list with provenance ("Career page" / "Shared by an employee"), a Request referral action per role, Co-host this drive via `referrerSignInHref()`, and loading, missing, ended and error states |
| Create a drive (/drives/new) — DRIVE-ui, dark behind `REFERRAL_DRIVES_ENABLED = false` | "Share the roles your team is hiring for." | "Verify your work email" signed out; "Publish drive" signed in | 1–10 role slots with title, provenance and public HTTPS link (required for Career page), publish attestation, plain validation and server errors, and the published `/drive/:slug` link with copy |

The next-step block is contextual: it shows the single most important pending action for that user on that screen. When nothing is pending, the block collapses to the screen's primary action (search on Home, ask on Company).

## Acceptance checklist (per PR, in addition to D-048 phase-3 gates)

1. Screen opens with the user's goal line; no "Welcome to", no dashboard chrome.
2. Exactly one black commit action; everything else ghost or plain link.
3. No yellow, no blue fills/buttons/links; blue only as the verified mark.
4. Status is dot + text only; no pills or badges.
5. Numerals in JetBrains Mono; no colour literals outside tokens.css.
6. No kit/ imports; GoalShell only.
7. Cost shown before every ask; availability numbers honest or omitted.
8. Copy re-read against the doctrine before ship; 1280+390 captures on the branch.

## Docs to update so old looks never reappear

- DESIGN.md: add the Goal-based UI doctrine section (attached), mark superseded sections.
- Agent/build instructions: point every UI task at the doctrine + these captures; delete references to the yellow/blue kit and its screens.
- Old comp images and kit storybook entries: remove or mark retired.

## Surface claims (through the picker, D-083, D-134)
Nobody claims a surface by editing this file: two agents could each claim the same page and collide. Claims go through `node scripts/next-task.mjs --claim "<model>"`, which hands out each surface as its own row from `docs/plans/D-048-phase-3-split.md` (lanes, dependencies, owned paths), first push wins. The rows for the owner's sequence:

| Surface | Row | Note |
| --- | --- | --- |
| Landing (signed out) | `D-048-p3-home` | done and live (#396, #407, #409; D-131); D-048-F-flags moves its env flags into `goalSurfaces.ts` |
| Home (signed in) | `D-048-p3-home-signed-in` | from the `D-048-P-marketing` packet: a signed-in seeker goes to /explore, a verified referrer to /referrer-home |
| Home (seeker) | `D-048-p3-explore` | done, live in place (#362); D-048-p3-live-review checks it |
| Company | `D-048-p3-company` | from the `D-048-P-seeker` packet |
| Requests / My asks | `D-048-p3-requests` | done, live in place (#360); D-048-p3-live-review checks it |
| Plans | `D-132-plans-v2` (done, flag off), then `D-048-p3-plans` (/billing) | the frozen pricing page (#410, D-132, D-135); D-132-audit checks it before the owner's enable word (D-123), `docs/plans/D-132-pricing-v2.md` |
| Everything else | the rest of the split | one lane packet per cluster |
