// D-1245 (GROWTH-signup-attribution): after sign-in, report the closed experiment/channel labels
// the landing URL named once per account per device, so the account carries the channel that
// produced it even when analytics consent was declined. The labels come from journeyDimensions()
// (D-715) and are closed labels only — never a raw query string, referrer URL or free text. The
// server writes once inside the first 24 h and never returns the value. Fail-soft: any error
// leaves the account unchanged and the next mount tries again.
import { useEffect } from "react";
import { useAuth } from "@/_core/auth";
import { journeyDimensions } from "./journeyEvents";

const MARKER_PREFIX = "sw:signup-attribution-sent:";

export function useSignupAttributionSync() {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) return;
    let cancelled = false;
    void (async () => {
      try {
        const marker = `${MARKER_PREFIX}${userId}`;
        let alreadySent = false;
        try { alreadySent = Boolean(globalThis.localStorage?.getItem(marker)); } catch { alreadySent = true; }
        if (alreadySent) return;
        const { experiment, channel } = journeyDimensions();
        const token = await getToken();
        const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const response = await fetch("/api/account/signup-attribution", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify({ experiment, channel }),
        });
        if (cancelled) return;
        if (response.ok) {
          try { globalThis.localStorage?.setItem(marker, "1"); } catch { /* storage unavailable */ }
        }
      } catch {
        // Fail-soft: the account keeps the next mount's chance.
      }
    })();
    return () => { cancelled = true; };
  }, [isLoaded, isSignedIn, userId, getToken]);
}
