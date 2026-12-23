import { z } from "zod";

/** GET /api/skippie/access (SKIPPY-surface, D-540): whether the signed-in account can use seeker Skippy today. */
export const skippyAccessSchema = z.strictObject({ available: z.boolean() });
export type SkippyAccess = z.infer<typeof skippyAccessSchema>;
