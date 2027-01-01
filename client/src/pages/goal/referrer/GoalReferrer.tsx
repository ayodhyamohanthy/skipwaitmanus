// Goal /referrer (D-048-p3-referrer; packet docs/plans/D-048-referrer.md).
// Goal-first rebuild of the kit referrer workspace: one goal (open doors on
// your terms), one black commit, identity private until acceptance.
// Sign-in stays work-email OTP only: the dialog hosts the goal GoalOtpSignIn,
// and other doors verify through /verify. The server's verified-referrer
// verdict (useReferrerAccess) gates every private read - never the sign-in
// account's email domain, which misses a Google session that verified a work
// email by code. Orchestration (OTP enrollment, post-sign-in landing, claimed
// review) mirrors the kit page effect-for-effect; the claimed-request review
// reuses the kit's privacy-pinned ClaimedReview/DecisionRecorded read-only
// (D-019).
import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/_core/auth";
import { ArrowLeft, ArrowRight, BadgeCheck, BriefcaseBusiness, Check, ChevronDown, EyeOff, MailCheck, Pause, Settings2, ShieldCheck, UserRound, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { GoalButton, GoalErrorState, GoalNextStep, GoalSkeletonRows } from "@/components/goal";
import { coverageInviteSessionKey } from "@/components/WorkEmailSignIn";
import { ReferralCoverageInviteBanner } from "@/components/referrer/CoverageInviteBanner";
import { consumeReferrerOtpLanding } from "@/components/referrer/ReferrerSignInDialog";
import { ClaimedReview, DecisionRecorded, ReviewFrame, type ClaimedCompanyRequest } from "@/components/referrer/ClaimedReview";
import { CAPACITY_MAX, CAPACITY_MIN, WORK_FUNCTIONS, capacitySettingsKey, fetchCapacitySettings, orderAreas, saveCapacitySettings, type CapacitySettings, type TokenSource } from "@/components/referrer/capacitySettingsData";
import { saveReferrerPreferences } from "@/components/referrer-home/referrerData";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useReferrerAccess, type ReferrerAccessState } from "@/hooks/useReferrerAccess";
import { readApiJson } from "@/lib/apiResponse";
import { referDoorHref, referrerPageReturnTo } from "@/lib/referrerSignIn";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { applySeo } from "@/lib/seo";
import { countConfirmedVouch, readConfirmedAcceptance, recoverAcceptance } from "@/lib/vouchAcceptance";
import { normalizeAlertDomain } from "@shared/alerts";
import { JOINED_FROM_INVITE_MESSAGE, JOINED_FROM_INVITE_PENDING_MESSAGE } from "@/components/verify/verifyApi";
import type { VouchBasis } from "@shared/referralVouch";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import { isPostApprovalReferralStatus } from "@shared/referral";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";

type CompanyResponse = { error?: string; reward?: { rewarded?: boolean; reason?: string }; request?: ClaimedCompanyRequest; passedByYou?: boolean; stillOpen?: boolean };
type View = "overview" | "setup";
const alertClass = "rounded-[10px] border border-g-hairline p-3 text-g-small text-g-ink";
const WORK_EMAIL_SIGN_IN_KEY = "skipwait:employee-sign-in-email";
// Once enrolled, a failed inbox load needs only the landing, never another enrollment POST.
const WORK_EMAIL_PENDING_LANDING = "pending-landing";
// WebPushOffer loads after the page and needs only a truthy signal. A new sign-in overwrites it.
const WORK_EMAIL_LANDED = "landed";

function pendingWorkEmailHandoff() {
  try {
    const handoff = window.sessionStorage.getItem(WORK_EMAIL_SIGN_IN_KEY)?.trim().toLowerCase();
    return handoff && handoff !== WORK_EMAIL_LANDED ? handoff : "";
  } catch { return ""; }
}

function markWorkEmailHandoff(marker: typeof WORK_EMAIL_PENDING_LANDING | typeof WORK_EMAIL_LANDED) {
  try { window.sessionStorage.setItem(WORK_EMAIL_SIGN_IN_KEY, marker); } catch { /* storage is best effort */ }
}

type CompanyFetchFailure = Error & { status?: number };

/**
 * REFER-claimed-review-load-error (D-1345) and REFER-claimed-review-network-error-copy: an honest sentence for a
 * failed request (never "not available" or a raw browser "Failed to fetch"/"Load failed"); callers keep their own fallback.
 */
function claimedReadFailureMessage(reason: unknown, fallback = "We could not load this private request. Try again."): string {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) return "You are currently offline. Check your connection and try again.";
  const network = reason instanceof Error && (reason.name === "TypeError" || /failed to fetch|networkerror/i.test(reason.message));
  if (network) return "Unable to reach the server. Please check your connection and try again.";
  const message = reason instanceof Error ? reason.message.trim() : "";
  return message || fallback;
}

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

const WORKSPACE_LINKS: ReadonlyArray<{ id: View | "queue"; label: string; href: string }> = [
  { id: "overview", label: "Overview", href: "/referrer" },
  { id: "queue", label: "Request queue", href: "/queue" },
  { id: "setup", label: "Setup & capacity", href: "/referrer?view=setup" },
] as const;

