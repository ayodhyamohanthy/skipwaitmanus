import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/** A new page starts at its top; moving within a page (a section, a new search) does not jump. */
export function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}
