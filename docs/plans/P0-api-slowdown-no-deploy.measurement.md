# P0-api-slowdown-no-deploy — quiet-window measurement, 23 Dec 2026

Measurement recorded 00:36–00:38 IST on 23 Dec 2026 against the live API, one request in
flight at a time, no probe sweep running. Live commit at the time: `/api/health` answered
`commitSha a4f3ebfaa83e6cc5d57f6919ad0aabb23cfee618`, the same commit as `origin/main`
`a4f3ebfaa` when the measurement started.

## What was measured

| Source | Reading |
|---|---|
| `GET /api/health` | `ok:true`, `schemaReconcileState:"ready"`, `containerStartingRetries:0` |
| `GET /api/health/latency` | `dbRoundTripMs:50`, `samplesMs:[50,50,50]`, `Server-Timing: app;dur=0` |
| `GET /api/companies?limit=20` ×6 | `app;dur` 297, 243, 240, 235, 273, 237 ms; total 0.573, 0.507, 0.680, 0.443, 0.485, 0.414 s; 138,594 bytes every time |

## The dominant leg

Application work, not the database. The container's own DB round trip measures 50 ms
(`/api/health/latency`), while the list route reports `app;dur` of 235–297 ms for the same
window: roughly 190–250 ms per call is spent above the DB round trip, and the payload is
byte-identical across all six calls, so the cost is in the read path, not in serialisation of
a varying result.

## What the read path does that the public payload never sends

`server/companyDirectory.ts` `list()` calls `load()`, which is `loadWithPresence()`. That
function loads companies and domains, then, for every listed domain, loads referrer
candidates (`source.loadReferrerCandidates`), loads allocated slot counts
(`source.loadAllocatedSlotCounts`), and computes both `computeOpenCompanyIds` and
`computePresentCompanyIds`. `list()` then maps through `toPublicCompany`, which sends only
slug, name, initials, industry, location, functions, blurb and domains: no availability, no
presence, no count (D-176, D-174 public-payload). Every one of those joins and both set
computations is discarded on the public list.

The single-company read (`get(slug)`) does need presence, and the admin reads do need
availability, so the lean path belongs to `list()` alone.

## Proposed fix (not yet run)

Give `list()` a lean loader that reads companies and domains only, assembles with an empty
open set, and never calls `loadReferrerCandidates`, `loadAllocatedSlotCounts` or the two
compute helpers:

```ts
async list(): Promise<CompanyDirectoryResponse> {
  const [records, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
  const listed = records.filter(record => record.status === "listed");
  const ids = new Set(listed.map(record => record.id));
  const companies = assembleCompanies(listed, domains.filter(row => ids.has(row.companyId)), new Set())
    .map(company => toPublicCompany(company));
  return companyDirectoryResponseSchema.parse({ companies });
}
```

Status: implemented and verified on 23 Dec 2026. `server/companyDirectory.test.ts` runs
47 tests green with the patch; reverting only `server/companyDirectory.ts` turns the new test
red ("expected [ [ 'acme.com', 'acme.co.uk', … ] ] to deeply equal []"), so the test pins the
lean path rather than describing it. Run with `scripts/local-verify.sh server/companyDirectory.test.ts`.

Still open on this row: the fix has not been measured against a live cutover, and the list
still has no version tag for cheap revalidation.

## Telling the three 503 mechanisms apart on a recurrence

For any recurrence, record on the same request: the HTML `data-company-seo-state` marker, the
`cache-control` header, the presence of a snapshot header, and the internal SEO document
status. The edge's own failure page carries `cache-control: no-store`, no snapshot header and
no state attribute; a thin document carries the state marker with empty content; a timeout
carries no body at all inside the edge deadline.
