// RSEARCH-referrer-ui (D-460, D-475): a verified referrer finds opted-in candidates with job-fact
// filters, reads anonymous cards and sends one interest for a job at their own company. No name,
// photo, email, current employer or resume is shown; searching is never shown to seekers; the word
// is "interest", never "offer". Renders nothing while REFERRER_SEARCH_ENABLED is off.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalField, GoalTextInput } from "@/components/goal/GoalField";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { referDoorHref } from "@/lib/referrerSignIn";
import { JOB_FUNCTIONS } from "@shared/jobFunctions";
import { REFERRAL_LEVELS } from "@shared/planFamily";
import {
  REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_LIMITS, referrerSearchAggregateSchema, referrerSearchResultsSchema,
  referrerSearchSenderInterestSchema, type ReferrerSearchCard, type ReferrerSearchFilters,
} from "@shared/referrerSearch";
import { fetchReferrerSearchAggregate, type ReferrerSearchAggregate, type TokenSource } from "@/components/offers/referrerSearchApi";
import { fetchCompanyAccess } from "@/components/referrer-home/referrerApi";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const GOAL_LINE = "Find people who want a referral at your company.";

const SEARCH_PATH = "/api/referrer-search/candidates";
const AGGREGATE_PATH = "/api/referrer-search/aggregate";
const INTERESTS_PATH = "/api/referrer-search/interests";
const withdrawPath = (ref: string) => `/api/referrer-search/interests/${encodeURIComponent(ref)}/withdraw`;
const UNAVAILABLE = "Candidate search is temporarily unavailable. Try again.";
const LEVEL_LABELS: Readonly<Record<(typeof REFERRAL_LEVELS)[number], string>> = { early: "Early career", mid: "Mid level", senior: "Senior", executive: "Executive" };
const STATE_LABELS: Readonly<Record<"sent" | "accepted" | "closed", string>> = {
  sent: "Waiting for the candidate", accepted: "Accepted — referral request created", closed: "Closed",
};

type Filters = { role: string; jobFunction: string; levelBand: string; minYears: string; maxYears: string; skills: string; locationKind: string; locationLabel: string; maxNotice: string };
const EMPTY_FILTERS: Filters = { role: "", jobFunction: "", levelBand: "", minYears: "", maxYears: "", skills: "", locationKind: "", locationLabel: "", maxNotice: "" };
type SenderInterest = { interestRef: string; state: "sent" | "accepted" | "closed"; referralRequestId: number | null };

function newOperationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID().toLowerCase();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function queryOf(filters: Filters, cursor: string | null): string {
  const params = new URLSearchParams();
  if (filters.role.trim()) params.set("role", filters.role.trim());
  if (filters.jobFunction) params.set("jobFunction", filters.jobFunction);
  if (filters.levelBand) params.set("levelBand", filters.levelBand);
  if (filters.minYears.trim()) params.set("minYearsExperience", filters.minYears.trim());
  if (filters.maxYears.trim()) params.set("maxYearsExperience", filters.maxYears.trim());
  const skills = filters.skills.split(",").map(value => value.trim()).filter(Boolean);
  if (skills.length) params.set("skills", skills.join(","));
  if (filters.locationKind === "remote") params.set("locationKind", "remote");
  if (filters.locationKind === "place" && filters.locationLabel.trim()) {
    params.set("locationKind", "place");
    params.set("locationLabel", filters.locationLabel.trim());
  }
  if (filters.maxNotice.trim()) params.set("maxNoticePeriodDays", filters.maxNotice.trim());
  params.set("limit", String(REFERRER_SEARCH_LIMITS.pageSize));
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

function filtersForApi(filters: Filters): ReferrerSearchFilters {
  const out: Record<string, unknown> = {};
  if (filters.role.trim()) out.role = filters.role.trim();
  if (filters.jobFunction) out.jobFunction = filters.jobFunction;
  if (filters.levelBand) out.levelBand = filters.levelBand;
  if (filters.minYears.trim()) out.minYearsExperience = Number(filters.minYears);
  if (filters.maxYears.trim()) out.maxYearsExperience = Number(filters.maxYears);
  const skills = filters.skills.split(",").map(value => value.trim()).filter(Boolean);
  if (skills.length) out.skills = skills;
  if (filters.locationKind === "remote") out.location = { kind: "remote" };
  if (filters.locationKind === "place" && filters.locationLabel.trim()) out.location = { kind: "place", label: filters.locationLabel.trim() };
  if (filters.maxNotice.trim()) out.maxNoticePeriodDays = Number(filters.maxNotice);
  return out as ReferrerSearchFilters;
}

// RSEARCH-viewer-freshness: the search reads answer three different 403s, and each has its own next step.
// work_email_code_required is the stale-proof case and gets the in-place step-up below; work_email_unverified
// has no code to send and gets its own sentence; viewer_not_eligible is a real refusal and keeps the server's.
const WORK_EMAIL_UNVERIFIED_SENTENCE =
  "Candidate search opens for employees whose work email is verified. Verify your work email on your account first; there is no code to enter here.";

type SearchRefusal = "none" | "step_up" | "unverified";

function searchRefusalOf(status: number, payload: Record<string, unknown>): SearchRefusal {
  if (status !== 403) return "none";
  if (isWorkEmailCodeRequired(status, payload)) return "step_up";
  return payload.code === "work_email_unverified" ? "unverified" : "none";
}

function aggregateLine(aggregate: ReferrerSearchAggregate | null): string | null {
  if (!aggregate) return null;
  if (aggregate.state === "count") return `${aggregate.count} people want to work at your company`;
  if (aggregate.state === "few") return "A few people want to work at your company";
  return "No opted-in candidates at your company yet";
}

function cardLocation(card: ReferrerSearchCard): string {
  if (!card.location) return "Location not shared";
  return card.location.kind === "remote" ? "Remote" : card.location.label;
}

function CardItem({ card, onSent }: { card: ReferrerSearchCard; onSent: () => void }) {
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const jobId = useId();
  const noteId = useId();
  const [jobUrl, setJobUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const operation = useRef<{ key: string; id: string } | null>(null);

  const send = async () => {
    if (busy) return;
    setError("");
    const key = `${jobUrl.trim()}|${note.trim()}`;
    if (!operation.current || operation.current.key !== key) operation.current = { key, id: newOperationId() };
    setBusy(true);
    try {
      const token = await fetchToken();
      const response = await fetch(INTERESTS_PATH, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ cardRef: card.cardRef, job: { kind: "link", url: jobUrl.trim() }, note: note.trim(), idempotencyKey: operation.current.id }),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
      if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
      if (!response.ok) { setError(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE); return; }
      setSent(true);
      onSent();
    } catch {
      setError(online ? UNAVAILABLE : "You're offline. Connect to send an interest.");
    } finally { setBusy(false); }
  };

  return (
    <li className="border-b border-g-hairline py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-g-heading text-g-ink">{card.role}</h3>
        <p className="text-g-meta text-g-ink-2">{card.levelBand ? LEVEL_LABELS[card.levelBand] : "Level not shared"}</p>
      </div>
      <dl className="mt-2 grid gap-1 text-g-meta text-g-ink-2">
        <div className="flex gap-2"><dt className="text-g-ink-3">Experience</dt><dd className="text-g-ink">{card.yearsExperience === null ? "Not shared" : `${card.yearsExperience} years`}</dd></div>
        <div className="flex gap-2"><dt className="text-g-ink-3">Location</dt><dd className="text-g-ink">{cardLocation(card)}</dd></div>
        {card.skills.length > 0 ? <div className="flex gap-2"><dt className="text-g-ink-3">Skills</dt><dd className="text-g-ink">{card.skills.join(" · ")}</dd></div> : null}
        {card.openTo.length > 0 ? <div className="flex gap-2"><dt className="text-g-ink-3">Open to</dt><dd className="text-g-ink">{card.openTo.join(" · ")}</dd></div> : null}
      </dl>
      {card.pitch ? <p className="mt-2 whitespace-pre-wrap break-words text-g-body text-g-ink-2">{card.pitch}</p> : null}
      {sent ? (
        <p role="status" className="mt-3 text-g-meta text-g-ink">Interest sent. The candidate sees only your company and the role.</p>
      ) : (
        <div className="mt-3 grid gap-2">
          <GoalField label="Job link at your company" htmlFor={jobId}>
            <GoalTextInput id={jobId} type="url" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://careers.yourcompany.com/…" value={jobUrl} onChange={event => setJobUrl(event.target.value)} />
          </GoalField>
          <GoalField label="One-line note" htmlFor={noteId}>
            <GoalTextInput id={noteId} type="text" maxLength={300} placeholder="Why this role fits them" value={note} onChange={event => setNote(event.target.value)} />
          </GoalField>
          <div className="flex flex-wrap items-center gap-2">
            <GoalButton size="sm" variant="outline" busy={busy} busyLabel="Sending…" disabledReason={!online ? "Go online to send an interest" : !jobUrl.trim() || !note.trim() ? "Add the job link and a one-line note first" : undefined} onClick={() => { void send(); }}>Send interest</GoalButton>
            <span className="text-g-meta text-g-ink-3">The candidate decides; nothing is promised.</span>
          </div>
          {error ? <p role="alert" className="text-g-meta text-g-ink">{error}</p> : null}
        </div>
      )}
    </li>
  );
}

export function FindCandidatesEntry({ getToken, className = "", available = true }: { getToken: TokenSource; className?: string; available?: boolean }) {
  if (!REFERRER_SEARCH_ENABLED || available !== true) return null;
  return <SignedInFindCandidatesEntry getToken={getToken} className={className} />;
}

/** A count that could not be read is its own state. The descriptive sentence used to stand in for it. */
export const COUNT_UNAVAILABLE = "We could not load the candidate count. Try again.";

function SignedInFindCandidatesEntry({ getToken, className }: { getToken: TokenSource; className: string }) {
  const fetchToken = usePersistFn(getToken);
  const [aggregate, setAggregate] = useState<ReferrerSearchAggregate | null>(null);
  const [countFailed, setCountFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setCountFailed(false);
    // The failure is a state the page shows and the person can retry; it is never swallowed into the
    // fallback sentence, which reads like an answer and left a missing count invisible.
    void fetchReferrerSearchAggregate(fetchToken)
      .then(result => { if (active) setAggregate(result); })
      .catch(() => { if (active) setCountFailed(true); });
    return () => { active = false; };
  }, [fetchToken, attempt]);
  const count = aggregateLine(aggregate);
  return (
    <section aria-labelledby="find-candidates-entry-heading" data-testid="find-candidates-entry" className={`rounded-g-tile border border-g-hairline p-4 ${className}`.trim()}>
      <h2 id="find-candidates-entry-heading" className="text-g-heading text-g-ink">{GOAL_LINE}</h2>
      <p className="mt-2 text-g-meta text-g-ink-2">
        {countFailed ? COUNT_UNAVAILABLE : (count ?? "Opted-in people chose to be found by verified employees at their company. Search by job facts and send interest for a role you can refer for.")}
      </p>
      {countFailed ? (
        <GoalButton className="mt-2" size="sm" variant="outline" onClick={() => { setAttempt(value => value + 1); }}>Try again</GoalButton>
      ) : null}
      <GoalButton className="mt-3" variant="outline" asChild><Link href="/referrer/find-candidates">Find candidates</Link></GoalButton>
    </section>
  );
}

