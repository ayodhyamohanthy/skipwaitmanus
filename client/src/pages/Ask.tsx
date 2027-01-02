// The ask composer as a page, redesigned to the doctrine (D-048-p3-live-review-find;
// contract proposed in docs/plans/GOAL_UI_MIGRATION.md): the W1 drawer's
// anatomy at full width under the goal line ("Get referred.", or "Get referred
// at <Company>." once the ask's company resolves). While sign-in resolves the
// form is usable and only the commit waits (owner, 21 Dec 2026; packet item 5's
// rule — a send under an unresolved identity is never offered — kept whole).
// The cost line
// and the refund rules sit inside the single "Your next step" block beside
// one black Send ask from the first moment (no drip pricing), with the full
// money sentence beside them. The form, draft, caps and the live send come
// from useAskComposer, shared with the directory drawer and the company door.
// Flags off: "Uses 1 of your N credits".
import { ArrowLeft, FileText, Info, Lock } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import {
  GoalAppShell,
  GoalButton,
  GoalField,
  GoalNextStep,
  GoalNum,
  GoalReasonInput,
  GoalStatus,
  GoalTextInput,
  GoalVerifiedMark,
} from "@/components/goal";
import { AskContactFields } from "@/components/ask/AskContactFields";
import { MONEY_SENTENCE } from "@shared/moneyCopy";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";
// The poster's first look is one clock (D-220): the sentence below reads it rather than a copy of 24.
import { OPPORTUNITY_FIRST_LOOK_HOURS } from "@shared/companyOpportunities";
import { PinnedWorkPicker } from "@/components/ask/PinnedWorkPicker";
import { EvidenceChoices } from "@/components/ask/EvidenceChoices";
import { PitchBuilder } from "@/components/ask/PitchBuilder";
import { PitchCardPanel } from "@/components/pitch-card/PitchCardPanel";
import { GoalPasteButton } from "@/components/goal/GoalPasteButton";
import { CompanyResponseTime } from "@/components/requests/CompanyResponseTime";
import { usePersistFn } from "@/hooks/usePersistFn";
import { TrustScoreCard } from "@/components/goal/TrustScoreCard";
import { CompanyReferMeHere } from "@/components/goal/CompanyReferMeHere";
import { readAskPrefill } from "@/lib/askPrefill";
import { useAskDraft } from "@/lib/askDraftApi";
import { useCompany, useCompanyDirectory, type PublicCompany } from "@/lib/companyDirectory";
import { noReferrerYetExplainer, requestWaitsNote } from "@shared/referrerPresenceCopy";
import { companyCoverageLine } from "@shared/companyCoverage";
import { useCompanyCoverage } from "@/hooks/useCompanyCoverage";
import { hapticTick } from "@/lib/deviceNative";
import { applySeo } from "@/lib/seo";
import { ADD_CREDITS_HREF, ADD_CREDITS_LABEL } from "@shared/moneyCopy";
import { completeTargetRoleUrl, jobLinkFitsCompany, isValidTargetRoleUrl } from "@shared/referralUrl";
import { WHY_ME_MAX } from "@shared/whyMe";
import { domainBelongsToCompany, isJobsListPreview, isOwnJobPageLink, isSafePreview, jobLinkPrefillEnabled } from "./explore/jobLinkPrefill";
import { SentInviteOffer } from "./explore/SentInviteOffer";
import { AskCostRetryButton } from "./explore/AskDrawer";
import { JobLinkFromPosting } from "./explore/JobLinkFromPosting";
import { ReasonsCoach } from "./explore/ReasonsCoach";
import { SkippyEntry } from "./explore/SkippyEntry";
import { PostRulesGate } from "@/components/opportunities/PostRulesGate";
import { useAskComposer, type AskComposer } from "./explore/useAskComposer";

/**
 * ACTIVATION-coverage-before-resume (#99) on the ask composer: who can review the request, answered
 * above the resume block. "covered" and "waiting" come from a read (the directory's presence, or the
 * public coverage route); "pending" is a read in flight; "unknown" means no answer could be read and
 * the surface says nothing about coverage.
 */
