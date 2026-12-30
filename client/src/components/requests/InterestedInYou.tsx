// OPEN-interest-inbox (D-425, D-471, D-480): the seeker's "Interested in you" tab.
// Gated by OPEN_TO_REFERRALS_ENABLED (on in shared/openToReferrals.ts) and a behavior-only goal-token component: it
// imports no goal primitives so the moved MyRequests page can mount it without a boundary
// registration. Accept shows the real quote and the seeker's chosen resume + note first.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, ClipboardCheck } from "lucide-react";
import { ASK_NOTE_MAX_LENGTH } from "@shared/askNote";
import { OPEN_TO_REFERRALS_ENABLED, type OpenReferralInterest } from "@shared/openToReferrals";
import {
  OPEN_INBOX_ACTION_ERROR, OPEN_INBOX_LOAD_ERROR, OpenReferralApiError, QUOTE_LOAD_ERROR,
  decideOpenReferralInterest, fetchAskQuoteForRole, fetchOpenReferralInbox, openReferralInboxQueryKey,
} from "./requestsApi";

export type InterestedInYouProps = {
  getToken: () => Promise<string | null | undefined>;
  enabled?: boolean;
  scope?: number | string | null;
  onChanged?: () => void | Promise<unknown>;
  navigate?: (path: string) => void;
};

const OFFLINE_MESSAGE = "You're offline. Reconnect to accept or decline an interest.";
const PRIMARY = "inline-flex min-h-11 items-center justify-center gap-2 rounded-g-control border border-g-ink bg-g-surface px-4 text-g-label font-semibold text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover disabled:cursor-not-allowed disabled:border-g-control-edge disabled:text-g-ink-3";
const OUTLINE = "inline-flex min-h-11 items-center justify-center rounded-g-control border border-g-control-edge px-4 text-g-label text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover disabled:cursor-not-allowed disabled:text-g-ink-3";
const GHOST = "inline-flex min-h-11 items-center justify-center rounded-g-control px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover";

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "00000000-0000-4000-8000-" + Math.random().toString(16).slice(2).padEnd(12, "0").slice(0, 12);
}

function closeDay(expiresAt: string): string {
  const date = new Date(expiresAt);
  if (!Number.isFinite(date.getTime())) return "soon";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => { window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); };
  }, []);
  return online;
}

function LoadingRows() {
  return (
    <div role="status" aria-busy="true" className="grid gap-3 py-3">
      <p className="sr-only">Loading who is interested in you…</p>
      {[0, 1].map(index => <div key={index} className="h-24 rounded-g-tile border border-g-hairline bg-g-surface-sunken" />)}
    </div>
  );
}

