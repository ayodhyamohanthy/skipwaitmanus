// Goal /post-opportunity (D-048-p3-post; packet docs/plans/D-048-referrer.md).
// Goal-first rebuild of the kit wizard: one goal (share a useful company
// signal), one commit per step, identity always private. The route is not
// wrapped in AppShell, so this surface carries its own GoalAppShell frame.
// Data/API flow is the kit's: useReferrerAccess gates, POST /api/opportunities
// publishes, MyOpenings is reused read-only.
import { ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Check, Clock3, Lock } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalAppShell, GoalButton, GoalErrorState, GoalField, GoalSkeletonRows, GoalTextInput } from "@/components/goal";
import MyOpenings, { OpportunityRulesEditor, opportunityRuleErrors } from "@/components/opportunities/MyOpenings";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { referDoorHref } from "@/lib/referrerSignIn";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { completeTargetRoleUrl } from "@shared/referralUrl";
import { opportunityAskRulesSchema, type OpportunityAskRule } from "@shared/opportunityAskRules";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

type OpportunityMode = "hiring_now" | "walk_in";
function localInputToIso(value: string) { if (!value) return undefined; const date = new Date(value); return Number.isNaN(date.getTime()) ? undefined : date.toISOString(); }

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

const inputClass = "h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-white px-3 text-g-body text-g-ink outline-none focus:border-g-ink";
const accessHeading = <h1 className="sr-only">Post an opportunity</h1>;

