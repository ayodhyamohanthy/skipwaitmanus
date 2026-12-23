// NO-SHOW-ban (D-1141): whether the no-show warning is shown before a person commits.
//
// This is a mirror, not a switch: the rule itself lives behind the server's NO_SHOW_BAN_ENABLED
// (server/noShowGate.ts), and the server registers no no-show endpoint while that is off. This key
// only decides whether the warning copy renders, and the release contract
// (server/configContract.test.ts) keeps the two in step so a build cannot warn about a consequence
// the server does not enforce, or enforce one the person was never warned about.
export const NO_SHOW_BAN_CLIENT = import.meta.env.VITE_NO_SHOW_BAN === "true";
