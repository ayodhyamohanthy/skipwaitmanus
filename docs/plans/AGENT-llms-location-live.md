# AGENT-llms-location-live: llms.txt must state that public location lookup is live

- **Row:** `AGENT-llms-location-live` · Tier 3 · lane `agent-llms-location-live` · branch `agent/queue/agent-llms-location-live`
- **Registered by:** D-628 CEO review (Dec 19 2026), D-153, D-443, D-464, D-547
- **Owns:** `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, `docs/plans/AGENT-llms-location-live.md`, `docs/plans/assignments.json`

## Goal contribution

An agent or assistant reading `https://skipwait.me/llms.txt` must get true facts about what is live (D-153 writing rule; D-443 agent-ready read contract). Today the file tells agents to avoid a public endpoint that has been live for ten days.

## Evidence (live reads, Dec 19 2026)

- Live `GET https://skipwait.me/api/locations?q=lond` → `200`, `cache-control: no-store`, JSON `{"suggestions":[{"id":"city:2643743","kind":"city","label":"London, England, United Kingdom"}, …]}` (at most 10).
- Live `GET https://skipwait.me/api/locations?q=remote` → `200`, `{"suggestions":[{"id":"remote","kind":"remote","label":"Remote"}]}`.
- Live `GET https://skipwait.me/api/locations` and `?q=%20` → `400 {"error":"Invalid location search"}`.
- `LOC-typeahead` merged as PR #2313 (`750465de1`, 2026-12-09 12:06Z); it is in the released list.
- `client/public/llms.txt:62` still says: “Location suggestions are under construction (LOC-typeahead; release availability unverified): `GET /api/locations?q=<place>` is specified as public … Check availability before depending on this planned endpoint.” The same file already documents the live location filter semantics on line 51 (`Location filters: ...`), so the two paragraphs disagree.
- `scripts/llmsTxt.test.ts` pins parts of this line (`public, read-only`, `at most 10`, `{ id, kind, label }`, `No coordinates or private records`, `429 with Retry-After`, `503 rather than an empty success`) but never forbids “under construction” or “planned endpoint”.

## Required change

Rewrite line 62 in `client/public/llms.txt` as a live-endpoint fact (D-153 wording): `GET /api/locations?q=<place>` is live, public, read-only and `no-store`, answers at most 10 strictly validated `{ id, kind, label }` suggestions from the bundled GeoNames data, including `Remote` and `Remote in <country>`; no coordinates or private records are returned; 60 calls per client per minute; invalid input `400`, throttling `429` with `Retry-After`, unavailable data `503` rather than an empty success; a selected label stays editable free text up to 200 characters. Remove “under construction”, “release availability unverified”, “planned endpoint” and “Check availability” from that line. Do not change the location filter paragraph or any other `llms.txt` line.

Update `scripts/llmsTxt.test.ts` to pin the live wording on that line (live/public/read-only/no-store, at most 10, `{ id, kind, label }`, `Remote in`, 60 per client per minute, 400/429/503, editable 200) and to assert the line does not contain “under construction”, “planned endpoint” or “release availability”; keep every other assertion unchanged.

## Overlap note

Rows `AGENT-ACT-withdraw` (D-620) and `AGENT-ACT-reconfirm-clarify` (D-627) also own `client/public/llms.txt` and `scripts/llmsTxt.test.ts` for their agent-route paragraphs. Keep both edits: merge current `origin/main` before landing (D-309), touch only the location line and its test, and leave the withdraw paragraph intact.

## Out of scope / unchanged

No runtime code, server route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Live endpoint behaviour is not modified.

## Acceptance and proof

- Focused `scripts/llmsTxt.test.ts` green, `pnpm check` clean, docs/copy PR through required CI.
- Live `https://skipwait.me/llms.txt` readback after the Pages deploy contains the live `/api/locations?q=` wording and no “under construction” / “planned endpoint” for it; paste the snippet in the PR.

## Status

- AGENT-llms-location-live: done — 25bbcbfd0 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 25a8 — 2026-12-19 — branch agent/queue/agent-llms-location-live. `client/public/llms.txt:62` now states `GET /api/locations?q=<place>` is live, public, read-only and `no-store`, with at most 10 strictly validated `{ id, kind, label }` suggestions from bundled GeoNames data including `Remote` and `Remote in <country>`, no coordinates or private records, 60 calls per client per minute, invalid input 400, throttling 429 with `Retry-After`, unavailable data 503 rather than an empty success, and a selected label editable free text up to 200 characters; "under construction", "release availability", "planned endpoint" and "Check availability" are removed from that line only. Red first: `scripts/llmsTxt.test.ts` failed on the old wording; after the change 13/13 pass, with `pnpm check`, design-token audit, migration lint, deploy-trigger check, scope-check and `pnpm build` passing on main base `deb0d4184`. Required CI, landing and live readback recorded on PR.
