import { z } from "zod";
import { encodeQrMatrix, type QrMatrix } from "./qrCode";
import { buildReferrerShareNote } from "./referrerShareNote";

export { REFERRER_DM_KIT_ENABLED } from "./referrerDmKitFlag";

export const dmKitInputSchema = z.strictObject({
  companyName: z.string().trim().min(1).max(120),
  personalUrl: z
    .string()
    .trim()
    .url()
    .refine(url => {
      try {
        const parsed = new URL(url);
        return (
          parsed.protocol === "https:" &&
          parsed.hostname === "skipwait.me" &&
          parsed.port === "" &&
          parsed.username === "" &&
          parsed.password === "" &&
          parsed.search === "" &&
          parsed.hash === "" &&
          /^\/(?:refer|r|fast)\/[A-Za-z0-9/_-]+$/.test(parsed.pathname)
        );
      } catch {
        return false;
      }
    }, "Use a valid https://skipwait.me referral link"),
});

export type DmKitInput = z.infer<typeof dmKitInputSchema>;

export interface DmKitSnippet {
  readonly id: "share_post" | "dm_reply" | "bio_line" | "signature_status";
  readonly title: string;
  readonly tag: string;
  readonly text: string;
}

/**
 * Generates three D-055 / D-180 compliant referrer distribution snippets bound to
 * the employee's real verified SkipWait link.
 */
export function buildReferrerDmSnippets(input: DmKitInput): readonly DmKitSnippet[] {
  const valid = dmKitInputSchema.parse(input);
  return [
    {
      id: "dm_reply",
      title: "Polite LinkedIn / WhatsApp DM Auto-Reply",
      tag: "Structured referral requests",
      text: `Happy to take a look! So nothing gets buried in messages, share the ${valid.companyName} job link and two lines on your fit here (always free to review, identity stays private until I accept): ${valid.personalUrl}`,
    },
    {
      id: "bio_line",
      title: "LinkedIn Bio / Featured One-Liner",
      tag: "Zero cold-DM overload",
      text: `Referring peers at ${valid.companyName} through my company's process — send a job link and brief fit summary here: ${valid.personalUrl}`,
    },
    {
      id: "signature_status",
      title: "Email Signature & Community Status",
      tag: "Direct insider door",
      text: `Open to reviewing referral requests at ${valid.companyName} via SkipWait: ${valid.personalUrl}`,
    },
    buildReferrerShareNote({ companyName: valid.companyName, personalUrl: valid.personalUrl }),
  ] as const;
}

/**
 * A real, scannable QR code (ISO/IEC 18004, level M) for the referrer's validated
 * SkipWait link, encoded on the device: no QR service ever sees the link. Throws
 * when the link is not a canonical referral link or is too long to encode.
 */
export function buildReferralLinkQr(personalUrl: string): QrMatrix {
  return encodeQrMatrix(dmKitInputSchema.shape.personalUrl.parse(personalUrl));
}
