// Refs #2879: the company door's ask composer and drawer are loaded on demand, so a first visit paints the
// company facts and primary action without downloading the resume, draft, rules and send machinery first.
// Once mounted, the composer stays mounted across close/reopen so closing the drawer keeps the draft.
import { useLayoutEffect, useRef } from "react";
import type { PublicCompany } from "@/lib/companyDirectory";
import type { PublicOpportunityPost } from "@/lib/companyOpportunities";
import type { CatalogJob } from "@shared/jobCatalog";
import { AskDrawer } from "./AskDrawer";
import { useAskComposer } from "./useAskComposer";

export type CompanyAskRequestInput =
  | { kind: "hero" }
  | { kind: "post"; post: PublicOpportunityPost }
  | { kind: "job"; job: CatalogJob }
  | { kind: "url"; url: string };
export type CompanyAskRequest = CompanyAskRequestInput & { id: number };

interface Props {
  company: PublicCompany;
  open: boolean;
  request: CompanyAskRequest | null;
  onOpenChange(open: boolean): void;
}

export default function CompanyAskDrawer({ company, open, request, onOpenChange }: Props) {
  const composer = useAskComposer(company, { companyDoor: true });
  const appliedRequest = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!request || appliedRequest.current === request.id) return;
    appliedRequest.current = request.id;
    if (request.kind === "hero") {
      composer.selectPost(null);
      composer.selectJob(null);
    } else if (request.kind === "post") {
      composer.selectPost({ opportunityId: request.post.id, jobUrl: request.post.targetRoleUrl });
    } else if (request.kind === "job") {
      composer.selectJob(request.job);
    } else {
      composer.selectPost(null);
      composer.selectJob(null);
      composer.onUrlChange(request.url);
    }
  }, [request, composer]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      composer.selectPost(null);
      composer.clearAfterClose();
    }
    onOpenChange(next);
  };

  return (
    <AskDrawer
      open={open}
      onOpenChange={handleOpenChange}
      company={company}
      presence={company.referrerPresence ?? null}
      isPostSelected={Boolean(composer.postSelection)}
      postRules={composer.postRules}
      postRuleAnswers={composer.postRuleAnswers}
      onPostRuleChange={composer.onPostRuleChange}
      onChangeRole={() => composer.selectPost(null)}
      jobSelection={composer.jobSelection}
      onChangeJob={() => composer.selectJob(null)}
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
      contact={composer.contact}
      work={composer.work}
      evidence={composer.evidence}
      watch={composer.watch}
      cost={composer.cost}
      costRetry={composer.costRetry}
      topUp={composer.topUp}
      onTopUp={composer.onTopUp}
      creditGap={composer.creditGap}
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
      onAnother={() => handleOpenChange(false)}
    />
  );
}