type AskCoverageState = "covered" | "waiting" | "pending" | "unknown";
type AskCoverage = { state: AskCoverageState; companyName?: string; companySlug?: string };

const PLACEHOLDERS = [
  "One result that proves you can do this job…",
  "Another result, with a number if you have one…",
  "A third reason: a skill the posting asks for, or why this team…",
] as const;

export default function Ask() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  // The company the ask belongs to: the sign-in handoff prefill first, then a
  // saved draft, then the company whose verified domain the job link matches.
  const [prefill] = useState(() => readAskPrefill());
  const draft = useAskDraft(Boolean(isLoaded && isSignedIn), fetchToken);
  const directory = useCompanyDirectory();
  const [urlCompany, setUrlCompany] = useState<PublicCompany | null>(null);

  // D-1162: a chosen job link decides the company. An older account draft belongs to another role (and
  // often another company), so its slug never names the company the seeker picked from /jobs.
  const slugCompany = (() => {
    const slug = prefill?.companySlug ?? (prefill?.targetRoleUrl.trim() ? null : draft?.companySlug);
    return directory.data?.companies.find(company => company.slug === slug) ?? null;
  })();
  const directoryCompany = slugCompany ?? urlCompany;

  const composer = useAskComposer(directoryCompany, { companyLookupPending: directory.isPending });
  const company = composer.discoveredCompany ? null : directoryCompany;
  // D-832: the directory list omits presence (D-174 public payload); the company detail carries it.
  const companyDetail = useCompany(company?.slug ?? "", { enabled: Boolean(company) });
  const companyPresence = company ? companyDetail.data?.referrerPresence : undefined;
  // The directory's own presence answers first; the public coverage read covers a discovered company
  // (which has no directory row) and a directory detail that has not answered. One read, never two.
  const coverageDomain = companyPresence ? "" : (company?.domains[0] ?? composer.discoveredCompany?.domain ?? "");
  const coverageRead = useCompanyCoverage(coverageDomain);
  const coverageState: AskCoverageState = companyPresence === "present" ? "covered"
    : companyPresence === "none" ? "waiting"
    : coverageRead.state === "ready" ? coverageRead.coverage.state
    : coverageRead.state === "pending" || (Boolean(company) && companyDetail.isFetching) ? "pending"
    : "unknown";
  const coverageName = composer.discoveredCompany?.name ?? company?.name ?? (coverageRead.state === "ready" ? coverageRead.coverage.companyName : undefined);
  const coverageSlug = company?.slug ?? (coverageRead.state === "ready" ? coverageRead.coverage.companySlug : undefined);

  useEffect(() => {
    const companies = directory.data?.companies;
    if (composer.discoveredCompany) { setUrlCompany(null); return; }
    if (!companies || !isValidTargetRoleUrl(composer.url.trim())) { setUrlCompany(null); return; }
    if (!jobLinkPrefillEnabled()) {
      setUrlCompany(companies.find(item => jobLinkFitsCompany(composer.url, item.domains)) ?? null);
      return;
    }
    // D-094 item 2 (packet §4.5): with the switch on, only a company's own
    // domains match locally. A hosted link takes its company only from a safe
    // preview domain a directory company owns, and otherwise from none.
    let host = "";
    try { host = new URL(completeTargetRoleUrl(composer.url).trim()).hostname; } catch { host = ""; }
    // ASK-own-job-page-link: a link to our own job page carries our host, and the directory holds
    // skipwait.me as a company, so the host match would address the ask to the site itself. That
    // address names a catalog posting; its employer comes from the preview below.
    const direct = host && !isOwnJobPageLink(composer.url) ? companies.find(item => domainBelongsToCompany(host, item.domains)) ?? null : null;
    if (direct) { setUrlCompany(direct); return; }
    const preview = composer.jobLinkPreview;
    setUrlCompany(preview && isSafePreview(preview) ? companies.find(item => domainBelongsToCompany(preview.companyDomain, item.domains)) ?? null : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composer.url, directory.data, composer.jobLinkPreview, composer.discoveredCompany]);

  useEffect(() => {
    applySeo({ title: "Ask for a referral", description: "Ask a verified employee for a referral. Your name and resume stay private until one accepts.", path: "/ask" });
  }, []);

  const sent = composer.sent;
  const companyName = composer.discoveredCompany?.name ?? company?.name;
  const goalLine = companyName ? `Get referred at ${companyName}.` : "Get referred.";
  // While sign-in resolves the form renders and only the commit waits (owner, 21 Dec 2026): the job link, the
  // resume block and the reasons do not depend on who is signed in, so they are usable from the first paint;
  // the send button, the cost line and the "you'll sign in" copy do, so they wait for the answer and say what
  // is being checked instead of guessing. Packet item 5 still holds: no send is offered under an unresolved
  // identity. Measured on the live site, this state held for up to 9.2 s (a cold API container start), and an
  // empty frame with no way back was the worst version of it.
  const authPending = !isLoaded;
  return (
    <GoalAppShell active="find" pageTitle="Ask for a referral">
      {/* CONSENT-320-ask-how: on a first-visit 320x568 phone the pinned cookie notice covers the job-link
          field 100%; the phone top spacing, heading/form margins and card padding collapse by the published
          band (--sw-consent-height) so the field clears it on first paint, while a stored choice (0px band) and
          desktop keep today's spacing exactly. */}
      <div data-skipwait-screen="ask" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-gdesk:pb-6">
        <Link href={company ? `/explore/${company.slug}` : "/explore"} className="inline-flex min-h-11 items-center gap-1 text-g-meta text-g-ink-2 hover:text-g-ink">
          <ArrowLeft aria-hidden="true" className="size-4" />{company ? company.name : "All companies"}
        </Link>
        {authPending ? (
          <p role="status" data-testid="ask-auth-pending" className="mt-4 text-g-body text-g-ink-2">Checking sign-in — fill this in now; sending waits for it.</p>
        ) : null}

        {sent ? (
          <div className="mt-8" role="status">
            <h1 className="wrap-anywhere text-g-display text-g-ink">{sent.waitingForCoverage ? `Referral request saved for ${sent.company}.` : `Referral request sent to ${sent.company}.`}</h1>
            <GoalStatus className="mt-4" status="waiting" label="Waiting" stepper={{ stage: 0 }} />
            <p className="mt-4 text-pretty text-g-body text-g-ink-2">{sent.detail}</p>
            {sent.slots ? <p className="mt-2 text-g-meta text-g-ink-3">{sent.slots}</p> : null}
            <SentInviteOffer sent={sent} />
            <div className="mt-6 flex flex-wrap items-center gap-2 max-gdesk:grid">
              <GoalButton asChild variant="ghost" touch="large"><Link href="/explore">Ask another company</Link></GoalButton>
              <GoalButton asChild variant="primary" touch="large"><Link href="/requests">See my referrals</Link></GoalButton>
            </div>
          </div>
        ) : (
          <>
            <header className="mt-6 max-gdesk:mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]">
              <h1 className="wrap-anywhere text-g-display text-g-ink">{goalLine}</h1>
              {composer.context ? <p className={`mt-1 text-g-meta text-g-ink-3 ${composer.discoveredCompany ? "wrap-anywhere" : "truncate"}`}>{composer.context}</p> : null}
            </header>

            <div className="mt-5 grid gap-2 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]">
              {company ? <GoalVerifiedMark mutedText className="font-semibold text-g-ink">{`Only verified ${company.name} employees can see it`}</GoalVerifiedMark> : null}
              <p className="text-pretty text-g-body text-g-ink-2">{composer.contact ? (composer.discoveredCompany ? "Referrers see your reasons and any job link you add. Your name, resume and the contact details you share are visible only to a referrer who accepts." : "Referrers see your job link and reasons. Your name, resume and the contact details you share are visible only to a referrer who accepts.") : (composer.discoveredCompany ? "Referrers see your reasons and any job link you add. Your name and resume are shared only if one accepts." : "Referrers see your job link and reasons. Your name and resume are shared only if one accepts.")}</p>
              {composer.discoveredCompany ? <p className="text-pretty text-g-meta text-g-ink-2">Your request waits for a verified employee who can see it. Employee availability and a referral are not guaranteed.</p> : null}
              {!authPending && !composer.signedIn ? <p className="text-pretty text-g-meta text-g-ink-2">{composer.discoveredCompany ? "You’ll sign in before it’s sent. We keep your company, optional link and reasons." : "You’ll sign in before it’s sent. We keep your link and reasons."}</p> : null}
            </div>
            {composer.fastLinkNotice ? (
              <div data-testid="fast-link-notice" role="status" className="mt-5 rounded-g-tile border border-g-hairline bg-g-surface px-4 py-3">
                {composer.fastLinkNotice.kind === "mismatch" ? (
                  <>
                    <p className="text-g-label font-semibold text-g-ink">This link is for {composer.fastLinkNotice.linkCompanyDomain} roles{companyName ? `, not ${companyName}` : ""}.</p>
                    <p className="mt-1 text-pretty text-g-meta text-g-ink-2">It came from a verified employee at {composer.fastLinkNotice.linkCompanyDomain}, so it can only ask them. Choose one:</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" onClick={composer.fastLinkNotice.keepLink} className="g-hit inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-medium text-g-ink">Ask at {composer.fastLinkNotice.linkCompanyDomain} instead</button>
                      <button type="button" onClick={composer.fastLinkNotice.drop} className="g-hit inline-flex min-h-11 items-center rounded-g-control border border-g-control-edge px-3 text-g-label font-medium text-g-ink">Ask at {companyName ?? "this company"} without the link</button>
                    </div>
                  </>
                ) : (
                  <p className="text-g-meta text-g-ink-2">Asking at {companyName ?? "this company"} without the private link. Your job link and reasons stay. <button type="button" onClick={composer.fastLinkNotice.restore} className="font-semibold underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center">Put the link back</button></p>
                )}
              </div>
            ) : null}
            <SkippyEntry className="mt-3 max-gdesk:mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]" />

            <div className="mt-8 grid gap-6 max-gdesk:mt-[max(0px,calc(2rem-var(--sw-consent-height,0px)))]">
              <AskFields composer={composer} company={company} companies={directory.data?.companies} getToken={getToken} authPending={authPending} coverage={{ state: coverageState, companyName: coverageName, companySlug: coverageSlug }} />
              {composer.postRules.length > 0 ? (
                <PostRulesGate
                  rules={composer.postRules}
                  answers={composer.postRuleAnswers}
                  onChange={composer.onPostRuleChange}
                  onRequest={() => composer.send()}
                  showRequest={false}
                />
              ) : null}
            </div>

            <div className="mt-8">
              <GoalNextStep reason={authPending ? "Sending waits until sign-in is checked." : composer.cost.detail}>
                {/* Packet item 5: the page says which file is attached before sending. */}
                {composer.resumeView ? <p className="text-g-meta text-g-ink-2">Attached resume: {composer.resumeView.name}</p> : null}
                <p data-testid="goal-ask-cost" aria-live="polite" className="text-g-label text-g-ink">{authPending ? "The cost and your balance show once sign-in is checked." : composer.cost.line}</p>
                <AskCostRetryButton retry={composer.costRetry} className="mt-1" />
                {/* P0 zero-balance: a quote that prices the ask above an empty wallet offers the way to get a referral. */}
                {composer.creditGap ? (
                  <p data-testid="ask-credit-gap" className="mt-1 text-pretty text-g-meta text-g-ink-2">
                    You have no referral to use for this request yet.{" "}
                    <Link href={composer.creditGap.href} onClick={composer.onTopUp} className="g-hit text-g-ink underline underline-offset-4">Add referrals</Link>
                  </p>
                ) : null}
                {/* D-438 (on: shared/companyResponseTime.ts:5, COMPANY_RESPONSE_TIME_ENABLED = true): optional answer-time context after the cost; a discovered company gets the neutral line with no read. */}
                <CompanyResponseTime variant="composer" companySlug={company?.slug ?? null} companyName={companyName ?? null} className="mt-2" />
                {composer.sendGuidance ? <p data-testid="ask-send-guidance" role="status" className="mt-3 text-pretty text-g-meta text-g-ink">{composer.sendGuidance}</p> : null}
                {composer.creditRecovery ? <Link href="/plans" className="mt-2 inline-flex min-h-11 items-center text-g-meta text-g-ink underline underline-offset-4">View referral options</Link> : null}
                {composer.sendError ? <div role="alert" data-testid="ask-send-error" className="mt-2 text-pretty text-g-meta text-g-ink">{composer.sendError}</div> : null}
                {/* D-1131: the consequence, before they commit, in the words the server enforces. It sits
                    above the Send control, not below it: the phone screenshot showed it under the button,
                    where a person taps before they ever read it. */}
                <NoShowConsequence role="seeker" className="mt-4 text-pretty text-g-meta text-g-ink-3" />
                <div className="mt-4 flex items-center justify-end gap-2 max-gdesk:grid max-gdesk:grid-cols-1">
                {composer.onSaveDraft ? (
                  <GoalButton variant="ghost" touch="large" className="max-gdesk:w-full" busy={composer.draftState === "saving"} busyLabel="Saving…" onClick={composer.onSaveDraft}>
                    {composer.draftState === "saved" ? "Draft saved" : "Save draft"}
                  </GoalButton>
                ) : null}
                {authPending ? (
                  <GoalButton variant="primary" touch="large" className="max-gdesk:w-full" disabledReason="Checking sign-in">Checking sign-in…</GoalButton>
                ) : composer.topUp ? (
                  <GoalButton asChild variant="primary" touch="large" className="max-gdesk:w-full">
                    <Link href={composer.topUp?.href ?? ADD_CREDITS_HREF} onClick={composer.onTopUp}>{ADD_CREDITS_LABEL}</Link>
                  </GoalButton>
                ) : (
                  <GoalButton variant="primary" touch="large" className="max-gdesk:w-full" busy={composer.sending} busyLabel={composer.sendBusyLabel} disabledReason={composer.sendBlocked} onClick={() => { hapticTick(); composer.send(); }}>
                    {composer.sendLabel}
                  </GoalButton>
                )}
              </div>
                <div className="mt-3 rounded-g-control border border-g-hairline bg-g-surface-sunken px-3.5 py-2.5 text-g-meta text-g-ink-2">
                  <p className="font-semibold text-g-ink">Before you send:</p>
                  <p className="mt-0.5">{MONEY_SENTENCE}</p>
                  <p className="mt-0.5 text-g-ink-3">{composer.contact ? "Your identity, resume and shared contact details stay hidden until accepted." : "Your identity and resume stay hidden until accepted."}</p>
                </div>
              </GoalNextStep>
            </div>
          </>
        )}
      </div>
      <TrustScoreCard role="seeker" />
      {composer.bothRolesPrompt}
    </GoalAppShell>
  );
}

