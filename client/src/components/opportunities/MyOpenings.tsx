// The poster's own openings (D-022 referrer-posted roles): every role they
// posted, live, lapsed or closed, each with one-tap renew and close. The list
// is owner-only by construction (GET /api/opportunities/mine), and every action
// refreshes the list so the state line always comes from the server, never from
// a local guess.
// RULES-referrer-posts (D-517): an opening can carry up to five rules a seeker
// must follow before asking. The poster edits them here, checked by the shared
// validator the fields show and by the server again; editing never changes a
// request already sent.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BadgeCheck, BriefcaseBusiness, CalendarDays, MapPin, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { ActionErrorCard } from "@/components/ActionErrorCard";
import { Brand } from "@/components/Brand";
import { LoadingNote } from "@/components/app-states/SystemStates";
import { readApiJson } from "@/lib/apiResponse";
import { openingCompanyPageLink, useCompanyDirectory } from "@/lib/companyDirectory";
import { closeCompanyOpportunity, companyOpportunityKeys, fetchMyOpportunities, renewCompanyOpportunity, type OwnerOpportunityPost } from "@/lib/companyOpportunities";
import { formatDay } from "@/lib/displayPrefs";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import {
  OPPORTUNITY_RULE_LIMIT,
  SUGGESTED_OPPORTUNITY_RULES,
  validateOpportunityRuleText,
  type OpportunityAskRule,
  type OpportunityRuleKind,
} from "@shared/opportunityAskRules";

const ACTION_ERROR = "We could not update that opening. Try again in a moment.";
const SAVE_RULES_ERROR = "We could not save the rules. Try again in a moment.";
const SAVE_RULES_OFFLINE = "You seem to be offline. Check your connection and try again. Your rules were not saved.";

export type OpportunityRuleErrors = Record<number, string>;

/** The shared validator's reason for every rule that cannot be saved; empty when every rule is fine. */
export function opportunityRuleErrors(rules: readonly OpportunityAskRule[]): OpportunityRuleErrors {
  const errors: OpportunityRuleErrors = {};
  rules.forEach((rule, index) => {
    const check = validateOpportunityRuleText(rule.text);
    if (!check.ok) errors[index] = check.message;
  });
  return errors;
}

/**
 * The rules editor shared by posting a role and editing it from My openings:
 * up to five check or ask rules, the suggested rules one tap each, and "Reuse my
 * last rules" when a previous post had any. Plain elements so both the goal
 * page and My openings can mount it.
 */
