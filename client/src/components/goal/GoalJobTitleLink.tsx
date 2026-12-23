// A job's title as the link to its original posting (owner, Dec 17 2026, issue 3031, see
// docs/DECISIONS.md): "Ask for a referral" is the one action button on a job row, and the title
// opens the posting in a new tab. Opening it fetches nothing on SkipWait's side (no description
// read). A URL that is not a plain http(s) link without credentials gets no link: the title stays
// text and no URL is invented.
import { useId } from "react";

// SCORECARD-a11y-tap (21 Dec 2026): on a phone the title is a tap target, not just text - it was an 18px
// line, which axe flags as a serious target-size violation on /jobs. It keeps the inline look and gains a
// 44px touch height there; from 1024px it stays a plain inline link.
const TITLE_LINK = "underline-offset-[3px] decoration-g-control-edge hover:underline focus-visible:underline [overflow-wrap:anywhere] max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center";

/** The posting URL when it is a parseable http(s) link without credentials, otherwise null. */
export function postingHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * The title text; a link to the original posting when the URL is safe. Put it inside the row's heading. The link's
 * name is the visible title alone, so the heading keeps the job's name; where it goes is its description.
 */
export function GoalJobTitleLink({ title, companyName, applyUrl }: { title: string; companyName?: string | null; applyUrl: string | null | undefined }) {
  const descriptionId = useId();
  const href = postingHref(applyUrl);
  if (!href) return <>{title}</>;
  return <>
    <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={descriptionId} className={TITLE_LINK}>{title}</a>
    <span id={descriptionId} hidden>{`Original posting${companyName ? ` at ${companyName}` : ""}, opens in a new tab`}</span>
  </>;
}
