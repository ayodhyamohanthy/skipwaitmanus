// Referrer home read model. READ ONLY: it reports facts and changes no routing, state or credits.
// Remaining capacity follows current allocated slots (D-062).
// "Used this month" is separate history: distinct requests claimed or accepted since the start of the UTC month.
export type RoutingState = "unverified" | "paused" | "at_capacity" | "active";

export function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function normalizeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))) : 0;
}

export function buildReferrerHome(input: {
  verified: boolean;
  paused: boolean;
  capacity: number;
  allocated: number;
  usedThisMonth: number;
  waiting: number;
  expiringSoon: number;
}) {
  const total = Math.max(1, Math.floor(Number.isFinite(input.capacity) ? Math.min(input.capacity, Number.MAX_SAFE_INTEGER) : 3) || 3);
  const allocated = normalizeCount(input.allocated);
  const used = normalizeCount(input.usedThisMonth);
  const left = Math.max(0, total - allocated);
  const state: RoutingState = !input.verified ? "unverified" : input.paused ? "paused" : left === 0 ? "at_capacity" : "active";
  return {
    capacity: { total, allocated, usedThisMonth: used, left },
    routing: { state },
    waiting: normalizeCount(input.waiting),
    expiringSoon: normalizeCount(input.expiringSoon),
  };
}
