# What SkipWait already pays for or holds free

Every agent session should read this before proposing a paid plan, adding a second tool that does the same job, or telling the owner something is not available. We usually already have it.

Maintained by hand from the owner's own inventory (his message of 22 Oct 2026, resent with additions on 6 Dec 2026) and from live checks recorded in Instinct's notes. Where a limit or an expiry was never established, it says **unknown** rather than guessing. Nothing here is a price we pay: every entry is free, student, startup or credit-funded unless it says otherwise.

**Three rules.**

1. **Never propose a paid plan, an upgrade, an add-on or a card on file when an entry below already covers the need.** If the free tier is genuinely exhausted, say what ran out, what it would cost, and what the alternative inside this list is, and let the owner decide.
2. **Check this file before saying a tool is unavailable.** If it is listed here, we have access to it; the work is finding the credential or the account, not buying something.
3. **If it is genuinely not here, a free student or startup route comes first, and the request goes to Instinct, not to the owner.**

## When the tool you need is not on this list

Work down these steps in order. Do not skip to a purchase, and do not ask the owner for something we can get ourselves.

1. **Look again under a different name.** The same capability is often listed as a different product: session replay is Clarity, not "a replay tool"; error monitoring is Sentry; email is ZeptoMail, not "a sender"; device QA is BrowserStack; disposable inboxes are testmail; the analytics sink is Mixpanel. Search this file for the job, not the brand.
2. **Check whether a free student or startup route exists for it.** The owner holds the routes that make this possible:
   - **GitHub Student Developer Pack**, on his ANITS student email, which is where BrowserStack, testmail, Polypane, Honeybadger, LambdaTest and the design licences come from.
   - **Microsoft for Startups**, which carried the Azure credits, and the same programme's partner offers.
   - **AWS Activate** via NVIDIA Inception, $10,000 active, which also covers Bedrock model access.
   - **NVIDIA Inception**, whose perk list is the standard route to other vendors' startup tiers (Google Cloud, DeepInfra, and the rest).
   - **Cloudflare startup credits**, which fund every Worker, Pages and container we run.
   - **The Claude Startups partner offers page**, which is where ClickHouse, ElevenLabs and the rest came from.

   For a new tool: check the vendor's own student or startup page first, then the offers list, then ask Instinct. Most vendors in our category have a free student or startup tier, and the owner has both kinds of proof of status.
3. **Bring the gap to Instinct, not to him.** Instinct runs a standing watch for free credits and student and startup offers, keeps the running list, and can apply on his behalf where he has given standing permission. Say what the tool would do, why the listed ones do not cover it, and what the free route is. Instinct decides with him whether it is worth applying for.
4. **Paid is never the answer without him.** Not a trial that needs a card, not a plan that needs an upgrade, not an add-on. If the only route is paid, say so in one line with the price and stop there.

A tool we add this way gets a row in this file in the same PR: service, what it gives us, plan and limits, expiry (or unknown), and the one line on what to use it for.

## Monitoring and errors

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Sentry** | Error monitoring for both projects, `skipwait-backend` and `skipwait-webapp` | Plan tier not recorded; two projects in use; Seer available in the dashboard | unknown | Every unhandled error and every handled failure we wire. The owner's bar: all Sentry errors get solved |
| **Honeybadger** | Uptime and check-in monitoring, separate from Sentry | Student plan: monitors on the site, alerts to the owner's Gmail | 2027-06-09 (student email) | Uptime checks on the homepage and API readiness, and cron check-ins. Not an app SDK: no Honeybadger code in this repo |
| **Datadog**, **New Relic** | APM and infrastructure dashboards | Held, unused | unknown | Nothing today. Do not add either: Sentry plus Cloudflare covers what we need, and a second APM costs page speed and attention |
| **Cloudflare Workers Observability** | Request logs, traces, errors for the API Worker | Included with the account | n/a | Debugging a live API failure. The vault holds a read-only observability token |

## Analytics and product data

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Mixpanel** | Product analytics and the journey event sink | Project token is public and ships in the browser bundle; the plan tier is unknown | unknown | The live analytics path (D-715). Events go through `client/src/lib/journeyEvents.ts` |
| **Microsoft Clarity** | Session replay and heatmaps | Free. **Not currently configured**: the build has no project id, so the client is a no-op | n/a | Session replay once the owner supplies the Clarity project id. Do not add a second replay tool |
| **Umami** | Self-hosted-style page analytics, optional | Loaded only when both endpoint and website id are set at build time | n/a | Nothing today; blank values mean the loader returns early |
| **PostHog** | Product analytics | The owner holds an account; **no PostHog code exists in this repo and no key is provisioned anywhere** | unknown | Nothing. Do not wire it without the owner's word: Mixpanel is the live sink and a second analytics tool duplicates it |
| **Statsig** | Feature flags, experimentation, product analytics | 1-year Enterprise plan, 1B events | unknown (expiry and overage terms were never checked) | Experiments and flags if we need them. Do not duplicate the in-code release switches with it |

## Product, design and writing tools

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Figma** | Design and prototypes | Student plan via GitHub Student Pack; SheerID verification is still unresolved | unknown | Design work. Ask before creating files that only an editor seat can open |
| **Framer** | Site and prototype building | Student plan | unknown | Marketing pages if we ever move off the current build |
| **Sketch** | Mac design tool | Education licence | unknown | Nothing today; Figma is the working tool |
| **Polypane** | Multi-viewport browser for responsive QA | Student plan | 2027-06-09 (student email) | Checking a page at many widths at once instead of resizing one browser |
| **Notion** | Docs and notes | Student plan | unknown | Nothing in this repo depends on it |
| **JetBrains** | IDEs | Student pack | unknown | Local development only |

