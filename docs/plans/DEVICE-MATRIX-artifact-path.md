# DEVICE-MATRIX-artifact-path: Android device-matrix runs cannot upload their evidence because the device path contains a colon

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4013.md) · `agent/queue/device-matrix-artifact-path` · no dependencies. Implementation needs a separate assignment.

**Human:** the real-device matrix is how a person proves every route loads on real Android and iOS phones and keeps the screenshot of the first break as evidence. On Android the BrowserStack SDK names the Playwright project `chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile`; `routeMatrix.ts` uses that name directly as a directory and file name under `.matrix`, and `actions/upload-artifact@v4` refuses a `:` in any artifact path, so the whole evidence artifact (741 files) is dropped and the `Upload the matrix evidence` step fails on every Android matrix run.

## Evidence (2 Jan 2027; origin/main `84445c33a7`; workflow logs and code read; live probes)

- **The upload step fails on a colon in the device path, on three real-device runs today** (workflow `Device matrix (every route on every device)`, upload step `.github/workflows/device-matrix.yml:245-257`, paths `e2e/devices/.matrix`, `e2e/devices/routes.json`, `e2e/devices/devices.json`, `include-hidden-files: true`):
  - run [53249207161](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53249207161) (created 04:37:58Z, head `cf56a27785519a2778e1356e019e961c6688812b`): 05:57:15.978Z `With the provided path, there will be 741 files uploaded`; 05:57:15.980Z `##[error]The path for one of the files in artifact is not valid: /.matrix/chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile/about.png. Contains the following character:  Colon :`;
  - run [53254875273](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53254875273) (created 05:34:45Z, head `f6b580092341aa68488e410d505759351d274683`): 06:37:19.904Z the same error on `/.matrix/chrome-Samsung Galaxy S23:13.0-browserstack-mobile/about.png`;
  - run [53266558110](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53266558110) (created 07:31:20Z, head `33bb5a9541fd6056ae69542f2ac6dbb5e6273254`): 09:11:52.753Z `With the provided path, there will be 741 files uploaded`; 09:11:52.755Z the same error on `/.matrix/chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile/about.png`.
- **The device names.** BrowserStack SDK logs `matrix chrome-Samsung Galaxy S23:13.0-browserstack-mobile ok / …` and `matrix chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile ok / …` (run 53266558110 log lines 588+, 884+). `e2e/devices/route-matrix.sdk.devices.ts:28` sets `const deviceId = info.project.name || "android";`.
- **Where the path is built.** `e2e/devices/routeMatrix.ts:139`: `const screenshot = path.join(outDir, options.deviceId, \`${slugForRoute(route.path)}.png\`);` and `:248-252` `writeDeviceReport`: `const file = path.join(outDir, \`${report.device}.json\`);`. `slugForRoute` (`:77-80`) sanitizes the route segment only; `deviceId`/`report.device` is used unsanitized. `MATRIX_OUT_DIR` (`:59`) resolves to `e2e/devices/.matrix` (workflow env `MATRIX_OUT_DIR: ${{ github.workspace }}/e2e/devices/.matrix`, `.github/workflows/device-matrix.yml:236`).
- **Why it matters.** The workflow header says "The screenshots and the per-device JSON are uploaded as this run's artifact, because the screenshot is the record a person opens, not a tick" (`:10-11`), and the owner's device rule requires the artifact to carry the screenshot of the first break (`AGENTS.md`, BrowserStack section: "The artifact carries the screenshot of the first break"). Issue #8256's body tells readers "The step summary and the run artifact carry every reading and screenshot" although the artifact does not upload. The `Record the build this matrix covered` step runs only on `success()` (`:310-320`), so a passing Android matrix still could not record `device/matrix`.
- **State today.** Runs 53276302008 (09:07:46Z), 53276963441 (09:14:01Z), 53277709604 (09:21:02Z) finished success with `matrix: skipped` (device-slot lease only); 53279256968 (09:35:54Z) queued; live API/web `291263d7ac70de72e727ffea19f67186ce4f543d` at 09:30 UTC. Device-matrix issue #8256 (opened 09:11:54Z) reports the `/groups` 404 on the same run 53266558110, already covered by row `DEVICE-MATRIX-dark-group-routes` (D-4005, PR #8249 merged) and a separate defect from this upload path.
- **Not covered** (2 Jan 2027, origin/main `84445c33a7`; rows, decisions and every open PR file checked): `DEVICE-MATRIX-dark-group-routes` (D-4005) is the `/groups` route list; `BUG-8179` is the BrowserStack slot serialisation; open PR #8247 (`QA-device-journey-split`) touches `.github/workflows/live-qa-devices-live.yml`, `e2e/devices/journeys.ts` and journey specs, not routeMatrix or the matrix upload; no row, packet, decision or open PR names the colon upload error or slugs the device path segment.

## What to fix (`owns`)

Registration only; a separate assignment implements.

