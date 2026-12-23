// PERF-explore-lcp (#2566, D-521): the Ask drawer and its composer machinery load on the seeker's
// first interaction. Explore.tsx imports this module through React.lazy, so explore.html's first-paint
// graph no longer preloads useAskComposer and the drawer's own imports. Once opened, it renders the
// same AskDrawer with the same props and keeps the composer's behavior and DOM unchanged.
import { useEffect, useRef } from "react";
import type { PublicCompany } from "@shared/companies";
import { completeTargetRoleUrl } from "@shared/referralUrl";
import type { SearchJobLink } from "@shared/search";
import { AskDrawer } from "./AskDrawer";
import { useAskComposer, type AskComposer } from "./useAskComposer";

import type { AskJobSelection } from "./askJobSelection";

export type ExploreAskControls = Pick<AskComposer, "resetForm" | "clearAfterClose" | "onUrlChange" | "selectJob">;
export type ExploreAskControlsRef = { current: ExploreAskControls | null };

export default function ExploreAskDrawer({ company, open, onOpenChange, onAnother, controls, initialUrl, initialJob, preview, onInitialUrlApplied }: {
  company: PublicCompany | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAnother: () => void;
  controls: ExploreAskControlsRef;
  /** A job link picked before the drawer's code finished loading; applied once on mount. */
  initialUrl: string | null;
  /** KEYWORD-ask: the catalog job a result row carried while this chunk was still loading. */
  initialJob: AskJobSelection | null;
  /** Only display the resolved title. The composer still validates the pasted URL. */
  preview?: SearchJobLink | null;
  onInitialUrlApplied: () => void;
}) {
  const composer = useAskComposer(company);
  useEffect(() => {
    controls.current = { resetForm: composer.resetForm, clearAfterClose: composer.clearAfterClose, onUrlChange: composer.onUrlChange, selectJob: composer.selectJob };
  });
  useEffect(() => () => { controls.current = null; }, []);
  // The page's own call is the same composer method; it waits here only while the chunk loads.
  const appliedUrl = useRef<string | null>(null);
  const applyInitialUrl = composer.onUrlChange;
  useEffect(() => {
    if (!initialUrl || !company || appliedUrl.current === initialUrl) return;
    appliedUrl.current = initialUrl;
    // A row that carried its job selects the job (which also sets the same link);
    // a bare link keeps the URL-only path.
    if (initialJob) composer.selectJob(initialJob);
    else applyInitialUrl(initialUrl);
    onInitialUrlApplied();
  }, [initialUrl, initialJob, company, applyInitialUrl, onInitialUrlApplied, composer]);

  if (!company) return null;
  const previewTitle = !composer.jobSelection && preview?.companySlug === company.slug && preview.url === composer.url
    ? preview.roleTitle : null;
  const context = previewTitle ? `${company.name} · ${previewTitle}` : composer.context;
  return (
    <AskDrawer
      open={open}
      onOpenChange={onOpenChange}
      company={company}
      postRules={composer.postRules}
      postRuleAnswers={composer.postRuleAnswers}
      onPostRuleChange={composer.onPostRuleChange}
      context={composer.sent ? null : context}
      signedIn={composer.signedIn}
      url={composer.url}
      onUrlChange={(value, pasted) => {
        // A catalog id takes precedence over the field, so drop it when the seeker changes postings.
        if (composer.jobSelection) {
          const nextUrl = pasted ? completeTargetRoleUrl(value) : value.trim();
          if (nextUrl !== composer.jobSelection.applyUrl) composer.selectJob(null);
        }
        composer.onUrlChange(value, pasted);
      }}
      onUrlBlur={composer.onUrlBlur}
      hint={composer.hint}
      resume={composer.resumeView}
      onPickResume={composer.pickResume}
      resumeError={composer.resumeError}
      reasons={composer.reasons}
      onReasonChange={composer.onReasonChange}
      reasonsError={composer.reasonsError}
      contact={composer.contact}
      work={composer.work}
      evidence={composer.evidence}
      watch={composer.watch}
      cost={composer.cost}
      costRetry={composer.costRetry}
      topUp={composer.topUp}
      onTopUp={composer.onTopUp}
      sendLabel={composer.sendLabel}
      sendBusyLabel={composer.sendBusyLabel}
      sending={composer.sending}
      sendBlocked={composer.sendBlocked}
      sendGuidance={composer.sendGuidance}
      sendAttempted={composer.sendAttempted}
      onBlockedSend={composer.blockedSend}
      sendProblemField={composer.sendProblemField}
      linkBlocked={composer.linkBlocked}
      creditRecovery={composer.creditRecovery}
      onSend={composer.send}
      onSaveDraft={composer.onSaveDraft}
      draftState={composer.draftState}
      error={composer.sendError}
      sent={composer.sent}
      bothRolesPrompt={composer.bothRolesPrompt}
      onAnother={onAnother}
    />
  );
}
