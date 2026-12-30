/**
 * A switch that ships as a build-time default but can be overridden at runtime.
 *
 * Nine features are built and off, each behind a compile-time constant in `shared/`.
 * A constant can only change with a new bundle, so turning one off again rebuilds
 * everything — the opposite of an independently reversible switch. This reader lets a
 * constant stay the default while the deployed Worker overrides it from one environment
 * variable, so a single feature can be turned off in seconds without touching the others.
 *
 * The browser bundle has no `process`, so there the default stands and the override is
 * whatever the build inlined: a client-only surface still needs a deploy, and that is
 * stated per flag rather than hidden.
 */
export function parseFlagBoolean(raw: string | null | undefined): boolean | undefined {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "true" || value === "1" || value === "on") return true;
  if (value === "false" || value === "0" || value === "off") return false;
  return undefined;
}

export function readRuntimeFlag(defaultValue: boolean, raw: string | null | undefined): boolean {
  return parseFlagBoolean(raw) ?? defaultValue;
}

/** The server's environment entry for a flag, or undefined in a browser bundle. */
export function serverFlagValue(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.[name];
}

/**
 * Every flag this reader may take from the build, with each `import.meta.env.VITE_...` written out
 * literally so Vite's inliner can substitute it.
 *
 * The computed lookup this replaces (`import.meta.env[`VITE_${name}`]`) is invisible to the inliner:
 * it does not replace a dynamic key, the inlined env object carries no VITE_ keys at all, the lookup
 * returns undefined, the flag falls to its default of false, and the bundler then folds that constant
 * and drops the gated module from the shipped JavaScript. On 2026-12-23 that is exactly how six
 * switches read "true" in /build-info.json while their features did not exist in the bundle a user
 * downloaded. Every check short of grepping the bundle agreed the feature was on.
 *
 * A flag that is not in this map is a programming error, not a false: see buildFlagValue.
 */
const BUILD_FLAG_VALUES: Readonly<Record<string, string | undefined>> = {
  AGENT_PAYMENT_GRANTS_ENABLED: import.meta.env?.VITE_AGENT_PAYMENT_GRANTS_ENABLED,
  ERASURE_COMPLETION_ENABLED: import.meta.env?.VITE_ERASURE_COMPLETION_ENABLED,
  JOIN_COVERAGE_NOTICE_ENABLED: import.meta.env?.VITE_JOIN_COVERAGE_NOTICE_ENABLED,
  REASONS_COACH_ENABLED: import.meta.env?.VITE_REASONS_COACH_ENABLED,
  REFERRER_CONTINUITY_ENABLED: import.meta.env?.VITE_REFERRER_CONTINUITY_ENABLED,
  REFERRER_EMPLOYMENT_CHANGE_ENABLED: import.meta.env?.VITE_REFERRER_EMPLOYMENT_CHANGE_ENABLED,
  WEB_PUSH_ENABLED: import.meta.env?.VITE_WEB_PUSH_ENABLED,
};

/** The flag names this reader knows, for tests and for the enumeration in the docs. */
export const RUNTIME_FLAG_NAMES: readonly string[] = Object.keys(BUILD_FLAG_VALUES);

/** The build-time value a Vite bundle inlined for this flag (`VITE_<NAME>`), if any. */
export function buildFlagValue(name: string): string | undefined {
  const meta = (globalThis as { __viteFlagEnv?: Record<string, string | undefined> }).__viteFlagEnv;
  if (meta) return meta[`VITE_${name}`];
  // Loudly, not silently: a name missing here would resolve to false in the browser and reproduce
  // the folded-out bug this map exists to fix. A test pins the map against every runtimeFlag call.
  if (!Object.prototype.hasOwnProperty.call(BUILD_FLAG_VALUES, name)) {
    throw new Error(`runtimeFlag("${name}") has no static VITE_ entry in BUILD_FLAG_VALUES (shared/runtimeFlag.ts); add one so the build can inline it`);
  }
  return BUILD_FLAG_VALUES[name];
}

/**
 * The flag's value. The server's environment wins, so a deployed Worker can reverse one
 * switch in seconds; a browser bundle falls back to the `VITE_<NAME>` value the build
 * inlined, and then to the default. A client-only surface therefore still needs a new
 * bundle to change, and that is the one asymmetry this cannot remove.
 */
export function runtimeFlag(name: string, defaultValue: boolean): boolean {
  return readRuntimeFlag(defaultValue, serverFlagValue(name) ?? buildFlagValue(name));
}

/**
 * FLAGS-endpoint (29 Dec 2026): the same resolution `runtimeFlag` performs, plus which input decided it, so a reader
 * can tell "off because nothing set it" from "off because the environment says so". The server's variable wins over
 * the build's inlined `VITE_` value and then the default, exactly as `runtimeFlag` resolves it - a source that claims
 * otherwise would be a second opinion, not a reading.
 */
export function runtimeFlagReport(name: string, defaultValue: boolean): { value: boolean; source: "env" | "build" | "constant" } {
  const fromEnv = parseFlagBoolean(serverFlagValue(name));
  if (fromEnv !== undefined) return { value: fromEnv, source: "env" };
  const fromBuild = parseFlagBoolean(buildFlagValue(name));
  if (fromBuild !== undefined) return { value: fromBuild, source: "build" };
  return { value: defaultValue, source: "constant" };
}
