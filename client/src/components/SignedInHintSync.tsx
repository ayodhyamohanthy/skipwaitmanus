// BUG-1989: keeps the device's signed-in mark (lib/signedInHint) in step with the server session, on every
// page, so the prerendered landing knows before the app loads whether it may show itself early.
import { useEffect } from "react";
import { useAuth } from "@/_core/auth";
import { writeSignedInHint } from "@/lib/signedInHint";
import { resetSignedInWelcome } from "@/lib/signedInWelcome";

export function SignedInHintSync() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (!isLoaded) return;
    writeSignedInHint(isSignedIn);
    // D-493: a loaded signed-out state covers sign-out paths that do not go through auth.tsx.
    if (!isSignedIn) resetSignedInWelcome();
  }, [isLoaded, isSignedIn]);
  return null;
}