`e2e/devices/routeMatrix.ts`, new `e2e/devices/routeMatrix.test.ts`, this packet and its row file `docs/plans/rows/202701020930-DEVICE-MATRIX-artifact-path.json`.

1. **Slug the device path segment once in `e2e/devices/routeMatrix.ts`.** Add one exported helper beside `slugForRoute` (`:77-80`) that maps a device/project id to a filesystem- and artifact-safe segment by replacing characters outside `[a-zA-Z0-9._-]` with `_` (e.g. `chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile` → `chrome-Samsung_Galaxy_S23_Ultra_13.0-browserstack-mobile`). Use it at `:139` for the screenshot directory and at `:249` for the per-device report file name. Keep `report.device`, `report.deviceName`, `deviceSummaryLine` (`:257-261`) and the `matrix …` log lines showing the real device id; the JSON content is unchanged. The mapping must be stable and distinct for every current device in `e2e/devices/devices.json` and the two Android SDK project names.
2. **Sweep every device-derived path under `e2e/devices/.matrix`.** Audit the `info.attach(\`matrix-${deviceId}.json\`)` attachment (`e2e/devices/route-matrix.sdk.devices.ts:54`) and any Playwright output path that lands inside the uploaded directory, so no colon-bearing path remains under `e2e/devices/.matrix`. Do not remove Android files from the upload, change the upload path list or drop screenshots.
3. **Tests, red first**, in `e2e/devices/routeMatrix.test.ts`: the helper turns both Android project names and the iOS/iPad ids into segments with no `:` or path separator, stable across calls and unique across devices; `writeDeviceReport` with a device id containing `:` writes a `.json` under a temp `outDir` whose path has no colon while `report.device` keeps the real id; the screenshot path expression (extract a helper such as `deviceScreenshotPath(outDir, deviceId, routePath)` if needed) produces no colon for a device id with `:`.
4. **Verification.** After the merge, a real Android device-matrix run's `Upload the matrix evidence` step succeeds and artifact `device-matrix-<run_id>` contains the per-device JSON and at least one Android screenshot under a colon-free `.matrix/…` path, with the `matrix` job not failed by the upload step. Record run id, head, served build sha, artifact id and size, and a listing excerpt in this packet's Status. If the next run is skipped by the slot lease, dispatch the workflow and report that run; never claim pass without a real artifact.

**Not in scope:** the `/groups` route enumeration or dark-route expectations (`DEVICE-MATRIX-dark-group-routes`), matrix thresholds/expectations, device choice or BrowserStack SDK configuration, the device slot lease (`BUG-8179`), the live-qa-devices live workflow or journey specs (PR #8247), `.github/workflows/device-matrix.yml` upload paths or triggers unless a path change is proven necessary and named in the Status, any price, money, login, identity, privacy, legal-text or ranking rule; no new dependency, switch or secret.

## 10/10 precheck (D-437)

- **Any device run:** every file under `e2e/devices/.matrix` has an artifact-safe path; the per-device JSON and screenshots upload and a person can open them; the real device id stays readable in the JSON, the step summary and the log.
- **Truth (D-153):** the failure issue's promise that the artifact carries the readings and screenshots becomes true; the summary still names each device by its real name.
- **No new cost or risk:** same provider, same devices, same workflow and upload paths, no new dependency, switch or secret.
- **Failure stays honest:** a route failure still fails the matrix on its readings; the upload no longer hides the evidence behind a second failure.

## Acceptance

- Red-first pins in `e2e/devices/routeMatrix.test.ts` fail on current main (a device id containing `:` yields a colon-bearing `.matrix` path) and pass after; focused tests, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- One real Android device-matrix run on a commit containing the merge shows `Upload the matrix evidence` success with an artifact id and a listing that includes the Android per-device JSON and a screenshot under a colon-free path; recorded in this packet's Status.
- No change to the route list, thresholds, workflow triggers/uploads/lease, prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Runs 53249207161, 53254875273, 53266558110 (upload-step colon errors and Android project names), 53276302008, 53276963441, 53277709604 (matrix skipped), 53279256968 (queued); issue #8256 (device-matrix, opened 09:11:54Z); live `https://skipwait.me/api/health/ready` `291263d7ac70de72e727ffea19f67186ce4f543d` at 09:30 UTC.
- Code on origin/main `84445c33a7`: `e2e/devices/routeMatrix.ts:59,77-80,139,248-261`; `e2e/devices/route-matrix.sdk.devices.ts:28,51-54`; `e2e/devices/playwright.matrix.config.ts`; `e2e/devices/playwright.android.config.ts`; `.github/workflows/device-matrix.yml:10-11,220-257,310-320`.
- Decisions: D-482, D-430, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- DEVICE-MATRIX-artifact-path: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet), 2 Jan 2027, origin/main `84445c33a7`; packet and row only.
- DEVICE-MATRIX-artifact-path: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-02 — branch agent/queue/device-matrix-artifact-path.
