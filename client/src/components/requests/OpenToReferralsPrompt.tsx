// OPEN-seeker-optin (D-425, D-471): the seeker opts in explicitly after a sent request or in
// settings, chooses up to 5 directory companies and 10 open roles each, previews the exact
// ceiling card ("The most a verified employee at <Company> can see") and grants consent only
// after that preview. The consent box starts unticked and disabled and unticks when the
// selection changes. The switch ships off: no fetch, no UI.
import * as Dialog from "@radix-ui/react-dialog";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { GoalButton, GoalErrorState, GoalFieldError, useOnlineStatus } from "@/components/goal";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
type TokenSource = () => Promise<string | null | undefined>;
import { readApiJson } from "@/lib/apiResponse";
import { JOB_FUNCTIONS } from "@shared/jobFunctions";
import { REFERRAL_LEVELS } from "@shared/planFamily";
import {
  openReferralOptionsSchema, openReferralPreviewSchema, openReferralSeekerStateSchema,
  type OpenReferralOptions, type OpenReferralPreview, type OpenReferralPreviewInput,
  type OpenReferralSeekerState,
} from "@shared/openReferralSeeker";
import { OPEN_REFERRAL_LIMITS, OPEN_REFERRAL_POLICY_VERSION, OPEN_TO_REFERRALS_ENABLED } from "@shared/openToReferrals";
import { openReferralCountries, openReferralCountryName } from "./OpenToReferralsCountries";
import { completeOpenReferralPreview, openReferralSelectionBody } from "./OpenToReferralsModel";
import { timeoutSignal } from "@/lib/abortSignals";

const STATE_PATH = "/api/open-referrals/seeker/state";
const OPTIONS_PATH = "/api/open-referrals/seeker/options";
const PREVIEW_PATH = "/api/open-referrals/seeker/preview";
const CONSENT_PATH = "/api/open-referrals/seeker/consent";
const UNREACHABLE = "We could not reach SkipWait. Your choices stay here; check your connection and try again.";
const PREVIEW_FALLBACK = "We could not preview your card. Your choices stay here; try again.";
const SAVE_FALLBACK = "We could not turn this on. Your choices stay here; try again.";
const LEVEL_LABELS: Record<(typeof REFERRAL_LEVELS)[number], string> = {
  early: "Early career", mid: "Mid-level", senior: "Senior", executive: "Executive",
};
const SELECT_CLASS = "min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink";

function newIdempotencyKey(): string {
  const cryptoRef = typeof globalThis === "undefined" ? undefined : globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === "function") return cryptoRef.randomUUID();
  if (cryptoRef && typeof cryptoRef.getRandomValues === "function") {
    const bytes = cryptoRef.getRandomValues(new Uint8Array(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error("A secure random generator is unavailable");
}

async function authHeaders(fetchToken: TokenSource, json: boolean): Promise<Record<string, string>> {
  const token = await fetchToken();
  return { ...(json ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function fetchSeekerState(fetchToken: TokenSource): Promise<OpenReferralSeekerState> {
  const response = await fetch(STATE_PATH, { credentials: "include", headers: await authHeaders(fetchToken, false) });
  if (!response.ok) throw new Error("Open to referrals is unavailable right now.");
  const parsed = openReferralSeekerStateSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Open to referrals is unavailable right now.");
  return parsed.data;
}

async function fetchOptions(companySlug: string | undefined, page: number, fetchToken: TokenSource): Promise<OpenReferralOptions> {
  const query = new URLSearchParams();
  if (companySlug) query.set("companySlug", companySlug);
  if (page > 0) query.set("page", String(page));
  const suffix = query.toString();
  const response = await fetch(`${OPTIONS_PATH}${suffix ? `?${suffix}` : ""}`, {
    credentials: "include", headers: await authHeaders(fetchToken, false),
  });
  if (!response.ok) throw new Error("We could not load companies and roles.");
  const parsed = openReferralOptionsSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("We could not load companies and roles.");
  return parsed.data;
}

class OpenReferralRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); this.name = "OpenReferralRequestError"; }
}

async function postOpenReferral<T>(path: string, body: unknown, fetchToken: TokenSource, fallback: string, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST", credentials: "include", headers: await authHeaders(fetchToken, true),
      body: JSON.stringify(body), signal: timeoutSignal(30_000),
    });
  } catch {
    throw new Error(UNREACHABLE);
  }
  let payload: Record<string, unknown>;
  try {
    payload = await readApiJson<Record<string, unknown>>(response, fallback);
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok) throw new OpenReferralRequestError(typeof payload.error === "string" && payload.error ? payload.error : fallback, typeof payload.code === "string" ? payload.code : undefined);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

