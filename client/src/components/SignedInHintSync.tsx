// BUG-1989: keeps the device's signed-in mark (lib/signedInHint) in step with the server session, on every
// page, so the prerendered landing knows before the app loads whether it may show itself early.
import { useEffect } from "react";
import { useAuth } from "@/_core/auth";
import { writeSignedInHint } from "@/lib/signedInHint";

export function SignedInHintSync() {
  const { isLoaded, isSignedIn } = useAuth();
  useEffect(() => {
    if (isLoaded) writeSignedInHint(isSignedIn);
  }, [isLoaded, isSignedIn]);
  return null;
}
