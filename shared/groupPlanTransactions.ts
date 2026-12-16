import { z } from "zod";
import {
  groupPlanFingerprintSchema,
  groupPlanIdSchema,
  groupPlanInstantSchema,
  groupPlanUserIdSchema,
} from "./groupPlanStates";

export const GROUP_PLAN_TRANSACTION_LOCK_ORDER = [
  "group",
  "order",
  "allocations_sorted",
  "candidate_wallets_sorted",
] as const;

export const groupPlanTransactionLockOrderSchema = z.enum(GROUP_PLAN_TRANSACTION_LOCK_ORDER);
export type GroupPlanTransactionLockOrder = z.infer<typeof groupPlanTransactionLockOrderSchema>;

export const groupPlanTransactionOperationSchema = z.enum([
  "create_order", "add_seat", "bind_candidate", "settle_payment", "grant_allocation",
  "revoke_allocation", "record_consent", "execute_send", "reconcile",
]);
export type GroupPlanTransactionOperation = z.infer<typeof groupPlanTransactionOperationSchema>;

/** Request contract for a transaction adapter. IDs are sorted by the service before locking. */
export const groupPlanTransactionRequestSchema = z.strictObject({
  version: z.literal(1),
  operation: groupPlanTransactionOperationSchema,
  groupId: groupPlanIdSchema,
  orderId: groupPlanIdSchema.nullable(),
  allocationIds: z.array(groupPlanIdSchema).max(500).readonly(),
  actorId: groupPlanUserIdSchema.nullable(),
  idempotencyKey: groupPlanFingerprintSchema,
  expectedVersion: z.number().int().nonnegative().max(2_147_483_647),
  lockOrder: z.literal("group").default("group"),
}).readonly().superRefine((request, context) => {
  if (new Set(request.allocationIds).size !== request.allocationIds.length) {
    context.addIssue({ code: "custom", path: ["allocationIds"], message: "Allocation locks must be unique" });
  }
  if (request.operation === "create_order" && request.orderId !== null) {
    context.addIssue({ code: "custom", path: ["orderId"], message: "Create order cannot target an existing order" });
  }
  if (request.allocationIds.some((id, index, ids) => {
    const previous = ids[index - 1];
    return previous !== undefined && previous.localeCompare(id) >= 0;
  })) {
    context.addIssue({ code: "custom", path: ["allocationIds"], message: "Allocation locks must be sorted in stable ID order" });
  }
});
export type GroupPlanTransactionRequest = z.infer<typeof groupPlanTransactionRequestSchema>;

export const groupPlanTransactionReceiptSchema = z.strictObject({
  version: z.literal(1),
  operation: groupPlanTransactionOperationSchema,
  idempotencyKey: groupPlanFingerprintSchema,
  status: z.literal("committed"),
  committedAt: groupPlanInstantSchema,
  affectedAllocationIds: z.array(groupPlanIdSchema).max(500).readonly(),
}).readonly();
export type GroupPlanTransactionReceipt = z.infer<typeof groupPlanTransactionReceiptSchema>;

export const groupPlanTransactionHandleSchema = z.strictObject({
  version: z.literal(1),
  transactionId: groupPlanIdSchema,
  operation: groupPlanTransactionOperationSchema,
  idempotencyKey: groupPlanFingerprintSchema,
  groupId: groupPlanIdSchema,
  orderId: groupPlanIdSchema.nullable(),
  allocationIds: z.array(groupPlanIdSchema).max(500).readonly(),
  openedAt: groupPlanInstantSchema,
}).readonly();
export type GroupPlanTransactionHandle = z.infer<typeof groupPlanTransactionHandleSchema>;

export const groupPlanTransactionStartSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("active"), handle: groupPlanTransactionHandleSchema }),
  z.strictObject({ kind: z.literal("replay"), receipt: groupPlanTransactionReceiptSchema }),
]).readonly();
export type GroupPlanTransactionStart = z.infer<typeof groupPlanTransactionStartSchema>;

/** Store implementations supply locking and commit behaviour; shared contracts do no runtime I/O. */
export interface GroupPlanTransactionDependencies {
  readonly now: () => string;
  readonly begin: (request: GroupPlanTransactionRequest) => Promise<GroupPlanTransactionStart>;
  readonly commit: (handle: GroupPlanTransactionHandle) => Promise<GroupPlanTransactionReceipt>;
  readonly rollback: (handle: GroupPlanTransactionHandle) => Promise<void>;
}

export const groupPlanTransactionSnapshotSchema = z.strictObject({
  version: z.literal(1),
  groupId: groupPlanIdSchema,
  orderId: groupPlanIdSchema.nullable(),
  allocationIds: z.array(groupPlanIdSchema).max(500).readonly(),
  capturedAt: groupPlanInstantSchema,
}).readonly();
export type GroupPlanTransactionSnapshot = z.infer<typeof groupPlanTransactionSnapshotSchema>;
