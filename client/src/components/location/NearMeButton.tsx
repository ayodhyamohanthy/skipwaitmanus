// MOBILE-near-me (D-468, amended by D-514): "Use my location". The browser's own permission prompt
// appears only after the tap; the position is rounded on the device, sent once in a POST body and
// never stored. Only the place the seeker gets is saved, like a typed place.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LocateFixed } from "lucide-react";
import { GoalButton } from "@/components/goal/GoalButton";
import { NEAR_ME_ENABLED, nearMeResponseSchema, roundCoordinate, type NearMeRequest } from "@shared/locationDefault";

export const NEAR_ME_MESSAGES = {
  denied: "Location is off for SkipWait. Type a city instead.",
  unavailable: "We couldn't find your location. Type a city instead.",
  none: "No city we know is near you. Type a city instead.",
  network: "We couldn't reach SkipWait. Type a city instead.",
} as const;

/** Shown only where the browser can ask for a position, on a secure page, while the switch is on. */
export function nearMeAvailable(enabled: boolean = NEAR_ME_ENABLED): boolean {
  return enabled && typeof window !== "undefined" && window.isSecureContext && typeof navigator !== "undefined" && "geolocation" in navigator;
}

async function lookup(position: NearMeRequest) {
  const response = await fetch("/api/locations/near", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(position),
  });
  if (!response.ok) throw new Error(NEAR_ME_MESSAGES.network);
  return nearMeResponseSchema.parse(await response.json()).place;
}

export function NearMeButton({ onPlace, onFallback, enabled }: { onPlace(label: string): void; onFallback?(): void; enabled?: boolean }) {
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const [position, setPosition] = useState<NearMeRequest | null>(null);
  const near = useMutation({
    mutationFn: lookup,
    onSuccess: place => {
      setPosition(null);
      if (place) { setMessage(""); onPlace(place.label); }
      else { setMessage(NEAR_ME_MESSAGES.none); onFallback?.(); }
    },
    onError: () => { setMessage(NEAR_ME_MESSAGES.network); onFallback?.(); },
  });
  if (!nearMeAvailable(enabled)) return null;
  const ask = () => {
    setMessage(""); setAsking(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setAsking(false);
        const rounded = { lat: roundCoordinate(coords.latitude), lng: roundCoordinate(coords.longitude) };
        setPosition(rounded);
        near.mutate(rounded);
      },
      error => {
        setAsking(false);
        setMessage(error.code === error.PERMISSION_DENIED ? NEAR_ME_MESSAGES.denied : NEAR_ME_MESSAGES.unavailable);
        onFallback?.();
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    );
  };
  const busy = asking || near.isPending;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <GoalButton type="button" variant="ghost" touch="large" leadingIcon={LocateFixed} busy={busy} busyLabel="Finding your location…" onClick={ask}>
        Use my location
      </GoalButton>
      {message === NEAR_ME_MESSAGES.network && position ? <GoalButton type="button" variant="ghost" touch="large" onClick={() => near.mutate(position)}>Retry</GoalButton> : null}
      <p role="status" aria-live="polite" className="text-g-meta text-g-ink-2">{message}</p>
    </div>
  );
}
