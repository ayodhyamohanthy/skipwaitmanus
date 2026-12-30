# Perf harnesses

The scripts in `scripts/perf/` are the measurement harnesses behind the job-detail and landing
performance work of 27 to 28 Dec 2026. `NOTES.md` is that work's run log: the numbers, the two
retractions, and the traps. Read the notes before trusting a number from any harness here.

Each script drives a local Chrome over the DevTools protocol and prints its evidence to stdout. They
are kept here as the record, not as CI tooling: they hardcode `/workspace/lh/node_modules` for
`lighthouse` and `chrome-launcher`, they need a Chrome binary, and they expect a Node with a global
`WebSocket`. Run them from a box that has those.

| script | what it measures | invocation |
| --- | --- | --- |
| `lh.js` | Lighthouse per URL: 412x823 DPR 1.75, Slow 4G, 4x CPU, devtools throttling, a fresh browser per run, cache-busted URL, signed out. One evidence file per run, with `MemAvailable` and the Chrome process count, because a contended box is what invalidates a batch. | `node scripts/perf/lh.js <url> <tag> <runs> <outDir>` |
| `profile.js` | A CPU profile of one page under the same throttling, so script evaluation can be attributed to functions and files instead of guessed at. | `node scripts/perf/profile.js <url> <waitMs>` |
| `gcfn.js` | Goal-common's self time ranked by function over N runs, for the "what is the 364ms made of" question. | `node scripts/perf/gcfn.js <url> <runs>` |
| `band.js` | The consent card's timeline from mount to 6s: layout shifts with their sources, `document.fonts` readiness and load events, and the card's own placement. | `node scripts/perf/band.js <url>` |
| `chunks.js` | Every JS chunk the page actually requests, in order and with timing, so a chunk claim is read off the network and not off the build manifest. | `node scripts/perf/chunks.js <url>` |

`profile.js`'s second argument is `waitMs`, the wait after load before the profile stops. It is not a
tag. A tag there becomes `NaN` and the profile stops early: 68ms of noise, which cost a run. Only
`lh.js` takes a tag.

Two traps decide how every number here reads, and both are in the notes:

- A headless browser never loads the Sentry SDK. `HEADLESS_BROWSER` returns false before the dynamic
  import, by design, so a headless page never fetches it. Every Lighthouse or profile number on these
  routes after #6132 is therefore an upper bound on the improvement, not the improvement itself.
- `shared/` is bundled into the client, so "no client files changed" does not mean the same bundle.

The two files under `patches/` are the diffs as they were measured. Both are merged; they are kept
because `NOTES.md` refers to them by path, and that path was on a lane box that no longer exists.
