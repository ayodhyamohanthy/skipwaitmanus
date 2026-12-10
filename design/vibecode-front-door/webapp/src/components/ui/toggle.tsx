import * as React from "react";
import * as TogglePrimitive from "@radix-ui/react-toggle";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

// Goal UI toggle: the chosen one takes a tint, never a black fill (DESIGN.md
// rule 1: black is for the one commit). 44px to press on a phone. Focus is the
// global ink ring.
const toggleVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-g-control text-g-label text-g-ink-3 transition-colors duration-g-hover ease-g-out hover:text-g-ink aria-disabled:cursor-not-allowed data-[state=on]:bg-g-surface-selected data-[state=on]:text-g-ink",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-g-hairline bg-transparent data-[state=on]:border-g-control-edge",
      },
      size: {
        default: "h-11 px-3 gdesk:h-9",
        sm: "h-11 px-2.5 gdesk:h-8",
        lg: "h-12 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

const Toggle = React.forwardRef<
  React.ElementRef<typeof TogglePrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>
>(({ className, variant, size, ...props }, ref) => (
  <TogglePrimitive.Root ref={ref} className={cn(toggleVariants({ variant, size, className }))} {...props} />
));

Toggle.displayName = TogglePrimitive.Root.displayName;

export { Toggle, toggleVariants };
