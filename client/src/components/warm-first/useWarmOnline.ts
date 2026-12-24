// WARM-first-routing (D-553): a tiny online signal for the warm-first block, so offline states stay
// explicit without importing the goal primitive layer.
import { useEffect, useState } from "react";

export function useWarmOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online;
}
