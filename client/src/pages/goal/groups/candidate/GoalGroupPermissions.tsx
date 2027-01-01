// GROUP-candidate-ui (D-413 §6.10, D-475): /groups/permissions — the candidate's own Group Plan
// permissions and proposals. Payment and claim are never consent to delegation: the candidate chooses
// whether a buyer may prepare proposals, with an expiry they can see and immediate revocation, and every
// send still needs the candidate's own approval with their own document, note and current cost.
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalAppShell, GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import type { Delegation, GroupPlanCandidateProposal } from "@shared/groupPlan";
import {
  CandidateApiError, PERMISSIONS_PATH, consentToDelegation, decideCandidateProposal, fetchCandidateProposal,
  fetchCandidateProposals, fetchDelegation, fetchOwnResumes, formatCost, formatExpiry, revokeDelegation,
  type CandidateProposalView, type DelegationView, type OwnResume,
} from "./candidateApi";

export const PERMISSIONS_GOAL_LINE = "Your Group Plan seats and proposals." as const;
const EXPIRY_CHOICES = [{ days: 7, label: "7 days" }, { days: 30, label: "30 days" }] as const;

function queryParam(location: string, name: string): string {
  return new URLSearchParams(location.split("?")[1] ?? "").get(name) ?? "";
}

function expiryIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function proposalStateLabel(proposal: GroupPlanCandidateProposal, expired: boolean): string {
  if (proposal.state === "proposed") return expired ? "Expired" : "Waiting for your decision";
  if (proposal.state === "approved" || proposal.state === "executing") return "Approved";
  if (proposal.state === "sent") return "Sent";
  if (proposal.state === "denied") return "Declined";
  if (proposal.state === "expired") return "Expired";
  return "Needs review";
}

function DelegationCard({ allocationId, delegationId, online }: { allocationId: string; delegationId: string; online: boolean }) {
  const [view, setView] = useState<DelegationView | null>(null);
  const [loading, setLoading] = useState(Boolean(delegationId));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState<number>(7);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    if (!delegationId) return;
    setLoading(true); setError("");
    try { setView(await fetchDelegation(delegationId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "We could not load that permission."); }
    finally { setLoading(false); }
  }, [delegationId]);

  useEffect(() => { void load(); }, [load]);

  const consent = async () => {
    if (!allocationId || busy || !online) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await consentToDelegation({ allocationId, expiresAt: expiryIso(days) });
      setView({ delegation: result.delegation, status: result.status as DelegationView["status"] });
      setNotice("The buyer can now prepare proposals for you to approve. Every send still needs your approval.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not grant that permission.");
    } finally { setBusy(false); }
  };

  const revoke = async () => {
    const id = view?.delegation.id ?? delegationId;
    if (!id || busy || !online) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await revokeDelegation(id);
      setView({ delegation: result.delegation, status: result.status as DelegationView["status"] });
      setNotice("The permission is revoked. The buyer can no longer prepare proposals for you.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not revoke that permission.");
    } finally { setBusy(false); }
  };

  const active = view?.status === "active";
  return (
    <section aria-labelledby="group-delegation-heading" className="border border-g-hairline p-4 gdesk:p-5">
      <h2 id="group-delegation-heading" className="text-g-heading text-g-ink">Who may prepare proposals for you</h2>
      <p className="mt-2 text-g-meta text-g-ink-2">A buyer can prepare referral proposals for you to review. They never see your documents or send anything until you approve each one.</p>
      {loading ? <GoalSkeletonRows density="ask" count={1} className="mt-3 px-0" /> : null}
      {view ? (
        <div className="mt-3">
          <p className="text-g-label text-g-ink">{active ? "Permission active" : view.status === "revoked" ? "Permission revoked" : "Permission expired"}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Expires {formatExpiry(view.delegation.expiresAt)}.</p>
          {active ? (
            <GoalButton variant="outline" className="mt-3" disabledReason={!online ? "Go online to revoke this permission" : undefined} onClick={() => { void revoke(); }}>
              {busy ? "Revoking…" : "Revoke permission"}
            </GoalButton>
          ) : null}
        </div>
      ) : null}
      {!view && allocationId ? (
        <div className="mt-3">
          <fieldset>
            <legend className="text-g-label text-g-ink">How long should the permission last?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {EXPIRY_CHOICES.map(choice => (
                <label key={choice.days} className="inline-flex min-h-11 items-center gap-2 text-g-label text-g-ink">
                  <input type="radio" name="group-delegation-expiry" checked={days === choice.days} onChange={() => setDays(choice.days)} />
                  {choice.label}
                </label>
              ))}
            </div>
          </fieldset>
          <GoalButton variant="primary" className="mt-3" disabledReason={!online ? "Go online to grant this permission" : undefined} onClick={() => { void consent(); }}>
            {busy ? "Saving…" : "Allow this buyer to prepare proposals"}
          </GoalButton>
        </div>
      ) : null}
      {!view && !allocationId && !delegationId ? (
        <p className="mt-3 text-g-meta text-g-ink-2">Open the link from your seat claim to choose whether a buyer may prepare proposals for you.</p>
      ) : null}
      {error ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{error}</p> : null}
      {notice ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">{notice}</p> : null}
    </section>
  );
}

