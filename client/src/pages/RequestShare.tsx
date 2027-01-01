import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRoute } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { fetchCompanyAccess } from "@/components/referrer-home/referrerData";
import { RequestShareApiError, fetchRequestShareLanding, resolveRequestShare } from "@/components/requests/requestSharingApi";
import { referrerAccessKey } from "@/hooks/useReferrerAccess";
import { usePersistFn } from "@/hooks/usePersistFn";
import { BRAND_LOCKUP_SRC } from "@/lib/brandAssets";
import { referDoorHref, referrerSignInHref } from "@/lib/referrerSignIn";
import { requestShareTokenSchema } from "@shared/requestSharing";
import { useState } from "react";

/**
 * SHARE-ui (packet §4): the public /request-share/:token landing. It shows only the server's safe
 * company/role facts, never puts the token in the title or a cache, sends signed-out employees
 * through the work-email sign-in, and hands a permitted same-company viewer to the real queue decision.
 */

const FAILURE_COPY = "We couldn’t check this share link right now. Nothing was changed.";

function useGenericTitle(): void {
  useEffect(() => {
    const previous = document.title;
    document.title = "Referral request · SkipWait";
    return () => { document.title = previous; };
  }, []);
}

function PageFrame({ children }: { children: React.ReactNode }) {
  return (
    <main data-skipwait-screen="request-share" className="min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <header className="border-b border-g-hairline bg-g-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center px-5">
          <a href="/" aria-label="skipwait.me home" className="g-hit inline-flex items-center"><img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="h-[26px] w-auto" /></a>
        </div>
      </header>
      <div className="mx-auto max-w-3xl px-5 py-8">{children}</div>
    </main>
  );
}

