// Goal-UI navigation (D-070, D-071): Find, Referrals offered, My referrals,
// Inbox for everyone, plus Referral queue for a verified referrer. Impact is
// NOT a nav item: the approved comp reaches it from a quiet link in the queue
// header (D-077(2)). D-180: the user-facing unit is a referral; the id stays
// `asks` and the href stays /requests. WALL-front (D-568 (3)(d), D-569): the
// public wall of referrals verified employees offer is "Referrals offered".
import { Bell, Bot, Inbox, LayoutGrid, Megaphone, MessagesSquare, Radar, Search, Send, Share2, Users, type LucideIcon } from "lucide-react";

export type GoalNavId = "find" | "wall" | "asks" | "alerts" | "queue" | "inbox";
export type GoalNavItem = { id: GoalNavId; label: string; railLabel: string; icon: LucideIcon; href: string };

export const GOAL_NAV: Record<GoalNavId, GoalNavItem> = {
  find: { id: "find", label: "Find a referral", railLabel: "Find", icon: Search, href: "/explore" },
  wall: { id: "wall", label: "Referrals offered", railLabel: "Referrals offered", icon: Megaphone, href: "/wall" },
  asks: { id: "asks", label: "My referrals", railLabel: "My referrals", icon: LayoutGrid, href: "/requests" },
  alerts: { id: "alerts", label: "Alerts", railLabel: "Alerts", icon: Bell, href: "/alerts" },
  queue: { id: "queue", label: "Referral queue", railLabel: "Queue", icon: Inbox, href: "/queue" },
  inbox: { id: "inbox", label: "Inbox", railLabel: "Inbox", icon: MessagesSquare, href: "/inbox" },
};

/** Desktop 240px labeled sidebar companions (D-477). */
export const GOAL_SIDEBAR_EXTRAS = {
  ask: { label: "Ask", icon: Send, href: "/ask" },
  refer: { label: "Refer", icon: Users, verifiedHref: "/referrer-home" },
  radar: { label: "My radar", icon: Radar, href: "/radar" },
  warmPaths: { label: "Warm Paths", icon: Share2, href: "/warm-paths" },
  agents: { label: "Agents", icon: Bot, href: "/agents" },
} as const;

/**
 * DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026: "design this for trending
 * everyday using app like linkedin mobile app"). Alerts sits in the middle of the bar,
 * both variants, because the thing that brings a person back belongs where a thumb
 * reaches and not at the edge: LinkedIn puts notifications in the centre for the same
 * reason. Before this, `/alerts` was not in the navigation at all, so a working alert
 * feed could only be found by knowing the URL. The seeker bar therefore grows to five
 * items and the referral queue stays referrer-only. Do not restore the four-item order:
 * `nav.test.ts` pins the centre position with this reason.
 */
export function goalNavFor(verifiedReferrer: boolean): GoalNavItem[] {
  // The phone bar renders these items and then appends the More menu (GoalShell), so the bar is
  // four nav slots plus More at 390px. Six slots gave each item about 65px, which a
  // 17-character label cannot hold, so "Referrals offered" lives in More rather than clipping.
  // Nothing disappears without a way to reach it: /wall is a More link.
  return verifiedReferrer
    ? [GOAL_NAV.find, GOAL_NAV.asks, GOAL_NAV.alerts, GOAL_NAV.queue]
    : [GOAL_NAV.find, GOAL_NAV.asks, GOAL_NAV.alerts, GOAL_NAV.inbox];
}