function ProposalDetail({ approvalId, online, onDecided }: { approvalId: string; online: boolean; onDecided: () => void }) {
  const [view, setView] = useState<CandidateProposalView | null>(null);
  const [resumes, setResumes] = useState<OwnResume[] | null>(null);
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [detail, own] = await Promise.all([fetchCandidateProposal(approvalId), fetchOwnResumes().catch(() => [] as OwnResume[])]);
      setView(detail); setResumes(own); setResumeId(own[0]?.id ?? null); setNote(detail.proposal.candidateMessage);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not load this proposal.");
    } finally { setLoading(false); }
  }, [approvalId]);

  useEffect(() => { void load(); }, [load]);

  const decide = async (decision: "approve" | "deny") => {
    if (!view || busy || !online) return;
    if (decision === "approve" && (!view.quote || resumeId === null || note.trim().length === 0)) return;
    setBusy(true); setError("");
    try {
      const body = decision === "approve"
        ? { approvalId, delegationRevision: view.proposal.delegationRevision, decision, quoteFingerprint: view.quote?.quoteFingerprint, documentIds: [resumeId], candidateMessage: note.trim(), acceptedCost: view.quote?.acceptedCost }
        : { approvalId, delegationRevision: view.proposal.delegationRevision, decision };
      const answer = await decideCandidateProposal(approvalId, body);
      setResult(answer.state === "sent" ? "Sent. The referral request is now in My referrals." : decision === "deny" ? "Declined. Nothing was sent or charged." : "Decision recorded.");
      onDecided();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We could not record your decision.");
    } finally { setBusy(false); }
  };

  if (loading) return <GoalSkeletonRows density="ask" count={2} className="mt-3 px-0" />;
  if (!view) return <p role="alert" className="mt-3 text-g-meta text-g-crimson">{error || "We could not load this proposal."}</p>;
  const { proposal, quote, expired, sendable } = view;
  const canApprove = online && sendable && quote !== null && resumeId !== null && note.trim().length > 0;
  return (
    <div className="mt-3 border-t border-g-hairline pt-3">
      <p className="text-g-label text-g-ink">{proposal.jobUrl}</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Company: {proposal.companySlug} · Expires {formatExpiry(proposal.expiresAt)}</p>
      <p className="mt-1 text-g-meta text-g-ink-2">{proposalStateLabel(proposal, expired)}</p>
      {proposal.state === "proposed" ? (
        <>
          <label className="mt-3 block text-g-label text-g-ink" htmlFor={`group-note-${proposal.id}`}>Your note to the referrer</label>
          <textarea id={`group-note-${proposal.id}`} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} rows={4} className="mt-1 w-full rounded-g-tile border border-g-hairline bg-g-surface px-3 py-2 text-g-body text-g-ink" />
          <fieldset className="mt-3">
            <legend className="text-g-label text-g-ink">Your document for this request</legend>
            {resumes === null ? <p className="mt-1 text-g-meta text-g-ink-2">Loading your documents…</p> : resumes.length === 0 ? (
              <p className="mt-1 text-g-meta text-g-ink-2">Add a resume in your profile before approving a proposal.</p>
            ) : (
              <div className="mt-2 grid gap-1">
                {resumes.map(resume => (
                  <label key={resume.id} className="inline-flex min-h-11 items-center gap-2 text-g-label text-g-ink">
                    <input type="radio" name={`group-resume-${proposal.id}`} checked={resumeId === resume.id} onChange={() => setResumeId(resume.id)} />
                    {resume.fileName}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <p className="mt-3 text-g-label text-g-ink">Cost: {quote ? formatCost(quote.acceptedCost) : "The current cost could not be checked. Nothing can be sent until it loads."}</p>
          {quote?.coverageStatus === "waiting_for_company_coverage" ? <p className="mt-1 text-g-meta text-g-ink-2">No verified employee can see this company yet; the request waits free until one can.</p> : null}
          {error ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{error}</p> : null}
          {result ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">{result}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <GoalButton variant="primary" disabledReason={!online ? "Go online to approve this proposal" : !sendable ? "This proposal can no longer be approved" : !quote ? "The current cost could not be checked" : resumeId === null ? "Choose one of your documents" : note.trim().length === 0 ? "Write your note first" : undefined} onClick={() => { void decide("approve"); }}>
              {busy ? "Sending…" : "Approve and send"}
            </GoalButton>
            <GoalButton variant="outline" disabledReason={!online ? "Go online to decline this proposal" : undefined} onClick={() => { void decide("deny"); }}>
              Decline
            </GoalButton>
          </div>
          {!canApprove && sendable && quote && resumeId !== null && note.trim().length > 0 && !online ? <p className="mt-2 text-g-meta text-g-ink-2">You’re offline. Connect to approve or decline.</p> : null}
        </>
      ) : (
        <p className="mt-2 text-g-meta text-g-ink-2">{proposal.state === "sent" ? "This proposal was sent as a referral request." : "No action is needed on this proposal."}</p>
      )}
    </div>
  );
}

export default function GoalGroupPermissions() {
  useGoalTitle("Group Plan permissions");
  const [location] = useLocation();
  const { isLoaded, isSignedIn, openSignIn } = useAuth();
  const online = useOnlineStatus();
  const allocationId = queryParam(location, "allocation");
  const delegationId = queryParam(location, "delegation");
  const [proposals, setProposals] = useState<GroupPlanCandidateProposal[] | null>(null);
  const [off, setOff] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isLoaded || !isSignedIn) return;
    setLoadError(""); setOff(false);
    try {
      setProposals(await fetchCandidateProposals());
    } catch (reason) {
      if (reason instanceof CandidateApiError && reason.status === 404) { setOff(true); setProposals([]); return; }
      setLoadError(reason instanceof Error ? reason.message : "We could not load your proposals.");
    }
  }, [isLoaded, isSignedIn]);

  useEffect(() => { void load(); }, [load, attempt]);

  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);

  return (
    <GoalAppShell active="asks" pageTitle="Group Plan permissions">
      <div className="mx-auto w-full max-w-[696px] px-4 pt-6 pb-10 gdesk:px-8 gdesk:pt-10">
        <header className="min-w-0">
          <h1 className="text-g-display text-g-ink">{PERMISSIONS_GOAL_LINE}</h1>
          <p className="mt-2 text-g-body text-g-ink-2">Your seat, your documents and your decisions stay yours. A buyer can prepare proposals only if you allow it, and every send needs your approval.</p>
        </header>
        {!isLoaded ? <GoalSkeletonRows density="ask" count={2} className="mt-6 px-0" /> : null}
        {isLoaded && !isSignedIn ? (
          <div className="mt-6">
            <GoalNextStep reason="Sign in with the address your seat was bought for to see your Group Plan permissions and proposals.">
              <GoalButton variant="primary" touch="large" className="mt-4" onClick={() => openSignIn()}>Sign in</GoalButton>
            </GoalNextStep>
          </div>
        ) : null}
        {isLoaded && isSignedIn ? (
          <div className="mt-6 grid gap-5">
            {off ? (
              <GoalEmptyState title="Group Plan permissions are not available right now." body="Nothing is shown or changed." action={{ label: "Go to My referrals", href: "/requests" }} />
            ) : (
              <>
                <DelegationCard allocationId={allocationId} delegationId={delegationId} online={online} />
                <section aria-labelledby="group-proposals-heading">
                  <h2 id="group-proposals-heading" className="text-g-heading text-g-ink">Proposals waiting for you</h2>
                  {loadError ? <GoalErrorState className="px-0" title="We could not load your proposals." body={loadError} retry={{ label: "Try again", onClick: reload }} /> : null}
                  {!loadError && proposals === null ? <GoalSkeletonRows density="ask" count={2} className="mt-3 px-0" /> : null}
                  {!loadError && proposals !== null && proposals.length === 0 ? (
                    <GoalEmptyState className="px-0" title="No proposals yet." body="When a buyer prepares a proposal for you, it appears here for your approval." />
                  ) : null}
                  {!loadError && proposals !== null && proposals.length > 0 ? (
                    <ul className="mt-3 divide-y divide-g-hairline border-t border-g-hairline">
                      {proposals.map(proposal => (
                        <li key={proposal.id} className="py-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words text-g-label text-g-ink">{proposal.jobUrl}</p>
                              <p className="mt-1 text-g-meta text-g-ink-2">{proposal.companySlug} · {proposalStateLabel(proposal, proposal.state === "proposed" && Date.now() >= Date.parse(proposal.expiresAt))}</p>
                            </div>
                            {proposal.state === "proposed" ? (
                              <GoalButton variant="outline" size="sm" onClick={() => setOpenId(openId === proposal.id ? null : proposal.id)}>
                                {openId === proposal.id ? "Close" : "Review proposal"}
                              </GoalButton>
                            ) : null}
                          </div>
                          {openId === proposal.id ? <ProposalDetail approvalId={proposal.id} online={online} onDecided={reload} /> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
                <p className="text-g-meta text-g-ink-3"><Link href="/requests" className="underline underline-offset-[3px]">Back to My referrals</Link></p>
              </>
            )}
          </div>
        ) : null}
      </div>
    </GoalAppShell>
  );
}
