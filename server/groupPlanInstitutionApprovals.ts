/**
 * GROUP-qa gap 3 (D-413 (4)(a)): the admin institution-approval store behind the production
 * Group Plan quote witness. The institution-only 10% applies only to an institution an
 * administrator approves, never to an individual buyer and never from buyer input or email
 * domain. One row per (site, environment, buyer canonical person); an administrator approves
 * or revokes it through the admin review route, and the quote witness reads that decision.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import { groupPlanEnvironmentSchema, groupPlanSiteSchema } from "../shared/groupPlanStates";
import type { GroupPlanDb } from "./groupPlanStore";

export const groupInstitutionApprovalInputSchema = z.strictObject({
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  buyerCanonicalPersonId: z.number().int().positive().safe(),
  action: z.enum(["approve", "revoke"]),
  note: z.string().trim().max(500).nullable().optional(),
}).readonly();
export type GroupInstitutionApprovalInput = z.infer<typeof groupInstitutionApprovalInputSchema>;

export type GroupInstitutionApprovalDecision = { readonly status: "approved" | "revoked" };

export interface GroupInstitutionApprovalStore {
  /** True only while the administrator's latest decision for this buyer is `approved`. */
  isApproved(input: { site: string; environment: "test" | "live"; buyerCanonicalPersonId: number }): Promise<boolean>;
  decide(input: GroupInstitutionApprovalInput & { actorUserId: number; now: Date }): Promise<GroupInstitutionApprovalDecision>;
}

export function createGroupInstitutionApprovalStore(db: GroupPlanDb): GroupInstitutionApprovalStore {
  return {
    async isApproved({ site, environment, buyerCanonicalPersonId }) {
      const [rows] = await db.execute(sql`
        SELECT \`status\` FROM groupInstitutionApprovals
        WHERE \`site\` = ${site} AND \`environment\` = ${environment}
          AND \`buyerCanonicalPersonId\` = ${buyerCanonicalPersonId}
        LIMIT 1
      `);
      const row = (rows as unknown as Array<{ status?: string }>)[0];
      return row?.status === "approved";
    },
    async decide(input) {
      const status = input.action === "approve" ? "approved" : "revoked";
      await db.execute(sql`
        INSERT INTO groupInstitutionApprovals
          (\`site\`, \`environment\`, \`buyerCanonicalPersonId\`, \`status\`, \`approvedByUserId\`, \`note\`, \`approvedAt\`, \`updatedAt\`)
        VALUES
          (${input.site}, ${input.environment}, ${input.buyerCanonicalPersonId}, ${status}, ${input.actorUserId}, ${input.note ?? null}, ${input.now}, ${input.now})
        ON DUPLICATE KEY UPDATE
          \`status\` = VALUES(\`status\`), \`approvedByUserId\` = VALUES(\`approvedByUserId\`),
          \`note\` = VALUES(\`note\`), \`updatedAt\` = VALUES(\`updatedAt\`)
      `);
      return { status };
    },
  };
}
