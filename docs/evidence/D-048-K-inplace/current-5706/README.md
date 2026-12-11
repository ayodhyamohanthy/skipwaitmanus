# D-048-K-inplace: 5706 evidence, not retirement completion

Recorded November 29, 2026. [Release/acceptance receipt](../release.json),
[local validation](validation.json), [capture manifest](capture.json),
[pair results](parity.json), and [decoded pixel measurements](pixel-differences.json).
Paths in the validation SHA-256 maps are repository-relative.

## What was actually tested

- Independent local production builds used baseline
  `a71286d89da4858c82faf6006e4cc655f3418343` and candidate HEAD
  `6bf8c7de2c350b1347548a9d68f347ee4af786ea` **plus the then-dirty QA harness**.
  The baked commit metadata identifies those original builds, not a later commit.
- The primary recorded completed exit 0 for `pnpm check`, the focused eight-file
  Vitest run (327 passed), and both production builds. The supplied build logs
  include completed postbuild steps; the test log includes final counts. Shell
  exit codes are the primary's command-result evidence, not fields reconstructed
  from those text logs. The focused summary does not preserve its eight-file
  argument list. This is not a full-suite pass.
- There are 48 fresh synthetic captures: 12 states at 1280 and 390, before and
  after, forming 24 pairs. All pairs have equal body text and API method/path
  multiplicities; 18 have the same API sequence. Twenty pairs are PNG-byte-
  identical, including all 12 mobile pairs. Each of four desktop pairs differs
  at 12 pixels, maximum channel delta 1/255, within x=1111..1223, y=14..43.
  These are exact decoded-channel comparisons, not a perceptual threshold pass.
- Every capture reports zero overflow, page errors and unmatched APIs. All APIs
  and external telemetry were intercepted; production requests were zero.
  Synthetic company/conversation/landed states are not real-account live proof.
- The tested harness/code and capture hashes survived source checkpoint
  `69cf8265b95f83e6416ea06ba0d73c4ba4a91f14` and integration
  `8c9622e4ca261ad463482462d3e5a1319a92dfcc`. Integrated main is
  `d3512c419ac9dc70c75f6bcbf433975de5ba84ee`; its Group-contract changes do not
  overlap client/package/lock files. The producer adds no application delta
  against that main. Hash continuity is not a build or required-CI run on the
  final integration, and none is claimed here.

The primary actually opened 11 local PNGs: before/after requests-populated-1280,
before/after conversation-seeker-pending-1280, after/company-390,
after/conversation-seeker-accepted at both widths, after/landed-success at both
widths, after/landed-empty-390 and after/landed-error-390. Its observation was
**no observed layout change in the reviewed pairs/states**. This does not mean
native inspection of all 48 images or 24 identical pairs. The existing Kit
landed-error styling remains; it was not redesigned.

## Preserved history and incomplete acceptance

All 38 historical artifacts, including the [historical full-local RED
receipt](../local-gate.json), are unchanged. That historical run has two failed
files/tests, 736 passed files, 7,750 passed tests and two 20-second timeouts.
Neither the focused pass nor this evidence refresh turns it green or establishes
the cause of the failures. No fresh full-local-suite result is supplied.

The primary inspected eight existing signed-in navigation PNGs from
[Live QA run 46178146392](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46178146392),
dated November 28, 2026, in
[artifact 15276572507](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46178146392/artifacts/15276572507):
seeker `/requests`, `/ask`, `/explore` and referrer `/queue`, each at 1280/390.
Only those eight allow-listed route facts, error counts and PNG hashes are
projected into `release.json`; the full archive and account data are not copied.
Those rows report HTTP 200, unchanged paths, and no recorded errors/overflow or
findings. This is existing navigation evidence, not a fresh dispatched journey.

