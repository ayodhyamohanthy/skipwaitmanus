import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

// Goal UI buttons (DESIGN.md): `default` is the one black commit a screen may
// carry; everything else is an ink outline, a ghost or a plain link. A blocked
// button uses aria-disabled and is never faded. Focus is the global ink ring.
const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-g-control border border-transparent text-g-label transition-colors duration-g-hover ease-g-out aria-disabled:cursor-not-allowed aria-disabled:border-g-control-edge aria-disabled:bg-transparent aria-disabled:text-g-ink-3 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-g-primary text-g-on-primary hover:bg-g-primary-hover active:bg-g-primary-pressed",
        outline: "border-g-ink bg-g-surface text-g-ink hover:bg-g-surface-hover active:bg-g-surface-hover",
        secondary: "bg-g-surface-selected text-g-ink hover:bg-g-surface-hover",
        ghost: "text-g-ink hover:bg-g-surface-hover active:bg-g-surface-hover aria-expanded:bg-g-surface-hover",
        destructive: "border-g-crimson bg-g-surface text-g-crimson hover:bg-g-surface-hover",
        link: "h-auto rounded-none border-0 px-0 text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink",
        // A quiet suggestion or filter: a hairline edge and a tint on hover or when pressed, never a black fill.
        chip: "border-g-hairline bg-g-surface text-g-meta text-g-ink hover:border-g-control-edge hover:bg-g-surface-hover aria-pressed:border-g-control-edge aria-pressed:bg-g-surface-selected",
      },
      size: {
        // 44px targets on phones, 40px on desktop.
        default: "h-11 px-3.5 gdesk:h-10",
        sm: "h-11 px-3 gdesk:h-9",
        // Drawer, sheet and landing actions.
        lg: "h-12 px-5",
        icon: "size-11 gdesk:size-9",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
