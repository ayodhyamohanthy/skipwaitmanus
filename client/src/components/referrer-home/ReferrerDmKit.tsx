import { Check, Copy, Download, MessageSquareReply, QrCode } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { fetchReferralLink } from "@/components/referrer-home/referralLinkApi";
import { referralLinkKey } from "@/components/referrer-home/GoalReferralLinkPanel";
import { usePersistFn } from "@/hooks/usePersistFn";
import type { QrMatrix } from "@shared/qrCode";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import {
  REFERRER_DM_KIT_ENABLED,
  buildReferralLinkQr,
  buildReferrerDmSnippets,
  type DmKitSnippet,
} from "@shared/referrerDmKit";

/** The standard's light border around a QR code, in modules; scanners need it. */
const QR_QUIET_ZONE = 4;
const QR_PNG_MODULE_PX = 12;
const QR_PNG_FILE = "skipwait-referral-qr.png";
/** How long a copied confirmation stays before the button returns to its ready label. */
const COPY_CONFIRM_MS = 2000;
const COPY_NOUN: Record<DmKitSnippet["id"], string> = {
  dm_reply: "DM auto-reply",
  bio_line: "bio",
  signature_status: "signature",
  share_post: "post",
};
const copyFailedText = (id: DmKitSnippet["id"]) => `Couldn’t copy the ${COPY_NOUN[id]}. Select the text above and copy it.`;
const copiedText = (id: DmKitSnippet["id"]) => `Copied the ${COPY_NOUN[id]}.`;

type CopyFeedback = { id: DmKitSnippet["id"]; status: "copied" | "failed" };

/** One SVG path for every dark module, a horizontal run at a time. */
function qrPath(matrix: QrMatrix): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      parts.push(`M${x} ${y}h${end - x + 1}v1h-${end - x + 1}z`);
      x = end;
    }
  });
  return parts.join("");
}

/** Draws the code black on white with its quiet zone and saves it as a PNG; resolves false when the browser cannot. */
function saveQrPng(matrix: QrMatrix): Promise<boolean> {
  const modules = matrix.length + QR_QUIET_ZONE * 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = modules * QR_PNG_MODULE_PX;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(false);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#0a0a0a";
  matrix.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect((x + QR_QUIET_ZONE) * QR_PNG_MODULE_PX, (y + QR_QUIET_ZONE) * QR_PNG_MODULE_PX, QR_PNG_MODULE_PX, QR_PNG_MODULE_PX);
  }));
  return new Promise(resolve => {
    canvas.toBlob(blob => {
      if (!blob) return resolve(false);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = QR_PNG_FILE;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve(true);
    }, "image/png");
  });
}

export interface ReferrerDmKitProps {
  companyName: string;
  /** Optional override link for deterministic tests; live shell reads the referrer's active link. */
  personalUrl?: string | null;
  enabled?: boolean;
}

/**
 * Goal-token referrer DM auto-reply, LinkedIn bio, signature snippets, and a real
 * scannable QR code (encoded on the device) rendered on `/referrer-home` behind
 * `REFERRER_DM_KIT_ENABLED`.
 */
