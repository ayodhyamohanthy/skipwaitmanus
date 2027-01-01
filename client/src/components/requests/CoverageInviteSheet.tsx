import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useState } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalIconButton } from "@/components/goal/GoalIconButton";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import { trackClarityEvent } from "@/lib/clarity";
import { SUPPLY_REWARD_RULES } from "@shared/supplyReward";

export type CoverageInviteSheetProps = {
  companyName: string;
  companyDomain: string;
  /** The caller's own active company-coverage invitation code for this waiting request (D-1004). */
  coverageInviteCode?: string | null;
};

/** The company-coverage invitation link: the landing page reads company, source and invite (D-1004). */
export function coverageInviteUrl(origin: string, companyDomain: string, code: string): string {
  return `${origin}/referrer?company=${encodeURIComponent(companyDomain)}&source=coverage&invite=${encodeURIComponent(code)}`;
}

/**
 * REFER-coverage-invite-sender (D-1004): the seeker's company-coverage invitation for a waiting
 * referral request. The waiting request already holds the invitation row; this only shares its
 * code. Hidden when the row carries no code (covered, non-waiting or another account's request).
 */
export function CoverageInviteSheet({ companyName, companyDomain, coverageInviteCode }: CoverageInviteSheetProps) {
  const [open, setOpen] = useState(false);
  useSheetBackClose(open, () => setOpen(false));
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const code = typeof coverageInviteCode === "string" ? coverageInviteCode.trim() : "";
  if (!code) return null;
  const origin = typeof window !== "undefined" ? window.location.origin : "https://skipwait.me";
  const link = coverageInviteUrl(origin, companyDomain, code);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async () => {
    setError("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(link);
      setCopied(true);
      trackClarityEvent("journey_coverage_invite_copied");
    } catch {
      setCopied(false);
      setError("Copy isn’t available here. The link is still visible above so you can select it.");
    }
  };

  const share = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: `Invite a colleague at ${companyName} to SkipWait`,
        text: `Could you join SkipWait as a verified employee at ${companyName}? You choose whether to help anyone.`,
        url: link,
      });
      trackClarityEvent("journey_coverage_invite_shared");
    } catch {
      // Native share cancellation is a user choice; the link remains available to copy.
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-1 pb-1">
        <GoalButton size="sm" variant="ghost" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setError(""); setCopied(false); setOpen(true); trackClarityEvent("journey_coverage_invite_opened"); }}>Invite a colleague at {companyName}</GoalButton>
      </div>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="animate-g-fade-in fixed inset-0 z-40 bg-g-scrim data-[state=closed]:animate-g-fade-out motion-reduce:animate-none" />
          <Dialog.Content className="g-scope animate-g-sheet-in fixed bottom-0 left-1/2 z-50 flex max-h-[min(88dvh,760px)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-t-[12px] bg-g-surface shadow-g-drawer data-[state=closed]:animate-g-sheet-out motion-reduce:animate-none max-gdesk:inset-x-0 max-gdesk:top-2 max-gdesk:bottom-0 max-gdesk:left-0 max-gdesk:w-full max-gdesk:max-h-none max-gdesk:translate-x-0 max-gdesk:rounded-t-[12px]">
            <header className="flex items-start gap-3 border-b border-g-hairline px-5 py-4">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-g-heading text-g-ink">Invite a colleague at {companyName}</Dialog.Title>
                <Dialog.Description className="mt-1 text-g-meta text-g-ink-2">A company invitation for verified employees at {companyName}.</Dialog.Description>
              </div>
              <Dialog.Close asChild><GoalIconButton icon={X} aria-label="Close company invite sheet" /></Dialog.Close>
            </header>

            <div className="grid flex-1 content-start gap-4 overflow-y-auto px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              <ul className="grid gap-2 text-g-meta text-g-ink-2">
                <li>Bring a verified employee at {companyName}: earn {SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests once they make their first decision (once per company, up to {SUPPLY_REWARD_RULES.monthlyCompaniesCap} companies a month; valid {SUPPLY_REWARD_RULES.expiryDays} days, non-refundable).</li>
                <li>No monetary value; cannot be transferred or converted. Employees choose whether to help and are never paid to refer.</li>
                <li>Your colleague signs in with a verified work email at {companyName}. Your name and files stay hidden until they accept a referral request.</li>
                <li>They should follow their employer’s referral policy.</li>
              </ul>

              {error ? <p role="alert" className="rounded-g-tile border border-g-hairline px-3 py-2 text-g-meta text-g-ink">{error}</p> : null}

              <div data-clarity-mask="true" className="grid gap-2 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
                <label htmlFor={`coverage-invite-url-${companyDomain}`} className="text-g-label text-g-ink">Your company invitation link</label>
                <input id={`coverage-invite-url-${companyDomain}`} aria-label="Company invitation link" readOnly value={link} className="min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-meta text-g-ink" onFocus={event => event.currentTarget.select()} />
                <div className="flex flex-wrap gap-2">
                  <GoalButton variant="primary" onClick={() => { void copy(); }}>{copied ? "Copied" : "Copy link"}</GoalButton>
                  {canNativeShare ? <GoalButton variant="outline" onClick={() => { void share(); }}>Share</GoalButton> : null}
                </div>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
