type PrivateReferralJob = {
  title?: string | null;
  description?: string | null;
  isPrivateReferral?: boolean | null;
};

/** Exact legacy witnesses remain private even before the explicit bit is backfilled. */
export function isPrivateReferralJob(row: PrivateReferralJob): boolean {
  return row.isPrivateReferral === true
    || row.title === "Role from shared job link"
    || row.description === "Private referral request routed from a Target Role URL."
    || row.description === "Private referral request to this company, with no specific job selected.";
}

/** Keep internal display/privacy metadata out of public job payloads. Does not authorize publication. */
export function omitPrivateReferralFields<T extends object>(row: T): Omit<T, "referralRoleTitle" | "isPrivateReferral"> {
  const publicRow = { ...row };
  Reflect.deleteProperty(publicRow, "referralRoleTitle");
  Reflect.deleteProperty(publicRow, "isPrivateReferral");
  return publicRow;
}
