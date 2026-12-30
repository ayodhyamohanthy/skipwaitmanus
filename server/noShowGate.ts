// NO-SHOW-ban (D-1141): the one place that decides whether the no-show ladder is live.
//
// The owner's rule is that merging code and switching a permanent ban on are two different events.
// A no-show report suspends a real person immediately and bans them for good if it is upheld.
// NO_SHOW_BAN_ENABLED is "true" in wrangler.jsonc; false is the one-line rollback.
//
// Everything that can enforce reads this function and nothing else reads the variable: the routes
// (server/noShowRoutes.ts registers nothing when this is false), the admin Resolve/Dismiss decision
// (server/_core/index.ts passes the decision only when this is true) and the lapse job. The warning a
// person reads travels to the client on the session query (`me` in server/routers.ts), from this same
// read, so the copy and the rule cannot disagree - and there is no build-time key to keep in step.
//
// Absent means off: only the exact string "true" enables it.
export const noShowBanEnabled = (): boolean => process.env.NO_SHOW_BAN_ENABLED === "true";