## Testing and QA

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **BrowserStack** | Real devices and browsers for the signed-in QA runner | Student plan, 1 year; the default device-cloud provider in `live-qa-devices.yml` | 2027-06-09 (student email) | Device QA of real journeys. Repo secrets `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY` |
| **LambdaTest** | Alternate real-device cloud | Student plan; supported by the same workflow but no credentials provisioned | 2027-06-09 (student email) | Only if BrowserStack is down or out of minutes. Needs `LT_USERNAME` and `LT_ACCESS_KEY` first |
| **testmail.app** | Disposable inboxes for sign-in and email QA | Student Essential: 10,000 emails a month; the QA sandbox transport in `TESTMAIL_NAMESPACE` | unknown (student plan) | Testing OTP, receipt and referral email without touching a real mailbox |
| **Caido** | Web security testing proxy | Education licence | 2027-11-14 | Security review of our own endpoints |

## Build, deploy and infrastructure

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Cloudflare** | Workers, Pages, containers, R2, D1, DNS for skipwait.me | Startup credits: $9,990.47 remaining at the last check (30 Oct 2026) | 2027-07-01 | Everything we deploy. Workers AI left the credit scheme on 2026-12-01, so any Workers AI inference now bills the card |
| **GitHub** | Repos, Actions, Pages source, CodeQL, Dependabot | Student Developer Pack plus an organisation; plan tier and minutes not recorded | unknown (student status) | Every commit, PR and workflow run. Also carries the student perks above |
| **Microsoft for Startups / Azure** | Azure credits on the founder account | $5,000 of $150,000 unlocked; the rest needs milestones | 2027-06-14 | The Azure MySQL instance behind the API |
| **AWS Activate** (via NVIDIA Inception) | AWS credits, Bedrock included | $10,000 NVIDIA Inception Global credit, plus $100 free tier. No hard spend cap | 2028-10-31 (Activate), 2027-10-19 (free tier) | Bedrock for model access if we need it; nothing else runs there today |
| **NVIDIA Inception** | Programme membership and its perk list | Member; benefits need the portal profile | n/a | Proving "accelerator" status for other credit applications (AWS Activate, Google Cloud). Not a product dependency |
| **ClickHouse Cloud** | Managed analytics database | $5,000 credits, 12 months, Basic Support; bills the card monthly once credits run out | 2027-10-07 | Nothing yet. Only worth using for a real analytics workload, and a spend alert is still not confirmed set |
| **Langfuse** | LLM tracing and evals | Pro, student plan | unknown | Tracing AI features if we ship one |

## Auth, payments and mail

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **WorkOS** | AuthKit: Google, Microsoft, GitHub, LinkedIn, Slack, email code | Free tier in use; the paid custom auth domain ($99/mo) was rejected | n/a | All seeker sign-in. `WORKOS_*` keys are Worker secrets |
| **Chargebee** | Subscriptions, hosted checkout, fulfilment webhooks | Free up to $1M in revenue | n/a | The only path money may move through, on `billing.skipwait.me` |
| **Razorpay** | INR cards, UPI, netbanking under Chargebee | Standard merchant rates; the live API key request for `billing.skipwait.me` is still open with Razorpay | n/a | INR checkout inside Chargebee |
| **PayPal** | International wallets under Chargebee | Standard rates | n/a | USD checkout. Cards are off on this gateway |
| **Zoho** | Mail hosting, ZeptoMail transactional sending | Zoho credit $2,200; ZeptoMail 20,000 sends, auto top-up on | 2027-06-11 (Zoho credit) | `ayodhya@skipwait.me` and `support@` mail, and every outbound email through ZeptoMail |
| **Resend** | Alternate transactional email | Free tier; held as a fallback only | unknown | Nothing: ZeptoMail is primary and Resend's domain setup was never finished |

## AI and speech

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Anthropic** (Claude Startups) | API credits and a Team year | $1,000 granted; **used up** on 18 Oct 2026. The Team-year claim was never completed | 2027-04-06 (original credit expiry) | Nothing until the owner re-claims. Do not build a feature that assumes these credits |
| **Sarvam** | Indian-language and document intelligence APIs | 24,732.65 credits left at the last check (31 Oct 2026); currency and expiry unknown | unknown | Document Intelligence for reading English docs and tables, if an existing reader is not enough |
| **ElevenLabs** | Speech synthesis | 12 months and 33M characters granted; **blocked** on a company registration number the owner does not have | unknown | Nothing until that is resolved. Do not promise voice features on it |
| **NVIDIA build / DeepInfra** (via Inception) | Model hosting credits | Perk list only; nothing claimed | unknown | Model inference if AWS or the managed runtime is not enough |

## Everything else he holds and we have not used

| Service | What it gives us | Plan and limits | Expiry | Use it for |
| --- | --- | --- | --- | --- |
| **Customer.io** | Lifecycle messaging | Held | unknown | Nothing. Email today goes through ZeptoMail; adding a second sender splits the deliverability story |
| **Hex** | Notebook analytics | 6 months from claim | unknown | Nothing until there is product data worth analysing |
| **Linear** | Issue tracking, and the bug board the owner points at | Free/startup plan | 2027-04-07 | Bugs and queue rows. Our access is an OAuth connection, not an API key |
| **Fin (ex-Intercom)**, **DocSend** | Support and document sharing | Discount-only offers, not free plans | n/a | Dropped deliberately. Do not propose them |

## Keeping this file true

Expiries move, tiers change, and a credit that was live in October may be spent by December. When you check a service and the row here is wrong, fix the row in the same PR as the work that told you. When you claim a new free route, add its row here. Unknown is always better than a guess.
