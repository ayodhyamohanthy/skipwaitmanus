// The page has two points of view. A job seeker and an employee fear different
// things, so each gets the whole page from their side, at their own address.

export type Side = "seeker" | "referrer";

export const SIDE_PATH: Record<Side, string> = {
  seeker: "/",
  referrer: "/refer",
};

export const otherSide = (side: Side): Side => (side === "seeker" ? "referrer" : "seeker");
