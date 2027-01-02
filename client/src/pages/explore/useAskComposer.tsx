// The ask composer's form state and live send path, shared by the /explore
// directory drawer and the /explore/:slug company page (D-048 phase 3 W2).
// Owns the job link, the three "Why me" reasons (D-077(4)), the resume
// pick/upload, the remote draft, the cost line and the send itself
// (idempotency key, slot and per-company caps, sign-in hand-off with a saved
// prefill). The parent owns where the composer lives and what closing means.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { reportFunnelStep } from "@/lib/funnelStep";
import { companyDirectoryKeys } from "@/lib/companyDirectory";
import { companyOpportunityKeys, fetchCompanyOpportunities } from "@/lib/companyOpportunities";
import { emptyPostRuleAnswers, isPostRulesComplete, serializePostRuleAnswers, type PostRuleAnswerDraft, type PostRuleAnswersDraft } from "@/components/opportunities/PostRulesGate";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { goalErrorToast } from "@/components/goal/wrapper/goalToaster";
import { z } from "zod";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { askErrorMessage, confirmedDomainFor, parseInsufficientCredits, parsePlanLimit, parseSentAsk, parseSlotCapReached } from "@/components/ask/askApi";
import { OWN_EMPLOYER_ACTION, ownEmployerMessage, parseOwnEmployerRefusal } from "@shared/ownEmployer";
import { BOTH_ROLES_PROMPT } from "@shared/bothRolesPrompt";
import { BothRolesPrompt } from "@/components/requests/BothRolesSheet";
import { OpenToReferralsPrompt } from "@/components/requests/OpenToReferralsPrompt";
import type { PinnedWorkState } from "@/components/ask/PinnedWorkPicker";
import { loadVerifiedEmployers, type EvidenceChoicesState } from "@/components/ask/EvidenceChoices";
import { VOUCH_EVIDENCE_ENABLED, VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST } from "@shared/vouchEvidence";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { useAskQuote, type AskQuoteFailure } from "@/hooks/useAskQuote";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { notifyInstallSuccess } from "@/lib/appBadge";
import { ASK_PREFILL_TTL_MS, clearAskPrefill, readAskPrefill, saveAskPrefill } from "@/lib/askPrefill";
import { clearDiscoveryHandoff, readDiscoveryHandoff } from "./discoveryHandoff";
import { clearReferralDraft, readReferralDraft } from "@/lib/pwaContinuity";
import { defaultPinnedWorkIds, useAskWorkPieces } from "@/lib/askWorkPieces";
import { discardAskDraftRemote, saveAskDraftRemote, useAskDraft } from "@/lib/askDraftApi";
import { fastLinkCompanyMismatch, fastTrackAskFields, withoutFastTrack, type FastTrackAskFields } from "@/lib/fastTrackHandoff";
import { useFastLinkCompany } from "@/pages/explore/useFastLinkCompany";
import { canShowNudge, markNudgeShown } from "@/lib/upgradeNudges";
import { uploadResume, validateResumeFile, type ResumeDoc } from "@/lib/resumeUpload";
import { RESUME_AUTOFILL_ENABLED } from "@shared/resumeAutofill";
import {
  ResumeAutofillBanner, ResumeAutofillFailure, applyResumeHighlightsToReasons, useResumeAutofillSuggestions,
} from "@/components/onboarding/ResumeAutofillBanner";
import { useSeekerSetup } from "@/lib/useSeekerSetup";
import { countWords } from "@shared/askQuality";
import { companySlugFromDomain, companySlugSchema, DISCOVERED_REQUEST_ENABLED, type DiscoveredCompanyRequest, type PublicCompany } from "@shared/companies";
import type { AskJobSelection } from "./askJobSelection";
import { ADD_CREDITS_HREF, askCostLine, askCostLineWhenShort, CREDIT_ENDED_CAVEAT, creditUsedPhrase, topUpHref, type AskCostLine } from "@shared/moneyCopy";
import { revealSendProblemField, sendProblemFieldFor, type SendProblemField } from "./sendProblemField";
import { usePlansCatalog } from "@/components/plans/plansCatalogApi";
import { trackClarityEvent } from "@/lib/clarity";
import { OPPORTUNITY_FIRST_LOOK_HOURS } from "@shared/companyOpportunities";
import type { OpportunityAskRules } from "@shared/opportunityAskRules";
import { ASK_LEVEL_COST_CLIENT } from "@/lib/goalFlags";
import { COMPANY_CAP_REACHED, COMPANY_COVERAGE_CHANGED, companyCapCopy, slotCapNudgeCopy } from "@shared/openAskSlots";
import { ASK_TTL_DAYS, COVERAGE_WAIT_DAYS } from "@shared/referral";
import { ASK_NO_EXPIRY_ENABLED } from "@shared/askNoExpiry";
import { MAX_ASK_WORK_ITEMS } from "@shared/askWorkItems";
import { REFERRAL_PACKET_ENABLED } from "@shared/referralPacket";
import { referralContactErrors, referralContactFromInput } from "@shared/referrerAskView";
import type { AskContactState } from "@/components/ask/AskContactFields";
import { parseOpportunityAskSearch, type OpportunityAskSearch } from "@shared/companyOpportunities";
import { completeTargetRoleUrl, isValidTargetRoleUrl, jobLinkFitsCompany, normalizeTargetRoleUrl, TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";
import { composeWhyMe, overLimitReasons, splitWhyMe, WHY_ME_MAX, type WhyMeReasons } from "@shared/whyMe";
import type { AskCostRetry, AskResume, AskSentView } from "./AskDrawer";
import { askIdempotencyKey, ASK_IDEMPOTENCY_KEY, buildAskBody } from "./askSend";
import { isUnreadableJobLink, linkHint, roleTitleFromUrl, UNREADABLE_JOB_LINK_FIX, UNREADABLE_JOB_LINK_HINT, type AskCostQuote, type LinkHint } from "./findModel";
import { companyQueryFromLink, pickVerifiedDiscovered } from "./linkCompanyResolve";
import { captureClientError } from "@/lib/sentry";
import { fetchUniversalSearch } from "./universalSearch";
import { domainBelongsToCompany, isOwnJobPageLink, isSafePreview, jobLinkMismatch, jobLinkPrefillEnabled, linkHost, ownJobPageNamesCompany, possessive, useJobLinkPreview, type JobLinkPreview } from "./jobLinkPrefill";
import { askSignInReturnTo, goToSeekerSignIn } from "./signInHandoff";
import { trackFirstQualifiedAction } from "@/lib/journeyEvents";
import { timeoutSignal } from "@/lib/abortSignals";

const MIN_WORDS = 10;

function session(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

/** D-1101: the signed-out ask draft lives in the device store (localStorage) so a new tab restores it. */
function device(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

const ASK_TOPUP_SELECTION_KEY = "skipwait-ask-topup-selection";
// FIRSTVISIT-drafts-keep (§2.26): only the uploaded resume reference is stored, never file bytes.
const askTopUpSelectionSchema = z.strictObject({
  version: z.literal(1),
  userId: z.string().min(1).max(128),
  companySlug: z.string().min(1).max(64).nullable(),
  savedAt: z.number().int().nonnegative(),
  pickedWork: z.array(z.number().int().positive()).max(MAX_ASK_WORK_ITEMS).nullable(),
  uploaded: z.strictObject({ id: z.number().int().positive(), fileName: z.string().min(1).max(255) }).nullable(),
}).refine(value => value.pickedWork !== null || value.uploaded !== null);

type RestoredAskTopUpSelection = { uploaded: ResumeDoc | null; pickedWork: number[] | null; error?: string };

function saveAskTopUpSelection(
  store: Storage | null,
  userId: string | null,
  companySlug: string | null,
  uploaded: ResumeDoc | null,
  pickedWork: number[] | null,
): boolean {
  const hasSelection = uploaded !== null || pickedWork !== null;
  if (!hasSelection) {
    try { store?.removeItem(ASK_TOPUP_SELECTION_KEY); return true; } catch { return false; }
  }
  if (!store || !userId) return false;
  try {
    store.removeItem(ASK_TOPUP_SELECTION_KEY);
    const selection = askTopUpSelectionSchema.parse({
      version: 1,
      userId,
      companySlug,
      savedAt: Date.now(),
      pickedWork,
      uploaded: uploaded ? { id: uploaded.id, fileName: uploaded.fileName } : null,
    });
    store.setItem(ASK_TOPUP_SELECTION_KEY, JSON.stringify(selection));
    return true;
  } catch {
    try { store.removeItem(ASK_TOPUP_SELECTION_KEY); } catch { /* storage may be unavailable */ }
    return false;
  }
}

function clearAskTopUpSelection(store: Storage | null): void {
  try { store?.removeItem(ASK_TOPUP_SELECTION_KEY); } catch { /* tab storage may be unavailable */ }
}

function readAskTopUpSelection(
  store: Storage | null,
  userId: string,
  companySlug: string | null,
  pathname: string,
  now: number = Date.now(),
): RestoredAskTopUpSelection | null {
  if (!store) return null;
  let raw: string | null;
  try { raw = store.getItem(ASK_TOPUP_SELECTION_KEY); } catch { return null; }
  if (!raw) return null;
  const clear = () => clearAskTopUpSelection(store);
  let value: unknown;
  try { value = JSON.parse(raw); } catch {
    clear();
    return { uploaded: null, pickedWork: null, error: "We could not restore your selected resume or work. Your referral request details are still here; check your selections before sending." };
  }
  const parsed = askTopUpSelectionSchema.safeParse(value);
  if (!parsed.success) {
    clear();
    return { uploaded: null, pickedWork: null, error: "We could not restore your selected resume or work. Your referral request details are still here; check your selections before sending." };
  }
  const saved = parsed.data;
  if (saved.userId !== userId || saved.savedAt > now + 60_000 || now - saved.savedAt > ASK_PREFILL_TTL_MS) {
    clear();
    return null;
  }
  if (pathname !== "/ask" && (!companySlug || saved.companySlug !== companySlug)) return null;
  clear();
  return { uploaded: saved.uploaded, pickedWork: saved.pickedWork };
}

function confirmedDomain(url: string): string | undefined {
  try { return confirmedDomainFor(url, localStorage.getItem("bridge-company-confirmation")); } catch { return undefined; }
}

// The /start hand-off (todo "Preserve the job link from start through the ask
// form"): Onboarding.begin writes the referral draft and the company
// confirmation binding, then routes through /request to /ask. Only a fresh,
// confirmation-bound draft fills the composer, so a stale, malformed or
// mismatched draft is cleaned up instead of applied; sign-out already destroys
// the hand-off (logoutPrivacy), so it can never reach a different account.
type StartHandoff = { targetUrl: string };

function readStartHandoff(now: number = Date.now()): StartHandoff | null {
  let store: Storage | null = null;
  try { store = typeof window === "undefined" ? null : window.localStorage; } catch { store = null; }
  if (!store) return null;
  const draft = readReferralDraft(store);
  if (!draft) return null;
  let bound = false;
  try {
    const confirmation = JSON.parse(store.getItem("bridge-company-confirmation") || "null") as { canonicalUrl?: unknown } | null;
    bound = typeof confirmation?.canonicalUrl === "string" && confirmation.canonicalUrl === draft.targetUrl;
  } catch { bound = false; }
  if (now - draft.updatedAt > ASK_PREFILL_TTL_MS || !bound) {
    try { store.removeItem("bridge-target-url"); store.removeItem("bridge-company-confirmation"); } catch { /* persistence is best-effort */ }
    clearReferralDraft(store);
    return null;
  }
  return { targetUrl: draft.targetUrl };
}

function clearStartHandoff(): void {
  try {
    localStorage.removeItem("bridge-target-url");
    localStorage.removeItem("bridge-company-confirmation");
  } catch { /* persistence is best-effort */ }
  clearReferralDraft();
}

/**
 * D-174: the line the composer shows after a send. With the ask clocks off there is no 7-day close
 * and no 90-day cap, so the no-expiry variants promise only what still happens: the request stays
 * open until it is answered or withdrawn, and withdrawing before pickup returns the charge.
 * `noExpiry` defaults to the switch; the test passes both values.
 */
export function sentAskDetail(input: { company: string; where: string; fastTrack: boolean; waitingForCoverage: boolean; firstLook: boolean; rulesPost?: boolean; levelCost: boolean; sandbox?: boolean }, noExpiry: boolean = ASK_NO_EXPIRY_ENABLED): string {
  const creditUsed = creditUsedPhrase(input.levelCost);
  const shortfall = input.levelCost ? "if you do not have enough then, we hold it until you add more." : "if your balance is empty then, we hold it until you add a referral.";
  // MAGIC-sent-followup (D-442, D-180): every sent state says where updates arrive, and never says "credit".
  const follow = " You'll see every update in My referrals and in your notifications.";
  // D-393: a sandbox request reaches only the demo referrer, never the company's verified employees. Saying it
  // "reached verified stripe.com employees" would be false, so the sandbox line names the one real recipient.
  if (input.sandbox) {
    return `This is a sandbox request. Only the demo referrer can see it for testing, and no real employees were notified.${follow}`;
  }
  // RULES-post-release-truth (D-517 (4)): a rules post stays with its poster alone; a pass closes it.
  if (input.rulesPost) {
    return `The employee who posted this role sees your referral request and decides it alone, because the post has rules. It stays open until they answer it or you withdraw it; withdrawing before they pick it up or pass returns it to your balance, ${CREDIT_ENDED_CAVEAT}. If they pass, the request closes with the line they give and does not open to other verified referrers at the company.${follow}`;
  }
  if (input.fastTrack) {
    return noExpiry
      ? `Only the ${input.where}employee whose link you used will see it. It stays open until they answer it or you withdraw it; withdrawing before any verified employee picks it up or passes returns it to your balance, ${CREDIT_ENDED_CAVEAT}. Once someone picks it up, it stays used, unless they step back or don’t confirm the referral in time — then it reopens to other verified employees and you can withdraw it for the refund.${follow}`
      : `Only the ${input.where}employee whose link you used will see it. If they don’t pick it up within ${ASK_TTL_DAYS} days, it closes and returns to your balance, ${CREDIT_ENDED_CAVEAT}.${follow}`;
  }
  if (input.waitingForCoverage) {
    return noExpiry
      ? `It's waiting in ${input.company}'s pool for verified employees who join, so nothing was spent. It stays open until one can see it and answers, or you withdraw it: when one can see it, ${creditUsed} and it goes live; ${shortfall} We'll notify you the moment one can see it.${follow}`
      : `It's waiting in ${input.company}'s pool for verified employees who join, so nothing was spent. It waits for free up to ${COVERAGE_WAIT_DAYS} days: when one can see it, ${creditUsed} and it goes live; ${shortfall} We'll notify you the moment one can see it.${follow}`;
  }
  if (input.firstLook) {
    return noExpiry
      ? `The employee who posted this role sees your request first. If they pass, or don’t accept within ${OPPORTUNITY_FIRST_LOOK_HOURS} hours, other verified ${input.where}employees can see it. It stays open until someone answers it or you withdraw it; withdrawing before any verified employee picks it up or passes returns it to your balance, ${CREDIT_ENDED_CAVEAT}. Once someone picks it up, it stays used, unless they step back or don’t confirm the referral in time — then it reopens to other verified employees and you can withdraw it for the refund.${follow}`
      : `The employee who posted this role sees your request first. If they pass, or don’t accept within ${OPPORTUNITY_FIRST_LOOK_HOURS} hours, other verified ${input.where}employees can see it. If nobody picks it up within ${ASK_TTL_DAYS} days, it closes and returns to your balance, ${CREDIT_ENDED_CAVEAT}; once someone picks it up, it stays used.${follow}`;
  }
  return noExpiry
    ? `It reached verified ${input.where}employees. It stays open until someone answers it or you withdraw it; withdrawing before any verified employee picks it up or passes returns it to your balance, ${CREDIT_ENDED_CAVEAT}. Once someone picks it up, it stays used, unless they step back or don’t confirm the referral in time — then it reopens to other verified employees and you can withdraw it for the refund.${follow}`
    : `It reached verified ${input.where}employees. If nobody picks it up within ${ASK_TTL_DAYS} days, it closes and returns to your balance, ${CREDIT_ENDED_CAVEAT}; once someone picks it up, it stays used.${follow}`;
}

/**
 * BUG-2030 (#2030): what the seeker can do when the price check failed. "Edit the job link" only for a link they
 * typed and only when the server refused it; a server or network failure is not fixed by editing, and a picked
 * careers-site job or posted role has no link to edit.
 */
export function askPriceFailureDetail(failure: AskQuoteFailure, typedLink: boolean): string {
  if (failure === "unavailable") return "The price check did not go through. Try again. What you wrote stays here.";
  return typedLink ? "Edit the job link, or try again." : "Try again. What you wrote stays here.";
}

export type AskComposer = {
  signedIn: boolean;
  url: string;
  /** Present only for a gated worldwide-company request on /ask; not a directory identity. */
  discoveredCompany: DiscoveredCompanyRequest | null;
  linkOptional: boolean;
  /** `pasted`: the change came from a paste, so a link missing "https://" is completed at once. */
  onUrlChange(value: string, pasted?: boolean): void;
  /** Leaving the field completes a link typed without "https://" (owner, Nov 19 2026). */
  onUrlBlur(): void;
  hint: LinkHint;
  resumeView: AskResume;
  pickResume(file: File | null): void;
  resumeError: string;
  reasons: WhyMeReasons;
  onReasonChange(index: number, value: string): void;
  reasonsError: string;
  /** FIRSTVISIT-packet-contact (§2.8): non-null only while REFERRAL_PACKET_ENABLED is on. */
  contact: AskContactState | null;
  /** AUTOFILL-ui (D-475 (6)(b)): editable reasons from the uploaded PDF resume; null unless the switch is on and suggestions are usable. */
  resumeAutofillBanner: ReactNode;
  watch: { state: "idle" | "busy" | "done" | "error"; message: string; onWatch(): void } | null;
  cost: AskCostLine;
  /** BUG-2030: set while the price check has failed, so the seeker can ask again without losing their work. */
  costRetry: AskCostRetry | null;
  /** D-132 item 3 (flag VITE_ASK_LEVEL_COST): the by-level quote for the current link. Null while the flag is off or the quote is pending or failed; the flat one-credit line holds then. */
  costQuote: AskCostQuote | null;
  /** D-132 item 3: set only when the target is a COVERED company and the wallet is short - the primary action becomes the top-up. Uncovered asks wait for free and never swap. */
  topUp: { shortfall: number; href: string } | null;
  onTopUp(event?: React.MouseEvent): void;
  /** P0 zero-balance: the server's own quote says this wallet cannot cover the price (shortfall 1). The cost block names it and offers the way to get a referral; Send is unchanged (D-176: the server decides at commit). */
  creditGap: { shortfall: number; href: string } | null;
  context: string | null;
  sendLabel: string;
  sendBusyLabel: string;
  sending: boolean;
  sendBlocked?: string;
  sendGuidance: string | null;
  /** The seeker pressed Send (even a blocked one): what still stops it reads as an error. */
  sendAttempted: boolean;
  creditRecovery: boolean;
  send(): void;
  /** A press on a blocked Send: mark the attempt so its reason shows as an error beside the button. */
  blockedSend(): void;
  /** The first field the seeker has to fix before Send can go, so a press can take them to it. */
  sendProblemField: SendProblemField | null;
  /** The job link's posting belongs to another company: the field is marked invalid. */
  linkBlocked: boolean;
  /** D-781: choose a company and role when the link's host cannot be matched; null unless the link is unreadable. */
  chooseCompany: (() => void) | null;
  onSaveDraft: (() => void) | null;
  draftState: "idle" | "saving" | "saved";
  sendError: ReactNode;
  sent: AskSentView | null;
  /** MOBILE-both-prompt (D-414; on: shared/bothRolesPrompt.ts:12, BOTH_ROLES_PROMPT = true): the "Where do you work now?" sheet, mounted only in the sent state; null
   * unless the switch is on and a request was just sent. It portals: /ask renders it on the page, the Find pages pass
   * it into AskDrawer so it sits inside the drawer's React tree. */
  bothRolesPrompt: ReactNode;
  /** Task 13: the showcase pieces this ask carries, and the picker's state. */
  work: PinnedWorkState;
  /** VOUCH-ui (D-572): ticked verified past employers (max 3) and the default-off AI summary consent. */
  evidence?: EvidenceChoicesState;
  /** D-022: the posted role this ask opened from, while it still applies. */
  postSelection: OpportunityAskSearch | null;
  /** RULES-ask (D-517): the selected post's rules, the seeker's answers and whether the step is complete. */
  postRules: OpportunityAskRules;
  postRuleAnswers: PostRuleAnswersDraft;
  onPostRuleChange(index: number, answer: PostRuleAnswerDraft): void;
  postRulesComplete: boolean;
  postRulesVersion: string | null;
  /** D-174: the careers-site catalog job this ask opened from, while it still applies. */
  /** KEYWORD-ask: the catalog job this ask names, from a search row or a posted role. */
  jobSelection: AskJobSelection | null;
  /** D-094 item 2 (on: client/src/pages/explore/jobLinkPrefill.ts:14, JOB_LINK_PREFILL_ENABLED = true): the preview for the current link, read by /ask's company rule (§4.5). */
  jobLinkPreview: JobLinkPreview | null;
  /** PINNED-fast-link: the link and the pasted job name different companies, or the link was dropped. */
  fastLinkNotice: { kind: "mismatch"; linkCompanyDomain: string; jobCompanySlug: string; drop(): void; keepLink(): void } | { kind: "dropped"; restore(): void } | null;
  /** D-174: pick a posted role in place. Replaces the whole selection - a
   * linkless pick clears any stale link and identity from an earlier pick. */
  selectPost(selection: OpportunityAskSearch | null): void;
  /** D-174: pick a careers-site job in place. Clears any post selection. */
  selectJob(job: AskJobSelection | null): void;
  /** Fresh form for a new company; the resume carries unless clearResume is set. */
  resetForm(options?: { clearResume?: boolean }): void;
  /** Clear the terminal send view and error after the drawer has closed. */
  clearAfterClose(): void;
};

export function useAskComposer(directoryCompany: PublicCompany | null, options?: { companyDoor?: boolean; companyLookupPending?: boolean }): AskComposer {
  const { isLoaded, isSignedIn, userId, getToken, user: authUser } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const signInEmail = authUser?.primaryEmailAddress?.emailAddress ?? authUser?.emailAddresses?.[0]?.emailAddress ?? "";
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const isAskPage = typeof window !== "undefined" && window.location.pathname === "/ask";
  // ASK-mount-probe (#5476): one line per mount, so an e2e failure can say whether the composer was remounted - the
  // remaining candidate for a typed job link disappearing between the fill and the tap. The count is also readable
  // from `window.__askComposerMounts`, which is what the harness reports on a send that produced no request.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const probe = window as unknown as { __askComposerMounts?: number };
    probe.__askComposerMounts = (probe.__askComposerMounts ?? 0) + 1;
    console.info(`[ask-composer] mount #${probe.__askComposerMounts}`, window.location.pathname);
  }, []);
  const [prefill] = useState(() => readAskPrefill(device()));
  const [discoveryPick, setDiscoveryPick] = useState(() => isAskPage ? readDiscoveryHandoff() : null);
  const [discoverySelection, setDiscoverySelection] = useState<DiscoveredCompanyRequest | null>(() => {
    if (!DISCOVERED_REQUEST_ENABLED || !isAskPage) return null;
    return discoveryPick ? { name: discoveryPick.name, domain: discoveryPick.domain } : prefill?.discoveredCompany ?? null;
  });
  const discoveredCompany = DISCOVERED_REQUEST_ENABLED && isAskPage ? discoverySelection : null;
  const company = discoveredCompany ? null : directoryCompany;
  const linkOptional = discoveredCompany !== null;
  const previouslySignedIn = useRef(Boolean(isSignedIn));
  const balance = useCreditBalance(Boolean(isSignedIn));
  const setup = useSeekerSetup(Boolean(isLoaded && isSignedIn), fetchToken);
  const remoteDraft = useAskDraft(Boolean(isLoaded && isSignedIn), fetchToken);

  // PINNED-fast-link (owner, 23 Dec 2026): a link is pinned to its referrer's company. Dropping it
  // keeps the fields here, so the drop is reversible and nothing is discarded silently.
  const [droppedFastLink, setDroppedFastLink] = useState<FastTrackAskFields | null>(null);
  const prefillFastTrack = (): FastTrackAskFields => {
    if (!prefill) return {};
    if (prefill.fastTrackCode) return { fastTrackCode: prefill.fastTrackCode };
    if (prefill.fastTrackCompanySlug && prefill.fastTrackAlias) return { fastTrackCompanySlug: prefill.fastTrackCompanySlug, fastTrackAlias: prefill.fastTrackAlias };
    return {};
  };
  const currentFastTrack = (): FastTrackAskFields => {
    if (droppedFastLink) return {};
    const fromUrl = fastTrackAskFields(typeof window === "undefined" ? "" : window.location.search);
    return Object.keys(fromUrl).length > 0 ? fromUrl : prefillFastTrack();
  };
  const fastTrackPrefillFields = (fields: FastTrackAskFields) => {
    if ("fastTrackCode" in fields) return { fastTrackCode: fields.fastTrackCode };
    if ("fastTrackCompanySlug" in fields) return { fastTrackCompanySlug: fields.fastTrackCompanySlug, fastTrackAlias: fields.fastTrackAlias };
    return {};
  };
  const [url, setUrl] = useState("");
  const [reasons, setReasons] = useState<WhyMeReasons>(["", "", ""]);
  // D-1162: the seeker's own edits, including a deliberately cleared field, outrank a late account draft.
  const reasonsEdited = useRef(false);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState<ResumeDoc | null>(() => prefill?.resumeId && prefill.resumeFileName ? { id: prefill.resumeId, fileName: prefill.resumeFileName } : null);
  const [autofillAttachment, setAutofillAttachment] = useState<{ id: number; fileName: string } | null>(null);
  const [autofillDismissed, setAutofillDismissed] = useState(false);
  const [autofillApplied, setAutofillApplied] = useState(false);
  const autoUploadRef = useRef<Promise<ResumeDoc> | null>(null);
  const resumeAutofill = useResumeAutofillSuggestions(autofillDismissed ? null : autofillAttachment, fetchToken);
  const [linkTouched, setLinkTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [resumeError, setResumeError] = useState("");
  const [sendStage, setSendStage] = useState<"idle" | "resume" | "ask">("idle");
  const [sendError, setSendError] = useState<ReactNode>(null);
  const [sent, setSent] = useState<AskSentView | null>(null);
  // MOBILE-both-prompt: the request the sent state is about, and whether this session already had its one answer.
  const [sentRequestId, setSentRequestId] = useState<number | null>(null);
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactLinkedin, setContactLinkedin] = useState("");
  const contactEmailEdited = useRef(false);
  const [bothRolesSettled, setBothRolesSettled] = useState(false);
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved">("idle");
  // Task 13: the seeker's own showcase, the pieces they pick, and the plan cap
  // the server quotes back if they pick more than it puts in front of a
  // referrer. The picker owns none of this; both surfaces read it here so the
  // drawer and /ask can never send different lists.
  const workPieces = useAskWorkPieces(Boolean(isLoaded && isSignedIn), fetchToken);
  const [pickedWork, setPickedWork] = useState<number[] | null>(null);
  const [pinCap, setPinCap] = useState<number | null>(null);
  const [pinNotice, setPinNotice] = useState("");
  // VOUCH-ui (D-572): the send-step evidence choices; no request is made while the switch is off.
  const [selectedPastEmployers, setSelectedPastEmployers] = useState<number[]>([]);
  const [aiBriefConsent, setAiBriefConsent] = useState(false);
  const [pastEmployerNotice, setPastEmployerNotice] = useState("");
  const verifiedEmployers = useQuery({
    queryKey: ["vouch-verified-employers", userId],
    enabled: VOUCH_EVIDENCE_ENABLED && Boolean(isLoaded && isSignedIn) && online,
    retry: false,
    queryFn: () => loadVerifiedEmployers(fetchToken),
  });
  const togglePastEmployer = (id: number) => {
    if (selectedPastEmployers.includes(id)) {
      setSelectedPastEmployers(current => current.filter(item => item !== id));
      setPastEmployerNotice("");
      return;
    }
    if (selectedPastEmployers.length >= VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST) {
      setPastEmployerNotice(`You can share at most ${VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST} verified past employers with one request.`);
      return;
    }
    setSelectedPastEmployers(current => [...current, id]);
    setPastEmployerNotice("");
  };
  const topUpRestoreAttempted = useRef(false);
  useEffect(() => {
    if (!isLoaded) return;
    const store = session();
    if (!isSignedIn || !userId) {
      clearAskTopUpSelection(store);
      setResumeFile(null);
      setUploaded(null);
      setPickedWork(null);
      setSelectedPastEmployers([]);
      setAiBriefConsent(false);
      setPastEmployerNotice("");
      setAutofillAttachment(null);
      setAutofillDismissed(false);
      setAutofillApplied(false);
      autoUploadRef.current = null;
      return;
    }
    if (topUpRestoreAttempted.current) return;
    const restored = readAskTopUpSelection(store, userId, company?.slug ?? null, typeof window === "undefined" ? "" : window.location.pathname);
    if (!restored) return;
    topUpRestoreAttempted.current = true;
    setUploaded(restored.uploaded);
    if (restored.pickedWork !== null) setPickedWork(restored.pickedWork);
    if (restored.error) {
      setResumeError(restored.error);
      setSendError(restored.error);
    }
  }, [isLoaded, isSignedIn, userId, company?.slug]);
  // Until the seeker touches the picker, the pieces they already pin ride
  // along, up to the transport ceiling. A plan downgrade can leave more pinned
  // pieces than the plan now allows; that case is not pre-empted here (the
  // composer has no plan number) — the first send is refused, and the picker
  // trims to the cap the server quotes. See `send` below.
  const selectedWork = pickedWork ?? defaultPinnedWorkIds(workPieces.pieces, MAX_ASK_WORK_ITEMS);
  const workLimit = Math.min(pinCap ?? MAX_ASK_WORK_ITEMS, MAX_ASK_WORK_ITEMS);
  const toggleWork = (id: number) => {
    const base = pickedWork ?? defaultPinnedWorkIds(workPieces.pieces, MAX_ASK_WORK_ITEMS);
    if (base.includes(id)) { setPickedWork(base.filter(value => value !== id)); setPinNotice(""); return; }
    // Refusing a pick says why: a silent no-op looks like a broken control.
    if (base.length >= workLimit) {
      setPinNotice(`This plan puts ${workLimit === 1 ? "1 piece" : `${workLimit} pieces`} of work in front of a referrer — unpin one to swap it.`);
      return;
    }
    setPickedWork([...base, id]);
    setPinNotice("");
  };
  // A handoff back from sign-in (/ask keeps the link and reasons), and an ask
  // opened from a posted role ("/ask?post=<id>&job=<link>", D-022): the post
  // id travels with the send so the poster sees it first; a fresh form drops it.
  // An unrelated directory draft never fills a newly picked worldwide company.
  const [startHandoff] = useState(() => readStartHandoff());
  const [postSelection, setPostSelection] = useState<OpportunityAskSearch | null>(() => discoveredCompany ? null : parseOpportunityAskSearch(typeof window === "undefined" ? "" : window.location.search));
  const [jobSelection, setJobSelection] = useState<AskJobSelection | null>(null);
  // RULES-ask (D-517): the selected post's rules and version come from the same
  // company-page JSON the door read, so a post picked on the door shows the step
  // at once and /ask?post= reads the same shape. Posts without rules keep today's flow.
  const postRulesQuery = useQuery({
    queryKey: companyOpportunityKeys.company(company?.slug ?? ""),
    queryFn: () => fetchCompanyOpportunities(company!.slug),
    enabled: Boolean(company?.slug && postSelection?.opportunityId),
    staleTime: 60_000,
    retry: 1,
  });
  const postRules = postSelection?.opportunityId
    ? postRulesQuery.data?.find(post => post.id === postSelection.opportunityId) ?? null
    : null;
  const postRuleList = postRules?.rules ?? [];
  const postRulesVersion = postRules?.rulesVersion ?? null;
  const [postRuleAnswers, setPostRuleAnswers] = useState<PostRuleAnswersDraft>([]);
  // A new post starts from empty answers; the version the seeker read is the one sent.
  useEffect(() => {
    setPostRuleAnswers(prev => prev.length === postRuleList.length ? prev : emptyPostRuleAnswers(postRuleList));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postSelection?.opportunityId, postRuleList.length]);
  const postRulesComplete = postRuleList.length === 0 || isPostRulesComplete(postRuleList, postRuleAnswers);
  const onPostRuleChange = (index: number, answer: PostRuleAnswerDraft) => {
    setPostRuleAnswers(current => current.map((item, i) => i === index ? answer : item));
    setDraftState("idle");
  };

  // The posted role's link fills an untouched composer, wherever the composer lives.
  useEffect(() => {
    if (postSelection?.jobUrl) setUrl(current => current || postSelection.jobUrl!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // D-174 in-place pick from a door: the selection is REPLACED, never merged -
  // a linkless post clears the previous post's link so no stale link, pass
  // check or opportunity id can leak into the next ask. Picking a post clears any job.
  const selectPost = (selection: OpportunityAskSearch | null) => {
    if (selection === null && postSelection === null) return;
    setPostSelection(selection);
    setPostRuleAnswers([]);
    if (selection) {
      setJobSelection(null);
      setUrl(selection.jobUrl ?? "");
    } else {
      setUrl(remoteDraft && company && remoteDraft.companySlug === company.slug ? remoteDraft.targetRoleUrl : "");
    }
    setDraftState("idle");
  };

  // D-174: pick a careers-site job in place. Picking a job clears any post.
  const selectJob = (job: AskJobSelection | null) => {
    if (job === null && jobSelection === null) return;
    setJobSelection(job);
    if (job) {
      setPostSelection(null);
      setUrl(job.applyUrl);
    } else {
      setUrl(remoteDraft && company && remoteDraft.companySlug === company.slug ? remoteDraft.targetRoleUrl : "");
    }
    setDraftState("idle");
  };

  // D-1162: a saved draft fills only untouched fields, and its reasons only for the same normalized role.
  // A job the seeker picked (/jobs, a company door, a pasted link) keeps its own company, link and words;
  // the account draft never lends an older role's reasons to a different posting, or refills a field the
  // seeker deliberately cleared.
  useEffect(() => {
    if (!remoteDraft || !company || remoteDraft.companySlug !== company.slug) return;
    setUrl(current => current || remoteDraft.targetRoleUrl);
    const sameRole = !url.trim() || normalizeTargetRoleUrl(url) === normalizeTargetRoleUrl(remoteDraft.targetRoleUrl);
    if (!sameRole) return;
    setReasons(current => (reasonsEdited.current || current.some(reason => reason.trim()) ? current : splitWhyMe(remoteDraft.note)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteDraft, company]);

  // /ask restores the handoff even without a directory match. Other surfaces
  // still accept only a prefill belonging to their own resolved company, plus
  // the company-less reasons hand-off from an unreadable link (D-781), which
  // restores only the reasons in the company door's drawer.
  useEffect(() => {
    const onAsk = window.location.pathname === "/ask";
    const companyPrefill = Boolean(company && prefill && prefill.companySlug === company.slug);
    const reasonsOnlyHandoff = Boolean(
      prefill
      && options?.companyDoor === true
      && company
      && prefill.companySlug === null
      && !prefill.targetRoleUrl.trim()
      && prefill.note.trim()
      && !prefill.discoveredCompany
      && prefill.opportunityId === undefined,
    );
    if (!prefill || (!onAsk && !companyPrefill && !reasonsOnlyHandoff)) return;
    if (prefill.discoveredCompany && !discoveredCompany) return;
    if (discoveredCompany && (prefill.discoveredCompany?.domain !== discoveredCompany.domain || prefill.discoveredCompany.name !== discoveredCompany.name)) return;
    setUrl(current => current || prefill.targetRoleUrl);
    setReasons(current => (current.some(reason => reason.trim()) ? current : splitWhyMe(prefill.note)));
    if (prefill.opportunityId) {
      setPostSelection(current => (current ? { ...current, opportunityId: prefill.opportunityId! } : { opportunityId: prefill.opportunityId!, jobUrl: prefill.targetRoleUrl || null }));
    }
  }, [prefill, company, discoveredCompany]);

  // D-45001: on a surface with a resolved company, a hosted /start link fills
  // the door only when a safe preview names that company. The preview is for
  // the hand-off link itself because the field is still empty while this decides.
  const handoffPreviewNeeded = Boolean(startHandoff) && Boolean(company) && !discoveredCompany && !isAskPage;
  const handoffPreviewState = useJobLinkPreview(handoffPreviewNeeded ? startHandoff?.targetUrl ?? "" : "", { enabled: handoffPreviewNeeded && jobLinkPrefillEnabled() });

  // Lowest fill precedence: the /start hand-off fills only the still-empty
  // link. On /ask (no company) it fills as before. On a surface with a resolved
  // company it fills only when the link belongs to that company by the D-094
  // item 2 rule: the link's host is the company's own domain, or a safe preview
  // names the company; a pending, unreachable or foreign preview leaves the
  // field empty rather than filling a foreign posting (D-45001). The account
  // draft, the posted role and the sign-in/session prefill all outrank it.
  useEffect(() => {
    if (!startHandoff || discoveredCompany) return;
    if (window.location.pathname === "/ask") { setUrl(current => current || startHandoff.targetUrl); return; }
    if (!company) return;
    const ownDomain = domainBelongsToCompany(linkHost(startHandoff.targetUrl), company.domains);
    const preview = handoffPreviewState.preview;
    const previewNamesCompany = preview !== null && isSafePreview(preview) && domainBelongsToCompany(preview.companyDomain, company.domains);
    if (!ownDomain && !previewNamesCompany) return;
    setUrl(current => current || startHandoff.targetUrl);
  }, [startHandoff, company, discoveredCompany, handoffPreviewState.preview]);

  const resumeView: AskResume = resumeFile ? { name: resumeFile.name } : uploaded ? { name: uploaded.fileName } : setup?.resume ? { name: setup.resume.fileName } : null;
  const resumeDoc = uploaded ?? (resumeFile ? null : setup?.resume ?? null);
  useEffect(() => { if (isAskPage && discoveryPick) clearDiscoveryHandoff(); }, [isAskPage, discoveryPick]);
  useEffect(() => {
    if (!isLoaded) return;
    if (previouslySignedIn.current && !isSignedIn && discoveredCompany) {
      setDiscoverySelection(null);
      setDiscoveryPick(null);
      setSendError(null);
      setSent(null);
      setSentRequestId(null);
      setUrl("");
      setReasons(["", "", ""]);
      clearDiscoveryHandoff();
      clearAskPrefill(device());
    }
    previouslySignedIn.current = Boolean(isSignedIn);
  }, [isLoaded, isSignedIn, discoveredCompany]);
  useEffect(() => {
    if (!REFERRAL_PACKET_ENABLED) return;
    if (!isSignedIn) {
      setContactEmail("");
      setContactPhone("");
      setContactLinkedin("");
      contactEmailEdited.current = false;
      return;
    }
    if (signInEmail && !contactEmailEdited.current) setContactEmail(current => current || signInEmail);
  }, [isLoaded, isSignedIn, signInEmail]);
  // What is sent and saved: the link with "https://" added when the seeker left it off.
  const jobUrl = completeTargetRoleUrl(url).trim();
  const linkCompany = discoveredCompany ? { name: discoveredCompany.name, domains: [discoveredCompany.domain] } : company;
  // The link's own company, from the link; the job's company, from what was pasted. Both must be
  // known before this says anything, and the comparison uses the resolver's own slug derivation.
  const fastLinkCompanyDomain = useFastLinkCompany(currentFastTrack());
  const jobCompanySlug = discoveredCompany ? companySlugFromDomain(discoveredCompany.domain) : company?.slug ?? null;
  const fastLinkMismatch = fastLinkCompanyMismatch(fastLinkCompanyDomain, jobCompanySlug);
  const dropFastLink = () => {
    const fields = currentFastTrack();
    if (Object.keys(fields).length === 0) return;
    setDroppedFastLink(fields);
    if (typeof window !== "undefined") window.history.replaceState({}, "", `${window.location.pathname}${withoutFastTrack(window.location.search)}`);
  };
  const restoreFastLink = () => {
    if (!droppedFastLink) return;
    const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
    if ("fastTrackCode" in droppedFastLink) params.set("fast", droppedFastLink.fastTrackCode);
    else if ("fastTrackCompanySlug" in droppedFastLink) { params.set("referCompany", droppedFastLink.fastTrackCompanySlug); params.set("referAlias", droppedFastLink.fastTrackAlias); }
    setDroppedFastLink(null);
    if (typeof window !== "undefined") window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
  };
  // D-781: a forbidden-host link with no resolved company can never match one,
  // so the existing link-block reason carries the honest message before sign-in.
  const unreadableLink = isUnreadableJobLink(url, linkCompany);
  // SCORECARD-ask-unlisted (owner, 21 Dec 2026): an unmatched link opens the door itself. With a valid
  // link and no company, ask the same worldwide search the Explore box asks for the name the link implies;
  // a candidate that search verified becomes this request's company, so the send goes out flagged for
  // coverage instead of stopping at a list the employer is not on. Nothing verified keeps the honest copy:
  // no domain is invented here, because the server refuses a pair it cannot verify.
  const resolvedLink = useRef<string | null>(null);
  useEffect(() => {
    if (!DISCOVERED_REQUEST_ENABLED || !isAskPage) return undefined;
    if (discoverySelection || directoryCompany) return undefined;
    // ASK-own-job-page-link: our own job page names a catalog posting, never an employer of its own,
    // so the worldwide search must not turn the site's host into this request's company.
    if (isOwnJobPageLink(url)) return undefined;
    const query = companyQueryFromLink(url);
    if (!query) return undefined;
    const key = `${query}|${url.trim()}`;
    if (resolvedLink.current === key) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      resolvedLink.current = key;
      void fetchUniversalSearch(query, "", "off", controller.signal)
        .then(response => {
          // A directory company in the answer means this is an ordinary directory request: it keeps its
          // normal shape, its normal copy and its normal send. Only a link for a company we do not hold
          // is switched into discovered mode (SCORECARD-ask-unlisted, review verdict 1).
          if (response.companies.length > 0) return;
          const candidate = pickVerifiedDiscovered(query, response.discovered, url);
          if (candidate) { setDiscoverySelection(candidate); return; }
          // A clean answer with no verified candidate is not a failure: the honest copy is the outcome, and
          // the count is what tells us whether the worldwide search is earning its keep on this path.
          trackClarityEvent("ask_link_resolve_unresolved");
        })
        .catch(error => {
          // HARDEN-ask-link-resolve (owner, 21 Dec 2026): an answer that is refused or fails the route's
          // strict schema used to vanish in a bare catch, so schema drift looked like a field that did
          // nothing. It is a failure we own, so it is reported as one. The person still sees the honest
          // copy and nothing is guessed: no company is set on this path.
          if (controller.signal.aborted) return;
          captureClientError(error, { area: "ask_link_resolve", stage: "search" });
          trackClarityEvent("ask_link_resolve_failed");
        });
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [url, discoverySelection, directoryCompany, isAskPage]);

  // D-094 item 2 (D-264 (2), packet §4.2–4.4): JOB_LINK_PREFILL_ENABLED is on
  // (jobLinkPrefill.ts), so this asks the preview route; false is the one-line rollback. On a
  // company door a safe preview naming another company blocks Send before the
  // press; no preview, or one that is not safe, keeps today's server decision.
  const previewState = useJobLinkPreview(url, { enabled: jobLinkPrefillEnabled() });
  const jobLinkPreview = previewState.preview;
  const hint = !discoveredCompany && !company && discoveryPick && !url.trim() ? { tone: "muted" as const, text: `You picked ${discoveryPick.name} (${discoveryPick.domain}) - paste its job link below` } : linkHint(url, linkCompany, linkTouched || attempted, jobLinkPreview, previewState.pending || options?.companyLookupPending === true);
  const previewMismatch = jobLinkPrefillEnabled() && (options?.companyDoor === true || discoveredCompany !== null) && linkCompany !== null && jobLinkPreview !== null
    ? jobLinkMismatch(jobLinkPreview, linkCompany)
    : null;
  const jobLinkBlocked = previewMismatch ?? (unreadableLink ? UNREADABLE_JOB_LINK_HINT : null);
  const linkOk = (linkOptional && !url.trim()) || (isValidTargetRoleUrl(url.trim()) && (!linkCompany || jobLinkFitsCompany(url, linkCompany.domains) || ownJobPageNamesCompany(url, linkCompany, jobLinkPreview)) && !jobLinkBlocked);
  const words = countWords(composeWhyMe(reasons));
  const tooLong = overLimitReasons(reasons).length > 0;
  // The retired level-price flag stays off. Every signed-in ask with a valid link reads the server's
  // current quote (banded pricing is live), so neither the visible price nor expectedCost bypasses it.
  const askLevelCostOn = ASK_LEVEL_COST_CLIENT;
  // D-174 §6.6: a picked catalog job is always quoted, so the banded quote and the send price the
  // same job row. BUG-3729: the link-only path is quoted too, never gated on the retired level-price flag.
  // An employee post keeps its old rule (quoted only when the legacy level-price flag is on).
  const quoteState = useAskQuote(url, !discoveredCompany && (Boolean(jobSelection) || (linkOk && (askLevelCostOn || !postSelection))), {
    catalogJobId: jobSelection?.id,
    opportunityId: postSelection?.opportunityId,
  });
  const quote = !discoveredCompany && quoteState.status === "ready" ? quoteState.quote : null;
  const quoteFailed = !discoveredCompany && quoteState.status === "error" ? quoteState : null;
  // A required price check (a picked job, or the legacy level-price flag on), not the balance, holds Send
  // while it is pending or failed (BUG-2030). BUG-3729: a link ask under the flag-off live banded pricing
  // still loads the quote, but a pending or failed read keeps the flat line and never blocks Send.
  const quoteRequired = Boolean(jobSelection) || askLevelCostOn;
  const priceBlocked = quoteRequired && !discoveredCompany && (quoteState.status === "pending" || quoteState.status === "error");
  // D-176: the same charge condition applies before every send. The server
  // decides delivery and any shortfall at commit, preserving the draft on refusal.
  const pricedLine = askCostLine({ open: null, balance: quote ? quote.totalAvailable : isSignedIn && balance?.state === "ready" ? balance.count : null, cost: quote?.cost ?? (askLevelCostOn ? undefined : 1), balanceUnavailable: quote ? quote.totalAvailable === null : false });
  // P0 zero-balance: when the quote is above an empty wallet, the sheet shows "You have no referral
  // to use for this request yet" right below this line, so the line cannot say a balance is being
  // used. It says what happens once one is added; the refund clause after it still applies.
  const quoteLine: AskCostLine = quote && quote.shortfall > 0
    ? { ...pricedLine, line: askCostLineWhenShort(quote.cost ?? 1) }
    : pricedLine;
  const cost: AskCostLine = discoveredCompany
    ? askCostLine({ open: false, balance: null })
    : quoteState.status === "pending" || quoteFailed?.retrying
    ? quoteRequired
      ? { line: "Pricing this referral request…", detail: "Send unlocks when the price is in.", blockedReason: "Pricing this referral request…" }
      : quoteLine
    : quoteFailed
      ? quoteRequired
        ? { line: "We could not price this referral request", detail: askPriceFailureDetail(quoteFailed.failure, !jobSelection && !postSelection), blockedReason: "We could not price this referral request" }
        : quoteLine
      : quoteLine;
  // Retain the dormant recovery callback and its destination for saved returns.
  // With the flag off the composer still makes no billing-catalog request.
  const catalogQuery = usePlansCatalog(Boolean(isSignedIn) && askLevelCostOn && !discoveredCompany);
  const catalog = catalogQuery.data ?? null;
  const packsOnSale = catalog !== null ? catalog.packs.some(pack => pack.available) : true;
  const resolvedTopUpHref = topUpHref(packsOnSale);
  const topUp = null;
  const roleTitle = jobSelection?.title.trim() || roleTitleFromUrl(url);
  const context = discoveredCompany ? discoveredCompany.domain : company ? [company.name, roleTitle].filter(Boolean).join(" · ") : roleTitle;

  const contactErrors = REFERRAL_PACKET_ENABLED
    ? referralContactErrors({ contactEmail, contactPhone, contactLinkedIn: contactLinkedin })
    : { email: null, phone: null, linkedin: null };
  const contactError = contactErrors.email ?? contactErrors.phone ?? contactErrors.linkedin;
  const missing = !linkOk
    ? (jobLinkBlocked ?? (hint?.tone === "error" ? hint.text : "Add the official job link first."))
    : isSignedIn && !resumeView ? "Add your resume first."
      : !postRulesComplete ? "Answer every rule before sending your request."
        : tooLong ? `Keep each reason to ${WHY_ME_MAX} characters.`
          : words < MIN_WORDS ? "Write your reasons first (at least a sentence or two)."
            : contactError ?? null;
  const blocked = !online ? "You’re offline. Sending needs a connection." : isSignedIn ? cost.blockedReason ?? jobLinkBlocked ?? (!postRulesComplete ? "Answer every rule before sending your request." : contactError ?? undefined) : jobLinkBlocked ?? undefined;
  const balanceBlocked = Boolean(isSignedIn && cost.blockedReason) && !priceBlocked;
  // ASK-send-tap-goes-somewhere (#5415): the same order the form is read, so the tap moves to the first thing
  // that is actually missing - including the contact details, which the old three-value version left out.
  const sendProblemField = sendProblemFieldFor({
    linkOk,
    resumeMissing: Boolean(isSignedIn && !resumeView),
    rulesIncomplete: !postRulesComplete,
    reasonsTooLong: tooLong,
    reasonsTooShort: words < MIN_WORDS,
    contactError,
  });
  // Every send problem is also a toast (owner, Nov 24): what is wrong, then how to fix it. One id, so a second
  // press replaces the toast instead of stacking it; the same words stay inline in crimson beside Send.
  const announceSendProblem = (message: string) => {
    const fix = jobLinkBlocked && message === jobLinkBlocked
      ? unreadableLink ? UNREADABLE_JOB_LINK_FIX : company ? `Paste a job link from ${possessive(company.name)} careers site, then send.` : undefined
      : sendProblemField === "resume" && message === missing ? "It’s shared only after a referrer accepts."
        : quoteFailed && message === cost.blockedReason ? cost.detail : undefined;
    goalErrorToast(message, { id: "ask-send-problem", ...(fix ? { description: fix } : {}) });
  };

  const resetForm = (options?: { clearResume?: boolean }) => {
    setUrl("");
    setReasons(["", "", ""]);
    setLinkTouched(false);
    setAttempted(false);
    setResumeError("");
    setSendError(null);
    setSent(null);
    setSentRequestId(null);
    setDraftState("idle");
    setPostSelection(null);
    setPostRuleAnswers([]);
    setJobSelection(null);
    setPickedWork(null);
    setPinCap(null);
    setPinNotice("");
    setSelectedPastEmployers([]);
    setAiBriefConsent(false);
    setPastEmployerNotice("");
    setContactEmail(REFERRAL_PACKET_ENABLED ? signInEmail : "");
    setContactPhone("");
    setContactLinkedin("");
    contactEmailEdited.current = false;
    if (options?.clearResume) {
      setResumeFile(null);
      setUploaded(null);
      setAutofillAttachment(null);
      setAutofillDismissed(false);
      setAutofillApplied(false);
      autoUploadRef.current = null;
    }
  };

  const clearAfterClose = () => {
    setSent(null);
    setSentRequestId(null);
    setSendError(null);
    setPostSelection(null);
    setJobSelection(null);
  };

  const pickResume = (file: File | null) => {
    if (!file) return;
    const invalid = validateResumeFile(file);
    setResumeError(invalid ?? "");
    setAutofillAttachment(null);
    setAutofillDismissed(false);
    setAutofillApplied(false);
    autoUploadRef.current = null;
    if (!invalid) {
      setResumeFile(file);
      setUploaded(null);
      if (RESUME_AUTOFILL_ENABLED && /\.pdf$/i.test(file.name)) {
        const pending = uploadResume(file, fetchToken);
        autoUploadRef.current = pending;
        void pending.then(doc => {
          if (autoUploadRef.current !== pending) return;
          autoUploadRef.current = null;
          setUploaded(doc);
          setResumeFile(null);
          setAutofillAttachment({ id: doc.id, fileName: doc.fileName });
        }).catch(() => { if (autoUploadRef.current === pending) autoUploadRef.current = null; });
      }
    }
  };

  const ensureResume = async (): Promise<ResumeDoc> => {
    if (resumeFile) {
      const pending = autoUploadRef.current;
      if (pending) {
        try { const doc = await pending; setUploaded(doc); setResumeFile(null); return doc; }
        catch { autoUploadRef.current = null; }
      }
      setSendStage("resume");
      const doc = await uploadResume(resumeFile, fetchToken);
      setUploaded(doc);
      setResumeFile(null);
      return doc;
    }
    if (resumeDoc) return resumeDoc;
    throw new Error("Add your resume before sending this referral request.");
  };

  // Saving a draft or leaving for credits keeps only the uploaded resume reference; a selected file is
  // uploaded once first so no file bytes ever enter browser storage.
  const persistResumeReference = async (): Promise<{ ok: boolean; doc: ResumeDoc | null }> => {
    if (!resumeFile) return { ok: true, doc: resumeDoc };
    const pending = autoUploadRef.current;
    try {
      const doc = pending ? await pending : await uploadResume(resumeFile, fetchToken);
      autoUploadRef.current = null;
      setUploaded(doc);
      setResumeFile(null);
      return { ok: true, doc };
    } catch (reason) {
      autoUploadRef.current = null;
      setSendError(askErrorMessage(reason, "We could not save your selected resume. Try again."));
      return { ok: false, doc: null };
    }
  };

  const draftPrefillFields = (resumeDoc: ResumeDoc | null) => ({
    ...(resumeDoc ? { resumeId: resumeDoc.id, resumeFileName: resumeDoc.fileName } : {}),
    ...(discoveredCompany ? {} : fastTrackPrefillFields(currentFastTrack())),
  });

  const send = async () => {
    setAttempted(true);
    setSendError(null);
    if (sent) return;
    if (sendStage !== "idle") return;
    if (!isSignedIn) {
      // ASK-signin-label (30 Dec 2026): the primary says "Sign in and send", so a signed-out press signs
      // in. It used to fall into the validation branch below whenever anything was still missing, so a
      // deep-linked sheet - which carries a company and not a job - answered a promise of sign-in with two
      // validation alerts, no network request and no navigation. Signing in is a legitimate step on an
      // incomplete ask; what is still missing is said at the field, by the same branch, once the person is
      // back. Offline still stops here: a sign-in round trip that cannot complete is not a next step.
      if (!online) { announceSendProblem(blocked ?? "You’re offline. Sending needs a connection."); return; }
      // Save the seeker's work even when the directory cannot resolve the company.
      const savedBeforeSignIn = saveAskPrefill({
        companySlug: company?.slug ?? null,
        discoveredCompany: discoveredCompany ?? undefined,
        targetRoleUrl: jobUrl,
        note: composeWhyMe(reasons),
        opportunityId: postSelection?.opportunityId,
        ...draftPrefillFields(resumeDoc),
      }, device());
      if (discoveredCompany && !savedBeforeSignIn) {
        const message = "We could not save your referral request before sign-in. Your company, link and reasons are still here. Allow tab storage and try again.";
        setSendError(message);
        announceSendProblem(message);
        return;
      }
      goToSeekerSignIn(discoveredCompany ? "/ask" : askSignInReturnTo(window.location.pathname, window.location.search, postSelection, { companyDoor: options?.companyDoor === true }));
      return;
    }
    if (missing || blocked) {
      if (missing) {
        setSendError(missing);
        announceSendProblem(missing);
        // ASK-send-tap-goes-somewhere (#5415): the person lands on the field, so the field has to say what is wrong
        // there too - guidance only beside Send leaves them looking at an empty box with no words. The reasons field
        // and the contact fields already carry their own line once the send is attempted; these two do not.
        if (sendProblemField === "link") setLinkTouched(true);
        if (sendProblemField === "resume") setResumeError(missing);
        // After the render, not during it: the state updates above replace the field's subtree, and a focus taken
        // before that commit is thrown away with the node.
        const reveal = () => revealSendProblemField(sendProblemField);
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(reveal); else setTimeout(reveal, 0);
      }
      else if (blocked) announceSendProblem(blocked);
      return;
    }
    try {
      const doc = await ensureResume();
      setSendStage("ask");
      const body = buildAskBody({
        targetRoleUrl: jobUrl,
        reasons,
        resumeId: doc.id,
        companySlug: company?.slug ?? null,
        discoveredCompany,
        fastTrack: currentFastTrack(),
        confirmedCompanyDomain: confirmedDomain(jobUrl),
        opportunityId: postSelection?.opportunityId,
        catalogJobId: jobSelection?.id,
        expectedCost: quote?.acceptedCost,
        workItemIds: selectedWork,
        // VOUCH-ui (D-572 §3.7): only ticked verified past employers and the explicit consent boolean travel; nothing while off.
        evidence: VOUCH_EVIDENCE_ENABLED && (selectedPastEmployers.length > 0 || aiBriefConsent)
          ? { pastEmployerIds: selectedPastEmployers, aiBriefConsent }
          : undefined,
        // RULES-ask (D-517): the rules step sends what the seeker answered and the exact version they read.
        askRulesVersion: postRulesVersion,
        askRuleAnswers: postRuleList.length ? serializePostRuleAnswers(postRuleList, postRuleAnswers) : null,
      });
      const contact = REFERRAL_PACKET_ENABLED
        ? referralContactFromInput({ contactEmail, contactPhone, contactLinkedIn: contactLinkedin })
        : null;
      if (contact?.email) body.contactEmail = contact.email;
      if (contact?.phone) body.contactPhone = contact.phone;
      if (contact?.linkedin) body.contactLinkedIn = contact.linkedin;
      const token = await fetchToken();
      const response = await fetch("/api/company-referrals", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Idempotency-Key": askIdempotencyKey(session()), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
        signal: timeoutSignal(30_000),
      });
      const payload = await readApiJson<Record<string, unknown>>(response, "We could not send this referral request");
      const capped = parseSlotCapReached(response.status, payload);
      if (capped) {
        const copy = slotCapNudgeCopy(capped.slots);
        // Packet item 5: the upgrade nudge shows once per session (per
        // account, UPGRADE_NUDGES.md); the send's failure reason is always
        // shown, so later sends state the cap plainly without the CTA.
        const account = userId ?? "signed-out";
        const nudge = canShowNudge("slot_cap", account);
        if (nudge) markNudgeShown("slot_cap", account);
        setSendError(nudge
          ? <><strong className="font-semibold">{copy.title}.</strong> {copy.body}{copy.cta ? <> <Link href="/plans" className="underline decoration-g-control-edge underline-offset-[3px]">{copy.cta}</Link></> : null}</>
          : <>{copy.title}. {copy.body}</>);
        announceSendProblem(`${copy.title}. ${copy.body}`);
        return;
      }
      // PRIVACY-own-employer-guard (D-414 (3)): the server refused before any spend. Say so plainly, offer another
      // company, and retire the submission key: nothing was created, so a new request must not replay this one.
      const ownEmployer = parseOwnEmployerRefusal(response.status, payload);
      if (ownEmployer) {
        const words = ownEmployerMessage(company?.name ?? ownEmployer.companyName);
        session()?.removeItem(ASK_IDEMPOTENCY_KEY);
        setSendError(<>{words} <Link href="/explore" className="underline decoration-g-control-edge underline-offset-[3px]">{OWN_EMPLOYER_ACTION}</Link></>);
        announceSendProblem(words);
        return;
      }
      if (response.status === 409 && payload.code === COMPANY_CAP_REACHED && typeof payload.companyDomain === "string") {
        setSendError(companyCapCopy(payload.companyDomain));
        announceSendProblem(companyCapCopy(payload.companyDomain));
        return;
      }
      // D-132 item 3: we showed "no credit used until a verified employee can
      // see it", but the company opened up before the commit. The server
      // created nothing and charged nothing; re-read the directory and the
      // quote so the covered cost line (and any top-up) is live, and the
      // seeker sends again only after seeing the real price.
      if (response.status === 409 && payload.code === COMPANY_COVERAGE_CHANGED) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: companyDirectoryKeys.all }),
          queryClient.invalidateQueries({ queryKey: ["ask-quote"] }),
        ]);
        const changed = typeof payload.error === "string" ? payload.error : "The cost changed before sending. Nothing was sent and nothing was charged - check the live price and send again if it works for you.";
        const directorySlug = discoveredCompany ? companySlugSchema.safeParse(payload.companySlug) : null;
        setSendError(directorySlug?.success
          ? <>{changed} <Link href={`/explore/${directorySlug.data}`} className="inline-flex min-h-11 items-center underline decoration-g-control-edge underline-offset-[3px]">Review company and cost</Link></>
          : changed);
        announceSendProblem(changed);
        return;
      }
      // Task 13: more pinned work than the plan puts in front of a referrer. The
      // server quoted the cap; trim the picker to it and retire the submission
      // key, because the corrected ask is a different body and must not replay
      // against one that was never created. Nothing was charged, no ask exists.
      const pinLimit = parsePlanLimit(response.status, payload);
      // RULES-ask (D-517): the poster edited the rules while the seeker was writing.
      // Nothing was sent or charged; reload the rules and answers so they read the new ones.
      if (response.status === 409 && payload.code === "rules_changed") {
        await queryClient.invalidateQueries({ queryKey: companyOpportunityKeys.company(company?.slug ?? "") });
        setPostRuleAnswers([]);
        session()?.removeItem(ASK_IDEMPOTENCY_KEY);
        const changed = typeof payload.error === "string" ? payload.error : "The referrer changed their rules. Read them again.";
        setSendError(changed);
        announceSendProblem(changed);
        return;
      }
      if (pinLimit?.limit === "showcase_pins") {
        setPinCap(pinLimit.cap);
        setPickedWork(selectedWork.slice(0, pinLimit.cap));
        setPinNotice(`Kept the first ${pinLimit.cap === 1 ? "piece" : `${pinLimit.cap} pieces`}. Tap another to swap it in.`);
        session()?.removeItem(ASK_IDEMPOTENCY_KEY);
        const pins = typeof payload.error === "string" ? payload.error : "Your plan puts fewer pieces of work in front of a referrer. Unpin one and send again.";
        setSendError(pins);
        announceSendProblem(pins);
        return;
      }
      // ASK-insufficient-credits-link (D-1408): no referral requests available at the seeker's level. The
      // server's sentence stays verbatim, and since it names Plans, link the page it names.
      const insufficientCredits = parseInsufficientCredits(response.status, payload);
      if (insufficientCredits) {
        const words = insufficientCredits.error;
        setSendError(<>{words} <Link href="/plans" className="underline decoration-g-control-edge underline-offset-[3px]">See Plans</Link></>);
        announceSendProblem(words);
        return;
      }
      const created = response.ok ? parseSentAsk(payload) : null;
      if (!created) throw new Error(typeof payload.error === "string" ? payload.error : "We could not send this referral request");
      session()?.removeItem(ASK_IDEMPOTENCY_KEY);
      clearAskPrefill(device());
      clearAskTopUpSelection(session());
      clearStartHandoff();
      clearDiscoveryHandoff();
      // The invite offer names the role the seeker picked; a posted-role ask has no title here, and the
      // sheet then says "referral request" rather than inventing one.
      const sentRoleTitle = jobSelection?.title ?? "";
      const sentRulesPost = Boolean(postRulesVersion);
      setDiscoveryPick(null);
      setPostSelection(null);
      setPostRuleAnswers([]);
      setJobSelection(null);
      if (!discoveredCompany) void discardAskDraftRemote(fetchToken);
      const name = discoveredCompany?.name ?? company?.name ?? created.companyDomain ?? "the company";
      const where = created.companyDomain ? `${created.companyDomain} ` : "";
      setSent({
        company: name,
        detail: sentAskDetail({ company: name, where, fastTrack: created.fastTrack, waitingForCoverage: created.waitingForCoverage, firstLook: created.firstLook, rulesPost: sentRulesPost, levelCost: ASK_LEVEL_COST_CLIENT, sandbox: created.sandbox }),
        slots: created.slots ? (created.slots.cap === null ? `Open referral requests ${created.slots.open}` : `Open referral requests ${created.slots.open} of ${created.slots.cap}`) : null,
        trackHref: `/conversation/${created.requestId}`,
        requestId: created.requestId,
        roleTitle: sentRoleTitle,
        // D-429 (3): a request that reached employees gets no invite offer; one waiting for coverage does.
        waitingForCoverage: created.waitingForCoverage,
        // D-1450: the server's own waiting-request company invitation, shown beside the personal link.
        companyDomain: created.companyDomain,
        coverageInviteCode: created.coverageInviteCode,
      });
      setSentRequestId(created.requestId);
      notifyInstallSuccess();
      trackClarityEvent(created.waitingForCoverage ? "journey_request_sent_pool" : "journey_request_sent_delivered");
      // D-715: qualified means the request reached a verified employee, which is exactly what the
      // delivered branch says; a request waiting for coverage is not a qualified action.
      if (!created.waitingForCoverage) trackFirstQualifiedAction("visible");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["credit-balance"] }),
        queryClient.invalidateQueries({ queryKey: ["requests", "mine"] }),
      ]);
    } catch (reason) {
      const failed = askErrorMessage(reason, "We could not send this referral request");
      setSendError(failed);
      announceSendProblem(failed);
      // The server is the balance authority at commit; after a refusal the
      // snapshot the composer priced against may be stale, so re-price.
      void queryClient.invalidateQueries({ queryKey: ["ask-quote"] });
    } finally {
      setSendStage("idle");
    }
  };

  const saveDraft = async () => {
    if (!company) return;
    if (!isValidTargetRoleUrl(url.trim())) { setLinkTouched(true); setSendError(TARGET_ROLE_URL_ERROR); return; }
    setDraftState("saving");
    const savedResume = await persistResumeReference();
    if (!savedResume.ok) { setDraftState("idle"); return; }
    if (!saveAskPrefill({
      companySlug: company.slug,
      targetRoleUrl: jobUrl,
      note: composeWhyMe(reasons),
      opportunityId: postSelection?.opportunityId,
      ...draftPrefillFields(savedResume.doc),
    }, device())) {
      setDraftState("idle");
      setSendError("We could not keep your draft on this device. Allow tab storage and try again.");
      return;
    }
    try {
      await saveAskDraftRemote({ companySlug: company.slug, targetRoleUrl: jobUrl, note: composeWhyMe(reasons) }, fetchToken);
      // FUNNEL-drawer-open: a saved draft is the strongest abandonment signal we have - they asked us to keep it and
      // did not send - so it is counted here, after the row is written, never on a failed save.
      reportFunnelStep("ask_drafted_from_search");
      setDraftState("saved");
    } catch (reason) {
      setDraftState("idle");
      setSendError(askErrorMessage(reason, "We could not save your draft. Try again."));
    }
  };

  const onTopUp = async (event?: React.MouseEvent) => {
    event?.preventDefault();
    setSendError(null);
    const store = session();
    const savedResume = await persistResumeReference();
    if (!savedResume.ok) return;
    const selectionsSaved = saveAskTopUpSelection(store, userId ?? null, company?.slug ?? null, savedResume.doc, pickedWork);
    if (!selectionsSaved) {
      setSendError("We could not save your selected resume or work. Your referral request is still here. Try again.");
      return;
    }
    if (!saveAskPrefill({
      companySlug: company?.slug ?? null,
      targetRoleUrl: jobUrl,
      note: composeWhyMe(reasons),
      opportunityId: postSelection?.opportunityId,
      ...draftPrefillFields(savedResume.doc),
    }, device())) {
      clearAskTopUpSelection(store);
      setSendError("We could not save your referral request before opening plans. Your referral request is still here. Try again.");
      return;
    }
    if (isSignedIn && company && isValidTargetRoleUrl(url.trim())) {
      try {
        await saveAskDraftRemote({ companySlug: company.slug, targetRoleUrl: jobUrl, note: composeWhyMe(reasons) }, fetchToken);
      } catch (reason) {
        setSendError(askErrorMessage(reason, "We could not save your draft. Try again."));
        return;
      }
    }
    navigate(resolvedTopUpHref);
  };

  // D-781: an unreadable link cannot be matched by picking a company, so the
  // explicit company route keeps the typed reasons in the existing ask prefill
  // (company-less, and the unreadable link does not travel as a target link)
  // before moving to the directory to choose a company and role.
  const chooseCompany = () => {
    if (!unreadableLink) return;
    const note = composeWhyMe(reasons);
    if (note.trim()) {
      const saved = saveAskPrefill({ companySlug: null, targetRoleUrl: "", note }, device());
      if (!saved) {
        const message = "We could not keep your reasons on this device. Allow tab storage and try again.";
        setSendError(message);
        announceSendProblem(message);
        return;
      }
    }
    setDraftState("idle");
    navigate("/explore");
  };

  const applyResumeAutofill = (): boolean => {
    if (resumeAutofill.state !== "ready") return false;
    const next = applyResumeHighlightsToReasons(reasons, resumeAutofill.suggestions);
    if (!next) return false;
    setReasons(next);
    setDraftState("idle");
    return true;
  };
  const showResumeAutofill = RESUME_AUTOFILL_ENABLED && resumeAutofill.state === "ready" && !autofillDismissed
    && (autofillApplied || applyResumeHighlightsToReasons(reasons, resumeAutofill.suggestions) !== null);
  const resumeAutofillBanner = showResumeAutofill && resumeAutofill.state === "ready"
    ? <ResumeAutofillBanner
        fileName={autofillAttachment?.fileName}
        suggestions={resumeAutofill.suggestions}
        applied={autofillApplied}
        appliedMessage="Added to your Why me reasons. Edit them any time."
        onApply={() => { if (applyResumeAutofill()) setAutofillApplied(true); }}
        onDismiss={() => setAutofillDismissed(true)}
      />
    : RESUME_AUTOFILL_ENABLED && resumeAutofill.state === "failed" && !autofillDismissed
      ? <ResumeAutofillFailure fileName={autofillAttachment?.fileName} onRetry={resumeAutofill.retry} />
      : null;

  // D-626: the evidence block's sign-in button keeps the seeker's draft before sending them to seeker sign-in,
  // exactly like the signed-out Send button does; nothing is fetched for past employers while signed out.
  const signInToAddEvidence = () => {
    const saved = saveAskPrefill({
      companySlug: company?.slug ?? null,
      discoveredCompany: discoveredCompany ?? undefined,
      targetRoleUrl: jobUrl,
      note: composeWhyMe(reasons),
      opportunityId: postSelection?.opportunityId,
      ...draftPrefillFields(resumeDoc),
    }, device());
    if (discoveredCompany && !saved) {
      const message = "We could not save your referral request before sign-in. Your company, link and reasons are still here. Allow tab storage and try again.";
      setSendError(message);
      announceSendProblem(message);
      return;
    }
    goToSeekerSignIn(discoveredCompany ? "/ask" : askSignInReturnTo(window.location.pathname, window.location.search, postSelection, { companyDoor: options?.companyDoor === true }));
  };

  return {
    signedIn: Boolean(isSignedIn),
    url,
    discoveredCompany,
    linkOptional,
    onUrlChange: (value, pasted) => { setUrl(pasted ? completeTargetRoleUrl(value) : value); setDraftState("idle"); },
    onUrlBlur: () => { setUrl(current => completeTargetRoleUrl(current)); setLinkTouched(true); },
    hint,
    resumeView,
    pickResume,
    resumeError: resumeError || (attempted && isSignedIn && !resumeView ? "Add your resume. It’s shared only after a referrer accepts." : ""),
    reasons,
    onReasonChange: (index, value) => {
      reasonsEdited.current = true;
      setReasons(current => [index === 0 ? value : current[0], index === 1 ? value : current[1], index === 2 ? value : current[2]]);
      setDraftState("idle");
    },
    reasonsError: attempted && words < MIN_WORDS ? "Write your reasons first: one specific result beats a list of skills." : "",
    contact: REFERRAL_PACKET_ENABLED && isSignedIn ? {
      email: contactEmail,
      phone: contactPhone,
      linkedin: contactLinkedin,
      onEmailChange: value => { contactEmailEdited.current = true; setContactEmail(value); setDraftState("idle"); },
      onPhoneChange: value => { setContactPhone(value); setDraftState("idle"); },
      onLinkedinChange: value => { setContactLinkedin(value); setDraftState("idle"); },
      emailError: contactErrors.email ?? "",
      phoneError: contactErrors.phone ?? "",
      linkedinError: contactErrors.linkedin ?? "",
    } : null,
    resumeAutofillBanner,
    watch: null,
    cost,
    costRetry: quoteFailed ? { retrying: quoteFailed.retrying, offline: !online, onRetry: quoteFailed.retry } : null,
    costQuote: quote,
    topUp,
    // P0 zero-balance: the quote answered, and its own shortfall says this wallet has nothing to spend. A
    // price with no way to get the referral is a dead end, so the cost block offers the same destination the
    // retired top-up used. Send stays (D-176): the server still decides the charge at commit.
    creditGap: quote && quote.shortfall > 0 ? { shortfall: quote.shortfall, href: resolvedTopUpHref } : null,
    onTopUp: (event?: React.MouseEvent) => { void onTopUp(event); },
    context,
    sendLabel: isSignedIn ? "Send referral request" : "Sign in and send",
    sendBusyLabel: sendStage === "resume" ? "Uploading your resume…" : "Sending your referral request…",
    sending: sendStage !== "idle",
    sendBlocked: blocked,
    // Every reason Send is blocked is said beside it: the button swallows a blocked click and keeps its reason
    // for screen readers only, so a job-link mismatch shown only at the field read as "Send did nothing" (P0, Nov 24).
    sendAttempted: attempted,
    blockedSend: () => { setAttempted(true); if (blocked) announceSendProblem(blocked); },
    sendProblemField,
    linkBlocked: Boolean(jobLinkBlocked),
    chooseCompany: unreadableLink ? chooseCompany : null,
    sendGuidance: !online ? blocked ?? null : balanceBlocked ? "Your balance is too low to send this referral request." : jobLinkBlocked ?? ((linkOptional || url.trim()) && linkOk ? missing : isSignedIn ? null : missing),
    creditRecovery: online && balanceBlocked,
    send: () => { void send(); },
    onSaveDraft: isSignedIn && !discoveredCompany ? () => { void saveDraft(); } : null,
    draftState,
    sendError,
    sent,
    // Shared sent-state slot: BothRolesPrompt and OpenToReferralsPrompt stay both mounted.
    bothRolesPrompt: isSignedIn && sent && sentRequestId !== null
      ? <>
          {BOTH_ROLES_PROMPT && !bothRolesSettled
            ? <BothRolesPrompt key={sentRequestId} requestId={sentRequestId} fetchToken={fetchToken} onSettled={() => setBothRolesSettled(true)} />
            : null}
          <OpenToReferralsPrompt companySlug={company?.slug ?? null} companyName={company?.name ?? null} source="after_request" fetchToken={fetchToken} />
        </>
      : null,
    work: {
      pieces: workPieces.pieces,
      state: workPieces.state,
      selected: selectedWork,
      limit: workLimit,
      notice: pinNotice,
      reload: workPieces.reload,
      toggle: toggleWork,
    },
    evidence: {
      state: !online ? "offline" : isLoaded && !isSignedIn ? "signed-out" : verifiedEmployers.isPending ? "loading" : verifiedEmployers.isError ? "failed" : "ready",
      employers: verifiedEmployers.data ?? [],
      selected: selectedPastEmployers,
      aiConsent: aiBriefConsent,
      notice: pastEmployerNotice,
      toggleEmployer: togglePastEmployer,
      setAiConsent: setAiBriefConsent,
      reload: () => { void verifiedEmployers.refetch(); },
      signIn: signInToAddEvidence,
    },
    postSelection,
    postRules: postRuleList,
    postRuleAnswers,
    onPostRuleChange,
    postRulesComplete,
    postRulesVersion,
    selectPost,
    jobSelection,
    selectJob,
    jobLinkPreview,
    // PINNED-fast-link: said plainly, and the person chooses; the ask is never silently re-routed.
    fastLinkNotice: droppedFastLink
      ? { kind: "dropped" as const, restore: restoreFastLink }
      : fastLinkMismatch && fastLinkCompanyDomain && jobCompanySlug
        ? { kind: "mismatch" as const, linkCompanyDomain: fastLinkCompanyDomain, jobCompanySlug, drop: dropFastLink, keepLink: () => setUrl("") }
        : null,
    resetForm,
    clearAfterClose,
  };
}
