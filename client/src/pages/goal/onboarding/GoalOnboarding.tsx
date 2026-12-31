import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalField, GoalFilterChip, GoalNum, GoalTextInput } from "@/components/goal";
import {
  CITY_MAX, COUNTRIES_MAX, GOAL_HINTS, GOAL_NAMES, LEVELS, LINK_KINDS, MAX_ROLES, ROLES, VISA_OPTIONS,
  applyOnboardingDraft, clearOnboardingDraft, completionPercent, emptyOnboarding, readOnboardingDraft, readiness, saveOnboardingDraft, toSetupPatch,
  type LinkKind, type OnboardingState,
} from "@/components/onboarding/onboardingState";
import { uploadResume, validateResumeFile } from "@/lib/resumeUpload";
import {
  ResumeAutofillBanner, ResumeAutofillFailure, onboardingAutofillPatch, useResumeAutofillSuggestions,
} from "@/components/onboarding/ResumeAutofillBanner";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

const RESUME_HINT = "PDF, Word, PNG, JPEG, up to 10 MB";

type Sync = "idle" | "loading" | "saving" | "saved" | "failed";

export default function GoalOnboarding() {
  useGoalPageTitle("onboarding");
  const { isSignedIn, getToken, openSignIn } = useAuth();
  const [{ state, revision }, setDraft] = useState(() => ({ state: emptyOnboarding(), revision: 0 }));
  const [sync, setSync] = useState<Sync>(isSignedIn ? "loading" : "idle");
  const [saveNonce, setSaveNonce] = useState(0);
  const loadedRef = useRef(false);
  const latestEditRef = useRef(0);
  const savedRevisionRef = useRef(0);
  const saveQueueRef = useRef(Promise.resolve());
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [focus, setFocus] = useState<number | null>(null);
  const [autofillAttachment, setAutofillAttachment] = useState<{ id: number; fileName: string } | null>(null);
  const [autofillDismissed, setAutofillDismissed] = useState(false);
  const [autofillApplied, setAutofillApplied] = useState(false);
  const resumeAutofill = useResumeAutofillSuggestions(autofillDismissed ? null : autofillAttachment, getToken);

  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const authHeaders = useCallback(async () => {
    const token = await getTokenRef.current();
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }, []);

  useEffect(() => {
    if (!isSignedIn) { loadedRef.current = false; setSync("idle"); return; }
    let cancelled = false;
    setSync("loading");
    (async () => {
      try {
        const response = await fetch("/api/profile/setup", { headers: await authHeaders(), credentials: "include" });
        if (!response.ok) throw new Error("load failed");
        const saved = (await response.json()) as OnboardingState;
        if (cancelled) return;
        loadedRef.current = true;
        if (latestEditRef.current === savedRevisionRef.current) {
          const draft = readOnboardingDraft();
          const restored = draft ? applyOnboardingDraft(saved, draft) : null;
          if (restored) {
            // ONBOARDING-signin-answers-lost: count the restore as an edit so the existing debounced
            // PATCH saves the merged answers to the account; the draft clears once that PATCH succeeds.
            const revision = savedRevisionRef.current + 1;
            latestEditRef.current = revision;
            setDraft({ state: restored, revision });
            setSync("saving");
          } else {
            if (draft) clearOnboardingDraft();
            setDraft({ state: saved, revision: savedRevisionRef.current });
            setSync("saved");
          }
        } else {
          clearOnboardingDraft();
          setSaveNonce(n => n + 1);
        }
      } catch { if (!cancelled) setSync("failed"); }
    })();
    return () => { cancelled = true; };
  }, [isSignedIn, authHeaders]);

  useEffect(() => {
    if (!isSignedIn || !loadedRef.current || revision === savedRevisionRef.current) return;
    let cancelled = false;
    const isCurrentEdit = () => !cancelled && revision === latestEditRef.current;
    setSync("saving");
    const timer = setTimeout(() => {
      // Each PATCH sends a full snapshot. Finish the previous write before sending the next one.
      saveQueueRef.current = saveQueueRef.current.then(async () => {
        if (!isCurrentEdit()) return;
        try {
          const headers = await authHeaders();
          if (!isCurrentEdit()) return;
          const response = await fetch("/api/profile/setup", {
            method: "PATCH", headers, credentials: "include", body: JSON.stringify(toSetupPatch(state)),
          });
          if (!response.ok) throw new Error("save failed");
          if (isCurrentEdit()) {
            savedRevisionRef.current = revision;
            setSync("saved");
            clearOnboardingDraft();
          }
        } catch {
          if (isCurrentEdit()) setSync("failed");
        }
      });
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [state, revision, isSignedIn, authHeaders, saveNonce]);

  const edit = (apply: (current: OnboardingState) => OnboardingState) => {
    // ONBOARDING-done-skips-step: keep the step the seeker is editing on screen until Done advances past it.
    setFocus(current => current ?? active);
    // Record the edit before React commits so an older response cannot acknowledge it.
    const revision = ++latestEditRef.current;
    setDraft(current => {
      const next = apply(current.state);
      // ONBOARDING-signin-answers-lost: signed-out answers go to the device draft so the full-page
      // sign-in trip keeps them; signed-in answers are saved by the effect below.
      if (!isSignedIn) saveOnboardingDraft(next);
      return { state: next, revision };
    });
  };
  const patch = (update: Partial<OnboardingState>) => edit(current => ({ ...current, ...update }));
  const toggleRole = (role: OnboardingState["roles"][number]) => edit(current => ({
    ...current,
    roles: current.roles.includes(role) ? current.roles.filter(item => item !== role) : current.roles.length >= MAX_ROLES ? current.roles : [...current.roles, role],
  }));
  const toggleLink = (link: LinkKind) => edit(current => ({
    ...current,
    links: current.links.includes(link) ? current.links.filter(item => item !== link) : [...current.links, link],
  }));
  const uploadPicked = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file || uploading || !isSignedIn) return;
    const invalid = validateResumeFile(file);
    if (invalid) { setUploadError(invalid); return; }
    setUploadError(""); setUploading(true);
    try {
      const doc = await uploadResume(file, getToken);
      patch({ resume: doc });
      setAutofillDismissed(false);
      setAutofillApplied(false);
      setAutofillAttachment(/\.pdf$/i.test(doc.fileName) ? { id: doc.id, fileName: doc.fileName } : null);
    }
    catch (reason) { setUploadError(reason instanceof Error ? reason.message : "We could not upload your resume"); }
    finally { setUploading(false); }
  };

  const items = readiness(state);
  const percent = completionPercent(items);
  const firstOpen = items.findIndex(item => !item.done);
  const active = focus ?? firstOpen;
  const ready = focus === READY_SECTION || (firstOpen === -1 && focus === null);
  // ONBOARDING-done-skips-step: Done moves past the current step to the next unfinished item, or the ready section when none follows.
  const advance = () => {
    const next = active >= 0 ? items.findIndex((item, index) => index > active && !item.done) : -1;
    setFocus(next === -1 ? READY_SECTION : next);
  };
  const autofillSuggestions = resumeAutofill.state === "ready" ? resumeAutofill.suggestions : null;
  const autofillPatch = autofillSuggestions ? onboardingAutofillPatch(state, autofillSuggestions) : null;
  const showAutofill = autofillSuggestions !== null && !autofillDismissed
    && (autofillApplied || (autofillPatch !== null && Object.keys(autofillPatch).length > 0));

  const status = !isSignedIn
    ? <>Not saved yet. Sign in to keep these answers.</>
    : sync === "failed"
      ? <>We could not save your answers. <button type="button" className="g-linklike" onClick={() => setSaveNonce(n => n + 1)}>Try again</button>.</>
      : sync === "saving" || sync === "loading"
        ? <>Saving to your account.</>
        : <>Saved to your account.</>;

  const editors: Record<number, React.ReactNode> = {
    1: <section>
      <h2 className="text-g-heading text-g-ink">Which roles are you targeting?</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">Pick up to 3. This tunes who we surface.</p>
      <div className="mt-4 flex flex-wrap gap-2">{ROLES.map(r => { const on = state.roles.includes(r); return (
        <GoalFilterChip key={r} label={r} pressed={on} onPressedChange={() => { if (on || state.roles.length < MAX_ROLES) toggleRole(r); }} />); })}</div>
      <p className="mt-2 text-g-meta text-g-ink-3"><GoalNum>{state.roles.length}</GoalNum>/<GoalNum>{MAX_ROLES}</GoalNum> selected</p>
      <div className="mt-6"><GoalField label="Experience level">
        <div className="flex flex-wrap gap-2">{LEVELS.map(l => (
          <GoalFilterChip key={l} label={l} pressed={state.level === l} onPressedChange={() => patch({ level: l })} />))}</div>
      </GoalField></div>
    </section>,
    2: <section>
      <h2 className="text-g-heading text-g-ink">Add your resume</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">Private. Shared only with a referrer after they accept your referral request.</p>
      {isSignedIn ? <>
        <label className="mt-4 flex w-full flex-col items-start gap-1 rounded-g-tile border border-g-hairline p-4 hover:bg-g-surface-hover" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void uploadPicked(event.dataTransfer.files); }}>
          <input type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="sr-only" disabled={uploading} aria-label={state.resume ? "Replace resume" : "Choose resume"} onChange={event => { void uploadPicked(event.target.files); event.currentTarget.value = ""; }} />
          <span className="text-g-label text-g-ink">{uploading ? "Uploading…" : state.resume ? state.resume.fileName : "Drop PDF or tap to choose"}</span>
          <span className="text-g-meta text-g-ink-3">{state.resume && !uploading ? "Uploaded. Tap to replace." : RESUME_HINT}</span>
        </label>
        {uploadError ? <p className="mt-2 text-g-meta text-g-crimson">{uploadError}</p> : null}
        {state.resume && !uploading ? <button type="button" className="mt-2 text-g-meta text-g-ink underline underline-offset-[3px]" aria-label={`Remove ${state.resume.fileName}`} onClick={() => { patch({ resume: null }); setUploadError(""); setAutofillAttachment(null); setAutofillDismissed(false); setAutofillApplied(false); }}>Remove</button> : null}
        {showAutofill && autofillSuggestions ? <ResumeAutofillBanner
          fileName={autofillAttachment?.fileName}
          suggestions={autofillSuggestions}
          applied={autofillApplied}
          appliedMessage="Added to Roles and Experience level. Edit them any time."
          onApply={() => {
            edit(current => {
              const next = onboardingAutofillPatch(current, autofillSuggestions);
              return Object.keys(next).length > 0 ? { ...current, ...next } : current;
            });
            setAutofillApplied(true);
          }}
          onDismiss={() => setAutofillDismissed(true)}
        /> : null}
        {!autofillDismissed && resumeAutofill.state === "failed" ? <ResumeAutofillFailure
          fileName={autofillAttachment?.fileName}
          onRetry={resumeAutofill.retry}
        /> : null}
      </> : <div className="mt-4"><GoalButton variant="outline" onClick={() => openSignIn()}>Sign in to upload</GoalButton></div>}
      <p className="mt-3 text-g-meta text-g-ink-3">No resume yet? Done skips it. You can add it before your first referral request.</p>
    </section>,
    3: <section>
      <h2 className="text-g-heading text-g-ink">Show your work</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">Optional, but referral requests with a work link stand out. Add the URLs in <Link href="/work" className="text-g-ink underline underline-offset-[3px]">My work</Link>.</p>
      <div className="mt-4 flex flex-wrap gap-2">{LINK_KINDS.map(l => { const on = state.links.includes(l); return (
        <GoalFilterChip key={l} label={l} pressed={on} onPressedChange={() => toggleLink(l)} />); })}</div>
    </section>,
    4: <section>
      <h2 className="text-g-heading text-g-ink">Where can you work?</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">{isSignedIn ? "Saved to your account. Nobody else sees it." : "Sign in to save these answers to your account."}</p>
      <div className="mt-4 grid gap-4">
      <GoalField label="Current city"><GoalTextInput value={state.city} maxLength={CITY_MAX} onChange={event => patch({ city: event.target.value })} placeholder="Bengaluru, India" /></GoalField>
      <GoalField label="Countries you can work in"><GoalTextInput value={state.countries} maxLength={COUNTRIES_MAX} onChange={event => patch({ countries: event.target.value })} placeholder="India, United Arab Emirates" /></GoalField>
      <div className="flex flex-wrap gap-2"><GoalFilterChip label="Open to remote roles" pressed={state.remote} onPressedChange={() => patch({ remote: !state.remote })} /></div>
      <GoalField label="Work authorization">
        <select className="rounded-g-control border border-g-hairline bg-transparent px-3 py-2 text-g-label text-g-ink" value={state.visa} onChange={event => { const visa = VISA_OPTIONS.find(option => option === event.target.value); if (visa) patch({ visa }); }}>{VISA_OPTIONS.map(option => <option key={option}>{option}</option>)}</select>
      </GoalField>
      </div>
    </section>,
    0: <section>
      <h2 className="text-g-heading text-g-ink">Where are you in your search?</h2>
      <p className="mt-1 text-g-meta text-g-ink-2">This only tunes what we show you. Nobody else sees it.</p>
      <div className="mt-4 flex flex-wrap gap-2">{GOAL_NAMES.map(g => (
        <GoalFilterChip key={g} label={g} pressed={state.goal === g} onPressedChange={() => patch({ goal: g })} />))}</div>
      <p className="mt-2 text-g-meta text-g-ink-3">{GOAL_HINTS[state.goal]}</p>
    </section>,
  };

  return <div data-skipwait-screen="onboarding" data-testid="goal-onboarding" className="g-scope page-content mx-auto w-full max-w-2xl pb-10">
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
      <h1 className="text-g-display text-g-ink">Get ready to ask for a referral.</h1>
      <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className={`size-(--g-dot) shrink-0 rounded-full ${sync === "failed" ? "bg-g-crimson" : "bg-g-ink"}`} />
        <span>Setup <GoalNum>{percent}</GoalNum>% complete. {status}</span></p>
    </header>

    {ready ? <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
      <h2 className="text-g-heading text-g-ink">Your next step</h2>
      <p className="mt-2 text-g-label text-g-ink">You are ready to ask.</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <GoalButton variant="primary" asChild><Link href="/explore">Find a referrer</Link></GoalButton>
        <GoalButton variant="ghost" asChild><Link href="/alerts">Set alerts</Link></GoalButton>
      </div>
    </section> : active >= 0 ? <section aria-label="Your next step" className="mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5">
      <h2 className="text-g-heading text-g-ink">Your next step</h2>
      <div className="mt-4">{editors[active] ?? null}</div>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <GoalButton variant="primary" onClick={advance}>Done</GoalButton>
        <button type="button" className="inline-flex min-h-6 items-center text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink max-gdesk:min-h-11" onClick={() => setFocus(READY_CHECKLIST_SKIP)}>Skip for now</button>
      </div>
    </section> : null}

    <section aria-label="Setup checklist" className="mt-6">
      <h2 className="px-4 text-g-label text-g-ink gdesk:px-5">The full checklist</h2>
      <ul className="mt-1">{items.map((item, i) => <li key={item.label}>
        <button type="button" onClick={() => setFocus(i)}
          className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3 text-left hover:bg-g-surface-hover gdesk:px-5">
          <span aria-hidden="true" className={`col-start-1 size-(--g-dot) rounded-full ${item.done ? "bg-g-ink" : "border-[1.5px] border-g-control-edge"}`} />
          <span className="col-start-3 text-g-meta text-g-ink-3">{item.done ? "Edit" : "Add"}</span>{" "}
          <span className="col-start-2 row-start-1 min-w-0 truncate text-g-label text-g-ink">{item.label}</span>
        </button></li>)}</ul>
    </section>
  </div>;
}

const READY_CHECKLIST_SKIP = -2;
const READY_SECTION = -1;
