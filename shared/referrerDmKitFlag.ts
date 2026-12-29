/** D-476: contracts + UI switch. On by DM-KIT-release (D-538, owner: turn on what is built); rollback is false.
 * PERF-phone-budget-2500-next: kept in its own tiny module so a page that only reads the switch
 * (GoalReferrerHome) does not statically pull the DM kit contracts and the QR encoder (lazy panel only). */
export const REFERRER_DM_KIT_ENABLED = true;