export function OpportunityRulesEditor({
  rules,
  onChange,
  errors = {},
  idPrefix,
  lastRules = [],
  onReuseLast,
  disabled = false,
}: {
  rules: OpportunityAskRule[];
  onChange: (rules: OpportunityAskRule[]) => void;
  errors?: OpportunityRuleErrors;
  idPrefix: string;
  lastRules?: readonly OpportunityAskRule[];
  onReuseLast?: () => void;
  disabled?: boolean;
}) {
  const atLimit = rules.length >= OPPORTUNITY_RULE_LIMIT;
  const update = (index: number, change: Partial<OpportunityAskRule>) => onChange(rules.map((rule, i) => (i === index ? { ...rule, ...change } : rule)));
  const remove = (index: number) => onChange(rules.filter((_, i) => i !== index));
  const add = (rule: OpportunityAskRule) => { if (!atLimit) onChange([...rules, { kind: rule.kind, text: rule.text }]); };
  const suggestions = SUGGESTED_OPPORTUNITY_RULES.filter(suggestion => !rules.some(rule => rule.text.trim().toLowerCase() === suggestion.text.toLowerCase()));
  return (
    <div data-testid="opportunity-rules-editor">
      {rules.length ? (
        <ul className="grid gap-2">
          {rules.map((rule, index) => (
            <li key={index} className="rounded-[10px] border border-[#e5e5e5] p-3">
              <div className="flex items-center gap-2">
                <label htmlFor={`${idPrefix}-kind-${index}`} className="sr-only">Rule {index + 1} type</label>
                <select
                  id={`${idPrefix}-kind-${index}`}
                  aria-label={`Rule ${index + 1} type`}
                  value={rule.kind}
                  disabled={disabled}
                  onChange={event => update(index, { kind: event.target.value as OpportunityRuleKind })}
                  className="h-9 rounded-lg border border-[#e5e5e5] bg-white px-2 text-xs font-semibold text-black"
                >
                  <option value="check">They tick to confirm</option>
                  <option value="ask">They answer in their own words</option>
                </select>
                <button
                  type="button"
                  aria-label={`Remove rule ${index + 1}`}
                  disabled={disabled}
                  onClick={() => remove(index)}
                  className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5e5e5] text-[#505050] disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <input
                id={`${idPrefix}-text-${index}`}
                aria-label={`Rule ${index + 1} text`}
                value={rule.text}
                disabled={disabled}
                onChange={event => update(index, { text: event.target.value })}
                placeholder={rule.kind === "ask" ? "e.g. Which team in the job post are you aiming for?" : "e.g. 3+ years of backend work"}
                aria-invalid={errors[index] ? "true" : undefined}
                aria-describedby={errors[index] ? `${idPrefix}-error-${index}` : undefined}
                className="mt-2 h-11 w-full rounded-lg border border-[#e5e5e5] bg-white px-3 text-sm text-black"
              />
              {errors[index] ? <p id={`${idPrefix}-error-${index}`} role="alert" className="mt-1.5 text-xs leading-5 text-[#b91c1c]">{errors[index]}</p> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-xs leading-5 text-[#505050]">No rules yet. A seeker asks without answering anything first.</p>}
      {suggestions.length ? (
        <div className="mt-3">
          <p className="text-[11px] font-bold uppercase tracking-[.12em] text-[#505050]">Suggested rules, one tap to add</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {suggestions.map(suggestion => (
              <button key={suggestion.text} type="button" disabled={disabled || atLimit} onClick={() => add(suggestion)} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#e5e5e5] bg-white px-3 text-left text-xs font-semibold text-black disabled:opacity-50">
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{suggestion.text}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled || atLimit} onClick={() => add({ kind: "check", text: "" })} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#141414] px-3 text-xs font-bold text-black disabled:opacity-50"><Plus className="h-3.5 w-3.5" aria-hidden="true" />Add a rule</button>
        {lastRules.length && onReuseLast ? <button type="button" disabled={disabled} onClick={onReuseLast} className="inline-flex min-h-9 items-center rounded-lg border border-[#e5e5e5] px-3 text-xs font-bold text-black disabled:opacity-50">Reuse my last rules</button> : null}
        <span className="text-xs text-[#505050]">{rules.length} of {OPPORTUNITY_RULE_LIMIT} rules{atLimit ? " — remove one to add another" : ""}</span>
      </div>
    </div>
  );
}

/** Live until <day> · Lapsed <day> · Closed — from the server's own facts. */
function stateOf(post: OwnerOpportunityPost): { label: string; tone: string } {
  const until = formatDay(post.expiresAt, { year: true });
  if (!post.isActive) return { label: "Closed", tone: "bg-[#f5f5f5] text-[#505050]" };
  if (post.expired) return { label: until ? `Lapsed ${until}` : "Lapsed", tone: "bg-[#b45309]/10 text-[#b45309]" };
  return { label: until ? `Live until ${until}` : "Live", tone: "bg-[#15803d]/10 text-[#15803d]" };
}

export default function MyOpenings({ onBack }: { onBack: () => void }) {
  const { isLoaded, isSignedIn, getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftRules, setDraftRules] = useState<OpportunityAskRule[]>([]);
  const [draftServerError, setDraftServerError] = useState<{ index: number; message: string } | null>(null);
  const openings = useQuery({ queryKey: companyOpportunityKeys.mine(userId ?? null), queryFn: () => fetchMyOpportunities(getToken), enabled: isLoaded && isSignedIn, retry: 1 });
  const posts = openings.data ?? [];
  const directory = useCompanyDirectory({ enabled: posts.length > 0 });
  const draftFieldErrors = opportunityRuleErrors(draftRules);
  const draftErrors: OpportunityRuleErrors = draftServerError ? { ...draftFieldErrors, [draftServerError.index]: draftServerError.message } : draftFieldErrors;
  const draftHasErrors = Object.keys(draftFieldErrors).length > 0;

  const run = async (post: OwnerOpportunityPost, action: "renew" | "close") => {
    setBusyId(post.id); setActionError("");
    try {
      if (action === "renew") await renewCompanyOpportunity(post.id, getToken);
      else await closeCompanyOpportunity(post.id, getToken);
      await queryClient.invalidateQueries({ queryKey: companyOpportunityKeys.mine(userId ?? null) });
    } catch (reason) {
      setActionError(reason instanceof Error && reason.message ? reason.message : ACTION_ERROR);
    } finally { setBusyId(null); }
  };

  const startEdit = (post: OwnerOpportunityPost) => {
    setEditingId(post.id);
    setDraftRules((post.rules ?? []).map(rule => ({ kind: rule.kind, text: rule.text })));
    setDraftServerError(null); setActionError("");
  };
  const changeDraft = (next: OpportunityAskRule[]) => { setDraftRules(next); setDraftServerError(null); };
  const closeEdit = () => { setEditingId(null); setDraftRules([]); setDraftServerError(null); };

  const saveRules = async (post: OwnerOpportunityPost) => {
    if (draftHasErrors) return;
    setBusyId(post.id); setActionError(""); setDraftServerError(null);
    try {
      const token = await getToken();
      let response: Response;
      try {
        response = await fetch(`/api/opportunities/${post.id}/rules`, {
          method: "PUT", credentials: "include",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ rules: draftRules.map(rule => ({ kind: rule.kind, text: rule.text.trim() })) }),
        });
      } catch { throw new Error(SAVE_RULES_OFFLINE); }
      const payload = await readApiJson<Record<string, unknown>>(response, SAVE_RULES_ERROR);
      if (isWorkEmailCodeRequired(response.status, payload)) { notifyWorkEmailCodeRequired(); throw new Error("Enter the code we emailed you before changing your rules."); }
      if (!response.ok) {
        if (typeof payload.ruleIndex === "number" && typeof payload.error === "string") { setDraftServerError({ index: payload.ruleIndex, message: payload.error }); return; }
        throw new Error(typeof payload.error === "string" && payload.error ? payload.error : SAVE_RULES_ERROR);
      }
      closeEdit();
      await queryClient.invalidateQueries({ queryKey: companyOpportunityKeys.mine(userId ?? null) });
    } catch (reason) {
      setActionError(reason instanceof Error && reason.message ? reason.message : SAVE_RULES_ERROR);
    } finally { setBusyId(null); }
  };

  return <main data-skipwait-screen="my-openings" className="h-dvh min-h-dvh overflow-hidden bg-white px-5 py-4 text-black"><div className="mx-auto flex h-full max-w-xl flex-col">
    <header className="flex h-10 shrink-0 items-center justify-between"><Brand /><button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-semibold text-[#505050]"><ArrowLeft className="h-4 w-4" />Back</button></header>
    <div className="shrink-0 pt-8"><p className="text-xs font-bold uppercase tracking-[.16em] text-black">Your openings</p><h1 className="mt-3 text-[2.35rem] font-semibold leading-[.96] tracking-[-.02em]">Roles you posted.</h1><p className="mt-4 text-sm leading-6 text-[#505050]">Each role stays live for 30 days. Renew it in one tap, or close it once it is filled.</p></div>
    <section className="min-h-0 flex-1 overflow-y-auto pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6">
      {openings.isPending ? <LoadingNote>Loading your openings…</LoadingNote> : openings.isError ? <ActionErrorCard title="We couldn’t load your openings" detail={openings.error.message || "Check your connection and try again."} reassurance="Nothing changed. Your openings are still there." onRetry={() => { void openings.refetch(); }} retrying={openings.isFetching} /> : posts.length === 0 ? <div className="flex flex-col items-start rounded-xl border border-[#e5e5e5] p-4"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#f5f5f5] text-black"><BriefcaseBusiness className="h-5 w-5" /></span><h2 className="mt-4 text-base font-bold">No roles yet.</h2><p className="mt-1 text-sm leading-6 text-[#505050]">Share a role with candidates and it appears on the Opportunity Wall for 30 days.</p><button type="button" onClick={onBack} className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#141414] px-4 py-2.5 text-sm font-bold text-white">Share a role <ArrowRight className="h-4 w-4" /></button></div> : posts.map(post => {
        const state = stateOf(post);
        const posted = formatDay(post.postedAt, { year: true });
        const walkIn = post.kind === "walk_in" && post.walkInAt ? formatDay(post.walkInAt) : null;
        const isEditing = editingId === post.id;
        const ruleCount = post.rules?.length ?? 0;
        const live = post.isActive && !post.expired;
        const companyPage = live && directory.data ? openingCompanyPageLink(directory.data.companies, post.companyDomain) : undefined;
        return <article key={post.id} className="mt-3 rounded-xl border border-[#e5e5e5] p-4 first:mt-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[.12em] text-[#505050]">{post.kind === "walk_in" ? <CalendarDays className="h-3.5 w-3.5" /> : <BadgeCheck className="h-3.5 w-3.5" />}{post.kind === "walk_in" ? "Walk-in" : "Hiring now"}</p>
              <h2 className="mt-2 text-base font-bold">{post.roleTitle}</h2>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#505050]">{post.location ? <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{post.location}</span> : null}{walkIn ? <span>Walk-in · {walkIn}</span> : null}{posted ? <span>Posted {posted}</span> : null}</p>
              <p className="mt-1 text-xs text-[#505050]">{ruleCount ? `${ruleCount} ${ruleCount === 1 ? "rule" : "rules"} before someone asks` : "No rules before asking"}</p>
              {companyPage && "href" in companyPage
                ? <Link href={companyPage.href} aria-label={`View company page for ${post.roleTitle}`} className="mt-1 inline-flex min-h-9 items-center text-xs font-semibold text-[#141414] underline underline-offset-2">View company page</Link>
                : companyPage ? <p className="mt-1 text-xs leading-5 text-[#505050]">{companyPage.unavailable}</p> : null}
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${state.tone}`}>{state.label}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {post.renewable ? <button type="button" disabled={busyId === post.id} onClick={() => { void run(post, "renew"); }} aria-label={`Renew ${post.roleTitle} 30 days`} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#141414] px-4 py-2.5 text-sm font-bold text-white">{busyId === post.id ? "Renewing…" : "Renew 30 days"}</button> : null}
            {post.isActive && !post.expired ? <button type="button" disabled={busyId === post.id} onClick={() => { void run(post, "close"); }} aria-label={`Close ${post.roleTitle}`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#e5e5e5] px-4 py-2.5 text-sm font-bold text-[#505050]">{busyId === post.id ? "Closing…" : "Close"}</button> : null}
            {isEditing ? null : <button type="button" onClick={() => startEdit(post)} aria-label={`Edit rules for ${post.roleTitle}`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#e5e5e5] px-4 py-2.5 text-sm font-bold text-[#505050]">Edit rules</button>}
          </div>
          {isEditing ? <div className="mt-4 rounded-xl border border-[#e5e5e5] p-3">
            <p className="text-[11px] font-bold uppercase tracking-[.12em] text-[#505050]">Rules before someone asks</p>
            <p className="mt-1 text-xs leading-5 text-[#505050]">Seekers read these before they ask. Changing them never changes a request already sent.</p>
            <div className="mt-3"><OpportunityRulesEditor idPrefix={`opening-${post.id}-rules`} rules={draftRules} onChange={changeDraft} errors={draftErrors} disabled={busyId === post.id} /></div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busyId === post.id || draftHasErrors} onClick={() => { void saveRules(post); }} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#141414] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busyId === post.id ? "Saving…" : "Save rules"}</button>
              <button type="button" disabled={busyId === post.id} onClick={closeEdit} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#e5e5e5] px-4 py-2.5 text-sm font-bold text-[#505050]">Cancel</button>
              {draftHasErrors ? <span className="text-xs text-[#b91c1c]">Fix the rule marked above before saving.</span> : null}
            </div>
          </div> : null}
        </article>;
      })}
      {actionError ? <p role="alert" className="mt-3 rounded-lg bg-[#b91c1c]/10 p-3 text-sm text-[#b91c1c]">{actionError}</p> : null}
    </section>
  </div></main>;
}
