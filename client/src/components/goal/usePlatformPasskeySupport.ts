// PERF-phone-budget-2500-next: the platform-authenticator check lives on its own so pages that only ask
// whether this device has a passkey do not pull the WebAuthn ceremony code into their route graph.
// browserSupportsWebAuthn comes from @simplewebauthn/browser (tree-shaken to that one function) so the
// existing test mocks of that module keep deciding support.
import { useEffect, useState } from "react";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";

export { browserSupportsWebAuthn };

export function usePlatformPasskeySupport(enabled: boolean): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) { setSupported(null); return; }
    const check = typeof window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable === "function" ? window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable.bind(window.PublicKeyCredential) : null;
    if (!browserSupportsWebAuthn() || !check) { setSupported(false); return; }
    let live = true;
    const settle = (value: boolean) => { if (live) { live = false; setSupported(value); } };
    const timer = setTimeout(() => settle(false), 2_000);
    Promise.resolve().then(check).then(settle).catch(() => settle(false)).finally(() => clearTimeout(timer));
    return () => { live = false; clearTimeout(timer); };
  }, [enabled]);
  return supported;
}
