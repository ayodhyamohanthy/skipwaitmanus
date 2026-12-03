# Referrers find candidates: opt-in, anonymous until accepted, paid on acceptance (D-460)

> Owner, Dec 3 2026: "dont you think that referrers should be able to search candidates with different filters and can refer if they are interested".

## The flow

1. **A seeker opts in** ("Let verified employees find me"). It is off by default and can be turned off any time. The seeker picks what is shown and can exclude companies. They are always hidden from verified employees at their own current employer(s) (the D-414 own-employer rule, applied in reverse).
2. **A verified referrer searches** with job-relevant filters only: role or title, job function, level, years of experience, skills, location or remote, and notice period. Results are ranked by relevance; nobody can pay to rank higher (D-006, D-040).
3. **The referrer sees an anonymous card:** role, level, years, skills, location, the roles the seeker is open to (`openTo`), and a short pitch. There is no name, photo, email, current employer or résumé file until the seeker accepts.
4. **The referrer sends a referral offer** for one job at their own company (from the job index or a pasted link), with a one-line note. Limits: at most 5 offers a day per referrer, one live offer per seeker per referrer, and none to a seeker who declined them in the last 90 days.
5. **The seeker accepts or declines.** Accepting sends a normal referral request to that referrer through the existing request creator, with the existing quote shown first and charged exactly like any request (included, then the monthly free allowance, then purchased; D-034, D-219). It arrives already claimed by the offering referrer, so the name and files unlock only on their acceptance, exactly as today (D-019(e)). Declining is free and silent. An offer with no answer expires after 7 days and nobody is told.

## Why each guard exists

| Risk | Guard |
|---|---|
| An employed seeker is exposed to their own employer | Off by default; hidden from verified employees at the seeker's employer(s); company exclusions; anonymous until accepted |
| Bias and discrimination | Filters are an allow-list of job facts; no name, photo, age, gender or other protected attribute is shown or filterable |
| Revenue loss (D-457) | Accepting an offer spends a referral like any request; referrers stay free and unpaid (D-055) |
| Spam toward seekers | 5 offers a day per referrer, one live offer per pair, 90-day quiet after a decline |
| Paid visibility | Relevance-only ranking; no paid boosts (D-006, D-040) |

**Human (D-454):** the referrer is a busy employee who wants to help good people and fears spam and wasted effort; they pick (autonomy) and see a short, relevant card (effort). The seeker is often employed and fears being seen; they choose to be found (consent) and stay anonymous until they say yes (trust). Principles: self-determination theory, Fogg B = MAP, reciprocity.

**Agent (D-443):** a seeker's agent can list offers and accept one under the seeker's grant, with the same quote and spend path; an agent never searches candidates for a referrer.

## Rows (each behind `REFERRER_SEARCH_ENABLED`, off)

1. `RSEARCH-contracts` (Tier 1 privacy): Zod contracts for opt-in visibility, the anonymous card (allow-listed fields), the filter allow-list, and the offer state machine (sent, accepted, declined, expired, withdrawn). Red-first tests: no protected field can enter a card or filter; the own-employer exclusion; acceptance goes through the existing creator.
2. `RSEARCH-migration` (Tier 1): additive tables for seeker visibility (opt-in, exclusions) and referral offers, verified apply-twice; next free SQL number at build time.
3. `RSEARCH-api` (Tier 2): verified-referrer-only search with exclusions applied server-side, offer send/withdraw with limits, seeker list/accept/decline; acceptance calls the existing request creator under the seeker's idempotency key.
4. `RSEARCH-seeker-ui` (Tier 2): opt-in toggle with plain consent text, exclusions, and an Offers list with the quote before Accept.
5. `RSEARCH-referrer-ui` (Tier 2): Find candidates with filters, anonymous cards and Send offer, at 390, 320 and 1280.
6. `RSEARCH-privacy-text` (owner): one Privacy Policy line describing the opt-in visibility. Terms and Privacy text is the owner's (D-434); agents draft it and the owner approves it.
7. `RSEARCH-release` (Tier 1): turns the switch on after signed-in seeker and referrer journeys on desktop and phone, the owner's Privacy text, required CI and a 24-hour Sentry watch.

**Metric:** offers sent, offer acceptance rate, and the referral rate of accepted offers compared with seeker-initiated requests.

## Status

- Dec 3 2026: registered by Claude Code · a746 (D-460). No switch is turned on by this packet.
