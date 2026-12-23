// D-406 (owner, Nov 25 2026): anyone signs in by entering an email and getting one SkipWait email with a
// six-digit code and a one-click link. The link carries the email and code in the URL fragment, which never
// reaches the server, logs or a Referer header; /sign-in reads it and spends the code only on a button click,
// so a mail scanner that opens the link spends nothing. Packet: docs/plans/AUTH-email-link-code.md.
import { z } from "zod";
import { safeSignInReturnTo } from "./authReturnTo";

/** AUTH-email-link-release switch (D-223). Server and client read this one value. */
export const EMAIL_SIGN_IN_LINK_ENABLED = true;

/** Which verify endpoint the link finishes on: "s" seeker email code, "r" referrer work-email code. */
export type EmailLinkPlane = "s" | "r";

export type EmailSignInLink = { readonly email: string; readonly code: string; readonly plane: EmailLinkPlane };
/** D-1101: the link may carry the same-site page that asked for sign-in, in the query only. */
export type EmailSignInLinkInput = EmailSignInLink & { readonly returnTo?: string };

/** The fragment marker that tells /sign-in this is an emailed link. */
export const EMAIL_LINK_MARKER = "email-link";

export const EMAIL_LINK_VERIFY_PATH: Readonly<Record<EmailLinkPlane, string>> = {
  s: "/api/auth/workos/email-code/verify",
  r: "/api/auth/otp/verify",
};

const linkSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/),
  code: z.string().regex(/^\d{6}$/),
  plane: z.enum(["s", "r"]),
}).strict();

/**
 * The link put in the email: `<origin>/sign-in[?returnTo=<encoded>]#email-link&e=<email>&c=<code>&p=<plane>`.
 * D-1101: an optional same-site returnTo (validated here too, so an unsafe value is never put in the link) rides
 * in the query; the fragment still carries only the email, code and plane. Without one the link is unchanged.
 */
export function emailSignInLink(origin: string, link: EmailSignInLinkInput): string {
  const parsed = linkSchema.parse({ email: link.email, code: link.code, plane: link.plane });
  const params = new URLSearchParams({ e: parsed.email, c: parsed.code, p: parsed.plane });
  const base = origin.replace(/\/+$/, "");
  const returnTo = safeSignInReturnTo(link.returnTo, base);
  const query = returnTo ? `?${new URLSearchParams({ returnTo })}` : "";
  return `${base}/sign-in${query}#${EMAIL_LINK_MARKER}&${params.toString()}`;
}

/** Reads a `location.hash`; null unless it is a well-formed emailed link. */
export function parseEmailSignInHash(hash: string): EmailSignInLink | null {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  if (body !== EMAIL_LINK_MARKER && !body.startsWith(`${EMAIL_LINK_MARKER}&`)) return null;
  const params = new URLSearchParams(body.slice(EMAIL_LINK_MARKER.length + 1));
  const result = linkSchema.safeParse({ email: params.get("e") ?? "", code: params.get("c") ?? "", plane: params.get("p") ?? "" });
  return result.success ? result.data : null;
}

/**
 * D-494 switch (owner's explicit say-so on the login rule): email + password from the second sign-in for
 * seekers and referrers, with the work email re-checked in the background. Source constant only; released
 * by AUTH-password-everyone-release; setting it back to false is the rollback.
 */
export const PASSWORD_EVERYONE_ENABLED = true;
export const REFERRER_PASSWORD_SAVE_PATH = "/api/auth/password/referrer/save";
export const REFERRER_PASSWORD_SIGN_IN_PATH = "/api/auth/password/referrer/sign-in";
export const SEEKER_PASSWORD_SAVE_PATH = "/api/auth/password/seeker/save";
/** D-494: the stale password session's "Confirm you still work at <Company>" action and its one-click link. */
export const REFERRER_WORK_EMAIL_RENEWAL_PATH = "/api/referrer/work-email/renewal";
export const REFERRER_WORK_EMAIL_RENEWAL_SEND_PATH = "/api/referrer/work-email/renewal/send";

const passwordEveryoneEmailSchema = z.string().trim().toLowerCase().max(320).email();
const passwordEveryonePasswordSchema = z.string().min(1).max(256);
const passwordEveryoneReturnToSchema = z.string().max(2048).optional();

/** A referrer saves a password only from a session that just proved the work email by code. */
export const referrerPasswordSaveRequestSchema = z.strictObject({ password: passwordEveryonePasswordSchema });
export type ReferrerPasswordSaveRequest = z.infer<typeof referrerPasswordSaveRequestSchema>;
export const referrerPasswordSaveSuccessSchema = z.strictObject({ ok: z.literal(true) });

/** A seeker saves a password only from a session that just proved the personal email by code. */
export const seekerPasswordSaveRequestSchema = z.strictObject({ password: passwordEveryonePasswordSchema });
export type SeekerPasswordSaveRequest = z.infer<typeof seekerPasswordSaveRequestSchema>;
export const seekerPasswordSaveSuccessSchema = z.strictObject({ ok: z.literal(true) });

/** A returning referrer signs in with the work email and password; the username stays the work email. */
export const referrerPasswordSignInRequestSchema = z.strictObject({
  email: passwordEveryoneEmailSchema,
  password: passwordEveryonePasswordSchema,
  returnTo: passwordEveryoneReturnToSchema,
});
export type ReferrerPasswordSignInRequest = z.infer<typeof referrerPasswordSignInRequestSchema>;
