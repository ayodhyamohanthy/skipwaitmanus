# Agent-ready and AI-native: whatever a person can do, an agent can do (D-443)

> **Owner, Dec 2 2026:** "our website platform app should be readable by agents llms chatbots not only humans. agents if they cant interact with our website we are loosing sales. whatever a human can do agents should be able to do it." Then: "wherever we can be ai-native let us be" and "agents should be able to pay and use our platform".

People increasingly reach a product through an assistant, such as a chatbot answering "who can refer me at OpenAI?" or an agent applying on their behalf. If that assistant can't read our pages or act on them, we don't exist for that person. This adds to D-178 (Oct 24: outside agents and Skippy act on the portal with parity, under the user's own grant) and to the [30-second gauge](./MAGIC_GAUGE.md). Every agent working on this repo checks its user-facing work against both.

## The two halves

### 1. Read: any agent or LLM understands every public page without running our JavaScript
- **Pass:** a plain HTTP fetch of every public URL (home, `/explore`, each `/explore/<company>`, `/jobs`, `/pricing`, help and policy pages) returns real content in the HTML. That means the page's own title and description, its main facts (the company, its jobs and whether verified employees have joined) and a link to the next step. A shell that only works after JavaScript runs fails.
- **Pass:** each public page carries schema.org JSON-LD that matches what it shows: `Organization` and `WebSite` site-wide, plus `JobPosting` only where we display a real posting with its source. Nothing in the data is absent from the page.
- **Pass:** `/llms.txt` says in plain words what SkipWait is, what is public, what needs sign-in, what agents can and cannot do today, and where the rules and prices live. `sitemap.xml` lists every public page.
- **Pass:** public read endpoints, such as search and the company directory, are documented with a stable schema and fair rate limits. They are open to well-behaved agents, not blocked wholesale.
- **Fail:** facts that exist only in pixels, images or a client-side fetch. Generic text on a specific page. Data in JSON-LD that the page doesn't show.

### 2. Act: an agent acting for a user can do what that user can, and no more
- **Pass:** every action a signed-in person can take, such as searching, sending a referral request, withdrawing it, paying and managing requests, has an agent path. That path is either the D-141/D-178 agent API under the user's own grant, or a page an automated browser can operate.
- **Pass:** pages are operable by automated browsers. Every control has an accessible name (the same accessibility tree screen readers use), real `<a href>` links and `<form>`s, stable URLs for every state, and no action that depends on hover or a canvas.
- **Pass:** every agent write is idempotent (an idempotency key, the same as the UI) and returns a typed error with a next step. A retried call never acts twice.
- **Pass:** errors and limits are machine-readable: a code and a plain message, with `Retry-After` on 429.
- **Pass, paying (D-178, confirmed Dec 2):** an agent can pay for its user. It does this through the same banded checkout and spend paths as the UI, inside a grant the user set (an amount, a period, the plans and extras allowed), with the same quote shown before spend and the same idempotency key. It can also spend the user's free allowance (D-181). The user can see every agent charge in their history and stop the grant at once. Card entry and 3-D Secure stay on the provider's hosted page with the person present. An agent never sees or stores card data, and never pays from an unapproved grant.

### Agent-first: an agent can act on its own (D-444)
- **Pass:** a seeker can let their agent send referral requests on its own, without a tap each time (auto-send, SKIPPY-7). It stays inside the limits they set in their grant: how many requests per day and week, how much it may spend, which companies, and when the grant expires. Every send shows in their history, and one switch stops it.
- **Pass:** any seeker can grant an agent, not only test accounts. The setting `SKIPPIE_AGENT_USER_IDS=all` opens the gate to every account, and each agent still needs that person's own live grant on every call.
- **Never:** auto-send without the person turning it on in their own signed-in session, or beyond the grant's limits.

### 3. AI-native: wherever AI can do the work for the person, it does
- **Pass:** at every step where a person would type, search, decide or wait, ask: can AI do this for them, with their consent, and show the result for one-tap approval? Examples: read a pasted job link and fill the role and company; draft the three reasons from the resume and the job (the reasons coach, D-094/D-426); suggest the location from the job; answer "what happens next?" in their words (Skippy, D-136).
- **Pass:** AI output is labelled as a suggestion, is editable, and is never sent without the person's tap or their agent grant. AI never invents a fact about a company, a referrer or an outcome.
- **Pass:** every AI feature has a deterministic fallback when the model is down (`server/_core/modelRouter.ts`), so the page still works.
- **Pass:** it runs on a free or credit-backed provider behind a hard stop (D-031, D-204, D-428). A resume or a request goes to a model only under that provider's no-training data terms.

### Never (these win over parity)
- An agent never gets more than its user. It acts only inside one person's account and grant (D-141, D-178). It never acts as a referrer without that referrer's own work-email session (login rule, D-030/D-057). It never moves money without the user's bounded approval (D-181, D-428 money rules).
- No reading of private data: requests, resumes, messages, the inbox and admin stay behind sign-in and stay out of `llms.txt`, the sitemap and JSON-LD.
- No exception from the rules for being a bot. The same truth, fairness, rate and abuse limits apply, and nothing grants an agent priority, visibility or rank (D-006, D-040).
- Never name an employer as endorsing us, and never imply a referral is bought (D-323).

## How to score
Every pull request that changes a user surface or a public endpoint adds `Agent: read n · act n = n/4` next to its [30-second gauge](./MAGIC_GAUGE.md) line. Each half scores 0 (fails), 1 (partly) or 2 (passes).
- Evidence for Read is a plain `curl` of the changed page showing its facts in the HTML.
- Evidence for Act is the action done through the agent API, or a Playwright run that finds every control by role and name.
- 4/4 is the bar, and only 4/4 ships (D-528), apart from a P0 fix, whose row stays open until it is back at 4/4.

## Where we stand (Dec 2 2026, checked with `curl`; fix through the queue)
1. **Read:** a plain fetch of `/explore/openai` returned the home page's shell. **Fixed by AGENT-READ-company-pages:** `functions/explore/[slug].ts` fills the clean app shell (`app-shell.html`, saved by the build) with the company's live facts. That covers its name, blurb, whether verified employees have joined, up to 20 open jobs, the request link and Organization/BreadcrumbList/ItemList JSON-LD, rendered by `shared/companyPageHtml.ts`. It reads the API through the `API` service binding in `wrangler.toml`, because a Pages Function's same-zone fetch never reaches the API Worker. Every failure, including an API 404, serves today's page unchanged with its own status (on Dec 2 a 404 path turned every company page into a 404 for about three hours before this rule).
2. **Read:** `robots.txt` disallowed all of `/api/`, including the public read endpoints. **Fixed by AGENT-READ-robots:** it now allows `/api/search`, `/api/companies` and `/api/jobs` (public, rate-limited, signed-out reads), keeps the rest of `/api/` disallowed, and `llms.txt` names those endpoints. Pinned by `scripts/llmsTxt.test.ts`.
3. **Read:** no `/llms.txt` existed. **Fixed in D-443:** `client/public/llms.txt`.
4. **Act:** the agent API (`/api/agent/v1/*`, D-141/D-178) drafts, sends and auto-sends within a grant. `AGENT-release` (D-444, D-544) turns it on in production through the reviewed `wrangler.jsonc` switches (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`) after the D-178.release section 8 sandbox proof; each call still needs the person's own live grant, scope and limits. OAuth discovery, MCP (`/api/mcp`), `/connect-assistant`, `/approve`, `/agents` and `llms.txt` describe that path; setting the switches false is the rollback.
5. **Pay:** no agent payment path is open. Banded checkout is a hosted page for a person, and agent spend of a paid balance waits on the D-178 grant work. This needs queued work: a bounded agent payment grant on the existing checkout and spend paths, plus a test-mode proof. No real money is involved until then.
6. **AI-native:** the reasons coach (`REASONS_COACH_ENABLED = false`) and seeker Skippy (`SKIPPIE_SEEKER_ENABLED`, off until SKIPPY-fix) are built but dark. The job-link preview already fills role and company from a pasted link.
7. **Read for assistants (AGENT-PUBLIC-mcp, D-448):** `POST /api/mcp/public` is a no-account, read-only MCP server (`search_referrals`, `get_company`, `how_it_works`) over the same public answers, rate-limited per client, with no writes. Any AI assistant can add it to answer "can I get referred at X?" with real jobs and the request page. Since SEARCH-company-typos (D-498), `search_referrals` forgives a clear company-name typo and says so (`showingResultsFor`, `searchedFor`), or lists `didYouMean` companies with their request pages; `GET /api/search?typos=1` gives the same help (`exact=1` turns it off). Since JOBS-filters-more (D-501), `search_referrals` also accepts the `/api/jobs/results` job filters (`company`, `workMode`, `level`, `function`, `posted`, `employmentType`, `postedSalary`, `referrer`, `industry`, `sort`), runs that catalog query and returns `total` plus the filtered jobs (salary shown only where the posting states it, never estimated).
8. **Act (helps already):** the redesigned pages find controls by role and accessible name in their tests (`getByRole`), so an automated browser can already operate them. Keep it that way: a control without a name fails this gauge.
