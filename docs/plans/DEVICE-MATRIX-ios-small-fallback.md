# DEVICE-MATRIX-ios-small-fallback: full-tier device-matrix runs refuse at resolve because the iOS 16+ filter drops the account's only small iPhone (issue #8067)

**Registration only · 1 Jan 2027 · Tier 2 · QUEUE.** [Decision](../decisions/D-zslrz8b65iui4r4n9rgut1u0jeoe92t30ukgahoyslrkheoln7d0rz7ww3ftpsu08szaic2bcs9rit26esfsp5a4remwhinew319o8hjev2syxerrk1roa9vykvyj7h9k24ecs1oxfyzk5cabo568a101ucrzopqiermt71xqc09rknmw9a03iee6434jn85y0shmonffhatevv8zedyl29mxcn229ozt1y28vlewhotnrulp44tgnu0.md) · row `docs/plans/rows/202701020400-DEVICE-MATRIX-ios-small-fallback.json` · branch `agent/queue/device-matrix-ios-small-fallback`.

Refs issue: #8067

| Field | Value |
|---|---|
| Task / tier | `DEVICE-MATRIX-ios-small-fallback` / Tier 2 |
| Lane / branch | `device-matrix-ios-small-fallback` / `agent/queue/device-matrix-ios-small-fallback` |
| Depends on | none (`dependsOn: []`) |
| Tracked issue | #8067 (`Device matrix failing on real devices`, label `device-matrix`, open 2027-01-01T20:46:17Z; six run-failure comments through 22:25:28Z) |
| Out of scope | `.github/workflows/device-matrix.yml`, the failure issue and its label, the `unavailable`/failure rule (a device claimed but never read must not pass for coverage), route enumeration, the journeys lane, BrowserStack account/plan/device settings, credentials or spending, product code, prices, money, login, identity, privacy, legal text, ranking; closing #8067 from this row |
| Checked | origin/main `2357abec3d770c5f5384a01482569ea07d998921` (1 Jan 2027 22:28 UTC); issue #8067 and its six run comments; runs 53185686466, 53197191908, 53198295896, 53199107897, 53206360143, 53207970344, 53208903398 logs; `scripts/browserstack-devices.mjs`, `scripts/browserstackDevices.test.ts`; resolver reproduced on a worktree at that main |

## Why

The owner direction of 1 Jan 2027 is "Every page should be tested in every device", and AGENTS.md makes real-device proof the default for every user-facing check. The full-tier device-matrix lane (`.github/workflows/device-matrix.yml`) ran its first full pass on 1 Jan: run [53185686466](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53185686466) (19:09:52Z, head `d1ae9c4a58`) resolved its devices —

```
  ios-small: iPhone SE 2022 (OS 15) - safari
  ios-large: iPhone 16 Pro Max (OS 27) - safari
webkit device list written to e2e/devices/devices.json (3)
```

— and then the iOS CDP step refused the iPhone SE 2022 on iOS 15 ("Could not start Mobile Browser … Invalid Command") while iOS 18 and 27 devices started. PR #8028 (`172b5553de`, merged 20:45:22Z) changed `resolveDevices` to prefer iOS 16+ devices and to record a refused device as `unavailable`. Its own comment states the intended fallback (`scripts/browserstack-devices.mjs:112-115`): "The oldest iOS the provider's Playwright CDP endpoint will start. iOS 15 on an iPhone SE 2022 was refused outright … so a small iPhone is picked from the versions the transport actually serves. If the account offers nothing newer the old device is still resolved, and the matrix records it as unavailable rather than losing the class silently."

Every full-tier run since then has refused in the `Resolve the devices and refuse the run when the plan cannot take it for free` step, before any session or plan minute is spent, with the identical error:

| Run | Started (UTC) | Head | Error |
|---|---|---|---|
| 53197191908 | 20:45:29 | 172b5553de | Real-device run refused: the account offers no device for ios-small. |
| 53198295896 | 20:54:52 | 21540f2778 | same |
| 53199107897 | 21:01:42 | edfc47df4b | same |
| 53206360143 | 22:02:46 | 8322eed664 | same |
| 53207970344 | 22:16:07 | 9b625fac3b | same |
| 53208903398 | 22:23:53 | e5dbcc65f1 | same |

Zero routes have been measured on the matrix since #8028; #8067 carries the failure comments, has label `device-matrix` (not `bug`/`incident`, so the picker's live bug pool never reads it), and no row, packet, decision, branch or open pull request names it.

## The defect

`scripts/browserstack-devices.mjs`, `resolveDevices` (`:124-135`):

