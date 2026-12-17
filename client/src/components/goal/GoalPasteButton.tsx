// GoalPasteButton (MOBILE-device-native, D-435 (3)): paste a job link in one
// tap. Shown only with MOBILE_DEVICE_NATIVE on and a browser that can read the
// clipboard on a tap. The clipboard is read once, on that tap, and handed to
// the field's own change handler; it is never stored or sent from here.
import { ClipboardPaste } from "lucide-react";
import { useState } from "react";
import { canPasteFromClipboard, readClipboardText, usePhoneDeviceNative } from "@/lib/deviceNative";
import { GoalButton } from "./GoalButton";

const NOTHING = "Nothing to paste. Copy the job link, or press and hold the field to paste.";

export function GoalPasteButton({ label, onPaste, className }: { label: string; onPaste(text: string): void; className?: string }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const phoneNative = usePhoneDeviceNative();
  if (!phoneNative || !canPasteFromClipboard()) return null;

  async function paste() {
    setBusy(true);
    setNotice("");
    try {
      const text = await readClipboardText();
      if (text) onPaste(text);
      else setNotice(NOTHING);
    } finally {
      setBusy(false);
    }
  }

  return <div className={className}>
    <GoalButton variant="ghost" size="sm" flush leadingIcon={ClipboardPaste} busy={busy} busyLabel="Pasting…" onClick={() => { void paste(); }}>{label}</GoalButton>
    {notice ? <p role="status" className="text-g-meta text-g-ink-2">{notice}</p> : null}
  </div>;
}
