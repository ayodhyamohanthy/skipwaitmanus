// D-393 (a): the referrer-side sandbox boundary in one place. A sandbox request (the demo seeker's) may be seen and
// acted on only by the demo referrer, who acts as its verified employee for sandbox requests only. A real request
// may never be seen or acted on by a sandbox account, even at the demo account's own domain. Every referrer-side
// decision that is not already fenced to the viewer's verified company asks this rule before it trusts a company.
import { isSandboxAccount, isSandboxReferrer, isSandboxSeeker } from "../shared/sandboxRequests";

export function sandboxAllowsReferrerAction(viewerEmail: string | null | undefined, seekerEmail: string | null | undefined): boolean {
  return isSandboxSeeker(seekerEmail) ? isSandboxReferrer(viewerEmail) : !isSandboxAccount(viewerEmail);
}
