// PERF-phone-budget-2500 (issue 2239): the toaster (sonner) is split out of PwaStatus and loaded on
// demand by App.tsx, so the toast library is not part of the entry bundle.
import { Toaster } from "@/components/ui/sonner";
import { GOAL_TOASTER_PROPS } from "./goal/wrapper/goalToaster";

/**
 * The one app-wide toaster. It stays mounted for the app's whole life, so a toast fired just before a
 * navigation survives it; it always takes the goal styling (D-048-F-app-wrapper).
 */
export function AppToaster() {
  return <Toaster position="top-center" offset={{ top: "72px" }} mobileOffset={{ top: "72px" }} {...GOAL_TOASTER_PROPS} />;
}