The primary's November 29 canonical readback matched the artifact's separate
release identities: web `a6e387f4051aeab32de79ce0a1ded59f01eaa68a`, API
`b4ea38c7a9a11ec492c7fda5b50d128f78773364`. The actual API payload is
`{ "ok": true, "state": "ready", "service": "skipwait-api", "commitSha": "b4ea38c7a9a11ec492c7fda5b50d128f78773364" }`;
the `/explore` HTML `git-commit` metadata has the web SHA. No UTC readback time
was retained, and no new live QA was dispatched. Public readback surfaces:
[`/api/health/ready`](https://skipwait.me/api/health/ready) and
[`/explore`](https://skipwait.me/explore). The recorded date/SHAs are the evidence;
a later response from these URLs is not retroactive proof.

Still unverified: current canonical **company detail**, an actual
**seeker-specific conversation**, and **`/landed`**, all signed in at 1280/390;
24-hour Sentry all-recent-events and route queries. Final integrated required CI
was unverified at the historical receipt snapshot; see the new dated CI readback
below. No Sentry zero-event count is asserted. The primary reported missing Sentry
CLI (command exit 127), no environment names containing `SENTRY`, and empty
client MCP resources. These are local capability findings, not a global task
block or proof that no other session can finish acceptance.

[Producer PR #1627](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1627)
supplies QA support, not completed retirement. The workflow checks out `main`.
After the producer lands, the `todo` successor
`agent/queue/d048-k-inplace-acceptance-5706` requires a **normal picker claim**,
then an authorized manual main `journeys` run using the three new seeker capture
paths. Do not dispatch the branch to bypass checkout-main, relabel the old run,
repeat already-landed deletions, or mark retirement done from the producer.

## New dated CI readback — November 29, 2026

The primary's live `gh pr view` readback reports that exact published QA-support
head `8c9622e4ca261ad463482462d3e5a1319a92dfcc` passed
[CI 46185797897](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46185797897):
compiler, all test shards and aggregate, E2E and production build succeeded.
Current main `d3512c419ac9dc70c75f6bcbf433975de5ba84ee` passed
[CI 46184714474](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46184714474).

This is a new CI observation, not a relabeling of the original local tests,
builds or captures as final-head, full-suite or live proof. Their provenance and
the JSON receipts remain historical; their pending/unverified CI wording records
the earlier snapshot. Signed-in company-detail, actual seeker-conversation and
`/landed` captures at 1280/390, plus the 24-hour Sentry evidence, remain unverified.
No protected landing or live acceptance is claimed. A new evidence-only commit
needs its own required CI; neither cited run certifies that future commit.

## Reproduce without overwriting receipts

Use an isolated checkout with the pinned existing toolchain/dependencies. The
following placeholders deliberately identify new output locations and an
explicit focused-file selection, not recovered command arguments:

```sh
BASELINE_TREE="<prepared-baseline-checkout-at-a71286d89>"
CANDIDATE_TREE="<candidate-checkout-with-the-tested-harness>"
RESULTS="<new-capture-output-directory>"
FOCUSED_TEST_FILES="<space-separated-eight-focused-test-files>"
(cd "$BASELINE_TREE" && VITE_GIT_COMMIT_SHA=a71286d89da4858c82faf6006e4cc655f3418343 pnpm build)
(cd "$CANDIDATE_TREE" && pnpm check)
(cd "$CANDIDATE_TREE" && LANG=en_US.UTF-8 pnpm exec vitest run $FOCUSED_TEST_FILES --maxWorkers=1)
(cd "$CANDIDATE_TREE" && VITE_GIT_COMMIT_SHA=6bf8c7de2c350b1347548a9d68f347ee4af786ea pnpm build)
node docs/evidence/D-048-K-inplace/capture.mjs "$BASELINE_TREE/dist/public" "$CANDIDATE_TREE/dist/public" "$RESULTS"
git diff --check
```

The explicit SHA variables reproduce the **original baked metadata only**;
they must not label a later build as that source. Retain the actual checkout,
dirty-harness diff, new logs and exit results for any reproduction. A new run
gets a new receipt; do not overwrite these captures or historical manifests.

Verify committed artifact/code hashes and parity from the repository root:

```sh
python3 - <<'PY'
import collections, hashlib, json, pathlib
root = pathlib.Path('.')
base = root / 'docs/evidence/D-048-K-inplace/current-5706'
v = json.loads((base / 'validation.json').read_text())
for group in v['repositorySHA256'].values():
    for name, expected in group.items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == expected, name
c = json.loads((base / 'capture.json').read_text())
rows = {(x['phase'], x['name'], x['width']): x for x in c['results']}
for pair in json.loads((base / 'parity.json').read_text())['pairs']:
    a = rows['before', pair['name'], pair['width']]
    b = rows['after', pair['name'], pair['width']]
    assert (a['text'] == b['text']) == pair['textAndApiCountsEqual']
    assert collections.Counter(a['calls']) == collections.Counter(b['calls'])
    assert (a['calls'] == b['calls']) == pair['apiSequenceEqual']
    assert (a['sha256'] == b['sha256']) == pair['pngByteIdentical']
assert not json.loads((base.parent / 'release.json').read_text())['retirementComplete']
print('Repository hashes and 24 pair receipts verified; acceptance remains incomplete.')
PY
```

The pixel receipt separately records exact PNG decoding measurements for the
four unequal pairs. Its bounds/deltas were recomputed against the actual files
by this evidence worker, not inferred from PNG byte size or visual similarity.
