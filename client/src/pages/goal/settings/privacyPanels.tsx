// Goal /settings > Privacy: blocked people, the binding talent-discovery
// consent and the device-stored analytics choice. Contracts and copy mirror the
// kit panels; only the visual language and recovery affordances change.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GoalButton, GoalErrorState, GoalNum } from "@/components/goal";
import { BLOCKS_ERROR, UNBLOCK_ERROR, fetchBlocks, settingsKeys, unblock, type BlockRow, type TokenSource } from "@/components/settings/settingsApi";
import { readCookieConsent, saveCookieConsent } from "@/components/CookieConsent";
import { trpc } from "@/lib/trpc";
import { readApiJson } from "@/lib/apiResponse";
import { DoneNote, InlineError, Row, Switch } from "./settingsParts";

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

function blockDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

/** "Member · blocked Oct 2 · spam": the kit row line, from what the server knows. */
const blockLabel = (block: BlockRow) => ["Member", `blocked ${blockDate(block.createdAt)}`.trim(), block.reason || ""].filter(Boolean).join(" · ");

export function BlockedPeoplePanel({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const queryClient = useQueryClient();
  const blocks = useQuery({ queryKey: settingsKeys.blocks, retry: false, queryFn: () => fetchBlocks(getToken) });
  const remove = useMutation({
    mutationFn: async (id: number) => { await unblock(id, getToken); return id; },
    onSuccess: id => queryClient.setQueryData<BlockRow[]>(settingsKeys.blocks, current => current?.filter(block => block.id !== id)),
  });
  return (
    <>
      <h3 className="text-g-heading text-g-ink">Blocked people</h3>
      {remove.isError ? <InlineError>{messageOf(remove.error, UNBLOCK_ERROR)}</InlineError> : null}
      {blocks.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading your blocked list…</p>
        : blocks.isError ? <GoalErrorState className="mt-3 px-0" title="We could not load your blocked list." body="Nothing was changed. Check your connection and try again." retry={{ label: "Try again", onClick: () => { void blocks.refetch(); } }} />
        : blocks.data.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">You haven't blocked anyone.</p>
        : <ul className="mt-3">
          {blocks.data.map(block => {
            const busy = remove.isPending && remove.variables === block.id;
            return <li key={block.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-g-hairline last:border-0">
              <span className="min-w-0 text-g-label text-g-ink">{blockLabel(block)}</span>
              <GoalButton variant="ghost" size="sm" busy={busy} busyLabel="Unblocking…" disabledReason={!online ? "Reconnect to unblock someone." : undefined} onClick={() => remove.mutate(block.id)}>Unblock</GoalButton>
            </li>;
          })}
        </ul>}
    </>
  );
}

/** Mirrors the talentConsent.grant input enum in server/routers.ts. */
const TALENT_FIELDS = ["headline", "location", "skills", "experience", "expertise"] as const;
type TalentField = (typeof TALENT_FIELDS)[number];
const DEFAULT_FIELDS: readonly TalentField[] = ["headline", "location", "skills", "experience"];

export function TalentConsentPanel() {
  const consentState = trpc.talentConsent.state.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();
  const [fields, setFields] = useState<readonly TalentField[]>(DEFAULT_FIELDS);
  const [notice, setNotice] = useState("");
  const grant = trpc.talentConsent.grant.useMutation({ onSuccess: async () => { setNotice("Your talent-discovery consent is active."); await utils.talentConsent.state.invalidate(); } });
  const revoke = trpc.talentConsent.revoke.useMutation({ onSuccess: async () => { setNotice("You are out of talent discovery. Existing access and references were revoked."); await utils.talentConsent.state.invalidate(); } });
  const state = consentState.data;
  // While consent is active the boxes show what the server says is shared; there
  // is no update path, so they are read-only until the seeker opts out (review F1).
  const shared = state?.active ? TALENT_FIELDS.filter(field => (state.selectedFields as readonly string[] | undefined)?.includes(field)) : null;
  const toggle = (field: TalentField, on: boolean) => setFields(current => (on ? TALENT_FIELDS.filter(item => item === field || current.includes(item)) : current.filter(item => item !== field)));

  return (
    <section data-skipwait-screen="talent-consent" className="mt-8">
      <h3 className="text-g-heading text-g-ink">Talent discovery consent</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">Preview and control what approved employers can see. skipwait.me uses this only for anonymous talent discovery and employer introduction requests.{state ? <> Employers may spend <GoalNum>{state.unlockCreditCost}</GoalNum> credits to unlock the exact approved snapshot for <GoalNum>{state.unlockDays}</GoalNum> days.</> : null} You choose whether to respond to contact requests.</p>
      <dl className="mt-4 border border-g-hairline p-3 text-g-meta text-g-ink-2">
        <div><dt className="inline font-semibold text-g-ink">Audience: </dt><dd className="inline">{state?.audience ?? "Approved employers on skipwait.me"}</dd></div>
        <div><dt className="inline font-semibold text-g-ink">Retention: </dt><dd className="inline">{state ? `Discovery consent records are retained for ${state.retentionDays} days for access history and safety controls.` : "Loading the current retention period"}</dd></div>
        <div><dt className="inline font-semibold text-g-ink">Policy: </dt><dd className="inline">{state?.policyVersion ?? "Loading current policy"}</dd></div>
      </dl>
      <fieldset className="mt-4">
        <legend className="text-g-label text-g-ink">Fields employers may see</legend>
        <div className="mt-2 grid gap-2 gdesk:grid-cols-2">
          {TALENT_FIELDS.map(field => (
            <label key={field} className="flex min-h-11 items-center gap-2 rounded-g-control border border-g-hairline px-3 text-g-label capitalize text-g-ink">
              <input type="checkbox" className="size-4 accent-g-ink" checked={(shared ?? fields).includes(field)} disabled={shared !== null} onChange={event => toggle(field, event.target.checked)} />{field}
            </label>
          ))}
        </div>
        {shared ? <p className="mt-2 text-g-meta text-g-ink-2">These are the fields your active consent shares. To change them, opt out and opt in again.</p> : null}
        <p className="mt-2 text-g-meta text-g-ink-3">Location, skills and experience are shown in coarse form to reduce re-identification. Edits do not expand an employer's existing snapshot.</p>
      </fieldset>
      {notice ? <DoneNote>{notice}</DoneNote> : null}
      {state?.active
        ? <GoalButton className="mt-4" variant="outline" busy={revoke.isPending} busyLabel="Removing…" onClick={() => revoke.mutate({ reason: "seeker_opt_out" })}>Opt out and revoke access</GoalButton>
        : <GoalButton className="mt-4" variant="outline" busy={grant.isPending} busyLabel="Saving…" disabledReason={!state?.policyVersion ? "The current policy is still loading." : !fields.length ? "Pick at least one field first." : undefined} onClick={() => { if (state?.policyVersion) grant.mutate({ policyVersion: state.policyVersion, disclosedFields: [...fields], source: "settings_preview" }); }}>I reviewed this preview - opt in</GoalButton>}
      <p className="mt-3 text-g-meta text-g-ink-3">Opting out is immediate. Rejoining later does not restore old employer access; employers must unlock again under your current consent.</p>
      {state ? <TalentHidePanel /> : null}
    </section>
  );
}

type HiddenCompany = { id: number; companyId: number | null; companyName: string; companyDomain: string | null; createdAt: string };

/** AUDIT-talent-own-employer (D-490 B6): "Hide me from" — chosen companies never see this person in employer
 *  talent search, unlock or contact. Works even when an employer's own domain cannot be established, because
 *  the company's name and domain are stored with the hide. */
export function TalentHidePanel() {
  const queryClient = useQueryClient();
  const [term, setTerm] = useState("");
  const [notice, setNotice] = useState("");
  const hides = useQuery({
    queryKey: ["talent", "hides"],
    retry: false,
    staleTime: 30_000,
    queryFn: async () => {
      const response = await fetch("/api/talent/hides", { credentials: "include" });
      const payload = await readApiJson<{ hides?: HiddenCompany[]; error?: string }>(response, "We could not load your hidden companies");
      if (!response.ok) throw new Error(payload.error || "We could not load your hidden companies");
      return payload.hides ?? [];
    },
  });
  const add = useMutation({
    mutationFn: async (companyName: string) => {
      const response = await fetch("/api/talent/hides", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyName }) });
      const payload = await readApiJson<{ hide?: HiddenCompany; error?: string }>(response, "We could not hide this company");
      if (!response.ok) throw new Error(payload.error || "We could not hide this company");
      return payload.hide;
    },
    onSuccess: async hide => {
      setTerm("");
      setNotice(hide ? `You are hidden from ${hide.companyName} in talent search.` : "Company hidden.");
      await queryClient.invalidateQueries({ queryKey: ["talent", "hides"] });
    },
  });
  const remove = useMutation({
    mutationFn: async (id: number) => {
      const response = await fetch(`/api/talent/hides/${id}`, { method: "DELETE", credentials: "include" });
      const payload = await readApiJson<{ error?: string }>(response, "We could not remove this company");
      if (!response.ok) throw new Error(payload.error || "We could not remove this company");
      return id;
    },
    onSuccess: async () => {
      setNotice("Company removed from your hide list.");
      await queryClient.invalidateQueries({ queryKey: ["talent", "hides"] });
    },
  });
  const rows = hides.data ?? [];
  const typed = term.trim();
  return (
    <section data-skipwait-screen="talent-hides" className="mt-8">
      <h3 className="text-g-heading text-g-ink">Hide me from companies</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">Companies you add here never see, unlock or contact you in employer talent search. It applies even where an employer's own domain cannot be established, because the company name and domain are stored with the hide. You always stay hidden from your current employer.</p>
      <form onSubmit={event => { event.preventDefault(); if (typed && !add.isPending) add.mutate(typed); }} className="mt-3 flex flex-col gap-2 gdesk:flex-row">
        <input aria-label="Company to hide from" value={term} onChange={event => setTerm(event.target.value)} placeholder="Company name" maxLength={160} className="h-(--g-control-h) max-gdesk:h-12 min-w-0 gdesk:flex-1 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink placeholder:text-g-ink-3" />
        <GoalButton variant="outline" type="submit" busy={add.isPending} busyLabel="Hiding…" disabledReason={!typed ? "Type a company name first." : undefined}>Hide from this company</GoalButton>
      </form>
      {add.isError ? <InlineError>{messageOf(add.error, "We could not hide this company")}</InlineError> : null}
      {remove.isError ? <InlineError>{messageOf(remove.error, "We could not remove this company")}</InlineError> : null}
      {notice ? <DoneNote>{notice}</DoneNote> : null}
      {hides.isPending ? <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading your hidden companies…</p>
        : hides.isError ? <InlineError>{"We could not load your hidden companies. Nothing was changed. "}<button type="button" className="underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:shrink-0 max-gdesk:items-center max-gdesk:whitespace-nowrap" onClick={() => { void hides.refetch(); }}>Try again</button></InlineError>
        : rows.length === 0 ? <p className="mt-3 text-g-meta text-g-ink-2">You haven't hidden any companies.</p>
        : <ul className="mt-3">
          {rows.map(hide => {
            const busy = remove.isPending && remove.variables === hide.id;
            return <li key={hide.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-g-hairline last:border-0">
              <span className="min-w-0 text-g-label text-g-ink">{hide.companyName}{hide.companyDomain ? <small className="ml-2 text-g-meta text-g-ink-3">{hide.companyDomain}</small> : null}</span>
              <GoalButton variant="ghost" size="sm" busy={busy} busyLabel="Removing…" onClick={() => remove.mutate(hide.id)}>Show again</GoalButton>
            </li>;
          })}
        </ul>}
    </section>
  );
}

export function CookiePanel() {
  const [analytics, setAnalytics] = useState(() => readCookieConsent() === "all");
  const toggle = () => { const next = !analytics; saveCookieConsent(next ? "all" : "essential"); setAnalytics(next); };
  return (
    <section className="mt-8">
      <h3 className="text-g-heading text-g-ink">Cookies &amp; analytics</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">Saved on this device only. Never sold, never used for ads.</p>
      <div className="mt-2">
        <Row label="Essential" hint="Keeps you signed in and the site working. Always on."><span className="text-g-meta text-g-ink-3">Always on</span></Row>
        <Row label="Product analytics" hint="Anonymous usage recordings that help us fix and improve skipwait.me.">
          <Switch on={analytics} label="Product analytics" onChange={toggle} />
        </Row>
      </div>
    </section>
  );
}
