// D-057-referrer-continuity.find: the Find/discovery entry nudge. Behind REFERRER_CONTINUITY_ENABLED
// (on: "true" in wrangler.jsonc:131 and VITE_REFERRER_CONTINUITY_ENABLED "true" in deploy-pages.yml:192;
// the runtimeFlag default stays false); it reads the server continuity state through the UI row's hook, reuses the real
// PersonalLoginSheet, and never blocks search or changes identity. Dismissal is session-local,
// scoped to the signed-in person and cleared on sign-out or account switch.
import { useEffect, useRef, useState, type RefObject } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { PersonalLoginSheet } from "@/components/continuity/PersonalLoginSheet";
import { useAuth } from "@/_core/auth";
import { useInvalidateReferrerContinuity, useReferrerContinuityState, type ReferrerContinuityStatus } from "@/hooks/useReferrerContinuity";
import type { ContinuityState } from "@shared/referrerContinuity";
import { REFERRER_CONTINUITY_ENABLED } from "@shared/referrerContinuity";
import { captureClientError } from "@/lib/sentry";

const DISMISS_PREFIX = "skipwait:find-nudge-dismissed:";

/**
 * The codes that mean "the offer could not be reached just now", as opposed to "this account is not offered it".
 * provider_unavailable and rate_limited are in the server's refusal union but neither says anything about the account -
 * they are transient, so counting them as refusals would report an outage as the offer working. The rest of the union
 * (reauth_required, session_mismatch, proof_invalid/expired, alias_conflict, identity_review_required,
 * stale_employment, personal_login_required, active_referrals_require_policy, not_available) are account-state answers.
 */
const OFFER_UNREACHABLE: ReadonlySet<string> = new Set(["network", "invalid_response", "signed_out", "provider_unavailable", "rate_limited"]);

/** Session-local presentation dismissal for one signed-in person; never identity or authorization evidence. */
export function findNudgeDismissKey(userId: string): string {
  return `${DISMISS_PREFIX}${userId}`;
}

function readDismissed(userId: string | null): boolean {
  if (!userId || typeof sessionStorage === "undefined") return false;
  try { return sessionStorage.getItem(findNudgeDismissKey(userId)) === "1"; } catch { return false; }
}

function clearDismissed(userId: string): void {
  if (typeof sessionStorage === "undefined") return;
  try { sessionStorage.removeItem(findNudgeDismissKey(userId)); } catch { /* storage restricted */ }
}

/** The nudge offers a personal login only for a proven work-email-only record: no login linked yet,
 *  and a current work email (verified) or past referrer history. */
export function isFindNudgeEligible(state: ContinuityState): boolean {
  return state.personalLogin === "absent" && (state.employment !== "unverified" || state.history.acceptedCount > 0 || state.history.referredCount > 0);
}

export function ReferrerFindNudge() {
  // REFERRER_CONTINUITY_ENABLED is on (wrangler.jsonc:131 and deploy-pages.yml:192). The runtimeFlag default is false.
  if (!REFERRER_CONTINUITY_ENABLED) return null;
  return <SignedInReferrerFindNudge />;
}

function SignedInReferrerFindNudge() {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const status = useReferrerContinuityState();
  const online = useOnlineStatus();
  const invalidate = useInvalidateReferrerContinuity();
  const accountId = isLoaded && isSignedIn && typeof userId === "string" && userId ? userId : null;
  const [dismissed, setDismissed] = useState(() => readDismissed(accountId));
  const [sheetOpen, setSheetOpen] = useState(false);
  const previousAccount = useRef<string | null>(accountId);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetWasOpen = useRef(false);
  // The two counts are separate signals: a refusal says the offer was correctly declined for this account right now, a
  // load failure says the offer could not be reached. Neither draws anything, so without this a refusal would leave no
  // record at all and "how often is this offer refused" would be unanswerable from anything but a screenshot.
  const errorCode = status.status === "error" ? status.code : null;
  const refused = errorCode !== null && !OFFER_UNREACHABLE.has(errorCode);
  useEffect(() => {
    if (status.status !== "error") return;
    captureClientError(new Error(refused ? "referrer find offer refused" : "referrer find offer failed to load"), {
      boundary: refused ? "referrer-find-nudge-refused" : "referrer-find-nudge-load-failed",
      code: errorCode ?? "none",
    });
  }, [status.status, errorCode, refused]);

  // Sign-out or a different account never inherits the previous person's dismissal.
  useEffect(() => {
    const previous = previousAccount.current;
    if (previous === accountId) return;
    if (previous) clearDismissed(previous);
    previousAccount.current = accountId;
    setDismissed(accountId ? readDismissed(accountId) : false);
    if (!accountId) setSheetOpen(false);
  }, [accountId]);

  // Closing the sheet returns focus to the control that opened it (Escape and Cancel both).
  useEffect(() => {
    if (!sheetOpen && sheetWasOpen.current) triggerRef.current?.focus();
    sheetWasOpen.current = sheetOpen;
  }, [sheetOpen]);

  function dismiss() {
    if (accountId) {
      try { sessionStorage.setItem(findNudgeDismissKey(accountId), "1"); } catch { /* storage restricted */ }
    }
    setDismissed(true);
  }

  if (!accountId) return null;
  const card = nudgeCard(status, dismissed, online, dismiss, () => setSheetOpen(true), triggerRef);

  return (
    <>
      {card}
      <PersonalLoginSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        userId={accountId}
        getToken={getToken}
        online={online}
        onCommitted={invalidate}
      />
    </>
  );
}

function nudgeCard(
  status: ReferrerContinuityStatus,
  dismissed: boolean,
  online: boolean,
  dismiss: () => void,
  openSheet: () => void,
  triggerRef: RefObject<HTMLButtonElement | null>,
) {
  if (dismissed) return null;
  const shell = "mb-4 rounded-[10px] border border-g-hairline p-4";
  if (status.status === "offline") {
    return (
      <p role="status" data-testid="referrer-find-nudge-offline" className={`${shell} text-g-meta text-g-ink-2`}>
        You're offline. We can't check your personal login right now. Search still works.
      </p>
    );
  }
  // D-057-refusal-is-not-a-failure (owner, 1 Jan 2027): an offer that cannot be made renders nothing, and a refusal is
  // recorded as a refusal rather than as the offer being broken. The old card offered "Try again" for both, so a person
  // mid-step-up was given a button that could never succeed - and on /referrer-home that button read as the page having
  // failed, which e2e/refer-inbox-home-stepup.e2e.ts:98 catches. The two are counted apart on purpose: one says the offer
  // is unreachable, the other says the offer was correctly declined, and adding them together would report a working
  // offer as broken.
  if (status.status === "error") return null;
  if (status.status !== "ready" || !isFindNudgeEligible(status.state)) return null;
  return (
    <section aria-label="Keep your referral record" data-testid="referrer-find-nudge" className={shell}>
      <p className="text-g-small font-semibold text-g-ink">Keep your job search and referral record with you</p>
      <p className="mt-1 text-[13px] leading-[1.5] text-g-ink-3">
        Add a personal login so your job search and referral record stay with you if you change jobs or take a break. Company requests still need your verified work email.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <GoalButton ref={triggerRef} type="button" variant="primary" disabledReason={!online ? "Reconnect to add a personal login." : undefined} onClick={openSheet}>Add a personal login</GoalButton>
        <GoalButton type="button" variant="ghost" onClick={dismiss}>Not now</GoalButton>
      </div>
    </section>
  );
}
