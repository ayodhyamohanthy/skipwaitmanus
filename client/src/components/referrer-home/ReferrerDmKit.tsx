import { Check, Copy, MessageSquareReply, QrCode } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { fetchReferralLink } from "@/components/referrer-home/referralLinkApi";
import { referralLinkKey } from "@/components/referrer-home/GoalReferralLinkPanel";
import { usePersistFn } from "@/hooks/usePersistFn";
import {
  REFERRER_DM_KIT_ENABLED,
  buildLocalQrMatrix,
  buildReferrerDmSnippets,
} from "@shared/referrerDmKit";

export interface ReferrerDmKitProps {
  companyName: string;
  /** Optional override link for deterministic tests; live shell reads the referrer's active link. */
  personalUrl?: string | null;
  enabled?: boolean;
}

/**
 * Goal-token referrer DM auto-reply, LinkedIn bio, signature snippets, and local SVG
 * card rendered on `/referrer-home` behind `REFERRER_DM_KIT_ENABLED`.
 */
export function ReferrerDmKit({
  companyName,
  personalUrl,
  enabled = REFERRER_DM_KIT_ENABLED,
}: ReferrerDmKitProps) {
  const { userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const linkQuery = useQuery({
    queryKey: referralLinkKey(userId ?? null),
    enabled: enabled && personalUrl === undefined,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => fetchReferralLink(fetchToken),
  });

  if (!enabled) return null;

  const resolvedUrl =
    personalUrl ??
    (linkQuery.data?.isActive ? linkQuery.data.vanityUrl : null);

  if (!resolvedUrl) return null;

  let snippets;
  try {
    snippets = buildReferrerDmSnippets({
      companyName: companyName.trim() || "your company",
      personalUrl: resolvedUrl,
    });
  } catch {
    return null;
  }

  const matrix = buildLocalQrMatrix(resolvedUrl);

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId(current => (current === id ? null : current)), 2000);
      },
      () => undefined,
    );
  };

  return (
    <section
      aria-label="Referrer DM reply and bio kit"
      data-testid="referrer-dm-kit"
      className="rounded-g-tile border border-g-hairline bg-g-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-g-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-g-ink-2">
          <MessageSquareReply aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span>End DM chaos · Share your structured link</span>
        </p>
        <span className="rounded bg-g-surface-sunken px-2 py-0.5 text-g-badge font-medium text-g-ink-3">
          Free · Never paid
        </span>
      </div>

      <div className="mt-3 space-y-2.5">
        {snippets.map(item => {
          const copied = copiedId === item.id;
          return (
            <div key={item.id} className="rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-g-label font-semibold text-g-ink">{item.title}</span>
                <span className="text-g-badge text-g-ink-3">{item.tag}</span>
              </div>
              <p className="mt-1.5 text-g-meta leading-relaxed text-g-ink-2">{item.text}</p>
              <button
                type="button"
                onClick={() => handleCopy(item.id, item.text)}
                className="g-hit mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-badge font-medium text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover max-gdesk:min-h-11"
              >
                {copied ? <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> : <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />}
                <span>{copied ? "Copied" : "Copy snippet"}</span>
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-col items-center rounded-g-tile border border-g-hairline bg-g-surface p-3 text-center">
        <p className="flex items-center gap-1.5 text-g-badge font-semibold text-g-ink">
          <QrCode aria-hidden="true" className="size-3.5 text-g-ink-2" strokeWidth={1.75} />
          <span>Meetup &amp; profile card</span>
        </p>
        <svg
          viewBox="0 0 13 13"
          className="mt-2 size-24 rounded border border-g-hairline bg-g-surface p-1.5 text-g-ink"
          aria-label={`Visual matrix for ${resolvedUrl}`}
        >
          {matrix.map((row, r) =>
            row.map((cell, c) =>
              cell ? (
                <rect key={`${r}-${c}`} x={c} y={r} width={0.92} height={0.92} fill="currentColor" />
              ) : null,
            ),
          )}
        </svg>
        <p className="mt-2 break-all font-g-mono text-[11px] text-g-ink-3">{resolvedUrl}</p>
      </div>
    </section>
  );
}
