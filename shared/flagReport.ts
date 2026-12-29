import { RUNTIME_FLAG_NAMES, runtimeFlagReport } from "./runtimeFlag";

/**
 * FLAGS-endpoint: one read-only answer to "which switches is this build actually running with", because tonight two
 * readers were misled by a comment that restated deployment config and by a flag whose wrangler literal disagreed with
 * what the code resolved.
 *
 * Booleans and sources only. No wrangler literals, no secret values, no config dump - a flag's *value* is what a
 * reader needs, and the source is what tells them whether flipping an environment variable would change anything.
 */

/**
 * The default each runtime flag falls back to when neither the environment nor the build says otherwise.
 * Each value equals the second argument at that flag's declaration (`shared/reasonsCoach.ts`,
 * `shared/referrerContinuity.ts`, ...); server/flagsRoute.test.ts pins the map against the declarations.
 */
const RUNTIME_FLAG_DEFAULTS: Readonly<Record<string, boolean>> = {
  AGENT_PAYMENT_GRANTS_ENABLED: false,
  ERASURE_COMPLETION_ENABLED: false,
  REASONS_COACH_ENABLED: false,
  REFERRER_CONTINUITY_ENABLED: false,
  REFERRER_EMPLOYMENT_CHANGE_ENABLED: false,
  WEB_PUSH_ENABLED: false,
  JOIN_COVERAGE_NOTICE_ENABLED: false,
};

export type FlagReading = { value: boolean; source: "env" | "build" | "constant" };

/**
 * Every runtime flag, resolved. The names come from `RUNTIME_FLAG_NAMES` so a new flag appears here without an edit;
 * a name with no recorded default is reported from the flag's own reader with `false` and the source it resolves to,
 * and a test pins the two lists against each other so a missing default fails loudly instead of going stale.
 */
export function runtimeFlagReadings(): Record<string, FlagReading> {
  const readings: Record<string, FlagReading> = {};
  for (const name of RUNTIME_FLAG_NAMES) readings[name] = runtimeFlagReport(name, RUNTIME_FLAG_DEFAULTS[name] ?? false);
  return readings;
}

export { RUNTIME_FLAG_DEFAULTS };