function AskFields({ composer, company, companies, getToken, authPending, coverage }: { composer: AskComposer; company: PublicCompany | null; companies?: readonly PublicCompany[]; getToken?: () => Promise<string | null>; authPending?: boolean; coverage: AskCoverage }) {
  const linkId = useId();
  const resumeId = useId();
  const linkCompany = composer.discoveredCompany ? { name: composer.discoveredCompany.name, domains: [composer.discoveredCompany.domain] } : company;
  return (
    <div className="grid gap-6 rounded-g-popover border border-g-hairline bg-g-surface p-5 max-gdesk:p-4 max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[calc(1rem+var(--sw-consent-height,0px))]">
      <div className="grid gap-2">
        <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">{isJobsListPreview(composer.jobLinkPreview) ? "01 · Jobs list" : "01 · Official job posting"}</p>
        <GoalField
          label={composer.linkOptional ? "Job link (optional)" : "Job link"}
          htmlFor={linkId}
          hint={composer.hint && composer.hint.tone !== "error" ? { icon: Info, text: composer.hint.text, tone: composer.hint.tone === "pass" ? "pass" : "muted" } : composer.linkOptional ? { icon: Info, text: "Add a link if you have a specific role in mind.", tone: "muted" } : undefined}
          error={composer.hint?.tone === "error" ? composer.hint.text : undefined}
        >
          <GoalTextInput
            id={linkId}
            data-ask-send-field="link"
            className="max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoComplete="url"
            spellCheck={false}
            placeholder={company ? `https://careers.${company.domains[0]}/…` : "Paste the job posting link…"}
            value={composer.url}
            invalid={composer.hint?.tone === "error"}
            onChange={event => composer.onUrlChange(event.target.value, (event.nativeEvent as InputEvent).inputType === "insertFromPaste")}
            onBlur={composer.onUrlBlur}
          />
        </GoalField>
        {/* MOBILE-device-native (on: client/src/lib/deviceNative.ts:12, MOBILE_DEVICE_NATIVE = true): paste a job link in one tap while the field is empty. */}
        {!composer.url.trim() ? <GoalPasteButton label="Paste job link" className="-mt-2" onPaste={text => composer.onUrlChange(text, true)} /> : null}
        {/* D-094 item 2 (on: client/src/pages/explore/jobLinkPrefill.ts:14, JOB_LINK_PREFILL_ENABLED = true): what the posting says, under its link. */}
        <JobLinkFromPosting url={composer.url} company={linkCompany} companies={companies} />
        {/* D-781: an unreadable link keeps the typed reasons while the seeker chooses a company and role. */}
        {composer.chooseCompany ? (
          <div className="grid gap-1">
            <GoalButton type="button" variant="outline" size="sm" touch="large" className="justify-self-start" onClick={composer.chooseCompany}>
              Choose a company and role
            </GoalButton>
            <p className="text-pretty text-g-meta text-g-ink-3">Your reasons are kept while you choose.</p>
          </div>
        ) : null}
        {composer.postSelection ? (
          <p className="text-pretty text-g-meta text-g-ink-3">{composer.postRules.length > 0
            ? "The employee who posted this role sees your referral request and decides it alone, because the post has rules. If they pass, it closes with the line they give and does not open to other verified referrers at the company."
            : `The employee who posted this role sees your referral request first, for ${OPPORTUNITY_FIRST_LOOK_HOURS} hours. After that, other verified referrers at the company can pick it up.`}</p>
        ) : null}
      </div>

      {/* ACTIVATION-coverage-before-resume (#99): the answer sits above the resume block, in the
          product's existing words, so nobody is asked for a document before they can see whether a
          verified employee can review the request. The waiting state carries #99's direct line and
          D-439's explainer, with the refer-me-here control beside the answer. */}
      <div data-testid="ask-coverage" className="grid gap-2 border-t border-g-hairline pt-5">
        <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">02 · Who can review it</p>
        <AskCoverageAnswer coverage={coverage} />
      </div>

      <div className="grid gap-2 border-t border-g-hairline pt-5">
        <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">03 · Resume (locked until accepted)</p>
        <GoalField
          label="Resume"
          htmlFor={resumeId}
          hint={{ icon: Lock, text: composer.resumeView ? "Shared after a referrer accepts" : "Add the resume you want a referrer to see", tone: "muted" }}
          error={composer.resumeError || undefined}
        >
          {!composer.signedIn && !authPending ? (
            <p className="text-pretty text-g-meta text-g-ink-2">You’ll add your resume after you sign in.</p>
          ) : composer.resumeView ? (
            <div data-ask-send-field="resume" className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-g-control border border-g-hairline bg-g-surface-sunken py-2 pr-1.5 pl-3.5 max-gdesk:pr-1 max-gdesk:pl-3">
              <FileText aria-hidden="true" className="size-5 text-g-ink-2" strokeWidth={1.75} />
              <span title={composer.resumeView.name} className="min-w-0 truncate text-g-body text-g-ink">{composer.resumeView.name}</span>
              <label className="relative inline-flex h-9 cursor-pointer items-center rounded-g-control px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out focus-within:shadow-g-focus hover:bg-g-surface-hover max-gdesk:h-11">
                Change
                <input id={resumeId} type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={event => { composer.pickResume(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }} />
              </label>
            </div>
          ) : (
            <label data-ask-send-field="resume" className="flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-g-control border border-dashed border-g-control-edge bg-g-surface-sunken px-4 py-5 text-center text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out focus-within:shadow-g-focus hover:border-g-ink hover:bg-g-surface-hover">
              <FileText aria-hidden="true" className="size-5 text-g-ink-2" strokeWidth={1.75} />
              <span>Add your resume</span>
              <span className="text-g-meta font-normal text-g-ink-3">PDF, Word document, PNG, or JPEG — shared only after acceptance</span>
              <input id={resumeId} type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={event => { composer.pickResume(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }} />
            </label>
          )}
        </GoalField>
      </div>

      <fieldset data-ask-send-field="reasons" className="grid gap-2 border-t border-g-hairline pt-5">
        <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">04 · Strong-fit note</p>
        <legend className="text-g-label text-g-ink">Why me</legend>
        <p className="-mt-1 mb-1 text-pretty text-g-meta text-g-ink-3">Three reasons, up to <GoalNum>{WHY_ME_MAX}</GoalNum> characters each. One specific result beats a list of skills.</p>
        {composer.resumeAutofillBanner}
        {composer.reasons.map((reason, index) => (
          <GoalReasonInput key={index} index={index} value={reason} max={WHY_ME_MAX} placeholder={PLACEHOLDERS[index]} onChange={value => composer.onReasonChange(index, value)} />
        ))}
        {composer.reasonsError ? <p role="alert" className="text-g-meta text-g-ink">{composer.reasonsError}</p> : null}
        <ReasonsCoach reasons={composer.reasons} signedIn={composer.signedIn} companyName={composer.discoveredCompany?.name ?? company?.name} />
        <PitchBuilder reasons={composer.reasons} onReasonChange={composer.onReasonChange}
          companyName={composer.discoveredCompany?.name ?? company?.name} roleTitle={composer.jobSelection?.title} />
        <PitchCardPanel roleTitle={composer.jobSelection?.title} signedIn={composer.signedIn} getToken={getToken} onReasonChange={composer.onReasonChange} />
      </fieldset>

      {composer.contact ? <AskContactFields contact={composer.contact} /> : null}

      <PinnedWorkPicker work={composer.work} />
      <EvidenceChoices choices={composer.evidence} />
    </div>
  );
}

/**
 * The coverage answer, above the resume. Every state says something true and nothing promises an
 * answer: "covered" is the directory's own presence (at least one verified, unsuspended referrer with
 * a current work email), "waiting" is #99's line plus D-439's routing fact, "pending" is a read still
 * in flight, and a failed read says only what is true whatever the coverage turns out to be.
 */
function AskCoverageAnswer({ coverage }: { coverage: AskCoverage }) {
  if (coverage.state === "covered") {
    return <p data-testid="ask-coverage-line" className="text-pretty text-g-label text-g-ink">{companyCoverageLine("covered")}</p>;
  }
  if (coverage.state === "waiting") {
    const name = coverage.companyName;
    return <>
      <p data-testid="ask-coverage-line" className="text-pretty text-g-label text-g-ink">{companyCoverageLine("waiting", name)}</p>
      {name ? <p data-testid="ask-waiting-explainer" className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(name)}</p> : null}
      {name && coverage.companySlug ? <CompanyReferMeHere companySlug={coverage.companySlug} companyName={name} source="ask" presence="none" /> : null}
    </>;
  }
  if (coverage.state === "pending") {
    return <p role="status" className="text-pretty text-g-meta text-g-ink-2">{coverage.companyName ? `Checking whether a verified ${coverage.companyName} employee can review your request…` : "Checking whether a verified employee can review your request…"}</p>;
  }
  if (!coverage.companyName) {
    return <p className="text-pretty text-g-meta text-g-ink-2">Add the job link first, so you can see whether a verified employee at that company can review your request before you add a resume.</p>;
  }
  return <p className="text-pretty text-g-meta text-g-ink-2">{requestWaitsNote()}</p>;
}
