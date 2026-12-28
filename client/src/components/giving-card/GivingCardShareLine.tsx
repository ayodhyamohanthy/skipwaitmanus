// GIVING-card (D-557): copyable LinkedIn share line and LinkedIn compose link.
import { useEffect, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { GoalButton } from "@/components/goal";
import { givingCardLinkedInShareHref, givingCardShareLine, type GivingCard as GivingCardData } from "@shared/givingCard";

export function GivingCardShareLine({ card, shareUrl }: { card: GivingCardData; shareUrl: string | null }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => { setCopied(false); setCopyFailed(false); }, [card, shareUrl]);
  if (!shareUrl) {
    return <p className="mt-2 text-g-meta text-g-ink-3">Create your referral link or public page to add a URL to the LinkedIn line.</p>;
  }
  const line = givingCardShareLine(card, shareUrl);
  const copy = () => {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard?.writeText) { setCopied(false); setCopyFailed(true); return; }
    void clipboard.writeText(line).then(() => { setCopied(true); setCopyFailed(false); }).catch(() => { setCopied(false); setCopyFailed(true); });
  };
  return (
    <div className="mt-3" data-giving-card-share-line>
      <p className="rounded-[10px] border border-g-hairline p-3 text-g-meta leading-[1.6] text-g-ink-2">{line}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <GoalButton size="sm" variant="outline" leadingIcon={Copy} onClick={copy}>{copied ? "Copied" : "Copy LinkedIn line"}</GoalButton>
        <GoalButton size="sm" variant="ghost" leadingIcon={ExternalLink} asChild>
          <a href={givingCardLinkedInShareHref(line)} target="_blank" rel="noopener noreferrer">Share on LinkedIn</a>
        </GoalButton>
      </div>
      {copied ? <p role="status" className="mt-1 text-g-meta text-g-ink-2">Copied to your clipboard.</p> : null}
      {copyFailed ? <p role="alert" className="mt-1 text-g-meta text-g-ink-2">Copy is unavailable in this browser. Select the line above and copy it.</p> : null}
    </div>
  );
}
