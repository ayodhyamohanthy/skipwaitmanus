// A share-card URL whose token cannot be a real token (same shape check the API
// uses: 16-64 letters, digits or dashes) must answer 404, not the SPA's 200.
// Well-formed tokens render the app, which asks the API and shows the
// unavailable state itself, and carry the company the card names in their
// preview metadata (SHARE-unfurl-company, #97). No API call is made for a
// malformed token, so no view is recorded twice.
import { SHARE_CARD_TOKEN_PATTERN } from "../../shared/inviteUnfurl";
import { createInviteUnfurlPage, type InviteUnfurlPageContext } from "../../shared/inviteUnfurlPage";

export function isWellFormedShareToken(value: string): boolean {
  return SHARE_CARD_TOKEN_PATTERN.test(value);
}

type ShareCardEnv = { ASSETS?: { fetch(input: Request | URL | string, init?: RequestInit): Promise<Response> } };

/** The preloaded bare shell (token-share-card.html): no token or link data of its own. */
async function tokenShell(context: InviteUnfurlPageContext): Promise<Response> {
  // PERF-tokenised-entry: a well-formed token still renders the app, from its own preloaded bare
  // shell instead of the landing fallback.
  const shell = context.env?.ASSETS && context.request
    ? await context.env.ASSETS.fetch(new URL("/token-share-card", context.request.url)).catch(() => null)
    : null;
  if (shell?.ok) return shell;
  return context.next();
}

const unfurlShareCard = createInviteUnfurlPage("share");

export const onRequest: PagesFunction<ShareCardEnv> = async context => {
  const token = String(context.params.token ?? "");
  if (isWellFormedShareToken(token)) {
    // The unfurl page hydrates the shell's head with the card's company, and falls back to the
    // plain token shell when the metadata read fails, so a visitor always gets the app.
    return unfurlShareCard({ ...context, next: () => tokenShell(context) });
  }
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(response.body, { status: 404, headers });
};
