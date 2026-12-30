// KEYWORD-demand (D-1700000): the "refer me here" one-tap control for a company with no verified
// referrer yet. It records the wish through POST /api/company-referral-demand (idempotent per person
// and company) and shows the server's own sentence verbatim; it never re-words the promise. It is
// rendered only when the company is known to have no verified referrer (presence === "none"), and a
// signed-out press leads to sign-in and back without posting.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useAuth } from "@/_core/auth";
import { startLogin } from "@/const";
import { readApiJson } from "@/lib/apiResponse";
import { reportFunnelStep } from "@/lib/funnelStep";
import { GoalButton } from "./GoalButton";
import { useOnlineStatus } from "./useOnlineStatus";
import {
  COMPANY_REFERRAL_DEMAND_PATH,
  companyReferralDemandResponseSchema,
  type CompanyReferralDemandInput,
  type CompanyReferralDemandResponse,
  type CompanyReferralDemandSource,
} from "@shared/companyReferralDemand";

export type CompanyReferMeHerePresence = "present" | "none" | "unknown" | undefined;

export interface CompanyReferMeHereProps {
  companySlug: string;
  companyName: string;
  source: CompanyReferralDemandSource;
  /** The company's known referrer presence; the control renders only when a verified referrer is known to be absent. */
  presence: CompanyReferMeHerePresence;
}

const SAVE_FAILED = "We could not save that right now. Please try again.";
const OFFLINE = "You’re offline. Reconnect to save this.";

/**
 * The auth state where an AuthProvider wraps the render (the whole app does). A render with no provider
 * (e.g. a static company presence unit test) reads as signed out instead of throwing, so the shareable
 * presence block keeps rendering everywhere.
 */
function useOptionalAuth(): { isSignedIn: boolean; getToken: () => Promise<string | null> } {
  try {
    const auth = useAuth();
    return { isSignedIn: Boolean(auth.isSignedIn), getToken: async () => (await auth.getToken()) ?? null };
  } catch {
    return { isSignedIn: false, getToken: async () => null };
  }
}

export function CompanyReferMeHere({ companySlug, companyName, source, presence }: CompanyReferMeHereProps) {
  const { isSignedIn, getToken } = useOptionalAuth();
  const online = useOnlineStatus();
  const [saved, setSaved] = useState<{ key: string; message: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const key = `${companySlug}:${source}`;
  const save = useMutation({
    mutationFn: async (input: CompanyReferralDemandInput): Promise<CompanyReferralDemandResponse> => {
      const token = await getToken();
      let response: Response;
      try {
        response = await fetch(COMPANY_REFERRAL_DEMAND_PATH, {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ companySlug: input.companySlug, companyName: input.companyName, source: input.source }),
        });
      } catch {
        throw new Error(SAVE_FAILED);
      }
      let payload: Record<string, unknown> | undefined;
      try { payload = await readApiJson<Record<string, unknown>>(response, SAVE_FAILED, { report: false }); } catch { payload = undefined; }
      if (!response.ok) {
        const serverError = payload && typeof payload.error === "string" ? payload.error.trim() : "";
        throw new Error(serverError || SAVE_FAILED);
      }
      const parsed = companyReferralDemandResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(SAVE_FAILED);
      return parsed.data;
    },
    onSuccess: (data, input) => {
      if (data.alreadySaved === false) reportFunnelStep("demand_saved");
      setError(null); setSaved({ key: `${input.companySlug}:${input.source}`, message: data.message });
    },
    onError: (failure, input) => { setError({ key: `${input.companySlug}:${input.source}`, message: failure instanceof Error && failure.message ? failure.message : SAVE_FAILED }); },
  });
  if (presence !== "none") return null;
  const savedMessage = saved?.key === key ? saved.message : "";
  const errorMessage = error?.key === key ? error.message : "";
  const press = () => {
    if (!isSignedIn) { startLogin(); return; }
    setError(null);
    save.mutate({ companySlug, companyName, source });
  };
  return (
    <div data-testid="company-refer-me-here" className="mt-3">
      {savedMessage ? (
        <p role="status" aria-live="polite" data-testid="company-refer-me-here-message" className="text-pretty text-g-meta text-g-ink-2">{savedMessage}</p>
      ) : (
        <>
          <GoalButton
            variant="outline"
            touch="large"
            busy={save.isPending}
            busyLabel="Saving…"
            disabledReason={online ? undefined : "Go online to save this"}
            onClick={press}
          >
            Refer me here
          </GoalButton>
          <div aria-live="polite">
            {errorMessage ? <p role="alert" data-testid="company-refer-me-here-error" className="mt-1 text-pretty text-g-meta text-g-crimson">{errorMessage}</p>
              : !online ? <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{OFFLINE}</p> : null}
          </div>
        </>
      )}
    </div>
  );
}

export default CompanyReferMeHere;
