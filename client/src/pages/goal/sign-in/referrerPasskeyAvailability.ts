// PERF-phone-budget-2500-next: the passkey availability/lead hooks live apart from the passkey sign-in
// UI so a signed-in referrer route does not pull the sign-in component and its browser ceremony into its
// first-paint graph just to decide the work-email button's emphasis.
import { QueryClient, useQuery } from "@tanstack/react-query";
import { browserSupportsWebAuthn } from "@/components/goal/usePlatformPasskeySupport";
import { REFERRER_PASSKEY_SIGNIN_ENABLED } from "@shared/referrerPasskeys";
import { shouldLeadWithPasskey } from "./passkeyOfferPolicy";

let sharedClient: QueryClient | undefined;
function availabilityClient(): QueryClient { return (sharedClient ??= new QueryClient()); }

export function useReferrerPasskeyAvailability(active = true) {
  const query = useQuery({
    queryKey: ["referrer-passkey-availability"],
    enabled: active,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/auth/passkey/referrer/availability", { credentials: "same-origin", cache: "no-store", signal });
      if (!response.ok) throw new Error("Referrer passkey availability could not be checked");
      const payload = await response.json() as { enabled?: unknown };
      if (typeof payload?.enabled !== "boolean") throw new Error("Referrer passkey availability could not be checked");
      return { enabled: payload.enabled };
    },
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  }, availabilityClient());
  return { enabled: query.isFetchedAfterMount && !query.isFetching && query.data?.enabled === true && !query.isError, pending: query.isPending || query.isFetching };
}

/**
 * D-817: whether the referrer passkey leads on this device: the device's last confirmed sign-in was a
 * referrer passkey, the switch is on, the server enables passkeys and the browser supports WebAuthn.
 * Gates use it to make the work-email link outline only when the passkey button is shown primary.
 */
export function useReferrerPasskeyLead(active = true): boolean {
  const { enabled } = useReferrerPasskeyAvailability(REFERRER_PASSKEY_SIGNIN_ENABLED && active);
  return REFERRER_PASSKEY_SIGNIN_ENABLED && active && enabled && browserSupportsWebAuthn() && shouldLeadWithPasskey("referrer");
}

/** One-shot lead check for pages that only need it on the signed-out branch (no React Query cache). */
export async function fetchReferrerPasskeyLead(): Promise<boolean> {
  if (!REFERRER_PASSKEY_SIGNIN_ENABLED) return false;
  try {
    const response = await fetch("/api/auth/passkey/referrer/availability", { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return false;
    const payload = await response.json() as { enabled?: unknown };
    return payload?.enabled === true && browserSupportsWebAuthn() && shouldLeadWithPasskey("referrer");
  } catch {
    return false;
  }
}
