// D-048-p3-profile / D-319 (4): the visibility value and its parser, extracted from the kit card (the kit-styled
// `VisibilityOptions.tsx`, deleted with the old public-profile page by D-048-K-public-profile) so the goal pages
// read the same rules from a module with no legacy tokens. This module carries no JSX and no
// className, which is what makes it legitimately `behavior-only` in the goal boundary audit.
export type ProfileVisibility = "public" | "link" | "private";

/** The stored value, parsed the one way both the kit page and the goal pages must agree on. */
export function asProfileVisibility(value: string | null | undefined): ProfileVisibility {
  return value === "public" || value === "link" ? value : "private";
}
