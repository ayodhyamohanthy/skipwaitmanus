// Build-time client flag (D-097): the referrer impact card is on (VITE_SHARE_IMPACT_CARD "true" in deploy-pages.yml; false is the rollback). Server twin:
// SHARE_IMPACT_CARD_ENABLED gates GET /api/referrer/impact-card (server/impactCard.ts).
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
export const SHARE_IMPACT_CARD = env.VITE_SHARE_IMPACT_CARD === "true";
// Build-time client flag (D-097): the seeker win card is on (VITE_SHARE_WIN_CARD "true" in deploy-pages.yml; false is the rollback). No server twin: the card is built from
// the role, company and status the seeker already sees on their own ask.
export const SHARE_WIN_CARD = env.VITE_SHARE_WIN_CARD === "true";
