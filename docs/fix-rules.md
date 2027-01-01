# Two rules a fix has to pass before it is called a fix

Both came out of 1 Jan 2027, and both are here because the same mistake kept being made in different
clothes: a check that answers a narrower question than the reader assumes, and reads green.

## 1. Count the call sites

A fix reaches the call sites that use the thing it changed. A defect lives at the call sites that can
reach it. If those two sets are not the same, the fix is a coincidence that happens to be green.

The case: the retry for the boot-window 503 was written on 29 Dec in `client/src/lib/apiFetch.ts` and
merged. 18 files import `apiFetch`; 274 call `fetch` directly. The form POST that lost its request was a
direct-fetch call site. The fix shipped, the defect did not move, and every green after it was true and
meaningless.

Before calling something fixed, write the two numbers down.

## 2. Run the test file a patch touches before pushing it

Before pushing a patch you did not write, run the test file it touches. Seconds, against a CI cycle.

The case: a patch handed over as "unrun - the lane had no node_modules and no push credential, so nothing
is claimed as passing". That label was accurate. It still hid a one-line scoping bug: three new tests
referenced a fixture declared inside a different `describe` block, so they failed with
"`testSeed` is not defined" on the first line. CI would have found it on its first execution and cost a
cycle; `vitest run <the file>` found it in two seconds.

"Unrun" is a true label that a reader takes to mean "probably fine". Running the file is what makes it
mean something.

## 3. Name the half, and read that half's own identity

The API and the web are separate builds and are allowed to be on different commits. So "verified live" has to
say which half it means and read that half's identity directly:

- API: `/api/health/ready` `.commitSha` - the commit baked into the running container.
- Web: the page's own `<meta name="git-commit">` - the commit the served HTML was built from.

`/build-info.json` is neither. It is written by the web build (`scripts/writeBuildInfo.mjs`, invoked only in
`deploy-pages.yml`), names its own workflow and the `VITE_*` values that build was given, and is served by Pages.
Quoting it beside `/api/health/ready` as "the two halves agree" compares two values from the same build and
proves nothing about the API - which is what happened all morning on 1 Jan 2027, including in this repository's
own deploy row, until someone checked which build wrote the file.

The same rule covers the mismatch itself: a Deploy API run that ships a commit other than the one it was
dispatched for is usually the resolver doing its job, because it will not ship a head whose own journeys have not
run. What would be a fault is the other direction - shipping a commit that is not a descendant of the deployed
one, or walking so far back that the target leaves the tested region.

## The family these belong to

- The deploy gate proved a shard could run journeys, not that the journeys proved the product.
- A Deploy API run proved it shipped the commit it resolved, not the commit it was dispatched for.
- `expect(body.codeRequired).not.toBe(true)` passed when the field was absent altogether.
- `expect(send).toBeVisible()` became a scroll, which proves a bounding box and not that anyone can see it.
- A deploy run concluded success because every step was skipped.

Each one is a check that passes on a state the product would never show a person, or that answers a
narrower question than the person reading it assumes. When a check goes green, ask what it would take for
it to be green while the thing it is guarding is broken. If that is easy, it is not a check yet.
