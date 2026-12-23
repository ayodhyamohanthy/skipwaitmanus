// RSEARCH-seeker-ui (D-460/D-475): the seeker's explicit opt-in, approved profile
// snapshot and company exclusions. Off by default; every save sends the real shared
// visibility contract and the exact card preview is shown before turning it on.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GoalButton, GoalErrorState, GoalField, GoalFieldError, GoalTextInput } from "@/components/goal";
import { JOB_FUNCTIONS } from "@shared/jobFunctions";
import { LEVEL_DISPLAY_NAME, REFERRAL_LEVELS } from "@shared/planFamily";
import { REFERRER_SEARCH_POLICY_VERSION, REFERRER_SEARCH_LIMITS } from "@shared/referrerSearch";
import {
  COMPANY_SEARCH_ERROR, FIND_ME_LOAD_ERROR, FIND_ME_SAVE_ERROR, OFFLINE_ACTION,
  fetchReferrerSearchPresence, fetchReferrerSearchVisibility, saveReferrerSearchVisibility, searchReferrerSearchCompanies,
  newIdempotencyKey, type ReferrerSearchCompany, type TokenSource,
} from "./referrerSearchApi";
import { EMPTY_PROFILE_DRAFT, buildVisibilityInput, draftFromProfile, snapshotLines, type ProfileDraft } from "./referrerSearchModel";

const SELECT = "min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink";
const TEXTAREA = "min-h-24 w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink";
const messageOf = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback;
const displayName = (slug: string) => slug.replace(/[-_]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());

/** PULL-standing-ask: the position, in the person's own words, above the switch that turns it on. */
export const POSITION_LINE = "I want to be referred into these companies";
export const POSITION_CONSEQUENCE = "Verified employees at these companies can find you. Nobody else can.";
export const POSITION_NOT_A_REFERRAL = "Being found is not a referral. A verified employee still chooses whether to send you an interest for a role.";
export const POSITION_WIDER_RULE_NOTICE = "You chose to be findable by any company. Choose the companies you want to be found by.";
export const POSITION_EMPTY_CHOICE = "Choose at least one company to be findable. Until you do, nobody can find you.";
export const PRESENCE_PRESENT = "A verified employee works here.";
export const PRESENCE_NONE = "No verified employee here yet, so nobody can find you at this company.";

type Exclusion = { slug: string; name: string };
export type FindMeOptInProps = { getToken: TokenSource; online: boolean };

