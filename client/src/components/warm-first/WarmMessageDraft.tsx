// WARM-first-routing (D-553): a drafted, editable message the seeker copies and sends themselves.
// SkipWait never messages anyone (D-087); the draft promises nothing and names no invented fact.
import { useState } from "react";
import { toast } from "sonner";
import { WARM_FIRST_MESSAGE_MAX } from "@shared/warmFirst";
import { WarmButton } from "./WarmButton";

const COPY_FALLBACK = "Copy is unavailable in this browser. Select the message and copy it.";

export function WarmMessageDraft({ label, initial, copyLabel = "Copy message" }: { label: string; initial: string; copyLabel?: string }) {
  const [value, setValue] = useState(initial);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast("Message copied. Send it yourself; SkipWait never messages anyone.");
    } catch {
      toast(COPY_FALLBACK);
    }
  };
  return (
    <div className="mt-3">
      <label className="block text-g-label text-g-ink">
        <span>{label}</span>
        <textarea
          aria-label={label}
          value={value}
          maxLength={WARM_FIRST_MESSAGE_MAX}
          rows={5}
          onChange={event => setValue(event.target.value)}
          className="mt-1 block w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <WarmButton variant="outline" onClick={() => { void copy(); }}>{copyLabel}</WarmButton>
        <span className="text-g-meta text-g-ink-3">Edit it first if you like. You send it yourself.</span>
      </div>
    </div>
  );
}
