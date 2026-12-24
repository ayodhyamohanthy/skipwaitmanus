/** Shared test-account allowlist for Skippy and seeker agents; an empty list allows nobody. */
export function parseSkippieAllowedIds(value: string | undefined): ReadonlySet<number> {
  return new Set((value ?? "").split(",").map(entry => Number(entry.trim())).filter(id => Number.isInteger(id) && id > 0));
}

/**
 * D-444 convention (D-540 for seeker Skippy): the exact value "all" opens an allow-list to every
 * account. Strict like the switch: any other value is an id list, and blank allows nobody.
 */
export const SKIPPIE_ALLOW_ALL = "all";
export function parseSkippieAllowAll(value: string | undefined): boolean {
  return (value ?? "").trim() === SKIPPIE_ALLOW_ALL;
}
