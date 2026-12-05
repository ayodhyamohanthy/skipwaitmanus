import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalSheet } from "@/components/goal/GoalSheet";

import { INSTALL_SUCCESS_EVENT } from "@/lib/appBadge";
export { notifyInstallSuccess } from "@/lib/appBadge";

export const MOBILE_INSTALL_PROMPT = false;
const CHOICE_KEY = "skipwait-install-offered-v1";
interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}
export function isInstalledApp(): boolean {
  return typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches === true || ("standalone" in navigator && navigator.standalone === true));
}
function isInstallEvent(event: Event): event is InstallEvent {
  return "prompt" in event && typeof event.prompt === "function" && "userChoice" in event && event.userChoice instanceof Promise;
}
function rememberOffer(): boolean {
  try {
    if (localStorage.getItem(CHOICE_KEY)) return false;
    localStorage.setItem(CHOICE_KEY, "shown");
    return true;
  } catch { return false; }
}

/** An optional device convenience, only after a confirmed referral success. */
export function InstallPrompt({ enabled = MOBILE_INSTALL_PROMPT }: { enabled?: boolean }) {
  const [mode, setMode] = useState<"android" | "ios" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deferred = useRef<InstallEvent | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const phone = window.matchMedia("(max-width: 640px)");
    let succeeded = false;
    let offered = false;
    let installed = isInstalledApp();
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const safari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
    const offer = () => {
      if (!succeeded || offered || installed || !phone.matches || !navigator.onLine) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const next = ios && safari ? "ios" : deferred.current ? "android" : null;
      if (!next || !rememberOffer()) return;
      offered = true;
      setMode(next);
    };
    const success = () => { succeeded = true; offer(); };
    const before = (event: Event) => {
      if (!phone.matches || installed || !isInstallEvent(event)) return;
      event.preventDefault(); deferred.current = event; offer();
    };
    const appInstalled = () => { installed = true; deferred.current = null; setMode(null); };
    const resize = () => { if (!phone.matches) setMode(null); else offer(); };
    const observer = new MutationObserver(offer);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
    window.addEventListener(INSTALL_SUCCESS_EVENT, success);
    window.addEventListener("beforeinstallprompt", before);
    window.addEventListener("appinstalled", appInstalled);
    window.addEventListener("online", offer);
    phone.addEventListener("change", resize);
    return () => {
      observer.disconnect(); deferred.current = null;
      window.removeEventListener(INSTALL_SUCCESS_EVENT, success);
      window.removeEventListener("beforeinstallprompt", before);
      window.removeEventListener("appinstalled", appInstalled);
      window.removeEventListener("online", offer);
      phone.removeEventListener("change", resize);
    };
  }, [enabled]);

  const install = async () => {
    const event = deferred.current;
    if (!event || busy) return;
    setBusy(true);
    try {
      await event.prompt();
      await event.userChoice;
      setMode(null);
    } catch {
      setError("Installation didn’t open. You can add SkipWait later from your browser’s menu.");
    } finally { deferred.current = null; setBusy(false); }
  };
  if (!mode) return null;
  return (
    <GoalSheet open onOpenChange={open => { if (!open) setMode(null); }} title="Keep SkipWait one tap away" description="Add SkipWait to your home screen to return to your referrals.">
      <div className="max-h-[70dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {mode === "ios" ? (
          <ol className="my-4 list-decimal space-y-3 pl-6 text-g-body text-g-ink">
            <li>Tap Share in Safari’s toolbar.<Share2 aria-hidden="true" className="ml-2 inline size-4" /></li>
            <li>Choose Add to Home Screen, then Add.</li>
          </ol>
        ) : <p className="my-4 text-g-body text-g-ink-2">Your browser will ask you to confirm.</p>}
        {error ? <p role="status" className="my-4 text-g-meta text-g-ink-2">{error}</p> : null}
        <div className="grid gap-2">
          {mode === "android" ? <GoalButton variant="primary" touch="large" className="h-auto min-h-12 whitespace-normal py-3" busy={busy} busyLabel="Opening installation…" disabledReason={error ? "Use your browser’s menu to install later." : undefined} onClick={() => { void install(); }}>Add to home screen</GoalButton> : null}
          <GoalButton variant={mode === "ios" ? "primary" : "ghost"} touch="large" onClick={() => setMode(null)}>{mode === "ios" ? "Done" : "Not now"}</GoalButton>
        </div>
      </div>
    </GoalSheet>
  );
}
