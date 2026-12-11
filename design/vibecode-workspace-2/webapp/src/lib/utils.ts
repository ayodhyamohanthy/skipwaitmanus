import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The goal UI names its type sizes, radii and shadows (`text-g-label`,
// `rounded-g-control`, `shadow-g-focus`). tailwind-merge must know these are
// sizes, not colours, or `text-g-label text-g-ink` would lose one of the two.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "g-display", "g-heading", "g-body", "g-label", "g-meta", "g-badge", "g-mono",
            "sw-hero-sm", "sw-hero-md", "sw-hero", "sw-story", "sw-step", "sw-quote", "sw-input", "sw-tag",
          ],
        },
      ],
      rounded: [{ rounded: ["g-keycap", "g-control", "g-tile", "g-popover", "sw-card"] }],
      shadow: [{ shadow: ["g-focus", "g-popover"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
