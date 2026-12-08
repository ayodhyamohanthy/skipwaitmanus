import { z } from "zod";

/** D-476: contracts + UI switch starts off until DM-KIT-release captures and verifies it. */
export const REFERRER_DM_KIT_ENABLED = false;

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
  readonly id: "dm_reply" | "bio_line" | "signature_status";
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
  ] as const;
}

/**
 * Pure deterministic local 13x13 visual matrix for SVG badge cards (zero network/external QR API calls).
 */
export function buildLocalQrMatrix(seed: string): readonly (readonly boolean[])[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const size = 13;
  const grid: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        grid[r0 + r][c0 + c] =
          r === 0 || r === 3 || c === 0 || c === 3 || (r >= 1 && r <= 2 && c >= 1 && c <= 2);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 4);
  drawFinder(size - 4, 0);

  let state = hash >>> 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if ((r < 5 && c < 5) || (r < 5 && c >= size - 5) || (r >= size - 5 && c < 5)) continue;
      state = (state * 1664525 + 1013904223) >>> 0;
      grid[r][c] = (state & 1) === 1;
    }
  }
  return grid;
}