function GoalPostOpportunityBody() {
  const [, go] = useLocation();
  const { isSignedIn, getToken } = useAuth();
  const [mode, setMode] = useState<OpportunityMode>("hiring_now");
  const [roleTitle, setRoleTitle] = useState("");
  const [targetRoleUrl, setTargetRoleUrl] = useState("");
  const [location, setLocation] = useState("");
  const [compensation, setCompensation] = useState("");
  const [walkInAt, setWalkInAt] = useState("");
  const [walkInEndsAt, setWalkInEndsAt] = useState("");
  const [step, setStep] = useState(1);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [published, setPublished] = useState<{ companyDomain: string; roleTitle: string } | null>(null);
  const [view, setView] = useState<"wizard" | "openings">("wizard");
  const [showPosterFirstName, setShowPosterFirstName] = useState(false);
  // RULES-referrer-posts (D-517): up to five rules a seeker must follow before asking.
  const [rules, setRules] = useState<OpportunityAskRule[]>([]);
  const [lastRules, setLastRules] = useState<OpportunityAskRule[]>([]);
  const [serverRuleError, setServerRuleError] = useState<{ index: number; message: string } | null>(null);
  const access = useReferrerAccess();
  const totalSteps = mode === "walk_in" ? 3 : 2;
  const ruleErrors = opportunityRuleErrors(rules);
  const rulesValid = Object.keys(ruleErrors).length === 0;
  const mergedRuleErrors = serverRuleError ? { ...ruleErrors, [serverRuleError.index]: serverRuleError.message } : ruleErrors;
  const changeRules = (next: OpportunityAskRule[]) => { setRules(next); setServerRuleError(null); };
  const canProceed = (step === 1 ? Boolean(roleTitle.trim()) : step === 2 ? mode === "hiring_now" || Boolean(walkInAt) : true) && rulesValid;
  // "Reuse my last rules": the poster's previous post's rules, when there are any.
  useEffect(() => {
    if (!isSignedIn || access.status !== "verified") return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getToken();
        const response = await fetch("/api/opportunities/last-rules", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) return;
        const payload = await readApiJson<Record<string, unknown>>(response, "rules");
        const parsed = opportunityAskRulesSchema.safeParse(payload.rules);
        if (!cancelled && parsed.success && parsed.data.length > 0) setLastRules(parsed.data);
      } catch { /* optional prefill: a failed read simply hides the reuse control */ }
    })();
    return () => { cancelled = true; };
  }, [isSignedIn, access.status]); // eslint-disable-line react-hooks/exhaustive-deps -- getToken is a stable callback; recalling it only on access changes keeps the optional prefill to one read.

  const publish = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canProceed || !isSignedIn) return;
    setPublishing(true); setError("");
    try {
      const token = await getToken();
      const response = await fetch("/api/opportunities", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ kind: mode, roleTitle, targetRoleUrl: targetRoleUrl || undefined, location: location || undefined, compensation: compensation.trim() || undefined, walkInAt: localInputToIso(walkInAt), walkInEndsAt: localInputToIso(walkInEndsAt), ...(showPosterFirstName ? { showPosterFirstName: true } : {}), ...(rules.length ? { rules: rules.map(rule => ({ kind: rule.kind, text: rule.text.trim() })) } : {}) }) });
      const payload = await readApiJson<{ opportunity?: { companyDomain: string; roleTitle: string }; error?: string; ruleIndex?: unknown }>(response, "We could not publish that opportunity");
      if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
      if (!response.ok && typeof payload.ruleIndex === "number" && typeof payload.error === "string") setServerRuleError({ index: payload.ruleIndex, message: payload.error });
      if (!response.ok || !payload.opportunity) throw new Error(payload.error || "We could not publish that opportunity");
      setPublished(payload.opportunity);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "We could not publish that opportunity"); } finally { setPublishing(false); }
  };
  const continueFlow = () => { if (!canProceed) return; if (step < totalSteps) setStep(current => current + 1); else void publish(); };

  if (access.status === "checking") return <div data-skipwait-screen="post-opportunity-loading" className="px-5 py-6">{accessHeading}<p className="mb-4 text-g-meta text-g-ink-3">Checking your company access…</p><GoalSkeletonRows density="company" count={3} /></div>;
  if (access.status === "error") return <div data-skipwait-screen="post-opportunity-access-error">{accessHeading}<GoalErrorState title="We couldn’t check your company access" body={`${access.error.message || "Check your connection and try again."} Nothing changed on your account.`} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} /></div>;
  // D-057: a personal-login session confirms the work email in place, never through the code sign-in.
  if (access.status === "code_required") return <div data-skipwait-screen="post-opportunity-step-up">{accessHeading}<GoalWorkEmailStepUp access={access.access} /></div>;
  if (access.status === "signed-out" || access.status === "unverified") {
    // D-919: a signed-in account without a verified work email adds one at the in-portal /verify
    // enrollment; a signed-out visitor goes through the referrer's door (D-973), never a
    // hand-written URL and never a seeker sign-in control.
    const verifyHref = access.status === "unverified" ? `/verify?returnTo=${encodeURIComponent("/post-opportunity")}` : referDoorHref("/post-opportunity");
    return (
      <div data-skipwait-screen="post-opportunity-access" className="max-w-[560px] px-5 py-8 max-gdesk:px-4">
        <span className="grid h-11 w-11 place-items-center rounded-[10px] border border-g-hairline text-g-ink"><Lock className="h-5 w-5" aria-hidden="true" /></span>
        <div className="mt-5"><Kicker>YOUR NEXT STEP</Kicker></div>
        <h1 className="mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">Verify your work email first.</h1>
        <p className="mt-3 text-g-body leading-[1.6] text-g-ink-2">Company opportunities are shared only by verified employees. Your name and work email remain private.</p>
        <div className="mt-6"><GoalButton variant="primary" asChild><Link href={verifyHref}>Verify work email</Link></GoalButton></div>
      </div>
    );
  }
  if (view === "openings") return <MyOpenings onBack={() => setView("wizard")} />;
  if (published) {
    return (
      <div data-skipwait-screen="opportunity-published" className="max-w-[560px] px-5 py-8 max-gdesk:px-4">
        <div role="status">
          <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink"><Check className="h-4 w-4" aria-hidden="true" />Live</p>
          <h1 className="mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">Your opportunity is live.</h1>
          <p className="mt-3 text-g-body leading-[1.6] text-g-ink-2"><strong className="font-semibold text-g-ink">{published.roleTitle}</strong> is visible to job seekers at <strong className="font-semibold text-g-ink">{published.companyDomain}</strong>. {showPosterFirstName ? "Your first name is shown on the card. Your last name and work email never appear." : "Your identity is never shown."}</p>
          <div className="mt-6"><GoalButton variant="primary" onClick={() => go("/wall")}>View Opportunity Wall</GoalButton></div>
        </div>
      </div>
    );
  }

  return (
    <div data-skipwait-screen="post-opportunity" className="max-w-[640px] px-5 py-6 max-gdesk:px-4">
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => (step > 1 ? setStep(current => current - 1) : go("/wall"))} className="inline-flex items-center gap-1.5 text-g-small font-medium text-g-ink-2 hover:text-g-ink max-gdesk:min-h-11"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />Back</button>
        <button type="button" onClick={() => setView("openings")} className="text-g-small font-medium text-g-ink-2 hover:text-g-ink max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Your openings</button>
      </div>
      <form onSubmit={event => { event.preventDefault(); continueFlow(); }} className="mt-6">
        <Kicker>{`STEP ${step} OF ${totalSteps} · VERIFIED COMPANY OPPORTUNITY`}</Kicker>
        {step === 1 ? (
          <>
            <h1 className="mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">Share one useful signal.</h1>
            <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">Just the useful company signal. You choose what appears on the card.</p>
            <div className="mt-5 grid grid-cols-2 gap-3" role="group" aria-label="Opportunity kind">
              {([["hiring_now", "Hiring now", "A role open to referrals.", BadgeCheck], ["walk_in", "Walk-in", "A public event.", CalendarDays]] as const).map(([id, title, sub, Icon]) => (
                <button key={id} type="button" aria-describedby={`goal-opp-${id}-description`} aria-pressed={mode === id} onClick={() => { setMode(id); setStep(1); }} className={`rounded-[10px] border p-4 text-left transition-colors ${mode === id ? "border-g-ink" : "border-g-hairline hover:border-g-control-edge"}`}>
                  <Icon className="h-4 w-4 text-g-ink-2" aria-hidden="true" />
                  <span className="mt-2 block text-g-small font-semibold">{title}</span>
                  {/* aria-hidden keeps the subline out of the name; the direct reference reads it once as the description. */}
                  <span id={`goal-opp-${id}-description`} aria-hidden="true" className="mt-0.5 block text-[13px] leading-[1.5] text-g-ink-3">{sub}</span>
                  {mode === id ? <Check className="mt-2 h-4 w-4" aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
            <div className="mt-5"><GoalField label="Role or job title" htmlFor="goal-opp-role"><GoalTextInput id="goal-opp-role" required autoFocus value={roleTitle} onChange={event => setRoleTitle(event.target.value)} placeholder="e.g. Product Designer" /></GoalField></div>
          </>
        ) : step === 2 ? (
          <>
            <h1 className="mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">Add useful details.</h1>
            <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">A link and location help candidates act without exposing you.</p>
            <div className="mt-5 grid gap-4">
              <GoalField label={mode === "hiring_now" ? "Public job link" : "Public job link (optional)"} htmlFor="goal-opp-link" help={mode === "hiring_now" ? "Required for hiring-now posts. We check the link before publishing." : undefined}><GoalTextInput id="goal-opp-link" aria-label="Public job link" type="url" required={mode === "hiring_now"} value={targetRoleUrl} onChange={event => setTargetRoleUrl((event.nativeEvent as InputEvent).inputType === "insertFromPaste" ? completeTargetRoleUrl(event.target.value) : event.target.value)} onBlur={() => setTargetRoleUrl(current => completeTargetRoleUrl(current))} placeholder="https://careers.company.com/role" /></GoalField>
              <GoalField label={mode === "walk_in" ? "Location" : "Location (optional)"} htmlFor="goal-opp-location" help={mode === "walk_in" ? "Required for walk-ins." : undefined}><GoalTextInput id="goal-opp-location" value={location} onChange={event => setLocation(event.target.value)} placeholder="e.g. Bengaluru or Remote" /></GoalField>
              <GoalField label="Compensation (optional)" htmlFor="goal-opp-comp" help="One line for the public pay range. Leave blank if you prefer not to share."><GoalTextInput id="goal-opp-comp" aria-label="Compensation" value={compensation} onChange={event => setCompensation(event.target.value.slice(0, 80))} placeholder="₹12–18 LPA or $80k–$110k" /></GoalField>
              <label className="flex items-start gap-3 rounded-[10px] border border-g-hairline p-4"><input type="checkbox" checked={showPosterFirstName} onChange={event => setShowPosterFirstName(event.target.checked)} className="mt-0.5 h-4 w-4 accent-g-ink" /><span><strong className="block text-g-label text-g-ink">Show my first name</strong><span className="mt-1 block text-g-meta leading-[1.5] text-g-ink-3">Candidates see just your first name on the card. Your last name and work email never appear.</span></span></label>
              {mode === "walk_in" ? <GoalField label="Starts at" htmlFor="goal-opp-start"><input id="goal-opp-start" aria-label="Starts at" required type="datetime-local" value={walkInAt} onChange={event => setWalkInAt(event.target.value)} className={inputClass} /></GoalField> : null}
            </div>
            <div className="mt-6 rounded-[10px] border border-g-hairline p-4">
              <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">RULES BEFORE SOMEONE ASKS · OPTIONAL</p>
              <p className="mt-2 text-g-meta leading-[1.55] text-g-ink-2">Add up to 5 rules a seeker must follow before asking. They read the rules first, and every request arrives already answering them. Leave this empty and your post works as before.</p>
              <div className="mt-3">
                <OpportunityRulesEditor
                  idPrefix="post-opportunity-rules"
                  rules={rules}
                  onChange={changeRules}
                  errors={mergedRuleErrors}
                  lastRules={lastRules}
                  onReuseLast={lastRules.length ? () => changeRules(lastRules.map(rule => ({ kind: rule.kind, text: rule.text }))) : undefined}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <span className="grid h-11 w-11 place-items-center rounded-[10px] border border-g-hairline text-g-ink"><Clock3 className="h-5 w-5" aria-hidden="true" /></span>
            <h1 className="mt-4 text-[28px] font-semibold leading-[1.08] tracking-[-0.02em]">Confirm the timing.</h1>
            <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">Share only public walk-in information.</p>
            <div className="mt-5"><GoalField label="Ends at" htmlFor="goal-opp-end" help="Required - the walk-in must have a valid start and end time."><input id="goal-opp-end" type="datetime-local" value={walkInEndsAt} onChange={event => setWalkInEndsAt(event.target.value)} className={inputClass} /></GoalField></div>
          </>
        )}
        <div className="mt-6 border-t border-g-hairline pt-4">
          <p className="mb-3 flex items-start gap-2 text-g-meta leading-[1.5] text-g-ink-3"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />Your company comes from your confirmed work email. {showPosterFirstName ? "Your first name appears on the card. Your last name and work email never appear." : "Your name and work email never appear on the card."}</p>
          {error ? <p role="alert" className="mb-3 flex items-center gap-2 text-g-meta text-g-ink">{error}</p> : null}
          {step < totalSteps
            ? <GoalButton variant="primary" type="submit" disabledReason={canProceed ? undefined : "Add the required details first"}>Continue<ArrowRight className="h-4 w-4" aria-hidden="true" /></GoalButton>
            : isSignedIn
              ? <GoalButton variant="primary" type="submit" busy={publishing} busyLabel="Publishing…" disabledReason={canProceed ? undefined : "Add the required details first"}>Publish privately<ArrowRight className="h-4 w-4" aria-hidden="true" /></GoalButton>
              : <GoalButton variant="primary" type="button" asChild><Link href={referDoorHref("/post-opportunity")}>Use company email to publish</Link></GoalButton>}
        </div>
      </form>
    </div>
  );
}

export default function GoalPostOpportunity() {
  useGoalPageTitle("postOpportunity");
  return (
    <GoalAppShell active="queue" pageTitle="Post an opportunity">
      <GoalPostOpportunityBody />
    </GoalAppShell>
  );
}