export function InterestedInYou({ getToken, enabled = OPEN_TO_REFERRALS_ENABLED, scope, onChanged, navigate }: InterestedInYouProps) {
  const online = useOnline();
  const go = navigate ?? ((path: string) => { if (typeof window !== "undefined") window.location.assign(path); });
  const inboxQuery = useQuery({
    queryKey: openReferralInboxQueryKey(scope),
    enabled,
    retry: false,
    queryFn: () => fetchOpenReferralInbox(getToken),
  });
  const inbox = inboxQuery.data;
  const openInterests = (inbox?.interests ?? []).filter(interest => interest.state === "open");

  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [resumeId, setResumeId] = useState<number | null>(null);
  const [pitch, setPitch] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedInterest = openInterests.find(interest => interest.interestRef === selectedRef) ?? null;
  const quoteQuery = useQuery({
    queryKey: ["open-referrals", "quote", selectedInterest?.targetRole.catalogJobId ?? null],
    enabled: enabled && Boolean(selectedInterest) && online,
    retry: false,
    queryFn: () => selectedInterest
      ? fetchAskQuoteForRole(selectedInterest.targetRole.catalogJobId, getToken)
      : Promise.reject(new Error(QUOTE_LOAD_ERROR)),
  });

  useEffect(() => {
    if (selectedRef && !openInterests.some(interest => interest.interestRef === selectedRef)) {
      setSelectedRef(null);
      setError("");
    }
  }, [selectedRef, openInterests]);

  if (!enabled) return null;

  function openComposer(interest: OpenReferralInterest) {
    setSelectedRef(interest.interestRef);
    setResumeId(inbox?.resumes[0]?.id ?? null);
    setPitch("");
    setIdempotencyKey(newIdempotencyKey());
    setError("");
    setNotice("");
  }

  async function decline(interest: OpenReferralInterest) {
    if (!online) { setError(OFFLINE_MESSAGE); return; }
    setBusy(interest.interestRef);
    setError("");
    setNotice("");
    try {
      await decideOpenReferralInterest(interest.interestRef, { decision: "decline", idempotencyKey: newIdempotencyKey() }, getToken);
      if (selectedRef === interest.interestRef) setSelectedRef(null);
      await onChanged?.();
      await inboxQuery.refetch();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : OPEN_INBOX_ACTION_ERROR);
      if (failure instanceof OpenReferralApiError && failure.code && ["interest_closed", "consent_revoked", "role_closed", "access_lost", "own_employer"].includes(failure.code)) {
        await onChanged?.();
        void inboxQuery.refetch();
      }
    } finally {
      setBusy(null);
    }
  }

  async function accept() {
    const quote = quoteQuery.data;
    if (!selectedInterest || resumeId === null || !pitch.trim() || !quote || quote.shortfall > 0) return;
    if (!online) { setError(OFFLINE_MESSAGE); return; }
    setBusy(selectedInterest.interestRef);
    setError("");
    setNotice("");
    try {
      const result = await decideOpenReferralInterest(selectedInterest.interestRef, {
        decision: "accept",
        idempotencyKey: idempotencyKey || newIdempotencyKey(),
        acceptedCost: quote.acceptedCost,
        attachmentIds: [resumeId],
        personalPitch: pitch.trim(),
      }, getToken);
      if (result.state === "accepted") {
        setNotice("Request sent.");
        await onChanged?.();
        await inboxQuery.refetch();
        go(`/conversation/${result.requestId}`);
      } else {
        setSelectedRef(null);
        await onChanged?.();
        await inboxQuery.refetch();
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : OPEN_INBOX_ACTION_ERROR);
      if (failure instanceof OpenReferralApiError) {
        if (failure.code === "price_changed") void quoteQuery.refetch();
        if (failure.code && ["interest_closed", "consent_revoked", "role_closed", "access_lost", "own_employer"].includes(failure.code)) {
          await onChanged?.();
          void inboxQuery.refetch();
        }
      }
    } finally {
      setBusy(null);
    }
  }

  const composerFor = (interest: OpenReferralInterest) => {
    if (selectedRef !== interest.interestRef) return null;
    const quote = quoteQuery.data;
    const canAccept = online && busy === null && resumeId !== null && pitch.trim().length > 0 && Boolean(quote) && (quote?.shortfall ?? 0) === 0;
    return (
      <div className="mt-3 grid gap-3 border-t border-g-hairline pt-3">
        <fieldset className="grid gap-2">
          <legend className="text-g-label text-g-ink">Choose a resume</legend>
          {(inbox?.resumes ?? []).length === 0 ? (
            <p className="text-g-meta text-g-ink-2">Add a resume before accepting this interest. <a href="/onboarding" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-ink underline underline-offset-2">Finish setup</a></p>
          ) : (
            <div className="grid gap-2">
              {(inbox?.resumes ?? []).map(resume => (
                <label key={resume.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-g-tile border border-g-hairline px-3 py-2 text-g-meta text-g-ink">
                  <input type="radio" name={`resume-${interest.interestRef}`} checked={resumeId === resume.id} onChange={() => setResumeId(resume.id)} />
                  <span className="min-w-0 truncate">{resume.fileName}</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <label className="grid gap-1 text-g-label text-g-ink">
          Why you’re a fit
          <textarea
            value={pitch}
            maxLength={ASK_NOTE_MAX_LENGTH}
            onChange={event => setPitch(event.target.value)}
            rows={3}
            placeholder="One or two concrete reasons this role fits your work."
            className="w-full rounded-g-tile border border-g-control-edge bg-g-surface p-3 text-g-meta text-g-ink"
          />
          <span className="text-g-meta text-g-ink-3">{pitch.trim().length}/{ASK_NOTE_MAX_LENGTH}</span>
        </label>
        <div className="rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2" aria-live="polite">
          {quoteQuery.isPending || (quoteQuery.isError && quoteQuery.isFetching) ? "Checking the cost…" : null}
          {quoteQuery.isError && !quoteQuery.isFetching ? (
            <span role="alert" className="flex flex-wrap items-center gap-2 text-g-ink">
              {quoteQuery.error instanceof Error ? quoteQuery.error.message : QUOTE_LOAD_ERROR}
              <button type="button" className={GHOST} onClick={() => { void quoteQuery.refetch(); }}>Try again</button>
            </span>
          ) : null}
          {quote ? (
            quote.cost === 1 ? (
              <span>
                This request uses <strong className="font-semibold text-g-ink">1 referral</strong>. You have {quote.totalAvailable} available.
                {quote.shortfall > 0 ? <> You don’t have one available right now. <a href="/plans" className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-ink underline underline-offset-2">See plans</a></> : null}
              </span>
            ) : (
              <span>No referral charge is shown for this request right now. If the price changes, we ask before sending.</span>
            )
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={PRIMARY} disabled={!canAccept || busy !== null} onClick={() => { void accept(); }}>
            {busy === interest.interestRef ? "Sending…" : "Accept & send request"}
          </button>
          <button type="button" className={OUTLINE} disabled={busy !== null} onClick={() => { setSelectedRef(null); setError(""); }}>Cancel</button>
        </div>
      </div>
    );
  };

  return (
    <section aria-labelledby="interested-in-you-title" className="g-scope px-3 pt-4 gdesk:px-4">
      <h2 id="interested-in-you-title" className="sr-only">Interested in you</h2>
      {!online ? <p role="status" className="mb-3 rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2">{OFFLINE_MESSAGE}</p> : null}
      {notice ? <p role="status" className="mb-3 rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink-2">{notice}</p> : null}
      {error ? (
        <p role="alert" className="mb-3 flex items-start gap-2 rounded-g-tile bg-g-surface-sunken px-3 py-2 text-g-meta text-g-ink">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />{error}
        </p>
      ) : null}
      {inboxQuery.isPending ? <LoadingRows /> : null}
      {inboxQuery.isError && !inboxQuery.isFetching ? (
        <div role="alert" className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
          <p className="text-g-label text-g-ink">{inboxQuery.error instanceof Error ? inboxQuery.error.message : OPEN_INBOX_LOAD_ERROR}</p>
          <button type="button" className={`${OUTLINE} mt-3`} onClick={() => { void inboxQuery.refetch(); }}>Try again</button>
        </div>
      ) : null}
      {inbox && openInterests.length === 0 ? (
        <div className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
          <p className="text-g-label text-g-ink">No one has marked interest in you yet.</p>
          <p className="mt-1 text-g-meta text-g-ink-2">When a verified employee at one of your chosen companies is interested, it appears here. You decide.</p>
        </div>
      ) : null}
      {inbox && openInterests.length > 0 ? (
        <ul className="grid gap-3">
          {openInterests.map(interest => (
            <li key={interest.interestRef} className="rounded-g-tile border border-g-hairline bg-g-surface p-4">
              <p className="text-g-label text-g-ink">{interest.companyName}</p>
              <p className="text-g-meta text-g-ink-2">{interest.targetRole.title}</p>
              <p className="mt-1 text-g-meta text-g-ink-3">Closes {closeDay(interest.expiresAt)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => openComposer(interest)}>
                  <ClipboardCheck aria-hidden="true" className="size-4" strokeWidth={1.75} />Accept &amp; prepare request
                </button>
                <button type="button" className={OUTLINE} disabled={busy !== null} onClick={() => { void decline(interest); }}>
                  {busy === interest.interestRef ? "Declining…" : "Decline"}
                </button>
              </div>
              {composerFor(interest)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default InterestedInYou;
