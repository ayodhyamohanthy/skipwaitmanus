// Goal /email-review/:linkToken (D-048-p3-email-review; packet
// docs/plans/D-048-referrer.md). Goal-first rebuild of the kit review-action
// card: one decision, recorded only on an explicit press. Standalone frame
// (the route is not wrapped in AppShell), ink-on-canvas, one primary commit.
// Fetch/decision flow is the kit's, runtime-validated and fail-closed.
import { useEffect, useRef, useState, useCallback, useContext } from "react";
import { useAuth } from "@/_core/auth";
import { Check, Lock, X } from "lucide-react";
import { useLocation, useRoute } from "wouter";
import { z } from "zod";
import { QueryClient, QueryClientProvider, QueryClientContext, useQuery } from "@tanstack/react-query";
import { GoalButton } from "@/components/goal";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { fetchCompanyAccess } from "@/components/referrer-home/referrerData";
import { referrerAccessKey } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { notifyInstallSuccess } from "@/lib/appBadge";
import { referDoorHref, referrerSignInHref } from "@/lib/referrerSignIn";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { captureClientError, scrubSentryUrl } from "@/lib/sentry";
import { hapticTick } from "@/lib/deviceNative";
import { VOUCH_CHOICE_REQUIRED, VouchChoice } from "@/components/referrer/VouchChoice";
import { countConfirmedVouch, readConfirmedAcceptance } from "@/lib/vouchAcceptance";
import { VOUCH_QUESTION, vouchBasisSchema, vouchLabel, type VouchBasis } from "@shared/referralVouch";
import { referrerReviewAskSummarySchema, referrerReviewRulesSchema, type ReferrerReviewAskSummary, type ReferrerReviewRules } from "@shared/referrerAskView";
import { PostRulesDeclineChoices, PostRulesReview } from "@/components/opportunities/PostRulesReview";
import { VouchEvidence } from "@/components/referrer-review/VouchEvidence";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { ReferrerPasskeySignInLink, useReferrerPasskeyLead } from "../sign-in/ReferrerPasskeySignIn";

export const GOAL_PAGE = { goalLine: "Decide on this referral." };

const ReviewReadySchema = z.object({
  review: z.object({
    ready: z.literal(true),
    // REFER-email-review-evidence (D-908, D-572): the numeric request id for the shared evidence section;
    // optional so an older API during a deploy still renders the review page without it.
    requestId: z.number().int().positive().optional(),
    decisions: z.array(z.string()).optional(),
    ask: referrerReviewAskSummarySchema.optional(),
    // REFER-email-review-rules (D-893, D-517 (4)): the poster's rules and the seeker's answers.
    rules: referrerReviewRulesSchema.optional(),
    // REFER-email-review-decision-deadline (D-2100000000): the holder's own 48-hour deadline, when there is one.
    decisionDueAt: z.string().nullish(),
  }),
});

const ReviewDecisionSchema = z.object({
  // REFER-email-review-rules-decline-status (D-9980, D-517 (4)): a rules request's decline is closed by the server
  // and answered with status "declined"; a plain request's decline reopens it and is answered "passed".
  status: z.enum(["approved", "passed", "declined"]),
  declineReason: z.string().optional().nullable(),
  // REFER-honest-vouch: an acceptance answers with the answer actually stored (a replay keeps the first one).
  vouchBasis: vouchBasisSchema.nullish(),
  replayed: z.boolean().optional(),
});

type Decision = "approved" | "declined";
type DeclineReason = "role_not_a_fit" | "cannot_support" | "timing";
// D-057 (§0b.8b): `code_required` — the review link answered 403 work_email_code_required,
// so a signed-in person confirms their work email in place (the ordinary access verdict's
// step-up), never the standalone code sign-in, and the same link is retried afterwards.
type State = "loading" | "deciding" | "review" | "approved" | "passed" | "declined" | "error" | "code_required";

