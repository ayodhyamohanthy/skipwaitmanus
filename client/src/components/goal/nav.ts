// Goal-UI navigation (D-070, D-071): Find, Referrals offered, My referrals,
// Inbox for everyone, plus Referral queue for a verified referrer. Impact is
// NOT a nav item: the approved comp reaches it from a quiet link in the queue
// header (D-077(2)). D-180: the user-facing unit is a referral; the id stays
// `asks` and the href stays /requests. WALL-front (D-568 (3)(d), D-569): the
// public wall of referrals verified employees offer is "Referrals offered".
import { Bot, Inbox, LayoutGrid, Megaphone, MessagesSquare, Radar, Search, Send, Share2, Users, type LucideIcon } from "lucide-react";

export type GoalNavId = "find" | "wall" | "asks" | "queue" | "inbox";
export type GoalNavItem = { id: GoalNavId; label: string; railLabel: string; icon: LucideIcon; href: string };

export const GOAL_NAV: Record<GoalNavId, GoalNavItem> = {
  find: { id: "find", label: "Find a referral", railLabel: "Find", icon: Search, href: "/explore" },
  wall: { id: "wall", label: "Referrals offered", railLabel: "Referrals offered", icon: Megaphone, href: "/wall" },
  asks: { id: "asks", label: "My referrals", railLabel: "My referrals", icon: LayoutGrid, href: "/requests" },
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

export function goalNavFor(verifiedReferrer: boolean): GoalNavItem[] {
  return verifiedReferrer
    ? [GOAL_NAV.find, GOAL_NAV.wall, GOAL_NAV.asks, GOAL_NAV.queue, GOAL_NAV.inbox]
    : [GOAL_NAV.find, GOAL_NAV.wall, GOAL_NAV.asks, GOAL_NAV.inbox];
}