```
const all = devices.filter(entry => entry.os.startsWith(group.platform) || (group.platform === "ipados" && entry.os.startsWith("ios") && /iPad/i.test(entry.device)));
const modern = group.engine === "webkit" ? all.filter(entry => (iosMajor(entry) ?? MIN_CDP_IOS_MAJOR) >= MIN_CDP_IOS_MAJOR) : all;
const pool = modern.length ? modern : all;
const named = group.prefer.map(preference => pool.find(entry => entry.device.toLowerCase() === preference.toLowerCase())).find(Boolean);
const pattern = named ?? pool.find(entry => group.match.test(entry.device));
if (!pattern) { missing.push(group.id); continue; }
```

The fallback at `:130` is decided for the whole platform, not per class. When the account offers at least one modern webkit device (iPhone 16 Pro Max OS 27, the iPad), `pool` is the modern list; for the `ios-small` class (`prefer` / `match: /iPhone (SE|1[23] mini)/i`, `:28-31`) the account's only small iPhone is iPhone SE 2022 on OS 15, which is not in `modern`, so `pattern` is undefined and `ios-small` lands in `missing`. Then `main` (`:261-265`) refuses the entire run with `the account offers no device for ios-small` — losing every class, not only the one without a modern device.

The existing test only covers `resolveDevices([pool[0]])` (`scripts/browserstackDevices.test.ts:174-177`) — a pool with no modern webkit device at all — so the mixed pool that the real account has is untested.

**Reproduced** on a worktree at `2357abec3d` with the account-shaped pool (`iPhone SE 2022` ios 15, `iPhone 16 Pro Max` ios 27, `iPad 9th` ipados 18, `Samsung Galaxy S23` android 13.0, `Samsung Galaxy S23 Ultra` android 13.0): `resolveDevices(pool)` returns the other four classes and `missing: ["ios-small"]`.

## What to fix (`owns`)

`scripts/browserstack-devices.mjs`, `scripts/browserstackDevices.test.ts`, this packet and `docs/plans/rows/202701020400-DEVICE-MATRIX-ios-small-fallback.json`.

1. **Make the old-device fallback class-level.** In `resolveDevices`, decide the modern preference per class: a class with at least one modern member (iOS 16+ iPhone for `ios-small`, iPad for `tablet`) chooses from its modern members as today; a class whose offered devices are all older than `MIN_CDP_IOS_MAJOR` resolves from all of that class's devices instead of pushing the class into `missing`. `missing` is kept only for a class the account offers no device for at all. The comment at `:112-115` must describe what the code does.
2. **Prefer a startable modern iPhone for `ios-small` when the account offers one.** When no modern iPhone matches the small `prefer`/`match` names, resolve a modern (iOS 16+) iPhone that is not the large class (a base iPhone 16/15/14, not Pro Max/Plus) for `ios-small` before falling back to an old iOS device; the large class's own prefer/match order is unchanged. This lets the small class be measured if the account lists a modern base iPhone, instead of landing on an iOS 15 SE the CDP endpoint refuses.
3. **Tests, red first** in `scripts/browserstackDevices.test.ts`:
   - the mixed pool (iPhone SE 2022 OS 15 + iPhone 16 Pro Max OS 27 + iPad 9th + both Androids) resolves `ios-small` and keeps the other four classes (`missing: []`);
   - a pool whose modern iPhones include a base iPhone (not Pro Max/Plus) resolves `ios-small` to the modern base iPhone;
   - a class with no device of any version stays in `missing`;
   - the existing two cases at `:167-177` keep their contract; update only an assertion whose contract changes and say why in the packet Status.
4. **Verification.** Focused test and `pnpm check` green on the exact head. After merge, read the next full-tier device-matrix run on a commit containing the merge: the `Resolve the devices…` step prints a per-class line for all five classes (`webkit device list … (3)`) and the run reaches devices. Record the run id, head sha, the resolved class lines and whether `ios-small` was startable or was recorded `UNAVAILABLE` with the provider's own words in this packet's Status. **Do not close #8067 unless the run actually measures every class**; if `ios-small` resolves to the iOS 15 device and is recorded unavailable, leave #8067 open naming that remaining provider limit — the resolver refusal is what this row fixes.

**Not in scope:** the workflow steps and thresholds, the failure issue and label, the `unavailable` rule (a claimed device that never ran must not pass for coverage), route enumeration, the devices journey lane, BrowserStack account/plan/device settings, credentials or spending, product code, prices, money, login, identity, privacy, legal text or ranking; no new dependency or switch.

## 10/10 precheck (D-437)

