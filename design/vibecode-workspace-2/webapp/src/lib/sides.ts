// Two kinds of people read the front door, and they fear different things:
// someone who needs a referral, and an employee who could give one.

export type Side = "seeker" | "referrer";

export const SIDES: readonly Side[] = ["seeker", "referrer"];

export const isSide = (value: string): value is Side => (SIDES as readonly string[]).includes(value);
