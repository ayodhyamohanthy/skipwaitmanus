// Loads the signed-in person's saved time zone and date format into the display store. Fail-soft: on any error the
// device defaults (or the guest's local choice) stay in effect.
import { useEffect } from "react";
import { useAuth } from "@/_core/auth";
import { setDisplayPrefs, validZone } from "@/lib/displayPrefs";
import { fetchAccountPreferences } from "@/lib/accountPreferences";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";

export function DisplayPrefsSync() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  // EXPLORE-first-paint-wave (31 Dec 2026): the saved time zone and date format are applied after the first
  // paint, so the preferences read does not compete with the page's own first-paint assets.
  const afterFirstPaint = useAfterFirstPaint();
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !afterFirstPaint) return;
    let cancelled = false;
    void (async () => {
      const body = await fetchAccountPreferences(getToken);
      if (!body || cancelled) return;
      const zone = typeof body.preferences?.timeZone === "string" && validZone(body.preferences.timeZone) ? body.preferences.timeZone : null;
      const format = body.preferences?.dateFormat;
      if (!cancelled) setDisplayPrefs({ timeZone: zone, dateFormat: format === "dmy" || format === "mdy" || format === "iso" ? format : null });
    })();
    return () => { cancelled = true; };
  }, [isLoaded, isSignedIn, getToken, afterFirstPaint]);
  return null;
}
