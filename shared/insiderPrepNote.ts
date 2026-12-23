import { z } from "zod";

/** D-476: ships on after PREP-ui-release proof; setting false is the rollback. */
export const INSIDER_PREP_NOTE_ENABLED = true;
export const INSIDER_PREP_NOTE_PATH = "/api/company-referrals/:requestId/prep-note";
export const INSIDER_PREP_NOTE_REMINDER = "Share general interview structure only, never confidential questions or internal docs.";
export const INSIDER_PREP_NOTE_PROMPTS = {
  firstScreenFocus: "What our first screen focuses on",
  highlight: "One thing to highlight from your background",
  publicResourceUrl: "Public prep resource / team blog link (optional)",
} as const;

const plainText = z.string().trim().min(1).max(600)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    && !/<\/?[a-z][^>]*>/i.test(value), "Use plain text, not markup or control characters.");
const publicResource = z.string().trim().max(600).url().refine(value => {
  if (/[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      && url.hostname.includes(".") && !/^[\d.]+$/.test(url.hostname)
      && !url.hostname.includes(":") && !/\.(localhost|local|internal)$/i.test(url.hostname);
  } catch { return false; }
}, "Use an HTTPS link to a public resource, without sign-in details.");

export const insiderPrepNoteRequestSchema = z.strictObject({
  firstScreenFocus: plainText,
  highlight: plainText,
  publicResourceUrl: publicResource.nullable().default(null),
  confidentialityConfirmed: z.literal(true),
});
export type InsiderPrepNoteInput = z.infer<typeof insiderPrepNoteRequestSchema>;

export const insiderPrepNoteParamsSchema = z.strictObject({
  requestId: z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().positive().max(2_147_483_647)),
});
export const insiderPrepNoteQuerySchema = z.strictObject({});
export const insiderPrepNoteMessageSchema = z.strictObject({
  messageId: z.number().int().positive(),
  body: z.string().min(1).max(3_000),
});
export const insiderPrepNoteReadSchema = z.strictObject({ note: insiderPrepNoteMessageSchema.nullable() });
export const insiderPrepNoteSendSchema = z.strictObject({ note: insiderPrepNoteMessageSchema, replayed: z.boolean() });
export type InsiderPrepNoteRead = z.infer<typeof insiderPrepNoteReadSchema>;
export type InsiderPrepNoteSend = z.infer<typeof insiderPrepNoteSendSchema>;

/** Ordinary conversation clients can display this unchanged; never store HTML or hidden JSON. */
export function renderInsiderPrepNote(input: InsiderPrepNoteInput): string {
  const note = insiderPrepNoteRequestSchema.parse(input);
  return [
    "Interview prep from your referrer",
    `${INSIDER_PREP_NOTE_PROMPTS.firstScreenFocus}:\n${note.firstScreenFocus}`,
    `${INSIDER_PREP_NOTE_PROMPTS.highlight}:\n${note.highlight}`,
    ...(note.publicResourceUrl ? [`Public prep resource:\n${note.publicResourceUrl}`] : []),
    "General guidance only. Interview questions and outcomes are not guaranteed.",
  ].join("\n\n");
}
