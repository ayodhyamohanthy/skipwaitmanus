import { z } from "zod";

/** D-476: ships on after PITCH-release proof; setting false is the rollback. */
export const PITCH_BUILDER_ENABLED = true;

const MAX_SLOT_LEN = 300;
const CONTROL_OR_HTML_TAG = /<(?:!|\?|\/?[A-Za-z])|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const slotTextSchema = (min = 0) =>
  z
    .string()
    .trim()
    .min(min)
    .max(MAX_SLOT_LEN)
    .refine(value => !CONTROL_OR_HTML_TAG.test(value), "Use plain text without HTML tags or control characters");

export const pitchBuilderInputSchema = z.strictObject({
  shippedWork: slotTextSchema(0),
  measurableImpact: slotTextSchema(0),
  whyThisTeam: slotTextSchema(0),
  companyName: z.string().trim().max(120).optional(),
  roleTitle: z.string().trim().max(120).optional(),
});

export type PitchBuilderInput = z.infer<typeof pitchBuilderInputSchema>;

export interface PitchToneWarning {
  readonly code: "formal_pleading" | "desperate_generic" | "past_rejection";
  readonly suggestion: string;
}

export interface PitchReadiness {
  readonly score: 0 | 1 | 2 | 3;
  readonly maxScore: 3;
  readonly hasLength: boolean;
  readonly hasConcreteScope: boolean;
  readonly isDignified: boolean;
  readonly warnings: readonly PitchToneWarning[];
}

const TONE_RULES: readonly { readonly code: PitchToneWarning["code"]; readonly regex: RegExp; readonly suggestion: string }[] = [
  {
    code: "formal_pleading",
    regex: /\b(please\s+sir|dear\s+sir|dear\s+ma'?am|humbly\s+request|begging|kindly\s+do\s+the\s+needful)\b/i,
    suggestion: "Replace formal pleading with calm peer-level language about what you have built.",
  },
  {
    code: "desperate_generic",
    regex: /\b(desperate|desperately|any\s+role|any\s+opening|anything\s+available)\b/i,
    suggestion: "Name the exact role and problem space rather than asking for any open position.",
  },
  {
    code: "past_rejection",
    regex: /\b(unemployed\s+for|rejected\s+everywhere|nobody\s+is\s+replying)\b/i,
    suggestion: "Lead with shipped engineering or product impact instead of past rejections.",
  },
];

/**
 * Deterministically evaluates peer-level readiness (`0..3`) and detects begging/pleading
 * phrasing without modifying the candidate's own words unless they tap insert.
 */
export function evaluatePitchReadiness({
  note,
  shippedWork = "",
}: {
  note: string;
  shippedWork?: string;
}): PitchReadiness {
  const trimmed = note.trim();
  const warnings = TONE_RULES.filter(rule => rule.regex.test(trimmed)).map(({ code, suggestion }) => ({
    code,
    suggestion,
  }));
  const hasLength = trimmed.length >= 50;
  const hasConcreteScope = /\d/.test(trimmed) || shippedWork.trim().length > 10;
  const isDignified = trimmed.length > 0 && warnings.length === 0;
  const score = [hasLength, hasConcreteScope, isDignified].filter(Boolean).length as 0 | 1 | 2 | 3;
  return {
    score,
    maxScore: 3,
    hasLength,
    hasConcreteScope,
    isDignified,
    warnings,
  };
}

/**
 * Composes a calm, factual 3-sentence peer brief from user-entered slots without promising outcomes.
 */
export function composePeerPitch(raw: PitchBuilderInput): string {
  const input = pitchBuilderInputSchema.parse(raw);
  const role = input.roleTitle || "this role";
  const company = input.companyName || "your team";
  const shippedClause = input.shippedWork
    ? `I have built and shipped ${input.shippedWork}`
    : `I have hands-on production experience aligned with ${role}`;
  const impactClause = input.measurableImpact ? `, delivering ${input.measurableImpact}.` : ".";
  const teamClause = input.whyThisTeam
    ? ` ${input.whyThisTeam}`
    : ` My recent work maps closely to ${company}'s stack, and I would value your perspective on whether a referral makes sense.`;
  return `${shippedClause}${impactClause}${teamClause}`;
}