/** D-057 (§0b.8b): a personal-login session confirms its work email in place and retries resolve for the same account. */
function ShareStepUp({ token, onVerified }: { token: string; onVerified: () => void }) {
  const { userId, getToken } = useAuth();
  const accessQuery = useQuery({
    queryKey: referrerAccessKey(userId ?? null),
    queryFn: () => fetchCompanyAccess(getToken),
    retry: 1,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const access = accessQuery.data;
  useEffect(() => {
    if (access?.verified && !access.codeRequired) onVerified();
  }, [access?.verified, access?.codeRequired, onVerified]);
  // D-057-stepup-access-error: a failed access read is retryable here, never an endless "Checking…".
  if (accessQuery.isError && !accessQuery.isFetching) {
    return (
      <div role="alert" className="grid gap-3">
        <p className="text-g-meta text-g-ink-2">We couldn’t check your work email. Nothing was changed, and this share link still works.</p>
        <GoalButton variant="ghost" size="sm" onClick={() => { void accessQuery.refetch(); }}>Try again</GoalButton>
      </div>
    );
  }
  if (!access || accessQuery.isFetching) return <p className="text-g-meta text-g-ink-2">Checking your work email…</p>;
  if (!access.verified) {
    return (
      <div role="alert" className="grid gap-3">
        <p className="text-g-meta text-g-ink-2">This share link needs a verified work email at the company that requested it.</p>
        <GoalButton asChild variant="outline" size="sm"><a href={referrerSignInHref(`/request-share/${token}`)}>Verify your work email</a></GoalButton>
      </div>
    );
  }
  return <GoalWorkEmailStepUp access={access} />;
}

type Outcome = "waiting" | "awaiting_reconfirm" | "held" | "not_available";

function outcomeCopy(outcome: Outcome): string {
  if (outcome === "waiting") return "This referral request is still waiting. Normal company delivery decides what becomes available to you; your company inbox shows what you can review.";
  if (outcome === "not_available") return "This referral request isn’t available for your account. If you work at this company, verify your work email to see requests from your company.";
  return "The seeker has a next step before this referral request can reach anyone. You don’t need to do anything else right now; your company inbox shows requests available to you.";
}

export default function RequestShare() {
  const [, params] = useRoute("/request-share/:token");
  const [, navigate] = useLocation();
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const token = params?.token ?? "";
  const tokenValid = requestShareTokenSchema.safeParse(token).success;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [codeRequired, setCodeRequired] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<"" | "retry">("");
  useGenericTitle();

  const queryClient = useQueryClient();
  useEffect(() => () => {
    queryClient.removeQueries({ queryKey: ["request-share-landing"] });
  }, [queryClient, token, userId]);

  const landing = useQuery({
    queryKey: ["request-share-landing", tokenValid ? token : "invalid", userId ?? "anon"],
    enabled: isLoaded && tokenValid,
    queryFn: () => fetchRequestShareLanding(token, getToken),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const unavailable = !tokenValid || (landing.error instanceof RequestShareApiError && (landing.error.status === 404 || landing.error.code === "not_available"));
  const loadFailed = landing.isError && !unavailable;

  const resolve = async () => {
    if (resolving || !tokenValid) return;
    setResolving(true); setResolveError("");
    try {
      const result = await resolveRequestShare(token, getToken);
      if (result.state === "review") navigate(result.nextHref, { replace: true });
      else { setOutcome(result.state); setCodeRequired(false); }
    } catch (reason) {
      if (reason instanceof RequestShareApiError) {
        if (reason.status === 403 && reason.code === "work_email_code_required") { setCodeRequired(true); return; }
        if (reason.status === 401) { setOutcome("not_available"); return; }
        if (reason.status === 404 || reason.code === "not_available") { setOutcome("not_available"); return; }
      }
      setResolveError("retry");
    } finally { setResolving(false); }
  };
  const retryResolve = usePersistFn(() => { void resolve(); });

  if (unavailable) {
    return (
      <PageFrame>
        <section className="mx-auto max-w-xl rounded-g-tile border border-g-hairline bg-g-surface p-5 gdesk:p-7">
          <h1 className="text-g-heading text-g-ink">This share link isn’t available.</h1>
          <p role="status" className="mt-2 text-g-body text-g-ink-2">It may have expired or been revoked. Ask the person who shared it for a new link.</p>
          <GoalButton asChild variant="primary" className="mt-4"><a href="/">Go to SkipWait</a></GoalButton>
        </section>
      </PageFrame>
    );
  }
  if (!isLoaded || landing.isPending) {
    return (
      <PageFrame>
        <section role="status" aria-busy="true" className="mx-auto max-w-xl rounded-g-tile border border-g-hairline bg-g-surface p-5 gdesk:p-7">
          <h1 className="text-g-heading text-g-ink">Checking this share link…</h1>
        </section>
      </PageFrame>
    );
  }
  if (loadFailed || !landing.data) {
    return (
      <PageFrame>
        <section className="mx-auto max-w-xl rounded-g-tile border border-g-hairline bg-g-surface p-5 gdesk:p-7">
          <h1 className="text-g-heading text-g-ink">We couldn’t open this share link.</h1>
          <p role="alert" className="mt-2 text-g-body text-g-ink-2">{FAILURE_COPY}</p>
          <GoalButton variant="ghost" className="mt-3" onClick={() => { void landing.refetch(); }}>Try again</GoalButton>
        </section>
      </PageFrame>
    );
  }

  const { companyName, roleTitle } = landing.data;
  const signInHref = referDoorHref(`/request-share/${token}`);

  return (
    <PageFrame>
      <section className="mx-auto max-w-xl rounded-g-tile border border-g-hairline bg-g-surface p-5 gdesk:p-7">
        <p className="text-g-meta text-g-ink-3">A private referral request shared with you</p>
        <p className="mt-2 text-g-body text-g-ink-2">{companyName}</p>
        <h1 className="mt-1 text-g-display text-g-ink">{roleTitle}</h1>
        <p className="mt-4 text-g-body text-g-ink-2">Only verified {companyName} employees can see and decide on this request. Your name and files stay private until you accept. Nothing is promised until a verified employee decides.</p>
        {outcome ? (
          <div className="mt-6 grid gap-3">
            <p role="status" className="text-g-body text-g-ink-2">{outcomeCopy(outcome)}</p>
            <GoalButton asChild variant="primary">
              <a href={outcome === "not_available" ? "/referrer" : "/inbox"}>{outcome === "not_available" ? "Verify your work email" : "Open your inbox"}</a>
            </GoalButton>
          </div>
        ) : codeRequired ? (
          <div className="mt-6 grid gap-3">
            <ShareStepUp token={token} onVerified={retryResolve} />
          </div>
        ) : (
          <div className="mt-6 grid gap-3">
            {isSignedIn ? (
              <>
                <GoalButton variant="primary" busy={resolving} busyLabel="Checking…" onClick={() => { void resolve(); }}>Continue to review</GoalButton>
                {resolveError === "retry" ? <p role="alert" className="text-g-meta text-g-ink-2">We couldn’t check whether this request is available to you. Nothing was changed; try again.</p> : null}
                {resolveError === "retry" ? <GoalButton variant="ghost" size="sm" onClick={() => { void resolve(); }}>Try again</GoalButton> : null}
              </>
            ) : (
              <>
                <p className="text-g-meta text-g-ink-2">Use your work email at {companyName} to continue.</p>
                <GoalButton asChild variant="primary"><a href={signInHref}>Continue with work email</a></GoalButton>
              </>
            )}
          </div>
        )}
      </section>
    </PageFrame>
  );
}
