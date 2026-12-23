// NO-SHOW-ban (D-1141): whether the warning a person reads before committing should render.
//
// The answer comes from the server, from the same read of NO_SHOW_BAN_ENABLED that decides whether
// the no-show endpoints exist at all (server/noShowGate.ts). It is deliberately not a build-time
// mirror: a mirror can disagree with the server, and the dangerous direction is a rule that runs
// while nobody was warned. Asking at runtime makes that impossible - if the answer is true the
// endpoints are registered, and if it is false they are not.
//
// One request per page load, shared by every mount, and a failure to answer means "off": a warning
// that cannot be confirmed is never shown, and the rule it warns about is not running either.
let cached: Promise<boolean> | null = null;

export function noShowWarningEnabled(): Promise<boolean> {
  if (!cached) {
    cached = fetch("/api/no-show/state", { headers: { accept: "application/json" } })
      .then(response => (response.ok ? response.json() : { enabled: false }))
      .then((body: { enabled?: boolean }) => body.enabled === true)
      .catch(() => false);
  }
  return cached;
}

/** Tests only: forget the answer so the next mount asks again. */
export function resetNoShowWarningCache(): void {
  cached = null;
}
