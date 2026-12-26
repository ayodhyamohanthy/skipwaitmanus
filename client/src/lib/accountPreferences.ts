// PERF-phone-budget-2500-next: DisplayPrefsSync (time zone and date format) and useLanguageSync
// (language) both read GET /api/account/preferences on the same sign-in mount. One in-flight read
// serves both hooks, so a signed-in route sends one request instead of two.
export type AccountPreferencesBody = {
  preferences?: { timeZone?: unknown; dateFormat?: unknown; language?: unknown };
};

let inFlight: Promise<AccountPreferencesBody | null> | null = null;

/** Reads the account preferences once for all callers in the same mount; null when unreadable. */
export function fetchAccountPreferences(getToken: () => Promise<string | null>): Promise<AccountPreferencesBody | null> {
  if (inFlight) return inFlight;
  const request = (async (): Promise<AccountPreferencesBody | null> => {
    try {
      const token = await getToken();
      const response = await fetch("/api/account/preferences", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      return body && typeof body === "object" && !Array.isArray(body) ? body as AccountPreferencesBody : null;
    } catch {
      return null;
    }
  })();
  inFlight = request;
  void request.finally(() => { if (inFlight === request) inFlight = null; });
  return request;
}
