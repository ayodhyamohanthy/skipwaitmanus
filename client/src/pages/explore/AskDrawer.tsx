// The ask drawer (approved comp design/goal-ui/pick/find-a-referral.*): the
// job link with an honest hint, the resume (shared only after a referrer
// accepts), "Why me" as three reasons of up to 140 characters (D-077(4)), and
// the cost line beside Send ask from the first moment. The parent owns the
// form state, so closing the drawer keeps the draft.
import { FileText, Info, Lock } from "lucide-react";
import { reportFunnelStep } from "@/lib/funnelStep";
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalDrawer } from "@/components/goal/GoalDrawer";
import { GoalField, GoalFieldError, GoalTextInput } from "@/components/goal/GoalField";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalReasonInput } from "@/components/goal/GoalReasonInput";
import { GoalVerifiedMark } from "@/components/goal/GoalVerifiedMark";
import { CompanyReferMeHere } from "@/components/goal/CompanyReferMeHere";
import { GoalPasteButton } from "@/components/goal/GoalPasteButton";
import { RequestShareSheet } from "@/components/requests/RequestShareSheet";
import { REQUEST_SHARING_ENABLED } from "@shared/requestSharing";
import { hapticTick } from "@/lib/deviceNative";
import type { AskJobSelection } from "./askJobSelection";
import type { PublicCompany } from "@shared/companies";
import { isPlaceholderLocation } from "@shared/jobLocation";
import { JOB_LEVEL_LABELS, type JobLevel } from "@shared/jobLevel";
import { ADD_CREDITS_HREF, ADD_CREDITS_LABEL, ASK_REFUND_CLAUSE, ASK_TRUST_LINE, type AskCostLine } from "@shared/moneyCopy";
import { askCardPrivacySentence, noReferrerYetExplainer, referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { WHY_ME_MAX } from "@shared/whyMe";
import type { PinnedWorkState } from "@/components/ask/PinnedWorkPicker";
import { PinnedWorkPicker } from "@/components/ask/PinnedWorkPicker";
import { EvidenceChoices, type EvidenceChoicesState } from "@/components/ask/EvidenceChoices";
import { PitchBuilder } from "@/components/ask/PitchBuilder";
import { AskContactFields, type AskContactState } from "@/components/ask/AskContactFields";
import type { SendProblemField } from "./sendProblemField";
import { PitchCardPanel } from "@/components/pitch-card/PitchCardPanel";
import { NoShowConsequence } from "@/components/trust/NoShowConsequence";
import type { LinkHint } from "./findModel";
import type { OpportunityAskRules } from "@shared/opportunityAskRules";
import { PostRulesGate, type PostRuleAnswerDraft, type PostRuleAnswersDraft } from "@/components/opportunities/PostRulesGate";
import { JobLinkFromPosting } from "./JobLinkFromPosting";
import { ReasonsCoach } from "./ReasonsCoach";
import { SentInviteOffer } from "./SentInviteOffer";
import { WarmFirstSection } from "@/components/warm-first/WarmFirstSection";

export type AskResume = { name: string } | null;
export type AskSentView = {
  company: string;
  detail: string;
  slots: string | null;
  trackHref: string;
  /** D-429 (3): the created request and whether it is waiting for coverage; both sent screens read these to offer the invite link. */
  requestId: number;
  roleTitle: string;
  waitingForCoverage: boolean;
  /** D-1450: the response's own company domain and waiting-request coverage invitation code, when it returned one. */
  companyDomain?: string | null;
  coverageInviteCode?: string;
};
/** BUG-2030: the price check failed; the seeker can ask again in place instead of reloading and losing their reasons. */
export type AskCostRetry = { retrying: boolean; offline: boolean; onRetry(): void };

/** BUG-2030: the one "Try again" for a failed price check, shared by the drawer and the /ask page. Never the primary action. */
export function AskCostRetryButton({ retry, className }: { retry: AskCostRetry | null | undefined; className?: string }) {
  if (!retry) return null;
  return (
    <GoalButton variant="ghost" size="sm" flush className={className} busy={retry.retrying} busyLabel="Trying again…" disabledReason={retry.offline ? "Go online to try again" : undefined} onClick={retry.onRetry}>
      Try again
    </GoalButton>
  );
}

const PLACEHOLDERS = [
  "One result that proves you can do this job…",
  "Another result, with a number if you have one…",
  "A third reason: a skill the posting asks for, or why this team…",
] as const;

export type AskDrawerProps = {
  open: boolean;
  onOpenChange(open: boolean): void;
  company: PublicCompany | null;
  context: string | null;
  signedIn: boolean;
  url: string;
  onUrlChange(value: string, pasted?: boolean): void;
  onUrlBlur(): void;
  hint: LinkHint;
  resume: AskResume;
  onPickResume(file: File | null): void;
  resumeError: string;
  reasons: readonly [string, string, string];
  onReasonChange(index: number, value: string): void;
  reasonsError: string;
  /** FIRSTVISIT-packet-contact (§2.8): non-null only while REFERRAL_PACKET_ENABLED is on. */
  contact?: AskContactState | null;
  /** Task 13: the pieces this ask carries; the parent owns the state. */
  work: PinnedWorkState;
  /** VOUCH-ui (D-572): verified past employers and AI summary consent; the parent composer owns the state. */
  evidence?: EvidenceChoicesState;
  watch: { state: "idle" | "busy" | "done" | "error"; message: string; onWatch(): void } | null;
  /** PULL-standing-ask: the company's referrer presence, so a card with nobody joined says what the wait is. */
  presence?: "present" | "none" | null;
  cost: AskCostLine;
  /** BUG-2030: set while the price check has failed; renders "Try again" beside the cost line. */
  costRetry?: AskCostRetry | null;
  /** D-174: whether a posted role is selected, showing read-only link and Change role */
  isPostSelected?: boolean;
  postSelection?: { opportunityId?: number | null } | null;
  /** RULES-ask (D-517): the selected post's rules and the seeker's answers, rendered as the first step of the request. */
  postRules?: OpportunityAskRules;
  postRuleAnswers?: PostRuleAnswersDraft;
  onPostRuleChange?: (index: number, answer: PostRuleAnswerDraft) => void;
  onChangeRole?: () => void;
  /** D-174: whether a careers-site catalog job is selected, showing read-only title/location/level/link and Change job */
  jobSelection?: AskJobSelection | null;
  onChangeJob?: () => void;
  /** D-132 item 3 (flag VITE_ASK_LEVEL_COST): set when the by-level quote is short; the primary action becomes the top-up. */
  topUp: { shortfall: number; href?: string } | null;
  /** P0 zero-balance: the quote prices the ask above an empty wallet; the cost block offers the way to get a referral. */
  creditGap?: { shortfall: number; href: string } | null;
  onTopUp?: (event?: React.MouseEvent) => void;
  sendLabel: string;
  sendBusyLabel: string;
  sending: boolean;
  sendBlocked?: string;
  sendGuidance?: string | null;
  /** True once the seeker pressed Send: what still stops the send is shown as an error (crimson), not a hint. */
  sendAttempted?: boolean;
  creditRecovery?: boolean;
  onSend(): void;
  /** A press on a blocked Send (button or keyboard): marks the attempt so the reason shows as an error. */
  onBlockedSend?: () => void;
  /** The first field to fix before Send can go; a press moves focus there. */
  sendProblemField?: SendProblemField | null;
  /** The job link's posting belongs to another company: the field is marked invalid. */
  linkBlocked?: boolean;
  onSaveDraft: (() => void) | null;
  draftState: "idle" | "saving" | "saved";
  error: ReactNode;
  sent: AskSentView | null;
  /** MOBILE-both-prompt (switch off): the composer's sent-state sheet. Rendered inside the drawer's React tree so the
   * desktop drawer (non-modal) reads the sheet's focus as its own and stays open under it. */
  bothRolesPrompt?: ReactNode;
  onAnother(): void;
};

/** A catalog level is a plain number; only a known 1-10 level has an honest label. */
const jobLevelLabel = (level: number): string | null =>
  Number.isInteger(level) && level >= 1 && level <= 10 ? JOB_LEVEL_LABELS[level as JobLevel] : null;

/** The cost line is a clause that may have no full stop; the merged block reads it as a sentence. The stop sits
 * outside the live region so the cost line's own text stays exactly the price, unchanged for screen readers. */
const sentenceStop = (line: string): string => (/[.!?]$/.test(line) ? "" : ".");

export function AskDrawer(props: AskDrawerProps) {
  const { company, sent } = props;
  // FUNNEL-drawer-open: one count per opening, so the cohort that opens the drawer and leaves is visible. Signed out
  // included on purpose - that is the person this counter exists for, and it is why the endpoint is public.
  useEffect(() => {
    if (props.open) reportFunnelStep("ask_drawer_opened");
  }, [props.open]);
  const isPostSelected = Boolean(props.isPostSelected || props.postSelection?.opportunityId);
  // FIRSTVISIT-drafts-keep (§2.26): the phone sheet gives the form room by collapsing the long refund
  // paragraph into one line and a link to the refund policy; desktop keeps the full paragraph.
  const isRefundDetail = props.cost.detail.startsWith("The charge is refunded");
  const linkId = useId();
  const resumeId = useId();
  const reasonsRef = useRef<HTMLFieldSetElement>(null);
  // A press with something left to fix takes the seeker to it: the field scrolls into view and takes focus,
  // while the same words show in crimson at the field, beside Send and in a toast.
  const focusProblem = () => {
    const field = props.sendProblemField;
    const target = field === "link" ? document.getElementById(linkId)
      : field === "resume" ? document.getElementById(resumeId)
        : field === "reasons" ? reasonsRef.current?.querySelector("textarea") ?? null : null;
    if (!target) return;
    target.scrollIntoView?.({ block: "center" });
    target.focus({ preventScroll: true });
  };
  const pressSend = () => { if (props.sendProblemField) focusProblem(); hapticTick(); props.onSend(); };
  const pressBlockedSend = () => { props.onBlockedSend?.(); focusProblem(); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !props.sending) {
      event.preventDefault();
      if (props.sendBlocked) pressBlockedSend();
      else pressSend();
    }
  };
  const footer = sent ? (
    <div className="flex flex-wrap items-center justify-end gap-2 max-gdesk:grid max-gdesk:grid-cols-[1fr_2fr]">
      <GoalButton variant="ghost" touch="large" onClick={props.onAnother}>New referral</GoalButton>
      <GoalButton asChild variant="primary" touch="large"><Link href={sent.trackHref}>Track this referral</Link></GoalButton>
    </div>
  ) : (
    <>
      {/* PULL-standing-ask: the privacy half of the wait, above the money block and only when nobody has joined. */}
      {props.presence === "none" ? (
        <p data-testid="goal-ask-privacy" className="text-pretty text-g-meta text-g-ink-2">{askCardPrivacySentence()}</p>
      ) : null}
      {/* ASK-copy-merge (owner, 23 Dec 2026): one block, one sentence, all four facts - price, charge
          condition, refund, link. The price clause is the cost line itself, so the number is readable
          before the tap; the refund clause and the link are what the old second sentence added. The two
          used to say the charge condition twice and cost five lines at 390 between them. */}
      {isRefundDetail ? (
        <p data-testid="goal-ask-charge" className="text-pretty text-g-meta text-g-ink-2">
          <span data-testid="goal-ask-cost" aria-live="polite" className="font-medium text-g-ink">{props.cost.line}</span>{sentenceStop(props.cost.line)}{" "}
          {ASK_REFUND_CLAUSE} <Link href="/help#charging" className="g-hit whitespace-nowrap text-g-ink underline decoration-g-control-edge underline-offset-[3px]">How charging works</Link>
        </p>
      ) : (
        <>
          {/* Polite live line: a screen reader hears the price arrive, or that it could not be priced (BUG-2030). */}
          <p data-testid="goal-ask-cost" aria-live="polite" className="text-g-label text-g-ink">{props.cost.line}</p>
          <p className="text-pretty text-g-meta text-g-ink-2">{props.cost.detail}</p>
        </>
      )}
      <AskCostRetryButton retry={props.costRetry} className="mt-1" />
      {/* P0 zero-balance: a quote that prices the ask above an empty wallet offers the way to get a referral. */}
      {props.creditGap ? (
        <p data-testid="ask-credit-gap" className="mt-1 text-pretty text-g-meta text-g-ink-2">
          You have no referral to use for this request yet.{" "}
          <Link href={props.creditGap.href} onClick={props.onTopUp} className="g-hit text-g-ink underline underline-offset-4">Add referrals</Link>
        </p>
      ) : null}
      {/* SPEC-first-ask C follow-up: the allowance and balance clauses repeated the cost line directly above,
          so only the trust fact stays. It is the one a nervous person needs - whether this is a scam - and it
          keeps the block above Send shorter than it was. */}
      <p data-testid="goal-money-sentence" className="text-pretty text-g-meta text-g-ink-3">{ASK_TRUST_LINE}</p>
      {/* One line per message: after a press the send error repeats a missing-field reason, so it is shown once. */}
      {props.sendGuidance && props.sendGuidance !== props.error ? (
        <div data-testid="ask-send-guidance" className="mt-2">
          {props.sendAttempted
            ? <GoalFieldError role="alert">{props.sendGuidance}</GoalFieldError>
            : <p role="status" className="text-pretty text-g-meta text-g-ink">{props.sendGuidance}</p>}
        </div>
      ) : null}
      {props.creditRecovery ? <Link href="/plans" className="inline-flex min-h-11 items-center text-g-meta text-g-ink underline underline-offset-4">View referral options</Link> : null}
      {props.error ? <div data-testid="ask-send-error" className="mt-1"><GoalFieldError role="alert">{props.error}</GoalFieldError></div> : null}
      {/* D-1141: the no-show consequence at the sheet's own commit surface, in the same words /ask shows and the
          server enforces (shared/noShowPolicy.ts). It sits in the footer above Send rather than in the scrolling
          body: the footer is the only part of the sheet on screen when a thumb reaches the button, and the body
          scrolls, so a warning in the body is one a person can send without ever passing it (issue #5322). Same
          component as /ask, so the two surfaces cannot say different consequences for the same act. */}
      <NoShowConsequence role="seeker" className="mt-3 text-pretty text-g-meta text-g-ink-3" />
      <div className="mt-4 flex items-center justify-end gap-2 max-gdesk:grid max-gdesk:grid-cols-[1fr_2fr]">
        {props.onSaveDraft ? (
          <GoalButton variant="ghost" touch="large" busy={props.draftState === "saving"} busyLabel="Saving…" onClick={props.onSaveDraft}>
            {props.draftState === "saved" ? "Draft saved" : "Save draft"}
          </GoalButton>
        ) : <span className="max-gdesk:hidden" />}
        <span aria-hidden="true" className="h-6 w-px bg-g-hairline max-gdesk:hidden" />
        {props.topUp ? (
          <GoalButton asChild variant="primary" touch="large" className={props.onSaveDraft ? undefined : "max-gdesk:col-span-2"}>
            <Link href={props.topUp?.href ?? ADD_CREDITS_HREF} onClick={props.onTopUp}>{ADD_CREDITS_LABEL}</Link>
          </GoalButton>
        ) : (
          <GoalButton variant="primary" touch="large" keys={[{ icon: "command" }, { icon: "corner-down-left" }]} busy={props.sending} busyLabel={props.sendBusyLabel} disabledReason={props.sendBlocked} onBlockedClick={pressBlockedSend} onClick={pressSend} className={props.onSaveDraft ? undefined : "max-gdesk:col-span-2"}>
            {props.sendLabel}
          </GoalButton>
        )}
      </div>
    </>
  );

  return (
    <GoalDrawer open={props.open} onOpenChange={props.onOpenChange} title={sent ? (sent.waitingForCoverage ? "Referral request saved" : "Referral request sent") : "Request a referral"} context={props.context ?? undefined} closeLabel="Close" footer={footer}>
      {sent ? (
        <div className="grid gap-2" role="status">
          <p className="text-g-heading text-g-ink">{sent.waitingForCoverage ? `Referral request saved for ${sent.company}.` : `Referral request sent to ${sent.company}.`}</p>
          <p className="text-pretty text-g-body text-g-ink-2">{sent.detail}</p>
          {sent.slots ? <p className="text-g-meta text-g-ink-2">{sent.slots}</p> : null}
          <SentInviteOffer sent={sent} />
          {REQUEST_SHARING_ENABLED ? <RequestShareSheet requestId={sent.requestId} companyName={sent.company} /> : null}
          {props.bothRolesPrompt}
        </div>
      ) : (
        <div className="contents" onKeyDown={onKeyDown}>
          <div className="grid gap-2">
            {company ? <GoalVerifiedMark>{`Only verified ${company.name} employees can see it`}</GoalVerifiedMark> : null}
            {company && company.referrerPresence === "none" ? (
              <>
                <p className="mt-1 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel("none", company.name)}</p>
                <p data-testid="ask-waiting-explainer" className="mt-1 text-pretty text-g-meta text-g-ink-3">{noReferrerYetExplainer(company.name)}</p>
                <CompanyReferMeHere companySlug={company.slug} companyName={company.name} source="ask" presence={company.referrerPresence} />
              </>
            ) : null}
            <p className="text-pretty text-g-meta text-g-ink-2">{props.contact ? "Referrers see your job link and reasons. Your name, resume and the contact details you share are visible only to a referrer who accepts." : "Referrers see your job link and reasons. Your name and resume are shared only if one accepts."}</p>
            {!props.signedIn ? <p className="text-pretty text-g-meta text-g-ink">You’ll sign in before it’s sent. We keep your link and reasons.</p> : null}
          </div>

          {/* WARM-first-routing (D-553): people you already know at this company come before strangers. */}
          {company ? <WarmFirstSection company={{ slug: company.slug, name: company.name, domains: company.domains }} variant="composer" roleTitle={props.jobSelection?.title ?? null} /> : null}

          {/* RULES-ask (D-517): a post's rules are the first step of the request, before any field or spend. */}
          {props.postRules && props.postRules.length > 0 ? (
            <PostRulesGate
              rules={props.postRules}
              answers={props.postRuleAnswers ?? []}
              onChange={props.onPostRuleChange ?? (() => undefined)}
              onRequest={() => undefined}
              showRequest={false}
            />
          ) : null}

          {props.jobSelection ? (
            <div className="grid gap-2">
              <div className="rounded-g-control border border-g-hairline bg-g-surface-sunken p-3">
                <h3 className="break-words text-g-label text-g-ink">{props.jobSelection.title}</h3>
                <p className="mt-1 break-words text-g-meta text-g-ink-3">
                  {(props.jobSelection.locations ?? []).join(" · ") || (isPlaceholderLocation(props.jobSelection.rawLocation ?? "") ? "" : props.jobSelection.rawLocation) || "Location not stated"}
                </p>
                <p className="mt-0.5 break-words text-g-meta text-g-ink-3">{props.jobSelection.level ? jobLevelLabel(props.jobSelection.level) ?? "Level not stated" : "Level not stated"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={props.jobSelection.applyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-g-meta text-g-ink-2 underline decoration-g-hairline underline-offset-2 hover:text-g-ink"
                >
                  {`View posting for ${props.jobSelection.title}`}
                </a>
                {props.onChangeJob ? (
                  <GoalButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="shrink-0 text-g-meta text-g-ink-2 hover:text-g-ink"
                    onClick={props.onChangeJob}
                  >
                    Change job
                  </GoalButton>
                ) : null}
              </div>
            </div>
          ) : (
            <GoalField
              label="Job link"
              htmlFor={linkId}
              hint={props.hint && props.hint.tone !== "error" && !props.linkBlocked ? { icon: Info, text: props.hint.text, tone: props.hint.tone === "pass" ? "pass" : "muted" } : undefined}
              error={props.hint?.tone === "error" ? props.hint.text : undefined}
            >
              {isPostSelected ? (
                <div className="flex items-center gap-2">
                  <GoalTextInput
                    id={linkId}
                    data-ask-send-field="link"
                    readOnly
                    aria-readonly="true"
                    type="url"
                    value={props.url}
                    className="bg-g-surface-sunken text-g-ink-2"
                  />
                  {props.onChangeRole ? (
                    <GoalButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-g-meta text-g-ink-2 hover:text-g-ink"
                      onClick={props.onChangeRole}
                    >
                      Change role
                    </GoalButton>
                  ) : null}
                </div>
              ) : (<>
                <GoalTextInput
                  id={linkId}
                  data-ask-send-field="link"
                  autoFocus
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoComplete="url"
                  spellCheck={false}
                  placeholder={company ? `https://careers.${company.domains[0]}/…` : "Paste the job posting link…"}
                  value={props.url}
                  invalid={props.hint?.tone === "error" || props.linkBlocked === true}
                  onChange={event => props.onUrlChange(event.target.value, (event.nativeEvent as InputEvent).inputType === "insertFromPaste")}
                  onBlur={props.onUrlBlur}
                />
                {/* MOBILE-device-native (switch off): paste a job link in one tap while the field is empty. */}
                {!props.url.trim() ? <GoalPasteButton label="Paste job link" className="mt-2" onPaste={text => props.onUrlChange(text, true)} /> : null}
              </>)}
            </GoalField>
          )}

          {/* D-094 item 2 (switch off): what the posting says, under its link. */}
          <JobLinkFromPosting url={props.url} company={company} />

          <GoalField
            label="Resume"
            htmlFor={resumeId}
            hint={{ icon: Lock, text: props.resume ? "Shared after a referrer accepts" : "Add the resume you want a referrer to see", tone: "muted" }}
            error={props.resumeError || undefined}
          >
            {!props.signedIn ? (
              <p className="text-pretty text-g-meta text-g-ink-2">You’ll add your resume after you sign in.</p>
            ) : props.resume ? (
              <div data-ask-send-field="resume" className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-g-control border border-g-hairline py-2 pr-1.5 pl-3.5 max-gdesk:pr-1 max-gdesk:pl-3">
                <FileText aria-hidden="true" className="size-5 text-g-ink-2" strokeWidth={1.75} />
                <span title={props.resume.name} className="min-w-0 truncate text-g-body text-g-ink">{props.resume.name}</span>
                <label className="relative inline-flex h-9 cursor-pointer items-center rounded-g-control px-3 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out focus-within:shadow-g-focus hover:bg-g-surface-hover max-gdesk:h-11">
                  Change
                  <input id={resumeId} type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={event => { props.onPickResume(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }} />
                </label>
              </div>
            ) : (
              <label data-ask-send-field="resume" className="relative inline-flex h-10 w-fit cursor-pointer items-center gap-2 rounded-g-control border border-g-control-edge px-3.5 text-g-label text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out focus-within:shadow-g-focus hover:bg-g-surface-hover max-gdesk:h-12">
                <FileText aria-hidden="true" className="size-4" strokeWidth={1.75} />
                Add your resume
                <input id={resumeId} type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={event => { props.onPickResume(event.target.files?.[0] ?? null); event.currentTarget.value = ""; }} />
              </label>
            )}
          </GoalField>

          <fieldset ref={reasonsRef} data-ask-send-field="reasons" className="grid gap-2">
            <legend className="text-g-label text-g-ink">Why me</legend>
            <p className="-mt-1 mb-1 text-pretty text-g-meta text-g-ink-3">Three reasons, up to <GoalNum>{WHY_ME_MAX}</GoalNum> characters each. One specific result beats a list of skills.</p>
            {props.reasons.map((reason, index) => (
              <GoalReasonInput key={index} index={index} value={reason} max={WHY_ME_MAX} placeholder={PLACEHOLDERS[index]} onChange={value => props.onReasonChange(index, value)} />
            ))}
            {/* A screen names no status hue (R3): the crimson error line comes from the GoalField primitive. */}
            {props.reasonsError ? <GoalFieldError role="alert">{props.reasonsError}</GoalFieldError> : null}
            <ReasonsCoach reasons={props.reasons} signedIn={props.signedIn} companyName={props.company?.name} />
            <PitchBuilder reasons={props.reasons} onReasonChange={props.onReasonChange}
              companyName={props.company?.name} roleTitle={props.jobSelection?.title} />
            <PitchCardPanel roleTitle={props.jobSelection?.title} signedIn={props.signedIn} onReasonChange={props.onReasonChange} />
          </fieldset>

          {props.contact ? <AskContactFields contact={props.contact} /> : null}

          <PinnedWorkPicker work={props.work} />
          <EvidenceChoices choices={props.evidence} />
        </div>
      )}
    </GoalDrawer>
  );
}
