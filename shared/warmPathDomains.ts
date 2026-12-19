// WARM-ui (D-475): the seeker's own employer is left out of their warm paths. The page asks once for every verified
// work-email domain of the signed-in canonical person (domains only, never an address) and matches in the browser.
import { z } from "zod";

export const WARM_OWN_DOMAINS_PATH = "/api/account/own-employer-domains";

export const warmOwnDomainsResponseSchema = z.strictObject({
  domains: z.array(z.string().min(3).max(253)).max(100),
});
export type WarmOwnDomainsResponse = z.infer<typeof warmOwnDomainsResponseSchema>;
