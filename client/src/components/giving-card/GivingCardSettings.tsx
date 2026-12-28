// GIVING-card (D-557): the referrer's opt-in controls and preview. Off by default, revocable at
// any time, and each placement checked independently. Reads and writes the one strict endpoint.
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalErrorState, GoalSkeletonRows } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import {
  GIVING_CARD_DEFAULT_SETTINGS, GIVING_CARD_LOAD_ERROR, GIVING_CARD_ME_PATH, GIVING_CARD_NEVER_RANKED_LINE,
  GIVING_CARD_OPT_IN_LINE, GIVING_CARD_SAVE_ERROR, givingCardOwnerResponseSchema,
  type GivingCardOwnerResponse, type GivingCardSettings,
} from "@shared/givingCard";
import { GivingCard } from "./GivingCard";
import { GivingCardShareLine } from "./GivingCardShareLine";

const PLACEMENTS: Array<{ key: keyof Omit<GivingCardSettings, "enabled">; label: string }> = [
  { key: "showOnLink", label: "On my referral link and public page" },
  { key: "showOnLinkedIn", label: "In my LinkedIn share line" },
  { key: "showBesideName", label: "Beside my name for seekers at my company" },
];

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

function Checkbox({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-g-label text-g-ink max-gdesk:min-h-11 max-gdesk:items-center">
      <input type="checkbox" className="mt-0.5 size-4 accent-g-ink" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function GivingCardSettings() {
  const { getToken } = useAuth();
  const [data, setData] = useState<GivingCardOwnerResponse | null>(null);
  const [draft, setDraft] = useState<GivingCardSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  const load = useCallback(async () => {
    setLoading(true); setError(""); setSaveError(""); setSaved(false);
    try {
      const token = await getToken();
      const response = await fetch(GIVING_CARD_ME_PATH, { credentials: "include", cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await readApiJson<Record<string, unknown>>(response, GIVING_CARD_LOAD_ERROR);
      if (!response.ok) {
        const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
        throw new Error(typeof message === "string" && message ? message : GIVING_CARD_LOAD_ERROR);
      }
      const parsed = givingCardOwnerResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(GIVING_CARD_LOAD_ERROR);
      setData(parsed.data); setDraft(parsed.data.settings);
    } catch (reason) {
      setData(null); setDraft(null);
      setError(reason instanceof Error && reason.message ? reason.message : GIVING_CARD_LOAD_ERROR);
    } finally { setLoading(false); }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onOnline = () => { setOnline(true); void load(); };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [load]);

  const save = async () => {
    if (!draft || saving || !online) return;
    setSaving(true); setSaveError(""); setSaved(false);
    try {
      const token = await getToken();
      const response = await fetch(GIVING_CARD_ME_PATH, {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(draft),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, GIVING_CARD_SAVE_ERROR);
      if (!response.ok) {
        const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
        throw new Error(typeof message === "string" && message ? message : GIVING_CARD_SAVE_ERROR);
      }
      const parsed = givingCardOwnerResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(GIVING_CARD_SAVE_ERROR);
      setData(parsed.data); setDraft(parsed.data.settings); setSaved(true);
    } catch (reason) {
      setSaveError(reason instanceof Error && reason.message ? reason.message : GIVING_CARD_SAVE_ERROR);
    } finally { setSaving(false); }
  };

  if (!online) {
    return (
      <section aria-label="Giving card settings" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>GIVING CARD</Kicker>
        <p role="status" className="mt-2 text-g-small text-g-ink-2">You&apos;re offline. Reconnect to change your giving card.</p>
      </section>
    );
  }
  if (loading && !data && !error) {
    return (
      <section aria-label="Giving card settings" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>GIVING CARD</Kicker>
        <GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />
      </section>
    );
  }
  if (error || !data || !draft) {
    return (
      <section aria-label="Giving card settings" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>GIVING CARD</Kicker>
        <GoalErrorState title={GIVING_CARD_LOAD_ERROR} body={error || "Check your connection and try again."} retry={{ label: "Try again", onClick: () => { void load(); } }} className="px-0" />
      </section>
    );
  }

  const set = (patch: Partial<GivingCardSettings>) => { setDraft(current => current ? { ...current, ...patch } : current); setSaved(false); setSaveError(""); };
  return (
    <section aria-label="Giving card settings" className="mt-4 rounded-[10px] border border-g-hairline p-4">
      <Kicker>GIVING CARD</Kicker>
      <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">{GIVING_CARD_OPT_IN_LINE} {GIVING_CARD_NEVER_RANKED_LINE}</p>
      <div className="mt-3 grid gap-2">
        <Checkbox checked={draft.enabled} label="Share my giving card publicly" onChange={next => set({ enabled: next })} />
        <fieldset className="mt-1 grid gap-2 border-t border-g-hairline pt-2">
          <legend className="text-g-meta text-g-ink-3">Show it</legend>
          {PLACEMENTS.map(placement => (
            <Checkbox key={placement.key} checked={draft[placement.key]} label={placement.label} onChange={next => set({ [placement.key]: next } as Partial<GivingCardSettings>)} />
          ))}
        </fieldset>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <GoalButton size="sm" variant="primary" busy={saving} busyLabel="Saving…" onClick={() => { void save(); }}>Save giving card</GoalButton>
        {saved ? <span role="status" className="text-g-meta text-g-ink-2">Saved. {draft.enabled ? "Your card shows only where you chose." : "Your card is hidden."}</span> : null}
      </div>
      {saveError ? <p role="alert" className="mt-2 text-g-meta font-semibold text-g-ink">{saveError}</p> : null}
      <div className="mt-4 border-t border-g-hairline pt-3">
        <p className="text-g-meta text-g-ink-3">Preview {draft.enabled ? "· public card" : "· hidden until you turn it on"}</p>
        <GivingCard card={data.card} showPrivacyLine className="mt-2" />
        {draft.enabled && draft.showOnLinkedIn ? <GivingCardShareLine card={data.card} shareUrl={data.shareUrl} /> : null}
      </div>
    </section>
  );
}

export const GIVING_CARD_DEFAULT_DRAFT: GivingCardSettings = { ...GIVING_CARD_DEFAULT_SETTINGS };
