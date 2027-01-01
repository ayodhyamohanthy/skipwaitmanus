// Goal /verify (D-048-p3-verify; packet docs/plans/D-048-auth.md).
// Goal-first rebuild of the work-email code step a referrer must pass before
// they can review a referral request. /verify is wrapped in AppShell, whose
// W0 frame is already the goal shell, so this body carries no second frame.
// The data and API flow is the kit page's, imported read-only: the directory
// hook, verifyApi's three calls, referrerData's two reads and
// referrerSignInHref. Nothing here changes who may sign in or what a code
// proves (D-030, D-049, D-057).
import { ArrowLeft, ArrowRight, BadgeCheck, Check, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalCodeHelp, GoalField, GoalNextStep, GoalSkeletonRows, GoalTextInput, CODE_RESEND_SECONDS, codeResentMessage, resendRefusalText, resendWaitSeconds, useOnlineStatus, useCodeResendCountdown } from "@/components/goal";
import { ReferrerFears } from "@/components/refer/ReferrerFears";
import { checkWorkEmailCode, enrollWorkEmail, JOINED_FROM_INVITE_MESSAGE, JOINED_FROM_INVITE_PENDING_MESSAGE, sendWorkEmailCode, VerifyRequestError } from "@/components/verify/verifyApi";
import { normalizeAlertDomain } from "@shared/alerts";
import { companyInitialsFromDomain, companySlugFromDomain } from "@shared/companies";
import { fetchCompanyAccess, fetchProfileHandle, fetchReferrerInboxCount, fetchReferrerPreferences, hasReferrerPreferences, type TokenSource } from "@/components/referrer-home/referrerData";
import { FindCandidatesEntry } from "@/pages/goal/referrer/FindCandidates";
import { usePersistFn } from "@/hooks/usePersistFn";
import { trackClarityEvent } from "@/lib/clarity";
import { referDoorHref, referrerPageReturnTo, safeReturnTo } from "@/lib/referrerSignIn";
import { ReferrerPasskeySignInLink, useReferrerPasskeyLead } from "../sign-in/ReferrerPasskeySignIn";
import { findCompanyByDomain, useCompanyDirectory, type PublicCompany } from "@/lib/companyDirectory";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Refer someone at your company." } as const;

// Client-side pre-checks and the resend window mirror the kit page's own
// behaviour (Verify.tsx): the server stays the authority for every one of
// them, and every server answer is shown in the server's words.
const PERSONAL_DOMAINS = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me"];
const MAX_ATTEMPTS = 5;
const EMPTY_CODE = ["", "", "", "", "", ""];
const LOCKED_MESSAGE = "Too many tries. For your safety, wait 15 minutes, then send a new code.";
const INVITE_CODE = /^[A-Za-z0-9_-]{1,64}$/;
/** REFER-verify-company-context (D-1012): a listed company slug carried by ?company=. */
const COMPANY_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Same key WorkEmailSignIn exports as coverageInviteSessionKey; kept local so this goal page reaches no unaudited module (D-241). */
const COVERAGE_INVITE_SESSION_KEY = "skipwait:company-coverage-invite";

/** D-064: the coverage invite code a signed-in colleague carried from /referrer (session key, or a safe invite query param). */
function readCoverageInviteCode(): string {
  if (typeof window === "undefined") return "";
  let stored = "";
  try { stored = window.sessionStorage.getItem(COVERAGE_INVITE_SESSION_KEY) ?? ""; } catch { stored = ""; }
  const fromQuery = new URLSearchParams(window.location.search).get("invite") ?? "";
  const candidate = (fromQuery || stored).trim();
  return INVITE_CODE.test(candidate) ? candidate : "";
}

/** D-064: the invite link's company domain, only when it is a real domain. */
function readCoverageCompany(): { domain: string; slug: string } {
  if (typeof window === "undefined") return { domain: "", slug: "" };
  const raw = (new URLSearchParams(window.location.search).get("company") ?? "").trim().toLowerCase();
  const domain = normalizeAlertDomain(raw) ?? "";
  if (domain) return { domain, slug: "" };
  // REFER-verify-company-context (D-1012): a listed company may also arrive by its slug.
  return { domain: "", slug: COMPANY_SLUG.test(raw) ? raw : "" };
}

