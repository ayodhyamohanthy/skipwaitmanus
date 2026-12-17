// BUG #2661: the Ask drawer and its composer hook (useAskComposer) are lazy-loaded off
// /explore's first paint. Static imports put the 22 KB-gzip composer chunk and its
// drawer dependencies in explore.html's 39-module preload graph, competing with the
// app entry on slow 4G before the heading could paint (LCP > 4000 ms). This module is
// the only static importer of AskDrawer/useAskComposer in the directory; Explore keeps
// form state, total counts, and the deferred URL hand-off through the small ref/prop
// API below, so opening a company behaves the same once the chunk arrives.
import { useEffect, useRef, type MutableRefObject } from "react";
import type { PublicCompany } from "@shared/companies";
import { AskDrawer } from "./AskDrawer";
import { useAskComposer } from "./useAskComposer";

export type ExploreAskComposerApi = { resetForm(options?: { clearResume?: boolean }): void };

export type ExploreAskDrawerProps = {
  company: PublicCompany;
  open: boolean;
  onOpenChange(open: boolean): void;
  initialUrl: { slug: string; url: string } | null;
  onInitialUrlApplied(): void;
  onAnother(): void;
  apiRef: MutableRefObject<ExploreAskComposerApi | null>;
};

export default function ExploreAskDrawer({ company, open, onOpenChange, initialUrl, onInitialUrlApplied, onAnother, apiRef }: ExploreAskDrawerProps) {
  const composer = useAskComposer(company);
  // Explore's previous behavior: switching to a different company starts a fresh form; reopening the
  // same open form clears only on the resetForm calls it issues through apiRef (e.g. "Ask another").
  const lastSlug = useRef<string | null>(company.slug);
  apiRef.current = { resetForm: composer.resetForm };
  useEffect(() => () => { apiRef.current = null; }, [apiRef]);
  useEffect(() => {
    if (lastSlug.current === company.slug) return;
    lastSlug.current = company.slug;
    composer.resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.slug]);
  useEffect(() => {
    if (!initialUrl || initialUrl.slug !== company.slug) return;
    composer.onUrlChange(initialUrl.url);
    onInitialUrlApplied();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialUrl, company.slug]);
  return (
    <AskDrawer
      open={open}
      onOpenChange={onOpenChange}
      company={company}
      postRules={composer.postRules}
      postRuleAnswers={composer.postRuleAnswers}
      onPostRuleChange={composer.onPostRuleChange}
      context={composer.sent ? null : composer.context}
      signedIn={composer.signedIn}
      url={composer.url}
      onUrlChange={composer.onUrlChange}
      onUrlBlur={composer.onUrlBlur}
      hint={composer.hint}
      resume={composer.resumeView}
      onPickResume={composer.pickResume}
      resumeError={composer.resumeError}
      reasons={composer.reasons}
      onReasonChange={composer.onReasonChange}
      reasonsError={composer.reasonsError}
      work={composer.work}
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
