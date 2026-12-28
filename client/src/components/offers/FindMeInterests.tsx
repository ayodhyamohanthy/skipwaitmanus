// RSEARCH-seeker-ui (D-460/D-475): the seeker's Interests list. A verified employee
// is shown only by company and role; accepting first loads the exact referral quote,
// then sends the existing request creator with the chosen resume and quote cost.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalField, GoalFieldError, GoalTextInput } from "@/components/goal";
import type { ReferrerSearchInterest } from "@shared/referrerSearch";
import {
  INTERESTS_LOAD_ERROR, INTEREST_ACTION_ERROR, OFFLINE_ACTION, QUOTE_LOAD_ERROR, RESUMES_LOAD_ERROR,
  ReferrerSearchApiError, decideReferrerSearchInterest, fetchOwnResumes, fetchReferrerSearchInterests,
  fetchReferrerSearchQuote, newIdempotencyKey, type ReferrerSearchQuote, type TokenSource,
} from "./referrerSearchApi";

const messageOf = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback;
const SELECT = "min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink";
const TEXTAREA = "min-h-24 w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink";

function formatDay(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function quoteCopy(quote: ReferrerSearchQuote): string {
  const base = quote.cost === 1
    ? `This request uses 1 referral. You have ${quote.totalAvailable} available.`
    : "No referral is charged for this request right now.";
  if (quote.shortfall > 0) return `${base} You don’t have one available right now.`;
  if (quote.coverageStatus === "waiting_for_company_coverage") return `${base} It waits until a verified employee at the company can see it; nothing is charged until then.`;
  return base;
}

export type FindMeInterestsProps = { getToken: TokenSource; online: boolean; navigate?: (path: string) => void };

export function FindMeInterests({ getToken, online, navigate }: FindMeInterestsProps) {
  const queryClient = useQueryClient();
  const listKey = ["referrer-search", "interests"] as const;
  const interestsQuery = useQuery({ queryKey: listKey, queryFn: () => fetchReferrerSearchInterests(getToken), retry: false, refetchOnWindowFocus: false });
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [actionKey, setActionKey] = useState(newIdempotencyKey);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const go = navigate ?? ((path: string) => { if (typeof window !== "undefined") window.location.assign(path); });

  const interests = interestsQuery.data ?? [];
  const sent = interests.filter(interest => interest.state === "sent");
  const accepted = interests.filter(interest => interest.state === "accepted" && interest.referralRequestId !== null);
  const selected = sent.find(interest => interest.interestRef === selectedRef) ?? null;

  useEffect(() => {
    if (selectedRef && !sent.some(interest => interest.interestRef === selectedRef)) {
      setSelectedRef(null);
      setError("");
    }
  }, [selectedRef, sent]);

  const quoteQuery = useQuery({
    queryKey: ["referrer-search", "quote", selectedRef],
    queryFn: () => fetchReferrerSearchQuote(selectedRef ?? "", getToken),
    enabled: Boolean(selectedRef) && online,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const resumesQuery = useQuery({
    queryKey: ["referrer-search", "resumes"],
    queryFn: () => fetchOwnResumes(getToken),
    enabled: Boolean(selectedRef) && online,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (resumesQuery.data && resumesQuery.data.length > 0) setResumeId(current => current ?? resumesQuery.data[0]!.id);
  }, [resumesQuery.data]);

  function openReview(interest: ReferrerSearchInterest) {
    setSelectedRef(interest.interestRef);
    setResumeId(null);
    setNote("");
    setActionKey(newIdempotencyKey());
    setError("");
    setNotice("");
  }

  const decline = useMutation({
    mutationFn: (interestRef: string) => decideReferrerSearchInterest(interestRef, { decision: "decline", idempotencyKey: newIdempotencyKey() }, getToken),
    onMutate: interestRef => { setBusy(interestRef); setError(""); setNotice(""); },
    onSuccess: async (_result, interestRef) => {
      if (selectedRef === interestRef) setSelectedRef(null);
      setNotice("Interest declined.");
      await queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (reason, interestRef) => {
      setError(messageOf(reason, INTEREST_ACTION_ERROR));
      if (reason instanceof ReferrerSearchApiError) void queryClient.invalidateQueries({ queryKey: listKey });
    },
    onSettled: () => setBusy(null),
  });

  const accept = useMutation({
    mutationFn: async () => {
      const quote = quoteQuery.data;
      if (!selected || resumeId === null || !quote || quote.shortfall > 0) throw new Error(INTEREST_ACTION_ERROR);
      return decideReferrerSearchInterest(selected.interestRef, {
        decision: "accept",
        idempotencyKey: actionKey,
        request: {
          attachmentIds: [resumeId],
          ...(note.trim() ? { candidateMessage: note.trim() } : {}),
          expectedCost: quote.acceptedCost,
        },
      }, getToken);
    },
    onMutate: () => { setBusy(selectedRef); setError(""); setNotice(""); },
    onSuccess: async result => {
      if (!("requestId" in result)) { setError(INTEREST_ACTION_ERROR); return; }
      setNotice("Request sent.");
      await queryClient.invalidateQueries({ queryKey: listKey });
      go(`/conversation/${result.requestId}`);
    },
    onError: reason => {
      setError(messageOf(reason, INTEREST_ACTION_ERROR));
      if (reason instanceof ReferrerSearchApiError) {
        if (reason.code === "ask_price_changed") void quoteQuery.refetch();
        if (["expired", "already_answered", "idempotency"].includes(reason.code ?? "")) {
          setSelectedRef(null);
          void queryClient.invalidateQueries({ queryKey: listKey });
        }
      }
    },
    onSettled: () => setBusy(null),
  });

  function declineInterest(interest: ReferrerSearchInterest) {
    if (!online) { setError(OFFLINE_ACTION); return; }
    if (busy !== null) return;
    decline.mutate(interest.interestRef);
  }

  const composer = selected ? (
    <div className="mt-3 grid gap-3 border-t border-g-hairline pt-3">
      <fieldset className="grid gap-2">
        <legend className="text-g-label text-g-ink">Choose a resume</legend>
        {resumesQuery.isPending ? <p role="status" className="text-g-meta text-g-ink-3">Loading your resumes…</p> : null}
        {resumesQuery.isError ? (
          <p role="alert" className="text-g-meta text-g-ink">{RESUMES_LOAD_ERROR} <button type="button" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center underline underline-offset-2" onClick={() => { void resumesQuery.refetch(); }}>Try again</button></p>
        ) : null}
        {resumesQuery.data && resumesQuery.data.length === 0 ? (
          <p className="text-g-meta text-g-ink-2">Add a resume before accepting this interest. <Link href="/onboarding" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center underline underline-offset-2">Finish setup</Link></p>
        ) : null}
        {resumesQuery.data && resumesQuery.data.length > 0 ? (
          <div className="grid gap-2">
            {resumesQuery.data.map(resume => (
              <label key={resume.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-g-tile border border-g-hairline px-3 py-2 text-g-meta text-g-ink">
                <input type="radio" name={`find-me-resume-${selected.interestRef}`} checked={resumeId === resume.id} onChange={() => setResumeId(resume.id)} />
                <span className="min-w-0 truncate">{resume.fileName}</span>
              </label>
            ))}
          </div>
        ) : null}
      </fieldset>
      <GoalField label="Note for the employee (optional)" htmlFor={`find-me-note-${selected.interestRef}`}>
        <textarea id={`find-me-note-${selected.interestRef}`} className={TEXTAREA} rows={3} maxLength={600} value={note} onChange={event => setNote(event.target.value)} placeholder="Anything useful for the employee reviewing your request." />
      </GoalField>
      <div className="rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2" aria-live="polite">
        {quoteQuery.isPending ? "Checking the cost…" : null}
        {quoteQuery.isError && !quoteQuery.isFetching ? (
          <span role="alert">{messageOf(quoteQuery.error, QUOTE_LOAD_ERROR)} <button type="button" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center underline underline-offset-2" onClick={() => { void quoteQuery.refetch(); }}>Try again</button></span>
        ) : null}
        {quoteQuery.data ? (
          <span>
            {quoteCopy(quoteQuery.data)}
            {quoteQuery.data.shortfall > 0 ? <> <Link href="/plans" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-ink underline underline-offset-2">See plans</Link></> : null}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <GoalButton
          variant="primary"
          busy={busy === selected.interestRef && accept.isPending}
          busyLabel="Sending…"
          disabledReason={
            !online ? OFFLINE_ACTION
              : !quoteQuery.data ? "Wait for the cost before accepting."
                : quoteQuery.data.shortfall > 0 ? "You don’t have a referral available right now."
                  : resumeId === null ? "Choose a resume first."
                    : busy !== null ? "Finish the current action first."
                      : undefined
          }
          onClick={() => accept.mutate()}
        >Accept &amp; send request</GoalButton>
        <GoalButton variant="outline" disabledReason={busy !== null ? "Finish the current action first." : undefined} onClick={() => { setSelectedRef(null); setError(""); }}>Cancel</GoalButton>
      </div>
    </div>
  ) : null;

  return (
    <section aria-labelledby="find-me-interests-heading" className="mt-8" data-testid="find-me-interests">
      <h4 id="find-me-interests-heading" className="text-g-heading text-g-ink">Interests in you</h4>
      <p className="mt-2 text-g-meta text-g-ink-2">
        A verified employee at a company can send you one interest for a role there. They stay anonymous unless you accept and then they accept your referral request. Nothing is charged until you accept and confirm the cost.
      </p>
      {!online ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">{OFFLINE_ACTION}</p> : null}
      {notice ? <p role="status" className="mt-3 text-g-meta text-g-ink">{notice}</p> : null}
      {error ? <div className="mt-3"><GoalFieldError role="alert">{error}</GoalFieldError></div> : null}
      {interestsQuery.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading your interests…</p> : null}
      {interestsQuery.isError ? (
        <GoalErrorState className="mt-3 px-0" title={INTERESTS_LOAD_ERROR} body="Nothing was changed."
          retry={{ label: interestsQuery.isFetching ? "Trying again…" : "Try again", onClick: () => { void interestsQuery.refetch(); } }} />
      ) : null}
      {interestsQuery.isSuccess && sent.length === 0 && accepted.length === 0 ? (
        <GoalEmptyState className="mt-3 px-0" title="No interests yet." body="When a verified employee sends you an interest for a role at their company, it appears here. They stay anonymous until you accept." />
      ) : null}
      {sent.length > 0 ? (
        <ul className="mt-4 grid gap-3">
          {sent.map(interest => (
            <li key={interest.interestRef} className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
              <p className="text-g-label font-semibold text-g-ink">{`A verified employee at ${interest.companyName} is interested in referring you for ${interest.role}`}</p>
              <p className="mt-1 text-g-meta text-g-ink-2">“{interest.note}”</p>
              <p className="mt-1 text-g-meta text-g-ink-3">Closes {formatDay(interest.expiresAt)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <GoalButton variant="outline" size="sm" disabledReason={busy !== null ? "Finish the current action first." : undefined} onClick={() => openReview(interest)}>Accept &amp; review cost</GoalButton>
                <GoalButton variant="ghost" size="sm" busy={busy === interest.interestRef && decline.isPending} busyLabel="Declining…" disabledReason={!online ? "Reconnect to decline." : busy !== null ? "Finish the current action first." : undefined} onClick={() => declineInterest(interest)}>Decline</GoalButton>
              </div>
              {selectedRef === interest.interestRef ? composer : null}
            </li>
          ))}
        </ul>
      ) : null}
      {accepted.length > 0 ? (
        <div className="mt-5">
          <h5 className="text-g-label font-semibold text-g-ink">Referral requests from interests</h5>
          <ul className="mt-2">
            {accepted.map(interest => (
              <li key={interest.interestRef} className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-g-hairline py-2 last:border-0">
                <span className="min-w-0 text-g-meta text-g-ink">{`${interest.companyName} · ${interest.role}`}</span>
                <Link href={`/conversation/${interest.referralRequestId}`} className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-label font-semibold text-g-ink underline underline-offset-2">Open request</Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
