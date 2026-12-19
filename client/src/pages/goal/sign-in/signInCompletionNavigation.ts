import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import {
  buildPostSignInCompletionUrl,
  type PostSignInCompletionInput,
  type PostSignInCompletionOptions,
} from "./postSignInCompletion";

/**
 * D-495: a browser that can hold a passkey ends sign-in at the optional biometric step before the destination.
 * A browser or in-app browser without WebAuthn skips the step silently, so sign-in never depends on it.
 */
export function postSignInDestination(input: PostSignInCompletionInput, options: PostSignInCompletionOptions = {}): string {
  return browserSupportsWebAuthn() ? buildPostSignInCompletionUrl(input, options) : input.returnTo;
}
