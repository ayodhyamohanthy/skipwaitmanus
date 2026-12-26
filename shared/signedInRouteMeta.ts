// PERF-phone-budget-2500-next: the head metadata of the signed-in referrer routes lives here so those pages
// and shared/publicRoutes.ts share one source without pulling the public route registry (every public page)
// into the signed-in route graphs.
export const QUEUE_ROUTE_META = Object.freeze({
  route: "/queue",
  title: "Referral queue",
  description: "Review private referral requests for your company: read the role, the note and the resume, then accept or pass privately. Names stay hidden until you accept.",
});

export const REFERRER_HOME_ROUTE_META = Object.freeze({
  route: "/referrer-home",
  title: "Referrer home",
  description: "Your referral requests waiting for review, your monthly capacity and your private record. Verified employees choose who to help; referrers are never paid.",
});

export const EXPLORE_ROUTE_META = Object.freeze({
  route: "/explore",
  title: "Explore companies",
  description: "Request a referral at skipwait.me, Wipro, Neutrinos, TCS, and Merkle.",
});
