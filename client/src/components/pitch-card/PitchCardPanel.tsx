// PITCH-card (D-556, packet docs/plans/FEATURE-map-gaps.md): the seeker's referral-ready
// pitch card per target role, edited beside the request form's "Why me" reasons. The card
// stays on this device (never uploaded); the one GET /api/pitch-card read only fills facts
// the seeker already entered on their profile, and blanks stay blank (D-086). Every fact
// on the card is the seeker's own words; nothing is invented and SkipWait verifies none.
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { GoalButton, GoalField, GoalFieldError, useOnlineStatus } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import {
  PITCH_CARD_PATH, buildPitchCard, composePitchCardText, pitchCardDraftSchema, pitchCardPrefillResponseSchema,
  pitchCardToReasons, removePitchCard, upsertPitchCard, type PitchCard,
} from "@shared/pitchCard";
import { PitchCardFields } from "./PitchCardFields";
import {
  EMPTY_PITCH_CARD_FORM, applyPitchCardPrefill, pitchCardFormError, pitchCardFormFromCard, pitchCardFormToDraft,
  type PitchCardForm,
} from "./pitchCardForm";
import { readPitchCards, writePitchCards } from "./pitchCardStorage";

const PREFILL_ERROR = "We couldn't load your profile details. Fill the card in yourself.";
const STORAGE_ERROR = "This browser could not save your card. Check private browsing or storage settings and try again.";
const COPY_ERROR = "Copy is not available in this browser. Select the card text and copy it.";
const INPUT_CLASS = "h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12";
const TEXTAREA_CLASS = "min-h-16 w-full resize-none rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-pretty text-g-body text-g-ink focus:border-g-ink focus:shadow-g-focus focus:outline-none";

export type PitchCardPanelProps = {
  /** The current request's role title; becomes the target role only while that field is empty. */
  roleTitle?: string | null;
  signedIn?: boolean;
  /** The page's session bearer when it has one; the GET carries the session cookie either way. */
  getToken?: () => Promise<string | null>;
  onReasonChange: (index: number, value: string) => void;
};

const matchingCard = (cards: readonly PitchCard[], form: PitchCardForm): PitchCard | undefined => {
  const key = form.targetRole.trim().toLowerCase();
  return key ? cards.find(card => card.targetRole.toLowerCase() === key) : undefined;
};

