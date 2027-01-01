import {
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  BOTH_ROLES_PROMPT_PATH,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptResponseSchema,
} from "@shared/bothRolesPrompt";
import type { TokenSource } from "@/components/verify/verifyApi";

/** The server's answer for the request just sent. Any failure reads as "do not show". */
export async function fetchBothRolesPrompt(requestId: number, getToken: TokenSource): Promise<boolean> {
  try {
    const token = await getToken();
    const response = await fetch(`${BOTH_ROLES_PROMPT_PATH}?requestId=${requestId}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) return false;
    const parsed = bothRolesPromptResponseSchema.safeParse(await response.json());
    return parsed.success && parsed.data.show;
  } catch {
    return false;
  }
}

/** Persist a dismissal only when the server acknowledges the strict response contract. */
export async function dismissBothRolesPrompt(requestId: number, getToken: TokenSource): Promise<void> {
  const token = await getToken();
  const response = await fetch(BOTH_ROLES_PROMPT_DISMISS_PATH, {
    method: "POST",
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId }),
  });
  if (!response.ok) throw new Error("Dismissal was not acknowledged.");
  const parsed = bothRolesPromptDismissResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Dismissal acknowledgement was invalid.");
}

/** BOTH-ROLES-SESSION: the first-session offer. Any failure reads as "do not show". */
export async function fetchBothRolesSessionPrompt(getToken: TokenSource): Promise<boolean> {
  try {
    const token = await getToken();
    const response = await fetch(`${BOTH_ROLES_PROMPT_PATH}?trigger=first_session`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) return false;
    const parsed = bothRolesPromptResponseSchema.safeParse(await response.json());
    return parsed.success && parsed.data.show;
  } catch {
    return false;
  }
}

/** Persist the first-session dismissal: a person-level receipt, no request id. */
export async function dismissBothRolesSessionPrompt(getToken: TokenSource): Promise<void> {
  const token = await getToken();
  const response = await fetch(BOTH_ROLES_PROMPT_DISMISS_PATH, {
    method: "POST",
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" },
    body: JSON.stringify({ trigger: "first_session" }),
  });
  if (!response.ok) throw new Error("Dismissal was not acknowledged.");
  const parsed = bothRolesPromptDismissResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Dismissal acknowledgement was invalid.");
}
