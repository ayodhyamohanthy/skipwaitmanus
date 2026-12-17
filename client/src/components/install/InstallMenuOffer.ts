// MOBILE-install-everyone (D-488): the permanent phone-menu item. A person who
// closed the bar can still find "Add to home screen" in the More menu; it is
// phone-only, absent when the app is installed or the browser has no install
// path, and survives the menu closing while the iOS steps sheet is open.
import { useEffect, useState } from "react";
import {
  MOBILE_INSTALL_BAR,
  isInstalledApp,
  isIosSafari,
  promptDeferredInstall,
  useDeferredInstallPrompt,
  usePhoneViewport,
} from "./installSupport";

export function useInstallMenuItem(present: boolean, enabled = MOBILE_INSTALL_BAR) {
  const active = present && enabled;
  const deferred = useDeferredInstallPrompt(active);
  const phone = usePhoneViewport();
  const [installed, setInstalled] = useState(() => isInstalledApp());
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => {
    if (!active) return undefined;
    const onInstalled = () => setInstalled(true);
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, [active]);
  const mode: "android" | "ios" | null = isIosSafari() ? "ios" : deferred ? "android" : null;
  const available = active && phone && !installed && mode !== null;
  const activate = () => {
    if (!available) return;
    if (mode === "ios") { setSheetOpen(true); return; }
    void promptDeferredInstall();
  };
  return { available, activate, sheetOpen, closeSheet: () => setSheetOpen(false) };
}
