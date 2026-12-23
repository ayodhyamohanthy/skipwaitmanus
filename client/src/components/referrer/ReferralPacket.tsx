import { Copy, Download } from "lucide-react";
import { useId, useState } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { trackClarityEvent } from "@/lib/clarity";
import { buildEndorsementDraft, ENDORSEMENT_DRAFT_MAX } from "@shared/endorsementDraft";
import type { ReferralPacketData } from "@shared/referralPacket";
import { PortalKit } from "@/components/referrer-review/PortalKit";

/** Private, already-authorized values only. The owning conversation supplies the access-gated packet. */
export function ReferralPacket({ packet, canMessage = false }: { packet: ReferralPacketData | null; canMessage?: boolean }) {
  const headingId = useId();
  const draftId = useId();
  const draftHelpId = useId();
  const [announcement, setAnnouncement] = useState<{ text: string; count: number }>({ text: "", count: 0 });
  // REFER-endorsement-draft: the template the referrer edits in place before copying; the owning
  // conversation keys this component by request id, so another request starts from its own packet.
  const [draft, setDraft] = useState(() => buildEndorsementDraft(packet) ?? "");
  if (!packet) return null;

  const copyText = async (value: string, done: string, event?: string) => {
    setAnnouncement(current => ({ text: "", count: current.count + 1 }));
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setAnnouncement(current => ({ text: done, count: current.count + 1 }));
      if (event) trackClarityEvent(event);
    } catch {
      setAnnouncement(current => ({ text: "We couldn’t copy that. Select the text and copy it manually.", count: current.count + 1 }));
    }
  };
  const copy = (field: ReferralPacketData["fields"][number]) => copyText(field.value, `${field.label} copied.`, "journey_referral_packet_copied");
  const copyDraft = () => copyText(draft, "Endorsement note copied.", "journey_endorsement_draft_copied");
  const draftable = buildEndorsementDraft(packet) !== null;

  return (
    <section aria-labelledby={headingId} className="mt-4 border-t border-g-hairline pt-4" data-clarity-mask="true">
      <h3 id={headingId} className="text-g-label text-g-ink">Referral packet</h3>
      <p className="mt-1 text-g-meta text-g-ink-2">Copy the details into your company’s referral form. Only details shared in this request appear here.</p>
      <ul className="mt-2 divide-y divide-g-hairline">
        {packet.fields.map(field => (
          <li key={field.key} className="flex min-w-0 items-start gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-g-meta text-g-ink-2">{field.label}</p>
              <p className="mt-1 select-text break-words whitespace-pre-line text-g-body text-g-ink [overflow-wrap:anywhere]">{field.value}</p>
            </div>
            <GoalButton variant="ghost" size="xs" leadingIcon={Copy} aria-label={`Copy ${field.label.toLocaleLowerCase("en-US")}`} onClick={() => { void copy(field); }}>Copy</GoalButton>
          </li>
        ))}
      </ul>
      {/* REFER-portal-kit (D-556): the same fields as one paste, and the email the form will ask for. */}
      <PortalKit packet={packet} canMessage={canMessage} onCopy={(value, done, event) => { void copyText(value, done, event); }} />
      {packet.resume ? (
        <a href={packet.resume.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 max-w-full items-center gap-2 text-g-meta text-g-ink underline underline-offset-2" onClick={() => trackClarityEvent("journey_referral_packet_resume_opened")}>
          <Download aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">Download résumé · {packet.resume.fileName}<span className="sr-only"> (opens in a new tab)</span></span>
        </a>
      ) : null}
      {draftable ? (
        <div className="mt-4 border-t border-g-hairline pt-4">
          <label htmlFor={draftId} className="text-g-label text-g-ink">Your endorsement note</label>
          <p id={draftHelpId} className="mt-1 text-g-meta text-g-ink-2">Drafted from their reasons and résumé. Edit it to sound like you, then copy it into your company’s referral form.</p>
          <textarea id={draftId} aria-describedby={draftHelpId} value={draft} rows={7} maxLength={ENDORSEMENT_DRAFT_MAX} onChange={event => setDraft(event.target.value)} className="mt-2 min-h-32 w-full resize-y rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-pretty text-g-body text-g-ink focus:border-g-ink focus:shadow-g-focus focus:outline-none" />
          <div className="mt-2">
            <GoalButton variant="outline" size="sm" leadingIcon={Copy} aria-label="Copy endorsement note" onClick={() => { void copyDraft(); }}>Copy endorsement note</GoalButton>
          </div>
        </div>
      ) : null}
      <p role="status" aria-live="polite" aria-atomic="true" className="mt-1 text-g-meta text-g-ink-2"><span key={announcement.count}>{announcement.text}</span></p>
    </section>
  );
}
