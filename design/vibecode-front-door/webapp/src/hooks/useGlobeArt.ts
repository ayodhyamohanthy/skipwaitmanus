import { useEffect, useState } from "react";
import { loadGlobeArt, type GlobeArt } from "@/lib/globeArt";

/** The globe's art once it has loaded; null until then, and if it could not be loaded. */
export function useGlobeArt(): GlobeArt | null {
  const [art, setArt] = useState<GlobeArt | null>(null);

  useEffect(() => {
    let live = true;
    void loadGlobeArt().then((loaded) => {
      if (live) setArt(loaded);
    });
    return () => {
      live = false;
    };
  }, []);

  return art;
}
