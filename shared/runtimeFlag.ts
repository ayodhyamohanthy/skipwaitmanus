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
export function readRuntimeFlag(defaultValue: boolean, raw: string | null | undefined): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "true" || value === "1" || value === "on") return true;
  if (value === "false" || value === "0" || value === "off") return false;
  return defaultValue;
}

/** The server's environment entry for a flag, or undefined in a browser bundle. */
export function serverFlagValue(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.[name];
}

/** The build-time value a Vite bundle inlined for this flag (`VITE_<NAME>`), if any. */
export function buildFlagValue(name: string): string | undefined {
  const meta = (globalThis as { __viteFlagEnv?: Record<string, string | undefined> }).__viteFlagEnv;
  if (meta) return meta[`VITE_${name}`];
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const value = env?.[`VITE_${name}`];
  return typeof value === "string" ? value : undefined;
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
