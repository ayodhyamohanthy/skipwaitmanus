// PERF-below-fold-reads (owner, 28 Dec 2026): a read that feeds content below the fold does not belong on the critical
// path. This observes one element and flips once, so a section's fetch can wait until the reader is near it.
//
// The fallback direction is the one that matters: when IntersectionObserver is unavailable - an old browser, a browser
// that has it disabled, a test environment - the hook answers `true`, never `false`. A missing observer must mean
// "load as before", because the opposite failure is a page with a permanently empty section and no error anywhere.
import { useEffect, useRef, useState } from "react";

export function useInViewOnce<T extends Element>(rootMargin = "200px") {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (inView) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") { setInView(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setInView(true); observer.disconnect(); }
    }, { rootMargin });
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, rootMargin]);
  return [ref, inView] as const;
}