/** REFER-request-verify-return (D-1281): the safe same-origin return target carried by the verify link. */
function readReturnTo(): string {
  if (typeof window === "undefined") return "";
  return safeReturnTo(new URLSearchParams(window.location.search).get("returnTo"), "");
}

type Step = "company" | "email" | "code" | "done";
const STEP_ORDER: Step[] = ["company", "email", "code", "done"];
const STAGES = ["Company", "Work email", "Code", "Verified"] as const;

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

/**
 * D-491 (3): the server's own 429 words, with its Retry-After wait in plain
 * seconds when it named one. The server owns code limits and locks; this
 * screen never invents a longer wait.
 */
const serverWaitMessage = (reason: VerifyRequestError): string => {
  const words = reason.message.trim() || "Too many tries.";
  const retryAfter = reason.retryAfterSeconds;
  const namedWait = retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter > 0;
  if (namedWait) return resendRefusalText(words, retryAfter);
  return words.endsWith(".") ? words : `${words}.`;
};

/** Where "View my profile" goes: the public page when a handle exists, else the handle field. */
const profileHref = (handle: string | null | undefined) => (handle ? `/p/${encodeURIComponent(handle)}` : "/profile?focus=handle");

/** REFER-home-reverify-context (D-33000): a radio slug for the signed-in account's unlisted work domain that never collides with a listed card. */
function ownDomainSlug(domain: string, companies: readonly PublicCompany[]): string {
  const base = `own-${companySlugFromDomain(domain)}`.slice(0, 48);
  let slug = base;
  for (let n = 2; companies.some(item => item.slug === slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

/** REFER-unlisted: a factual card for a real work domain the directory does not list; the name is the domain, no invented fields. */
function unlistedCompanyCard(domain: string, companies: readonly PublicCompany[]): PublicCompany {
  return {
    slug: ownDomainSlug(domain, companies),
    name: domain,
    initials: companyInitialsFromDomain(domain),
    industry: "",
    location: "",
    functions: [],
    blurb: "",
    domains: [domain],
  };
}

/** Dot-and-text stages: /verify's four steps map onto none of GoalStatus's ask states. */
function StageLine({ current }: { current: number }) {
  return (
    <ol className="mt-5 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Verification progress">
      {STAGES.map((label, index) => (
        <li key={label} aria-current={index === current ? "step" : undefined} className="flex items-center gap-2">
          <span aria-hidden="true" className={`size-1.5 rounded-full ${index <= current ? "bg-g-ink" : "bg-g-hairline"}`} />
          <span className={`text-g-meta ${index === current ? "font-semibold text-g-ink" : "text-g-ink-3"}`}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** The one frame every state shares: the goal line is the only h1 on the page. */
function Frame({ screen, stage, children }: { screen: string; stage: number; children: ReactNode }) {
  return (
    <div data-skipwait-screen={screen} data-goal-page="verify" className="g-scope mx-auto w-full max-w-[1120px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8 max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]">
      <header className="max-w-[720px]">
        <h1 className="text-balance text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-3 max-w-[620px] text-g-body text-g-ink-2">A one-time code to your work email confirms where you work today. People see a verified badge — never your address.</p>
      </header>
      <StageLine current={stage} />
      {/* REFER-door-setup-verify-consent-band: on a first-visit phone the pinned consent card sits over the
          signed-out sign-in commit at 360x640, so the frame's spacing collapses by the published band
          (--sw-consent-height); with the card gone (0px band) the spacing is today's. */}
      <div className="mt-6 max-w-[760px] max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]">{children}</div>
    </div>
  );
}

function Stage({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={className ?? "mt-3"}>
      <h2 className="text-g-heading text-g-ink">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The done panel. Both reads are independent and neither blocks the badge:
 * a failed preference read offers a retry before choosing the next step,
 * and a failed handle read falls back to the handle field.
 */
function VerifiedResult({ company, fetchToken, inviteOutcome = null, returnTo = "" }: { company: Pick<PublicCompany, "name" | "initials">; fetchToken: TokenSource; inviteOutcome?: "rewarded" | "pending" | null; returnTo?: string }) {
  const preferences = useQuery({ queryKey: ["goal-verify", "referrer-preferences"], queryFn: () => fetchReferrerPreferences(fetchToken), retry: false, staleTime: 60_000 });
  const handle = useQuery({ queryKey: ["goal-verify", "profile-handle"], queryFn: () => fetchProfileHandle(fetchToken), retry: false, staleTime: 60_000 });
  // REFER-verify-candidates-entry-verdict (D-3701): the done panel asks the server whether this account can use
  // candidate search, as the referrer home already does (BUG-3347); while the verdict is loading or failed the
  // entry stays hidden, so an ineligible account never sees it or fires the aggregate route that answers 403.
  const searchVerdict = useQuery({ queryKey: ["goal-verify", "referrer-search-verdict"], queryFn: () => fetchCompanyAccess(fetchToken, { referrerSearch: true }), retry: false, staleTime: 60_000 });
  // REFER-verify-waiting-requests (D-9999): the server hands the company's waiting requests to a
  // newly verified referrer at once. Only a real count from their own inbox is shown; a pending,
  // zero or failed read keeps today's next step exactly as it is (never an invented zero, D-086).
  const inboxCount = useQuery({ queryKey: ["goal-verify", "inbox-count"], queryFn: () => fetchReferrerInboxCount(fetchToken), retry: false, staleTime: 60_000 });
  const waitingCount = inboxCount.data ?? 0;
  const reviewLabel = waitingCount === 1 ? "Review the request" : `Review ${waitingCount} requests`;
  // Only an empty returnTo may be redirected to the queue; an explicit safe returnTo (D-1281/D-1407)
  // or a request target keeps today's finishHref/finishLabel.
  const showWaitingReview = !returnTo && waitingCount > 0;
  const waitingLine = showWaitingReview
    ? `${waitingCount === 1 ? "1 referral request is waiting for your review" : `${waitingCount} referral requests are waiting for your review`} at ${company.name}.`
    : undefined;
  const primaryFunction = preferences.data?.preferAreas[0];
  const hasPreferences = hasReferrerPreferences(preferences.data);
  const checkingPreferences = preferences.isPending || preferences.isFetching;
  // REFER-request-verify-return (D-1281): a safe same-origin returnTo becomes the post-verify
  // primary link; a waiting-request target gets its own label, everything else keeps today's.
  // REFER-conversation-unverified-gate (D-1407): only a real /referrer?request=<n> or /queue?request=<n>
  // target is a request target; any other safe page return keeps its href with a truthful label.
  const requestReturnTo = returnTo ? referrerPageReturnTo(returnTo) : "/referrer-setup";
  const targetsRequest = /^\/(?:referrer|queue)\?request=\d+$/.test(requestReturnTo);
  const finishHref = showWaitingReview ? "/queue" : targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup");
  const finishLabel = showWaitingReview
    ? reviewLabel
    : targetsRequest
      ? "Review the request"
      : returnTo
        ? /^\/conversation\/[^/?#]+/.test(returnTo) ? "Open the conversation" : "Continue"
        : hasPreferences ? "Go to referrer home" : "Set up referring";
  const reason = preferences.isSuccess && !checkingPreferences
    ? waitingLine ?? (hasPreferences ? "Your referral preferences are saved. Continue to your referrer home." : "Choose the roles you can review and how many referral requests fit your week.")
    : undefined;
  return (
    <GoalNextStep reason={reason}>
      <div className="mt-3 flex items-center gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-g-tile border border-g-hairline"><BadgeCheck className="size-5 text-g-ink" strokeWidth={1.75} /></span>
        <p className="text-g-heading text-g-ink">You&apos;re verified at {company.name}.</p>
      </div>
      <p className="mt-3 text-g-meta leading-[1.6] text-g-ink-2">People whose referral requests you review see a verified badge at {company.name}. Your work email stays hidden from seekers; they see your name and title only after you accept one.</p>
      {inviteOutcome ? <p role="status" className="mt-3 text-g-meta leading-[1.6] text-g-ink-2">{inviteOutcome === "rewarded" ? JOINED_FROM_INVITE_MESSAGE : JOINED_FROM_INVITE_PENDING_MESSAGE}</p> : null}
      <div className="mt-4 rounded-g-tile border border-g-hairline p-4">
        <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">What people see</p>
        <div className="mt-3 flex items-center gap-3">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-g-tile border border-g-hairline text-g-meta font-semibold">{company.initials}</span>
          <span>
            <strong className="flex items-center gap-1 text-g-label text-g-ink">Someone at {company.name} <BadgeCheck aria-hidden="true" className="size-4" strokeWidth={1.75} /></strong>
            <small className="block text-g-meta text-g-ink-3">Verified via work email{primaryFunction ? ` · ${primaryFunction}` : ""}</small>
          </span>
        </div>
      </div>
      <p className="mt-3 text-g-meta text-g-ink-3">Your badge stays on your account. Verify again here if your work email changes.</p>
      {/* RSEARCH-release (D-460/D-526): supply hook in the verify flow; hidden while the switch is off.
          REFER-verify-candidates-entry-verdict (D-3701): mounted only when the server's verdict allows it. */}
      <FindCandidatesEntry className="mt-4" getToken={fetchToken} available={searchVerdict.data?.referrerSearchAvailable === true} />
      <div className="mt-4">
        <GoalButton variant="outline" asChild><Link href={profileHref(handle.data)}>View my profile</Link></GoalButton>
      </div>
      <div className="mt-5">
        {checkingPreferences ? (
          <p role="status" className="text-g-meta text-g-ink-2">Checking your referral preferences…</p>
        ) : preferences.isError ? (
          <>
            <p role="alert" className="mb-3 rounded-g-tile border border-g-crimson p-4 text-g-meta text-g-ink">{preferences.error.message}</p>
            {/* REFER-verify-done-return: the verification succeeded and the carried destination is computed from
                returnTo alone, so a failed preferences read never drops it. With no returnTo the failed read decides
                the default destination, so the branch stays as it was. */}
            <div className="flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" onClick={() => { void preferences.refetch(); }}>Try again</GoalButton>
              {returnTo ? <GoalButton variant="outline" touch="large" asChild><Link href={finishHref}>{finishLabel}<ArrowRight className="size-4" aria-hidden="true" /></Link></GoalButton> : null}
            </div>
          </>
        ) : (
          <>
            <GoalButton variant="primary" touch="large" asChild><Link href={finishHref}>{finishLabel}<ArrowRight className="size-4" aria-hidden="true" /></Link></GoalButton>
            {showWaitingReview ? <GoalButton variant="outline" className="ml-2" asChild><Link href="/referrer-setup">Set up referring</Link></GoalButton> : null}
          </>
        )}
      </div>
    </GoalNextStep>
  );
}

export default function GoalVerify() {
  useGoalPageTitle("verify");
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const passkeyLeads = useReferrerPasskeyLead(isLoaded && !isSignedIn);
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [step, setStep] = useState<Step>("company");
  const [company, setCompany] = useState("");
  const [companyQuery, setCompanyQuery] = useState("");
  const [inviteCode] = useState(readCoverageInviteCode);
  const [companyParam] = useState(readCoverageCompany);
  const [returnTo] = useState(readReturnTo);
  const [inviteOutcome, setInviteOutcome] = useState<"rewarded" | "pending" | null>(null);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [sending, setSending] = useState(false);
  const [code, setCode] = useState(EMPTY_CODE);
  const [codeError, setCodeError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const { resendIn, setResendIn } = useCodeResendCountdown();
  const [sentAgain, setSentAgain] = useState("");
  // A correct code yields a single-use receipt; keep it in memory only, so a
  // failed enrolment retries without spending a new code.
  const [receipt, setReceipt] = useState("");
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const directory = useCompanyDirectory();
  const companies = directory.data?.companies ?? [];
  const companyFilter = companyQuery.trim().toLowerCase();
  const visibleCompanies = companyFilter
    ? companies.filter(item => item.name.toLowerCase().includes(companyFilter) || item.domains.some(domain => domain.toLowerCase().includes(companyFilter)))
    : companies;
  const matchedCompany = companyParam.domain
    ? companies.find(item => item.domains.some(domain => domain.toLowerCase() === companyParam.domain))
    : companyParam.slug
      ? companies.find(item => item.slug === companyParam.slug)
      : undefined;
  // REFER-home-reverify-context (D-33000): when no listed company is selected, read the signed-in account's own
  // known work domain from the existing access read and offer it as a selectable company, even when the directory
  // has no card for it. Signed-out accounts and accounts with no work domain keep D-997's no-selection behavior.
  const ownDomainRead = useQuery({
    queryKey: ["goal-verify", "own-work-domain"],
    queryFn: () => fetchCompanyAccess(fetchToken),
    enabled: isLoaded && isSignedIn && Boolean(directory.data) && !matchedCompany,
    retry: false,
    staleTime: 60_000,
  });
  const ownDomain = normalizeAlertDomain(ownDomainRead.data?.domain ?? null) ?? "";
  const ownListedCompany = ownDomain ? findCompanyByDomain(companies, ownDomain) : undefined;
  const ownUnlistedCompany: PublicCompany | undefined = ownDomain && !ownListedCompany ? unlistedCompanyCard(ownDomain, companies) : undefined;
  // REFER-unlisted: a real ?company= domain the listed directory does not have (a coverage invite or a
  // discovered-company link) is offered as the same factual card and default selected; a bare /verify
  // keeps today's picker, and a listed match still wins.
  const carriedUnlistedCompany: PublicCompany | undefined = companyParam.domain && !matchedCompany && ownUnlistedCompany?.domains[0] !== companyParam.domain
    ? unlistedCompanyCard(companyParam.domain, companies)
    : undefined;
  const unlistedOptions = [ownUnlistedCompany, carriedUnlistedCompany].filter((item): item is PublicCompany => Boolean(item));
  const ownCompany = ownListedCompany ?? ownUnlistedCompany;
  const pickedCompany = companies.find(item => item.slug === company) ?? unlistedOptions.find(item => item.slug === company);
  const selected = pickedCompany ?? matchedCompany ?? carriedUnlistedCompany ?? ownCompany;
  const matchesCompanyFilter = (item: PublicCompany) => !companyFilter || item.name.includes(companyFilter) || item.domains.some(domain => domain.toLowerCase().includes(companyFilter));
  const visibleUnlistedOptions = unlistedOptions.filter(matchesCompanyFilter);
  const visibleCompanyOptions = visibleUnlistedOptions.length ? [...visibleUnlistedOptions, ...visibleCompanies] : visibleCompanies;
  const primaryDomain = selected?.domains[0] ?? "";
  const locked = attempts >= MAX_ATTEMPTS;
  const entered = code.join("");

  const backToEmail = () => { setReceipt(""); setCodeError(""); setSentAgain(""); setResendIn(0); setStep("email"); };

  const sendCode = async (from: "email" | "code") => {
    const showError = from === "email" ? setEmailError : setCodeError;
    const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
    if (!selected) { setStep("company"); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) { setEmailError(`Enter a full email address, like you@${primaryDomain}`); return; }
    if (PERSONAL_DOMAINS.includes(domain)) { setEmailError(`Personal inboxes can't prove where you work. Use your ${selected.name} email.`); return; }
    if (!selected.domains.includes(domain)) { setEmailError(`This doesn't match ${selected.name}. ${selected.name} emails end in @${primaryDomain}.`); return; }
    if (sending) return;
    showError(""); setSending(true);
    try {
      await sendWorkEmailCode(email.trim(), fetchToken);
      if (from === "code") { setCodeError(""); setSentAgain(codeResentMessage(email.trim())); }
      else { setCode(EMPTY_CODE); setCodeError(""); setSentAgain(""); }
      setAttempts(0); setReceipt(""); setResendIn(CODE_RESEND_SECONDS); setStep("code");
      setTimeout(() => inputs.current[0]?.focus(), 50);
    } catch (reason) {
      const refused = reason instanceof VerifyRequestError && reason.status === 429;
      showError(refused ? resendRefusalText(messageOf(reason, "We could not send the verification code"), reason.retryAfterSeconds) : messageOf(reason, "We could not send the verification code"));
      if (refused) setResendIn(resendWaitSeconds(reason.retryAfterSeconds));
    }
    finally { setSending(false); }
  };

  // Paste lands in whichever box has focus. A 6-digit code always fills the
  // row from the first box, so no leading digit is lost to an occupied box.
  const pasteCode = (event: ClipboardEvent<HTMLInputElement>) => {
    const digits = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (digits.length < 2) return;
    event.preventDefault();
    setCodeError("");
    setCode([...digits.split(""), ...EMPTY_CODE.slice(digits.length)]);
    inputs.current[Math.min(digits.length, 5)]?.focus();
  };

  const setDigit = (index: number, value: string) => {
    let digits = value.replace(/\D/g, "");
    setCodeError("");
    // Typing over a filled box gives two characters; keep the one just typed.
    if (digits.length === 2 && code[index]) digits = digits.slice(-1);
    if (digits.length > 1) {
      const next = digits.slice(0, 6).split("");
      setCode([...next, ...EMPTY_CODE.slice(next.length)]);
      inputs.current[Math.min(next.length, 5)]?.focus();
      return;
    }
    const next = [...code];
    next[index] = digits;
    setCode(next);
    if (digits && index < 5) inputs.current[index + 1]?.focus();
  };

  const check = async () => {
    if (verifying || locked || (!receipt && entered.length < 6)) return;
    setVerifying(true); setCodeError("");
    try {
      let proof = receipt;
      if (!proof) {
        try { proof = await checkWorkEmailCode(email.trim(), entered, fetchToken); }
        catch (reason) {
          if (reason instanceof VerifyRequestError && reason.status === 429) { setCodeError(serverWaitMessage(reason)); return; }
          if (!(reason instanceof VerifyRequestError) || reason.status !== 400) { setCodeError(messageOf(reason, "We could not verify the code")); return; }
          const count = attempts + 1;
          const left = MAX_ATTEMPTS - count;
          setAttempts(count);
          setCodeError(left <= 0 ? LOCKED_MESSAGE : `${reason.message} ${left} ${left === 1 ? "try" : "tries"} left.`);
          return;
        }
        setReceipt(proof);
      }
      try {
        const enrolled = await enrollWorkEmail(email.trim(), proof, fetchToken, inviteCode || undefined);
        // D-064: the invite is redeemed once; a successful enrollment clears the stored code.
        if (inviteCode) { try { window.sessionStorage.removeItem(COVERAGE_INVITE_SESSION_KEY); } catch { /* storage is best effort */ } }
        if (enrolled.rewarded) setInviteOutcome("rewarded");
        else if (enrolled.pendingFirstDecision) setInviteOutcome("pending");
        // REFER-coverage-invite-funnel-events (D-3500): the verify step of a coverage invitation, once per invite outcome, no identifier.
        if (enrolled.rewarded || enrolled.pendingFirstDecision) trackClarityEvent("journey_coverage_invite_verified");
      }
      catch (reason) {
        // A rejected receipt is spent or expired: the next try needs a new code.
        if (reason instanceof VerifyRequestError && reason.status === 403) { setReceipt(""); setCode(EMPTY_CODE); }
        setCodeError(messageOf(reason, "We could not confirm this work email"));
        return;
      }
      setStep("done");
    } finally { setVerifying(false); }
  };

  if (!isLoaded) {
    return (
      <Frame screen="verify-loading" stage={0}>
        <p role="status" className="text-g-meta text-g-ink-2">Checking your sign-in…</p>
        <GoalSkeletonRows density="company" count={3} className="mt-4 px-0" />
      </Frame>
    );
  }

  if (!isSignedIn) {
    return (
      <Frame screen="verify-signed-out" stage={0}>
        {/* REFER-door-setup-verify-consent-band: the signed-out block pays the consent band — the spacing collapses
            by --sw-consent-height on phones and the sign-in commit carries the band scroll margin and bottom
            padding, so a first-visit phone's pinned card never covers it on first paint or when focused. */}
        <GoalNextStep reason="A work-email sign-in comes first, then the one-time code that proves where you work today.">
          <Stage title="Sign in to verify" className="mt-3 max-gdesk:mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]">
            <p className="mt-2 max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))] flex items-start gap-2 text-g-meta leading-[1.6] text-g-ink-2"><LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />Work email only. Never a personal address, never a social login.</p>
            <div className="mt-5 flex flex-wrap items-center gap-3 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:pb-[var(--sw-consent-height,0px)]">
              <GoalButton variant={passkeyLeads ? "outline" : "primary"} touch="large" asChild className="max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">
                <Link href={referDoorHref(typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/verify")}>Sign in with work email<ArrowRight className="size-4" aria-hidden="true" /></Link>
              </GoalButton>
              <ReferrerPasskeySignInLink returnTo={typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/verify"} />
            </div>
          </Stage>
        </GoalNextStep>
      </Frame>
    );
  }

  if (step === "done" && selected) {
    return (
      <Frame screen="verify-done" stage={3}>
        <VerifiedResult company={selected} fetchToken={fetchToken} inviteOutcome={inviteOutcome} returnTo={returnTo} />
      </Frame>
    );
  }

  if (step === "company") {
    return (
      <Frame screen="verify-company" stage={0}>
        <GoalNextStep reason={directory.isError ? "We could not load the companies. Try again to see who you can verify at." : "Pick the company you can open a work email at today."}>
          <Stage title="Where do you work?">
            {directory.data ? (companies.length || unlistedOptions.length ? (
              <>
                <div className="mt-4">
                  <GoalField label="Search companies" htmlFor="goal-verify-company-search">
                    <GoalTextInput
                      id="goal-verify-company-search"
                      type="search"
                      value={companyQuery}
                      onChange={event => setCompanyQuery(event.target.value)}
                      placeholder="Company name or domain"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </GoalField>
                </div>
                {visibleCompanyOptions.length ? (
                  <div className="mt-4 grid gap-2 gdesk:grid-cols-2" role="radiogroup" aria-label="Company">
                    {visibleCompanyOptions.map(item => (
                      <button key={item.slug} type="button" role="radio" aria-checked={selected?.slug === item.slug} onClick={() => setCompany(item.slug)} className={`flex min-h-14 items-center gap-3 rounded-g-tile border p-3 text-left transition-colors ${selected?.slug === item.slug ? "border-g-ink" : "border-g-hairline hover:border-g-control-edge"}`}>
                        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-g-tile border border-g-hairline text-g-meta font-semibold">{item.initials}</span>
                        <span className="min-w-0 flex-1"><strong className="block text-g-label text-g-ink">{item.name}</strong><small className="block text-g-meta text-g-ink-3">@{item.domains[0]}</small></span>
                        {selected?.slug === item.slug ? <Check aria-hidden="true" className="size-4 shrink-0 text-g-ink" strokeWidth={1.75} /> : null}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p role="status" className="mt-4 rounded-g-tile bg-g-surface-hover p-4 text-g-meta text-g-ink-2">No companies match “{companyQuery.trim()}”. Try another name or domain.</p>
                )}
              </>
            ) : <p className="mt-4 rounded-g-tile bg-g-surface-hover p-4 text-g-meta text-g-ink-2">No companies are open for verification yet.</p>)
              : directory.isError ? (
                <p role="alert" className="mt-4 rounded-g-tile border border-g-crimson p-4 text-g-meta text-g-ink">{directory.error.message}</p>
              ) : <GoalSkeletonRows density="company" count={4} className="mt-4 px-0" />}
            <p className="mt-4 text-g-meta text-g-ink-3">Company not listed? <Link href="/suggest-company" className="underline underline-offset-2 hover:no-underline max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Suggest it</Link> — we add companies after review.</p>
            <div className="mt-5">
              {directory.isError ? (
                <GoalButton variant="primary" touch="large" busy={directory.isFetching} busyLabel="Trying again…" onClick={() => { void directory.refetch(); }}>Try again</GoalButton>
              ) : (
                <GoalButton variant="primary" touch="large" disabledReason={selected ? undefined : companies.length ? "Pick your company first" : "No company is open for verification yet"} onClick={() => setStep("email")}>Continue<ArrowRight className="size-4" aria-hidden="true" /></GoalButton>
              )}
            </div>
          </Stage>
        </GoalNextStep>
      </Frame>
    );
  }

  if (step === "email") {
    return (
      <Frame screen="verify-email" stage={1}>
        <GoalNextStep reason="We send a six-digit code to that address. It expires in 10 minutes.">
          <Stage title={`Your ${selected?.name ?? "work"} email`}>
            <div className="mt-4">
              <GoalField label="Work email" htmlFor="goal-verify-email" help="Used only to verify. Never shown, never used for marketing.">
                <GoalTextInput
                  id="goal-verify-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  invalid={Boolean(emailError)}
                  onChange={event => { setEmail(event.target.value); setEmailError(""); }}
                  onKeyDown={event => { if (event.key === "Enter") void sendCode("email"); }}
                  placeholder={`you@${primaryDomain || "company.com"}`}
                />
              </GoalField>
              {emailError ? <p role="alert" className="mt-2 text-g-meta text-g-crimson">{emailError}</p> : null}
            </div>
            <ReferrerFears />
            <div className="mt-5 flex items-center justify-between gap-3">
              <GoalButton variant="ghost" onClick={() => setStep("company")}><ArrowLeft className="size-4" aria-hidden="true" />Back</GoalButton>
              <GoalButton variant="primary" touch="large" busy={sending} busyLabel="Sending…" disabledReason={!online ? "Reconnect to send the code." : undefined} onClick={() => { void sendCode("email"); }}>Send code<ArrowRight className="size-4" aria-hidden="true" /></GoalButton>
            </div>
          </Stage>
        </GoalNextStep>
      </Frame>
    );
  }

  return (
    <Frame screen="verify-code" stage={2}>
      <GoalNextStep reason="Enter the six digits from your work email.">
        <Stage title="Enter the code">
          <p className="mt-2 text-g-meta text-g-ink-2">Sent to <strong className="break-all text-g-ink">{email.trim()}</strong>. <button type="button" className="g-hit underline underline-offset-2 hover:no-underline" onClick={backToEmail}>Change</button></p>
          <div className="mt-4 flex gap-2 gdesk:gap-3" role="group" aria-label="6-digit code">
            {code.map((digit, i) => (
              <input
                key={i}
                ref={element => { inputs.current[i] = element; }}
                value={digit}
                disabled={locked || Boolean(receipt)}
                onPaste={pasteCode}
                onChange={event => setDigit(i, event.target.value)}
                onKeyDown={event => { if (event.key === "Backspace" && !digit && i > 0) inputs.current[i - 1]?.focus(); if (event.key === "Enter") void check(); }}
                inputMode="numeric"
                autoComplete={i === 0 ? "one-time-code" : "off"}
                aria-label={`Digit ${i + 1}`}
                className={`h-14 w-full min-w-0 max-w-14 rounded-g-control border bg-g-surface text-center text-g-heading text-g-ink disabled:bg-g-surface-hover disabled:text-g-ink-3 ${codeError ? "border-g-crimson" : "border-g-control-edge"}`}
              />
            ))}
          </div>
          {codeError ? <p role="alert" className="mt-3 flex items-start gap-2 text-g-meta text-g-crimson"><ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />{codeError}</p> : null}
          {sentAgain ? <p role="status" className="mt-3 text-g-meta text-g-emerald">{sentAgain}</p> : null}
          <GoalCodeHelp resendIn={resendIn} resending={sending} onResend={() => { void sendCode("code"); }} />
          <div className="mt-5 flex items-center justify-between gap-3">
            <GoalButton variant="ghost" onClick={backToEmail}><ArrowLeft className="size-4" aria-hidden="true" />Back</GoalButton>
            <GoalButton variant="primary" touch="large" busy={verifying} busyLabel="Verifying…" disabledReason={!online ? "Reconnect to verify the code." : locked ? LOCKED_MESSAGE : !receipt && entered.length < 6 ? "Enter all six digits first" : undefined} onClick={() => { void check(); }}>Verify<Check className="size-4" aria-hidden="true" /></GoalButton>
          </div>
        </Stage>
      </GoalNextStep>
    </Frame>
  );
}