export function FindMeOptIn({ getToken, online }: FindMeOptInProps) {
  const queryClient = useQueryClient();
  const visibilityKey = ["referrer-search", "visibility"] as const;
  const visibilityQuery = useQuery({ queryKey: visibilityKey, queryFn: () => fetchReferrerSearchVisibility(getToken), retry: false, refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_PROFILE_DRAFT);
  const [consent, setConsent] = useState(false);
  const [chosen, setChosen] = useState<Exclusion[]>([]);
  const [excluded, setExcluded] = useState<Exclusion[]>([]);
  const [actionKey, setActionKey] = useState(newIdempotencyKey);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [companyTerm, setCompanyTerm] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    const view = visibilityQuery.data?.visibility;
    if (!view) return;
    const key = `${view.consent}:${view.effectiveAt ?? "never"}:${view.policyVersion ?? "none"}`;
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    setConsent(view.consent);
    setDraft(draftFromProfile(view.profile));
    // A payload cached before the allowlist shipped carries no chosen list; it reads as no choices
    // rather than crashing the settings page mid-deploy.
    setChosen((view.chosenCompanySlugs ?? []).map(slug => ({ slug, name: displayName(slug) })));
    setExcluded(view.excludedCompanySlugs.map(slug => ({ slug, name: displayName(slug) })));
    setDirty(false);
    setSaveError("");
  }, [visibilityQuery.data]);

  useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(companyTerm.trim()), 250);
    return () => clearTimeout(timer);
  }, [companyTerm]);

  const companySearch = useQuery({
    queryKey: ["referrer-search", "company-search", searchTerm],
    queryFn: ({ signal }) => searchReferrerSearchCompanies(searchTerm, signal),
    enabled: online && searchTerm.length >= 2,
    retry: false,
    staleTime: 30_000,
  });

  const save = useMutation({
    mutationFn: (input: Parameters<typeof saveReferrerSearchVisibility>[0]) => saveReferrerSearchVisibility(input, getToken),
    onSuccess: result => {
      setConsent(result.consent);
      setDirty(false);
      setSaveError("");
      setActionKey(newIdempotencyKey());
      setNotice(result.consent ? "You’re visible to verified employees at the companies you chose. Nobody else can find you. You can turn this off any time." : "You’re hidden from verified employees. You can turn this on again any time.");
      void queryClient.invalidateQueries({ queryKey: visibilityKey });
    },
    onError: reason => setSaveError(messageOf(reason, FIND_ME_SAVE_ERROR)),
  });

  const slugList = useMemo(() => excluded.map(item => item.slug), [excluded]);
  const chosenSlugs = useMemo(() => chosen.map(item => item.slug), [chosen]);

  // One honest fact per chosen row: does a verified employee exist there today. Public booleans only.
  const presenceQuery = useQuery({
    queryKey: ["referrer-search", "presence", chosenSlugs.join(",")],
    queryFn: ({ signal }) => fetchReferrerSearchPresence(chosenSlugs, signal),
    enabled: online && chosenSlugs.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const presenceOf = (slug: string) => presenceQuery.data?.find(row => row.slug === slug)?.present;

  function edit(change: (current: ProfileDraft) => ProfileDraft) {
    setDraft(change);
    setDirty(true);
    setNotice("");
    setSaveError("");
    setActionKey(newIdempotencyKey());
  }
  function toggle(next: boolean) {
    if (!online) { setSaveError(OFFLINE_ACTION); return; }
    if (save.isPending) return;
    setNotice("");
    setSaveError("");
    if (next && chosen.length === 0) { setSaveError(POSITION_EMPTY_CHOICE); return; }
    const built = buildVisibilityInput(draft, chosenSlugs, slugList, actionKey, next);
    if (!built.ok) { setSaveError(built.error); return; }
    save.mutate(built.input);
  }
  function saveChanges() {
    if (!online) { setSaveError(OFFLINE_ACTION); return; }
    if (chosen.length === 0) { setSaveError(POSITION_EMPTY_CHOICE); return; }
    const built = buildVisibilityInput(draft, chosenSlugs, slugList, actionKey, true);
    if (!built.ok) { setSaveError(built.error); return; }
    save.mutate(built.input);
  }
  function addExclusion(company: ReferrerSearchCompany) {
    if (excluded.some(item => item.slug === company.slug)) return;
    if (excluded.length >= 100) { setSaveError("You can exclude up to 100 companies."); return; }
    setExcluded(current => [...current, { slug: company.slug, name: company.name }]);
    setDirty(true);
    setSaveError("");
    setNotice("");
    setActionKey(newIdempotencyKey());
    setCompanyTerm("");
  }
  function addChosen(company: ReferrerSearchCompany) {
    if (chosen.some(item => item.slug === company.slug)) return;
    if (chosen.length >= REFERRER_SEARCH_LIMITS.chosenCompanies) { setSaveError(`You can choose up to ${REFERRER_SEARCH_LIMITS.chosenCompanies} companies.`); return; }
    // A company cannot be both chosen and excluded: the exclusion always wins, so adding it here
    // removes it there rather than storing a pair that can never be honoured.
    setExcluded(current => current.filter(item => item.slug !== company.slug));
    setChosen(current => [...current, { slug: company.slug, name: company.name }]);
    setDirty(true);
    setSaveError("");
    setNotice("");
    setActionKey(newIdempotencyKey());
    setCompanyTerm("");
  }
  function removeChosen(slug: string) {
    setChosen(current => current.filter(item => item.slug !== slug));
    setDirty(true);
    setSaveError("");
    setNotice("");
    setActionKey(newIdempotencyKey());
  }
  function removeExclusion(slug: string) {
    setExcluded(current => current.filter(item => item.slug !== slug));
    setDirty(true);
    setSaveError("");
    setNotice("");
    setActionKey(newIdempotencyKey());
  }

  // An opt-in made under v1 was "findable by any company". Say so, and make choosing the first step.
  const widerRuleNotice = visibilityQuery.data?.visibility.policyVersion === "referrer-search-v1" && chosen.length === 0;
  const snapshot = snapshotLines(draft);
  const pending = save.isPending;
  const offline = !online;

  if (visibilityQuery.isPending) return <p role="status" className="mt-4 text-g-meta text-g-ink-3">Loading your find-me settings…</p>;
  if (visibilityQuery.isError) {
    return (
      <GoalErrorState
        className="mt-4 px-0" title={FIND_ME_LOAD_ERROR} body="Nothing was changed."
        retry={{ label: visibilityQuery.isFetching ? "Trying again…" : "Try again", onClick: () => { void visibilityQuery.refetch(); } }}
      />
    );
  }

  return (
    <div className="mt-4" data-testid="find-me-opt-in">
      {/* PULL-standing-ask (owner, 23 Dec 2026): the seeker meets a position they take, not a
          permission they grant. The switch underneath is how it is turned on. */}
      <h3 className="text-g-heading text-g-ink" data-testid="find-me-position">{POSITION_LINE}</h3>
      <p className="mt-2 text-g-body text-g-ink-2">{POSITION_CONSEQUENCE}</p>
      <p className="mt-1 text-g-meta text-g-ink-3">{POSITION_NOT_A_REFERRAL}</p>
      {widerRuleNotice ? (
        <p role="status" className="mt-3 border-l-2 border-g-ink pl-3 text-g-meta text-g-ink">{POSITION_WIDER_RULE_NOTICE}</p>
      ) : null}
      <div className="mt-4 flex min-h-14 items-center justify-between gap-4 border-b border-g-hairline py-3">
        <span className="min-w-0">
          <strong className="block text-g-label text-g-ink">Let verified employees find me</strong>
          <small className="block text-g-meta text-g-ink-3">Off by default. You stay hidden from your current employer, from companies you did not choose, and from any company you exclude.</small>
        </span>
        <button
          type="button" role="switch" aria-checked={consent} aria-label="Let verified employees find me"
          aria-disabled={pending || offline ? "true" : undefined}
          onClick={() => { if (!pending) toggle(!consent); }}
          className="flex min-h-12 shrink-0 items-center justify-end gap-3"
        >
          {offline ? <span className="text-g-meta text-g-ink-3">Reconnect to change</span> : null}
          <span className="text-g-meta text-g-ink-3">{consent ? "On" : "Off"}</span>
          <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-100 ${consent ? "bg-g-ink" : "bg-g-hairline"}${pending || offline ? " opacity-50" : ""}`}>
            <i className={`absolute top-0.5 block size-4 rounded-full bg-g-surface transition-all duration-100 ${consent ? "left-[18px]" : "left-0.5"}`} />
          </span>
        </button>
      </div>
      <p className="mt-3 text-g-meta text-g-ink-2">
        Eligible verified employees can find the job-profile details you approve and send you an interest for a role at their company. Searching is invisible to you. Nothing is sent or charged until you accept an interest and confirm the cost.
      </p>

      <div className="mt-4 grid gap-4">
        <GoalField label="Role you want" htmlFor="find-me-role" help="Required. For example: Product Designer.">
          <GoalTextInput id="find-me-role" value={draft.role} maxLength={300} onChange={event => edit(current => ({ ...current, role: event.target.value }))} />
        </GoalField>
        <div className="grid gap-4 gdesk:grid-cols-2">
          <GoalField label="Job function (matching only)" htmlFor="find-me-function" help="Not shown on your card.">
            <select id="find-me-function" className={SELECT} value={draft.jobFunction} onChange={event => edit(current => ({ ...current, jobFunction: event.target.value }))}>
              <option value="">Not specified</option>
              {JOB_FUNCTIONS.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </GoalField>
          <GoalField label="Level" htmlFor="find-me-level">
            <select id="find-me-level" className={SELECT} value={draft.levelBand} onChange={event => edit(current => ({ ...current, levelBand: event.target.value }))}>
              <option value="">Not specified</option>
              {REFERRAL_LEVELS.map(item => <option key={item} value={item}>{LEVEL_DISPLAY_NAME[item]}</option>)}
            </select>
          </GoalField>
          <GoalField label="Years of experience" htmlFor="find-me-years">
            <GoalTextInput id="find-me-years" type="number" min={0} max={80} step="0.5" inputMode="decimal" value={draft.yearsExperience} onChange={event => edit(current => ({ ...current, yearsExperience: event.target.value }))} />
          </GoalField>
          <GoalField label="Notice period in days (matching only)" htmlFor="find-me-notice" help="Not shown on your card.">
            <GoalTextInput id="find-me-notice" type="number" min={0} max={365} step="1" inputMode="numeric" value={draft.noticePeriodDays} onChange={event => edit(current => ({ ...current, noticePeriodDays: event.target.value }))} />
          </GoalField>
        </div>
        <GoalField label="Skills" htmlFor="find-me-skills" help="Separate skills with commas.">
          <GoalTextInput id="find-me-skills" value={draft.skills} onChange={event => edit(current => ({ ...current, skills: event.target.value }))} />
        </GoalField>
        <div className="grid gap-4 gdesk:grid-cols-2">
          <GoalField label="Location" htmlFor="find-me-location">
            <select id="find-me-location" className={SELECT} value={draft.locationKind} onChange={event => edit(current => ({ ...current, locationKind: event.target.value as ProfileDraft["locationKind"] }))}>
              <option value="none">Not specified</option>
              <option value="remote">Remote</option>
              <option value="place">A city or region</option>
            </select>
          </GoalField>
          {draft.locationKind === "place" ? (
            <GoalField label="City or region" htmlFor="find-me-location-label">
              <GoalTextInput id="find-me-location-label" maxLength={120} value={draft.locationLabel} onChange={event => edit(current => ({ ...current, locationLabel: event.target.value }))} />
            </GoalField>
          ) : null}
        </div>
        <GoalField label="Roles you are open to" htmlFor="find-me-open-to" help="Separate roles with commas.">
          <GoalTextInput id="find-me-open-to" value={draft.openTo} onChange={event => edit(current => ({ ...current, openTo: event.target.value }))} />
        </GoalField>
        <GoalField label="Short pitch (optional)" htmlFor="find-me-pitch" help="Information you write here may still identify you; leave out contact details.">
          <textarea id="find-me-pitch" className={TEXTAREA} maxLength={600} rows={3} value={draft.pitch} onChange={event => edit(current => ({ ...current, pitch: event.target.value }))} />
        </GoalField>
      </div>

      <div className="mt-5">
        <h4 className="text-g-label font-semibold text-g-ink">What verified employees can see</h4>
        <dl className="mt-2 border border-g-hairline p-3 text-g-meta text-g-ink-2">
          {snapshot.map(line => <div key={line.label}><dt className="inline font-semibold text-g-ink">{line.label}: </dt><dd className="inline">{line.value}</dd></div>)}
        </dl>
        <p className="mt-2 text-g-meta text-g-ink-3">Never shown: your name, photo, email, current employer or resume. Job function and notice period are used for matching only. Information you write in free text may still identify you, so leave out contact details.</p>
      </div>

      <fieldset className="mt-5" data-testid="find-me-chosen">
        <legend className="text-g-label font-semibold text-g-ink">Companies you want to be referred into</legend>
        <p className="mt-1 text-g-meta text-g-ink-2">{POSITION_CONSEQUENCE}</p>
        <label htmlFor="find-me-company-search" className="mt-3 block text-g-label text-g-ink">Search companies</label>
        <GoalTextInput id="find-me-company-search" type="search" maxLength={80} value={companyTerm} disabled={offline} onChange={event => setCompanyTerm(event.target.value)} placeholder="Company name" />
        {companySearch.isError && searchTerm ? <GoalFieldError role="alert">{COMPANY_SEARCH_ERROR}</GoalFieldError> : null}
        {companySearch.isFetching && searchTerm ? <p role="status" className="mt-2 text-g-meta text-g-ink-3">Searching companies…</p> : null}
        {companySearch.data && companySearch.data.length > 0 ? (
          <ul className="mt-2 grid gap-2">
            {companySearch.data.filter(company => !chosen.some(item => item.slug === company.slug)).map(company => (
              <li key={company.slug} className="flex min-h-11 items-center justify-between gap-3 border-b border-g-hairline py-2 last:border-0">
                <span className="min-w-0 text-g-label text-g-ink">{company.name}</span>
                <span className="flex items-center gap-2">
                  <GoalButton size="sm" variant="outline" onClick={() => addChosen(company)}>Choose {company.name}</GoalButton>
                  <GoalButton size="sm" variant="ghost" onClick={() => addExclusion(company)}>Exclude</GoalButton>
                </span>
              </li>
            ))}
          </ul>
        ) : searchTerm.length >= 2 && companySearch.isSuccess && companySearch.data.length === 0 ? (
          <p className="mt-2 text-g-meta text-g-ink-2">No listed company matches that name.</p>
        ) : null}
        {chosen.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">{POSITION_EMPTY_CHOICE}</p> : (
          <ul className="mt-3" data-testid="find-me-chosen-list">
            {chosen.map(item => {
              const present = presenceOf(item.slug);
              return (
                <li key={item.slug} className="flex min-h-12 items-center justify-between gap-3 border-b border-g-hairline last:border-0">
                  <span className="min-w-0">
                    <span className="block text-g-label text-g-ink">{item.name}</span>
                    <small className="block text-g-meta text-g-ink-3" data-testid={`find-me-presence-${item.slug}`}>
                      {present === undefined ? "Checking who works here…" : present ? PRESENCE_PRESENT : PRESENCE_NONE}
                    </small>
                  </span>
                  <GoalButton size="sm" variant="ghost" disabledReason={offline ? "Reconnect to change your companies." : undefined} onClick={() => removeChosen(item.slug)}>Remove {item.name}</GoalButton>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <fieldset className="mt-5">
        <legend className="text-g-label font-semibold text-g-ink">Companies you exclude</legend>
        <p className="mt-1 text-g-meta text-g-ink-2">Excluded companies never see your card. You are always hidden from employers linked to your verified work emails.</p>
        <p className="mt-3 text-g-meta text-g-ink-3">Use the search above and choose Exclude. A company you exclude never sees your card.</p>
        {excluded.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">You haven’t excluded any companies.</p> : (
          <ul className="mt-3">
            {excluded.map(item => (
              <li key={item.slug} className="flex min-h-12 items-center justify-between gap-3 border-b border-g-hairline last:border-0">
                <span className="min-w-0 text-g-label text-g-ink">{item.name}</span>
                <GoalButton size="sm" variant="ghost" disabledReason={offline ? "Reconnect to change your exclusions." : undefined} onClick={() => removeExclusion(item.slug)}>Remove {item.name}</GoalButton>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      {notice ? <p role="status" className="mt-4 text-g-meta text-g-ink">{notice}</p> : null}
      {saveError ? <GoalFieldError role="alert">{saveError}</GoalFieldError> : null}
      {consent && dirty ? (
        <GoalButton className="mt-4" variant="outline" busy={pending} busyLabel="Saving…" disabledReason={offline ? OFFLINE_ACTION : undefined} onClick={saveChanges}>Save changes</GoalButton>
      ) : null}
      {!consent ? (
        <p className="mt-4 text-g-meta text-g-ink-3">Review what verified employees can see, then turn the switch on. At least {REFERRER_SEARCH_LIMITS.aggregateMinPeople} people must match before a referrer sees a count; your card never shows your identity.</p>
      ) : null}
    </div>
  );
}
