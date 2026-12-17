// GoalShareButton (MOBILE-device-native, D-435 (3)): the one share control.
// With MOBILE_DEVICE_NATIVE off, or on a device without a share sheet, it is a
// copy button and says what it copied. With the switch on and a share sheet,
// one tap opens the phone's own sheet (Messages, WhatsApp, LinkedIn, Mail)
// without SkipWait seeing who the person shares with.
import { useState, type ReactNode } from "react";
import { canNativeShare, shareLink, usePhoneDeviceNative, type ShareOutcome } from "@/lib/deviceNative";
import { GoalButton, type GoalButtonProps } from "./GoalButton";

const TEXT_LINK = "text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

export type GoalShareButtonProps = {
  title: string;
  text?: string;
  url: string;
  /** Label where a tap copies (switch off, or no share sheet). */
  copyLabel: string;
  /** Label where a tap opens the phone's share sheet. */
  shareLabel: string;
  /** The status line after a copy. */
  copiedText: string;
  /** The status line when neither sharing nor copying worked; defaults to the link itself. */
  failedText?: ReactNode;
  variant?: GoalButtonProps["variant"];
  size?: GoalButtonProps["size"];
  flush?: boolean;
  className?: string;
  statusClassName?: string;
};

export function GoalShareButton({ title, text, url, copyLabel, shareLabel, copiedText, failedText, variant = "ghost", size, flush = true, className, statusClassName }: GoalShareButtonProps) {
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const phoneNative = usePhoneDeviceNative();
  const payload = text ? { title, text, url } : { title, url };
  const native = phoneNative && canNativeShare(payload);

  async function share() {
    // Copying is instant, so only the share sheet shows a busy state; the copy
    // button stays exactly as it was before this control existed.
    if (native) setBusy(true);
    setOutcome(null);
    try { setOutcome(await shareLink(payload)); } finally { setBusy(false); }
  }

  return <>
    <GoalButton variant={variant} size={size} flush={flush} className={className} busy={busy} busyLabel="Opening share…" onClick={() => { void share(); }}>{native ? shareLabel : copyLabel}</GoalButton>
    <p role="status" className={statusClassName}>{outcome === "copied" ? copiedText : outcome === "failed" ? (failedText ?? <>Copy this public link: <a className={TEXT_LINK} href={url}>{url}</a></>) : null}</p>
  </>;
}
