import { z } from "zod";

/** D-476: the UI release owns activation after versioned D-057 employment proof. */
export const PAY_FORWARD_INSIDER_ENABLED = false;
export const PAY_FORWARD_INSIDER_PATH = "/api/account/pay-forward-insider";

export const payForwardInsiderQuerySchema = z.strictObject({
  requestId: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number)
    .pipe(z.number().int().positive().max(2_147_483_647)),
});
export type PayForwardInsiderQuery = z.infer<typeof payForwardInsiderQuerySchema>;

/** An invitation to verify, never verification, identity access or a public milestone. */
export const payForwardInsiderResponseSchema = z.strictObject({ eligible: z.boolean() });
export type PayForwardInsiderResponse = z.infer<typeof payForwardInsiderResponseSchema>;