function preferenceLabel(preference: OpenReferralPreviewInput["profile"]["preference"]): string {
  return preference.kind === "remote" ? "Remote" : openReferralCountryName(preference.countryCode);
}

function SelectionSummary({ state }: { state: OpenReferralSeekerState }) {
  if (!state.consent) return null;
  return (
    <div className="mt-3 text-g-meta text-g-ink-2">
      <p>{state.profile.jobFunction} · {LEVEL_LABELS[state.profile.levelBand]} · {preferenceLabel(state.profile.preference)}</p>
      <ul className="mt-1">
        {state.targets.map(target => (
          <li key={target.companySlug}>{target.companySlug} · {target.roleIds.length} {target.roleIds.length === 1 ? "role" : "roles"}</li>
        ))}
      </ul>
    </div>
  );
}

type CompanyRolesProps = {
  slug: string;
  selectedRoleIds: readonly number[];
  onToggle(roleId: number): void;
  fetchToken: TokenSource;
  initialPage?: OpenReferralOptions;
  disabled: boolean;
};

function CompanyRoles({ slug, selectedRoleIds, onToggle, fetchToken, initialPage, disabled }: CompanyRolesProps) {
  const queryClient = useQueryClient();
  const [pages, setPages] = useState(1);
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, page) => ({
      queryKey: ["open-referrals", "roles", slug, page] as const,
      queryFn: () => fetchOptions(slug, page, fetchToken),
      retry: false,
      ...(page === 0 && initialPage ? { initialData: initialPage } : {}),
    })),
  });
  const loading = results.some(result => result.isPending);
  const failed = results.find(result => result.isError);
  const roles = results.flatMap(result => result.data?.roles ?? []);
  const last = results[results.length - 1];
  const hasMore = last?.data?.hasMore ?? false;
  const notice = selectedRoleIds.length >= OPEN_REFERRAL_LIMITS.rolesPerCompany
    ? `You can choose up to ${OPEN_REFERRAL_LIMITS.rolesPerCompany} roles at this company.`
    : null;
  if (loading && roles.length === 0) return <p role="status" className="text-g-meta text-g-ink-3">Loading roles…</p>;
  if (failed && roles.length === 0) {
    return (
      <div className="grid gap-2">
        <GoalFieldError role="alert">We could not load the roles at this company.</GoalFieldError>
        <GoalButton size="sm" variant="outline" onClick={() => { void queryClient.invalidateQueries({ queryKey: ["open-referrals", "roles", slug] }); }}>Try again</GoalButton>
      </div>
    );
  }
  if (roles.length === 0) return <p className="text-g-meta text-g-ink-2">No open roles at this company right now.</p>;
  return (
    <div className="grid gap-2">
      <fieldset>
        <legend className="text-g-label text-g-ink">Roles (choose up to {OPEN_REFERRAL_LIMITS.rolesPerCompany})</legend>
        <div className="mt-2 grid gap-1">
          {roles.map(role => {
            const selected = selectedRoleIds.includes(role.id);
            return (
              <label key={role.id} className="flex min-h-11 items-center gap-2 rounded-g-control border border-g-hairline px-3 text-g-label text-g-ink">
                <input type="checkbox" className="size-4 accent-g-ink" checked={selected} disabled={disabled || (!selected && selectedRoleIds.length >= OPEN_REFERRAL_LIMITS.rolesPerCompany)} onChange={() => onToggle(role.id)} />
                <span>{role.title}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {notice ? <p className="text-g-meta text-g-ink-2">{notice}</p> : null}
      {hasMore ? <div><GoalButton size="sm" variant="ghost" disabledReason={loading ? "Loading more roles…" : undefined} onClick={() => { setPages(current => current + 1); }}>Show more roles</GoalButton></div> : null}
    </div>
  );
}

type EditorProps = {
  source: "after_request" | "settings";
  fetchToken: TokenSource;
  companies: readonly { slug: string; name: string }[];
  initialSlug?: string | null;
  initialOptions?: OpenReferralOptions;
  online: boolean;
  onGranted(state: OpenReferralSeekerState): void;
  onClose(): void;
};

function OptInEditor({ source, fetchToken, companies, initialSlug, initialOptions, online, onGranted, onClose }: EditorProps) {
  const [jobFunction, setJobFunction] = useState("");
  const [levelBand, setLevelBand] = useState("");
  const [preference, setPreference] = useState("remote");
  const [selectedCompanies, setSelectedCompanies] = useState<string[]>(() => {
    if (!initialSlug) return [];
    return companies.some(company => company.slug === initialSlug) ? [initialSlug] : [];
  });
  const [rolesByCompany, setRolesByCompany] = useState<Record<string, number[]>>({});
  const [companyChoice, setCompanyChoice] = useState("");
  const [preview, setPreview] = useState<OpenReferralPreview | null>(null);
  const [previewKey, setPreviewKey] = useState(newIdempotencyKey);
  const [consentChecked, setConsentChecked] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [companyNotice, setCompanyNotice] = useState("");

  const targets = selectedCompanies.flatMap(companySlug => {
    const roleIds = rolesByCompany[companySlug] ?? [];
    return roleIds.length > 0 ? [{ companySlug, roleIds }] : [];
  });
  const selectionKey = JSON.stringify({ jobFunction, levelBand, preference, targets, source });
  // Any change to the profile or chosen companies/roles clears the preview, unticks the
  // consent box and retires the idempotency key so the next grant gets a fresh body.
  useEffect(() => {
    setPreview(null);
    setConsentChecked(false);
    setPreviewError("");
    setSubmitError("");
    setPreviewKey(newIdempotencyKey());
  }, [selectionKey]);

  const body = openReferralSelectionBody({
    source, idempotencyKey: previewKey, policyVersion: OPEN_REFERRAL_POLICY_VERSION,
    jobFunction, levelBand, preference, targets,
  });
  const incomplete = !body || (selectedCompanies.length > 0 && targets.length !== selectedCompanies.length);
  const companyNames = new Map(companies.map(company => [company.slug, company.name] as const));

  const previewMutation = useMutation({
    mutationFn: async (input: OpenReferralPreviewInput) => {
      const result = await postOpenReferral(PREVIEW_PATH, input, fetchToken, PREVIEW_FALLBACK, openReferralPreviewSchema);
      if (!completeOpenReferralPreview(input, result)) throw new Error("We could not confirm the preview. Your choices stay here; try again.");
      return result;
    },
    onSuccess: result => { setPreview(result); setConsentChecked(false); setPreviewError(""); },
    onError: reason => { setPreview(null); setConsentChecked(false); setPreviewError(errorMessage(reason, PREVIEW_FALLBACK)); },
  });
  const consentMutation = useMutation({
    mutationFn: (input: OpenReferralPreviewInput) => postOpenReferral(CONSENT_PATH, input, fetchToken, SAVE_FALLBACK, openReferralSeekerStateSchema),
    onSuccess: state => { if (state.consent) onGranted(state); },
    onError: reason => {
      setSubmitError(errorMessage(reason, SAVE_FALLBACK));
      if (reason instanceof OpenReferralRequestError && (reason.code === "selection_unavailable" || reason.code === "own_employer" || reason.code === "consent_conflict")) {
        // The selection changed or the key conflicts: require a fresh preview before another write.
        setPreview(null);
        setConsentChecked(false);
        setPreviewKey(newIdempotencyKey());
      }
    },
  });

  const resetPreview = () => { setPreview(null); setConsentChecked(false); setPreviewError(""); setSubmitError(""); setPreviewKey(newIdempotencyKey()); };
  const setProfile = (change: () => void) => { change(); resetPreview(); };
  const toggleCompany = (slug: string) => {
    if (selectedCompanies.includes(slug)) {
      setSelectedCompanies(current => current.filter(item => item !== slug));
      setRolesByCompany(current => ({ ...current, [slug]: [] }));
      setCompanyNotice("");
      resetPreview();
      return;
    }
    if (selectedCompanies.length >= OPEN_REFERRAL_LIMITS.companies) { setCompanyNotice(`You can choose up to ${OPEN_REFERRAL_LIMITS.companies} companies.`); return; }
    setSelectedCompanies(current => [...current, slug]);
    setCompanyNotice("");
    resetPreview();
  };
  const toggleRole = (companySlug: string, roleId: number) => {
    setRolesByCompany(current => {
      const existing = current[companySlug] ?? [];
      const next = existing.includes(roleId) ? existing.filter(id => id !== roleId) : [...existing, roleId];
      return { ...current, [companySlug]: next };
    });
    resetPreview();
  };

  const availableCompanies = companies.filter(company => !selectedCompanies.includes(company.slug));
  const offlineReason = online ? undefined : "Reconnect to preview or turn this on.";
  const previewDisabled = previewMutation.isPending || incomplete ? (incomplete ? "Choose a job function, level, preference, a company and at least one role first." : undefined) : offlineReason;
  const submitDisabled = consentMutation.isPending ? undefined : !online ? "Reconnect to turn this on." : preview === null ? "Preview your choices first." : !consentChecked ? "Tick the box to turn on Open to referrals." : undefined;
  const groups = preview ? Array.from(preview.cards.reduce((map, card) => {
    const group = map.get(card.companySlug) ?? { companyName: card.companyName, cards: [] as typeof preview.cards };
    group.cards.push(card);
    map.set(card.companySlug, group);
    return map;
  }, new Map<string, { companyName: string; cards: OpenReferralPreview["cards"] }>()).entries()) : [];

  return (
    <form noValidate className="grid gap-5" onSubmit={event => { event.preventDefault(); }}>
      <div className="grid gap-2">
        <label htmlFor="open-referrals-function" className="text-g-label text-g-ink">Job function</label>
        <select id="open-referrals-function" className={SELECT_CLASS} value={jobFunction} onChange={event => { const value = event.target.value; setProfile(() => setJobFunction(value)); }}>
          <option value="">Choose a job function</option>
          {JOB_FUNCTIONS.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <label htmlFor="open-referrals-level" className="mt-2 text-g-label text-g-ink">Level</label>
        <select id="open-referrals-level" className={SELECT_CLASS} value={levelBand} onChange={event => { const value = event.target.value; setProfile(() => setLevelBand(value)); }}>
          <option value="">Choose a level</option>
          {REFERRAL_LEVELS.map(item => <option key={item} value={item}>{LEVEL_LABELS[item]}</option>)}
        </select>
        <label htmlFor="open-referrals-preference" className="mt-2 text-g-label text-g-ink">Location preference</label>
        <select id="open-referrals-preference" className={SELECT_CLASS} value={preference === "remote" ? "remote" : "region"} onChange={event => {
          const next = event.target.value === "remote" ? "remote" : "BR";
          setProfile(() => setPreference(next));
        }}>
          <option value="remote">Remote</option>
          <option value="region">A country</option>
        </select>
        {preference !== "remote" ? (
          <>
            <label htmlFor="open-referrals-country" className="mt-2 text-g-label text-g-ink">Country</label>
            <select id="open-referrals-country" className={SELECT_CLASS} value={preference} onChange={event => { const value = event.target.value; setProfile(() => setPreference(value)); }}>
              {openReferralCountries().map(country => <option key={country.code} value={country.code}>{country.name}</option>)}
            </select>
          </>
        ) : null}
      </div>

      <div className="grid gap-2">
        <label htmlFor="open-referrals-company-picker" className="text-g-label text-g-ink">Add a company</label>
        <div className="flex gap-2">
          <select id="open-referrals-company-picker" className={SELECT_CLASS} value={companyChoice} disabled={availableCompanies.length === 0 || selectedCompanies.length >= OPEN_REFERRAL_LIMITS.companies} onChange={event => { const value = event.target.value; setCompanyChoice(value); }}>
            <option value="">Choose a company</option>
            {availableCompanies.map(company => <option key={company.slug} value={company.slug}>{company.name}</option>)}
          </select>
          <GoalButton variant="outline" disabledReason={!companyChoice ? "Choose a company first." : undefined} onClick={() => { toggleCompany(companyChoice); setCompanyChoice(""); }}>Add company</GoalButton>
        </div>
        {companyNotice ? <p className="text-g-meta text-g-ink-2">{companyNotice}</p> : null}
        {selectedCompanies.length === 0 ? <p className="text-g-meta text-g-ink-3">Choose at least one company. Up to {OPEN_REFERRAL_LIMITS.companies} companies, {OPEN_REFERRAL_LIMITS.rolesPerCompany} roles each.</p> : null}
        {selectedCompanies.map(slug => (
          <div key={slug} className="rounded-g-control border border-g-hairline p-3">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-words text-g-label text-g-ink">{companyNames.get(slug) ?? slug}</p>
              <GoalButton size="sm" variant="ghost" onClick={() => { toggleCompany(slug); }}>Remove {companyNames.get(slug) ?? slug}</GoalButton>
            </div>
            <CompanyRoles
              slug={slug}
              selectedRoleIds={rolesByCompany[slug] ?? []}
              onToggle={roleId => { toggleRole(slug, roleId); }}
              fetchToken={fetchToken}
              initialPage={initialSlug === slug ? initialOptions : undefined}
              disabled={!online}
            />
          </div>
        ))}
      </div>

      {!online ? <p role="status" className="text-g-meta text-g-ink-2">You're offline. Your choices stay here; reconnect to preview or turn this on.</p> : null}
      <div className="grid gap-2">
        <GoalButton variant="outline" busy={previewMutation.isPending} busyLabel="Checking your preview…" disabledReason={previewDisabled} onClick={() => { if (body) previewMutation.mutate(body); }}>Preview what a referrer can see</GoalButton>
        {previewError ? <GoalFieldError role="alert">{previewError}</GoalFieldError> : null}
      </div>

      {preview ? (
        <div className="grid gap-3" aria-live="polite">
          {groups.map(([slug, group]) => (
            <section key={slug} className="rounded-g-control border border-g-hairline p-3" aria-label={`Preview for ${group.companyName}`}>
              <h3 className="text-g-label text-g-ink">The most a verified employee at {group.companyName} can see</h3>
              <ul className="mt-2 grid gap-2">
                {group.cards.map(card => (
                  <li key={`${card.companySlug}:${card.targetRole.catalogJobId}`} className="rounded-g-control border border-g-hairline p-2 text-g-meta text-g-ink-2">
                    <p><span className="text-g-ink">Job function:</span> {card.profile.jobFunction}</p>
                    <p><span className="text-g-ink">Level:</span> {LEVEL_LABELS[card.profile.levelBand]}</p>
                    <p><span className="text-g-ink">Location preference:</span> {preferenceLabel(card.profile.preference)}</p>
                    <p><span className="text-g-ink">Role:</span> {card.targetRole.title}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-g-meta text-g-ink-2">Referrers see only function and level until at least 3 people match, or no card at all.</p>
            </section>
          ))}
        </div>
      ) : null}
      <label className="flex min-h-11 items-start gap-2 rounded-g-control border border-g-hairline p-3 text-g-label text-g-ink">
        <input type="checkbox" className="mt-1 size-4 accent-g-ink" checked={preview !== null && consentChecked} disabled={preview === null || !online || consentMutation.isPending} aria-describedby={preview === null ? "open-referrals-preview-first" : undefined} onChange={event => { setConsentChecked(event.target.checked); setSubmitError(""); }} />
        <span>Show my anonymous card to verified employees at these companies. I can turn this off any time.</span>
      </label>
      {preview === null ? <p id="open-referrals-preview-first" className="text-g-meta text-g-ink-3">Preview your choices first to turn this on. Nothing is shared until you tick the box and submit.</p> : null}
      {submitError ? <GoalFieldError role="alert">{submitError}</GoalFieldError> : null}
      <div className="flex flex-wrap gap-2">
        <GoalButton variant="primary" busy={consentMutation.isPending} busyLabel="Turning on…" disabledReason={submitDisabled} onClick={() => { if (body && preview && consentChecked) consentMutation.mutate(body); }}>Turn on Open to referrals</GoalButton>
        {source === "after_request" ? <GoalButton variant="ghost" onClick={onClose}>Close</GoalButton> : null}
      </div>
    </form>
  );
}

export type OpenToReferralsPromptProps = {
  companySlug: string | null;
  companyName?: string | null;
  source: "after_request" | "settings";
  fetchToken: TokenSource;
  /** Tests inject true; the app passes the shared switch default (off). */
  enabled?: boolean;
};

export function OpenToReferralsPrompt({ companySlug, companyName, source, fetchToken, enabled }: OpenToReferralsPromptProps) {
  const on = enabled ?? OPEN_TO_REFERRALS_ENABLED;
  const online = useOnlineStatus();
  const [activeState, setActiveState] = useState<OpenReferralSeekerState | null>(null);
  const [justChanged, setJustChanged] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  useSheetBackClose(editorOpen, () => setEditorOpen(false));
  const [notice, setNotice] = useState("");
  useSheetBackClose(editorOpen, () => setEditorOpen(false));

  const stateQuery = useQuery({
    queryKey: ["open-referrals", "state"],
    queryFn: () => fetchSeekerState(fetchToken),
    enabled: on && (source === "settings" || Boolean(companySlug)),
    retry: false,
  });
  const currentState = activeState ?? stateQuery.data;
  const needsChoice = currentState?.consent === false;
  const initialOptionsQuery = useQuery({
    queryKey: ["open-referrals", "options", companySlug ?? "", 0],
    queryFn: () => fetchOptions(companySlug ?? undefined, 0, fetchToken),
    enabled: on && source === "after_request" && Boolean(companySlug) && needsChoice,
    retry: false,
  });
  const settingsOptionsQuery = useQuery({
    queryKey: ["open-referrals", "options", "", 0],
    queryFn: () => fetchOptions(undefined, 0, fetchToken),
    enabled: on && source === "settings" && needsChoice,
    retry: false,
  });
  const revoke = useMutation({
    mutationFn: () => postOpenReferral(CONSENT_PATH, {
      consent: false, policyVersion: OPEN_REFERRAL_POLICY_VERSION, source, idempotencyKey: newIdempotencyKey(),
    }, fetchToken, "We could not turn this off. Nothing changed; try again.", openReferralSeekerStateSchema),
    onSuccess: state => {
      setActiveState(state);
      setJustChanged(true);
      setNotice("Open to referrals is off. Your card is no longer shown.");
    },
    onError: reason => { setNotice(errorMessage(reason, "We could not turn this off. Nothing changed; try again.")); },
  });

  if (!on) return null;
  if (source === "after_request" && !companySlug) return null;

  if (source === "after_request") {
    if (currentState === undefined) return null;
    if (currentState.consent && !justChanged) return null;
    if (justChanged || dismissed) {
      return (
        <div className="g-scope mt-3 rounded-g-tile border border-g-hairline bg-g-surface p-3 text-g-body text-g-ink" role="status">
          {currentState.consent ? (
            <div className="grid gap-2">
              <p>You're on for Open to referrals.</p>
              <div><GoalButton variant="outline" busy={revoke.isPending} busyLabel="Turning off…" disabledReason={online ? undefined : "Reconnect to turn this off."} onClick={() => { revoke.mutate(); }}>Turn off Open to referrals</GoalButton></div>
            </div>
          ) : <p>{notice || "Open to referrals is off."}</p>}
          {notice && currentState.consent ? <p className="text-g-meta text-g-ink-2">{notice}</p> : null}
        </div>
      );
    }
    const options = initialOptionsQuery.data;
    if (!options) return null;
    const eligible = options.companies.find(company => company.slug === companySlug);
    if (!eligible || options.roles.length === 0) return null;
    const name = eligible.name || companyName || companySlug || "this company";
    return (
      <>
        <div className="g-scope mt-3 rounded-g-tile border border-g-hairline bg-g-surface p-3 text-g-body text-g-ink">
          <p className="text-g-label text-g-ink">Let other verified employees at {name} find you too?</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Choose companies and roles. They see only a short anonymous card, never your name or resume.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <GoalButton variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={editorOpen} onClick={() => { setEditorOpen(true); }}>Choose companies and roles</GoalButton>
            <GoalButton variant="ghost" size="sm" onClick={() => { setDismissed(true); }}>Not now</GoalButton>
          </div>
        </div>
        <Dialog.Root open={editorOpen} onOpenChange={next => { if (!next) setEditorOpen(false); }} modal>
          <Dialog.Portal>
            <Dialog.Overlay className="animate-g-fade-in fixed inset-0 z-[60] bg-g-scrim motion-reduce:animate-none" />
            <Dialog.Content className="g-scope fixed inset-x-0 bottom-0 z-[70] mx-auto max-h-[100dvh] w-full max-w-[560px] overflow-y-auto rounded-t-[12px] bg-g-surface px-4 pt-4 pb-[max(20px,env(safe-area-inset-bottom))] font-g-sans text-g-ink outline-none gdesk:px-6">
              <Dialog.Title className="text-g-heading text-g-ink">Open to referrals</Dialog.Title>
              <Dialog.Description className="mt-2 text-pretty text-g-body text-g-ink-2">Pick up to {OPEN_REFERRAL_LIMITS.companies} companies and the roles you want. Verified employees there see an anonymous card; you can turn this off any time.</Dialog.Description>
              <div className="mt-4">
                <OptInEditor
                  source={source} fetchToken={fetchToken} companies={options.companies}
                  initialSlug={companySlug} initialOptions={options} online={online}
                  onGranted={state => { setActiveState(state); setJustChanged(true); setNotice(""); setEditorOpen(false); }}
                  onClose={() => { setEditorOpen(false); }}
                />
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

  // Settings surface: the reusable editor and the current state, rendered inline.
  const heading = <h3 className="text-g-heading text-g-ink">Open to referrals</h3>;
  if (stateQuery.isPending) return <section className="mt-8">{heading}<p role="status" className="mt-2 text-g-meta text-g-ink-3">Checking your Open to referrals settings…</p></section>;
  if (stateQuery.isError) {
    return (
      <section className="mt-8">
        {heading}
        <GoalErrorState className="mt-3 px-0" title="We could not load Open to referrals." body="Nothing changed. Check your connection and try again." retry={{ label: "Try again", onClick: () => { void stateQuery.refetch(); } }} />
      </section>
    );
  }
  if (currentState?.consent) {
    return (
      <section className="mt-8">
        {heading}
        <p className="mt-2 text-g-body text-g-ink">You're on for Open to referrals.</p>
        <SelectionSummary state={currentState} />
        {notice ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">{notice}</p> : null}
        <div className="mt-3"><GoalButton variant="outline" busy={revoke.isPending} busyLabel="Turning off…" disabledReason={online ? undefined : "Reconnect to turn this off."} onClick={() => { revoke.mutate(); }}>Turn off Open to referrals</GoalButton></div>
      </section>
    );
  }
  const options = settingsOptionsQuery.data;
  return (
    <section className="mt-8">
      {heading}
      <p className="mt-2 text-g-meta text-g-ink-2">Choose companies and roles, see exactly what verified employees there can see, then decide. Optional and off unless you turn it on.</p>
      {notice ? <p role="status" className="mt-2 text-g-meta text-g-ink-2">{notice}</p> : null}
      {settingsOptionsQuery.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading companies…</p>
        : settingsOptionsQuery.isError ? <GoalErrorState className="mt-3 px-0" title="We could not load companies and roles." body="Nothing changed. Check your connection and try again." retry={{ label: "Try again", onClick: () => { void settingsOptionsQuery.refetch(); } }} />
          : options && options.companies.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">No companies are open for Open to referrals right now.</p>
            : options ? <div className="mt-4"><OptInEditor source={source} fetchToken={fetchToken} companies={options.companies} online={online} onGranted={state => { setActiveState(state); setNotice(""); }} onClose={() => { /** settings stays inline */ }} /></div> : null}
    </section>
  );
}
