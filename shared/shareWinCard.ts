// Seeker win card (owner-approved Oct 21, flag VITE_SHARE_WIN_CARD, on in production in deploy-pages.yml). Copy is verbatim from
// design/goal-ui/content.json "shareWin" (sync pinned in shareWinCard.test.ts).
// PRIVACY BY TYPE: the builders accept only a role title, a company name and a status. There is no field
// through which a referrer's name, id or message could reach the card, and nothing here posts anywhere.
export const SHARE_WIN_COPY = {
  heading: "Share the win?",
  intro: "Your referral request was accepted at {company}. Tell people if you want to – it is always your choice.",
  badgeAccepted: "Accepted",
  badgeReferred: "Referred",
  quote: "Someone who works there is vouching for me. Asked through skipwait.me – my name stayed private until they said yes.",
  footer: "skipwait.me · A warmer way in",
  copyText: "Copy card as text",
  copyLinkedIn: "Copy for LinkedIn",
  copied: "Copied.",
  note: "Nothing posts itself. The card never names your referrer – their help stays between you two unless they say otherwise.",
  linkNote: "Copying makes a link that shows only the company and that your request was accepted. Turn it off any time.",
  copyLink: "Copy link",
  linkOn: "Link on",
  turnOffLink: "Turn off link",
  linkTurnedOff: "Link turned off. Anyone opening it now sees a private link.",
} as const;

export type WinCardInput = { roleTitle: string | null | undefined; companyName: string; status: string };

/** Accepted until the referrer has actually referred; every later step reads as Referred. */
export function winBadge(status: string): string {
  return status === "approved" ? SHARE_WIN_COPY.badgeAccepted : SHARE_WIN_COPY.badgeReferred;
}

export function winIntro(companyName: string): string {
  return SHARE_WIN_COPY.intro.replace("{company}", companyName);
}

function lines(input: WinCardInput): string[] {
  const role = input.roleTitle?.trim();
  return [winBadge(input.status), ...(role ? [role] : []), input.companyName, "", SHARE_WIN_COPY.quote, SHARE_WIN_COPY.footer];
}

/** Plain card text for any app. */
export function winCardText(input: WinCardInput): string { return lines(input).join("\n"); }

/** Same card plus a link, for pasting into a LinkedIn post: the seeker's own share link when they have one, else the site. */
export function winCardLinkedIn(input: WinCardInput, shareUrl?: string | null): string {
  const link = shareUrl?.trim() || "https://skipwait.me";
  return `${lines(input).join("\n")}\n${link}`;
}
