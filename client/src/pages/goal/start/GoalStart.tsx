// Goal /start (D-048-p3-start). The whole
// screen is the next step: paste the job link, then one black Continue. The
// flow logic is the kit page's verbatim - draft continuity, 450ms debounced
// preview, ambiguous-link domain confirmation, fast-track handoff, bridge
// keys - restyled to the doctrine: no hex fills, no colored banners, status
// as dot + text.
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { AccountMenu } from "@/components/AccountMenu";
import { GoalButton, GoalField, GoalTextInput } from "@/components/goal";
import { clearReferralDraft, readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";
import { readAskPrefill, saveAskPrefill } from "@/lib/askPrefill";
import { clearPendingResumeFiles } from "@/lib/pendingResume";
import { completeTargetRoleUrl, isValidTargetRoleUrl, normalizeTargetRoleUrl, reviewedEmployerFromTargetRoleUrl, TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";
import { EXTENSION_JOB_URL_ERROR, readExtensionJobUrl } from "@shared/extensionHandoff";
import { jobLinkPreviewSchema, previewSourceLabel, type JobLinkPreview } from "@/pages/explore/jobLinkPrefill";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { COMPANY_COVERAGE_PATH, companyCoverageClientSchema, companyCoverageExplainer, companyCoverageLine, normalizeCoverageDomain, type CompanyCoverageClientResponse } from "@shared/companyCoverage";
import { MeanwhileCompanies } from "@/pages/explore/MeanwhileCompanies";
import { trackClarityEvent } from "@/lib/clarity";

/** Dot + text status line: emerald when the employer is known, amber when the link still needs care. */
function StatusLine({ tone, children }: { tone: "pass" | "warn"; children: React.ReactNode }) {
  return (
    <p role="status" className="mt-3 flex items-start gap-2 text-g-meta text-g-ink-2">
      <span aria-hidden="true" className={`mt-[7px] size-(--g-dot) shrink-0 rounded-full ${tone === "pass" ? "bg-g-emerald" : "bg-g-amber"}`} />
      <span>{children}</span>
    </p>
  );
}

const COMPANY_DOMAIN_SHAPE = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

/** A preview reason as one sentence ending in punctuation, or empty when there is none. */
function sentence(value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export default function GoalStart() {
  useGoalPageTitle("start");
  const [, go] = useLocation();
  const { isSignedIn, getToken } = useAuth();
  const referralParams = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
  const fastTrackCode = referralParams.get("fast")?.trim() || "";
  const fastTrackCompanySlug = referralParams.get("referCompany")?.trim() || "";
  const fastTrackAlias = referralParams.get("referAlias")?.trim() || "";
  const requestIdRef = useRef(0);
  const [initialDraft] = useState(() => readReferralDraft());
  const [extensionUrl] = useState(() => readExtensionJobUrl(typeof window === "undefined" ? "" : window.location.search));
  // REFER-extension-link-wins (owner-reported, Dec 24 2026): he clicked Refer me on a posting and /start opened with a
  // link saved from an earlier visit, so the extension looked broken. A link the seeker just clicked in the browser
  // toolbar is their newest explicit choice, so it replaces the saved draft's link instead of being dropped, and the
  // replaced link stays one click away for this visit. The draft's name and resume still carry.
  const [replacedDraftUrl, setReplacedDraftUrl] = useState(() => {
    const saved = initialDraft?.targetUrl?.trim() ?? "";
    return extensionUrl !== null && saved !== "" && normalizeTargetRoleUrl(saved) !== extensionUrl ? saved : "";
  });
  const [name] = useState(initialDraft?.name || "");
  const [preview, setPreview] = useState<JobLinkPreview>();
  const [previewing, setPreviewing] = useState(false);
  const [confirmedDomain, setConfirmedDomain] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [coverage, setCoverage] = useState<CompanyCoverageClientResponse>();
  const [retryNonce, setRetryNonce] = useState(0);
  const [targetUrl, setTargetUrl] = useState(() => extensionUrl || initialDraft?.targetUrl || "");
  const [draftSavedAt, setDraftSavedAt] = useState(() => initialDraft?.updatedAt || 0);
  const validTargetUrl = isValidTargetRoleUrl(targetUrl);
  const reviewedEmployer = validTargetUrl ? reviewedEmployerFromTargetRoleUrl(targetUrl) : undefined;
  const showTargetUrlError = Boolean(targetUrl.trim()) && !validTargetUrl;
  const invalidHandoff = referralParams.has("jobUrl") && !extensionUrl && !initialDraft && !targetUrl.trim();
  useEffect(() => { if (targetUrl) saveReferralDraft({ name, targetUrl }); }, [name, targetUrl]);
  const clearAndStartNew = async () => { if (isSignedIn) { const token = await getToken(); const response = await fetch("/api/documents/draft", { method: "DELETE", credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} }); if (!response.ok) { setPreviewError("We could not clear the saved resume. Try again."); return; } } await clearPendingResumeFiles().catch(() => undefined); clearReferralDraft(); localStorage.removeItem("bridge-target-url"); localStorage.removeItem("bridge-target-compensation"); localStorage.removeItem("bridge-seeker-attachments"); localStorage.removeItem("skipwait-job-source"); setTargetUrl(""); setDraftSavedAt(0); setPreview(undefined); setPreviewError(""); };
  const draftAge = draftSavedAt ? (() => { const minutes = Math.max(0, Math.floor((Date.now() - draftSavedAt) / 60000)); return minutes < 1 ? "just now" : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / 1440)}d ago`; })() : "";
  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const controller = new AbortController();
    setPreview(undefined);
    setConfirmedDomain("");
    setPreviewError("");
    if (!validTargetUrl) { setPreviewing(false); return () => controller.abort(); }
    const expectedCanonical = normalizeTargetRoleUrl(targetUrl);
    setPreviewing(true);
    const timer = setTimeout(async () => {
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch("/api/job-link/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: targetUrl, source: previewSourceLabel(), step: "landing_link_valid" }), signal: controller.signal });
        const payload = response.ok ? jobLinkPreviewSchema.safeParse(await response.json()) : null;
        if (requestId !== requestIdRef.current) return;
        if (payload?.success && payload.data.canonicalUrl === expectedCanonical) {
          setPreview(payload.data);
          // BUG-3329: prefill a hosted link's exact-name company suggestion; the seeker confirms it
          // with Continue (or changes the domain). Nothing is routed without that confirmation.
          const suggested = payload.data.companySuggestion?.domain?.trim().toLowerCase() ?? "";
          if (suggested && COMPANY_DOMAIN_SHAPE.test(suggested)) setConfirmedDomain(suggested);
        } else setPreviewError("We couldn't verify this job link. Check your connection, then try again.");
      } catch {
        if (requestId === requestIdRef.current) setPreviewError("We couldn't verify this job link. Check your connection, then try again.");
      } finally {
        clearTimeout(timeout);
        if (requestId === requestIdRef.current) setPreviewing(false);
      }
    }, extensionUrl === targetUrl ? 0 : 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [targetUrl, validTargetUrl, retryNonce, extensionUrl]);
  const previewHasSafeEmployer = Boolean(preview?.companyDomain && (preview.employerConfidence === "direct-domain" || preview.employerConfidence === "verified"));
  // Company identification runs in the background (#57): Continue is enabled
  // as soon as the link is valid. Only a finished lookup that could not safely
  // name the employer (ambiguous, or unreachable without a safe employer) asks
  // for the company domain here. The server re-resolves the employer on send
  // and refuses to notify anyone when it cannot, so no request reaches the
  // wrong employer.
  const domainLooksValid = COMPANY_DOMAIN_SHAPE.test(confirmedDomain.trim());
  const previewIsCurrent = Boolean(validTargetUrl && preview && preview.canonicalUrl === normalizeTargetRoleUrl(targetUrl));
  // ACTIVATION-coverage-before-resume (#99): the coarse coverage answer for the company the link
  // names, read before the resume step so nobody spends a resume and a sign-in on a company where
  // no verified employee can review the request yet. One public read; a failure leaves the page
  // exactly as it is today (the preview has already named the employer).
  const coverageDomain = previewIsCurrent && previewHasSafeEmployer ? normalizeCoverageDomain(preview?.companyDomain ?? "") : "";
  const companySuggestion = previewIsCurrent ? preview?.companySuggestion : undefined;
  const previewReason = preview ? sentence(preview.reason) : "";
  const previewNeedsDomain = Boolean(previewIsCurrent && (preview?.employerConfidence === "ambiguous" || (preview?.status === "unreachable" && !previewHasSafeEmployer)));
  const previewOk = Boolean(validTargetUrl && !(previewNeedsDomain && !domainLooksValid));
  // The preview service can fail (offline, rate limit, provider outage) while
  // the link itself is fine. Fall back to the reviewed static employer match
  // instead of stranding the seeker on a disabled Continue.
  const canBegin = previewOk;
  useEffect(() => {
    if (!coverageDomain) { setCoverage(undefined); return; }
    const controller = new AbortController();
    setCoverage(undefined);
    void (async () => {
      try {
        const response = await fetch(`${COMPANY_COVERAGE_PATH}/${encodeURIComponent(coverageDomain)}`, { signal: controller.signal });
        if (!response.ok) return;
        const parsed = companyCoverageClientSchema.safeParse(await response.json());
        if (parsed.success && !controller.signal.aborted && parsed.data.domain === coverageDomain) setCoverage(parsed.data);
      } catch { /* the coverage line is an addition to a preview that already named the company */ }
    })();
    return () => controller.abort();
  }, [coverageDomain]);
  useEffect(() => { if (coverage) trackClarityEvent(`step1_coverage_shown.${coverage.state}`); }, [coverage]);
  const begin = () => {
    if (!canBegin) return;
    const normalizedTargetUrl = normalizeTargetRoleUrl(targetUrl);
    if (normalizedTargetUrl !== normalizeTargetRoleUrl(readReferralDraft()?.targetUrl || "")) localStorage.removeItem("bridge-target-compensation");
    localStorage.setItem("bridge-name", name || localStorage.getItem("bridge-name") || "Candidate");
    localStorage.setItem("bridge-target-url", normalizedTargetUrl);
    localStorage.setItem("bridge-company-confirmation", JSON.stringify({ canonicalUrl: normalizedTargetUrl, confirmedDomain: confirmedDomain.trim().toLowerCase() }));
    saveReferralDraft({ name, targetUrl: normalizedTargetUrl });
    // START-fresh-link-wins (D-1146): the link the seeker just confirmed on /start is their latest explicit choice, so it
    // replaces any older saved ask prefill (which /ask would otherwise show, from an earlier abandoned request). The
    // older prefill's company, discovery, opportunity and fast-track fields belong to another link and are dropped;
    // the saved resume reference always carries, and the reasons carry only when the normalized link is unchanged.
    const existing = readAskPrefill();
    const sameLink = Boolean(existing && normalizeTargetRoleUrl(existing.targetRoleUrl) === normalizedTargetUrl);
    saveAskPrefill({
      companySlug: null,
      targetRoleUrl: normalizedTargetUrl,
      note: sameLink ? existing?.note ?? "" : "",
      ...(existing?.resumeId !== undefined && existing.resumeFileName !== undefined ? { resumeId: existing.resumeId, resumeFileName: existing.resumeFileName } : {}),
    }); const next = fastTrackCode ? `/request?fast=${encodeURIComponent(fastTrackCode)}` : fastTrackCompanySlug && fastTrackAlias ? `/request?referCompany=${encodeURIComponent(fastTrackCompanySlug)}&referAlias=${encodeURIComponent(fastTrackAlias)}` : "/request"; go(next); };

  return (
    <main data-skipwait-screen="onboarding" data-testid="goal-start" className="g-scope flex min-h-dvh flex-col bg-g-surface px-4 text-g-ink gdesk:px-6">
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3">
          <GoalButton variant="ghost" flush leadingIcon={ArrowLeft} onClick={() => go("/")}>Back</GoalButton>
          <AccountMenu />
        </header>
        <section className="flex flex-1 flex-col justify-center py-6">
          {fastTrackCode || (fastTrackCompanySlug && fastTrackAlias) ? <p className="text-g-badge uppercase tracking-[0.12em] text-g-ink-3">Private referral path</p> : null}
          <h1 className="mt-3 text-g-display text-g-ink">Paste the job link.</h1>
          <p className="mt-3 max-w-sm text-g-body text-g-ink-2">We match it privately to the company. Your resume comes next.</p>

          {draftSavedAt && targetUrl ? (
            <p className="mt-6 flex flex-wrap items-center justify-between gap-3 text-g-meta text-g-ink-2">
              <span>Draft saved on this device · {draftAge}</span>
              <GoalButton variant="ghost" size="sm" flush onClick={() => { void clearAndStartNew(); }}>Clear and start new</GoalButton>
            </p>
          ) : null}

          {replacedDraftUrl ? (
            <p className="mt-3 flex flex-wrap items-center justify-between gap-3 text-g-meta text-g-ink-2">
              <span>Refer me replaced the link saved on this device.</span>
              <GoalButton variant="ghost" size="sm" flush onClick={() => { setTargetUrl(replacedDraftUrl); setReplacedDraftUrl(""); }}>Use the earlier link</GoalButton>
            </p>
          ) : null}

          <div className={draftSavedAt && targetUrl ? "mt-3" : "mt-8"}>
            <GoalField label="Target Role URL" htmlFor="goal-start-url" error={showTargetUrlError ? TARGET_ROLE_URL_ERROR : invalidHandoff ? EXTENSION_JOB_URL_ERROR : undefined}>
              <GoalTextInput
                id="goal-start-url"
                autoFocus
                type="url"
                inputMode="url"
                enterKeyHint="next"
                autoComplete="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={targetUrl}
                // A link pasted or typed without "https://" is completed, never an error (owner, Nov 19 2026).
                onChange={event => setTargetUrl((event.nativeEvent as InputEvent).inputType === "insertFromPaste" ? completeTargetRoleUrl(event.target.value) : event.target.value)}
                onBlur={() => setTargetUrl(current => completeTargetRoleUrl(current))}
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); begin(); } }}
                placeholder="https://company.com/careers/role"
                invalid={showTargetUrlError || invalidHandoff}
              />
            </GoalField>
          </div>

          {previewNeedsDomain ? (
            <div className="mt-3">
              <GoalField
                label="Company domain"
                htmlFor="goal-start-domain"
                help={companySuggestion
                  ? `Suggested from the company named in the link. Change it if this isn't ${companySuggestion.name}.`
                  : "The link matches several companies. Name the employer's domain so the right team gets it."}
              >
                <GoalTextInput id="goal-start-domain" value={confirmedDomain} onChange={event => setConfirmedDomain(event.target.value)} placeholder={companySuggestion?.domain ?? "company.com"} />
              </GoalField>
            </div>
          ) : null}

          {previewing ? <p className="mt-3 text-g-meta text-g-ink-3">Checking the link…</p> : null}

          {preview ? (
            <StatusLine tone={preview.companyDomain && !(preview.catalogListed === true && preview.status === "unreachable") ? "pass" : "warn"}>
              {preview.status === "unreachable" && previewHasSafeEmployer
                ? preview.catalogListed === true
                  ? <>Company identified as {preview.companyName || preview.companyDomain}; this role is no longer listed.</>
                  : <>Company identified as {preview.companyDomain}; we couldn&apos;t verify this page is still open. Check the link before sending.</>
                : preview.companyDomain
                  ? <>Company identified: {preview.companyName || preview.companyDomain}{preview.roleTitle && (preview.fetched !== false || preview.catalogListed === true) ? <> · {preview.roleTitle}</> : null}</>
                  : companySuggestion
                    ? <>{previewReason}{previewReason ? " " : ""}Is this {companySuggestion.name}?</>
                    : <>{preview.reason} {preview.recoveryAction}</>}
            </StatusLine>
          ) : null}
          {reviewedEmployer && !preview ? (
            <StatusLine tone="pass">Company identified: {reviewedEmployer.name}</StatusLine>
          ) : null}

          {coverage && coverage.domain === coverageDomain ? (
            <>
              <StatusLine tone={coverage.state === "covered" ? "pass" : "warn"}>{companyCoverageLine(coverage.state, coverage.companyName)}</StatusLine>
              {companyCoverageExplainer(coverage.state, coverage.companyName) ? (
                <p data-testid="start-coverage-explainer" className="mt-2 max-w-sm text-g-meta text-g-ink-2">{companyCoverageExplainer(coverage.state, coverage.companyName)}</p>
              ) : null}
              {/* #99 + SEEKER-meanwhile (D-456): a company nobody has verified at yet is not a dead end.
                  The seeker sees up to three companies where a verified employee can review the request
                  today, with their matching open jobs, before spending a resume here. */}
              {coverage.state === "waiting" && coverage.companySlug ? (
                <MeanwhileCompanies
                  company={{ slug: coverage.companySlug, name: coverage.companyName ?? coverage.companySlug, referrerPresence: "none" }}
                  title={preview?.roleTitle ?? ""}
                  ready
                />
              ) : null}
            </>
          ) : null}

          {previewError && !preview ? (
            <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
              <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-crimson" />
              <span>{previewError}</span>
              <GoalButton variant="ghost" size="sm" flush onClick={() => { document.getElementById("goal-start-url")?.focus(); setRetryNonce(current => current + 1); }}>Try again</GoalButton>
            </p>
          ) : null}
        </section>
        <footer className="shrink-0 border-t border-g-hairline pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 max-gdesk:pb-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--sw-consent-height,0px))]">
          {showTargetUrlError ? <p id="continue-hint" className="mb-2 text-center text-g-meta text-g-crimson">Fix the link above to continue</p> : null}
          <GoalButton
            variant="primary"
            className="w-full max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
            disabledReason={!canBegin ? (showTargetUrlError ? "Fix the link above to continue" : "Paste the job link to continue") : undefined}
            onClick={begin}
          >
            Continue
          </GoalButton>
        </footer>
      </div>
    </main>
  );
}
