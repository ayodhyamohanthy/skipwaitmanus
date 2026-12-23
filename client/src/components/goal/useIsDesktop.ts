// PERF-phone-budget-2500-next: the 641px breakpoint hook lives on its own so pages that only need the
// breakpoint do not pull GoalDrawer's Radix dialog chunk into their route graph.
import { useEffect, useState } from "react";

/** True from the goal UI's 641px breakpoint up, and wherever the width cannot be asked (prerender, no matchMedia). */
export function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? true : window.matchMedia("(min-width: 641px)").matches));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(min-width: 641px)");
    const onChange = () => setDesktop(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return desktop;
}