export function ReferrerDmKit({
  companyName,
  personalUrl,
  enabled = REFERRER_DM_KIT_ENABLED,
}: ReferrerDmKitProps) {
  const { userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "failed">("idle");
  const copyAttempt = useRef(0);
  const copyTimer = useRef<number | null>(null);

  const linkQuery = useQuery({
    queryKey: referralLinkKey(userId ?? null),
    enabled: enabled && personalUrl === undefined,
    retry: false,
    refetchOnWindowFocus: false,
    // The panel on the same page owns the read and invalidates this key when the link changes, so the kit reuses the
    // cached answer instead of asking the server again when its chunk mounts after the panel.
    staleTime: Infinity,
    queryFn: () => fetchReferralLink(fetchToken),
  });

  const resolvedUrl = enabled
    ? personalUrl ?? (linkQuery.data?.isActive ? linkQuery.data.vanityUrl : null)
    : null;

  const stopCopyTimer = useCallback(() => {
    if (copyTimer.current !== null) {
      window.clearTimeout(copyTimer.current);
      copyTimer.current = null;
    }
  }, []);

  // A new link drops any confirmation, and leaving the kit clears its timer; every pending copy result is ignored.
  useEffect(() => {
    copyAttempt.current += 1;
    stopCopyTimer();
    setCopyFeedback(null);
  }, [resolvedUrl, stopCopyTimer]);

  useEffect(() => () => {
    copyAttempt.current += 1;
    stopCopyTimer();
  }, [stopCopyTimer]);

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

  // A link too long to encode keeps its snippets and simply shows no code.
  const qr = ((): QrMatrix | null => {
    try {
      return buildReferralLinkQr(resolvedUrl);
    } catch {
      return null;
    }
  })();

  const handleSaveQr = (matrix: QrMatrix) => {
    void saveQrPng(matrix).then(
      saved => setSaveState(saved ? "saved" : "failed"),
      () => setSaveState("failed"),
    );
  };

  const handleCopy = (item: DmKitSnippet) => {
    const attempt = copyAttempt.current + 1;
    copyAttempt.current = attempt;
    stopCopyTimer();
    setCopyFeedback(null);
    const failed = () => {
      if (copyAttempt.current === attempt) setCopyFeedback({ id: item.id, status: "failed" });
    };
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    const writeText = clipboard && typeof clipboard.writeText === "function" ? clipboard.writeText.bind(clipboard) : null;
    if (!writeText) {
      failed();
      return;
    }
    let written: Promise<void>;
    try {
      written = Promise.resolve(writeText(item.text));
    } catch {
      failed();
      return;
    }
    void written.then(
      () => {
        if (copyAttempt.current !== attempt) return;
        setCopyFeedback({ id: item.id, status: "copied" });
        copyTimer.current = window.setTimeout(() => {
          copyTimer.current = null;
          if (copyAttempt.current === attempt) {
            setCopyFeedback(current => (current?.id === item.id && current.status === "copied" ? null : current));
          }
        }, COPY_CONFIRM_MS);
      },
      failed,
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
          <span>REFERRAL DESK · DM KIT</span>
        </p>
        <span className="rounded bg-g-surface-sunken px-2 py-0.5 text-g-badge font-medium text-g-ink-3">
          Free · Never paid
        </span>
      </div>
      <h2 className="mt-2 text-g-label font-semibold text-g-ink">{REFERRAL_DESK_PITCH}</h2>

      <div className="mt-3 space-y-2.5">
        {snippets.map(item => {
          const feedback = copyFeedback?.id === item.id ? copyFeedback : null;
          const copied = feedback?.status === "copied";
          const failed = feedback?.status === "failed";
          const action = copied ? "Copied" : "Copy snippet";
          return (
            <div key={item.id} className="rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-g-label font-semibold text-g-ink">{item.title}</span>
                <span className="text-g-badge text-g-ink-3">{item.tag}</span>
              </div>
              <p className="mt-1.5 text-g-meta leading-relaxed text-g-ink-2">{item.text}</p>
              <button
                type="button"
                aria-label={`${action}: ${item.title}`}
                onClick={() => handleCopy(item)}
                className="g-hit mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-badge font-medium text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover max-gdesk:min-h-11"
              >
                {copied ? <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> : <Copy aria-hidden="true" className="size-3.5" strokeWidth={1.75} />}
                <span>{action}</span>
              </button>
              {copied ? (
                <p role="status" className="mt-1.5 text-g-badge text-g-ink-2">{copiedText(item.id)}</p>
              ) : null}
              {failed ? (
                <p role="status" className="mt-1.5 text-g-badge text-g-ink-2">{copyFailedText(item.id)}</p>
              ) : null}
            </div>
          );
        })}
      </div>

      {qr ? (
        <div className="mt-3 flex flex-col items-center rounded-g-tile border border-g-hairline bg-g-surface p-3 text-center">
          <p className="flex items-center gap-1.5 text-g-badge font-semibold text-g-ink">
            <QrCode aria-hidden="true" className="size-3.5 text-g-ink-2" strokeWidth={1.75} />
            <span>QR code for meetups and slides</span>
          </p>
          <p className="mt-1 text-g-badge text-g-ink-3">A phone camera opens your referral link.</p>
          <svg
            role="img"
            data-testid="referrer-dm-kit-qr"
            viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${qr.length + QR_QUIET_ZONE * 2} ${qr.length + QR_QUIET_ZONE * 2}`}
            shapeRendering="crispEdges"
            className="mt-2 size-40 rounded border border-g-hairline bg-g-surface text-g-ink"
            aria-label={`QR code for ${resolvedUrl}`}
          >
            <path d={qrPath(qr)} fill="currentColor" />
          </svg>
          <p className="mt-2 break-all font-g-mono text-[11px] text-g-ink-3">{resolvedUrl}</p>
          <button
            type="button"
            onClick={() => handleSaveQr(qr)}
            className="g-hit mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-badge font-medium text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover max-gdesk:min-h-11"
          >
            {saveState === "saved" ? <Check aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> : <Download aria-hidden="true" className="size-3.5" strokeWidth={1.75} />}
            <span>{saveState === "saved" ? "Saved" : "Save QR image"}</span>
          </button>
          {saveState === "failed" ? (
            <p role="status" className="mt-1.5 text-g-badge text-g-ink-2">This browser couldn&apos;t save the image. Take a screenshot of the code instead.</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
