// D-408 (2) / D-495: the referrer passkey ceremonies (WebAuthn calls). Split from ReferrerPasskeySignIn.tsx
// (PERF-phone-budget-2500-next) so the pages that only ask whether a passkey is offered do not pull
// @simplewebauthn/browser into their route graph; the button loads this module on click.
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { z } from "zod";
import type { AddPasskeyResult } from "@/components/goal/GoalPasskeySignIn";
import { rememberSignInEmail } from "@/lib/rememberedSignInEmail";
import { PASSWORD_EVERYONE_ENABLED } from "@shared/emailSignIn";
import { markFirstSignInDone } from "./passwordOfferPolicy";
import { recordSavedPasskey, recordSuccessfulSignIn } from "./passkeyOfferPolicy";

const registeredSchema = z.object({ registered: z.literal(true) }).strict();
// REFER-passkey-verify: the verify route answers { signedIn: true, role, email } (server/_core/passkeyReferrer.ts:335).
// No .strict() here: an additive field the route sends later must not refuse a sign-in the server accepted; the
// declared fields are still validated when present and only signedIn === true opens the signed-in branch.
const signedInSchema = z.object({
  signedIn: z.literal(true),
  role: z.enum(["user", "admin"]).optional(),
  email: z.string().optional(),
});

function passkeyErrorName(error: unknown): string | undefined {
  for (let depth = 0; depth < 5; depth += 1) {
    if (!(error instanceof Error || error instanceof DOMException)) return;
    if (error instanceof Error && (error.cause instanceof Error || error.cause instanceof DOMException)) { error = error.cause; continue; }
    return error.name;
  }
}
function dismissed(error: unknown) { return ["NotAllowedError", "AbortError"].includes(passkeyErrorName(error) ?? ""); }

type ReferrerPasskeyReply = { error?: string; code?: string; signedIn?: boolean; registered?: boolean; ceremonyId?: number | string; [key: string]: unknown };

async function postJSON(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: ReferrerPasskeyReply | null }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  let data: ReferrerPasskeyReply | null = null;
  try { data = (await res.json()) as ReferrerPasskeyReply; } catch { /* non-JSON */ }
  return { ok: res.ok, status: res.status, data };
}

/** POST directly to the referrer passkey verify endpoint. Returns the user-facing error, or null on success. */
export async function signInWithReferrerPasskey(onSignedIn?: (email?: string) => void): Promise<{ signedIn: boolean; error?: string }> {
  try {
    const optionsRes = await postJSON("/api/auth/passkey/referrer/login/options", {});
    if (!optionsRes.ok || !optionsRes.data) return { signedIn: false, error: optionsRes.data?.error ?? "Passkey sign-in is not available right now." };
    const ceremonyId = optionsRes.data.ceremonyId;
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
    } catch (error) {
      return { signedIn: false, error: dismissed(error) ? undefined : "Your device could not start passkey sign-in. Try again or use your work-email code." };
    }
    const verifyRes = await postJSON("/api/auth/passkey/referrer/login/verify", { ...assertion, ceremonyId });
    if (verifyRes.data?.code === "work_email_code_required") return { signedIn: false, error: verifyRes.data.error ?? "Enter your work-email code to continue" };
    const parsed = verifyRes.ok ? signedInSchema.safeParse(verifyRes.data) : null;
    if (!parsed || !parsed.success) {
      return { signedIn: false, error: verifyRes.data?.error ?? "That sign-in could not be verified. Try again." };
    }
    // REFER-passkey-remember (D-4002): the verify route answers the work-email account's address. Remember it and
    // mark this email as signed in (the code and password paths write the same two values) so the next visit is
    // password-first with the email prefilled, and hand the verified address to the caller's work-email handoff.
    const verifiedEmail = parsed.data.email?.trim() ?? "";
    if (verifiedEmail) {
      rememberSignInEmail("referrer", verifiedEmail);
      if (PASSWORD_EVERYONE_ENABLED) markFirstSignInDone(verifiedEmail, "referrer");
    }
    recordSuccessfulSignIn({ plane: "referrer", method: "passkey" });
    if (onSignedIn) onSignedIn(verifiedEmail || undefined); else window.location.reload();
    return { signedIn: true };
  } catch {
    return { signedIn: false, error: "We could not connect. Check your connection and try again." };
  }
}

/** D-408 (1): add a passkey on this device. Server allows it only in a work-email-code session. */
export async function addReferrerPasskeyOnThisDevice(): Promise<AddPasskeyResult> {
  try {
    const optionsRes = await postJSON("/api/auth/passkey/referrer/register/options", {});
    if (optionsRes.status === 401) return { ok: false, reason: "failed", error: "Sign in with your work-email code first." };
    if (optionsRes.data?.code === "work_email_code_required" || optionsRes.status === 403) {
      return { ok: false, reason: "unavailable", error: optionsRes.data?.error ?? "Enter your work-email code to continue" };
    }
    if (!optionsRes.ok || !optionsRes.data) return { ok: false, reason: optionsRes.status === 404 ? "unavailable" : "failed", error: optionsRes.data?.error ?? "Passkey setup is not available right now." };
    let attestation;
    try {
      attestation = await startRegistration({ optionsJSON: optionsRes.data as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"] });
    } catch (error) {
      if (passkeyErrorName(error) === "InvalidStateError") return { ok: false, error: "This device already has a passkey for your account." };
      return { ok: false, reason: dismissed(error) ? "cancelled" : ["NotSupportedError", "SecurityError"].includes(passkeyErrorName(error) ?? "") ? "unavailable" : "failed", error: dismissed(error) ? "Passkey setup was dismissed. You can try again any time." : "Your device could not create a passkey. Try again or keep using your work-email code." };
    }
    const verifyRes = await postJSON("/api/auth/passkey/referrer/register/verify", attestation);
    if (!verifyRes.ok || !registeredSchema.safeParse(verifyRes.data).success) return { ok: false, reason: "failed", error: verifyRes.data?.error ?? "That passkey could not be saved. Try again." };
    recordSavedPasskey(attestation.id);
    return { ok: true };
  } catch {
    return { ok: false, reason: "failed", error: "We could not connect. Check your connection and try again." };
  }
}