- **Any run, any account device list:** a class the account offers only in old iOS still resolves to its device rather than refusing every other class; a startable modern base iPhone is chosen for the small class when the account lists one; a class with no device at all still fails closed naming that class.
- **Truth (D-153):** the workflow error names only the class that is genuinely absent; a device the provider refuses is still recorded `unavailable` with the provider's own words and fails (never passes for coverage).
- **No new cost or risk:** no new provider, dependency, switch or spend; the pre-dispatch refusal still applies when a class truly has no device or the plan cannot take the sessions.
- **Failure stays honest:** when the small iPhone cannot be started, the run says so with the provider's words and #8067 stays open; the other devices still run.

## Acceptance

- Red-first pins fail on current main for the mixed pool (`missing: ["ios-small"]`) and pass after; the existing resolver tests, `scripts/browserstackDevices.test.ts`, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- After the fix is live on a Deploy that reaches production, the next full-tier device-matrix run resolves all five classes, dispatches devices and records in this packet's Status: run id, head sha, resolved class lines, devices started, and either a measured small class or `UNAVAILABLE` with the provider's words. #8067 is left open unless every class is measured.
- No change to the workflow steps/thresholds, the `unavailable` rule, routes, products, prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Issue #8067 (`Device matrix failing on real devices`, label `device-matrix`, opened 2027-01-01T20:46:17Z; run comments 20:58:14Z, 21:05:25Z, 22:04:48Z, 22:19:22Z, 22:25:28Z). Device-matrix runs 53185686466 (19:09:52Z, head `d1ae9c4a58`), 53197191908 (20:45:29Z, `172b5553de`), 53198295896 (20:54:52Z, `21540f2778`), 53199107897 (21:01:42Z, `edfc47df4b`), 53206360143 (22:02:46Z, `8322eed664`), 53207970344 (22:16:07Z, `9b625fac3b`), 53208903398 (22:23:53Z, `e5dbcc65f1`).
- Code on origin/main `2357abec3d`: `scripts/browserstack-devices.mjs:28-35,106-135,261-265`; `scripts/browserstackDevices.test.ts:155-178`; `.github/workflows/device-matrix.yml:140-150,185-226,244-276,281-315`; `e2e/devices/route-matrix.devices.ts:41-62`; `e2e/devices/playwright.matrix.config.ts`.
- Decisions: D-482, D-430, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- DEVICE-MATRIX-ios-small-fallback: in progress — deepseek-v4.1-flash · d97a — 2027-01-02 — branch agent/queue/device-matrix-ios-small-fallback. Registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `2357abec3d`, 1 Jan 2027; packet and row only, no runtime change.
- Evidence — DEVICE-MATRIX-ios-small-fallback — deepseek-v4.1-flash · d97a — 2027-01-02
  - Branch agent/queue/device-matrix-ios-small-fallback @ 361e214278, merged with origin/main df10077791
  - Red first: 3 failing before the fix in scripts/browserstackDevices.test.ts (mixed account-shaped pool returned missing ["ios-small"]; a modern base iPhone was not chosen for ios-small; a no-iPad pool reported ios-small missing as well)
  - Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest scripts/browserstackDevices.test.ts 17 passed / 0 failed / 0 skipped · build 0
  - Live: pending — after merge, read the next full-tier device-matrix run on a commit containing the merge (resolved class lines, devices started, ios-small measured or UNAVAILABLE with the provider's words); #8067 stays open unless every class is measured
  - Left out / follow-ups: none
- DEVICE-MATRIX-ios-small-fallback: live verification — deepseek-v4.1-flash · d97a — 2027-01-02 — device-matrix run `53249207161` on head `cf56a27785` (contains squash merge `793a0d5976`, PR #8141) passed the `Resolve the devices and refuse the run when the plan cannot take it for free` step and reached the device steps: `ios-small: iPhone 15 Pro (OS 27) - safari`, `ios-large: iPhone 16 Pro Max (OS 27) - safari`, `android-small: Samsung Galaxy S23 (OS 13.0) - chrome`, `android-large: Samsung Galaxy S23 Ultra (OS 13.0) - chrome`, `tablet: iPad 9th (OS 18) - safari`, `webkit device list written to e2e/devices/devices.json (3)`; `ios-small` was startable and measured 142/146 routes with 0 overflow; the run then failed on an unrelated route finding (`/groups`, `/groups/claim`, `/groups/claim/matrix-unknown-token`, `/groups/permissions` HTTP 404 on ios-small, ios-large and tablet) and the Android device step was not reached; #8067 stays open.
