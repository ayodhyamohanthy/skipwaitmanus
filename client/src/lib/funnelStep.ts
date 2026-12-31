// FUNNEL-drawer-open: the client half of the public step counter (server/funnelStepRoutes.ts).
//
// The cohort this measures is the one that signs up, opens the ask drawer and leaves, so the report carries no
// identity of any kind - only the closed-set step, the journey source and the device, all classified here from the
// document and the user agent. Counting must never be able to break the path it counts: every failure is swallowed,
// and a rejected report answers 204 on the server exactly like a counted one.
import { classifyDevice, classifySource } from "../../../shared/journeyDimensions";

export type ClientFunnelStep = "ask_drawer_opened" | "ask_drafted_from_search" | "demand_saved";

export function reportFunnelStep(step: ClientFunnelStep): void {
  if (typeof window === "undefined") return;
  try {
    const body = JSON.stringify({
      step,
      source: classifySource(document.referrer, window.location.host),
      device: classifyDevice(navigator.userAgent),
    });
    void fetch("/api/funnel/step", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // A counter that can throw is worse than a counter that misses one arrival.
  }
}