/** REFER-email-review-decision-deadline (D-2100000000): the queue's own 48-hour deadline wording and hour rounding. */
function decisionDueLine(decisionDueAt: string | null, nowMs: number): string | null {
  if (!decisionDueAt) return null;
  const ms = Date.parse(decisionDueAt);
  if (Number.isNaN(ms)) return null;
  const hours = Math.ceil((ms - nowMs) / 3_600_000);
  return hours <= 0 ? "Decision due now" : `Decide within ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** REFER-email-review-job-link (D-5700): only a safe http(s) job posting URL becomes a link; anything else renders nothing. */
function safeJobPostingUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

function getErrorMessageAndReport(reason: unknown, source: string, path: string): string {
  const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
  if (isOffline) return "You are currently offline. Check your connection and try again.";
  const isNetworkFailure = reason instanceof Error && (reason.name === "TypeError" || /failed to fetch|networkerror/i.test(reason.message));
  if (isNetworkFailure) {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    captureClientError(reason, {
      source,
      url: scrubSentryUrl(path, origin),
    });
    return "Unable to reach the server. Please check your connection and try again.";
  }
  return reason instanceof Error ? reason.message : "This private review link is unavailable";
}

function GoalFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-g-canvas p-5 font-g-sans text-g-ink">
      <section className="w-full max-w-[560px] rounded-g-tile border border-g-hairline bg-g-surface p-6 gdesk:p-8">
        <GoalBrandMark />
        <div className="mt-6">{children}</div>
      </section>
    </main>
  );
}

// The in-place step-up panel (D-057 §0b.8b): it reads the ordinary access verdict
// lazily (only once the link answered work_email_code_required) on its own query
// client, so the page adds no request on the happy path and needs no provider above
// it. When the verdict comes back verified without a step-up requirement (the step-up
// confirmed, or the session already had a proof), the caller retries the same review
// link for the same account.
function StepUpPanel({ onVerified, returnTo }: { onVerified: () => void; returnTo: string }) {
  const { userId, getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  useEffect(() => { getTokenRef.current = getToken; }, [getToken]);
  const accessQuery = useQuery({
    queryKey: referrerAccessKey(userId ?? null),
    queryFn: () => fetchCompanyAccess(getTokenRef.current),
    retry: 1,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const access = accessQuery.data;
  useEffect(() => {
    if (access?.verified && !access.codeRequired) onVerified();
  }, [access?.verified, access?.codeRequired, onVerified]);
  // D-057-stepup-access-error: a failed or unreadable access read is a retryable error, never an
  // endless "Checking…" (a failed verdict check is never the gate; silent failure is a defect).
  useEffect(() => {
    if (accessQuery.error) captureClientError(accessQuery.error, { source: "email-review-step-up-access" });
  }, [accessQuery.error]);
  if (accessQuery.isError && !accessQuery.isFetching) {
    return (
      <div role="alert" className="mt-4">
        <p className="text-g-small text-g-ink-2">We couldn’t check your work email. Nothing was recorded, and your review link still works.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <GoalButton variant="primary" size="sm" onClick={() => { void accessQuery.refetch(); }}>Try again</GoalButton>
          <GoalButton variant="ghost" size="sm" asChild><a href="/inbox">Open My Company Inbox</a></GoalButton>
        </div>
      </div>
    );
  }
  if (!access || accessQuery.isFetching) return <p className="mt-4 text-g-small text-g-ink-2">Checking your work email…</p>;
  if (!access.verified) {
    return (
      <div role="alert" className="mt-4">
        <p className="text-g-small text-g-ink-2">This review link needs a verified work email. Use the link from the notification sent to your work address.</p>
        <GoalButton variant="outline" size="sm" className="mt-3" asChild><a href={referrerSignInHref(returnTo)}>Verify your work email</a></GoalButton>
      </div>
    );
  }
  return <GoalWorkEmailStepUp access={access} />;
}

/** The step-up island the kit and goal /email-review pages both render in the code_required state. */
export function GoalEmailReviewStepUpIsland({ onVerified, returnTo = "/referrer-setup" }: { onVerified: () => void; returnTo?: string }) {
  // Standalone review routes can lack a provider. When a shell provider exists,
  // refresh its same-account access verdict too, not only this island's client.
  const outerClient = useContext(QueryClientContext);
  const { userId } = useAuth();
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const resume = useCallback(() => {
    if (outerClient) void outerClient.invalidateQueries({ queryKey: referrerAccessKey(userId ?? null) });
    onVerified();
  }, [outerClient, userId, onVerified]);
  return <QueryClientProvider client={client}><StepUpPanel onVerified={resume} returnTo={returnTo} /></QueryClientProvider>;
}

export default function GoalEmailReviewAction() {
  useGoalPageTitle("emailReview");
  const [, params] = useRoute("/email-review/:linkToken");
  const [, go] = useLocation();
  const { isSignedIn, isLoaded, getToken } = useAuth();
  // D-817/D-838: on a device whose last confirmed sign-in was a referrer passkey, the passkey leads and
  // the work-email link stays as the outline fallback.
  const passkeyLeads = useReferrerPasskeyLead(isLoaded === true && !isSignedIn);
  const getTokenRef = useRef(getToken);
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState("");
  const [ethicsConfirmed, setEthicsConfirmed] = useState(false);
  // REFER-honest-vouch (D-511): unanswered until the referrer picks; a retry or a step-up resume keeps the choice.
  const [vouch, setVouch] = useState<VouchBasis | null>(null);
  const [savedVouch, setSavedVouch] = useState<VouchBasis | null>(null);
  const [ask, setAsk] = useState<ReferrerReviewAskSummary | null>(null);
  // REFER-email-review-rules (D-893, D-517 (4)): the poster's rules and the seeker's answers, when the request has rules.
  const [rules, setRules] = useState<ReferrerReviewRules | null>(null);
  // REFER-email-review-evidence (D-908, D-572): the request id the shared evidence section reads; null on an older API.
  const [requestId, setRequestId] = useState<number | null>(null);
  // REFER-email-review-decision-deadline (D-2100000000): the holder's own deadline; null when unclaimed/unallocated.
  const [decisionDueAt, setDecisionDueAt] = useState<string | null>(null);
  const [decisionFailed, setDecisionFailed] = useState(false);
  const pendingDecision = useRef<{ decision: Decision; declineReason?: DeclineReason; vouchBasis?: VouchBasis; declineRuleIndex?: number | null } | null>(null);

  useEffect(() => { getTokenRef.current = getToken; }, [getToken]);

  const reviewPath = `/email-review/${encodeURIComponent(params?.linkToken ?? "")}`;

  const loadReview = async () => {
    if (!isSignedIn || !params?.linkToken) return;
    setState("loading");
    setError("");
    try {
      const token = await getTokenRef.current();
      const response = await fetch(`/api/referrer-review-links/${encodeURIComponent(params.linkToken)}`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, "This private review link is unavailable");
      if (isWorkEmailCodeRequired(response.status, payload)) {
        notifyWorkEmailCodeRequired();
        setState("code_required");
        return;
      }
      const parsed = ReviewReadySchema.safeParse(payload);
      if (!response.ok || !parsed.success) {
        const message = typeof payload.error === "string" ? payload.error : "This private review link is unavailable";
        throw new Error(message);
      }
      setAsk(parsed.data.review.ask ?? null);
      setRules(parsed.data.review.rules ?? null);
      setRequestId(parsed.data.review.requestId ?? null);
      setDecisionDueAt(parsed.data.review.decisionDueAt ?? null);
      setState("review");
    } catch (reason) {
      setError(getErrorMessageAndReport(reason, "email-review", reviewPath));
      setState("error");
    }
  };

  useEffect(() => {
    if (!isSignedIn || !params?.linkToken) return;
    let active = true;
    void (async () => {
      try {
        const token = await getTokenRef.current();
        const response = await fetch(`/api/referrer-review-links/${encodeURIComponent(params.linkToken)}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const payload = await readApiJson<Record<string, unknown>>(response, "This private review link is unavailable");
        if (isWorkEmailCodeRequired(response.status, payload)) {
          notifyWorkEmailCodeRequired();
          setState("code_required");
          return;
        }
        const parsed = ReviewReadySchema.safeParse(payload);
        if (!response.ok || !parsed.success) {
          const message = typeof payload.error === "string" ? payload.error : "This private review link is unavailable";
          throw new Error(message);
        }
        if (active) { setAsk(parsed.data.review.ask ?? null); setRules(parsed.data.review.rules ?? null); setRequestId(parsed.data.review.requestId ?? null); setDecisionDueAt(parsed.data.review.decisionDueAt ?? null); setState("review"); }
      } catch (reason) {
        if (!active) return;
        setError(getErrorMessageAndReport(reason, "email-review", reviewPath));
        setState("error");
      }
    })();
    return () => { active = false; };
  }, [isSignedIn, params?.linkToken, reviewPath]);

  // D-057: after the in-session step-up confirms, the same review link (or the decision
  // the person explicitly pressed) is retried in place, for the same account.
  const resumeAfterStepUp = useCallback(() => {
    const pending = pendingDecision.current;
    pendingDecision.current = null;
    if (pending) void decide(pending.decision, pending.declineReason, pending.vouchBasis, pending.declineRuleIndex);
    else void loadReview();
  }, [isSignedIn, params?.linkToken]);

  const decide = async (decision: Decision, declineReason?: DeclineReason, vouchBasis?: VouchBasis, declineRuleIndex?: number | null) => {
    if (!params?.linkToken) return;
    if (decision === "approved" && !vouchBasis) return;
    // REFER-email-review-deciding-state (D-5600): the choice was pressed, so the page says it is being recorded.
    setState("deciding");
    setDecisionFailed(false);
    try {
      const token = await getTokenRef.current();
      const response = await fetch(`/api/referrer-review-links/${encodeURIComponent(params.linkToken)}/decision`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          decision,
          ...(decision === "approved" ? { ethicsConfirmed: true, vouchBasis } : {}),
          ...(declineReason ? { declineReason } : {}),
          // REFER-email-review-rules (D-893, D-517 (4)): the rule the seeker did not follow, or null for "Not a fit".
          ...(declineRuleIndex !== undefined ? { declineRuleIndex } : {}),
        }),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, "This private review link is unavailable");
      if (isWorkEmailCodeRequired(response.status, payload)) {
        notifyWorkEmailCodeRequired();
        pendingDecision.current = { decision, declineReason, vouchBasis, declineRuleIndex };
        setState("code_required");
        return;
      }
      const parsed = ReviewDecisionSchema.safeParse(payload);
      if (!response.ok || !parsed.success) {
        const message = typeof payload.error === "string" ? payload.error : "This private review action could not be completed";
        throw new Error(message);
      }
      if (parsed.data.status === "approved") {
        // Counted once, only for a confirmed new acceptance; the page states the answer the server stored.
        countConfirmedVouch(readConfirmedAcceptance(payload));
        setSavedVouch(parsed.data.vouchBasis ?? null);
      }
      setState(parsed.data.status === "approved" ? "approved" : parsed.data.status === "declined" ? "declined" : "passed");
      if (parsed.data.status === "approved") notifyInstallSuccess();
    } catch (reason) {
      setDecisionFailed(true);
      setError(getErrorMessageAndReport(reason, "email-review-decision", reviewPath));
      setState("error");
    }
  };

  if (!params?.linkToken) {
    return (
      <GoalFrame>
        <h1 className="text-g-display">Review link unavailable</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">This link is missing its review token. Open My Company Inbox to see your requests.</p>
        <div className="mt-6">
          <GoalButton variant="primary" className="w-full" asChild><a href="/inbox">Open My Company Inbox</a></GoalButton>
        </div>
      </GoalFrame>
    );
  }

  if (isLoaded === false) {
    return (
      <GoalFrame>
        <h1 className="text-g-display">Opening private review…</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">No decision is recorded until you press a confirmation button.</p>
      </GoalFrame>
    );
  }

  if (!isSignedIn) {
    const returnTo = `/email-review/${encodeURIComponent(params.linkToken)}`;
    return (
      <GoalFrame>
        <span className="grid h-11 w-11 place-items-center rounded-g-control border border-g-hairline">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="mt-5 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">PRIVATE REVIEW</p>
        <h1 className="mt-3 text-g-display">Use your company email.</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Sign in with the verified work email that received this notification.</p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <GoalButton variant={passkeyLeads ? "outline" : "primary"} asChild>
            <a href={referDoorHref(returnTo)}>Sign in with work email</a>
          </GoalButton>
          <ReferrerPasskeySignInLink returnTo={returnTo} />
        </div>
      </GoalFrame>
    );
  }

  if (state === "code_required") {
    return (
      <GoalFrame>
        <h1 className="text-g-display">Confirm your work email.</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">One code keeps this review link on your account. No decision is recorded until you press a confirmation button.</p>
        <div className="mt-4">
          <GoalEmailReviewStepUpIsland onVerified={resumeAfterStepUp} returnTo={reviewPath} />
        </div>
      </GoalFrame>
    );
  }

  if (state === "deciding") {
    return (
      <GoalFrame>
        {/* REFER-email-review-deciding-state (D-5600): a press was recorded as sent; never the initial-load copy. */}
        <div role="status">
          <h1 className="text-g-display">Recording your decision…</h1>
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Your choice has been sent. No second press is needed.</p>
        </div>
      </GoalFrame>
    );
  }

  if (state === "loading") {
    return (
      <GoalFrame>
        <h1 className="text-g-display">Opening private review…</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">No decision is recorded until you press a confirmation button.</p>
      </GoalFrame>
    );
  }

  if (state === "error") {
    return (
      <GoalFrame>
        {/* REFER-email-review-decision-error-title (D-3101): a failed decision names itself; the link itself loaded. */}
        <h1 className="text-g-display">{decisionFailed ? "We could not record your decision" : "Review link unavailable"}</h1>
        <p role="alert" className="mt-2 flex items-center gap-2 text-g-small text-g-ink">
          <X className="h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
        {decisionFailed ? (
          // A lost response may still have committed, and this link cannot show that: the inbox reads what was saved.
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">If your decision went through, it’s in My Company Inbox.</p>
        ) : null}
        <div className="mt-6 grid gap-2">
          <GoalButton variant="outline" className="w-full" onClick={() => void loadReview()}>
            Try again
          </GoalButton>
          <GoalButton variant="ghost" className="w-full" asChild>
            <a href="/inbox">Open My Company Inbox</a>
          </GoalButton>
        </div>
      </GoalFrame>
    );
  }

  if (state === "review") {
    const jobPostingUrl = safeJobPostingUrl(ask?.targetRoleUrl);
    const decisionDue = decisionDueLine(decisionDueAt, Date.now());
    return (
      <GoalFrame>
        <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">PRIVATE REVIEW</p>
        <h1 className="mt-3 text-g-display">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Each button records the named action immediately.</p>
        {decisionDue ? <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">{decisionDue}</p> : null}
        {/* REFER-email-review-phone-decision (D-700000000000, D-585, D-1027): the unchanged decision
            block sits directly under the goal heading and deadline, before the request summary,
            rules and evidence, so a phone shows Accept & connect in the first screen. */}
        {/* REFER-email-review-consent-band (D-100000000000000000000000000000000000000000, D-1331, D-1304): the
            decision block pays the consent band — the block holds the bottom band and every control carries the
            band's scroll margin, so a first-visit phone's pinned CookieConsent card never covers the vouch
            choice, the ethics tick, Accept & connect or a decline. */}
        <div data-testid="email-review-decision" className="pb-[var(--sw-consent-height,0px)]">
        <VouchChoice name="email-review-vouch" value={vouch} onChange={setVouch} className="mt-4 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] [&_input]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" />
        <label className="mt-4 flex max-gdesk:min-h-11 items-start gap-3 scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] text-g-small text-g-ink">
          <input
            type="checkbox"
            checked={ethicsConfirmed}
            onChange={event => setEthicsConfirmed(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-g-ink scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
          />
          I’ll refer only through my company’s official process and won’t accept anything in return.
        </label>
        {/* REFER-email-review-no-show (D-1344, D-1141 (5)): the same consequence a seeker reads, said before a referrer accepts from the private review link. */}
        <NoShowConsequence role="referrer" className="mt-4 text-g-meta text-g-ink-2" />
        <div className="mt-5">
          <GoalNextStep reason="Answer how you know this person and confirm the official process line before accepting.">
            <div className="mt-3">
              <GoalButton
                variant="primary"
                className="w-full scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
                disabledReason={!vouch ? VOUCH_CHOICE_REQUIRED : ethicsConfirmed ? undefined : "Confirm the referral ethics line first"}
                onClick={() => { if (!vouch) return; hapticTick(); void decide("approved", undefined, vouch); }}
              >
                Accept &amp; connect
              </GoalButton>
            </div>
          </GoalNextStep>
        </div>
        {/* REFER-email-review-rules (D-893, D-517 (4)): decline naming the rule the seeker did not follow. */}
        <div className="[&_button]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">
          <PostRulesDeclineChoices rules={rules?.rules ?? null} working={false} onDecline={index => { void decide("declined", "role_not_a_fit", undefined, index); }} />
        </div>
        <div className="mt-3 grid gap-2">
          <GoalButton variant="outline" className="scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" onClick={() => void decide("declined", "role_not_a_fit")}>
            Decline - role not a fit
          </GoalButton>
          <GoalButton variant="outline" className="scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" onClick={() => void decide("declined", "cannot_support")}>
            Decline - can’t support
          </GoalButton>
          <GoalButton variant="outline" className="scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" onClick={() => void decide("declined", "timing")}>
            Decline - not now
          </GoalButton>
        </div>
        </div>
        {/* D-700000000000: the acceptance sentence stays unchanged at the end of the decision block,
            so the decision controls and the first decline stay in the first screen. */}
        <p className="mt-4 rounded-g-tile border border-g-hairline p-4 text-g-small leading-[1.6] text-g-ink-2">
          Accepting shares names both ways and the job seeker’s resume. Referring comes later, through your company’s own process.
        </p>
        {ask ? (
          <section aria-label="Referral request summary" className="mt-4 rounded-g-tile border border-g-hairline p-4 text-g-small leading-[1.6]">
            <dl className="grid gap-2">
              <div>
                <dt className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Role</dt>
                <dd className="text-g-ink">
                  {ask.roleTitle ?? "Role not stated"}
                  {jobPostingUrl ? (
                    <>
                      {" · "}
                      <a href={jobPostingUrl} target="_blank" rel="noreferrer" className="g-hit font-medium underline underline-offset-[3px]">View job posting</a>
                    </>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Company</dt>
                <dd className="text-g-ink">{ask.companyDomain ?? "Company not stated"}</dd>
              </div>
              <div>
                <dt className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Note</dt>
                <dd className="whitespace-pre-wrap text-g-ink-2">{ask.note ?? "No note shared."}</dd>
              </div>
              <div>
                <dt className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Files</dt>
                <dd className="text-g-ink-2">{ask.lockedFileCount === 0 ? "No files attached" : `${ask.lockedFileCount} ${ask.lockedFileCount === 1 ? "file stays" : "files stay"} locked until you accept`}</dd>
              </div>
            </dl>
          </section>
        ) : null}
        {/* REFER-email-review-rules (D-893, D-517 (4)): the poster's rules beside the seeker's answers. */}
        <PostRulesReview rules={rules?.rules ?? null} answers={rules?.ruleAnswers ?? null} rulesStillMatch={rules?.rulesStillMatch !== false} />
        {/* REFER-email-review-evidence (D-908, D-572): the same shared evidence section as the queue detail. */}
        {requestId ? <VouchEvidence requestId={requestId} /> : null}
      </GoalFrame>
    );
  }

  const accepted = state === "approved";
  // REFER-email-review-rules-decline-status (D-9980): a rules decline (status "declined") closed the request and the
  // job seeker was told the rule the referrer named or "Not a fit for this role"; a plain pass (status "passed") reopens it.
  const closedByDecline = state === "declined";
  return (
    <GoalFrame>
      <div role="status">
        <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink">
          {accepted ? <Check className="h-4 w-4" aria-hidden="true" /> : <X className="h-4 w-4" aria-hidden="true" />}
          {accepted ? "Recorded" : "Passed"}
        </p>
        <h1 className="mt-3 text-g-display">{accepted ? "Request accepted." : "Passed privately."}</h1>
        {accepted && savedVouch ? (
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">{VOUCH_QUESTION} <span className="text-g-ink">{vouchLabel(savedVouch)}</span> · only you see this answer.</p>
        ) : null}
        {accepted ? (
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">You can now continue privately with this Job Seeker.</p>
        ) : closedByDecline ? (
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">
            This referral request is closed. The job seeker was told the rule you named (or “Not a fit for this role”).
          </p>
        ) : (
          <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">
            This referral request remains open to other verified colleagues.
          </p>
        )}
        <div className="mt-6 grid gap-2">
          {accepted && requestId ? (
            <GoalButton variant="primary" className="w-full" onClick={() => go(`/conversation/${requestId}?from=inbox`)}>
              Message Job Seeker
            </GoalButton>
          ) : null}
          <GoalButton variant={accepted && requestId ? "ghost" : "primary"} className="w-full" onClick={() => go("/inbox")}>
            Open My Company Inbox
          </GoalButton>
        </div>
      </div>
    </GoalFrame>
  );
}
