/**
 * GROUP-checkout founding reservations (D-413 (4), packet §6.5): every issued
 * candidate membership counts once against the existing founding cap and price
 * lock. Checkout reserves one place per confirmed recipient seat atomically,
 * using the banded counter order (site/plan counter, then memberships).
 *
 * A group reservation row leaves `userId` and `subscriptionId` null: one shared
 * group subscription is never copied into the consumer membership unique index.
 * Only a reservation can be released; an issued place stays permanent.
 */
import { createHash } from "node:crypto";
import type { MySql2Database } from "drizzle-orm/mysql2";
import type { GroupPlanAllocation, GroupPlanOrder } from "../shared/groupPlan";
import { PLAN_FAMILY_IDS, type PlanFamilyId } from "../shared/planFamily";
import {
  releaseGroupFoundingPlaces, reserveGroupFoundingPlaces,
  type GroupFoundingReservationResult, type GroupFoundingSeatReservation,
} from "./bandedCheckoutStore";

type Db = MySql2Database<Record<string, unknown>>;

export type GroupPlanFoundingSeat = {
  readonly recipientIndex: number;
  readonly plan: PlanFamilyId;
};

/** One seat per confirmed recipient, in recipient order; never a candidate account lookup. */
export function groupPlanFoundingSeats(
  order: Pick<GroupPlanOrder, "recipients">,
  allocations?: readonly GroupPlanAllocation[],
): readonly GroupPlanFoundingSeat[] {
  if (allocations) {
    if (allocations.length !== order.recipients.length) throw new RangeError("Group founding seats must match every recipient");
    const sorted = [...allocations].sort((left, right) => left.recipientIndex - right.recipientIndex);
    for (let index = 0; index < sorted.length; index += 1) {
      const allocation = sorted[index]!;
      const recipient = order.recipients[index];
      if (!recipient || allocation.recipientIndex !== index || allocation.plan !== recipient.plan
        || allocation.normalizedEmail !== recipient.email) {
        throw new RangeError("Group founding seats must match the confirmed order recipients");
      }
    }
    return sorted.map((allocation, recipientIndex) => ({ recipientIndex, plan: allocation.plan }));
  }
  return order.recipients.map((recipient, recipientIndex) => ({ recipientIndex, plan: recipient.plan }));
}

/** Deterministic per-seat key bounded to the 96-character membership column. */
export function groupPlanFoundingKey(
  environment: "test" | "live",
  orderId: string,
  checkoutIntentId: string,
  recipientIndex: number,
): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(["group-founding-v1", environment, orderId, checkoutIntentId, recipientIndex]))
    .digest("hex");
  return `gf:${digest.slice(0, 48)}:${recipientIndex}`;
}

export type GroupPlanFounding = {
  reserve(input: {
    environment: "test" | "live";
    orderId: string;
    checkoutIntentId: string;
    buyerCanonicalPersonId: number;
    seats: readonly GroupPlanFoundingSeat[];
    now: Date;
    expiresAt: Date;
    replayNotBefore: Date;
  }): Promise<GroupFoundingReservationResult>;
  release(input: {
    environment: "test" | "live";
    orderId: string;
    checkoutIntentId: string;
    seats: readonly GroupPlanFoundingSeat[];
    now: Date;
  }): Promise<{ released: number }>;
};

function reservationsFor(
  environment: "test" | "live",
  orderId: string,
  checkoutIntentId: string,
  seats: readonly GroupPlanFoundingSeat[],
): readonly GroupFoundingSeatReservation[] {
  if (seats.length === 0) throw new RangeError("A group founding reservation needs at least one seat");
  const indices = new Set<number>();
  return seats.map(seat => {
    if (!PLAN_FAMILY_IDS.includes(seat.plan)) throw new RangeError("Unknown Group founding plan");
    if (!Number.isInteger(seat.recipientIndex) || seat.recipientIndex < 0 || indices.has(seat.recipientIndex)) {
      throw new RangeError("Group founding seats need distinct recipient indices");
    }
    indices.add(seat.recipientIndex);
    return { checkoutIntentId: groupPlanFoundingKey(environment, orderId, checkoutIntentId, seat.recipientIndex), planId: seat.plan };
  });
}

export function createGroupPlanFounding(db: Db): GroupPlanFounding {
  return {
    async reserve(input) {
      if (!(input.expiresAt.getTime() > input.now.getTime())) {
        throw new RangeError("Founding reservation expiry must follow now");
      }
      return reserveGroupFoundingPlaces(db, {
        site: input.environment,
        reservations: reservationsFor(input.environment, input.orderId, input.checkoutIntentId, input.seats),
        now: input.now, expiresAt: input.expiresAt, replayNotBefore: input.replayNotBefore,
      });
    },
    async release(input) {
      return releaseGroupFoundingPlaces(db, {
        site: input.environment,
        reservations: reservationsFor(input.environment, input.orderId, input.checkoutIntentId, input.seats),
        now: input.now,
      });
    },
  };
}
