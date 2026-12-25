import { useEffect, useRef, useState } from "react";
import { Share } from "lucide-react";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalSheet } from "@/components/goal/GoalSheet";

import { INSTALL_SUCCESS_EVENT, takePendingInstallSuccess } from "@/lib/appBadge";
import {
  INSTALL_OFFERED_KEY,
  MOBILE_INSTALL_BAR,
  isInstallBarDismissed,
  isInstalledApp,
  promptDeferredInstall,
  useDeferredInstallPrompt,
} from "./installSupport";
export { notifyInstallSuccess } from "@/lib/appBadge";
export { isInstalledApp } from "./installSupport";
export { MOBILE_INSTALL_PROMPT } from "./installFlags";
import { MOBILE_INSTALL_PROMPT } from "./installFlags";

function rememberOffer(): boolean {
  try {
    if (localStorage.getItem(INSTALL_OFFERED_KEY)) return false;
    localStorage.setItem(INSTALL_OFFERED_KEY, "shown");
    return true;
  } catch { return false; }
}

/**
 * The one install sheet UI: Android confirms through the browser's own prompt,
 * iOS Safari gets the two Share / Add to Home Screen steps. Shared by the
 * once-only after-success offer, the bar and the permanent phone menu item.
 */
export function InstallSheet({ mode, busy = false, error = "", onInstall, onClose }: {
  mode: "android" | "ios" | null;
  busy?: boolean;
  error?: string;
  onInstall?: () => void;
  onClose: () => void;
}) {
  if (!mode) return null;
  return (
    <GoalSheet open onOpenChange={open => { if (!open) onClose(); }} title="Keep SkipWait one tap away" description="Add SkipWait to your home screen to return to your referrals.">
      <div className="max-h-[70dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {mode === "ios" ? (
          <ol className="my-4 list-decimal space-y-3 pl-6 text-g-body text-g-ink">
            <li>Tap Share in Safari’s toolbar.<Share aria-hidden="true" className="ml-2 inline size-4" /></li>
            <li>Choose Add to Home Screen, then Add.</li>
          </ol>
        ) : <p className="my-4 text-g-body text-g-ink-2">Your browser will ask you to confirm.</p>}
        {error ? <p role="status" className="my-4 text-g-meta text-g-ink-2">{error}</p> : null}
        <div className="grid gap-2">
          {mode === "android" ? <GoalButton variant="primary" touch="large" className="h-auto min-h-12 whitespace-normal py-3" busy={busy} busyLabel="Opening installation…" disabledReason={error ? "Use your browser’s menu to install later." : undefined} onClick={onInstall}>Add to home screen</GoalButton> : null}
          <GoalButton variant={mode === "ios" ? "primary" : "ghost"} touch="large" onClick={onClose}>{mode === "ios" ? "Done" : "Not now"}</GoalButton>
        </div>
      </div>
    </GoalSheet>
  );
}

/** An optional device convenience, only after a confirmed referral success. */
export function InstallPrompt({ enabled = MOBILE_INSTALL_PROMPT }: { enabled?: boolean }) {
  const deferred = useDeferredInstallPrompt(enabled);
  const deferredRef = useRef(deferred);
  deferredRef.current = deferred;
  const [mode, setMode] = useState<"android" | "ios" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const offerRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) return;
    const phone = window.matchMedia("(max-width: 640px)");
    // #5167 (D-1179): a success from before this mounted (DeferredChrome mounts it late) still counts, once.
    let succeeded = takePendingInstallSuccess();
    let offered = false;
    let installed = isInstalledApp();
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const safari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
    let retry: ReturnType<typeof setTimeout> | null = null;
    const clearRetry = () => { if (retry !== null) { clearTimeout(retry); retry = null; } };
    const retryLater = () => {
      if (retry !== null) return;
      retry = setTimeout(() => { retry = null; offer(); }, 250);
    };
    const offer = () => {
      if (!succeeded || offered || installed || !phone.matches || !navigator.onLine) return;
      // Refs #5167: a dialog or a deferred prompt that is not in the ref yet must not strand the offer;
      // retry until the blocker clears instead of relying on a DOM mutation or a deferred change.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) { retryLater(); return; }
      const next = ios && safari ? "ios" : deferredRef.current ? "android" : null;
      if (!next) { retryLater(); return; }
      // D-488: a bar closed in the last 30 days keeps the after-success sheet away too.
      if (MOBILE_INSTALL_BAR && isInstallBarDismissed()) return;
      if (!rememberOffer()) return;
      clearRetry();
      offered = true;
      setMode(next);
    };
    offerRef.current = offer;
    const success = () => { takePendingInstallSuccess(); succeeded = true; offer(); };
    const appInstalled = () => { installed = true; setMode(null); };
    const resize = () => { if (!phone.matches) setMode(null); else offer(); };
    const observer = new MutationObserver(offer);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] });
    window.addEventListener(INSTALL_SUCCESS_EVENT, success);
    window.addEventListener("appinstalled", appInstalled);
    window.addEventListener("online", offer);
    phone.addEventListener("change", resize);
    if (succeeded) offer();
    return () => {
      clearRetry();
      observer.disconnect();
      offerRef.current = () => undefined;
      window.removeEventListener(INSTALL_SUCCESS_EVENT, success);
      window.removeEventListener("appinstalled", appInstalled);
      window.removeEventListener("online", offer);
      phone.removeEventListener("change", resize);
    };
  }, [enabled]);

  // The shared deferred prompt arriving (or being captured before success) can make the offer possible now.
  useEffect(() => {
    if (enabled && deferred) offerRef.current();
  }, [deferred, enabled]);

  const install = async () => {
    if (busy) return;
    setBusy(true);
    const result = await promptDeferredInstall();
    setBusy(false);
    if (result.ok) setMode(null);
    else setError("Installation didn’t open. You can add SkipWait later from your browser’s menu.");
  };

  if (!mode) return null;
  return <InstallSheet mode={mode} busy={busy} error={error} onInstall={() => { void install(); }} onClose={() => setMode(null)} />;
}