/** Workspace navigation is links, not tabs: each view is a real page. */
export function GoalWorkspaceNav({ view }: { view?: View }) {
  return (
    <nav aria-label="Referrer workspace" className="flex flex-wrap gap-2">
      {WORKSPACE_LINKS.map(item => (
        <Link key={item.id} href={item.href} aria-current={view === item.id ? "page" : undefined} className={`g-hit inline-flex h-9 items-center rounded-g-control border px-3 text-g-label transition-colors ${view === item.id ? "border-g-ink font-semibold text-g-ink" : "border-g-hairline text-g-ink-2 hover:border-g-control-edge hover:text-g-ink"}`}>{item.label}</Link>
      ))}
    </nav>
  );
}

function GoalOverview({ onPreviewAsks, nextHref, inviteCompany }: { onPreviewAsks?: () => void; nextHref?: string; inviteCompany?: string }) {
  const nextLabel = inviteCompany ? `Verify your work email at ${inviteCompany}` : "Preview incoming referral requests";
  return (
    // REFER-desk-consent-band (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
    // on a first-visit phone the pinned cookie notice covers the signed-out desk's one commit. The notice
    // publishes the space it covers as `--sw-consent-height`; the block's vertical spacing collapses by that
    // band, the block pays the band as its bottom reserve and the commit as its scroll margin. Every
    // expression resolves to today's value at a 0px band, so a returning visitor's layout is unchanged.
    <section className="mt-6 grid grid-cols-1 gap-4 max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[var(--sw-consent-height,0px)]">
      <div className="max-w-[640px]">
        <GoalNextStep>
          {inviteCompany ? (
            <>
              <p className="mt-2 text-g-body font-semibold text-g-ink max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]">Help at {inviteCompany}, on your terms.</p>
              <p className="mt-1 text-g-small leading-[1.6] text-g-ink-2 max-gdesk:mt-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]">Verify your work email at {inviteCompany} to choose whether to help with referral requests there. Passing is private and always okay.</p>
            </>
          ) : (
            <>
              <p className="mt-2 text-g-body font-semibold text-g-ink max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]">Help when the fit feels right.</p>
              <p className="mt-1 text-g-small leading-[1.6] text-g-ink-2 max-gdesk:mt-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]">You decide your pace, your criteria, and every introduction. Passing is private and always okay.</p>
            </>
          )}
          <div className="mt-4 max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]">{nextHref
            ? <GoalButton variant="primary" className="max-w-full whitespace-normal max-gdesk:h-auto max-gdesk:min-h-11 max-gdesk:py-2 max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" asChild><Link href={nextHref}>{nextLabel}<ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" /></Link></GoalButton>
            : <GoalButton variant="primary" className="max-w-full whitespace-normal max-gdesk:h-auto max-gdesk:min-h-11 max-gdesk:py-2 max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]" onClick={onPreviewAsks}>{nextLabel}<ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" /></GoalButton>}</div>
        </GoalNextStep>
      </div>
      <ul className="grid max-w-[640px] gap-2">
        {([[ShieldCheck, "Your identity stays private", "Revealed only after you accept."], [Settings2, "Set a real capacity", "Pause or change it at any time."], [EyeOff, "No public ratings", "Kindness is not a performance metric."]] as const).map(([Icon, title, sub]) => (
          <li key={title} className="flex items-center gap-3 rounded-[10px] border border-g-hairline px-4 py-3">
            <Icon className="h-4 w-4 shrink-0 text-g-ink-2" aria-hidden="true" />
            <span><strong className="block text-g-label text-g-ink">{title}</strong><span className="block text-g-meta text-g-ink-3">{sub}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The one commit for a signed-in account the server has not verified yet. D-064: a coverage invite link keeps its banner and company context. */
function GoalVerifyGate({ inviteCompany, inviteCode, returnTo }: { inviteCompany?: string; inviteCode?: string; returnTo?: string }) {
  const params = new URLSearchParams();
  if (inviteCompany) params.set("company", inviteCompany);
  if (returnTo) params.set("returnTo", returnTo);
  const query = params.toString();
  const verifyHref = query ? `/verify?${query}` : "/verify";
  return (
    <section className="mt-6 max-w-[640px]">
      {inviteCompany ? <div className="mb-4"><ReferralCoverageInviteBanner companyDomain={inviteCompany} inviteCode={inviteCode} /></div> : null}
      <GoalNextStep reason="Confirm a company email with a one-time code to review the role and note before you choose. The seeker's name and resume stay hidden until you accept. After you accept, you can open the resume only while your document access is active.">
        <div className="mt-4"><GoalButton variant="primary" asChild><Link href={verifyHref}>Verify your work email<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></GoalButton></div>
      </GoalNextStep>
    </section>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab/Shift+Tab inside an open dialog so background actions stay unreachable. */
function trapTab(event: KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== "Tab" || !container) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.offsetParent !== null || el === document.activeElement);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (active === last || !container.contains(active))) { event.preventDefault(); first.focus(); }
}

const SETUP_LAST_STEP = 2;
function GoalSetupDialog({ initialStep = 0, access, onClose }: { initialStep?: number; access: ReferrerAccessState; onClose: () => void }) {
  // MOBILE-custom-dialog-back (D-217530): the setup dialog owns one marked history entry, so the phone's
  // back gesture closes it in place and keeps /referrer.
  useSheetBackClose(true, onClose);
  const { getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  // D-969: the dialog is a referrer surface too. It gates on the page's useReferrerAccess
  // verdict (same query, no extra request): a code_required session confirms its work email
  // in place, and a refused or unknown session never fetches settings or reaches a Finish
  // that can only fail.
  const stepsOpen = access.status === "unverified" || access.status === "verified";
  const settings = useQuery({ queryKey: capacitySettingsKey, queryFn: () => fetchCapacitySettings(fetchToken), retry: false, enabled: stepsOpen });
  const [step, setStep] = useState(Math.min(Math.max(initialStep, 0), SETUP_LAST_STEP));
  const [picked, setPicked] = useState("");
  const [capacity, setCapacity] = useState<number | null>(null);
  const area = picked || settings.data?.areas[0] || WORK_FUNCTIONS[0];
  const capacityValue = Math.min(CAPACITY_MAX, Math.max(CAPACITY_MIN, capacity ?? settings.data?.capacity ?? 3));
  const save = useMutation({
    mutationFn: (saved: readonly string[]) => saveReferrerPreferences(fetchToken, { preferAreas: orderAreas(area, saved), referralCapacity: capacityValue }),
    onSuccess: () => {
      for (const queryKey of [capacitySettingsKey, ["referrer-home"], ["referrer-setup"]]) void queryClient.invalidateQueries({ queryKey });
      onClose();
    },
  });
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") { trapTab(event, dialogRef.current); return; }
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const domain = settings.data?.companyDomain ?? null;
  const finish = () => {
    if (save.isPending) return;
    if (!settings.data) { void settings.refetch(); return; }
    save.mutate(settings.data.areas);
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-g-scrim p-5" onClick={onClose}>
      <section ref={dialogRef} tabIndex={-1} className="relative max-h-[calc(100dvh-40px)] w-full max-w-[440px] overflow-y-auto rounded-[10px] border border-g-hairline bg-g-surface p-6 outline-none gdesk:p-8" role="dialog" aria-modal="true" aria-labelledby={stepsOpen ? "goal-setup-title" : undefined} aria-label={stepsOpen ? undefined : "Referrer setup"} onClick={event => event.stopPropagation()}>
        <button type="button" aria-label="Close setup" onClick={onClose} className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-g-control text-g-ink-2 hover:bg-g-surface-hover hover:text-g-ink max-gdesk:size-11"><X className="h-4 w-4" aria-hidden="true" /></button>
        {stepsOpen ? (
          <>
            <Kicker>{`REFERRER SETUP · ${step + 1} OF 3`}</Kicker>
            <div className="mt-3 flex gap-1.5" aria-hidden="true">{[0, 1, 2].map(index => <span key={index} className={`h-0.5 flex-1 rounded-full ${index <= step ? "bg-g-ink" : "bg-g-hairline"}`} />)}</div>
            {step === 0 ? (
              <div className="mt-5">
                <UserRound className="h-5 w-5 text-g-ink" aria-hidden="true" />
                <h2 id="goal-setup-title" className="mt-3 text-[24px] font-semibold leading-[1.15] tracking-[-0.02em]">Your private profile.</h2>
                <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Your name is not listed publicly. Seekers see your name and title only after you accept; your work email never appears to them.</p>
                <div className="mt-4 flex items-center gap-3 rounded-[10px] border border-g-hairline p-3"><span className="grid h-9 w-9 place-items-center rounded-[8px] border border-g-hairline font-g-mono text-[13px]">?</span><span><strong className="block text-g-label">Verified person inside</strong><span className="block text-g-meta text-g-ink-3">Identity shown after acceptance</span></span></div>
              </div>
            ) : null}
            {step === 1 ? (
              <div className="mt-5">
                <MailCheck className="h-5 w-5 text-g-ink" aria-hidden="true" />
                <h2 id="goal-setup-title" className="mt-3 text-[24px] font-semibold leading-[1.15] tracking-[-0.02em]">Verify work email.</h2>
                <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">This confirms access to a company email address - not employment or employer endorsement.</p>
                {settings.isPending ? (
                  <p role="status" className="mt-4 text-g-small text-g-ink-2">Checking your work email…</p>
                ) : settings.isError ? (
                  <div className="mt-4">
                    <p role="alert" className={alertClass}>{settings.error.message || "We could not load your referrer settings."}</p>
                    <div className="mt-3"><GoalButton variant="outline" busy={settings.isFetching} busyLabel="Trying again…" onClick={() => { void settings.refetch(); }}>Try again</GoalButton></div>
                  </div>
                ) : domain ? (
                  <div className="mt-4 flex items-center gap-3 rounded-[10px] border border-g-hairline p-3" role="status"><BadgeCheck className="h-5 w-5 shrink-0 text-g-ink" aria-hidden="true" /><span><strong className="block text-g-label">Verified · {settings.data?.companyName ?? domain}</strong><span className="block text-g-meta text-g-ink-3">Work email confirmed for {domain}</span></span></div>
                ) : (
                  <div className="mt-4"><GoalButton variant="outline" asChild><Link href="/verify">Verify with a one-time code<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></GoalButton></div>
                )}
              </div>
            ) : null}
            {step === 2 ? (
              <div className="mt-5">
                <BriefcaseBusiness className="h-5 w-5 text-g-ink" aria-hidden="true" />
                <h2 id="goal-setup-title" className="mt-3 text-[24px] font-semibold leading-[1.15] tracking-[-0.02em]">Choose your lane.</h2>
                <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">Pick the main kind of role you can assess and how many referral requests you want to receive.</p>
                <label className="mt-4 block text-g-label text-g-ink">Function
                  <span className="relative mt-2 block"><select className="h-(--g-control-h) max-gdesk:h-12 w-full appearance-none rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink outline-none focus:border-g-ink" value={area} onChange={event => { setPicked(event.target.value); if (save.isError) save.reset(); }}>{WORK_FUNCTIONS.map(item => <option key={item} value={item}>{item}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-g-ink-3" aria-hidden="true" /></span>
                </label>
                <label className="mt-4 grid gap-2 text-g-label text-g-ink">
                  <span>Monthly referral capacity <strong>{capacityValue}</strong></span>
                  <input type="range" min={CAPACITY_MIN} max={CAPACITY_MAX} value={capacityValue} aria-label="Monthly referral capacity" onChange={event => { setCapacity(Number(event.target.value)); if (save.isError) save.reset(); }} className="max-gdesk:h-11 accent-g-ink" />
                </label>
                <p className="mt-1 text-g-meta text-g-ink-2">{capacityValue} referral requests each month</p>
                {settings.isError ? <p role="alert" className={`mt-3 ${alertClass}`}>{settings.error.message || "We could not load your referrer settings."} Finish tries again.</p> : null}
                {save.isError ? <p role="alert" className={`mt-3 ${alertClass}`}>{save.error.message || "We could not save your referrer settings."}</p> : null}
              </div>
            ) : null}
            <footer className="mt-6 flex justify-between gap-3">
              {step > 0 ? <GoalButton variant="ghost" onClick={() => setStep(step - 1)}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back</GoalButton> : <span />}
              {step < SETUP_LAST_STEP
                ? <GoalButton variant="primary" onClick={() => setStep(step + 1)}>Continue<ArrowRight className="h-4 w-4" aria-hidden="true" /></GoalButton>
                : <GoalButton variant="primary" busy={save.isPending || settings.isFetching} busyLabel="Saving…" onClick={finish}>Finish<Check className="h-4 w-4" aria-hidden="true" /></GoalButton>}
            </footer>
          </>
        ) : (
          <>
            <Kicker>REFERRER SETUP</Kicker>
            <div className="mt-5">
              {access.status === "error" ? (
                <GoalErrorState title="We could not check your verification." body={claimedReadFailureMessage(access.error, "Check your connection and try again.")} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} />
              ) : access.status === "code_required" ? (
                <GoalWorkEmailStepUp access={access.access} />
              ) : (
                <GoalSkeletonRows density="company" count={3} />
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const VERIFY_ANOTHER = "verify-another";
function GoalCapacityForm({ initial, getToken }: { initial: CapacitySettings; getToken: TokenSource }) {
  const queryClient = useQueryClient();
  const [, go] = useLocation();
  const [area, setArea] = useState(initial.areas[0] ?? "");
  const [capacity, setCapacity] = useState(initial.capacity);
  const [paused, setPaused] = useState(initial.paused);
  const [savedAreas, setSavedAreas] = useState(initial.areas);
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => saveCapacitySettings(getToken, { preferAreas: orderAreas(area, savedAreas), referralCapacity: capacity, paused }),
    onSuccess: next => {
      setSavedAreas(next.areas);
      // The select shows what the server kept, never only what was sent.
      setArea(next.areas[0] ?? "");
      setCapacity(next.capacity);
      setPaused(next.paused);
      setSaved(true);
      queryClient.setQueryData<CapacitySettings>(capacitySettingsKey, current => (current ? { ...current, ...next } : current));
    },
  });
  const edit = <T,>(setter: (value: T) => void) => (value: T) => { setSaved(false); setter(value); };
  const selectClass = "h-(--g-control-h) max-gdesk:h-12 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink outline-none focus:border-g-ink";
  return (
    <form className="grid gap-4 rounded-[10px] border border-g-hairline p-5" onSubmit={event => { event.preventDefault(); setSaved(false); save.mutate(); }}>
      <label className="grid gap-2 text-g-label text-g-ink">Company
        <select className={selectClass} value={initial.companyDomain ?? ""} onChange={event => { if (event.target.value === VERIFY_ANOTHER) go("/verify"); }}>
          {initial.companyDomain ? <option value={initial.companyDomain}>{initial.companyName ?? initial.companyDomain}</option> : <option value="" disabled>Select your company</option>}
          <option value={VERIFY_ANOTHER}>{initial.companyDomain ? "Verify another company" : "Verify your company"}</option>
        </select>
      </label>
      {initial.companyDomain ? null : <p className="-mt-2 text-g-meta text-g-ink-3">No verified work email yet. <Link href="/verify" className="font-semibold text-g-ink underline underline-offset-2">Verify work email</Link></p>}
      <label className="grid gap-2 text-g-label text-g-ink">Work function
        <select className={selectClass} value={area} onChange={event => edit(setArea)(event.target.value)}>
          <option value="">Choose a function</option>
          {WORK_FUNCTIONS.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="grid gap-2 text-g-label text-g-ink"><span>Monthly request capacity <strong>{capacity}</strong></span>
        <input type="range" min={CAPACITY_MIN} max={CAPACITY_MAX} value={capacity} onChange={event => edit(setCapacity)(Number(event.target.value))} className="max-gdesk:h-11 accent-g-ink" />
      </label>
      <button type="button" aria-pressed={paused} onClick={() => edit(setPaused)(!paused)} className="flex items-center justify-between gap-3 rounded-[10px] border border-g-hairline p-4 text-left">
        <span className="flex items-center gap-3"><Pause className="h-4 w-4 text-g-ink-2" aria-hidden="true" /><span><strong className="block text-g-label text-g-ink">Pause new requests</strong><span className="block text-g-meta text-g-ink-3">Existing conversations stay available.</span></span></span>
        <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${paused ? "bg-g-ink" : "bg-g-hairline"}`}><i className={`absolute top-0.5 block h-4 w-4 rounded-full bg-g-on-primary transition-all ${paused ? "left-[18px]" : "left-0.5"}`} /></span>
      </button>
      {save.isError ? <p role="alert" className={alertClass}>{save.error.message}</p> : null}
      <div><GoalButton variant="primary" type="submit" busy={save.isPending} busyLabel="Saving…">Save settings<Check className="h-4 w-4" aria-hidden="true" /></GoalButton></div>
      <span role="status" className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{saved ? `SETTINGS SAVED${paused ? " · NEW REQUESTS PAUSED" : ""}` : "PAUSED REFERRERS GET NO NEW REVIEW EMAILS"}</span>
    </form>
  );
}

export function GoalCapacityPanel({ isSignedIn, getToken, onSignIn }: { isSignedIn: boolean; getToken: TokenSource; onSignIn: () => void }) {
  const settings = useQuery({ queryKey: capacitySettingsKey, enabled: isSignedIn, retry: false, queryFn: () => fetchCapacitySettings(getToken) });
  return (
    <section className="mt-6 grid max-w-[640px] gap-4" data-skipwait-screen="referrer-setup-capacity">
      <div>
        <Kicker>AVAILABILITY</Kicker>
        <h2 className="mt-2 text-[22px] font-semibold leading-[1.15] tracking-[-0.02em]">Protect your time.</h2>
        <p className="mt-1 text-g-small text-g-ink-2">Set clear boundaries before requests arrive. Change or pause them at any time.</p>
      </div>
      {!isSignedIn ? (
        <div className="grid gap-3 rounded-[10px] border border-g-hairline p-5">
          <strong className="text-g-label text-g-ink">Sign in with your work email to set your capacity.</strong>
          <p className="text-g-small text-g-ink-2">Capacity and pause apply to private requests at the company you verify.</p>
          <div><GoalButton variant="outline" onClick={onSignIn}>Use company email<ArrowRight className="h-4 w-4" aria-hidden="true" /></GoalButton></div>
        </div>
      ) : settings.isPending ? (
        <GoalSkeletonRows density="company" count={3} />
      ) : settings.isError ? (
        <GoalErrorState title="We couldn’t load your settings" body={`${settings.error.message} Nothing changed. Your capacity and pause are as you left them.`} retry={{ label: settings.isFetching ? "Trying again…" : "Try again", onClick: () => { void settings.refetch(); } }} />
      ) : (
        <GoalCapacityForm initial={settings.data} getToken={getToken} />
      )}
    </section>
  );
}

export default function GoalReferrer() {
  const [location, go] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const currentPath = `${location}${search ? `?${search}` : ""}`;
  const doorHref = referDoorHref(currentPath);
  // REFER-request-verify-return (D-1281): the verify gate carries a waiting request through /verify.
  const verifyReturnTo = referrerPageReturnTo(currentPath);
  const { isSignedIn, getToken } = useAuth();
  const queryClient = useQueryClient();
  const access = useReferrerAccess();
  const verified = access.status === "verified";
  const inviteCompany = params.get("company")?.trim().toLowerCase() || "";
  const inviteCode = params.get("invite")?.trim() || "";
  // D-064: the signed-in unverified gate only trusts a real company domain and a bounded invite code.
  const safeInviteCompany = normalizeAlertDomain(inviteCompany) ?? "";
  const safeInviteCode = /^[A-Za-z0-9_-]{1,64}$/.test(inviteCode) ? inviteCode : "";
  // D-2200: a signed-out colleague opening a valid coverage invite link sees the invitation before signing in.
  // D-2901: the colleague invite link carries only a company, so a valid company with no invite code shows it too;
  // a supplied code that fails validation keeps the generic page (D-2200).
  const signedOutInvite = !isSignedIn && Boolean(safeInviteCompany) && (!inviteCode || Boolean(safeInviteCode));
  const claimedRequestId = Number(params.get("request"));
  const hasClaimedRequestId = Number.isInteger(claimedRequestId) && claimedRequestId > 0;
  const view: View = params.get("view") === "setup" ? "setup" : "overview";
  const safeReturnTo = params.get("returnTo") === "/post-opportunity" ? "/post-opportunity" : "";
  const workEmailHandoff = pendingWorkEmailHandoff();
  const employeeSignInEmail = workEmailHandoff === WORK_EMAIL_PENDING_LANDING ? "" : workEmailHandoff;
  const [setupStep, setSetupStep] = useState<number | null>(null);
  const [decision, setDecision] = useState<"" | "approved" | "passed" | "declined">("");
  // REFER-claimed-review-passed-state (D-4250): this account's own pass on the linked request, read back on a reload or revisit.
  const [passedState, setPassedState] = useState<{ stillOpen: boolean } | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [message, setMessage] = useState("");
  // REFER-honest-vouch (D-511): unanswered until the referrer picks; a retry after an error keeps the choice.
  const [vouch, setVouch] = useState<VouchBasis | null>(null);
  const [activeDocument, setActiveDocument] = useState(0);
  const [inboxReady, setInboxReady] = useState(false);
  const [claimedRequest, setClaimedRequest] = useState<ClaimedCompanyRequest | null>(null);
  const [inboxError, setInboxError] = useState("");
  // REFER-claimed-review-clarify (D-23000): the released pre-accept anonymous question only reads can_ask
  // while the viewer holds a current claim event; opening a pending claimed review claims it once and remounts
  // the panel once the claim resolves.
  const [claimState, setClaimState] = useState<"claimed" | "refused" | null>(null);
  const claimAttempted = useRef<Set<number>>(new Set());
  // REFER-claimed-review-load-error (D-1345): a failed claimed-request read can be retried, except a 404.
  const [claimedRetryable, setClaimedRetryable] = useState(false);
  const [claimedAttempt, setClaimedAttempt] = useState(0);
  const [workEmailError, setWorkEmailError] = useState("");
  const [coverageRewardMessage, setCoverageRewardMessage] = useState("");
  const [employeeEnrollmentReady, setEmployeeEnrollmentReady] = useState(false);
  // REFER-dialog-background-inert (D-1094): the page behind the setup dialog is inert while it is open,
  // and closing returns focus to the opener. REFER-door-referrer-pages (D-973): signed-out visitors go to
  // the /refer door instead of a sign-in dialog on this page.
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const setupDialogOpen = setupStep !== null && isSignedIn;
  const dialogOpen = setupDialogOpen;
  const wasSetupOpen = useRef(setupDialogOpen);
  useEffect(() => {
    if (wasSetupOpen.current && !setupDialogOpen) openerRef.current?.focus();
    wasSetupOpen.current = setupDialogOpen;
  }, [setupDialogOpen]);

  useEffect(() => {
    applySeo({ title: "Verify a work email to review private referrals", description: "Verify a company email once, then review private referral requests for your own company and choose whether to help. Reviewing never costs you anything.", path: "/referrer" });
  }, []);
  useEffect(() => { setClaimState(null); }, [claimedRequestId]);
  useEffect(() => { if (params.get("setup") === "work-email" && view === "overview" && isSignedIn) setSetupStep(1); }, [isSignedIn, view]);
  // D-064: a signed-in unverified colleague keeps the link's invite code in the existing session key for /verify.
  useEffect(() => {
    if (typeof window === "undefined" || !isSignedIn || access.status !== "unverified" || !safeInviteCode) return;
    try { window.sessionStorage.setItem(coverageInviteSessionKey, safeInviteCode); } catch { /* storage is best effort; the link still carries the company */ }
  }, [isSignedIn, access.status, safeInviteCode]);

  const companyFetch = async (path: string, init?: RequestInit) => {
    const token = await getToken();
    const response = await fetch(path, { ...init, headers: { ...(init?.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, credentials: "include" });
    let payload: CompanyResponse;
    try {
      payload = await readApiJson<CompanyResponse>(response, "We could not complete that private company request");
    } catch (reason) {
      // Keep the status so a 404 can be told apart from a failed read (REFER-claimed-review-load-error, D-1345).
      const failure: CompanyFetchFailure = reason instanceof Error ? reason : new Error("We could not complete that private company request");
      failure.status = response.status;
      throw failure;
    }
    if (isWorkEmailCodeRequired(response.status, payload as Record<string, unknown>)) notifyWorkEmailCodeRequired();
    if (!response.ok) {
      const failure: CompanyFetchFailure = new Error(payload.error || "We could not complete that private company request");
      failure.status = response.status;
      throw failure;
    }
    return payload;
  };

  useEffect(() => {
    if (!isSignedIn) { setEmployeeEnrollmentReady(false); return; }
    if (!employeeSignInEmail) { setEmployeeEnrollmentReady(true); return; }
    let active = true;
    const savedInviteCode = typeof window === "undefined" ? "" : window.sessionStorage.getItem(coverageInviteSessionKey) || "";
    setEmployeeEnrollmentReady(false);
    void companyFetch("/api/company-referrals/verify-work-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: employeeSignInEmail, inviteCode: savedInviteCode || undefined }) }).then(payload => {
      if (!active) return;
      markWorkEmailHandoff(WORK_EMAIL_PENDING_LANDING);
      // D-055: a completed coverage invite rewards the inviting job seeker only; skipwait.me never pays referrers.
      if (payload.reward?.rewarded) setCoverageRewardMessage(JOINED_FROM_INVITE_MESSAGE);
      else if (payload.reward?.reason === "pending_first_decision") setCoverageRewardMessage(JOINED_FROM_INVITE_PENDING_MESSAGE);
      if (savedInviteCode) window.sessionStorage.removeItem(coverageInviteSessionKey);
      setWorkEmailError("");
      // The enrollment is what makes this person verified: re-read the server verdict.
      void queryClient.invalidateQueries({ queryKey: ["referrer-access"] });
    }).catch(error => { if (active) setWorkEmailError(claimedReadFailureMessage(error, "We could not confirm this company email for private referral access.")); }).finally(() => { if (active) setEmployeeEnrollmentReady(true); });
    return () => { active = false; };
  }, [isSignedIn, employeeSignInEmail, queryClient]);

  useEffect(() => {
    if (!isSignedIn || !verified || claimedRequest || !employeeEnrollmentReady || (view === "setup" && !hasClaimedRequestId)) return;
    let active = true;
    const path = hasClaimedRequestId ? `/api/company-referrals/${claimedRequestId}` : "/api/company-referrals/inbox";
    void companyFetch(path).then(payload => {
      if (!active) return;
      if (hasClaimedRequestId) {
        if (payload.request) { setClaimedRequest(payload.request); setPassedState(null); setActiveDocument(0); }
        else if (payload.passedByYou === true) { setInboxError(""); setPassedState({ stillOpen: payload.stillOpen === true }); }
        else { setPassedState(null); setClaimedRetryable(true); setInboxError("We could not load this private request. Try again."); }
      }
    }).catch((error: unknown) => {
      if (!active) return;
      if (hasClaimedRequestId) {
        setPassedState(null);
        // REFER-claimed-review-load-error (D-1345): only a 404 says the request is not available to this account;
        // every other failure keeps the server's own message (or an honest offline/network sentence) and can be retried.
        if ((error as CompanyFetchFailure | null)?.status === 404) {
          setClaimedRetryable(false);
          setInboxError("This private request is not available to your verified employee account.");
        } else {
          setClaimedRetryable(true);
          setInboxError(claimedReadFailureMessage(error));
        }
      } else setInboxError(claimedReadFailureMessage(error, "We could not load private company requests."));
    }).finally(() => { if (active) setInboxReady(true); });
    return () => { active = false; };
  }, [isSignedIn, verified, claimedRequest, claimedRequestId, employeeEnrollmentReady, hasClaimedRequestId, view, claimedAttempt]);

  // REFER-claimed-review-clarify (D-23000): the released pre-accept anonymous question only reads can_ask while
  // the viewer holds a current claim event, and an allocated pending request has none until claimed. The email
  // landing (/referrer?request=:id) claims the pending request once (the server's idempotent claim:<userId>
  // operation) and the panel remounts after the claim resolves so it reads can_ask instead of unavailable. A
  // refusal shows in the page alert and never blocks reading the request or deciding.
  useEffect(() => {
    if (!isSignedIn || !verified || !claimedRequest || claimedRequest.status !== "pending") return;
    const requestId = claimedRequest.id;
    if (claimAttempted.current.has(requestId)) return;
    claimAttempted.current.add(requestId);
    void companyFetch(`/api/company-referrals/${requestId}/claim`, { method: "POST" })
      .then(async () => {
        setClaimState("claimed");
        // REFER-claim-deadline-refresh (D-200000000000000000000): the claim starts the 48-hour decision
        // clock (D-038-A), so re-read the request once it resolves and show the server's own deadline.
        // A failed or empty re-read invents no deadline and never blocks deciding.
        try {
          const payload = await companyFetch(`/api/company-referrals/${requestId}`);
          if (payload.request) setClaimedRequest(payload.request);
        } catch {
          /* the claim stands; without a re-read no deadline is shown */
        }
      })
      .catch((reason: unknown) => {
        setClaimState("refused");
        setInboxError(claimedReadFailureMessage(reason, "We could not claim this request for review."));
      });
  }, [isSignedIn, verified, claimedRequest]);

  const retryClaimedRequest = () => {
    if (!hasClaimedRequestId) return;
    setClaimedRetryable(false);
    setPassedState(null);
    setInboxError("");
    setInboxReady(false);
    setClaimedAttempt(value => value + 1);
  };

  useEffect(() => {
    if (!isSignedIn || !verified || !employeeEnrollmentReady || workEmailError || !inboxReady || claimedRequest || hasClaimedRequestId || inboxError || view !== "overview") return;
    const dialogLanding = consumeReferrerOtpLanding();
    if (!workEmailHandoff && !safeReturnTo && !dialogLanding) return;
    if (workEmailHandoff) markWorkEmailHandoff(WORK_EMAIL_LANDED);
    go(safeReturnTo || "/inbox");
  }, [claimedRequest, employeeEnrollmentReady, workEmailHandoff, go, hasClaimedRequestId, inboxError, inboxReady, isSignedIn, safeReturnTo, verified, view, workEmailError]);

  const decide = async (approved: boolean, declineRuleIndex?: number | null) => {
    if (!claimedRequest || deciding || (approved && !vouch)) return;
    setDeciding(true); setInboxError("");
    try {
      const result = await companyFetch(`/api/company-referrals/${claimedRequest.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: approved ? "approved" : "declined", ...(approved ? { ethicsConfirmed: true } : {}), ...(!approved && declineRuleIndex !== undefined ? { declineRuleIndex } : {}), message: message.trim() || undefined, ...(approved && vouch ? { vouchBasis: vouch } : {}) }) });
      if (approved) {
        const confirmed = readConfirmedAcceptance(result);
        if (!confirmed) throw new Error("We could not confirm this acceptance. Open the request again to check before deciding.");
        countConfirmedVouch(confirmed);
      }
      setDecision(approved ? "approved" : (result as { status?: string } | null)?.status === "declined" ? "declined" : "passed");
    } catch (error) {
      // A conflict or a lost response may still have committed: reread this account's acceptance before reporting.
      const recovered = approved ? await recoverAcceptance(claimedRequest.id, path => companyFetch(path)) : null;
      if (recovered) setDecision("approved");
      else setInboxError(claimedReadFailureMessage(error, "We could not record this referral decision"));
    }
    finally { setDeciding(false); }
  };

  if (decision) return <DecisionRecorded decision={decision} request={claimedRequest} onMessage={requestId => go(`/conversation/${requestId}?from=inbox`)} />;
  // REFER-claimed-review-passed-state (D-4250): a reload or reopened request email link after this account passed
  // reads its own passed state back (never anyone else's) instead of the false not-available sentence.
  if (isSignedIn && verified && hasClaimedRequestId && passedState) {
    if (passedState.stillOpen) return <DecisionRecorded decision="passed" request={null} onMessage={requestId => go(`/conversation/${requestId}?from=inbox`)} />;
    return (
      <ReviewFrame screen="referrer-passed" eyebrow="PRIVATE REVIEW" title="You passed privately." backHref="/inbox">
        <div className="mt-7 max-w-xl">
          <p className="text-g-body text-g-ink-2">You passed on this referral request. Your name was never shown. This referral request is no longer open.</p>
          <div className="mt-4"><GoalButton variant="primary" asChild><Link href="/inbox">Return to My Company Inbox</Link></GoalButton></div>
        </div>
      </ReviewFrame>
    );
  }
  // REFER-claimed-review-revisit-state (D-1388): a reopened email link or reload reads the already-accepted
  // request back with its post-approval status; show the recorded acceptance instead of the pending form.
  if (claimedRequest?.status !== undefined && isPostApprovalReferralStatus(claimedRequest.status)) return <DecisionRecorded decision="approved" request={claimedRequest} onMessage={requestId => go(`/conversation/${requestId}?from=inbox`)} />;

  if (isSignedIn && verified && hasClaimedRequestId) {
    if (claimedRequest) return <ClaimedReview request={claimedRequest} activeDocument={activeDocument} setActiveDocument={setActiveDocument} message={message} setMessage={setMessage} deciding={deciding} error={inboxError} vouch={vouch} setVouch={setVouch} onDecide={(approved, declineRuleIndex) => { void decide(approved, declineRuleIndex); }} clarifyKey={claimState ?? undefined} />;
    return (
      <ReviewFrame screen={inboxReady ? "referrer-review-unavailable" : "referrer-loading"} eyebrow="PRIVATE REVIEW" title="Private request" backHref="/inbox">
        <div className="mt-7 max-w-xl">
          {inboxReady ? (
            <>
              <p role="alert" className={alertClass}>{inboxError || "This private request is not available to your verified employee account."}</p>
              {claimedRetryable ? <div className="mt-4"><GoalButton variant="primary" size="sm" onClick={retryClaimedRequest}>Try again</GoalButton></div> : null}
            </>
          ) : <GoalSkeletonRows density="company" count={3} />}
        </div>
      </ReviewFrame>
    );
  }

  const overviewAlert = isSignedIn && view === "overview" ? workEmailError || inboxError : "";

  const workspace = (() => {
    if (!isSignedIn) {
      const signedOut = view === "setup"
        ? <GoalCapacityPanel isSignedIn={false} getToken={getToken} onSignIn={() => go(doorHref)} />
        : <GoalOverview nextHref={doorHref} inviteCompany={signedOutInvite ? safeInviteCompany : undefined} />;
      if (!signedOutInvite) return signedOut;
      return <><div className="mt-6 max-w-[640px]"><ReferralCoverageInviteBanner companyDomain={safeInviteCompany} inviteCode={safeInviteCode || undefined} /></div>{signedOut}</>;
    }
    if (access.status === "checking") return <div className="mt-6 max-w-[640px]"><GoalSkeletonRows density="company" count={3} /></div>;
    if (access.status === "error") return <div className="mt-6 max-w-[640px]"><GoalErrorState title="We could not check your verification." body={claimedReadFailureMessage(access.error, "Check your connection and try again.")} retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} /></div>;
    if (access.status === "unverified") return <GoalVerifyGate inviteCompany={safeInviteCompany || undefined} inviteCode={safeInviteCode || undefined} returnTo={verifyReturnTo === "/referrer-setup" ? undefined : verifyReturnTo} />;
    // D-057: a personal-login session confirms the work email in place, never through the code sign-in.
    if (access.status === "code_required") return <GoalWorkEmailStepUp access={access.access} />;
    return view === "setup" ? <GoalCapacityPanel isSignedIn getToken={getToken} onSignIn={() => go(doorHref)} /> : <GoalOverview onPreviewAsks={() => go("/queue")} />;
  })();

  return (
    <div data-skipwait-screen={isSignedIn ? `referrer-${view}` : "referrer-sign-in"} className="page-content bg-g-canvas font-g-sans text-g-ink">
      <div inert={dialogOpen ? true : undefined} aria-hidden={dialogOpen ? "true" : undefined}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Kicker>REFERRAL DESK</Kicker>
            <h1 className="mt-3 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] max-gdesk:mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]">{REFERRAL_DESK_PITCH}</h1>
            <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2 max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]">Open doors, on your terms: choose the requests you believe in and keep your identity private until you accept.</p>
          </div>
          {isSignedIn
            ? <GoalButton ref={openerRef} variant="outline" onClick={() => setSetupStep(0)}>Set up as a referrer<ArrowRight className="h-4 w-4" aria-hidden="true" /></GoalButton>
            : <GoalButton variant="outline" asChild><Link href={doorHref}>Set up as a referrer<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></GoalButton>}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]">
          <GoalWorkspaceNav view={view} />
          <Link href="/referrer/impact" className="g-hit inline-flex items-center gap-1 text-g-meta text-g-ink-2 underline underline-offset-2 hover:text-g-ink">Your private impact<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
        </div>
        {workspace}
        {coverageRewardMessage && view === "overview" ? <p role="status" className="mt-6 max-w-[640px] rounded-[10px] border border-g-hairline p-3 text-g-small text-g-ink-2">{coverageRewardMessage}</p> : null}
        {overviewAlert ? <p role="alert" className={`mt-6 max-w-[640px] ${alertClass}`}>{overviewAlert}</p> : null}
      </div>
      {setupDialogOpen ? <GoalSetupDialog initialStep={setupStep ?? 0} access={access} onClose={() => setSetupStep(null)} /> : null}
    </div>
  );
}