export function FindCandidates() {
  if (!REFERRER_SEARCH_ENABLED) return null;
  return <SignedInFindCandidates />;
}

function SignedInFindCandidates() {
  useGoalPageTitle("findCandidates");
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [cards, setCards] = useState<readonly ReferrerSearchCard[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [aggregate, setAggregate] = useState<ReferrerSearchAggregate | null>(null);
  const [interests, setInterests] = useState<readonly SenderInterest[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // RSEARCH-viewer-freshness: a stale-proof refusal mounts the step-up in place instead of a dead error.
  const [stepUpRequired, setStepUpRequired] = useState(false);
  const [interestsError, setInterestsError] = useState("");
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const signedIn = isLoaded && isSignedIn === true;
  const access = useReferrerAccess();
  const verified = access.status === "verified";
  // REFER-verify-candidates-entry-verdict (D-3701): the server's candidate-search verdict gates this page too.
  // Until it says yes the page searches nothing; an ineligible verified account reads a truthful unavailable
  // state instead of the aggregate route's 403 "Verify your work email" message.
  const [searchVerdict, setSearchVerdict] = useState<"checking" | "available" | "unavailable" | "error">("checking");
  useEffect(() => {
    if (!signedIn || !verified) return;
    let active = true;
    setSearchVerdict("checking");
    void fetchCompanyAccess(fetchToken, { referrerSearch: true }).then(result => {
      if (active) setSearchVerdict(result.referrerSearchAvailable === true ? "available" : "unavailable");
    }).catch(() => { if (active) setSearchVerdict("error"); });
    return () => { active = false; };
  }, [signedIn, verified, fetchToken, reloadKey]);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token = await fetchToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, [fetchToken]);

  useEffect(() => {
    if (!signedIn || !verified || searchVerdict !== "available") return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(AGGREGATE_PATH, { credentials: "include", headers: await authHeaders() });
        const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
        if (!active) return;
        const refusal = searchRefusalOf(response.status, payload);
        if (refusal === "step_up") { notifyWorkEmailCodeRequired(); setStepUpRequired(true); return; }
        if (refusal === "unverified") { setStepUpRequired(false); setError(WORK_EMAIL_UNVERIFIED_SENTENCE); return; }
        if (!response.ok) return;
        const parsed = referrerSearchAggregateSchema.safeParse(payload.aggregate);
        if (parsed.success) setAggregate(parsed.data);
      } catch { /* the count is supplementary; the search shows its own error */ }
    })();
    return () => { active = false; };
  }, [signedIn, verified, searchVerdict, authHeaders, reloadKey]);

  const loadInterests = useCallback(async () => {
    if (!signedIn || !verified || searchVerdict !== "available") return;
    try {
      const response = await fetch(INTERESTS_PATH, { credentials: "include", headers: await authHeaders() });
      const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
      const refusal = searchRefusalOf(response.status, payload);
      if (refusal === "step_up") { notifyWorkEmailCodeRequired(); setStepUpRequired(true); return; }
      if (refusal === "unverified") { setStepUpRequired(false); setError(WORK_EMAIL_UNVERIFIED_SENTENCE); return; }
      if (!response.ok) { setInterestsError(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE); return; }
      const parsed = Array.isArray(payload.interests) ? payload.interests.map(entry => referrerSearchSenderInterestSchema.safeParse(entry)) : [];
      setInterests(parsed.flatMap(result => result.success ? [result.data] : []));
      setInterestsError("");
    } catch { setInterestsError(UNAVAILABLE); }
  }, [signedIn, verified, searchVerdict, authHeaders]);

  useEffect(() => { void loadInterests(); }, [loadInterests, reloadKey]);

  useEffect(() => {
    if (!signedIn || !verified || searchVerdict !== "available") return;
    let active = true;
    setLoading(true); setError(""); setStepUpRequired(false); setCards([]); setNextCursor(null);
    void (async () => {
      try {
        const response = await fetch(`${SEARCH_PATH}?${queryOf(applied, null)}`, { credentials: "include", headers: await authHeaders() });
        const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
        if (!active) return;
        const refusal = searchRefusalOf(response.status, payload);
        if (refusal === "step_up") { notifyWorkEmailCodeRequired(); setStepUpRequired(true); return; }
        if (refusal === "unverified") { setStepUpRequired(false); setError(WORK_EMAIL_UNVERIFIED_SENTENCE); return; }
        if (!response.ok) { setError(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE); return; }
        const parsed = referrerSearchResultsSchema.safeParse({ cards: payload.cards, nextCursor: payload.nextCursor ?? null });
        if (!parsed.success) { setError(UNAVAILABLE); return; }
        setCards(parsed.data.cards);
        setNextCursor(parsed.data.nextCursor);
        const agg = referrerSearchAggregateSchema.safeParse(payload.aggregate);
        if (agg.success) setAggregate(agg.data);
      } catch { if (active) setError(online ? UNAVAILABLE : "You're offline. Connect to find candidates."); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [signedIn, verified, searchVerdict, applied, authHeaders, reloadKey, online]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`${SEARCH_PATH}?${queryOf(applied, nextCursor)}`, { credentials: "include", headers: await authHeaders() });
      const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
      const refusal = searchRefusalOf(response.status, payload);
      if (refusal === "step_up") { notifyWorkEmailCodeRequired(); setStepUpRequired(true); return; }
      if (refusal === "unverified") { setStepUpRequired(false); setError(WORK_EMAIL_UNVERIFIED_SENTENCE); return; }
      if (!response.ok) { setError(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE); return; }
      const parsed = referrerSearchResultsSchema.safeParse({ cards: payload.cards, nextCursor: payload.nextCursor ?? null });
      if (!parsed.success) { setError(UNAVAILABLE); return; }
      setCards(current => [...current, ...parsed.data.cards]);
      setNextCursor(parsed.data.nextCursor);
    } catch { setError(online ? UNAVAILABLE : "You're offline. Connect to load more candidates."); }
    finally { setLoadingMore(false); }
  };

  const withdraw = async (interestRef: string) => {
    if (withdrawing) return;
    setWithdrawing(interestRef);
    try {
      const response = await fetch(withdrawPath(interestRef), {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ idempotencyKey: newOperationId() }),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, UNAVAILABLE);
      const refusal = searchRefusalOf(response.status, payload);
      if (refusal === "step_up") { notifyWorkEmailCodeRequired(); setStepUpRequired(true); return; }
      if (refusal === "unverified") { setStepUpRequired(false); setError(WORK_EMAIL_UNVERIFIED_SENTENCE); return; }
      if (!response.ok) { setInterestsError(typeof payload.error === "string" && payload.error ? payload.error : UNAVAILABLE); return; }
      await loadInterests();
    } catch { setInterestsError(online ? UNAVAILABLE : "You're offline. Connect to withdraw."); }
    finally { setWithdrawing(null); }
  };

  const aggregateText = useMemo(() => aggregateLine(aggregate), [aggregate]);
  const filterId = useId();

  if (!isLoaded) return <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div>;
  if (!signedIn) {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalNextStep reason="Sign in with your work email to find opted-in candidates at your company."><GoalButton variant="primary" asChild><Link href={referDoorHref("/referrer/find-candidates")}>Sign in</Link></GoalButton></GoalNextStep></div>
      </div>
    );
  }
  if (access.status === "checking") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div>
      </div>
    );
  }
  if (access.status === "error") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalErrorState title="We couldn’t check your work-email verification." body={access.error.message || "Check your connection and try again."} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} /></div>
      </div>
    );
  }
  if (access.status === "code_required") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalWorkEmailStepUp access={access.access} /></div>
      </div>
    );
  }
  if (access.status !== "verified") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalNextStep reason="Verify your work email to find opted-in candidates at your company."><GoalButton variant="primary" asChild><Link href={`/verify?returnTo=${encodeURIComponent("/referrer/find-candidates")}`}>Verify your work email</Link></GoalButton></GoalNextStep></div>
      </div>
    );
  }
  // REFER-verify-candidates-entry-verdict (D-3701): the server's candidate-search verdict, read before any search.
  if (searchVerdict === "checking") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div>
      </div>
    );
  }
  if (searchVerdict === "unavailable") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalEmptyState className="px-0" title="Candidate search is available for verified employees at listed companies." body="This account does not have access to candidate search." /></div>
      </div>
    );
  }
  if (searchVerdict === "error") {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <div className="mt-6"><GoalErrorState title="We couldn’t load candidates" body={online ? UNAVAILABLE : "You're offline. Connect to find candidates."} retry={{ label: "Try again", onClick: () => setReloadKey(key => key + 1) }} /></div>
      </div>
    );
  }

  // RSEARCH-viewer-freshness: the person is eligible and their proof is stale. The search opens on this page
  // once the code lands, so the step-up replaces the surface rather than sitting beside a dead error.
  if (stepUpRequired) {
    return (
      <div data-skipwait-screen="find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6">
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">Confirm your work email with a code and the candidate search opens here.</p>
        <div className="mt-6"><GoalWorkEmailStepUp access={access.access} /></div>
      </div>
    );
  }

  return (
    <div data-skipwait-screen="find-candidates" data-testid="goal-find-candidates" className="g-scope mx-auto w-full max-w-2xl px-4 py-6 gdesk:px-5">
      <header>
        <h1 className="text-g-display text-g-ink">{GOAL_LINE}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">People who chose to be found by verified employees. Cards show job facts only: no name, photo, email, current employer or resume. Free text can still identify someone. Searching is private; candidates never see who viewed them.</p>
        {aggregateText ? <p data-testid="candidate-aggregate" className="mt-2 text-g-label text-g-ink">{aggregateText}</p> : null}
      </header>

      <form className="mt-6 grid gap-3 border-t border-g-hairline pt-4" onSubmit={event => { event.preventDefault(); setApplied({ ...draft }); }}>
        <h2 id={filterId} className="text-g-heading text-g-ink">Filters</h2>
        <div className="grid gap-3 gdesk:grid-cols-2">
          <GoalField label="Role or title" htmlFor={`${filterId}-role`}><GoalTextInput id={`${filterId}-role`} type="search" value={draft.role} onChange={event => setDraft({ ...draft, role: event.target.value })} /></GoalField>
          <GoalField label="Job function" htmlFor={`${filterId}-function`}>
            <select id={`${filterId}-function`} value={draft.jobFunction} onChange={event => setDraft({ ...draft, jobFunction: event.target.value })} className="h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12">
              <option value="">Any function</option>
              {JOB_FUNCTIONS.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </GoalField>
          <GoalField label="Level" htmlFor={`${filterId}-level`}>
            <select id={`${filterId}-level`} value={draft.levelBand} onChange={event => setDraft({ ...draft, levelBand: event.target.value })} className="h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12">
              <option value="">Any level</option>
              {REFERRAL_LEVELS.map(value => <option key={value} value={value}>{LEVEL_LABELS[value]}</option>)}
            </select>
          </GoalField>
          <GoalField label="Skills (comma separated)" htmlFor={`${filterId}-skills`}><GoalTextInput id={`${filterId}-skills`} type="text" value={draft.skills} onChange={event => setDraft({ ...draft, skills: event.target.value })} /></GoalField>
          <GoalField label="Minimum years" htmlFor={`${filterId}-min`}><GoalTextInput id={`${filterId}-min`} type="number" min={0} max={80} value={draft.minYears} onChange={event => setDraft({ ...draft, minYears: event.target.value })} /></GoalField>
          <GoalField label="Maximum years" htmlFor={`${filterId}-max`}><GoalTextInput id={`${filterId}-max`} type="number" min={0} max={80} value={draft.maxYears} onChange={event => setDraft({ ...draft, maxYears: event.target.value })} /></GoalField>
          <GoalField label="Location" htmlFor={`${filterId}-loc`}>
            <select id={`${filterId}-loc`} value={draft.locationKind} onChange={event => setDraft({ ...draft, locationKind: event.target.value })} className="h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12">
              <option value="">Any location</option>
              <option value="remote">Remote</option>
              <option value="place">A place</option>
            </select>
          </GoalField>
          {draft.locationKind === "place" ? <GoalField label="Place" htmlFor={`${filterId}-place`}><GoalTextInput id={`${filterId}-place`} type="text" value={draft.locationLabel} onChange={event => setDraft({ ...draft, locationLabel: event.target.value })} /></GoalField> : null}
          <GoalField label="Maximum notice period (days)" htmlFor={`${filterId}-notice`}><GoalTextInput id={`${filterId}-notice`} type="number" min={0} max={365} value={draft.maxNotice} onChange={event => setDraft({ ...draft, maxNotice: event.target.value })} /></GoalField>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GoalButton type="submit" variant="primary" disabledReason={!online ? "Go online to search" : undefined}>Search candidates</GoalButton>
          <GoalButton type="button" variant="ghost" onClick={() => { setDraft(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); }}>Clear filters</GoalButton>
        </div>
      </form>

      <section aria-labelledby={`${filterId}-results`} className="mt-6 border-t border-g-hairline pt-4">
        <h2 id={`${filterId}-results`} className="text-g-heading text-g-ink">Candidates</h2>
        {loading ? <div className="mt-3"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div> : null}
        {error && !loading ? <div className="mt-3"><GoalErrorState title="We couldn’t load candidates" body={error} retry={{ label: "Try again", onClick: () => setReloadKey(key => key + 1) }} /></div> : null}
        {!loading && !error && cards.length === 0 ? (
          <GoalEmptyState className="mt-3 px-0" title="No opted-in candidates match these filters yet." body="Only people who chose to be found appear here. Try fewer filters." />
        ) : null}
        {!loading && cards.length > 0 ? (
          <ul aria-label="Anonymous candidate cards" className="mt-2">
            {cards.map(card => <CardItem key={card.cardRef} card={card} onSent={() => { void loadInterests(); }} />)}
          </ul>
        ) : null}
        {nextCursor && !loading ? <GoalButton variant="outline" className="mt-3" busy={loadingMore} busyLabel="Loading more…" disabledReason={!online ? "Go online to load more candidates" : undefined} onClick={() => { void loadMore(); }}>Load more candidates</GoalButton> : null}
      </section>

      <section aria-labelledby={`${filterId}-sent`} className="mt-8 border-t border-g-hairline pt-4">
        <h2 id={`${filterId}-sent`} className="text-g-heading text-g-ink">Interests you sent</h2>
        {interestsError ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{interestsError}</p> : null}
        {interests.length === 0 ? <p className="mt-2 text-g-meta text-g-ink-2">No interests sent yet. Sending an interest is free and promises nothing; the candidate decides.</p> : (
          <ul aria-label="Sent interests" className="mt-2">
            {interests.map(interest => (
              <li key={interest.interestRef} className="flex flex-wrap items-center justify-between gap-2 border-b border-g-hairline py-3">
                <span className="text-g-label text-g-ink">{STATE_LABELS[interest.state]}</span>
                <span className="flex items-center gap-3">
                  {interest.state === "accepted" && interest.referralRequestId ? <Link href={`/conversation/${interest.referralRequestId}`} className="max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center text-g-meta text-g-ink underline underline-offset-[3px]">Open the referral request</Link> : null}
                  {interest.state === "sent" ? <GoalButton size="sm" variant="ghost" busy={withdrawing === interest.interestRef} busyLabel="Withdrawing…" disabledReason={!online ? "Go online to withdraw" : undefined} onClick={() => { void withdraw(interest.interestRef); }}>Withdraw interest</GoalButton> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-g-meta text-g-ink-3">At most {REFERRER_SEARCH_LIMITS.interestsPerDay} interests a day, one live interest per candidate, and an unanswered interest expires after {REFERRER_SEARCH_LIMITS.interestDays} days.</p>
      </section>
    </div>
  );
}

export default FindCandidates;
