// PERF-phone-budget-2500-next: the hook lives apart from the telemetry core so /explore does not carry
// the reach schema and delivery code in its first-paint graph; the first selection loads it on demand.
import { useRef } from "react";
import { useAuth } from "@/_core/auth";
import type { ReachCompany } from "./reachTelemetry";

export function useReachTelemetry(): (company: ReachCompany) => void {
  const { isSignedIn, userId, getToken } = useAuth();
  const identity = `${isSignedIn}:${userId ?? ""}`;
  const current = useRef(identity);
  current.current = identity;
  return company => {
    void import("./reachTelemetry").then(({ createReachAction, recordReachAction }) => {
      const action = createReachAction(company, Boolean(isSignedIn));
      return recordReachAction(action, getToken, () => current.current === identity);
    }).catch(() => undefined);
  };
}
