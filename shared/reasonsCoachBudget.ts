import { z } from "zod";

const UINT64_MAX = BigInt("18446744073709551615");
const MILLION = BigInt(1_000_000);
export const reasonsCoachDigestSchema = z.string().length(64).regex(/^[a-f0-9]{64}$/);
export const reasonsCoachTimeSchema = z.string().length(24).regex(/^[1-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
export const reasonsCoachMicrosSchema = z.string().refine(value => {
  if (!/^(0|[1-9][0-9]{0,19})$/.test(value) || value.length > 20) return false;
  const amount = BigInt(value);
  return amount <= UINT64_MAX && amount.toString() === value;
}, "Use canonical unsigned BIGINT micro-USD, never floating point or an unknown price");
export function parseReasonsCoachMicros(value: string): bigint {
  return BigInt(reasonsCoachMicrosSchema.parse(value));
}

export const reasonsCoachLiabilitySchema = z.strictObject({
  inputTokensMax: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  billableOutputTokensMax: z.number().int().min(240).max(Number.MAX_SAFE_INTEGER),
  inputMicrosPerMillion: reasonsCoachMicrosSchema,
  outputMicrosPerMillion: reasonsCoachMicrosSchema,
  fixedChargeMicros: reasonsCoachMicrosSchema,
});
export type ReasonsCoachLiability = z.infer<typeof reasonsCoachLiabilitySchema>;

/** Bounds must include serialized framing, overhead and hidden reasoning. No observed-usage discount. */
export function calculateReasonsCoachLiability(value: ReasonsCoachLiability): bigint {
  const bound = reasonsCoachLiabilitySchema.parse(value);
  const tokenCharge = BigInt(bound.inputTokensMax) * BigInt(bound.inputMicrosPerMillion)
    + BigInt(bound.billableOutputTokensMax) * BigInt(bound.outputMicrosPerMillion);
  const result = (tokenCharge + MILLION - BigInt(1)) / MILLION + BigInt(bound.fixedChargeMicros);
  if (result > UINT64_MAX) throw new RangeError("Coach maximum liability exceeds unsigned BIGINT");
  return result;
}
export function canReserveReasonsCoachLiability(consumed: string, reservation: string, ceiling: string): boolean {
  const spent = parseReasonsCoachMicros(consumed);
  const limit = parseReasonsCoachMicros(ceiling);
  const amount = parseReasonsCoachMicros(reservation);
  return spent <= limit && amount <= limit - spent;
}

const endpointSchema = z.string().max(2048).url().refine(value => {
  try {
    const url = new URL(value);
    // Azure's dated API version is configuration, not a credential-bearing query.
    return value === value.trim() && url.protocol === "https:" && !url.username && !url.password && !url.hash
      && (url.searchParams.size === 0 || (url.searchParams.size === 1 && url.searchParams.has("api-version")
        && /^\d{4}-\d{2}-\d{2}(?:-preview)?$/.test(url.searchParams.get("api-version") ?? "")));
  } catch { return false; }
}, "Use one credential-free HTTPS endpoint, with only an optional dated api-version");
export const reasonsCoachPolicySchema = reasonsCoachLiabilitySchema.extend({
  endpoint: endpointSchema,
  model: z.string().min(1).max(255).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/)
    .refine(value => value === value.trim() && value.toLowerCase() !== "auto", "Pin one model"),
  termsEvidenceRef: reasonsCoachDigestSchema,
  pricingEvidenceRef: reasonsCoachDigestSchema,
  tokenBoundEvidenceRef: reasonsCoachDigestSchema,
  freeEntitlementEvidenceRef: reasonsCoachDigestSchema.nullable(),
  evidenceExpiresAt: reasonsCoachTimeSchema,
}).superRefine((policy, ctx) => {
  let maximum: bigint;
  try {
    const { inputTokensMax, billableOutputTokensMax, inputMicrosPerMillion, outputMicrosPerMillion, fixedChargeMicros } = policy;
    maximum = calculateReasonsCoachLiability({ inputTokensMax, billableOutputTokensMax, inputMicrosPerMillion, outputMicrosPerMillion, fixedChargeMicros });
  } catch {
    ctx.addIssue({ code: "custom", message: "All billable liability must have a bounded known cost" });
    return;
  }
  if (maximum === BigInt(0) && policy.freeEntitlementEvidenceRef === null) {
    ctx.addIssue({ code: "custom", path: ["freeEntitlementEvidenceRef"], message: "Zero rates require verified free entitlement" });
  }
});
export type ReasonsCoachPolicy = z.infer<typeof reasonsCoachPolicySchema>;

// Exact migration/read-only validation input, not executable DDL or a startup seed.
// All identifiers/digests use binary ASCII; datetimes are application-sampled UTC.
const digestColumn = "char(64) CHARACTER SET ascii COLLATE ascii_bin";
const uuidColumn = "char(36) CHARACTER SET ascii COLLATE ascii_bin";
const principalColumn = "varchar(18) CHARACTER SET ascii COLLATE ascii_bin NOT NULL";
const amountColumn = "bigint unsigned NOT NULL DEFAULT 0";
const principalCheck = "REGEXP_LIKE(principal, '^(person|account):[1-9][0-9]{0,9}$', 'c') AND ASCII(RIGHT(principal, 1)) BETWEEN 48 AND 57 AND CAST(SUBSTRING_INDEX(principal, ':', -1) AS UNSIGNED) <= 2147483647";
type TableContract = {
  columns: Readonly<Record<string, string>>;
  indexes: readonly { name: string; columns: readonly string[]; unique: boolean }[];
  checks: Readonly<Record<string, string>>;
  foreignKeys: readonly { name: string; columns: readonly string[]; table: string; references: readonly string[]; onDelete: "RESTRICT"; onUpdate: "RESTRICT" }[];
};
export const REASONS_COACH_STORAGE = {
  version: 1, engine: "InnoDB", charset: "ascii", collation: "ascii_bin",
  tables: {
    reasonsCoachControl: {
      columns: {
        id: "tinyint unsigned NOT NULL", enabled: "tinyint unsigned NOT NULL DEFAULT 0",
        activePoolId: `${uuidColumn} NULL DEFAULT NULL`, policyRevision: "int unsigned NOT NULL DEFAULT 0",
        rootKeyCheck: `${digestColumn} NULL DEFAULT NULL`, highWaterAt: "datetime(3) NULL DEFAULT NULL",
      },
      indexes: [
        { name: "PRIMARY", columns: ["id"], unique: true },
        { name: "coach_control_pool_idx", columns: ["activePoolId"], unique: false },
      ],
      checks: {
        coach_control_singleton_ck: "id = 1",
        coach_control_enabled_ck: "enabled IN (0, 1)",
        coach_control_binding_ck: "(enabled = 0 AND activePoolId IS NULL AND policyRevision = 0 AND rootKeyCheck IS NULL AND highWaterAt IS NULL) OR (activePoolId IS NOT NULL AND policyRevision > 0 AND rootKeyCheck IS NOT NULL AND highWaterAt IS NOT NULL)",
      },
      foreignKeys: [{ name: "coach_control_pool_fk", columns: ["activePoolId"], table: "reasonsCoachFundingPools", references: ["id"], onDelete: "RESTRICT", onUpdate: "RESTRICT" }],
    },
    reasonsCoachFundingPools: {
      columns: {
        id: `${uuidColumn} NOT NULL`, fundingAccountRef: `${digestColumn} NOT NULL`,
        state: "enum('disabled','unfunded','authorized','expired','revoked') NOT NULL DEFAULT 'disabled'",
        lifetimeCeilingMicros: amountColumn, consumedMicros: amountColumn, dailyCeilingMicros: amountColumn,
        policyRevision: "int unsigned NOT NULL DEFAULT 0", policyJson: "json NULL DEFAULT NULL",
        fundingEvidenceRef: `${digestColumn} NULL DEFAULT NULL`, hardStopEvidenceRef: `${digestColumn} NULL DEFAULT NULL`,
        expiresAt: "datetime(3) NULL DEFAULT NULL",
      },
      indexes: [
        { name: "PRIMARY", columns: ["id"], unique: true },
        { name: "coach_funding_account_unique", columns: ["fundingAccountRef"], unique: true },
      ],
      checks: {
        coach_pool_spent_ck: "consumedMicros <= lifetimeCeilingMicros",
        coach_pool_authorized_ck: "state <> 'authorized' OR (policyRevision > 0 AND policyJson IS NOT NULL AND fundingEvidenceRef IS NOT NULL AND hardStopEvidenceRef IS NOT NULL AND expiresAt IS NOT NULL)",
        coach_pool_policy_ck: "policyJson IS NULL OR JSON_TYPE(policyJson) = 'OBJECT'",
      },
      foreignKeys: [],
    },
    reasonsCoachGlobalDays: {
      columns: {
        dayUtc: "date NOT NULL", requestCount: "smallint unsigned NOT NULL DEFAULT 0",
        ceilingMicros: amountColumn, consumedMicros: amountColumn,
      },
      indexes: [{ name: "PRIMARY", columns: ["dayUtc"], unique: true }],
      checks: { coach_global_count_ck: "requestCount <= 200", coach_global_spent_ck: "consumedMicros <= ceilingMicros" },
      foreignKeys: [],
    },
    reasonsCoachUserDays: {
      columns: { dayUtc: "date NOT NULL", principal: principalColumn, requestCount: "tinyint unsigned NOT NULL DEFAULT 0" },
      indexes: [
        { name: "PRIMARY", columns: ["dayUtc", "principal"], unique: true },
        { name: "coach_user_principal_day_idx", columns: ["principal", "dayUtc"], unique: false },
      ],
      checks: { coach_user_count_ck: "requestCount <= 5", coach_user_principal_ck: principalCheck },
      foreignKeys: [{ name: "coach_user_day_fk", columns: ["dayUtc"], table: "reasonsCoachGlobalDays", references: ["dayUtc"], onDelete: "RESTRICT", onUpdate: "RESTRICT" }],
    },
    reasonsCoachReceipts: {
      columns: {
        principal: principalColumn, keyDigest: `${digestColumn} NOT NULL`, accountId: "int NOT NULL",
        inputHmac: `${digestColumn} NOT NULL`, inputVersion: "smallint unsigned NOT NULL", hmacVersion: "smallint unsigned NOT NULL",
        poolId: `${uuidColumn} NOT NULL`, policyRevision: "int unsigned NOT NULL", dayUtc: "date NOT NULL",
        liabilityMicros: "bigint unsigned NOT NULL", state: "enum('reserved','succeeded','failed','unknown') NOT NULL DEFAULT 'reserved'",
        reservedAt: "datetime(3) NOT NULL", dispatchedAt: "datetime(3) NULL DEFAULT NULL", completedAt: "datetime(3) NULL DEFAULT NULL",
      },
      indexes: [
        { name: "PRIMARY", columns: ["principal", "keyDigest"], unique: true },
        { name: "coach_receipt_account_principal_idx", columns: ["accountId", "principal"], unique: false },
        { name: "coach_receipt_pool_idx", columns: ["poolId"], unique: false },
        { name: "coach_receipt_day_principal_idx", columns: ["dayUtc", "principal"], unique: false },
      ],
      checks: {
        coach_receipt_principal_ck: principalCheck,
        coach_receipt_version_ck: "inputVersion = 1 AND hmacVersion = 1 AND policyRevision > 0 AND accountId > 0",
        coach_receipt_day_ck: "DATE(reservedAt) = dayUtc",
        coach_receipt_time_ck: "(dispatchedAt IS NULL OR dispatchedAt >= reservedAt) AND (completedAt IS NULL OR completedAt >= COALESCE(dispatchedAt, reservedAt))",
        coach_receipt_state_ck: "(state = 'reserved' AND completedAt IS NULL) OR (state IN ('succeeded','failed') AND dispatchedAt IS NOT NULL AND completedAt IS NOT NULL) OR state = 'unknown'",
      },
      foreignKeys: [
        { name: "coach_receipt_account_fk", columns: ["accountId"], table: "users", references: ["id"], onDelete: "RESTRICT", onUpdate: "RESTRICT" },
        { name: "coach_receipt_pool_fk", columns: ["poolId"], table: "reasonsCoachFundingPools", references: ["id"], onDelete: "RESTRICT", onUpdate: "RESTRICT" },
        { name: "coach_receipt_user_day_fk", columns: ["dayUtc", "principal"], table: "reasonsCoachUserDays", references: ["dayUtc", "principal"], onDelete: "RESTRICT", onUpdate: "RESTRICT" },
      ],
    },
  } satisfies Readonly<Record<string, TableContract>>,
} as const;
