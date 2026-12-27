// PERF-phone-budget-2500-next: the switch flag lives apart from the feedback copy deck, so the app shell's
// menus do not pull shared/feedback.ts (and its Zod schema and copy) into every signed-in route graph.
/** D-472/D-497: on since FEEDBACK-release; false is the rollback. The modal triggers, routes and admin inbox follow it. */
export const GIVE_FEEDBACK_ENABLED = true;
