import { useRef } from "react";
import { useAuth } from "@/_core/auth";
import { readCookieConsent } from "@/components/CookieConsent";
import { captureClientError } from "@/lib/sentry";
import {
  REACH_ACTION_MAX_AGE_MS, REACH_TELEMETRY_ENABLED,
  reachResolutionInputSchema, type ReachResolutionInput,
} from "@shared/reach";

export type ReachCompany = ReachResolutionInput["company"];
export type ReachAction = Readonly<Omit<ReachResolutionInput, "company">> & { readonly company: Readonly<ReachCompany> };
const started = new WeakSet<ReachAction>();

/** Called only by an explicit nonempty-search selection, never a read or effect. */
export function createReachAction(company: ReachCompany, signedIn: boolean): ReachAction | null {
  if (!REACH_TELEMETRY_ENABLED || readCookieConsent() === "essential") return null;
  try {
    const parsed = reachResolutionInputSchema.safeParse({
      version: 1, actionId: crypto.randomUUID(), actionAt: new Date().toISOString(), company,
      distinctAllowed: signedIn && readCookieConsent() === "all",
    });
    if (!parsed.success) return null;
    Object.freeze(parsed.data.company);
    return Object.freeze(parsed.data);
  } catch {
    captureClientError(new Error("reach_action_unavailable"));
    return null;
  }
}

/** In-memory, at most two attempts, with one immutable action across callback/retry. */
export async function recordReachAction(
  action: ReachAction | null,
  getToken: () => Promise<string | null>,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!action || started.has(action)) return;
  started.add(action);
  const admissible = () => REACH_TELEMETRY_ENABLED && isCurrent() && readCookieConsent() !== "essential" &&
    (!action.distinctAllowed || readCookieConsent() === "all") && Date.now() - Date.parse(action.actionAt) <= REACH_ACTION_MAX_AGE_MS;
  if (!admissible()) return;
  try {
    const token = await getToken();
    const body = JSON.stringify(action);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!admissible()) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2_000);
      try {
        const response = await fetch("/api/search/company-resolution", {
          method: "POST", credentials: "include", cache: "no-store", keepalive: true,
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body, signal: controller.signal,
        });
        if (response.status === 202 || response.status === 404 || response.status === 410) return;
        if (response.status < 500 || attempt === 1) break;
      } catch {
        if (attempt === 1) break;
      } finally { clearTimeout(timer); }
    }
  } catch {
    // Never reinterpret failed authentication as an anonymous action.
  }
  captureClientError(new Error("reach_delivery_failed"));
}

/** Callers never await telemetry before navigation, draft handoff or Send. */
export function useReachTelemetry(): (company: ReachCompany) => void {
  const { isSignedIn, userId, getToken } = useAuth();
  const identity = `${isSignedIn}:${userId ?? ""}`;
  const current = useRef(identity);
  current.current = identity;
  return company => {
    const action = createReachAction(company, Boolean(isSignedIn));
    void recordReachAction(action, getToken, () => current.current === identity);
  };
}
