// PERF-phone-budget-2500-next: the 641px breakpoint hook lives on its own so pages that only need the
// breakpoint do not pull GoalDrawer's Radix dialog chunk into their route graph.
import { useEffect, useState } from "react";

export function useMinWidth(width: number): boolean {
  const media = `(min-width: ${width}px)`;
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" || typeof window.matchMedia !== "function" ? true : window.matchMedia(media).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(media);
    const onChange = () => setMatches(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [media]);
  return matches;
}

/** True from the goal UI's 641px breakpoint up, and wherever the width cannot be asked (prerender, no matchMedia). */
export function useIsDesktop(): boolean {
  return useMinWidth(641);
}