export function PitchCardPanel({ roleTitle, signedIn = true, getToken, onReasonChange }: PitchCardPanelProps) {
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const online = useOnlineStatus();
  const panelId = useId();
  const selectId = useId();
  const previewId = useId();
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<PitchCard[]>(() => readPitchCards());
  const [form, setForm] = useState<PitchCardForm>(() => {
    const role = roleTitle?.trim() ?? "";
    const stored = readPitchCards();
    const existing = role ? stored.find(card => card.targetRole.toLowerCase() === role.toLowerCase()) : undefined;
    return existing ? pitchCardFormFromCard(existing) : { ...EMPTY_PITCH_CARD_FORM, targetRole: role };
  });
  const [prefill, setPrefill] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    const role = roleTitle?.trim() ?? "";
    if (!role) return;
    setForm(current => (current.targetRole.trim() === "" ? { ...current, targetRole: role } : current));
  }, [roleTitle]);

  const loadPrefill = useCallback(async () => {
    if (!signedIn) return;
    setPrefill("loading");
    try {
      const token = getTokenRef.current ? await getTokenRef.current().catch(() => null) : null;
      const response = await fetch(PITCH_CARD_PATH, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson<Record<string, unknown>>(response, "We could not load your profile details", { report: false });
      if (!response.ok) throw new Error("prefill failed");
      const parsed = pitchCardPrefillResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error("prefill failed");
      setForm(current => applyPitchCardPrefill(current, parsed.data.prefill));
      setPrefill("ready");
    } catch {
      setPrefill("error");
    }
  }, [signedIn]);

  // The profile read waits until the seeker opens the card: nothing is fetched for a closed card.
  const prefillStarted = useRef(false);
  useEffect(() => {
    if (!open || prefillStarted.current || !signedIn) return;
    prefillStarted.current = true;
    void loadPrefill();
  }, [open, signedIn, loadPrefill]);

  const formError = useMemo(() => pitchCardFormError(form), [form]);
  const draft = useMemo(() => pitchCardFormToDraft(form), [form]);
  const validDraft = useMemo(() => pitchCardDraftSchema.safeParse(draft), [draft]);
  const built = validDraft.success ? buildPitchCard(validDraft.data, new Date().toISOString()) : null;
  const saved = matchingCard(cards, form);

  const updateForm = (patch: Partial<PitchCardForm>) => {
    setForm(current => ({ ...current, ...patch }));
    if (note) setNote("");
  };

  const guard = (): PitchCard | null => {
    setNote("");
    if (!built) { setError(formError || "Check this card and try again"); return null; }
    return built;
  };

  const save = () => {
    const card = guard();
    if (!card) return;
    const next = upsertPitchCard(cards, buildPitchCard(draft, new Date().toISOString()));
    if (!writePitchCards(next)) { setError(STORAGE_ERROR); return; }
    setCards(next); setError(""); setNote("Pitch card saved on this device.");
  };

  const useInRequest = () => {
    const card = guard();
    if (!card) return;
    pitchCardToReasons(card).forEach((value, index) => onReasonChange(index, value));
    setError(""); setNote("Pitch card filled into your three reasons above. Edit them as you like.");
  };

  const copy = async () => {
    const card = guard();
    if (!card) return;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(composePitchCardText(card));
      setError(""); setNote("Pitch card copied.");
    } catch {
      setError(COPY_ERROR);
    }
  };

  const discard = () => {
    setNote("");
    const target = saved?.targetRole ?? form.targetRole.trim();
    if (!target) return;
    const next = removePitchCard(cards, target);
    if (!writePitchCards(next)) { setError(STORAGE_ERROR); return; }
    setCards(next); setError(""); setNote("Saved pitch card removed from this device.");
  };

  const pickSaved = (value: string) => {
    setError(""); setNote("");
    if (!value) { setForm({ ...EMPTY_PITCH_CARD_FORM, targetRole: roleTitle?.trim() ?? "" }); return; }
    const card = cards.find(entry => entry.targetRole === value);
    if (card) setForm(pitchCardFormFromCard(card));
  };

  return (
    <section aria-label="Pitch card" data-testid="pitch-card" className="grid gap-3 border-t border-g-hairline pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="grid gap-1.5">
          <p className="text-g-label text-g-ink">Referral pitch card</p>
          <p className="text-pretty text-g-meta text-g-ink-3">One card per target role. It stays on this device and fills your three reasons above.</p>
        </div>
        <GoalButton variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(current => !current)}>
          {open ? "Hide pitch card" : "Open pitch card"}
        </GoalButton>
      </div>

      {!online ? <p role="status" className="text-pretty text-g-meta text-g-ink-2">You&apos;re offline. You can still edit and save your card on this device.</p> : null}

      {open ? (
        <div id={panelId} className="grid gap-4">
          {prefill === "loading" ? <p role="status" className="text-g-meta text-g-ink-3">Loading your profile details…</p> : null}
          {prefill === "error" ? <p role="status" className="text-pretty text-g-meta text-g-ink-3">{PREFILL_ERROR}</p> : null}

          {cards.length > 0 ? (
            <GoalField label="Saved cards on this device" htmlFor={selectId}>
              <select id={selectId} value={saved?.targetRole ?? ""} onChange={event => pickSaved(event.target.value)} className={INPUT_CLASS}>
                <option value="">New card (not saved yet)</option>
                {cards.map(card => <option key={card.targetRole} value={card.targetRole}>{card.targetRole}</option>)}
              </select>
            </GoalField>
          ) : null}

          <PitchCardFields form={form} onChange={updateForm} />
          {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <GoalButton variant="outline" size="sm" onClick={save}>Save card</GoalButton>
            <GoalButton variant="outline" size="sm" onClick={useInRequest}>Use in this request</GoalButton>
            <GoalButton variant="outline" size="sm" onClick={() => { void copy(); }}>Copy card</GoalButton>
            {saved ? <GoalButton variant="ghost" size="sm" leadingIcon={Trash2} onClick={discard}>Remove saved card</GoalButton> : null}
          </div>
          <p role="status" className="text-pretty text-g-meta text-g-ink">{note}</p>

          {built ? (
            <GoalField label="Card text to forward" htmlFor={previewId} help="You write every fact; SkipWait checks none of them.">
              <textarea id={previewId} readOnly rows={6} value={composePitchCardText(built)} className={TEXTAREA_CLASS} />
            </GoalField>
          ) : null}
          <p className="text-pretty text-g-meta text-g-ink-3">SkipWait never verifies these facts and never uploads this card. It stays in this browser until you remove it.</p>
        </div>
      ) : null}
    </section>
  );
}
